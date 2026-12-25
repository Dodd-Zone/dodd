// Dodd model advisor (v2): before work starts, check that the session's harness,
// model and effort fit the task, and that the harness's 5-hour and 7-day usage
// limits will not run out mid-task. It only suggests: it never changes the model,
// the effort or the harness, and never blocks the prompt.
//
// Runs in:
//   Claude Code   UserPromptSubmit (hooks.json), this file's main()
//   Antigravity   PreInvocation, through agy-hook.mjs, which calls adviseForHook()
//                 with the raw prompt (its <USER_SETTINGS_CHANGE> block names the
//                 model and effort, from the first prompt on)
//   Codex         UserPromptSubmit, through codex-hook.mjs (the `prompt` mode, installed
//                 by codex-sync, docs/codex.md), which calls adviseForHook() with harness
//                 "codex"; its model comes from the session's rollout
//
// When it speaks, the agent asks first: before any work it asks one question
// (AskUserQuestion in Claude Code, ask_question in Antigravity, a closing line in
// Codex) offering "Switch first" (a better model or effort in this harness),
// "Switch harness" (the ideal harness, with a one-line handoff prompt) and
// "Continue as is". It names both the ideal harness + model + effort and the best
// choice inside the current harness. When everything fits and the limits are
// healthy it says nothing.
//
// What it weighs (all local, docs/lessons.md "The model advisor"):
//   the prompt   cheap heuristics -> a task archetype and its likely duration
//   context      advisor-context.mjs: the named or linked Dodd task, the review
//                tier of named paths (T4 / T0), the author of work under review
//   the model    Claude: transcript tail (S-23: only `<local-command-stdout>Set
//                model to` entries, never tool results; names validated), else the
//                statusline file or settings.json on a first prompt. Antigravity:
//                the raw prompt or transcript. Codex: rollout or config.toml.
//   quotas       packages/core-lib/src/quotas.mjs: 5h and 7d used % per harness
//
// Cadence: the first prompt, then every RECHECK_EVERY prompts; at most
// MAX_SUGGESTIONS a session, never the same one twice; stops when the user
// declines ("keep this model") or switches.
//
// State: <workspace>/.dodd/advisor/<session>.json. No workspace: silent.
// Fail open, always: any error exits 0 with no output.
//   DODD_MODEL_ADVICE=0   off (the scheduler sets it for Claude jobs)
//   DODD_HARNESS          claude-code (default) | antigravity | codex

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isMainModule } from "../../../packages/core-lib/src/is-main.mjs";
import {
  describeWindows,
  harnessDirs,
  parseAgySettingsChange,
  quotaHealth,
  quotaRisk,
  readAntigravity,
  readClaudeCode,
  readCodex,
  readQuotas,
  safeModelName,
} from "../../../packages/core-lib/src/quotas.mjs";
import {
  defaultCatalog,
  familyRanks,
  loadCatalog,
  matchModel,
  modelFamily,
  modelScarce,
  modelTier,
  modelVendor,
  targetForModel,
} from "../../../packages/core-lib/src/models.mjs";
import { enrich, estimateWeight } from "./advisor-context.mjs";
import { isT3Assignment } from "./t3-delegation.mjs";

export const RECHECK_EVERY = 6;
export const MAX_SUGGESTIONS = 2;
const TAIL_BYTES = 256 * 1024;
const TAIL_BYTES_MAX = 2 * 1024 * 1024;
const MAX_EVENTS = 20;

export const EFFORT_RANK = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
export const HARNESS_LABEL = { "claude-code": "Claude Code", antigravity: "Antigravity", codex: "Codex" };

const COST_NOTE =
  "Switching mid-session keeps the conversation: the next reply re-reads the context once without the cache, only a model with a smaller context window forces a compaction, and an effort change affects only later replies.";

export const DECLINE_RE =
  /\b(keep|stay (on|with)|stick (with|to)|leave)\s+(this|the|my|our)?\s*(current\s+)?(model|effort)( and (the )?(model|effort))?(?=\s*($|[.,!;)]|as\b|please|for\b|and\b|thanks|here|now|level))|\bno (more )?(model|effort)\b[^.\n]{0,20}\b(advice|advise|suggestions?|tips?|recommendations?|nudges?)|\b(stop|quit|don'?t|do not|no need to)\s+(suggest|advis|recommend)\w*\b[^.\n]{0,40}\b(model|effort)/i;

// ---------------------------------------------------------------------------
// Workspace and state

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** DODD_HOME when it has content/, else the nearest folder above cwd with dodd.config.yaml and content/. */
export function workspace(cwd, env) {
  const homeVar = env.DODD_HOME;
  if (homeVar && isDir(path.join(homeVar, "content"))) return path.resolve(homeVar);
  let dir = cwd ? path.resolve(cwd) : null;
  while (dir) {
    if (fs.existsSync(path.join(dir, "dodd.config.yaml")) && isDir(path.join(dir, "content"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

const safeId = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);
export const statePath = (home, sessionId) => path.join(home, ".dodd", "advisor", `${safeId(sessionId)}.json`);

export function readState(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    if (s && typeof s === "object") return s;
  } catch {
    // none yet, or torn
  }
  return { prompts: 0, suggestions: [], events: [] };
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------------------
// Model families across the three harnesses (backed by packages/core-lib/src/models.json)

/** The model family from an id or display name, using the catalog. */
export function familyOf(model, harness = null, catalog = defaultCatalog()) {
  return modelFamily(model, harness, catalog);
}

/** The vendor family that wrote a model: claude, gpt or gemini (for cross-family review). */
export function vendorOf(harness, model, catalog = defaultCatalog()) {
  if (model) return modelVendor(harness, model, catalog);
  return harness === "claude-code" ? "claude" : harness === "codex" ? "gpt" : null;
}

// ---------------------------------------------------------------------------
// Claude Code: the current model and effort, from the transcript tail

function readTail(file, bytes) {
  const st = fs.statSync(file);
  const n = Math.min(st.size, bytes);
  const buf = Buffer.alloc(n);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, n, st.size - n);
  } finally {
    fs.closeSync(fd);
  }
  return { text: buf.toString("utf8"), whole: n === st.size };
}

const ANSI_RE = /\u001b\[[0-9;]*m/g;
// S-23: only Claude Code's own local-command output counts, never text a tool echoed.
const SET_MODEL_RE = /<local-command-stdout>\s*Set model to\s+`?([^`<\n]{1,80})/;
const EFFORT_CMD_RE = /<command-name>\/effort<\/command-name>[\s\S]*?<command-args>\s*(low|medium|high|xhigh|max)\b/i;

/** The plain text of a user entry's content, or null for a tool result (S-23). */
function userEntryText(o) {
  if (o.toolUseResult !== undefined) return null;
  const c = o.message?.content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return null;
  if (c.some((x) => x && typeof x === "object" && x.type === "tool_result")) return null;
  return c.map((x) => (typeof x === "string" ? x : x?.type === "text" && typeof x.text === "string" ? x.text : "")).join("\n");
}

/** The model a `/model` local-command entry set, validated, or null. */
export function modelFromCommandText(text) {
  const m = SET_MODEL_RE.exec(String(text ?? "").replace(ANSI_RE, ""));
  if (!m) return null;
  return safeModelName(m[1].replace(/\s+and\s+.*$/i, ""));
}

/**
 * { harness, model, family, effort, toolCalls, source } from the newest main-chain
 * assistant entry, overridden by a newer `/model` or `/effort` local-command entry.
 * Fields are null when unknown (a fresh session has no assistant entry yet).
 */
export function readCurrent(transcriptPath, env = process.env) {
  const out = { harness: "claude-code", model: null, family: null, effort: null, toolCalls: 0, source: null };
  const envEffort = env.CLAUDE_EFFORT && EFFORT_RANK[env.CLAUDE_EFFORT.toLowerCase()] ? env.CLAUDE_EFFORT.toLowerCase() : null;
  if (!transcriptPath) {
    out.effort = envEffort;
    return out;
  }
  for (const bytes of [TAIL_BYTES, TAIL_BYTES_MAX]) {
    let tail;
    try {
      tail = readTail(transcriptPath, bytes);
    } catch {
      break;
    }
    const lines = tail.text.split("\n");
    if (!tail.whole) lines.shift(); // a partial first line
    out.toolCalls = (tail.text.match(/"type"\s*:\s*"tool_use"/g) ?? []).length;
    let cmdModel = null;
    let cmdEffort = null;
    let found = false;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line) continue;
      const isAssistant = line.includes('"type":"assistant"');
      const hasCmd = line.includes("local-command-stdout") || line.includes("<command-name>/effort");
      if (!isAssistant && !hasCmd) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.type === "assistant") {
        if (o.isSidechain === true) continue;
        const model = safeModelName(o.message?.model);
        if (!model || !/^claude-/.test(model)) continue; // <synthetic> and the like
        out.model = model;
        out.family = familyOf(model);
        out.effort = typeof o.effort === "string" && EFFORT_RANK[o.effort] ? o.effort : null;
        out.source = "transcript";
        found = true;
        break;
      }
      if (o.type === "user" && !o.isSidechain) {
        const text = userEntryText(o);
        if (text === null) continue;
        if (!cmdModel) cmdModel = modelFromCommandText(text);
        if (!cmdEffort) {
          const e = EFFORT_CMD_RE.exec(text);
          if (e) cmdEffort = e[1].toLowerCase();
        }
      }
    }
    if (cmdModel) {
      out.model = cmdModel;
      out.family = familyOf(cmdModel);
      out.source = "command";
    }
    if (cmdEffort) {
      out.effort = cmdEffort;
      out.source = out.source ?? "command";
    }
    if (found || cmdModel || tail.whole) break;
  }
  if (!out.effort) out.effort = envEffort;
  return out;
}

// ---------------------------------------------------------------------------
// The classifier: cheap heuristics on the prompt

const HEAVY = [
  /\binvestigat/i,
  /\broot[- ]?cause\b|\brca\b/i,
  /\b(design|architect\w*)\b/i,
  /\bresearch\b/i,
  /\b(plan|planning)\b(?! to)/i,
  /\brefactor/i,
  /\bmigrat/i,
  /\b(debug|diagnos)\w*/i,
  /\bwhy (is|does|did|are|do|isn'?t|doesn'?t|didn'?t|won'?t)\b/i,
  /\bacross (the |all |every |multiple )?(repos?|services|codebase|projects|modules)\b/i,
  /\b(end[- ]to[- ]end|multi[- ]step|deep[- ]dive|from scratch)\b/i,
  /\b(implement|orchestrat|audit|strategy|trade-?offs?|evaluate|compare)\w*/i,
  /\bbuild (a|an|the|me)\b/i,
  /\b(new|whole) (feature|system|service|module|pipeline)\b/i,
  /\bincident\b|\boutage\b|\bregression\b/i,
  /\bwhy\b[^.?\n]{0,60}\b(fail|break|broke|crash|slow|wrong|missing|stuck|hang)/i,
  /\bpropos(e|al)\b/i,
];
const EDIT = [
  /\bfix (the |this |a |that )?(typo|lint|test|import|bug|link|path|name|indent)/i,
  /\brename\b/i,
  /\b(bump|tweak|reword|reformat)\b/i,
  /\b(add|remove|delete|drop) (a |an |the |this |that )?(line|field|flag|comment|test|row|column|entry|import|option|argument|param\w*)\b/i,
  /\b(change|update|replace|set) (the |this |that |a )?\w+ (to|with|from)\b/i,
  /\b(small|tiny|quick|one-line|minor) (fix|change|edit|tweak)\b/i,
  /\bcommit (this|these|it|the)\b/i,
];
const LIGHT = [
  /^(what|where|which|who|when|how many|how much|is|are|does|do|did|can|could|has|have)\b/i,
  /\b(what'?s|what is|where is|where are|which one)\b/i,
  /\b(show|list|tell) me\b/i,
  /\bstatus of\b|\bcheck (the )?status\b|\bwhat(?:'s| is) the status\b/i,
  /\blook ?up\b|\bremind me\b|\bquick question\b/i,
  /\bhow do i\b/i,
];

/** "quick research", "just check": the user says it is small. */
const QUICK_RE = /\b(quick(ly)?|simple|just|briefly)\s+(research|check|look|question|lookup|search|find|scan|peek)\w*/i;
const STACK_RE = /(^|\n)\s+at [\w.$<>]+ ?\(.*:\d+(:\d+)?\)|Traceback \(most recent call last\)|\b\w+(Error|Exception):|\bexit code [1-9]/;

// A short request to write one record down (a lesson, a roadmap, a handoff, a task). Its words are often heavy
// ("propose", "plan", "build"), but the work is one file.
const RECORD_RE = /\bas a lesson\b|\b(make|create|add|write|draft|save|record|propose) (me |us )?(a |an |the |this |that )?(short |small |new )?(lesson|roadmap|handoff|task)(?=$|[.,;:!?()"']|\s+[-–—]\s|\s+(for|about|of|to|on|in|from|that|which|with|so|and|then|before|after|please|because|saying|called|named|titled|now|today|here|if|when)\b)/i;
/** A request to do the work itself, where a sentence or a clause starts. */
const WORK_ORDER_RE = /(^|[.;:!?,]\s+|\b(and|then|(can|could|would|will) you|i (need|want) you to|let'?s)\s+)(please\s+)?(implement|refactor|migrate|fix|build|investigate|debug|design|research|diagnose|architect|find (out )?why|find (the |a )?(root[- ]?cause|cause))\b/i;

// Capabilities: work another harness does natively, or that needs a different model family.
const BROWSER_STRONG = /\b(localhost:\d{2,5}|in (the|a|my) browser|browser (tab|ui|subagent)|open (the )?(page|site|url|dashboard)|take a screenshot|screenshot of|gmail|google (calendar|docs?|sheets?|slides|drive)|chrome devtools|stitch)\b/i;
const BROWSER_WEAK = /\b(click|screenshot|lcp|core web vitals|a11y|accessibility|cookie banner|page load|web ?page)\b/gi;
const REVIEW_RE = /\b(independent(ly)? review|verification pass|verify (the |these |their |its )?claims|review (the )?(pr|pull request)\b|review pr ?#?\d+|pr #\d+ review|code review|security audit|audit (the )?security|second opinion|cross[- ](model|family)? ?review)\b/i;
const ORCH_RE = /\b(swarm|fan[- ]?out|parallel (agents|subagents|workers|sessions)|across all (the )?(repos|modules|services|projects)|\/teamwork|seq-agents|multi[- ]agent|run_workflow)\b/i;
const RCA_RE = /\b(root[- ]?cause|rca|race condition|deadlock|memory leak|investigat\w*|diagnos\w*|debug\w*|design|architect\w*|security|vulnerab\w*|incident|outage|regression)\b|\bwhy\b[^.?\n]{0,60}\b(fail|break|broke|crash|slow|wrong|missing|stuck|hang)/i;
const FEATURE_RE = /\b(implement\w*|build|dodd:ship|release\.mjs|migration|new (feature|module|service)|add support|refactor\w*|feature)\b/i;

export const KIND_LABEL = {
  light: "a quick lookup or question",
  edit: "a small edit",
  heavy: "investigation, design or multi-step work",
};

export const ARCHETYPES = {
  lookup: { label: "a quick lookup or question", weight: "quick", duration: "under 2 min", calls: "1-3" },
  "small-edit": { label: "a small edit", weight: "short", duration: "3-10 min", calls: "5-15" },
  "browser-ui": { label: "browser or Google Workspace work", weight: "medium", duration: "5-25 min", calls: "10-30" },
  "independent-review": { label: "an independent review", weight: "medium", duration: "15-35 min", calls: "15-45" },
  "feature-code": { label: "feature or multi-file code work", weight: "long", duration: "20-45 min", calls: "25-60" },
  "deep-rca-security": { label: "investigation, root-cause, design or high-risk work", weight: "long", duration: "20-60 min", calls: "25-80" },
  "multi-agent-orchestration": { label: "multi-agent orchestration", weight: "long", duration: "30-90 min", calls: "50+" },
};

/** The user's own words: pasted blocks and fenced code removed. */
export function proseOf(prompt) {
  return String(prompt ?? "")
    .trim()
    .replace(/<pasted_content\b[\s\S]*?(<\/pasted_content>|$)/gi, " ")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .trim();
}

/**
 * { kind, archetype, weight, duration, clear, scores, signals } for one prompt.
 * `progress` = tool calls seen in the transcript tail; `context` = enrich() output.
 */
export function classify(prompt, { progress = 0, context = null, catalog = defaultCatalog() } = {}) {
  const text = String(prompt ?? "").trim();
  const scores = { light: 0, edit: 0, heavy: 0 };
  if (!text) return { kind: null, archetype: null, weight: null, duration: null, clear: false, scores, signals: [] };
  // Keywords and length count the user's own words: pasted blocks and fenced code
  // (logs, terminal output) are only a signal that code is involved.
  const prose = proseOf(text);
  const pasted = prose.length < text.length;
  const hits = (list) => list.reduce((n, re) => n + (re.test(prose) ? 1 : 0), 0);
  scores.heavy += hits(HEAVY) * 3;
  scores.edit += hits(EDIT) * 3;
  scores.light += hits(LIGHT) * 3;
  if (QUICK_RE.test(prose)) {
    scores.heavy -= 3;
    scores.light += 3;
  }

  const len = prose.length;
  const hasCode = pasted || /^( {4}|\t)\S/m.test(prose);
  const hasStack = STACK_RE.test(text);
  const items = (text.match(/(^|\n)\s*(-|\*|\d+[.)])\s+\S/g) ?? []).length;
  if (len > 1200) scores.heavy += 3;
  else if (len > 500) scores.heavy += 1;
  if (len < 160) scores.light += 1;
  if (items >= 3) scores.heavy += 2;
  if (hasStack) {
    scores.heavy += 2;
    scores.light -= 2;
  }
  if (hasCode) {
    scores.edit += 1;
    scores.light -= 1;
  }
  if (/\?\s*$/.test(prose) && len < 300) scores.light += 1;
  if (progress >= 40) scores.heavy += 1;

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [[topKind, top], [, second]] = ranked;
  let kind = top > 0 ? topKind : null;
  let clear = top >= 3 && top - second >= 2;
  const signals = [];

  // Capabilities beat the generic buckets.
  let archetype = null;
  const browserWeak = (prose.match(BROWSER_WEAK) ?? []).length;
  if (ORCH_RE.test(prose)) archetype = "multi-agent-orchestration";
  else if (REVIEW_RE.test(prose)) archetype = "independent-review";
  else if (BROWSER_STRONG.test(prose) || browserWeak >= 2) archetype = "browser-ui";
  if (archetype) {
    clear = true;
    signals.push(archetype);
  } else if (prose.length < 400 && items < 3 && !hasStack && RECORD_RE.test(prose) && !WORK_ORDER_RE.test(prose)) {
    kind = "edit";
    archetype = "small-edit";
    clear = true;
    signals.push("record");
  } else if (kind === "heavy") archetype = RCA_RE.test(prose) || hasStack ? "deep-rca-security" : FEATURE_RE.test(prose) ? "feature-code" : "deep-rca-security";
  else if (kind === "edit") archetype = "small-edit";
  else if (kind === "light") archetype = "lookup";

  // A Dodd task the prompt points at ("work on T-0118"): its brief sizes the work.
  const task = context?.task;
  const asking = /\?\s*$/.test(prose) || /\b(status|what'?s|what is|where|which|who|show me|list|tell me|remind me)\b/i.test(prose);
  if (task && task.workVerb && !asking) {
    const ranks = familyRanks("claude-code", catalog);
    const big =
      task.briefChars > 600 ||
      estimateWeight(task.estimate) === "long" ||
      task.labels.some((l) => (ranks[l] ?? 0) >= 3) ||
      /^p[12]$/.test(task.priority ?? "");
    const small =
      task.labels.some((l) => /^(quick|trivial)$/.test(l) || ranks[l] === 1) ||
      estimateWeight(task.estimate) === "short";
    if (big && !small) {
      if (!archetype || archetype === "lookup" || archetype === "small-edit") {
        archetype = task.labels.some((l) => /^(investigation|rca|security|bug|incident)$/.test(l)) ? "deep-rca-security" : "feature-code";
        kind = "heavy";
      }
      clear = true;
      signals.push(`task ${task.id}`);
    } else if (small && (!archetype || archetype === "lookup")) {
      archetype = "small-edit";
      kind = "edit";
      clear = true;
      signals.push(`task ${task.id}`);
    }
  }

  // High-risk paths (review tier T4) need a stronger model than their size suggests.
  const risk = context?.risk;
  if (risk?.tier === "T4" && archetype) {
    if (archetype === "small-edit") archetype = "feature-code";
    else if (archetype === "feature-code") archetype = "deep-rca-security";
    if (kind !== "light") kind = "heavy";
    signals.push("T4 path");
  }

  const meta = archetype ? ARCHETYPES[archetype] : null;
  let weight = meta?.weight ?? null;
  const est = estimateWeight(task?.estimate);
  if (task && est && archetype && archetype !== "lookup") weight = est === "long" || weight === "long" ? "long" : est;
  return { kind, archetype, weight, duration: meta?.duration ?? null, clear: clear && !!archetype, scores, signals };
}

// ---------------------------------------------------------------------------
// The catalog: model tiers and the best choice per harness and archetype

/** 1 light, 2 daily driver, 3 frontier, 4 frontier-max / weekly or credit pool; null when unknown. */
export function tierOf(harness, cur, catalog = defaultCatalog()) {
  return modelTier(harness, cur?.model ?? cur?.family, cur?.effort, catalog);
}

/** A model that spends a scarce pool (e.g. usage credits, 7-day quota), else null. */
export function scarcePool(harness, cur, catalog = defaultCatalog()) {
  return modelScarce(harness, cur?.model ?? cur?.family, catalog);
}

/** The target for an archetype in a harness, adjusted for a review's author family. */
export function targetFor(harness, archetype, { authorFamily = null, catalog = defaultCatalog() } = {}) {
  return targetForModel(harness, archetype, { authorFamily, catalog });
}

/** "under" (too light), "over" (spends more than the task needs) or null (fits / unknown). */
export function fitOf(harness, archetype, cur, { early = true, catalog = defaultCatalog() } = {}) {
  const tier = tierOf(harness, cur, catalog);
  if (tier === null) return null;
  const e = EFFORT_RANK[cur?.effort] ?? null;
  const scarce = scarcePool(harness, cur, catalog);
  switch (archetype) {
    case "lookup":
      if (!early) return null;
      return tier >= 4 || scarce || (tier === 3 && (e === null || e >= 3)) ? "over" : null;
    case "small-edit":
    case "browser-ui":
      if (tier === 1) return "under";
      return tier >= 4 || scarce || (e !== null && e >= 4) ? "over" : null;
    case "feature-code":
      if (tier === 1 || (tier === 2 && (e === null || e < 3))) return "under";
      return null;
    case "independent-review":
    case "deep-rca-security":
    case "multi-agent-orchestration":
      return tier < 3 ? "under" : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Recommendation

/**
 * v1 Claude Code rule, kept for its tests and as the Claude in-harness choice:
 * a recommendation { family?, effort?, why } when the mismatch is clear, else null.
 */
export function recommend(kind, current, { early = true, catalog = defaultCatalog() } = {}) {
  const ranks = familyRanks("claude-code", catalog);
  const f = ranks[current.family] ?? null;
  const e = EFFORT_RANK[current.effort] ?? null;
  if (f === null && e === null) return null;
  const target = (arch) => targetFor("claude-code", arch, { catalog });
  if (kind === "heavy") {
    const t = target("deep-rca-security");
    const rec = {};
    if (f !== null && f < 3 && t?.family) rec.family = t.family;
    if (e !== null && e < 3 && t?.effort) rec.effort = t.effort;
    return Object.keys(rec).length ? { ...rec, why: "a better fit for it" } : null;
  }
  if (kind === "light") {
    if (!early) return null; // a long session has shown it is more than a lookup
    const t = target("lookup");
    const lowEffort = t?.effort ?? "low";
    if (f !== null && f >= 3 && (e === null || e >= 3) && t?.family) return { family: t.family, effort: e !== null && e > 1 ? lowEffort : undefined, why: "faster and cheaper" };
    if (f === null && e !== null && e >= 4) return { effort: lowEffort, why: "faster and cheaper" };
    if (f === 2 && e !== null && e >= 4) return { effort: lowEffort, why: "faster and cheaper" };
    return null;
  }
  if (kind === "edit") {
    const t = target("small-edit");
    if (f === 1 && t?.family) return { family: t.family, why: "a safer fit for code changes" };
    if (e !== null && e >= 4) return { effort: t?.effort ?? "medium", why: "faster and cheaper" };
    return null;
  }
  return null;
}

const ARCH_KIND = { lookup: "light", "small-edit": "edit", "browser-ui": "edit", "independent-review": "heavy", "feature-code": "heavy", "deep-rca-security": "heavy", "multi-agent-orchestration": "heavy" };

/** The best switch inside the current harness, or null when the current model fits. */
export function inHarnessSwitch(harness, verdict, current, { early = true, authorFamily = null, catalog = defaultCatalog() } = {}) {
  const arch = verdict.archetype;
  const modelId = current?.model ?? current?.family ?? null;
  if (modelId && !matchModel(harness, modelId, catalog)) return null;
  if (harness === "claude-code") {
    const scarce = scarcePool(harness, current, catalog);
    if (scarce && (arch === "lookup" || arch === "small-edit" || arch === "browser-ui")) {
      const t = targetFor(harness, arch, { authorFamily, catalog });
      if (!t?.family) return null;
      return { family: t.family, effort: t.effort ?? (arch === "lookup" ? "low" : "medium"), why: `cheaper: it keeps ${scarce} for heavy work` };
    }
    return recommend(ARCH_KIND[arch] ?? verdict.kind, current, { early, catalog });
  }
  const fit = fitOf(harness, arch, current, { early, catalog });
  const sameFamilyReview = arch === "independent-review" && authorFamily && vendorOf(harness, current.model, catalog) === authorFamily;
  if (!fit && !sameFamilyReview) return null;
  const t = targetFor(harness, arch, { authorFamily, catalog });
  if (!t) return null;
  const scarce = scarcePool(harness, current, catalog);
  const why = sameFamilyReview ? "a different model family from the author" : fit === "under" ? "a better fit for it" : scarce ? `cheaper: it keeps ${scarce} for heavy work` : "faster and cheaper";
  return { ...t, why };
}

/** Which other harness is decisively better for this task, or null. */
function idealHarness(harness, verdict, current, authorFamily, catalog) {
  const arch = verdict.archetype;
  if (arch === "browser-ui" && harness !== "antigravity") return { harness: "antigravity", why: "its built-in browser subagent, Chrome DevTools and Google Workspace plugins" };
  if (arch === "multi-agent-orchestration" && harness === "codex") return { harness: "antigravity", why: "native swarms and workflows" };
  if (arch === "independent-review" && authorFamily && harness !== "antigravity" && vendorOf(harness, current.model, catalog) === authorFamily) {
    return authorFamily === "claude" ? { harness: "codex", why: "a different model family from the author" } : { harness: "claude-code", why: "a different model family from the author" };
  }
  return null;
}

/**
 * The v2 decision for a clear verdict: null when the harness, model and effort fit
 * and the limits are healthy, or when the current model is unknown; else { key, harness, inHarness, ideal, quota, verdict }.
 */
export function advise(verdict, current, { harness = "claude-code", early = true, quotas = null, context = null, catalog = defaultCatalog() } = {}) {
  if (!verdict?.archetype) return null;
  const modelId = current?.model ?? current?.family ?? null;
  if (modelId && !matchModel(harness, modelId, catalog)) return null;
  const authorFamily = context?.author?.family ?? null;
  const inHarness = inHarnessSwitch(harness, verdict, current, { early, authorFamily, catalog });
  let ideal = idealHarness(harness, verdict, current, authorFamily, catalog);

  // Quota: the current harness's 5h / 7d window near exhaustion for a task this long.
  let quota = null;
  const mine = quotas?.[harness] ?? null;
  const risk = verdict.weight && verdict.weight !== "quick" ? quotaRisk(mine, verdict.weight) : null;
  if (risk) {
    quota = { ...risk };
    if (!ideal) {
      const others = Object.keys(HARNESS_LABEL).filter((h) => h !== harness);
      const healthy = others.find((h) => quotaHealth(quotas?.[h]) === "healthy");
      const untracked = others.find((h) => quotaHealth(quotas?.[h]) === "untracked" && quotas?.[h]);
      const alt = healthy ?? untracked ?? null;
      if (alt) ideal = { harness: alt, why: "healthy quota headroom" };
    }
  }
  if (ideal) {
    const t = targetFor(ideal.harness, verdict.archetype, { authorFamily, catalog });
    const other = quotas?.[ideal.harness];
    const windows = describeWindows(other);
    ideal = { ...ideal, ...t, quotaNote: windows || (ideal.harness === "antigravity" ? "usage not tracked locally" : "") };
  }
  if (!inHarness && !ideal && !quota) return null;
  const key = `${inHarness ? `${inHarness.family ?? inHarness.label ?? "-"}/${inHarness.effort ?? "-"}` : "fits"}${ideal ? `>${ideal.harness}` : ""}${quota ? `!${quota.window}` : ""}`;
  return { key, harness, inHarness, ideal, quota, verdict };
}

// ---------------------------------------------------------------------------
// The words

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The picker choice in words: "**Opus** and effort **High**". */
export function pickerChoice(rec) {
  return [rec.family ? `**${titleCase(rec.family)}**` : null, rec.effort ? `effort **${titleCase(rec.effort)}**` : null].filter(Boolean).join(" and ");
}

/** The commands to paste, one per line: "/model opus", "/effort high". */
export function switchCommands(rec) {
  return [rec.family ? `/model ${rec.family}` : null, rec.effort ? `/effort ${rec.effort}` : null].filter(Boolean);
}

const describe = (c) => `${c.label ?? c.model ?? c.family ?? "the current model"}${c.effort ? ` at ${c.effort} effort` : ""}`;
const targetText = (t, harness) => (harness === "claude-code" && t.family && !t.label ? [t.family ? titleCase(t.family) : null, t.effort ? `${t.effort} effort` : null].filter(Boolean).join(" at ") : `${t.label ?? titleCase(t.family ?? "")}${t.effort ? ` at ${t.effort} effort` : ""}`);

/** How to make the in-harness switch, per harness. `desktop`: the session runs in Claude Desktop, which has a picker. */
export function switchHow(harness, t, { desktop = false } = {}) {
  if (harness === "claude-code") {
    const cmds = switchCommands(t);
    const paste = `paste ${cmds.length > 1 ? "these commands, each in its own code block" : "this command in its own code block"}: ${cmds.map((c) => `\`${c}\``).join(", then ")}`;
    return desktop ? `in the model and effort picker under the prompt in Claude Desktop, choose ${pickerChoice(t)}; or ${paste}` : paste;
  }
  if (harness === "antigravity") {
    return `in the model picker under the prompt in Antigravity, choose **${t.label}**${t.effort ? ` and **${titleCase(t.effort)}** in its effort submenu (\`>\`)` : ""}`;
  }
  const model = t.model ?? t.label;
  return `run \`/model\` in Codex and choose **${model}**${t.effort ? ` with **${t.effort}** reasoning effort` : ""} (for new sessions: \`model = "${model}"\`${t.effort ? `, \`model_reasoning_effort = "${t.effort}"\`` : ""} in config.toml)`;
}

const ASK_TOOL = { "claude-code": "AskUserQuestion", antigravity: "ask_question", codex: null };

/** The additionalContext / systemMessage line for a v2 recommendation. */
export function formatAdvice(current, rec, { costNote = false, desktop = false } = {}) {
  const { harness, inHarness, ideal, quota, verdict } = rec;
  const options = ['"Continue as is"', inHarness ? '"Switch first"' : null, ideal ? '"Switch harness"' : null].filter(Boolean);
  const optText = options.length === 2 ? `${options[0]} and ${options[1]}` : `${options.slice(0, -1).join(", ")} and ${options.at(-1)}`;
  const tool = ASK_TOOL[harness];
  const meta = ARCHETYPES[verdict.archetype];
  const now = `${describe(current)}${current.source === "settings" || current.source === "env" ? " (its configured default; the session may differ)" : ""}`;
  const parts = [
    `Dodd model advice (from the dodd plugin's hook). Ask first: before any work on this request (no tool call, no edit), ask the user one question, ${tool ? `with ${tool} when you have it (options ${optText})` : `(options ${optText})`}, else as the one line ending a short reply. Never change the model, effort or harness yourself.`,
  ];
  const lead = `The question says: this looks like ${meta?.label ?? KIND_LABEL[verdict.kind] ?? "this task"}${meta ? ` (about ${verdict.weight === "long" && meta.weight !== "long" ? "45+ min" : meta.duration})` : ""} and the session runs ${now} in ${HARNESS_LABEL[harness]}`;
  if (quota) {
    parts.push(`${lead}; its ${quota.window === "5h" ? "5-hour" : "7-day"} limit is ${Math.round(quota.usedPct)}% used (the advisor's line is ${quota.threshold}% for work this long), so the task could stall part way.`);
  } else if (inHarness && !ideal) {
    parts.push(`${lead}; ${targetText(inHarness, harness)} would be ${inHarness.why}.`);
  } else {
    parts.push(`${lead}.`);
  }
  if (ideal) {
    parts.push(
      `Ideal: ${HARNESS_LABEL[ideal.harness]} with ${targetText(ideal, ideal.harness)} (${ideal.why}${ideal.quotaNote ? `; ${ideal.quotaNote}` : ""}).`,
      inHarness ? `Best in ${HARNESS_LABEL[harness]}: ${targetText(inHarness, harness)} (${inHarness.why}).` : `Best in ${HARNESS_LABEL[harness]}: the current model already fits.`,
    );
  }
  if (inHarness) parts.push(`It gives the switch in this harness: ${switchHow(harness, inHarness, { desktop })}.`);
  if (ideal) parts.push(`On "Switch harness": give the user a one-line handoff prompt in its own code block to paste into a new ${HARNESS_LABEL[ideal.harness]} session (the request restated in one sentence, with the workspace path), then stop.`);
  parts.push(
    `On "Continue as is": carry on with the request at once.${inHarness ? ' On "Switch first": stop and wait; the user switches, then sends a short message such as "go", and the original request still stands (never ask them to repeat it).' : ""}`,
  );
  if (costNote && inHarness) parts.push(COST_NOTE);
  parts.push('Saying "keep this model" stops these suggestions for the session.');
  return parts.join(" ");
}

/** v1 entry kept for callers: a Claude Code in-harness suggestion. */
export function formatSuggestion(kind, current, rec, { costNote }) {
  const archetype = { light: "lookup", edit: "small-edit", heavy: "deep-rca-security" }[kind] ?? null;
  return formatAdvice(current, { harness: "claude-code", inHarness: rec, ideal: null, quota: null, verdict: { kind, archetype, weight: ARCHETYPES[archetype]?.weight } }, { costNote });
}

const changed = (a, b) =>
  !!a &&
  !!b &&
  ((a.family && b.family && a.family !== b.family) ||
    (a.model && b.model && a.model !== b.model && (familyOf(a.model) !== familyOf(b.model) || (!familyOf(a.model) && !familyOf(b.model)))) ||
    (a.effort && b.effort && a.effort !== b.effort));

// A model known only from configuration (settings.json, env) is a guess about the
// session: good enough to advise on, never a baseline for change detection.
const trusted = (c) => c.source !== "settings" && c.source !== "env";

// ---------------------------------------------------------------------------
// The decision for one prompt (pure apart from the lazy readers)

/**
 * Updates `state` in place and returns the context line, or null.
 * `readNow` returns the current { model, family, effort, toolCalls, source }.
 * opts: { harness, quotas: () => readings, context: () => enrich() } (all lazy).
 */
export function decide(state, prompt, readNow, now = new Date().toISOString(), opts = {}) {
  const harness = opts.harness ?? "claude-code";
  state.prompts = (state.prompts ?? 0) + 1;
  state.suggestions ??= [];
  state.events ??= [];
  const n = state.prompts;
  const log = (e) => {
    state.events.push({ at: now, prompt: n, ...e });
    if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
  };
  if (state.stopped) return null;
  const text = String(prompt ?? "");

  if (DECLINE_RE.test(text)) {
    state.stopped = { reason: "declined", at: now, prompt: n };
    log({ action: "declined" });
    return "Dodd model advice is now off for this session, as the user asked; confirm it in a few words, and carry on with any request a model-advice question had paused.";
  }
  if (/^\s*\//.test(text)) return null; // a slash command, not a task

  const last = state.suggestions[state.suggestions.length - 1];
  // A suggestion is watched for a switch for RECHECK_EVERY prompts; after that the
  // next due check still sees a change through `observed`.
  if (last && !last.settled && n - last.prompt > RECHECK_EVERY) last.settled = "ignored";
  const waiting = !!last && !last.settled;
  const pending = state.pending ?? null; // a verdict from a prompt whose model was unknown
  // A scheduled check that lands on an unclear prompt ("yes", "go ahead") stays
  // armed: the following prompts are classified until one is clear, for at most
  // RECHECK_EVERY prompts, instead of skipping the whole interval.
  const scheduled = n === 1 || (n - 1) % RECHECK_EVERY === 0;
  if (state.armed && (scheduled || n - state.armed >= RECHECK_EVERY)) state.armed = null;
  const due = scheduled || !!state.armed;
  if (!due && !waiting && !pending) return null;

  const current = readNow();
  const known = !!(current.family || current.effort || current.model);

  // A change since the last suggestion (or since the last check): acknowledge once, then stop.
  if (known && trusted(current) && changed(state.observed, current)) {
    state.stopped = { reason: "changed", at: now, prompt: n, from: state.observed, to: pick(current) };
    log({ action: "changed", current: pick(current) });
    if (waiting) {
      last.settled = "taken";
      return `Dodd model advice: the session now runs ${describe(current)}, changed since the last suggestion; acknowledge it in a few words, then carry on with the request that suggestion paused, if it is still waiting. No more model advice this session.`;
    }
    return null;
  }
  if (known && trusted(current)) state.observed = pick(current);

  let verdict;
  let context = null;
  if (due) {
    try {
      context = opts.context ? opts.context(text) : null;
    } catch {
      context = null;
    }
    verdict = classify(text, { progress: current.toolCalls ?? 0, context, catalog: opts.catalog ?? defaultCatalog() });
    state.pending = null;
    if (verdict.clear) state.armed = null;
    else if (scheduled) state.armed = n;
    if (!known) {
      // The first prompt of a fresh session: keep the verdict for the next prompt.
      if (verdict.clear) state.pending = { kind: verdict.kind, archetype: verdict.archetype, weight: verdict.weight, prompt: n, author: context?.author?.family ?? null };
      if (scheduled) log({ action: "deferred", kind: verdict.kind, archetype: verdict.archetype, clear: verdict.clear, scores: verdict.scores });
      return null;
    }
  } else if (pending && known) {
    const archetype = pending.archetype ?? { light: "lookup", edit: "small-edit", heavy: "deep-rca-security" }[pending.kind] ?? null;
    verdict = { kind: pending.kind, archetype, weight: pending.weight ?? ARCHETYPES[archetype]?.weight ?? null, duration: ARCHETYPES[archetype]?.duration ?? null, clear: true, scores: null, signals: [] };
    context = pending.author ? { author: { family: pending.author } } : null;
    state.pending = null;
  } else {
    if (pending && n - pending.prompt >= RECHECK_EVERY) state.pending = null;
    return null;
  }

  if (!verdict.clear) {
    if (scheduled) log({ action: "skip", why: "unclear", kind: verdict.kind, scores: verdict.scores, current: pick(current) });
    return null;
  }
  const catalog = opts.catalog ?? defaultCatalog();
  const early = n <= 2 || (current.toolCalls == null ? n <= RECHECK_EVERY : current.toolCalls < 10);
  const modelId = current.model ?? current.family ?? null;
  if (modelId && !matchModel(harness, modelId, catalog)) {
    state.unknownModel = { model: modelId, harness, at: now };
    log({ action: "skip", why: "unknown-model", model: modelId, harness });
    return null;
  }
  delete state.unknownModel;
  // A small request is not stopped for a question: it is over sooner than a switch. Only a model that spends a
  // scarce pool (credits, a weekly quota) is still offered a cheaper one.
  if ((verdict.archetype === "lookup" || verdict.archetype === "small-edit") && !scarcePool(harness, current, catalog)) {
    log({ action: "skip", why: "small", kind: verdict.kind, archetype: verdict.archetype, current: pick(current) });
    return null;
  }
  let quotas = null;
  try {
    quotas = opts.quotas ? opts.quotas() : null;
  } catch {
    quotas = null;
  }
  const rec = advise(verdict, current, { harness, early, quotas, context, catalog });
  if (!rec) {
    log({ action: "skip", why: "fits", kind: verdict.kind, archetype: verdict.archetype, current: pick(current) });
    return null;
  }
  if (state.suggestions.length >= MAX_SUGGESTIONS) {
    log({ action: "skip", why: "cap", kind: verdict.kind });
    return null;
  }
  if (state.suggestions.some((s) => s.key === rec.key)) {
    log({ action: "skip", why: "repeat", kind: verdict.kind });
    return null;
  }
  if (waiting) last.settled = "ignored";
  const costNote = !state.costNoteShown && !!rec.inHarness;
  if (costNote) state.costNoteShown = true;
  state.suggestions.push({
    at: now,
    prompt: n,
    kind: verdict.kind,
    archetype: verdict.archetype,
    key: rec.key,
    family: rec.inHarness?.family ?? null,
    effort: rec.inHarness?.effort ?? null,
    ideal: rec.ideal?.harness ?? null,
    quota: rec.quota ? `${rec.quota.window}:${Math.round(rec.quota.usedPct)}` : null,
    from: pick(current),
  });
  log({ action: "suggest", kind: verdict.kind, archetype: verdict.archetype, rec: rec.key, signals: verdict.signals, current: pick(current) });
  return formatAdvice(current, rec, { costNote, desktop: opts.desktop });
}

const pick = (c) => ({ model: c.model ?? null, family: c.family ?? null, effort: c.effort ?? null });

// ---------------------------------------------------------------------------
// One hook call, for any harness

const HARNESS_ALIASES = { claude: "claude-code", "claude-code": "claude-code", antigravity: "antigravity", agy: "antigravity", codex: "codex" };

/** The current model for a non-Claude harness (Antigravity, Codex), cached in state for Antigravity. */
function readOther(harness, input, env, state) {
  const dirs = harnessDirs(env);
  if (harness === "antigravity") {
    const fromPrompt = parseAgySettingsChange(input.raw_prompt ?? "");
    if (fromPrompt) state.agyModel = fromPrompt;
    let m = state.agyModel ?? null;
    if (!m) {
      const r = readAntigravity({ dir: dirs.antigravity, conversationId: input.session_id, transcriptPath: input.transcript_path });
      if (r.model) m = state.agyModel = { label: r.label, name: r.name, model: r.model, effort: r.effort };
    }
    return { harness, model: m?.model ?? null, label: m?.name ?? null, family: familyOf(m?.model), effort: m?.effort ?? null, toolCalls: null, source: m ? "settings-change" : null };
  }
  const r = readCodex({ dir: dirs.codex, transcriptPath: input.transcript_path });
  return { harness, model: r.model, label: r.model, family: familyOf(r.model), effort: r.effort, toolCalls: null, source: r.source === "config" ? "settings" : r.source };
}

/**
 * The advice line for one prompt, or null. `input` is a Claude-style hook payload
 * ({ session_id, cwd, prompt, transcript_path, agent_id }) plus `raw_prompt` (the
 * prompt before any cleaning; Antigravity's carries <USER_SETTINGS_CHANGE>).
 */
export function adviseForHook(input, env = process.env, { now = new Date().toISOString(), timing = false } = {}) {
  if (env.DODD_MODEL_ADVICE === "0") return null;
  if (!input || input.agent_id) return null; // a subagent's prompt: the main session gets the advice
  // T3 delivers a delegation as an ordinary prompt without agent_id. Only
  // the delegating session can act on model advice for this assignment.
  if (isT3Assignment(input.prompt, env)) return null;
  const sessionId = input.session_id;
  if (!sessionId) return null;
  const home = workspace(input.cwd, env);
  if (!home) return null;
  const t0 = process.hrtime.bigint();
  const harness = HARNESS_ALIASES[String(input.harness ?? env.DODD_HARNESS ?? "claude-code").toLowerCase()] ?? "claude-code";
  const file = statePath(home, sessionId);
  const state = readState(file);

  // Antigravity may call PreInvocation more than once for one user prompt: count each prompt once.
  if (harness === "antigravity") {
    const key = createHash("sha1").update(String(input.raw_prompt ?? input.prompt ?? "")).digest("hex").slice(0, 16);
    if (state.lastPromptKey === key) return null;
    state.lastPromptKey = key;
  }

  const readNow =
    harness === "claude-code"
      ? () => {
          const c = readCurrent(input.transcript_path, env);
          if (!c.model && !c.family) {
            // Prompt #1: no assistant entry yet. This session's statusline reading, else the configured default.
            const q = readClaudeCode({ dir: harnessDirs(env).claude, sessionId, projectDirs: [input.cwd, home].filter(Boolean), env });
            if (q.model) {
              c.model = q.model;
              c.family = familyOf(q.model);
              c.source = q.source;
            }
            if (!c.effort && q.effort) c.effort = q.effort;
          }
          return c;
        }
      : () => readOther(harness, input, env, state);
  // Antigravity's prompt names the model when it changes: record it on every prompt.
  if (harness === "antigravity") {
    const fromPrompt = parseAgySettingsChange(input.raw_prompt ?? "");
    if (fromPrompt) state.agyModel = fromPrompt;
  }
  let memo;
  const catalog = loadCatalog(home);
  const quotas = () => (memo ??= readQuotas({ env, current: harness, sessionId, transcriptPath: input.transcript_path, rawPrompt: input.raw_prompt ?? null, projectDirs: [input.cwd, home].filter(Boolean) }));
  const context = (text) => enrich(home, text, proseOf(text), sessionId);
  const line = decide(state, input.prompt, readNow, now, { harness, quotas, context, catalog, desktop: env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop" });
  state.updated = now;
  state.harness = harness;
  if (timing || env.DODD_MODEL_ADVICE_TIMING === "1") state.lastMs = Number(process.hrtime.bigint() - t0) / 1e6;
  writeState(file, state);
  return line;
}

// ---------------------------------------------------------------------------
// Entry point (Claude Code UserPromptSubmit)

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    setTimeout(done, 2000).unref();
  }).finally(() => process.stdin.destroy());
}

export async function main(env = process.env) {
  if (env.DODD_MODEL_ADVICE === "0") return;
  const raw = await readStdin();
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch {
    return;
  }
  if (input.hook_event_name && input.hook_event_name !== "UserPromptSubmit") return;
  const line = adviseForHook({ ...input, raw_prompt: input.prompt }, env);
  if (line) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: line } }));
}

const isMain = isMainModule(import.meta.url);
if (isMain) {
  main().catch(() => {
    // fail open
  });
}
