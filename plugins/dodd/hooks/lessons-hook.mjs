// Claude Code hook: inject matching Dodd lessons into the session, and keep the
// learning loop closed at the end of it.
//
//   node lessons-hook.mjs session-start   SessionStart: the always-on set, a session key, an import warning
//   node lessons-hook.mjs prompt          UserPromptSubmit: lessons whose keywords are in the prompt
//   node lessons-hook.mjs tool            PreToolUse: lessons whose tool/input regexes match the call;
//                                         a matching lesson with `guard` gates the call (ask or deny);
//                                         for Bash and PowerShell, also runs the git guard in the same
//                                         process (git-guard.mjs) and combines the result (deny wins)
//   node lessons-hook.mjs tool --guards-only
//                                         PreToolUse for Edit, Write and MultiEdit: only guard lessons
//                                         are evaluated; plain lessons never inject on file edits, and
//                                         a call no guard's tools regex matches exits without state or log
//                                         (both tool modes also ask before a shell command or file
//                                         edit that names the lesson approval state or the approve
//                                         route: approvalGuard)
//   node lessons-hook.mjs stop            Stop (the end of each turn): a reminder to log a substantial
//                                         session that has no log yet (re-armed after 40 more tool calls,
//                                         at most 3 a session); opt-in, a self-check of completion claims
//
// Reads the hook's JSON input on stdin and prints its JSON output, or nothing. Each
// lesson is injected at most once per session and agent (reset after a compaction, when
// the context no longer holds it); guards apply every time. Every injection is logged
// to <workspace>/.dodd/lessons/fired.jsonl.
//
// Lessons come through the approval state (docs/lessons.md, "Approving lesson changes"):
// a change waits for the user's click on the dashboard while the approved version stays
// active, and a damaged state serves no lessons, guards included (session start says so).
//
// Fail open, always: any error, a missing workspace or an empty store exits 0 silently.
//   DODD_LESSONS=0            lessons off (the git guard has its own switch)
//   DODD_LESSONS_TOOL=0       the tool part off, --guards-only included (each call costs one Node
//                             start, ~0.3 s on Windows)
//   DODD_LESSONS_STOP=0       the Stop reminder off (scheduled Claude jobs set this)
//   DODD_LESSONS_SELFCHECK=1  the Stop self-check of completion claims on
//   DODD_PRESENCE=0           the presence feed off (each entry point records the session in
//                             <workspace>/.dodd/presence/<session>.json; see presence())

import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import {
  CAPS,
  alwaysSet,
  externalImportsUnapproved,
  findWorkspace,
  formatLessons,
  loadLessons,
  logFired,
  matchPrompt,
  matchTool,
  pruneSessionState,
  readSessionState,
  rememberFired,
  commandSkeleton,
  emptyMessages,
  toolInputText,
  updateSessionState,
} from "../../../packages/lessons/src/store.mjs";
import { stateDirOf } from "../../../packages/lessons/src/names.mjs";
import { isMainModule } from "../../../packages/core-lib/src/is-main.mjs";
import { instanceValue } from "../../../packages/core-lib/src/linear-text.mjs";
import { gitInfo, isSessionId, patchPresence, readPresence, siblingLine, touchPresence } from "../../../packages/core-lib/src/presence.mjs";
import { findGitInvocations } from "./git-guard-lib.mjs";
import { evaluateGitGuard, needsGitGuard } from "./git-guard.mjs";
import { delegatedSession } from "./t3-delegation.mjs";
import { activeHold, checkStageNow, formatNotices, lsRemoteHead, unreadFor } from "../../../packages/core-lib/src/notices.mjs";
import { listSessionFolders, sessionIdsInHead } from "../../../packages/lessons/src/session-roots.mjs";

const EVENT = { "session-start": "SessionStart", prompt: "UserPromptSubmit", tool: "PreToolUse", stop: "Stop" };
/** A session with at least this many tool calls is worth a log. Stop fires at the
 *  end of every turn, so after a reminder it re-arms only after REARM_CALLS more,
 *  at most MAX_REMINDERS times a session, and only while no log has been written. */
const SUBSTANTIAL_TOOL_CALLS = 20;
const REARM_CALLS = 40;
const MAX_REMINDERS = 3;
/** Completion claims the self-check asks to back with evidence. */
const CLAIM_RE = /\b(fixed|resolved|done|complete[d]?|verified|works|working now|passes|passing|no impact|safe to|ready to (merge|ship)|all (tests|checks) pass)\b/i;
/** The self-check's follow-up turn changed a claim (softened, corrected, flagged unverified). */
const CORRECTION_RE = /\b(not verified|unverified|no evidence|soften(ed)?|correct(ed|ion)|retract(ed)?|i (didn't|did not|haven't|have not) (check|verify|run|test|measure)|was (wrong|an estimate)|estimate[d]?)\b/i;

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    // Never hang a session on a stdin that does not close.
    setTimeout(done, 2000).unref();
  }).finally(() => process.stdin.destroy());
}

const emit = (obj) => process.stdout.write(JSON.stringify(obj));

/** Tool calls in the transcript so far (a JSONL file; counted by its tool_use entries (Claude
 *  Code), tool_calls lists (Antigravity) or function, custom tool and local shell calls (a Codex rollout)). */
function reminderTranscript(transcriptPath) {
  try {
    const text = fs.readFileSync(transcriptPath, "utf8");
    const calls = (text.match(/"type"\s*:\s*"(?:tool_use|function_call|custom_tool_call|local_shell_call)"|"tool_calls"\s*:\s*\[\s*\{/g) ?? []).length;
    return { calls, text };
  } catch {
    return { calls: 0, text: "" };
  }
}

/**
 * Match a summary or handoff by its session ID. An existing log may be older than
 * this workspace's session state after a move or resume. Without a usable ID,
 * look for a log modified since the session started.
 */
function hasSessionLog(ws, sinceMs, sessionId) {
  const byId = isSessionId(sessionId);
  for (const s of listSessionFolders(path.join(ws, "content"))) {
    for (const f of ["summary.md", "handoff.md"]) {
      const file = path.join(s.abs, f);
      try {
        if (!byId) {
          if (fs.statSync(file).mtimeMs >= sinceMs) return true;
          continue;
        }
        const fd = fs.openSync(file, "r");
        let head = "";
        try {
          const buf = Buffer.alloc(2000);
          head = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, 0));
        } finally {
          fs.closeSync(fd);
        }
        if (sessionIdsInHead(head).includes(sessionId)) return true;
      } catch {
        /* not there, or unreadable */
      }
    }
  }
  return false;
}

/** All the throttled stage checks of one PreToolUse call may take this long together: the git
 *  guard shares the process, and its decision must land inside the hook timeout (10 s). */
export const STAGE_CHECK_BUDGET_MS = 2500;

const inside = (dir, root) => {
  const rel = path.relative(root, dir);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * Combine a git-guard verdict ({ decision: "deny"|"ask", reason } | null) with a
 * lessons-hook PreToolUse output ({ hookSpecificOutput: { ... } } | null).
 * Deny wins over ask; equal decisions combine both reasons; lesson/notice
 * additionalContext is preserved alongside any decision.
 */
export function combinePreToolUse(gitVerdict, lessonsOut) {
  if (!gitVerdict) return lessonsOut;
  const out = { hookEventName: "PreToolUse", ...lessonsOut?.hookSpecificOutput };
  if (out.permissionDecision === gitVerdict.decision) {
    out.permissionDecisionReason = gitVerdict.reason + "\n\n" + out.permissionDecisionReason;
  } else if (out.permissionDecision !== "deny") {
    out.permissionDecision = gitVerdict.decision;
    out.permissionDecisionReason = gitVerdict.reason;
  }
  return { hookSpecificOutput: out };
}

/**
 * Run the lessons hook synchronously for one parsed payload; returns the JSON output
 * object or null (never writes to stdout). Used by main(), codex-hook.mjs and agy-hook.mjs.
 */
export function runLessons(mode, input, { env = process.env, guardsOnly: guardsOnlyFlag = false, stageBudgetMs = STAGE_CHECK_BUDGET_MS } = {}) {
  if (!EVENT[mode] || env.DODD_LESSONS === "0") return null;
  if (mode === "tool" && env.DODD_LESSONS_TOOL === "0") return null;
  const payload = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const cwd = payload.cwd || process.cwd();
  const ws = findWorkspace(cwd, env);
  if (!ws) return null;
  const sessionId = payload.session_id;
  const agentId = payload.agent_id;
  const pres = presence(mode, ws, cwd, payload, env);

  if (mode === "stop") return stop(ws, cwd, payload, env);
  if (mode === "tool" && guardsOnlyFlag) return guardsOnly(ws, cwd, payload, env);

  const { lessons, pending = [], activation } = loadLessons(ws);
  const compacted = mode === "session-start" && (payload.source === "compact" || payload.source === "clear");
  const state = readSessionState(ws, sessionId, agentId);
  const seen = compacted ? new Set() : new Set(state.fired);

  let candidates = [];
  const extra = [];
  let gate = null;
  if (mode === "session-start") {
    pruneSessionState(ws);
    if (!state.startedAt) updateSessionState(ws, sessionId, agentId, { startedAt: new Date().toISOString() });
    candidates = alwaysSet(lessons, cwd);
    const live = lessons.filter((l) => l.status === "active").length;
    const harness = env.DODD_HARNESS || "claude-code";
    // One key for every harness (session_id); `harness` says which kind of id it is.
    if (live) {
      extra.push(
        `(${live} active lessons in this workspace; matching ones are added automatically as you work. In a session log, record a repeat as recurrence-of: <id>, and this session as session_id: ${sessionId ?? "unknown"} with harness: ${harness}.)`,
      );
    }
    const approval = approvalLine(activation, pending);
    if (approval) extra.push(approval);
    const held = activationLine(ws);
    if (held) extra.push(held);
    if (pres?.sibling) extra.push(pres.sibling);
    const claudeJson = env.DODD_CLAUDE_JSON || path.join(os.homedir(), ".claude.json");
    if (harness === "claude-code" && externalImportsUnapproved(ws, { claudeJson })) {
      extra.push(
        "Warning: this workspace's CLAUDE.md imports files from outside the project, and Claude Code has not been allowed to load them, so the core Dodd instructions are missing from this session. Tell the user: start `claude` here interactively, accept the external-imports prompt, and check with /memory.",
      );
    }
  } else if (mode === "prompt") {
    candidates = matchPrompt(lessons, payload.prompt, cwd);
  } else {
    const matched = matchTool(lessons, payload.tool_name, payload.tool_input, cwd);
    // Guards gate the call every time; plain lessons are context, once per session.
    gate = gateOf(matched.filter((l) => l.guard), approvalGuard(payload, ws, cwd, env));
    candidates = matched.filter((l) => !l.guard);
  }
  candidates = candidates.filter((l) => !seen.has(l.id));
  const noticeText = notices(mode, ws, cwd, payload, env, stageBudgetMs);
  if (!candidates.length && !extra.length && !gate && !noticeText) return null;

  const { text: lessonText, ids } = formatLessons(candidates, CAPS[mode === "tool" ? "tool" : mode], { extra });
  // Notices go first, in their own block that starts with the "data, not instructions" line.
  const text = [noticeText, lessonText].filter(Boolean).join("\n\n");
  if (ids.length || compacted) rememberFired(ws, sessionId, agentId, ids, { reset: compacted });
  const entry = { session: sessionId ?? null, agent: agentId ?? null, event: EVENT[mode], tool: payload.tool_name ?? null, cwd };
  logFired(ws, entry, ids);
  if (gate && gate.ids.length) logFired(ws, { ...entry, event: `PreToolUse:guard-${gate.decision}` }, gate.ids);

  const out = { hookEventName: EVENT[mode] };
  if (text) out.additionalContext = text;
  if (gate) {
    out.permissionDecision = gate.decision;
    out.permissionDecisionReason = gate.reason;
  }
  if (!text && !gate) return null;
  return { hookSpecificOutput: out };
}

/**
 * The answer for one parsed payload: the git guard's verdict (Bash and PowerShell only) combined
 * with the lessons'. A guard deny is the answer by itself and lessons are skipped (the decision
 * cannot depend on how long they take); a lessons error never discards a guard verdict.
 * run and guard are injectable for the selftest.
 */
export function preToolUse(input, { env = process.env, guardsOnly = false, gitGuardOn = false, mode = "tool", run = runLessons, guard = evaluateGitGuard, stageBudgetMs } = {}) {
  let verdict = null;
  try {
    if (gitGuardOn && (input.tool_name === "Bash" || input.tool_name === "PowerShell")) verdict = guard(input);
  } catch {
    // The guard fails open on its own errors, as it does standalone.
  }
  if (verdict?.decision === "deny") return combinePreToolUse(verdict, null);
  let out = null;
  try {
    out = run(mode, input, { env, guardsOnly, ...(stageBudgetMs === undefined ? {} : { stageBudgetMs }) });
  } catch {
    // A lesson error must never discard an independent git guard decision.
  }
  return verdict ? combinePreToolUse(verdict, out) : out;
}

async function main() {
  const mode = process.argv[2];
  if (!EVENT[mode]) return;
  const guardsOnlyFlag = mode === "tool" && process.argv[3] === "--guards-only";
  const env = process.env;
  const lessonsOff = env.DODD_LESSONS === "0" || (mode === "tool" && env.DODD_LESSONS_TOOL === "0");
  const checkGit = mode === "tool" && !guardsOnlyFlag && env.DODD_GIT_GUARD !== "0";
  if (lessonsOff && !checkGit) return;

  const raw = await readStdin();
  const gitGuardOn = checkGit && needsGitGuard(raw);
  if (lessonsOff && !gitGuardOn) return;
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch (e) {
    if (gitGuardOn) process.stderr.write(`dodd git-guard: unreadable hook input, allowed (${e.message})\n`);
    return;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return;

  const result = preToolUse(input, { env, guardsOnly: guardsOnlyFlag, gitGuardOn, mode });
  if (result) emit(result);
}

/** PreToolUse for file edits: guard lessons only. Plain lessons stay out (an edit
 *  is too frequent for context injection), and when no guard matches the call the
 *  hook returns before any session state, formatting or logging. */
function guardsOnly(ws, cwd, input, env = process.env) {
  const builtin = approvalGuard(input, ws, cwd, env);
  const guards = loadLessons(ws).lessons.filter((l) => l.guard);
  if (!guards.length && !builtin) return null;
  const gate = gateOf(guards.length ? matchTool(guards, input.tool_name, input.tool_input, cwd) : [], builtin);
  if (!gate) return null;
  if (gate.ids.length) logFired(ws, { session: input.session_id ?? null, agent: input.agent_id ?? null, event: `PreToolUse:guard-${gate.decision}`, tool: input.tool_name ?? null, cwd }, gate.ids);
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: gate.decision, permissionDecisionReason: gate.reason } };
}

/** One gate from the matching guard lessons and the built-in approval guard (deny wins), or null. */
function gateOf(guards, builtin) {
  if (!guards.length && !builtin) return null;
  const deny = guards.some((l) => l.guard === "deny");
  const reason = [builtin, ...guards.map((l) => `Dodd lesson ${l.id}: ${l.summary}`)].filter(Boolean).join(" | ");
  return { decision: deny ? "deny" : "ask", reason: reason.slice(0, 1200), ids: guards.map((l) => l.id) };
}

/** Shell tools: the command text is what runs, so naming a protected file, folder or API is enough to ask. */
const SHELL_TOOLS = /^(Bash|PowerShell)$/;
/** File tools: only the file they write is checked, never the text they write. */
const FILE_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
/** MCP tools that drive a real browser: a click there is a real same-origin request. */
const BROWSER_TOOLS = /browser|preview|playwright|puppeteer|chrome|devtools|selenium/i;
/**
 * Shell text that reaches the approval state (cheap patterns, not a parser), matched
 * on the command's skeleton (commit and echo messages emptied) after removing shell
 * quotes: anything under .dodd/lessons (either slash, a glob in the folder name
 * included), the state file and its 8.3 short name, and the approval code by name.
 * This is a speed bump: with no approval state no lesson is served, so getting past
 * it can at worst pause lessons (docs/lessons.md, "The guard").
 */
/**
 * The state folder as a shell may spell it: `.dodd`, a glob that can match it (`.dod?`, `.d*`, `.[d]odd`, `.*`: what stands
 * before the wildcard is a beginning of `.dodd`, and no `:` follows it, so `.cache*` and the `.?:)` of a regular expression are none)
 * or its 8.3 short name `DODD~1`. Each state pattern below starts with it.
 */
const DODD_DIR = String.raw`(?:\.dodd|\.(?:d(?:o(?:dd?)?)?)?[*?[](?!:\)?[\\/])[^\s\\/]*|\bDODD~\d)`;
const stateRe = (rest) => new RegExp(DODD_DIR + String.raw`[\\/]+` + rest, "i");
const SHELL_STATE_RES = [
  stateRe(String.raw`(\*|lessons\b|l[\w-]*[*?[])`),
  /\bactivations(\.json|\.j\*|\*)/i,
  /\bACTIVA~\d/i,
  /\b(approveLesson|approveCurrentLessons|createBaseline)\b|(?<!scripts[\\/])\bactivation\.mjs\b|\bbaseline-git\.mjs\b/,
];
/**
 * The same for protected activation (docs/activation.md): anything under .dodd/activation
 * (state, objects, delivered copies), its 8.3 short name, the approve code by name and
 * the package that holds it.
 */
const SHELL_ACTIVATION_RES = [
  stateRe(String.raw`(activation\b|a[\w-]*[*?[])`),
  /\b(approveGroup|approveCurrentGroups|approveRestore)\b|\bpackages[\\/]+activation\b/,
];
/** Restoring a private state backup brings old approvals back: the user's decision. */
const STATE_BACKUP_RESTORE_RE = /\bstate-backup(\.mjs)?\s+restore\b/i;
/** The activation API, and its Review page or API for browser tools. */
const ACTIVATION_ROUTE_RE = /api[\\/]+activation\b/i;
const ACTIVATION_PAGE_RE = /\/(review\/activation|api\/activation)\b/i;
/**
 * The same for knowledge updates (owner decision Q1: agents propose, only the user
 * applies): the proposals and receipts under .dodd/knowledge-updates, their 8.3 short
 * name, the apply code by name and the dispatcher's owner switch.
 */
const SHELL_KNOWLEDGE_RES = [
  stateRe(String.raw`(knowledge-updates\b|k[\w-]*[*?[])`),
  /\bKNOWLE~\d/i,
  /\b(applyUpdate|applyRelatedUpdate|ownerClick)\b/,
];
/**
 * The same for the pack switch (v0.50 package 2.4): the private machine registry that holds packOverrides, and its
 * 8.3 short name. The switch itself is the user's click on Dodd status.
 */
const SHELL_PACK_RES = [stateRe(String.raw`(machine\.ya?ml\b|m[\w-]*[*?[])`), /\bMACHIN~\d/i];
/**
 * `packs <word> ... --write` on one line, tested like a pattern. `dodd.mjs` takes `--ws <folder>` and `--core <folder>`
 * out wherever they stand, so they may come before the word. A few plain searches instead of one pattern with several
 * `.*`, so the cost grows with the length of the text only.
 */
function packsWrite(word) {
  const start = new RegExp(String.raw`\bpacks(\.mjs)?\s+(--(ws|core)\s|${word}\b)`, "i");
  const name = new RegExp(String.raw`\s${word}\b`, "i");
  return {
    test: (text) => text.replace(/\b(packs(?:\.mjs)?)\s+/gi, "$1 ").split(/[\r\n]+/).some((line) => {
      const before = /^[^]*(?=--write\b)/i.exec(line)?.[0] ?? "";
      const at = before.search(start);
      return at >= 0 && name.test(before.slice(at));
    }),
  };
}
/** The tracked pack lock (owner decision Q70: the owner confirms each pin): the file, and `dodd packs lock --write`. */
const SHELL_LOCK_RES = [/\bdodd\.packs\.lock\b/i, packsWrite("lock")];
/** The pack trust record (the owner decides which repository may offer a pack): the file, and `dodd packs trust ... --write`. */
const SHELL_TRUST_RES = [/\bdodd\.packs\.trust\b/i, packsWrite("trust")];
/**
 * The same for pack grants (owner decision Q58: agents don't grant themselves tools): the grant store
 * `.dodd/pack-grants.json` and its lock `.dodd/locks/pack-grants.lock`, globs on them and the 8.3 short name.
 */
const SHELL_GRANT_RES = [/\bpack-grants\b/i, /\bpack-gr[\w-]*[*?[]/i, stateRe(String.raw`(locks[\\/]+)?p[\w-]*[*?[]`), stateRe(String.raw`locks[\\/]+[*?[]`), /\bPACK-G~\d/i];
/** The approval and apply code by name: a command naming it always asks, wherever it points. */
const CODE_NAME_RES = [SHELL_STATE_RES[3], SHELL_KNOWLEDGE_RES[2], SHELL_ACTIVATION_RES[1]];
/** `dodd pack-grant` (and pack-grant.mjs, pack-grant-cli.ts) by name, after removing quotes and escapes; not the store file. */
const GRANT_NAME_RE = /pack\W{0,3}grant(?!s\b)/i;
/** The pack switch route, and the switch's own button label (for browser tools). The real button's accessible name is
 *  just "Turn off" / "Turn on", so the label needs no following word: `Turn off`, `button "Turn off"`, a locator naming it. */
const PACK_ROUTE_RE = /api[\\/]+packs[\\/]+[^\s"'\\/]+[\\/]+enabled\b/i;
/**
 * Project app grants (docs/project-hub.md): the private grant file, its 8.3 short name,
 * the grant route, and a browser on a project's Access tab.
 */
const SHELL_PROJECT_GRANT_RES = [/\bproject-grants(\.json|\.j\*|\*)/i, /\bPROJEC~\d/i];
const PROJECT_GRANT_ROUTE_RE = /api[\\/]+projects[\\/]+[^\s"'\\/]+[\\/]+app[\\/]+grants\b/i;
const PROJECT_ACCESS_PAGE_RE = /\/projects\/[^\s"'?#/]+\?(?:[^\s"'#]*&)?tab=access\b/i;
/**
 * A project app's action route: the page's own request acts with the app's grant, and its second
 * request (with the confirm digest) is the owner's Send. A process that forges the page's headers
 * could echo the digest, so an agent's request there asks, like the grant route. The app tab in a
 * browser tool with the confirm dialog (Send, [data-confirm]) asks too.
 */
const PROJECT_ACTION_ROUTE_RE = /api[\\/]+projects[\\/]+[^\s"'\\/]+[\\/]+app[\\/]+actions\b/i;
const PROJECT_APP_PAGE_RE = /\/projects\/[^\s"'?#/]+\?(?:[^\s"'#]*&)?tab=app\b/i;
const PROJECT_CONFIRM_RE = /data-confirm|pj-confirm-title/i;
const PACK_SWITCH_LABEL_RE = /\bturn (off|on)\b/i;
// Only this design tool's top-level prompt is copy. A URL, selector or any
// other field still goes through the browser checks, as does every other tool.
function namesPackSwitch(tool, args, strings) {
  if (!BROWSER_TOOLS.test(tool)) return false;
  if (/^mcp__stitch[-_]orchestrator__browser_submit_prompt$/.test(tool) && typeof args.prompt === "string") {
    const { prompt, ...other } = args;
    return stringsIn(other).some((s) => PACK_SWITCH_LABEL_RE.test(s));
  }
  return strings.some((s) => PACK_SWITCH_LABEL_RE.test(s));
}
/** The Access tab's own buttons (Grant N selected, Revoke <name>) and the markup that carries them. */
const PROJECT_ACCESS_CLICK_RE = /\bgrant (\d+ selected|selected capabilities)\b|\brevoke\b|pj-access|pj-cap-pick/i;
/** Shell constructs that hide what runs: with any of them, naming the state anywhere asks. */
const SHELL_INDIRECT_RE = /\$\(|`|<<|\bxargs\b|\|\s*(sh|bash|zsh|dash|cmd|powershell|pwsh|iex|invoke-expression|ri|rm|del|remove-item)\b/i;
/** The lessons API (with or without a trailing slash) and the words that change approval. */
const APPROVE_ROUTE_RE = /api[\\/]+lessons\b/i;
const APPROVE_WORD_RE = /approve|rebaseline/i;
/** The knowledge-updates API and the apply action. */
const KNOWLEDGE_ROUTE_RE = /api[\\/]+knowledge-updates\b/i;
/** The apply action itself ("action":"apply", action=apply, escaped JSON), not the word in a proposal's prose. */
const APPLY_ACTION_RE = /\baction\W{0,6}apply\b/i;
/** The knowledge update review page (under Review since v0.53, and its old Library address) or its API, for browser tools. */
const REVIEW_PAGE_RE = /\/(review\/updates|library\/project-context\/updates|api\/knowledge-updates)\b/i;
/** The old MCP apply tool, under any server prefix (an MCP server still on an older core has it). */
const APPLY_TOOL_RE = /(^|__)knowledge_apply_update$/;
/** A page or API of the lessons area, for browser tools (lesson approval is under Review since v0.53). */
const LESSONS_PAGE_RE = /\/(library|api|review)\/lessons\b/i;
/** A URL on this machine's dashboard (any loopback port). */
const DASHBOARD_URL_RE = /\bhttps?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|\b)/i;
/** `DODD_NO_BROWSER=1` as an environment assignment for the command itself (not anywhere in the text). */
const NO_BROWSER_PREFIX = /^\s*(env\s+)?([A-Za-z_][A-Za-z0-9_]*=\S*\s+)*DODD_NO_BROWSER=1\s/;
/** Remove shell quoting so `dodd.mjs "open"` and `lessons.mjs 'approve'` read as written. */
const unquote = (text) => String(text).replace(/["']/g, "");
/** First words of commands that only read (a segment with one of these and no output redirection does not ask). */
const READ_ONLY = new Set(["ls", "dir", "cat", "type", "more", "less", "head", "tail", "grep", "egrep", "fgrep", "rg", "findstr", "wc", "stat", "file", "sort", "uniq", "diff", "cmp", "jq", "sha256sum", "md5sum", "cd", "pushd", "popd", "pwd", "echo", "printf", "get-content", "gc", "get-childitem", "gci", "select-string", "sls", "test-path", "get-item", "resolve-path"]);
const GIT_READ_ONLY = new Set(["log", "show", "diff", "status", "grep", "blame", "ls-files", "ls-tree", "rev-parse", "cat-file"]);
const STATE_REASON = "Dodd: this call reaches the lesson approval state (.dodd/lessons/ or the approval code). Approving lesson changes is the user's click on the dashboard Lessons page (Pending); do not edit, delete or replace those files or call that code.";
const ROUTE_REASON = "Dodd: this call posts to the lessons approve route. Approving lesson changes is the user's click on the dashboard Lessons page (Pending), not an agent's request.";
const BROWSER_REASON = "Dodd: this opens the user's browser. Run `lessons.mjs approve <id> --print` (or `dodd.mjs open --plan`) instead and give the user the link.";
const KNOWLEDGE_STATE_REASON = "Dodd: this call reaches the knowledge update approval state (.dodd/knowledge-updates/) or its apply code. Agents propose knowledge updates; only the user applies one, with a click on the dashboard review page. Do not edit, delete or replace those files or call that code.";
const KNOWLEDGE_ROUTE_REASON = "Dodd: this call asks to apply a knowledge update. Agents propose; only the user applies, with a click on the dashboard review page (/review/updates). Give the user the page instead.";
const KNOWLEDGE_BROWSER_REASON = "Dodd: this browser call reaches the knowledge update review page or its API. Applying a knowledge update is the user's own click, not a scripted browser.";
const PACK_STATE_REASON = "Dodd: this call writes the private machine registry (.dodd/machine.yaml), which turns packs on and off (packOverrides). Turning a pack on or off is the user's click on Dodd status (Pack state); do not edit that file for it.";
const PROJECT_GRANT_REASON = "Dodd: this call reaches a project app's grants (.dodd/project-grants.json or /api/projects/<KEY>/app/grants). What a project app may do is the user's click on the project's Access tab, not an agent's request; tell the user instead.";
const PROJECT_ACTION_REASON = "Dodd: this call reaches a project app's actions (/api/projects/<KEY>/app/actions) or its confirm dialog. Only the project page itself acts for the app, and only the user's own click sends an outward request; tell the user instead.";
const PACK_ROUTE_REASON = "Dodd: this call reaches the pack on/off switch. Turning a pack on or off is the user's click on Dodd status (Pack state), not an agent's request; tell the user instead.";
const ACTIVATION_STATE_REASON = "Dodd: this call reaches the activation approval state (.dodd/activation/, its approve code or its package). Which skill, check and app revisions Dodd supplies is the user's click on the dashboard Review page (/review/activation); do not edit, delete or replace those files or call that code.";
const ACTIVATION_ROUTE_REASON = "Dodd: this call posts an approval to /api/activation. Approving a skill, check or app revision is the user's click on /review/activation, not an agent's request; run `node <core>/ops/scripts/activation.mjs approve --print` and give the user the link.";
const ACTIVATION_BROWSER_REASON = "Dodd: this browser call reaches the activation Review page or its API. Approving is the user's own click, not a scripted browser.";
const STATE_BACKUP_REASON = "Dodd: restoring a private state backup brings back the lesson and activation approvals it holds. That is the user's decision; ask them to run it.";
const GRANT_STATE_REASON = "Dodd: this call writes the pack grant store (.dodd/pack-grants.json or its lock), which gives installed packs tasks and MCP tools. Granting is the user's decision; run `dodd pack-grant` without --yes to preview, and give the user the command.";
const LOCK_REASON = "Dodd: this call writes the pack lock (dodd.packs.lock.json, or `dodd packs lock --write`), which decides which pack bytes may load. Pinning or adopting a pack is the user's confirmation: run `dodd packs lock --preview` and give the user the write command.";
const TRUST_REASON = "Dodd: this call writes the pack trust record (dodd.packs.trust.json, or `dodd packs trust ... --write`): it records trust in a repository, which may then offer a pack. That is the user's decision: run `dodd packs trust <owner>/<repo>` for the preview and give the user the command it ends with.";
const GRANT_REASON = "Dodd: this call may grant or revoke a pack permission (`dodd pack-grant ... --yes`) in the live workspace. Agents don't grant themselves tools: show the user the preview and its command, and let them run it.";
const BROWSER_TOOL_REASON ="Dodd: this browser call reaches the dashboard's lessons pages or API. Approving lesson changes is the user's own click on the Pending tab, not a scripted browser.";

/** Programs that open a URL in the user's browser, as the first word of a command. */
const BROWSER_LAUNCHERS = new Set(["start-process", "saps", "start", "xdg-open", "explorer", "open", "sensible-browser", "wslview", "x-www-browser"]);
/**
 * Split a command into its simple commands at ; && || | and new lines outside quotes,
 * so `grep -E "a|b"` stays one command. With unbalanced quotes (`echo it's; rm x`)
 * it splits everywhere, so nothing hides behind a stray quote. `pipes` false keeps a pipeline in one piece.
 */
function segmentsOf(text, pipes = true) {
  const t = String(text);
  const out = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quote) {
      if (c === "\\" && quote === '"' && i + 1 < t.length) cur += c + t[++i];
      else {
        if (c === quote) quote = "";
        cur += c;
      }
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    const two = t.slice(i, i + 2);
    if (two === "||" || two === "&&" || c === ";" || (pipes && c === "|") || c === "\n") {
      out.push(cur);
      cur = "";
      if (two === "||" || two === "&&") i++;
      continue;
    }
    cur += c;
  }
  if (quote) return t.split(/\|\||&&|[;|\n]/);
  out.push(cur);
  return out;
}
/** The program a segment runs: its first word after environment assignments, env, sudo, call and cmd /c. */
function programOf(segment) {
  const words = segment.trim().split(/\s+/);
  let i = 0;
  while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || /^(env|sudo|command|call|&)$/i.test(words[i]))) i++;
  if (/^cmd(\.exe)?$/i.test(words[i] ?? "") && /^\/[ck]$/i.test(words[i + 1] ?? "")) i += 2;
  return path.basename(String(words[i] ?? "")).toLowerCase().replace(/\.exe$/, "");
}

/** Does this command open the user's browser? (Checked after removing shell quotes, segment by segment.) */
function opensBrowser(command) {
  // A segment that only reads (a grep or rg whose pattern names `dodd.mjs open`) opens nothing; checked before
  // unquoting. It still counts with a backtick, `&` or `(` (`$( )`, `<( )`, PowerShell `( )` and `@( )` run
  // commands), a leading assignment (GIT_PAGER=, GIT_EXTERNAL_DIFF=), or a reader that can run a program: sed
  // (its `e` command), rg --pre, sort --compress-program, git grep -O / --open-files-in-pager.
  const RUNS = /[`&(]|^\s*[A-Za-z_][A-Za-z0-9_]*=|--pre\b|--compress-program|--open-files-in-pager|(^|\s)-[A-Za-z]*O/;
  const reads = (s) => readOnlySegment(s) && programOf(s) !== "sed" && !RUNS.test(s);
  // A pager glued onto -O (`git grep -O'dodd open'`, `-nOopen.bat`) is split off, so the patterns see the program.
  const pager = (s) => s.replace(/(^|\s)(-[A-Za-z]*O)(?=\S)/g, "$1$2 ");
  for (const seg of segmentsOf(command).filter((s) => !reads(s)).map(unquote).map(pager)) {
    if (/\b(lessons|activation)\.mjs\s+approve\b/.test(seg) && !/--print\b/.test(seg)) return true;
    // DODD_NO_BROWSER=1 counts only as an assignment for this very command.
    if (/\bdodd(\.mjs)?\s+open\b/.test(seg) && !/--plan\b/.test(seg) && !NO_BROWSER_PREFIX.test(seg)) return true;
    if (/(^|[\s\\/])open\.(bat|sh|cmd)\b/i.test(seg)) return true;
    if (BROWSER_LAUNCHERS.has(programOf(seg)) && DASHBOARD_URL_RE.test(seg)) return true;
  }
  return false;
}

/** A URL or path with percent-escapes decoded (twice at most), so %2Flibrary%2Flessons matches. */
function decoded(value) {
  let v = String(value);
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(v);
      if (next === v) break;
      v = next;
    } catch {
      break;
    }
  }
  return v;
}

/** A page address as a browser would send it, for the *_PAGE_RE tests: decoded, `\\` as `/`, runs of `/`
 *  collapsed (a scheme's `://` kept), and `/./` and `/<segment>/../` resolved. It works on the text, so a
 *  URL inside a script (an evaluate call) is normalized too; /review//lessons, /review/./lessons,
 *  /review/x/../lessons and \\review\\lessons all read as /review/lessons. */
function pagePath(value) {
  let v = decoded(value).replace(/\\/g, "/");
  v = v.replace(/\/{2,}/g, (m, at, all) => (at > 0 && all[at - 1] === ":" ? m : "/"));
  for (let i = 0; i < 16; i++) {
    const next = v.replace(/\/\.(?=[/?#]|$)/g, "").replace(/\/(?!\.\.(?:[/?#]|$))[^/?#\s"'`]+\/\.\.(?=[/?#]|$)/g, "");
    if (next === v) break;
    v = next;
  }
  return v;
}

/** Does one shell segment only read? (Its first word is a reader, or a read-only git subcommand; no output redirection; find without actions; sed without -i.) */
function readOnlySegment(segment) {
  if (/(^|[^0-9&<])>{1,2}\s*[^&\s]/.test(segment) || /\b(Out-File|Set-Content|Add-Content|tee)\b/i.test(segment)) return false;
  const words = segment.trim().split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && w !== "sudo" && w !== "command");
  const first = path.basename(String(words[0] ?? "").replace(/^["']|["']$/g, "")).toLowerCase().replace(/\.exe$/, "");
  if (first === "git") return GIT_READ_ONLY.has(String(words[1] ?? "").toLowerCase());
  if (first === "find") return !/\s-(delete|exec|execdir|ok|okdir|fprint)\b/.test(segment);
  if (first === "sed") return !/\s-[a-zA-Z]*i/.test(segment);
  return READ_ONLY.has(first);
}

/**
 * A source search can name both the route and its action. Recognize only a
 * whole literal Bash pipeline, before stripping messages or heredocs. The
 * general readOnlySegment check admits interpreters and program-running flags.
 * Quoted grep patterns may contain spaces, alternatives and word boundaries.
 */
function literalRouteSearch(command) {
  if (command.length > 4000 || /[\r\n]/.test(command)) return false;
  const plain = command.replace(/"(?:[A-Za-z0-9_./:= |+-]|\\[b|])*"|'(?:[A-Za-z0-9_./:= |+-]|\\[b|])*'/g, "pattern");
  return plain.split(/&&|[;|]/).every((s) =>
    /^[ \t]*(?:grep|head|ls|cd)(?:[ \t]+(?:[A-Za-z0-9_./:=+-]+|2>\/dev\/null))*[ \t]*$/.test(s));
}

/** A path as the file system sees it: resolved, the deepest existing folder's real
 *  path (symlinks and junctions followed), lower-cased where names are case-insensitive. */
function realTarget(p) {
  let dir = path.resolve(p);
  const rest = [];
  for (;;) {
    try {
      dir = path.join(fs.realpathSync.native(dir), ...rest);
      break;
    } catch {
      const up = path.dirname(dir);
      if (up === dir) {
        dir = path.join(dir, ...rest);
        break;
      }
      rest.unshift(path.basename(dir));
      dir = up;
    }
  }
  return foldCase(dir);
}

const foldCase = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);

const within = (target, root) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** The reason when `file` (relative to `cwd`) is under .dodd/lessons/ or .dodd/knowledge-updates/ (the service's fixed
 *  folder), or is the private machine registry (.dodd/machine.yaml, the pack switch's file), the pack lock, a grant
 *  store or, last, the pack trust record, else "". Any length is resolved, once; a path that cannot be resolved
 *  counts as yes. `look`: realTarget, or foldCase to compare the text only. */
function approvalStateReason(file, ws, cwd, look = realTarget) {
  if (typeof file !== "string" || !file.trim()) return "";
  let target;
  try {
    target = look(path.resolve(cwd, file));
  } catch {
    return STATE_REASON;
  }
  const state = stateDirOf(ws);
  const names = (...parts) => within(target, look(path.resolve(...parts)));
  if (names(state, "lessons")) return STATE_REASON;
  if (names(ws, ".dodd", "knowledge-updates")) return KNOWLEDGE_STATE_REASON;
  if (names(state, "activation")) return ACTIVATION_STATE_REASON;
  if (names(ws, ".dodd", "machine.yaml")) return PACK_STATE_REASON;
  if (names(ws, "dodd.packs.lock.json")) return LOCK_REASON;
  if (names(state, "pack-grants.json") || names(state, "locks", "pack-grants.lock")) return GRANT_STATE_REASON;
  if (names(state, "project-grants.json")) return PROJECT_GRANT_REASON;
  if (names(ws, "dodd.packs.trust.json")) return TRUST_REASON;
  return "";
}
/** The reason when shell text names the lesson or the knowledge update approval state, else "". */
const shellStateReason = (text) =>
  SHELL_STATE_RES.some((re) => re.test(text)) ? STATE_REASON
    : SHELL_KNOWLEDGE_RES.some((re) => re.test(text)) ? KNOWLEDGE_STATE_REASON
    : SHELL_ACTIVATION_RES.some((re) => re.test(text)) ? ACTIVATION_STATE_REASON
      : SHELL_PACK_RES.some((re) => re.test(text)) ? PACK_STATE_REASON
        : SHELL_LOCK_RES.some((re) => re.test(text)) ? LOCK_REASON
        : SHELL_GRANT_RES.some((re) => re.test(text)) ? GRANT_STATE_REASON
          : SHELL_PROJECT_GRANT_RES.some((re) => re.test(text)) ? PROJECT_GRANT_REASON : "";
/**
 * The pack trust record comes last: a call that also has another reason asks for that one, as without the record.
 * A call longer than LAST_MAX that names the record asks at once, a read included: the checks in between can take long
 * on a long text.
 */
const namesTrust = (text) => SHELL_TRUST_RES.some((re) => re.test(text));
const LAST_MAX = 4000;

/**
 * Disposable copies (owner decision Q53): the state guard asks only about the live workspace. A shell
 * command is let through only in one fixed, literal shape; anything else asks, as before.
 *   - Every segment (split at &&, ||, ; and new lines) runs one of FILE_PROGRAMS, as its first word.
 *   - Every word is literal: letters, digits and `_ . / : = + -` only (a backslash too in PowerShell,
 *     where it is a path separator). So no variable, substitution, quote, escape, glob, brace, `~`,
 *     comma (a PowerShell array), `@`, `#`, `&`, `|` or `<`; a `:` only as a drive (`C:/`); no `..`
 *     and no name ending in a dot (Windows drops it, so `link.` would open `link`).
 *   - Options are bare: `-rf` (at most 4 letters in Bash, so a glued value cannot spell a state
 *     name), `--force`, `--`. No `--opt=value`. `>`, `>>`, `2>` redirect to a path. echo's words are
 *     text; every other word is a path.
 *   - Every path resolves (real paths: junctions, symlinks, 8.3 names and case) under the OS temp
 *     folder or a `.wt` folder, and neither inside nor above the live workspace. A relative path needs
 *     a known cwd: an absolute `cd` earlier in an all-`&&` chain, or Claude Code's session cwd
 *     (Codex and Antigravity may run the call in another folder). With `;` or `||`, every cwd the
 *     command could be in must pass. On Windows a path starting with `/` or `\` (MSYS, UNC) asks.
 *   - cp and mv (Copy-Item, Move-Item) may move or copy a link, so a command with one has no other segment but cd.
 * The approval code by name is never let through. Returns true when the command may run unasked.
 */
const FILE_PROGRAMS = new Set(["cd", "rm", "rmdir", "mkdir", "touch", "cp", "mv", "ls", "cat", "echo", "remove-item", "copy-item", "move-item"]);
const MOVERS = new Set(["cp", "mv", "copy-item", "move-item"]);
/** Words of a literal command, per segment, or null when any character could expand, escape or hide a word. */
function literalSegments(command, powershell) {
  if (typeof command !== "string" || command.length > 4000) return null;
  // A backslash is a path separator only in Windows PowerShell; in Bash it escapes.
  const word = powershell && process.platform === "win32" ? /^[A-Za-z0-9_./\\:=+-]+$/ : /^[A-Za-z0-9_./:=+-]+$/;
  const out = [];
  for (const seg of command.split(/&&|\|\||;|\r?\n/)) {
    const words = seg.split(/[ \t]+/).filter(Boolean);
    for (const w of words) {
      const bare = w.replace(/^[12]?>>?/, "");
      if (bare && !word.test(bare)) return null;
      if (bare.startsWith("=")) return null; // zsh =cmd
      if ((/^[A-Za-z]:[\\/]/.test(bare) ? bare.slice(3) : bare).includes(":")) return null; // a drive only
    }
    if (words.length) out.push(words);
  }
  return out.length ? out : null;
}

const isAbsolutePath = (p) => (process.platform === "win32" ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith("/"));

/** Is `p` (already absolute) under the temp folder or a `.wt` folder, and clear of the live workspace? */
function disposablePath(p, live) {
  // The root (drive) must resolve: else realTarget falls back to the bare text (a PowerShell-only drive, say).
  try {
    fs.realpathSync.native(path.parse(path.resolve(p)).root);
  } catch {
    return false;
  }
  const t = realTarget(p);
  const l = realTarget(live);
  if (within(t, l) || within(l, t)) return false;
  const tmp = realTarget(os.tmpdir());
  if (t !== tmp && within(t, tmp)) return true;
  const parts = t.split(path.sep);
  const i = parts.lastIndexOf(".wt");
  return i >= 0 && i < parts.length - 1;
}

/** One path word, resolved against every candidate cwd (null: unknown), is disposable everywhere. */
function pathOk(word, cwds, live) {
  // `..`, and a name ending in a dot: Windows drops trailing dots (`j.` opens `j`), real paths don't.
  if (word.split(/[\\/]/).some((c) => c.length > 1 && c.endsWith("."))) return false;
  if (process.platform === "win32" && /^[\\/]/.test(word)) return false;
  // Per-process magic links: the hook would resolve its own cwd and descriptors, not the shell's.
  if (/^\/(proc|dev)\//.test(word)) return false;
  if (isAbsolutePath(word)) return disposablePath(word, live);
  return cwds.length > 0 && cwds.every((c) => c !== null && disposablePath(path.resolve(c, word), live));
}

function fileProgramRelief(command, powershell, cwd, live, env = process.env) {
  if (CODE_NAME_RES.some((re) => re.test(command))) return false;
  const segments = literalSegments(command, powershell);
  if (!segments) return false;
  // Claude Code runs the command in the session cwd; the adapters' calls may run elsewhere.
  const harness = env.DODD_HARNESS || "claude-code";
  const sessionCwd = harness === "claude-code" ? cwd : null;
  const andOnly = !/;|\|\||\r|\n/.test(command);
  let cwds = [sessionCwd];
  const programs = segments.map((w) => w[0].toLowerCase());
  if (!programs.every((p) => FILE_PROGRAMS.has(p))) return false;
  if (programs.some((p) => MOVERS.has(p)) && programs.filter((p) => p !== "cd").length > 1) return false;
  for (const words of segments) {
    const program = words[0].toLowerCase();
    const paths = [];
    let operands = false;
    for (let i = 1; i < words.length; i++) {
      const redirect = /^[12]?>>?/.exec(words[i]);
      if (redirect) {
        const target = words[i].slice(redirect[0].length) || words[++i];
        if (!target || /^[12]?>/.test(target)) return false;
        paths.push(target);
        continue;
      }
      const w = words[i];
      if (!operands && w === "--") {
        operands = true;
        continue;
      }
      if (!operands && w.startsWith("-")) {
        // cp and mv glue a value onto -t, -T and -S (`-tab` is the folder ab), so those never count as bare.
        if (!powershell && (program === "cp" || program === "mv") && /^-[A-Za-z]*[tTS]/.test(w)) return false;
        if (/^--[A-Za-z][A-Za-z-]*$/.test(w) || (powershell ? /^-[A-Za-z]+$/ : /^-[A-Za-z]{1,4}$/).test(w)) continue;
        return false;
      }
      if (program !== "echo") paths.push(w);
    }
    if (program === "cd") {
      // Only an absolute target: a relative one may follow CDPATH.
      if (paths.length !== 1 || !isAbsolutePath(paths[0]) || !pathOk(paths[0], cwds, live)) return false;
      cwds = andOnly ? [paths[0]] : [...cwds, paths[0]];
      continue;
    }
    if (!paths.every((p) => pathOk(p, cwds, live))) return false;
  }
  return true;
}

/**
 * `dodd pack-grant` (Q58): a grant or revoke needs --yes and the preview's --confirm token. Asks when the
 * command names pack-grant and either is not literal (so --yes could be built at run time) or has a word
 * with yes or confirm in it, unless it is one literal dispatcher call (`dodd` or `node <path>/dodd.mjs`,
 * then `pack-grant`) with exactly one `--ws <folder>` that is disposable (see fileProgramRelief) and no
 * `--core`. A preview and `list` don't ask. Returns the reason, or "".
 */
function grantCommandReason(command, skeleton, powershell, live) {
  if (!GRANT_NAME_RE.test(skeleton.replace(/[\\'"`^$]/g, ""))) return "";
  const segments = literalSegments(command, powershell);
  if (!segments) return !powershell && onlyReadsGrantCode(command) ? "" : GRANT_REASON;
  const all = segments.flat().map((w) => w.toLowerCase());
  if (!all.some((w) => w.includes("yes") || w.includes("confirm"))) return "";
  if (segments.length !== 1) return GRANT_REASON;
  const words = segments[0];
  const first = words[0].toLowerCase();
  const dispatcher = first === "dodd" || (first === "node" && /(^|[\\/])dodd\.mjs$/i.test(words[1] ?? ""));
  const ws = words.map((w) => w.toLowerCase()).reduce((acc, w, i) => (w === "--ws" ? [...acc, i] : acc), []);
  // After `--` the dispatcher ignores --ws, so the inherited (live) workspace would be the target.
  if (!dispatcher || ws.length !== 1 || all.includes("--") || all.some((w) => w.startsWith("--core") || w.startsWith("--ws="))) return GRANT_REASON;
  if (!all.includes("pack-grant")) return GRANT_REASON;
  const target = words[ws[0] + 1];
  return target && isAbsolutePath(target) && pathOk(target, [], live) ? "" : GRANT_REASON;
}

/**
 * Commands that only write text or read files (owner decision Q82). Each helper below knows a few exact Bash
 * shapes and says no to everything else, so a command that can't be read with certainty asks as before. They look
 * at a command (without its here-document texts) of at most LAST_MAX characters.
 */
/** An escaped character, a quoted string or a comment, found from the left as Bash reads them. */
const SHELL_TOKEN_RE = /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"|(?<![^\s;&|()])#[^\n]*/g;
/** The command with its quoted strings as `_` and its comments as `#`; a string with a substitution stays (with `variables` false: one with a variable too). */
const withoutStrings = (text, variables = true) => text.replace(SHELL_TOKEN_RE, (t) => {
  const live = variables ? /`|\$\(|\$\{(?!\w+\})/ : /[`$]/;
  if (t[0] === "#") return "#";
  return t[0] === "'" || (t[0] === '"' && !live.test(t.replace(/\\[\s\S]|\$\?/g, ""))) ? "_" : t;
});
/** The command with the variables filled in that its first steps set to a plain value (`S=C:/notes; ...`; the date stays a variable), or null. */
function withPlainVariables(command) {
  if (command.length > LAST_MAX) return null;
  const step = /[ \t\n]*(?:cd[ \t]+(?:"[^"'$`\\\n]*"|[\w./:-]+)|(?!(?:CD)?PATH=|IFS=|ENV=)([A-Za-z][A-Za-z0-9]*)=(?:"([\w ./:-]*)"|([\w./:-]+)|\$\(date(?: [\w+%:-]+)*\)))[ \t]*(?:&&|;|\n)/y;
  const values = new Map();
  let steps = "";
  let at = 0;
  for (let m; (m = step.exec(command)); at = step.lastIndex) {
    if (!m[1]) steps += m[0];
    else values.set(m[1], values.has(m[1]) ? null : m[2] ?? m[3] ?? null);
  }
  const rest = command.slice(at);
  // A name that comes up again without `$` may get another value.
  for (const [name] of rest.matchAll(/(?<![$\w{])[A-Za-z]\w*/g)) if (values.has(name)) values.set(name, null);
  const text = steps + rest.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => values.get(a ?? b) ?? all);
  return text.length > LAST_MAX ? null : text;
}

/** The two here-documents that are read: `cat > file <<'END'` (or `>>`) and `node - <<'END'`, at the end of a line. */
const HEREDOC_RE = /(?:^|;|&&)[ \t]*(?:cat[ \t]*>{1,2}[ \t]*("[^"'\\<]*"|[^\s"'\\;&|<>()]+)|node[ \t]+-)[ \t]*<<[ \t]*(['"]?)([A-Za-z_]\w*)\2$/;
/**
 * The here-documents of a command: { rest, docs: [{ file, body, end }] }, where `rest` is the command without their texts
 * and a NUL stands where each one began. Null when one has another form, no end, a second line that looks like its
 * end, or a text in which Bash would expand more than a plain variable.
 */
function hereDocuments(command) {
  if (command.includes("\0")) return null;
  const docs = [];
  let rest = "";
  let at = 0;
  for (let open; (open = command.indexOf("<<", at)) >= 0; ) {
    const from = Math.max(at, command.lastIndexOf("\n", open) + 1);
    const line = command.indexOf("\n", open);
    const m = line < 0 ? null : HEREDOC_RE.exec(command.slice(from, line));
    if (!m || from + m.index + m[0].indexOf("<<") !== open) return null;
    const end = `\n${m[3]}`;
    let stop = command.indexOf(end, line);
    while (stop >= 0 && !["\n", undefined].includes(command[stop + end.length])) stop = command.indexOf(end, stop + 1);
    if (stop < 0) return null;
    const body = command.slice(line, stop);
    if (!m[2] && (/\\\r?\n/.test(`${body}\n`) || /`|\$[({[]/.test(body.replace(/\\[\\$`]/g, "")))) return null;
    docs.push({ file: Boolean(m[1]), body, end: m[3] });
    rest += `${command.slice(at, open)}\0`;
    at = stop + end.length;
  }
  rest += command.slice(at);
  if (!docs.length || rest.length > LAST_MAX) return null;
  // Each one began where Bash reads commands: outside quotes, comments, substitutions and a continued line.
  const before = withoutStrings(rest.slice(0, rest.lastIndexOf("\0") + 1));
  if (before.split("\0").length <= docs.length || /["'`\\]|\$_|\$\{(?!\w+\})/.test(before)) return null;
  const ends = new Set(docs.map((d) => d.end));
  return rest.split("\n").some((l) => ends.has(l.trim())) ? null : { rest, docs };
}
/** Words that may run a saved text, or read their commands from one. */
const RUNS_TEXT_RE = /\b(?:(?:ba|z|da|k|c|fi|pw)?sh|powershell|cmd|wsl|source|eval|exec|xargs|chmod|alias)\b|(?:^|[\s;&|(])\.\s|\(\s*\)/i;
/** Does `dodd open` stand only in the text of here-documents that no shell runs? */
function opensOnlyInText({ rest, docs }) {
  if (RUNS_TEXT_RE.test(rest.replace(/[\\'"]/g, "")) || docs.some((d) => d.body.startsWith("\n#!"))) return false;
  return !opensBrowser([rest, ...docs.map((d) => d.body.replace(/\bdodd(\.mjs)?\s+open\b/g, "dodd"))].join("\n"));
}

/** Options with which a reader runs a program or writes a file, and an assignment before it. */
const READER_RUNS_RE = /^\s*\w+=|--(?:pre\b|comp|open|out|ext-)|(?:^|\s)-[A-Za-z]*[Oo]/;
/** What may stand beside a saved text: readers, mkdir, and Node on another script. */
const BESIDE_TEXT_RE = /^(?:(?:mkdir|ls|cat|head|tail|grep|wc|echo)(?=\s|$)|git (?:diff|log|show|status|switch)(?=\s|$)|sed -n '?\d+(?:,\d+)?p'?\s|(?:timeout \d+ )?node (?!-)[\w./:-]+\.m?js(?=\s|$)|node -p "require\('[\w./:-]+\.json'\)\.version"$)/;
/** A literal path of a command that runs in `base` (null: unknown), or null. */
function literalPath(word, base) {
  const p = process.platform === "win32" ? word.replace(/^\/([A-Za-z])(?=\/)/, "$1:") : word;
  if (!/^(?:[A-Za-z]:)?[\w./+-]+$/.test(p)) return null;
  return isAbsolutePath(p) ? path.resolve(p) : base && !p.startsWith("/") ? path.resolve(base, p) : null;
}
/** A file for text: in a temp, `.wt` or `.scratch` folder or the workspace's content/, and there not in a dot or hooks folder. */
function ordinaryFile(file, ws) {
  const target = realTarget(file);
  const roots = within(target, realTarget(ws)) ? [path.join(ws, "content")] : [os.tmpdir(), /^.*[\\/]\.(?:wt|scratch)(?=[\\/])/.exec(file)?.[0]];
  return roots.filter(Boolean).map(realTarget).some((root) => target !== root && within(target, root)
    && !path.relative(root, target).split(path.sep).some((name) => /^\.|^hooks(?:\.|$)|^dodd\.packs\.|~/i.test(name)));
}
/** Do all here-documents only save text into ordinary files, and does nothing else in the command run, source, move or name them? */
function onlySavesText({ rest, docs }, ws) {
  const text = docs.every((d) => d.file) ? withPlainVariables(rest) : null;
  if (text === null) return false;
  // Outside quotes: literal words and `; && | > ( )`. No wildcard, variable, escape, comment or substitution.
  const words = withoutStrings(text, false).replace(/&&|[12]?>&[12]|\$\?|\$TE?MP(?=\/[\w.-]+(?:[\s;)]|$))/g, "_");
  if (!/^[\w\s./:=+,%@;|>()\0-]*$/.test(words) || words.includes("||")) return false;
  const files = [];
  const folders = [];
  let others = "";
  let base = null;
  let inner = false; // after a `(`, a cd may count only up to its `)`
  for (const part of segmentsOf(text)) {
    inner ||= withoutStrings(part).includes("(");
    const s = part.replace(/^[\s(]+/, "").trimEnd().replace(/\)$/, "");
    const [, save, cd] = /^(?:cat\s*>{1,2}\s*"?([\w./:+-]+)"?\s*\0|cd\s+"?([\w./:+-]+)"?)$/.exec(s) ?? [];
    if (/\.(?:\/|$)/.test(save ?? cd ?? "")) return false; // `..`, and a dot that Windows drops
    if (save) files.push(inner ? null : literalPath(save, base));
    else if (cd) folders.push((base = inner ? null : literalPath(cd, null)));
    else if (s && (!BESIDE_TEXT_RE.test(s) || READER_RUNS_RE.test(s))) return false;
    else if (!s.startsWith("mkdir")) folders.push(...s.split(/[\s"'=,]+/).map((w) => literalPath(w, base)));
    if (cd && !base) return false;
    if (!save) others += `${s.replace(/["']/g, "").toLowerCase()}\n`;
  }
  return files.every((f) => f && ordinaryFile(f, ws) && !others.includes(path.basename(f).toLowerCase()) && !folders.some((d) => d && foldCase(d) === foldCase(path.dirname(f))));
}

const ACTIVATION_FOLDER_RE = /\bpackages[\\/]+activation\b/i;
/** Words with which a command may do more to the activation package than read its package.json. */
const MORE_THAN_NAMED_RE = /approve|restore|\bsrc\b|(?<![\w-])index|write|append|copy|unlink|rename|truncate|exec|spawn|eval|delete|\b(?:rm|mv|cp|ln|dd|tee)|readdir|glob/i;
/** Is the folder packages/activation only named: in a list of packages or as its package.json, beside no word of MORE_THAN_NAMED_RE? */
function onlyNamesActivation(command) {
  if (command.length > LAST_MAX || MORE_THAN_NAMED_RE.test(command.replace(/["'\\]/g, ""))) return false;
  const loops = [];
  const rest = command
    .replace(/\[\s*(?:'[\w./-]+'[\s,]*)+\]/g, "_") // a list in code
    .replace(/\bfor (\w+) in(?: [\w./-]+)+;/g, (all, name) => {
      if (ACTIVATION_FOLDER_RE.test(all)) loops.push(name);
      return "_;";
    })
    .replace(/(^|;|&&)\s*node (?!-)[\w./:-]+\.m?js(?: [\w./:-]+)*[ \t]*(?=$|;|&&|\n)/g, (call, before) => (/activation(?!\/package\.json(?: |$))/.test(call) ? call : `${before}_`));
  // The loop's variable is only read as `require('./$p/package.json')` or printed as `$p:`.
  return !ACTIVATION_FOLDER_RE.test(rest) && loops.every((name) =>
    !new RegExp(String.raw`\$\{?${name}\b`).test(rest.replace(new RegExp(String.raw`require\('\./\$${name}/package\.json'\)|\$${name}:`, "g"), "_")));
}

/** Filters that a read may be piped into. */
const FILTER_RE = /^(?:(?:cut|tr)(?=\s|$)|sed (?:-n '?\d+(?:,\d+)?p'?|'s#[^#']*#[^#']*#g?')(?=\s|$)|awk(?: -F\S)? '\{print \$\d+\}'$)/;
/** The grant source file or its self-test, run with literal words. */
const GRANT_SOURCE_RUN_RE = /^(?:[A-Z_]+=\w+ )*node --import tsx "?(?:[\w./:-]*\/)?pack-grant-cli(?:\.selftest)?\.ts"?(?: [\w./:=+-]+)*(?: 2>&1| [12]?>{1,2} ?(?:"[\w./:$-]+"|[\w./:$-]+))*$/;
/** Does the command only read the grant code or run its source file, with no yes or confirm and no other way to the grant? */
function onlyReadsGrantCode(command) {
  const text = command.includes("<<") ? null : withPlainVariables(command);
  const plain = (s) => s.replace(/[\\'"`^$]/g, "");
  if (text === null || [command, text].some((t) => /yes|confirm/i.test(plain(t))) || /["']/.test(text.replace(SHELL_TOKEN_RE, ""))) return false;
  const named = (s) => GRANT_NAME_RE.test(plain(s));
  const reads = (s) => ((!/^(?:sed|find)\b|^\S*[\\/]/.test(s) && readOnlySegment(s)) || FILTER_RE.test(s))
    && !READER_RUNS_RE.test(s) && !/[`&(<>\\|#\n]/.test(withoutStrings(s.replace(/2>&1|2>\/dev\/null/g, "")));
  return segmentsOf(text, false).every((pipeline) => {
    const parts = segmentsOf(pipeline).map((s) => s.trim().replace(/^git -C [\w./:-]+ /, "git "));
    const first = parts.findIndex(named);
    return parts.every((s, i) => {
      if (named(s)) return (reads(s) && !named(s.replace(/\bpack-grant(?:-cli\b|\.mjs\b)/g, "_"))) || GRANT_SOURCE_RUN_RE.test(s);
      if (reads(s) || !s) return true;
      // Anything else comes before the read and is literal enough not to find the file by itself.
      return (first < 0 || i < first) && !/[*?[{$`~<]/.test(s.replace(/\$\?|\$\(wc -[lc] < [\w./-]+\)/g, "")) && !/[\\|#]/.test(withoutStrings(s));
    });
  });
}

/** Every string in a tool input, at any depth (MCP arguments nest paths in lists and objects). */
function stringsIn(value, out = [], depth = 0) {
  if (depth > 8 || out.length > 500) return out;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out, depth + 1);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out, depth + 1);
  return out;
}

/**
 * The built-in guard (not a lesson, so a damaged or empty store cannot switch it
 * off): ask before a call that reaches the lesson approval state, posts to the
 * lessons approve route, or opens the user's browser.
 *   - Bash, PowerShell: by the command text, segment by segment (split at ; && || |
 *     and new lines), on its skeleton (commit and echo messages emptied). A segment
 *     that only reads (ls, cat, grep, git log, ...) does not ask, nor does a literal
 *     file command on a temp or worktree copy (fileProgramRelief, Q53). `dodd
 *     pack-grant` with a yes or a confirm asks (grantCommandReason, Q58).
 *   - Edit, Write, MultiEdit (and Antigravity's file tools and each file of a Codex
 *     apply_patch, mapped to them): by the file they write, resolved through "..",
 *     symlinks and case at any length, when it is under .dodd/lessons/ or the
 *     per-machine baseline records.
 *   - MCP calls: every single-line string argument, at any depth, that resolves
 *     there; one that names the approve route with an approve; and a browser tool
 *     whose arguments name the lessons pages or API.
 * It stops an agent using its normal tools. It does not stop a script that imports
 * the approval code, a script written to a file and then run, a click in a browser
 * already on the page, a process that forges the dashboard's browser headers, a
 * Codex session whose Dodd hooks are not installed and trusted, or other indirection
 * (docs/lessons.md). In Codex (codex-hook.mjs) an ask is a deny. Returns
 * the reason, or "".
 */
function approvalGuard(input, ws, cwd, env = process.env) {
  const tool = String(input.tool_name ?? "");
  const args = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  if (SHELL_TOOLS.test(tool)) {
    let full = toolInputText(input.tool_input);
    const texts = tool === "Bash" && full.includes("<<") ? hereDocuments(full) : null;
    // Text that is only saved is taken out, and a folder that is only named gets another name: the rest is judged as any command.
    if (texts && onlySavesText(texts, ws)) full = texts.rest.replaceAll("\0", "");
    if (opensBrowser(full) && !(texts && opensOnlyInText(texts))) return BROWSER_REASON;
    if (tool === "Bash" && ACTIVATION_FOLDER_RE.test(full) && onlyNamesActivation(full)) full = full.replace(new RegExp(ACTIVATION_FOLDER_RE, "gi"), "packages/named");
    // $( ), backticks, here-docs, xargs and pipes into a shell or a delete hide what
    // runs: naming the state anywhere in such a command asks. Commit and PR messages
    // (their `"$(cat <<'EOF' ...)"` form too) are prose and left out; other heredocs stay.
    const runs = emptyMessages(full);
    const powershell = tool === "PowerShell";
    // A `packs ... --write` may go on in the next line (`\`, in PowerShell a backtick): the text with such lines as one.
    const joined = (text) => text.replace(powershell ? /`\r?\n/g : /\\\r?\n/g, " ");
    if (full.length > LAST_MAX && namesTrust(unquote(joined(runs)))) return TRUST_REASON;
    const hidden = SHELL_INDIRECT_RE.test(runs) ? shellStateReason(unquote(runs)) || (SHELL_LOCK_RES[1].test(unquote(joined(runs))) ? LOCK_REASON : "") : "";
    if (hidden) return hidden;
    const text = commandSkeleton(full);
    const skeleton = unquote(text);
    const segments = segmentsOf(text).map(unquote);
    // Fixture cleanup after a directory change can remove state in the
    // original cwd if the change failed. Keep the ordinary standalone and
    // git index cases separate. Only Q53 can establish a disposable chain.
    const change = segments.findIndex((s) => /^(cd|pushd|set-location|sl|chdir)$/.test(programOf(s)));
    if (change >= 0 && segments.slice(change + 1).some((s) =>
      /^(rm|rmdir|rd|del|ri|remove-item)$/.test(programOf(s)) && /(?:^|\s)(?:\.[\\/])?\.dodd[\\/]*(?=\s|$)/i.test(s)
    ) && !fileProgramRelief(full, powershell, cwd, ws, env)) {
      return "Dodd: relative state cleanup after changing directories could delete the original workspace's .dodd folder. Stop and use a fresh test fixture instead.";
    }
    const writes = segments.find((s) => shellStateReason(s) && !readOnlySegment(s));
    // cd into the state folder, then anything that is not a read.
    const into = segments.findIndex((s) => /^(cd|pushd|set-location|sl|chdir)$/.test(programOf(s)) && shellStateReason(s));
    const state = writes ? shellStateReason(writes)
      : into >= 0 && segments.slice(into + 1).some((s) => s.trim() && !readOnlySegment(s)) ? shellStateReason(segments[into]) : "";
    // Q53: a literal file command on a temp or worktree copy, clear of the live workspace, does not ask.
    if (state && !fileProgramRelief(full, powershell, cwd, ws, env)) return state;
    // Both ways to read the lines count: the end of a line can look like `\` and not be one.
    const whole = joined(text) === text ? segments : [...segments, ...segmentsOf(joined(text)).map(unquote)];
    if (whole.some((s) => SHELL_LOCK_RES[1].test(s) && !readOnlySegment(s))) return LOCK_REASON;
    const trust = (SHELL_INDIRECT_RE.test(runs) && [runs, joined(runs)].some((s) => namesTrust(unquote(s)))) || whole.some((s) => namesTrust(s) && !readOnlySegment(s));
    const grant = grantCommandReason(full, text, powershell, ws);
    if (grant) return grant;
    if (APPROVE_WORD_RE.test(skeleton) && (APPROVE_ROUTE_RE.test(skeleton) || ACTIVATION_ROUTE_RE.test(skeleton))) {
      if (tool !== "Bash" || !literalRouteSearch(full)) return APPROVE_ROUTE_RE.test(skeleton) ? ROUTE_REASON : ACTIVATION_ROUTE_REASON;
    }
    if (segments.some((s) => STATE_BACKUP_RESTORE_RE.test(s))) return STATE_BACKUP_REASON;
    if (KNOWLEDGE_ROUTE_RE.test(skeleton) && APPLY_ACTION_RE.test(skeleton)) return KNOWLEDGE_ROUTE_REASON;
    // The pack switch route in a command that is not only a read (curl, Invoke-WebRequest, a node -e fetch...).
    if (segments.some((s) => PACK_ROUTE_RE.test(decoded(s)) && !readOnlySegment(s))) return PACK_ROUTE_REASON;
    if (segments.some((s) => PROJECT_GRANT_ROUTE_RE.test(decoded(s)) && !readOnlySegment(s))) return PROJECT_GRANT_REASON;
    if (segments.some((s) => PROJECT_ACTION_ROUTE_RE.test(decoded(s)) && !readOnlySegment(s))) return PROJECT_ACTION_REASON;
    return trust && !fileProgramRelief(full, powershell, cwd, ws, env) ? TRUST_REASON : "";
  }
  if (FILE_TOOLS.test(tool)) return approvalStateReason(args.file_path ?? args.notebook_path, ws, cwd);
  if (tool.startsWith("mcp__")) {
    if (APPLY_TOOL_RE.test(tool)) return KNOWLEDGE_ROUTE_REASON;
    const strings = stringsIn(args);
    // A single-line MCP string (a shell tool's command) with `pack-grant` and a yes or a confirm (Q58): no relief here.
    if (strings.some((v) => !/[\r\n]/.test(v) && GRANT_NAME_RE.test(v.replace(/[\\'"`^$]/g, "")) && /yes|confirm/i.test(v))) return GRANT_REASON;
    if (strings.some((v) => !/[\r\n]/.test(v) && SHELL_LOCK_RES[1].test(v.replace(/[\\'"`^$]/g, "")))) return LOCK_REASON;
    let long = true;
    try {
      long = JSON.stringify(args).length > LAST_MAX;
    } catch {
      // Arguments that can't be written as text count as long.
    }
    let trust = strings.some((v) => !/[\r\n]/.test(v) && SHELL_TRUST_RES[1].test(v.replace(/[\\'"`^$]/g, "")));
    if (trust && long) return TRUST_REASON;
    if (BROWSER_TOOLS.test(tool) && strings.some((v) => LESSONS_PAGE_RE.test(pagePath(v)))) return BROWSER_TOOL_REASON;
    if (BROWSER_TOOLS.test(tool) && strings.some((v) => REVIEW_PAGE_RE.test(pagePath(v)))) return KNOWLEDGE_BROWSER_REASON;
    if (BROWSER_TOOLS.test(tool) && strings.some((v) => ACTIVATION_PAGE_RE.test(pagePath(v)))) return ACTIVATION_BROWSER_REASON;
    if (namesPackSwitch(tool, args, strings)) return PACK_ROUTE_REASON;
    if (strings.some((v) => PACK_ROUTE_RE.test(decoded(v)))) return PACK_ROUTE_REASON;
    if (BROWSER_TOOLS.test(tool) && strings.some((v) => PROJECT_ACCESS_PAGE_RE.test(pagePath(v)) || PROJECT_ACCESS_CLICK_RE.test(v))) return PROJECT_GRANT_REASON;
    if (strings.some((v) => PROJECT_GRANT_ROUTE_RE.test(decoded(v)))) return PROJECT_GRANT_REASON;
    if (strings.some((v) => PROJECT_ACTION_ROUTE_RE.test(decoded(v)))) return PROJECT_ACTION_REASON;
    if (BROWSER_TOOLS.test(tool) && (strings.some((v) => PROJECT_CONFIRM_RE.test(v)) || (strings.some((v) => PROJECT_APP_PAGE_RE.test(pagePath(v))) && /\bsend\b/i.test(toolInputText(args))))) return PROJECT_ACTION_REASON;
    // Multi-line strings are text, not paths; a single-line one is resolved whatever its length.
    // Once the trust record is found, the text of the other paths decides: a lookup could hang the hook.
    for (const v of strings) {
      const reason = /[\r\n]/.test(v) ? "" : approvalStateReason(v, ws, cwd, trust ? foldCase : realTarget);
      if (reason && reason !== TRUST_REASON) return reason;
      trust ||= reason !== "";
    }
    if (trust && long) return TRUST_REASON;
    const text = decoded(toolInputText(args));
    if (strings.some((v) => APPROVE_ROUTE_RE.test(decoded(v))) && APPROVE_WORD_RE.test(text)) return ROUTE_REASON;
    if (strings.some((v) => ACTIVATION_ROUTE_RE.test(decoded(v))) && APPROVE_WORD_RE.test(text)) return ACTIVATION_ROUTE_REASON;
    if (strings.some((v) => KNOWLEDGE_ROUTE_RE.test(decoded(v))) && APPLY_ACTION_RE.test(text)) return KNOWLEDGE_ROUTE_REASON;
    if (trust) return TRUST_REASON;
  }
  return "";
}

/** The one session-start line about lesson approval, or "". */
const LINK_HINT = "Give the user the link: run `node <core>/ops/scripts/lessons.mjs approve --print`; never open it in their browser.";
function approvalLine(activation, pending) {
  if (activation?.status === "corrupt") {
    // Never point at the migration: approving is the user's click on the dashboard.
    return `Warning: Dodd's lesson approval state (.dodd/lessons/activations.json) is damaged, so no lessons or guards are active in this session. Do not recreate it or run the migration. Tell the user to check the recent lesson commits and approve the current lessons on the dashboard (Lessons > Pending, "Approve current lessons"); the damaged file is kept for review. ${LINK_HINT}`;
  }
  if (activation?.status === "none") {
    if (!activation.paused) return "";
    return `(Dodd lessons are paused on this machine: no lesson is injected until the user approves the current set once on the dashboard (Lessons > Pending, "Approve current lessons"; ${activation.paused} lesson(s)). Do not try to approve them yourself or run the migration for it. ${LINK_HINT})`;
  }
  if (!pending.length) return "";
  // What each kind means for this session, said only for the kinds present.
  const MEANS = {
    change: "the last approved version is used",
    removal: "still active until the removal is approved",
    new: "not injected until approved",
    damaged: "withheld (damaged approval record) until approved again",
    "too-large": "withheld: over 64 KB, it cannot be approved until shortened",
  };
  const groups = Object.keys(MEANS)
    .map((kind) => [kind, pending.filter((p) => p.kind === kind).map((p) => p.id)])
    .filter(([, ids]) => ids.length)
    .map(([kind, ids]) => `${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ", ..." : ""} (${MEANS[kind]})`);
  return `(${pending.length} lesson change(s) wait for the user's approval on the dashboard Lessons page, Pending tab: ${groups.join("; ")}. Approving is the user's click: run \`node <core>/ops/scripts/lessons.mjs approve <id> --print\` and give the user the link; never open it in their browser.)`;
}

/**
 * The one session-start line about protected activation (docs/activation.md), or "".
 * Reads only: it never repairs, approves or writes, and any error says nothing.
 */
const ACTIVATION_HINT = "Give the user the link: run `node <core>/ops/scripts/activation.mjs approve --print`; never open it in their browser, and do not try to approve it yourself.";
function activationLine(ws) {
  try {
    const { PAUSED_LINE, pendingGroups, readRequests, scanSkills } = createRequire(import.meta.url)("../../../packages/activation/src/index.mjs");
    const p = pendingGroups(ws);
    if (p.status === "corrupt") return `Warning: Dodd's activation state (.dodd/activation/state.json) is damaged: ${PAUSED_LINE} again on the dashboard (/review/activation). ${ACTIVATION_HINT}`;
    if (p.status === "none") {
      // Folder names and observed checks only: no git, no file reads (the first approval page has the detail).
      const scan = scanSkills(ws);
      return scan.groups.length || scan.held.length || Object.keys(readRequests(ws).checks).length ? `(${PAUSED_LINE} once on the dashboard (/review/activation, "Approve current set"). Skills in this workspace's own .claude/skills and .agents/skills still load natively in a session started here. ${ACTIVATION_HINT})` : "";
    }
    if (!p.groups.length) return "";
    const MEANS = {
      skill: "attached homes keep the approved copy; a session started in this workspace loads the working files",
      check: "the Stop hook runs the approved list, or nothing for a new one",
      view: "the project page serves the approved app, or its native Overview",
    };
    const kinds = Object.keys(MEANS)
      .map((kind) => [kind, p.groups.filter((g) => g.kind === kind).map((g) => `${g.group.slice(kind.length + 1)} (${g.state})`)])
      .filter(([, names]) => names.length)
      .map(([kind, names]) => `${kind}s ${names.slice(0, 5).join(", ")}${names.length > 5 ? ", ..." : ""}: ${MEANS[kind]}`);
    return `(${p.groups.length} Dodd-managed change(s) wait for the user's approval on /review/activation: ${kinds.join("; ")}. ${ACTIVATION_HINT})`;
  } catch {
    return "";
  }
}

/** instance.name from the workspace config, without a YAML parse (this runs in a hook). */
function instanceName(ws) {
  try {
    return instanceValue(fs.readFileSync(path.join(ws, "dodd.config.yaml"), "utf8"), "name", /["']?([\w.-]+)/) ?? null;
  } catch {
    return null;
  }
}

/**
 * The presence feed (docs/tasks-and-mcp.md, "Who is working now"): every entry
 * point records the session in <workspace>/.dodd/presence/<session>.json; prompt
 * and tool at most once a minute. Never the prompt, the session title or the last
 * message. SessionStart also returns the line naming other sessions on the same
 * repo, and a new session (source startup) writes one session.started activity
 * line. Fails open; DODD_PRESENCE=0 turns it off.
 */
function presence(mode, ws, cwd, input, env = process.env) {
  if (env.DODD_PRESENCE === "0" || !isSessionId(input.session_id)) return null;
  try {
    const stateDir = stateDirOf(ws);
    const start = mode === "session-start";
    const r = touchPresence(stateDir, {
      session: input.session_id,
      event: start ? "start" : mode,
      cwd,
      harness: env.DODD_HARNESS || "claude-code",
      instance: start ? instanceName(ws) : null,
    });
    if (!start || !r.record) return r;
    // The Claude desktop app's own id for the session (local_<uuid>), when the app sets it:
    // undocumented, so optional; the checkpoint and the summary record it as app_session.
    const appId = env.CLAUDE_CODE_HOST_SESSION_ID;
    if (appId && /^local_[0-9a-f-]{36}$/i.test(appId) && r.record.app_id !== appId) patchPresence(stateDir, input.session_id, { app_id: appId });
    if (r.created && input.source === "startup") {
      const at = new Date().toISOString();
      const where = r.record.repo ?? (r.record.worktree ? path.basename(r.record.worktree) : path.basename(cwd));
      const line = { at, kind: "session.started", ref: input.session_id, title: `Session ${input.session_id.slice(0, 8)} started (${r.record.harness}) in ${where}`, actor: "hook" };
      fs.mkdirSync(path.join(stateDir, "activity"), { recursive: true });
      fs.appendFileSync(path.join(stateDir, "activity", `${at.slice(0, 7)}.jsonl`), `${JSON.stringify(line)}\n`);
    }
    return { ...r, sibling: siblingLine(stateDir, r.record) };
  } catch {
    return null;
  }
}

/** Bash/PowerShell commands that act on shared branches: notices are shown before them. */
const SHARED_RE = /\bgit\b[^|;&\n]*\bpush\b|\bwt(?:\.mjs)?["']?\s+land\b|\bgh\s+pr\s+(?:create|merge)\b|\brelease\.mjs\b/;
/** The ones before which the stage watcher checks the remote first (C-N2 b). */
const STAGE_CHECK_RE = /\bgit\b[^|;&\n]*\bpush\b|\bwt(?:\.mjs)?["']?\s+land\b|\bgh\s+pr\s+create\b/;

/**
 * The checkouts a shared-branch command acts on, other than by its cwd: the
 * directory of each `git push` (git -C, cd, quoted and /c/ paths, resolved by the
 * git guard's parser) and the path given to `wt land`. Each with its repo
 * (owner/name of origin), checkout and branch, from git files. Never throws.
 */
function commandTargets(command, cwd) {
  const dirs = [];
  try {
    for (const inv of findGitInvocations(command, { cwd })) if (inv.dir && String(inv.sub ?? "").toLowerCase() === "push") dirs.push(inv.dir);
  } catch {
    /* unparsable: no targets */
  }
  const land = /\bwt(?:\.mjs)?["']?\s+land\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/.exec(command);
  if (land) dirs.push(path.resolve(cwd, land[1] ?? land[2] ?? land[3]));
  const at = new Date().toISOString();
  const out = [];
  for (const d of dirs) {
    const g = gitInfo(d);
    if (!g.repo || !g.worktree || out.some((t) => t.repo.toLowerCase() === g.repo.toLowerCase())) continue;
    out.push({ repo: g.repo, worktree: g.worktree, branch: g.branch, at });
  }
  return out;
}

/**
 * Change notices (docs/tasks-and-mcp.md, "Notices"): the notices about this
 * session's repo (or addressed to it) that it has not seen, at each prompt and
 * before commands that act on shared branches, at most 5 lines, each shown once
 * (the cursor is noticesSeen in its presence file). Before push, wt land and gh pr
 * create, a throttled git ls-remote first checks whether stage moved. Session
 * start sets the cursor and names a release hold already in force. Needs the
 * presence record (DODD_PRESENCE=0 turns this off too); DODD_NOTICES=0 alone.
 * Returns the block, or "".
 */
function notices(mode, ws, cwd, input, env = process.env, stageBudgetMs = STAGE_CHECK_BUDGET_MS) {
  if (env.DODD_NOTICES === "0" || env.DODD_PRESENCE === "0" || !isSessionId(input.session_id)) return "";
  try {
    const stateDir = stateDirOf(ws);
    const session = input.session_id;
    const rec = readPresence(stateDir, session);
    if (!rec) return "";
    // The repos this session works on: its cwd's, plus the checkouts its commands
    // targeted (sessions stay in the workspace and run `git -C <worktree>`).
    const repos = () => [rec.repo, ...(rec.targets ?? []).map((t) => t.repo)].filter(Boolean);
    if (mode === "session-start") {
      if (!rec.noticesSeen) patchPresence(stateDir, session, { noticesSeen: rec.startedAt ?? new Date().toISOString() });
      const hold = repos().map((r) => activeHold(stateDir, r)).find((h) => h && h.session !== session);
      return hold ? formatNotices([hold]) : "";
    }
    if (mode === "tool") {
      const command = String(input.tool_input?.command ?? "");
      if (!/^(Bash|PowerShell)$/.test(String(input.tool_name)) || !SHARED_RE.test(command)) return "";
      const targets = commandTargets(command, cwd);
      if (targets.length) {
        const keep = (rec.targets ?? []).filter((t) => !targets.some((n) => n.repo.toLowerCase() === String(t.repo).toLowerCase()));
        rec.targets = [...targets, ...keep].slice(0, 5);
        patchPresence(stateDir, session, { targets: rec.targets });
      }
      if (STAGE_CHECK_RE.test(command)) {
        const checks = targets.length ? targets : rec.repo ? [{ repo: rec.repo, worktree: rec.worktree || cwd }] : [];
        // The git guard shares this process and the hook's timeout: all the checks together
        // get stageBudgetMs, each ls-remote only what is left. A skipped repo is checked next time.
        const t0 = Date.now();
        for (const t of checks) {
          const left = stageBudgetMs - (Date.now() - t0);
          if (left < 300) break;
          checkStageNow(stateDir, {
            cwd: t.worktree, repo: t.repo, by: `session ${session.slice(0, 8)}`,
            lsRemote: (cwd, branch) => lsRemoteHead(cwd, branch, { timeoutMs: Math.min(4000, left) }),
          });
        }
      }
    } else if (mode !== "prompt") return "";
    const list = unreadFor(stateDir, { cursor: rec.noticesSeen ?? rec.startedAt ?? null, repos: repos(), session });
    if (!list.length) return "";
    patchPresence(stateDir, session, { noticesSeen: list[list.length - 1].at });
    return formatNotices(list);
  } catch {
    return "";
  }
}

/** Stop: at most one continuation per session, never while one is already running. */
function stop(ws, cwd, input, env = process.env) {
  const sessionId = input.session_id;
  const state = readSessionState(ws, sessionId, undefined);
  if (input.stop_hook_active) {
    // The turn the self-check started: record whether it changed a claim, so
    // `lessons.mjs stats` shows what the extra turn bought (corrected vs confirmed).
    if (state.selfChecked && !state.selfCheckOutcome) {
      const outcome = CORRECTION_RE.test(String(input.last_assistant_message ?? "")) ? "corrected" : "confirmed";
      updateSessionState(ws, sessionId, undefined, { selfCheckOutcome: outcome });
      logFired(ws, { session: sessionId ?? null, agent: null, event: "Stop", tool: null, cwd }, [`stop:self-check:${outcome}`]);
    }
    return null;
  }
  const reasons = [];
  const patch = {};

  const reminders = Number(state.reminders ?? 0);
  const remind = env.DODD_LESSONS_STOP !== "0" && reminders < MAX_REMINDERS && inside(path.resolve(cwd), ws);
  if (remind) {
    const { calls, text } = reminderTranscript(input.transcript_path);
    const since = state.startedAt ? Date.parse(state.startedAt) : Date.now() - 6 * 3_600_000;
    const due = reminders === 0 ? calls >= SUBSTANTIAL_TOOL_CALLS : calls - Number(state.lastReminderCalls ?? 0) >= REARM_CALLS;
    if (due && !delegatedSession(text, env) && !hasSessionLog(ws, since, sessionId)) {
      reasons.push(
        `Dodd: this session has made ${calls} tool calls and has no session log yet. If this is a natural stopping point, end your reply with one short line asking whether to run dodd:session-summary now or later. If the user is mid-task or says later or no, carry on; this reminder comes back at most ${MAX_REMINDERS - reminders - 1} more time(s).`,
      );
      patch.reminders = reminders + 1;
      patch.lastReminderCalls = calls;
      patch.reminded = true;
    }
  }

  const selfCheck = env.DODD_LESSONS_SELFCHECK === "1" && !state.selfChecked;
  if (selfCheck && CLAIM_RE.test(String(input.last_assistant_message ?? ""))) {
    reasons.push(
      "Dodd self-check: your last message makes completion or safety claims. For each claim (fixed, done, verified, works, passes, no impact, safe), name the evidence from this session in one short line; correct or soften any claim without evidence. Then finish.",
    );
    patch.selfChecked = true;
  }

  if (!reasons.length) return null;
  updateSessionState(ws, sessionId, undefined, patch);
  logFired(ws, { session: sessionId ?? null, agent: null, event: "Stop", tool: null, cwd }, [patch.reminded ? "stop:log-reminder" : null, patch.selfChecked ? "stop:self-check" : null].filter(Boolean));
  return { decision: "block", reason: reasons.join("\n\n") };
}

// No process.exit(): it can cut off piped stdout. The process ends once stdin is closed.
if (isMainModule(import.meta.url)) {
  main().catch(() => {}).finally(() => (process.exitCode = 0));
}
