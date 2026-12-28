// Codex hook adapter for the Dodd plugin: the pre-compaction checkpoint and the session
// facts (T-0118), and the lessons, git guard, presence, notices, model advice, the Stop
// log reminder and verify on Stop. Installed into <codex home>/hooks.json by
// `codex-sync.mjs` (the hooks piece); Codex runs a non-managed hook only after the user
// trusts it in /hooks.
//
//   node codex-hook.mjs precompact    --ws <workspace>   PreCompact: append the session facts
//   node codex-hook.mjs postcompact   --ws <workspace>   PostCompact: write the local checkpoint
//   node codex-hook.mjs stop          --ws <workspace>   Stop: append the session facts; the
//                                                        log reminder (lessons-hook.mjs stop)
//   node codex-hook.mjs session-start --ws <workspace>   SessionStart: lessons-hook.mjs session-start
//                                                        (always-on lessons, the session line,
//                                                        approval, other sessions, a hold), and
//                                                        after a compaction the checkpoint line
//   node codex-hook.mjs prompt        --ws <workspace>   UserPromptSubmit: lessons-hook.mjs prompt
//                                                        (prompt lessons, notices) and model advice
//   node codex-hook.mjs tool          --ws <workspace>   PreToolUse (Bash, apply_patch, mcp__*):
//                                                        the git guard (and its hold and outward-
//                                                        text checks) and lessons-hook.mjs tool for
//                                                        Bash and MCP; for apply_patch each target
//                                                        file is checked as Edit or Write with
//                                                        lessons-hook.mjs tool --guards-only
//   node codex-hook.mjs verify        --ws <workspace>   Stop: verify-hook.mjs (the Worktrees
//                                                        pack's wt verify --quick); its own
//                                                        handler, with a 600 s timeout
//
// Codex's input has the Claude Code names (session_id, transcript_path, cwd,
// hook_event_name, model; source on SessionStart; prompt on UserPromptSubmit; tool_name,
// tool_input and tool_use_id on PreToolUse, where a shell call is `Bash` with
// { command }, a file edit is `apply_patch` with { command: <patch> } and an MCP call is
// mcp__<server>__<tool>; stop_hook_active on Stop). PostCompact carries no summary; the
// rollout's latest `compacted` record does when Codex wrote it in clear (remote
// compaction keeps it encrypted, and then the checkpoint holds only the facts).
//
// Output, per Codex's hook output parser (codex-rs/hooks/src/schema.rs and
// engine/output_parser.rs; every wire type rejects unknown fields, so each answer is built
// here from the known fields only, never passed through):
//   SessionStart, UserPromptSubmit  { hookSpecificOutput: { hookEventName, additionalContext } }, or nothing
//   PreToolUse    { hookSpecificOutput: { hookEventName, permissionDecision: "deny",
//                 permissionDecisionReason, additionalContext? } }, or only additionalContext,
//                 or nothing. Codex rejects permissionDecision "ask" (and "allow" without
//                 updatedInput), so a Dodd guard that would ask denies here, with its reason
//                 and a line saying the user can run it themselves.
//   Stop          { decision: "block", reason } (the reason continues the turn), else {}
//   PreCompact, PostCompact  nothing (continue: false would stop Codex)
// Exit 0 always, nothing on stderr; each mode but verify has a self-stop timer.
// Off: DODD_CHECKPOINT=0 (facts and checkpoint), DODD_LESSONS=0 (facts, checkpoint and
// lessons), and the switches of each part (DODD_LESSONS_TOOL, DODD_LESSONS_STOP,
// DODD_GIT_GUARD, DODD_OUTWARD_GUARD, DODD_PRESENCE, DODD_NOTICES, DODD_MODEL_ADVICE,
// DODD_VERIFY_ON_STOP).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectFacts } from "../../../packages/lessons/src/facts.mjs";
import { latestCompactionSummary, writeCheckpoint } from "../../../packages/lessons/src/checkpoint.mjs";
import { checkpointFile } from "../../../packages/lessons/src/session-home.mjs";
import { findWorkspace } from "../../../packages/lessons/src/store.mjs";
import { stateDirOf } from "../../../packages/lessons/src/names.mjs";
import { activeHold } from "../../../packages/core-lib/src/notices.mjs";
import { gitInfo } from "../../../packages/core-lib/src/presence.mjs";
import { scanOutward } from "../../../ops/scripts/lib/leak-rules.mjs";
import { readStdin } from "./hook-input.mjs";
import { decide as decideGitGuard, holdDecision, mergesByTool, outwardDecision, repoOfOrigin } from "./git-guard-lib.mjs";
import { TOO_LONG } from "./guard-answers.mjs";
import { answerInTime, needsClock } from "./guard-clock.mjs";
import { decide as decideVerify } from "./verify-hook.mjs";
import { adviseForHook } from "./model-advisor.mjs";

// A rejected lessons import still leaves the adapter's own git guard available.
const lessons = await import("./lessons-hook.mjs").catch(() => null);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, "..", "..", "..");

/** The modes, and how long each may run before it stops itself (under its handler timeout). */
export const MODES = ["precompact", "postcompact", "stop", "session-start", "prompt", "tool", "verify"];
const SELF_STOP_MS = { precompact: 3000, postcompact: 3000, stop: 8000, "session-start": 8000, prompt: 8000, tool: 13000 };
/** Stop starting more lesson checks close to the handler deadline. In-process
 *  synchronous calls cannot be interrupted by the self-stop timer. */
const BUDGET_MS = { stop: 6000, "session-start": 7000, prompt: 6000, tool: 11000 };
const LESSONS_TIMEOUT_MS = 6000;
/** The line added to a guard that would ask: Codex's PreToolUse cannot ask. */
export const ASK_NOTE = "Dodd would ask the user before this call, and Codex hooks cannot ask, so it is blocked. Give the user the exact command, its folder and why; if they agree, they run it themselves in a terminal.";

const text = (v) => (typeof v === "string" ? v.trim() : "");

/**
 * The names and types of a Codex hook payload's fields (never their values), once per event,
 * in <workspace>/.dodd/codex/hook-payloads.json: the record that confirms the real payloads
 * match what this adapter reads (docs/codex.md, "Checking the real payloads").
 */
function recordPayloadShape(ws, sessionId, mode, input) {
  try {
    const file = path.join(ws, ".dodd", "codex", "hook-payloads.json");
    let all = {};
    try {
      all = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      /* first one */
    }
    if (all[mode]) return;
    all[mode] = { at: new Date().toISOString(), session: String(sessionId).slice(0, 8), fields: Object.fromEntries(Object.entries(input ?? {}).map(([k, v]) => [k, v === null ? "null" : Array.isArray(v) ? "array" : typeof v])) };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(all, null, 2)}\n`);
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    /* fail open */
  }
}

/** Run lessons-hook in-process with a Claude-shaped payload; its JSON answer, or null. Never throws. */
function runLessonsHook(args, payload, env, deadline, offLine) {
  if (!lessons || deadline - Date.now() < 300) return null;
  try {
    const { runLessons, STAGE_CHECK_BUDGET_MS } = lessons;
    const mode = args[0];
    const guardsOnly = args.includes("--guards-only");
    // The remote checks of a push are synchronous and the self-stop timer cannot cut them: they
    // get what is left of the budget (capped), so the guard's answer lands inside the timeout.
    const stageBudgetMs = Math.max(0, Math.min(STAGE_CHECK_BUDGET_MS, deadline - Date.now() - 2000));
    const out = runLessons(mode, payload, { env, guardsOnly, stageBudgetMs, offLine });
    return out && typeof out === "object" ? out : null;
  } catch {
    return null;
  }
}

/** The shell command of a Codex `Bash` call ({ command } as a string, or an argv list). */
export function commandText(toolInput) {
  if (typeof toolInput === "string") return toolInput;
  const c = toolInput?.command ?? toolInput?.cmd;
  if (Array.isArray(c)) return c.map(String).join(" ");
  return typeof c === "string" ? c : "";
}

/** The patch text of a Codex `apply_patch` call. */
export function patchText(toolInput) {
  if (typeof toolInput === "string") return toolInput;
  for (const k of ["command", "input", "patch"]) if (typeof toolInput?.[k] === "string") return toolInput[k];
  return "";
}

/**
 * The files a Codex patch writes, each as the Claude tool it amounts to: `*** Add File:` and
 * `*** Move to:` create a file (Write); `*** Update File:` and `*** Delete File:` change one
 * (Edit). Paths are resolved against cwd; each tool and path once.
 */
export function patchTargets(patch, cwd = process.cwd()) {
  const out = [];
  const seen = new Set();
  for (const line of String(patch ?? "").split(/\r?\n/)) {
    const m = /^\*\*\* (Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line);
    if (!m || !m[2]) continue;
    const tool = m[1] === "Add File" || m[1] === "Move to" ? "Write" : "Edit";
    const file = path.resolve(cwd || process.cwd(), m[2]);
    const key = `${tool}\n${file}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ tool, file });
  }
  return out;
}

/** Files whose new text the guard compares (guard-program.mjs). */
const COMPARED_RE = /[\\/](?:settings(?:\.local)?|hooks|installed_plugins)\.json$/i;
/** What a patch does to one of these files, as the input of Claude Code's tools: its whole text, or each hunk as an edit. {} for another file, or when it can't be told. */
export function patchEdits(patch, file, cwd = process.cwd()) {
  if (!COMPARED_RE.test(file)) return {};
  let kind = "";
  let lines = [];
  const edits = [];
  const flush = () => {
    if (lines.some((l) => /^[-+]/.test(l))) edits.push({ old_string: lines.filter((l) => l[0] !== "+").map((l) => l.slice(1)).join("\n"), new_string: lines.filter((l) => l[0] !== "-").map((l) => l.slice(1)).join("\n") });
    lines = [];
  };
  for (const line of String(patch ?? "").split(/\r?\n/)) {
    const m = /^\*\*\* (?:(Add File|Update File|Delete File|Move to):\s*(.+?)\s*$|End Patch)/.exec(line);
    if (m) {
      if (kind) flush();
      if (m[1] === "Move to" || (m[1] === "Delete File" && path.resolve(cwd, m[2]) === file)) return {};
      if (kind && m[1] && path.resolve(cwd, m[2]) === file) return {};
      kind = m[1] && path.resolve(cwd, m[2]) === file ? m[1] : "";
    } else if (kind && line.startsWith("@@")) flush();
    else if (kind) lines.push(line || " ");
  }
  if (!edits.length) return {};
  return edits.length === 1 && !edits[0].old_string ? { content: edits[0].new_string } : { edits };
}

/** The git guard for one shell call: deny (protected checkout, protected branch), else the answer for
 *  a release hold or outward text with a finding, else null. The same order as git-guard.mjs. */
function gitGuardVerdict(input, env, ws) {
  if (env.DODD_GIT_GUARD === "0") return null;
  try {
    let v = decideGitGuard(input, { home: ws, folderKnown: false }); // cwd is the session's folder; the command's own isn't in the call.
    if (!v && ws) {
      const stateDir = stateDirOf(ws);
      v = holdDecision(input, { holdFor: (repo) => activeHold(stateDir, repo), cwdRepo: () => gitInfo(input.cwd, repoOfOrigin).repo });
    }
    if (!v && env.DODD_OUTWARD_GUARD !== "0") {
      try {
        v = outwardDecision(input, { scan: (t) => scanOutward(t, CORE), repoOf: (dir) => gitInfo(dir, repoOfOrigin).repo, env });
      } catch {
        /* its own fail-open */
      }
    }
    return v?.decision ? { decision: v.decision === "ask" ? "ask" : "deny", reason: text(v.reason) || "Dodd git guard." } : null;
  } catch {
    return null;
  }
}

/** A lessons-hook PreToolUse answer: its gate (deny or ask) and its context. */
function fromLessons(out, decisions, contexts) {
  const o = out?.hookSpecificOutput;
  if (!o || typeof o !== "object") return;
  if (o.permissionDecision === "deny" || o.permissionDecision === "ask") decisions.push({ decision: o.permissionDecision, reason: text(o.permissionDecisionReason) || "Gated by a Dodd lesson guard." });
  if (text(o.additionalContext)) contexts.push(o.additionalContext.trim());
}

/** PreToolUse: the decisions and context for one Codex tool call (Claude-shaped input). */
function toolVerdict(input, env, ws, deadline) {
  const name = String(input.tool_name ?? "");
  const cwd = input.cwd || ws || process.cwd();
  const decisions = [];
  const contexts = [];
  const denied = () => decisions.some((d) => d.decision === "deny");
  const fileGuards = (targets, patch) => {
    for (const t of targets) {
      // Stop at the first deny; out of time, the rest is not checked (fail open).
      if (denied() || deadline - Date.now() < 300) break;
      fromLessons(runLessonsHook(["tool", "--guards-only"], { ...input, tool_name: t.tool, tool_input: { file_path: t.file, ...patchEdits(patch, t.file, cwd) } }, env, deadline), decisions, contexts);
    }
  };
  if (name === "Bash" || name === "PowerShell") {
    const command = commandText(input.tool_input);
    const shell = { ...input, tool_name: name, tool_input: { command } };
    const g = gitGuardVerdict(shell, env, ws);
    if (g) decisions.push(g);
    if (!denied()) fromLessons(runLessonsHook(["tool"], shell, env, deadline), decisions, contexts);
    // A patch run through the shell: its files get the same guard check as apply_patch.
    if (!denied() && /^\*\*\* Begin Patch/m.test(command)) fileGuards(patchTargets(command, cwd), command);
  } else if (name === "apply_patch") {
    fileGuards(patchTargets(patchText(input.tool_input), cwd), patchText(input.tool_input));
  } else if (name.startsWith("mcp__")) {
    const args = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
    const g = mergesByTool(name) ? gitGuardVerdict({ ...input, tool_input: args }, env, ws) : null;
    if (g) decisions.push(g);
    if (!denied()) fromLessons(runLessonsHook(["tool"], { ...input, tool_input: args }, env, deadline), decisions, contexts);
  }
  return { decisions, contexts };
}

/** The PreToolUse answer for Codex: deny wins; an ask becomes a deny with ASK_NOTE. */
export function toolOutput({ decisions = [], contexts = [] }) {
  const out = { hookEventName: "PreToolUse" };
  const deny = decisions.filter((d) => d.decision === "deny");
  const asks = decisions.filter((d) => d.decision === "ask");
  if (deny.length) {
    out.permissionDecision = "deny";
    out.permissionDecisionReason = deny.map((d) => d.reason).join("\n\n");
  } else if (asks.length) {
    out.permissionDecision = "deny";
    out.permissionDecisionReason = `${asks.map((d) => d.reason).join("\n\n")}\n\n${ASK_NOTE}`;
  }
  const context = contexts.filter(Boolean).join("\n\n");
  if (context) out.additionalContext = context;
  if (!out.permissionDecision && !out.additionalContext) return "";
  return JSON.stringify({ hookSpecificOutput: out });
}

const contextOutput = (event, parts) => {
  const context = parts.map(text).filter(Boolean).join("\n\n");
  return context ? JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: context } }) : "";
};
const stopOutput = (reasons, message = "") => {
  const reason = reasons.map(text).filter(Boolean).join("\n\n");
  const systemMessage = text(message);
  return JSON.stringify({ ...(reason ? { decision: "block", reason } : {}), ...(systemMessage ? { systemMessage } : {}) });
};

/**
 * What the hook does for one Codex event; returns the stdout text (for the selftest too).
 * opts: { env, ws (the workspace, else found from cwd), now, started (ms epoch: the budgets count from it),
 * verifyMs (when verify on Stop is cut off; verify-hook.mjs has the default) }.
 */
export function runCodexHook(mode, input, { env = process.env, ws: wsArg = null, now = new Date(), started = Date.now(), verifyMs, offLine } = {}) {
  const empty = mode === "stop" || mode === "verify" ? "{}" : "";
  try {
    if (!MODES.includes(mode)) return "";
    const payload = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const ws = wsArg ?? findWorkspace(payload.cwd || process.cwd(), env);
    const sessionId = payload.session_id;
    const transcriptPath = payload.transcript_path ?? null;
    if (ws && sessionId) recordPayloadShape(ws, sessionId, mode, payload);
    const factsOff = env.DODD_CHECKPOINT === "0" || env.DODD_LESSONS === "0";
    // Lessons read the workspace from DODD_HOME and name the harness from DODD_HARNESS.
    const childEnv = { ...env, DODD_HARNESS: "codex", ...(ws ? { DODD_HOME: ws } : {}) };
    const cwd = payload.cwd || ws || process.cwd();
    const deadline = started + (BUDGET_MS[mode] ?? LESSONS_TIMEOUT_MS);

    if (mode === "precompact" || mode === "postcompact") {
      if (factsOff || !ws || !sessionId) return "";
      if (mode === "precompact") collectFacts(ws, { sessionId, transcriptPath, harness: "codex", event: `precompact:${payload.trigger ?? "unknown"}`, now });
      else writeCheckpoint(ws, { sessionId, harness: "codex", trigger: payload.trigger ?? null, summary: transcriptPath ? latestCompactionSummary(transcriptPath) : null, transcriptPath, now });
      return "";
    }

    if (mode === "stop") {
      // The facts first: the existing behavior of this handler, and the one written once.
      if (!factsOff && ws && sessionId) {
        try {
          collectFacts(ws, { sessionId, transcriptPath, harness: "codex", event: "stop", now });
        } catch {
          /* fail open */
        }
      }
      const out = runLessonsHook(["stop"], { session_id: sessionId, transcript_path: transcriptPath, cwd, hook_event_name: "Stop", stop_hook_active: Boolean(payload.stop_hook_active), last_assistant_message: payload.last_assistant_message ?? "" }, childEnv, deadline);
      return stopOutput(out?.decision === "block" ? [out.reason] : []);
    }

    if (mode === "verify") {
      const v = decideVerify({ ...payload, cwd, hook_event_name: "Stop" }, childEnv, { deadlineMs: verifyMs });
      return stopOutput(v?.decision === "block" ? [v.reason] : [], v?.systemMessage);
    }

    if (mode === "session-start") {
      const source = text(payload.source) || "startup";
      const out = runLessonsHook(["session-start"], { session_id: sessionId, transcript_path: transcriptPath, cwd, hook_event_name: "SessionStart", source }, childEnv, deadline, offLine);
      const ctx = text(out?.hookSpecificOutput?.additionalContext);
      // The lessons hook names the session when the workspace has lessons; otherwise say it here.
      const sessionLine = sessionId && !ctx.includes(`session_id: ${sessionId}`) ? `Record this session in a session log as session_id: ${sessionId} with harness: codex.` : "";
      let checkpointLine = "";
      if (source === "compact" && ws && sessionId && !factsOff) {
        const file = checkpointFile(ws, sessionId);
        if (fs.existsSync(file)) checkpointLine = `Dodd: a checkpoint of this session from before the compaction is in ${path.relative(ws, file).replace(/\\/g, "/")} (decisions, changes, open items, ids). Read it when you need them, and when you log the session (dodd:session-summary).`;
      }
      return contextOutput("SessionStart", [sessionLine, ctx, checkpointLine]);
    }

    if (mode === "prompt") {
      const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
      const out = runLessonsHook(["prompt"], { session_id: sessionId, transcript_path: transcriptPath, cwd, hook_event_name: "UserPromptSubmit", prompt }, childEnv, deadline);
      let advice = null;
      try {
        advice = adviseForHook({ session_id: sessionId, transcript_path: transcriptPath, cwd, prompt, raw_prompt: prompt, harness: "codex" }, childEnv);
      } catch {
        advice = null;
      }
      return contextOutput("UserPromptSubmit", [out?.hookSpecificOutput?.additionalContext, advice]);
    }

    // tool
    const claudeInput = { session_id: sessionId, transcript_path: transcriptPath, cwd, hook_event_name: "PreToolUse", tool_name: String(payload.tool_name ?? ""), tool_input: payload.tool_input ?? {}, tool_use_id: payload.tool_use_id ?? null };
    return toolOutput(toolVerdict(claudeInput, childEnv, ws, deadline));
  } catch {
    return empty;
  }
}

async function main() {
  // Nothing on stderr, ever: Codex shows it, and a child's notes are not for the user.
  process.stderr.write = () => true;
  const mode = process.argv[2];
  if (!MODES.includes(mode)) return;
  const started = Date.now();
  if (SELF_STOP_MS[mode]) setTimeout(() => process.exit(0), SELF_STOP_MS[mode]).unref();
  const i = process.argv.indexOf("--ws");
  const ws = i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : null;
  let input = null;
  try {
    input = JSON.parse((await readStdin()) || "{}");
  } catch {
    input = null;
  }
  // Unreadable input: no lessons, no guard, no facts; Stop still gets the JSON it wants.
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    if (mode === "stop" || mode === "verify") process.stdout.write("{}");
    return;
  }
  const home = ws ? findWorkspace(ws, { DODD_HOME: ws }) ?? null : null;
  const offLine = await lessons?.sessionOffLine(mode, input.cwd, home ? { ...process.env, DODD_HOME: home } : process.env);
  const how = { ws: home, started, offLine };
  const answer = mode === "tool" && needsClock(commandText(input.tool_input)) ? answerInTime(import.meta.url, "runCodexHook", [mode, input, how]) : null;
  const out = answer?.late ? toolOutput({ decisions: [{ decision: "deny", reason: TOO_LONG }] }) : answer ? answer.value : runCodexHook(mode, input, how);
  if (out) process.stdout.write(out);
}

const self = path.resolve(process.argv[1] ?? "").replace(/\\/g, "/").toLowerCase();
if (self.endsWith("/codex-hook.mjs")) main().catch(() => {}).finally(() => (process.exitCode = 0));
