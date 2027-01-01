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
//                                         (both tool modes also block a shell command or file edit
//                                         that names the lesson approval state or the approve
//                                         route: approvalReasons; the texts: guard-answers.mjs)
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
//   DODD_LESSONS=0            lessons off, with presence, notices and the Stop reminder (the git guard has its own switch)
//   DODD_LESSONS_TOOL=0       the lessons at tool calls off, guard lessons included, with presence and notices there
//   DODD_LESSONS_STOP=0       the Stop reminder off (scheduled Claude jobs set this)
//   DODD_LESSONS_SELFCHECK=1  the Stop self-check of completion claims on
//   DODD_PRESENCE=0           the presence feed off (each entry point records the session in
//                             <workspace>/.dodd/presence/<session>.json; see presence())

import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MessageChannel, Worker, isMainThread, receiveMessageOnPort, workerData } from "node:worker_threads";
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
import { SENDS_RE, findGitInvocations, mergesByTool } from "./git-guard-lib.mjs";
import { evaluateGitGuard, needsGitGuard } from "./git-guard.mjs";
import { REASON_MAX, TOO_LONG, askFileText, askText, blockText, callId, commitsLock, exactCommand, shown, withoutProse, wordsAt } from "./guard-answers.mjs";
import { answerInTime, needsClock } from "./guard-clock.mjs";
import { HOME_NAMES, changesSwitch, namesInstalled, programKind } from "./guard-program.mjs";
import { FILTERS_RE, argumentsOf, behindFunction, changesHanded, codeArgs, codeDocs, codeWrites, findHands, grepLeaves, innerCommands, listsInside, namedWords, namesSet, onlyByAge, onlyTopFiles, passesOn, patchFolder, patchedFiles, powershellForm, programName, readable, segmentsOf, showsOnly, quotesRead, readingsOf, takesHanded, withDocWords, withVariables, withoutDocs, withoutSaved, writtenWords } from "./guard-shell.mjs";
import { readStdin } from "./hook-input.mjs";
import { doddOffLine } from "./dodd-off.mjs";
import { delegatedSession } from "./t3-delegation.mjs";
import { activeHold, checkStageNow, formatNotices, lsRemoteHead, unreadFor } from "../../../packages/core-lib/src/notices.mjs";
import { listSessionFolders, logHead, sessionIdsInHead } from "../../../packages/lessons/src/session-roots.mjs";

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
        if (sessionIdsInHead(logHead(file)).includes(sessionId)) return true;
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
export function runLessons(mode, input, { env = process.env, guardsOnly: guardsOnlyFlag = false, stageBudgetMs = STAGE_CHECK_BUDGET_MS, offLine = "" } = {}) {
  const lessonsOff = env.DODD_LESSONS === "0" || (mode === "tool" && env.DODD_LESSONS_TOOL === "0");
  if (!EVENT[mode] || (lessonsOff && mode !== "tool")) return null;
  const payload = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const cwd = payload.cwd || process.cwd();
  const ws = findWorkspace(cwd, env);
  if (!ws) return null;
  // The switches are for the lessons; the built-in answer comes from here.
  if (lessonsOff) return guardsOnly(ws, cwd, payload, env, []);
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
      // First: the end is what falls out when the room is short.
      extra.unshift(
        "Warning: CLAUDE.md here imports files from outside the workspace that Claude Code may not load, so what they say (a pack's rules, or Dodd's own if one leads there) is missing from this session. Tell the user: start `claude` here and accept the external-imports prompt. After a No it doesn't come again: turn on \"External CLAUDE.md includes\" in /config and start a new session. Check with /memory.",
      );
    }
  } else if (mode === "prompt") {
    candidates = matchPrompt(lessons, payload.prompt, cwd);
  } else {
    const { matched, builtin } = checkCall(payload, ws, cwd, env, lessons);
    // Guards gate the call every time; plain lessons are context, once per session.
    gate = gateOf(matched.filter((l) => l.guard), builtin, payload, cwd);
    candidates = matched.filter((l) => !l.guard);
  }
  candidates = candidates.filter((l) => !seen.has(l.id));
  const noticeText = notices(mode, ws, cwd, payload, env, stageBudgetMs);
  if (!candidates.length && !extra.length && !gate && !noticeText && !offLine) return null;

  const { text: lessonText, ids } = formatLessons(candidates, CAPS[mode === "tool" ? "tool" : mode], { extra });
  const left = mode === "session-start" ? candidates.length - ids.length : 0;
  const more = left && `(Always-on lessons that didn't fit here: ${left}. They are in content/vault/lessons, with always: true.)`;
  // Notices go first, in their own block that starts with the "data, not instructions" line.
  // That Dodd is off has its own block too: it neither falls out when the room is short nor pushes another line out.
  const text = [noticeText, offLine, lessonText, more].filter(Boolean).join("\n\n");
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
 * The answer for one parsed payload: the git guard's verdict (a shell, or a tool that merges a pull request) combined
 * with the lessons'. A guard deny is the answer by itself and lessons are skipped (the decision
 * cannot depend on how long they take); a lessons error never discards a guard verdict.
 * run and guard are injectable for the selftest.
 */
export function preToolUse(input, { env = process.env, guardsOnly = false, gitGuardOn = false, mode = "tool", run = runLessons, guard = evaluateGitGuard, stageBudgetMs, offLine } = {}) {
  let verdict = null;
  try {
    if (gitGuardOn && (input.tool_name === "Bash" || input.tool_name === "PowerShell" || mergesByTool(input.tool_name))) verdict = guard(input);
  } catch {
    // The guard fails open on its own errors, as it does standalone.
  }
  if (verdict?.decision === "deny") return combinePreToolUse(verdict, null);
  let out = null;
  try {
    out = run(mode, input, { env, guardsOnly, ...(stageBudgetMs === undefined ? {} : { stageBudgetMs }), ...(offLine ? { offLine } : {}) });
  } catch {
    // A lesson error must never discard an independent git guard decision.
  }
  return verdict ? combinePreToolUse(verdict, out) : out;
}

/** At session start: the line that Dodd is off, or "". runLessons is synchronous, so its callers ask before it. */
export async function sessionOffLine(mode, cwd, env = process.env) {
  const ws = mode === "session-start" ? findWorkspace(cwd || process.cwd(), env) : null;
  return ws ? doddOffLine(ws) : "";
}

async function main() {
  const mode = process.argv[2];
  if (!EVENT[mode]) return;
  const guardsOnlyFlag = mode === "tool" && process.argv[3] === "--guards-only";
  const env = process.env;
  const lessonsOff = env.DODD_LESSONS === "0" || (mode === "tool" && env.DODD_LESSONS_TOOL === "0");
  const checkGit = mode === "tool" && !guardsOnlyFlag && env.DODD_GIT_GUARD !== "0";
  if (lessonsOff && mode !== "tool") return;

  const raw = await readStdin();
  const gitGuardOn = checkGit && needsGitGuard(raw);
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch (e) {
    if (gitGuardOn) process.stderr.write(`dodd git-guard: unreadable hook input, allowed (${e.message})\n`);
    return;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return;

  const offLine = await sessionOffLine(mode, input.cwd, env);
  const how = { guardsOnly: guardsOnlyFlag, gitGuardOn, mode, offLine };
  const answer = mode === "tool" && needsClock(input.tool_input?.command) ? answerInTime(import.meta.url, "preToolUse", [input, how]) : null;
  const result = answer?.late ? combinePreToolUse({ decision: "deny", reason: TOO_LONG }, null) : answer ? answer.value : preToolUse(input, { env, ...how });
  if (result) emit(result);
}

/** PreToolUse for file edits: guard lessons only. Plain lessons stay out (an edit
 *  is too frequent for context injection), and when no guard matches the call the
 *  hook returns before any session state, formatting or logging. */
function guardsOnly(ws, cwd, input, env = process.env, lessons = loadLessons(ws).lessons.filter((l) => l.guard)) {
  const { matched, builtin } = checkCall(input, ws, cwd, env, lessons);
  const gate = gateOf(matched, builtin, input, cwd);
  if (!gate) return null;
  if (gate.ids.length) logFired(ws, { session: input.session_id ?? null, agent: input.agent_id ?? null, event: `PreToolUse:guard-${gate.decision}`, tool: input.tool_name ?? null, cwd }, gate.ids);
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: gate.decision, permissionDecisionReason: gate.reason } };
}

/** One gate from the matching guard lessons and the built-in approval guard (deny wins), or null. The approval guard
 *  denies, or asks about one exact command or about what a file tool changes (checkCall). */
function gateOf(guards, builtin, input, cwd) {
  if (!guards.length && !builtin) return null;
  const deny = (builtin && !builtin.ask) || guards.some((l) => l.guard === "deny");
  const own = !builtin ? [] : [builtin.changes ? askFileText(builtin.changes, filePath(input.tool_input), input, cwd) : builtin.ask ? askText(builtin.ask, input, cwd) : blockText(builtin.hits, guards.length ? REASON_MAX - 300 : REASON_MAX)];
  return { decision: deny ? "deny" : "ask", reason: reasonText([...own, ...guards.map((l) => `Dodd lesson ${l.id}: ${l.summary}`)], input, cwd), ids: guards.map((l) => l.id) };
}

/** The reasons, whole, as long as they fit; when one is left out, a sentence at the end says so and names the call. */
function reasonText(reasons, input, cwd) {
  const all = reasons.join(" | ");
  if (reasons.length === 1 || all.length <= REASON_MAX) return all.slice(0, REASON_MAX);
  const note = `Dodd: more reasons apply to this call (code ${callId(input, cwd)}). Read all of it.`;
  const room = REASON_MAX - note.length - 3;
  let text = reasons[0].slice(0, room);
  for (const reason of reasons.slice(1)) {
    if (text.length + 3 + reason.length > room) break;
    text += ` | ${reason}`;
  }
  return `${text} | ${note}`;
}

/** Shell tools: the command text is what runs, so naming a protected file, folder or API is enough to stop it. */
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
 * or its 8.3 short name `DODD~1`. Each state pattern below starts at the slash after it and looks back over that one
 * name, so every name in a text is read once.
 */
const DODD_DIR = String.raw`(?:\.dodd|\.(?:d(?:o(?:dd?)?)?)?[*?[](?!:\)?[\\/])[^\s\\/]*|\bDODD~\d)`;
const stateRe = (rest) => new RegExp(String.raw`(?=[\\/])(?<=${DODD_DIR})[\\/]+${rest}`, "i");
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
 * The same for knowledge updates (an agent applies its own correction only through the MCP
 * tool, and what waits is the user's): the proposals and receipts under .dodd/knowledge-updates,
 * their 8.3 short name, the apply code by name and the dispatcher's owner switch.
 */
const SHELL_KNOWLEDGE_RES = [
  stateRe(String.raw`(knowledge-updates\b|k[\w-]*[*?[])`),
  /\bKNOWLE~\d/i,
  /\b(applyUpdate|applyRelatedUpdate|ownerClick)\b/,
];
/**
 * The same for the pack switch (v0.50 package 2.4): the private machine registry that holds packOverrides, and its
 * 8.3 short name. The switch is the user's click on System > Versions and updates, or their yes to an Edit or Write
 * of that file (changesOf).
 */
const SHELL_PACK_RES = [stateRe(String.raw`(machine\.ya?ml\b|m[\w-]*[*?[])`), /\bMACHIN~\d/i];
/**
 * `packs <word> ... --write` on one line, tested like a pattern. `dodd.mjs` takes `--ws <folder>` and `--core <folder>`
 * out wherever they stand, so they may come before the word. A few plain searches instead of one pattern with several
 * `.*`, so the cost grows with the length of the text only. `exec` finds the words of the command.
 */
function packsWrite(word) {
  const start = new RegExp(String.raw`\bpacks(\.mjs)?\s+(--(ws|core)\s|${word}\b)`, "i");
  const name = new RegExp(String.raw`\s${word}\b`, "i");
  const exec = (text) => {
    for (const line of text.replace(/\b(packs(?:\.mjs)?)\s+/gi, "$1 ").split(/[\r\n]+/)) {
      const before = /^[^]*(?=--write\b)/i.exec(line)?.[0] ?? "";
      const at = before.search(start);
      if (at >= 0 && name.test(before.slice(at))) return `${before.slice(at)}--write`;
    }
    return "";
  };
  return { exec, test: (text) => Boolean(exec(text)) };
}
/** The tracked pack lock (owner decision Q70: the owner confirms each pin): the file, and `dodd packs lock --write`. */
const SHELL_LOCK_RES = [/\bdodd\.packs\.lock\b/i, packsWrite("lock"), /[*?[](?<=\bdodd\.p(?:a(?:c(?:k(?:s(?:\.(?:l[\w.]*)?)?)?)?)?)?[*?[])/i];
/** The pack trust record (the owner decides which repository may offer a pack): the file, and `dodd packs trust ... --write`. */
const SHELL_TRUST_RES = [/\bdodd\.packs\.trust\b/i, packsWrite("trust"), /[*?[](?<=\bdodd\.packs\.t[\w.]*[*?[])/i];
/**
 * The same for pack grants (owner decision Q58: agents don't grant themselves tools): the grant store
 * `.dodd/pack-grants.json` and its lock `.dodd/locks/pack-grants.lock`, globs on them and the 8.3 short name.
 */
const SHELL_GRANT_RES = [/\bpack-grants\b/i, /[*?[](?<=\bpack-gr[\w-]*[*?[])/i, stateRe(String.raw`(locks[\\/]+)?p[\w-]*[*?[]`), stateRe(String.raw`locks[\\/]+[*?[]`), /\bPACK-G~\d/i];
/** The approval and apply code by name: a command naming it is always stopped, wherever it points. */
const CODE_NAME_RES = [SHELL_STATE_RES[3], SHELL_KNOWLEDGE_RES[2], SHELL_ACTIVATION_RES[1]];
/** `dodd pack-grant` (and pack-grant.mjs, pack-grant-cli.ts) by name, after removing quotes and escapes; not the store file. */
const GRANT_NAME_RE = /pack\W{0,3}grant(?!s\b)/i;
/** A wildcard that can mean the script, in a command that says yes or confirms, or that has a variable. */
const GRANT_WILD_RE = /(?<![\w-])pack-(?:(?:g(?:r(?:a(?:nt?)?)?)?)?[*?[](?=[^]*(?:yes|confirm))|g(?:r(?:a(?:nt?)?)?)?[*?[](?=[^]*[$`]))[^\s]*/i;
/** The pack switch route, and the switch's own button label (for browser tools). The real button's accessible name is
 *  just "Turn off" / "Turn on", so the label needs no following word: `Turn off`, `button "Turn off"`, a locator naming it. */
const PACK_ROUTE_RE = /api[\\/]+packs[\\/]+[^\s"'\\/]+[\\/]+enabled\b/i;
/**
 * Project app grants (docs/project-hub.md): the private grant file, its 8.3 short name,
 * the grant route, and a browser on a project's Settings tab, which holds App access (its old names, access and
 * configuration, lead there).
 */
const SHELL_PROJECT_GRANT_RES = [/\bproject-grants(\.json|\.j\*|\*)/i, /\bPROJEC~\d/i];
const PROJECT_GRANT_ROUTE_RE = /api[\\/]+projects[\\/]+[^\s"'\\/]+[\\/]+app[\\/]+grants\b/i;
const PROJECT_ACCESS_PAGE_RE = /\/projects\/[^\s"'?#/]+\?(?:[^\s"'#]*&)?tab=(?:access|settings|configuration)\b/i;
/**
 * A project app's action route: the page's own request acts with the app's grant, and its second
 * request (with the confirm digest) is the owner's Send. A process that forges the page's headers
 * could echo the digest, so an agent's request there is stopped, like the grant route. The app tab in a
 * browser tool with the confirm dialog (Send, [data-confirm]) is stopped too.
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
/** App access's own buttons (Grant N selected, Revoke <name>) and the markup that carries them. */
const PROJECT_ACCESS_CLICK_RE = /\bgrant (\d+ selected|selected capabilities)\b|\brevoke\b|pj-access|pj-cap-pick/i;
/** Shell constructs that hide what runs: with any of them, naming the state anywhere stops the call. */
const SHELL_INDIRECT_RE = /\$\(|`|<<|\bxargs\b|\|\s*(sh|bash|zsh|dash|cmd|powershell|pwsh|iex|invoke-expression|ri|rm|del|remove-item)\b/i;
/** The dashboard's addresses that take the user's answers: one question, or a round of them. Reading them is free, and `src/app/api/...` is a source file. */
const ANSWER_ROUTE_RE = /(?<!\w[\\/]app[\\/])api[\\/]+(?:decisions|rounds)[\\/](?![^\s"'?#]*\.[cm]?[jt]sx?\b)/i;
/** A route as an address, not as its source file in a checkout. */
const asAddress = (re) => new RegExp(`(?<!\\w[\\\\/]app[\\\\/])${re.source}(?![^\\s"'?#]*\\.[cm]?[jt]sx?\\b)`, "i");
/** SENDS_RE, and the forms of other programs and of code. */
const sendsAnswer = (text) => SENDS_RE.test(text) || HIDDEN_BODY_RE.test(text) || /^\s*(?:https?|xhs?)\s[^]*?(?:\s(?:POST|PUT|PATCH)\s|\s[\w-]+:?=)/.test(text) || /--post-data|\b(?:post|put|patch)\(|["'](?:POST|PUT|PATCH)["']/i.test(text);
/** The lessons API (with or without a trailing slash) and the words that change approval. */
const APPROVE_ROUTE_RE = /api[\\/]+lessons\b/i;
const APPROVE_WORD_RE = /approve|rebaseline/i;
/** The knowledge-updates API and the apply action. */
const KNOWLEDGE_ROUTE_RE = /api[\\/]+knowledge-updates\b/i;
/** The apply or decline action itself ("action":"apply", action=apply, escaped JSON), not the word in a proposal's prose. */
const APPLY_ACTION_RE = /\baction\W{0,6}(?:apply|decline)\b/i;
/** A request whose content isn't in the command: from a file, the standard input or a variable. */
const HIDDEN_BODY_RE = /(?:^|\s)(?:-d|-F|--data(?:-\w+)*|--json|--form(?:-\w+)?|--post-data|--body-data|--raw(?:-field)?|--field)[ =]*["']?(?:[\w-]+=)?["']?[@$`<]|(?:^|\s)(?:-T|--upload-file|--post-file|--body-file|--input|-InFile)\b|\s-(?:Body|Form)\s+["']?[$@(]|\b(?:readFile|createReadStream|Get-Content|ReadAllText)|\bopen\(|\b(?:body|action)["']?\s*[:=]\s*(?!["'`{]|JSON\.stringify\(\s*\{)[\w$(]/i;
/** The knowledge update review page (under Review since v0.53, and its old Library address) or its API, for browser tools. */
const REVIEW_PAGE_RE = /\/(review\/updates|library\/project-context\/updates|api\/knowledge-updates)\b/i;
/** The old MCP apply tool, under any server prefix (an MCP server still on an older core has it). */
const APPLY_TOOL_RE = /(^|__)knowledge_apply_update$/;
/** A page or API of the lessons area, for browser tools (lesson approval is under Review since v0.53). */
const LESSONS_PAGE_RE = /\/(library|api|review)\/lessons\b/i;
/**
 * The Review page itself, where what waits is decided in place: /review with any query, and what is under it, because the
 * dashboard leads /review/<kind>/<id> there. Only at the root of an address, so /reviews, /review-notes,
 * components/review/Panel.tsx and github.com/owner/repo/review are none. For browser tools, on pageReadings.
 * A full address counts anywhere (with http, or a host with a port, localhost or an IP address; a name with a dot only
 * at the start, or as //name after a quote). A path counts only where a field or a script holds one: at the start, or
 * after a quote, = or } (a regular expression after = is none). Without a slash it counts where a script opens it.
 */
const REVIEW_URL_RE = /(?:https?:\/*(?:(?:(?!https?:)[^\s"'<>\/?#])+\/+)?|(?:^|[\s"'`=(,>])\/?(?:localhost|\[[\da-f:.]+\]|\d+(?:\.\d+){3}|[\w.-]+(?=:\d))(?::\d+)?\/|(?:^\s*\/?|["'`]\s*\/)[\w-]+(?:\.[\w-]+)*\.[a-z][\w-]*\/)(?:\.\.\/)*review(?=$|[\/?#\s"'`<>()[\]{},;|&])/i;
const REVIEW_PATH_RE = /(?:^|["'`}]|(?<=\b(?:href|src|action|url))=|=(?!\s*\/review\/[dgimsuvy]*(?:[;,.)\s]|$)))\s*(?:\/(?:\.\.\/)*review(?=$|[\/?#\s"'`<>()[\]{},;|&])|\.{1,2}\/(?:\.\.\/)*review\/?(?=$|[?#\s"'`<>()[\]{},;|&])|review\?\w+=)/i;
const REVIEW_OPEN_RE = /\b(?:(?:href|location|pathname)\s*=|(?:assign|goto|open|navigate|fetch|URL|router\.(?:push|replace)|location\.replace)\()\s*["'`]review(?=["'`\/?#])|\b(?:href|location|pathname)\s*=\s*\/review\/(?!\w)/i;
/** Pages and routes that decide something and that no other rule names: proposals, the buttons of Review, answers to questions. For browser tools. */
const DECIDES_RE = /\/(?:library\/proposals(?![\w-])|api\/(?:proposals|review\/(?:reject-several|ask-for-changes)|decisions\/[^\n]{1,80}?\/(?:answer|withdraw)))\b/i;
/** What is searched for, in an address: words, not a place to go to. */
const SEARCH_WORDS_RE = /([?&](?:q|query|search)=)[^\s"'`<>{}$&#]*/gi;
/** The field of a browser tool that is only text: a design prompt, a page that is shown by itself, what is typed. A path in it leads to no dashboard. */
function textField(tool, args) {
  if (/^mcp__stitch[-_]orchestrator__browser_(submit|prepare)_prompt$/.test(tool)) return "prompt";
  if (/^mcp__t3[-_]code__html_preview$/.test(tool)) return "html";
  return /__browser_type$/.test(tool) || (/__preview_act$/.test(tool) && args.action === "type") ? "text" : "";
}
/** The words with which a browser tool names the Review page, or "". A browser drops tabs and line ends in an address. */
function reviewPage(tool, args, asked) {
  const words = (patterns, values, read = (v) => v) => {
    for (const v of values) {
      const oneAddress = /[\t\r\n]/.test(v) && !v.trim().split(/[?#]/, 1)[0].includes(" ");
      for (const text of oneAddress ? [v, v.replace(/[\t\r\n]+/g, "")] : [v]) {
        for (const page of pageReadings(read(text))) {
          const at = found(patterns, page);
          if (at) return at;
        }
      }
    }
    return "";
  };
  const field = textField(tool, args);
  const rest = field && typeof args[field] === "string" ? { ...args, [field]: "" } : args;
  return words([REVIEW_URL_RE], [...stringsIn(args), ...asked])
    || words([REVIEW_PATH_RE, REVIEW_OPEN_RE], [...stringsIn(rest), ...asked], (v) => v.replace(SEARCH_WORDS_RE, "$1"));
}
/** Addresses that a browser tool completes itself: a target's path without its first slash, and a host without http. */
function askedAddresses(args) {
  const { target } = args;
  const asked = [];
  if (typeof target?.path === "string" && !target.path.startsWith("/")) asked.push(`/${target.path}`);
  for (const url of [args.url, target?.url]) if (typeof url === "string" && /^\s*[\w-]+[\\/]/.test(url)) asked.push(`http://${url.trim()}`);
  return asked;
}
/** A URL on this machine's dashboard (any loopback port). */
const DASHBOARD_URL_RE = /\bhttps?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|\b)/i;
/** `DODD_NO_BROWSER=1` as an environment assignment for the command itself (not anywhere in the text). */
const NO_BROWSER_PREFIX = /^\s*(env\s+)?([A-Za-z_][A-Za-z0-9_]*=\S*\s+)*DODD_NO_BROWSER=1\s/;
/** Remove shell quoting so `dodd.mjs "open"` and `lessons.mjs 'approve'` read as written. */
const unquote = (text) => String(text).replace(/["']/g, "");
/** First words of commands that only read (a segment with one of these and no output redirection passes). */
const READ_ONLY = new Set(["ls", "dir", "cat", "type", "more", "less", "head", "tail", "grep", "egrep", "fgrep", "rg", "findstr", "wc", "stat", "file", "sort", "uniq", "diff", "cmp", "jq", "sha256sum", "md5sum", "cd", "pushd", "popd", "pwd", "echo", "printf", "get-content", "gc", "get-childitem", "gci", "select-string", "sls", "test-path", "get-item", "resolve-path"]);
const GIT_READ_ONLY = new Set(["log", "show", "diff", "status", "grep", "blame", "ls-files", "ls-tree", "rev-parse", "cat-file"]);
/** Programs that open a URL in the user's browser, as the first word of a command. */
const BROWSER_LAUNCHERS = new Set(["start-process", "saps", "start", "xdg-open", "explorer", "open", "sensible-browser", "wslview", "x-www-browser"]);
/** The program a segment runs: its first word after environment assignments, env, sudo, call and cmd /c. */
function programOf(segment) {
  const words = segment.trim().split(/\s+/);
  let i = 0;
  while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || /^(env|sudo|command|call|&)$/i.test(words[i]))) i++;
  if (/^cmd(\.exe)?$/i.test(words[i] ?? "") && /^\/[ck]$/i.test(words[i + 1] ?? "")) i += 2;
  return path.basename(String(words[i] ?? "")).toLowerCase().replace(/\.exe$/, "");
}

/** The words with which this command opens the user's browser, or "". (Checked after removing shell quotes, segment by segment.) */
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
    const approve = wordsAt(seg, /\b(lessons|activation)\.mjs\s+approve\b/);
    if (approve && !/--print\b/.test(seg)) return approve;
    // DODD_NO_BROWSER=1 counts only as an assignment for this very command.
    const open = wordsAt(seg, /\bdodd(\.mjs)?\s+open\b/);
    if (open && !/--plan\b/.test(seg) && !NO_BROWSER_PREFIX.test(seg)) return open;
    const script = wordsAt(seg, /(^|[\s\\/])open\.(bat|sh|cmd)\b/i);
    if (script) return script;
    if (BROWSER_LAUNCHERS.has(programOf(seg)) && DASHBOARD_URL_RE.test(seg)) return shown(seg);
  }
  return "";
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
      // One broken escape doesn't hide the others.
      const next = v.replace(/%[0-7][\da-f]/gi, (c) => String.fromCharCode(parseInt(c.slice(1), 16)));
      if (next === v) break;
      v = next;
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
/** An address as the browser itself reads it, or "" for another text. */
function browserPath(value) {
  if (value.length > LAST_MAX || !/^\s*(?:https?:|[\\/])/i.test(value)) return "";
  try {
    const u = new URL(value, "http://x/");
    return u.host === "x" ? u.pathname + u.search : u.href;
  } catch {
    return "";
  }
}
/** pagePath, where an address holds an encoded slash also the reading in which that slash is part of a name, and browserPath. */
function pageReadings(value) {
  const kept = value.replace(/%(?:25)*(?:2f|5c)/gi, "~");
  const read = browserPath(value);
  return [pagePath(value), ...(kept === value ? [] : [pagePath(kept)]), ...(read && read !== value.trim() ? [read] : [])];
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

/** What `file` (relative to `cwd`) belongs to when it is under .dodd/lessons/ or .dodd/knowledge-updates/ (the service's
 *  fixed folder), or is the private machine registry (.dodd/machine.yaml, the pack switch's file), the pack lock, a grant
 *  store or, last, the pack trust record: a kind of guard-answers.mjs, else "". Any length is resolved, once; a path that
 *  cannot be resolved counts as yes. `look`: realTarget, or foldCase to compare the text only. */
function protectedKind(file, ws, cwd, look = realTarget) {
  if (typeof file !== "string" || !file.trim()) return "";
  const other = sameFile(file);
  return kindOfPath(file, ws, cwd, look) || (other === file ? "" : kindOfPath(other, ws, cwd, look));
}
/** The path without what Windows leaves out of it: blanks and dots after a name, a stream (`name:x`) and a leading `\\?\`; and a file:// address as a path. */
function sameFile(file) {
  let p = file.trim();
  if (/^file:/i.test(p)) {
    try {
      p = fileURLToPath(p);
    } catch {
      p = decoded(p).replace(/^file:\/*(?=[A-Za-z]:)|^file:(?:\/\/[^/]*)?/i, "");
    }
  }
  const [, start, rest] = /^((?:[\\/]{2}[?.][\\/])?(?:[A-Za-z]:)?)([^]*)$/.exec(p);
  return start.replace(/^[\\/]{2}[?.][\\/]/, "") + rest.split(/([\\/])/).map((part) => (/^\.{1,2}$/.test(part) ? part : part.replace(/:.*$/s, "").replace(/(?<=[^ .])[ .]+$/, ""))).join("");
}
/** protectedKind for one spelling. */
function kindOfPath(file, ws, cwd, look) {
  let target;
  try {
    target = look(path.resolve(cwd, file));
  } catch {
    return "lessons";
  }
  const state = stateDirOf(ws);
  const names = (...parts) => within(target, look(path.resolve(...parts)));
  if (names(state, "lessons")) return "lessons";
  if (names(ws, ".dodd", "knowledge-updates")) return "knowledge";
  if (names(state, "activation")) return "activation";
  if (names(ws, ".dodd", "machine.yaml")) return "registry";
  if (names(ws, "dodd.packs.lock.json")) return "lock";
  if (names(state, "pack-grants.json") || names(state, "locks", "pack-grants.lock")) return "grant";
  if (names(state, "project-grants.json")) return "projectGrant";
  // The user's answers to questions and the reports of problems. Only a written path counts, because texts and code name them often.
  if (names(state, "decisions") || names(state, "feedback")) return "answers";
  if (names(ws, "dodd.packs.trust.json")) return "trust";
  return "";
}
const STATE_TABLE = [
  [SHELL_STATE_RES, "lessons"],
  [SHELL_KNOWLEDGE_RES, "knowledge"],
  [SHELL_ACTIVATION_RES, "activation"],
  [SHELL_PACK_RES, "registry"],
  [SHELL_LOCK_RES, "lock"],
  [SHELL_GRANT_RES, "grant"],
  [SHELL_PROJECT_GRANT_RES, "projectGrant"],
];
/** The names under a folder that a wildcard could mean, each with its kind: [folder, names]. */
const heldNames = (ws) => [
  [ws, { ".dodd": "folder", "dodd.packs.lock.json": "lock", "dodd.packs.trust.json": "trust" }],
  [stateDirOf(ws), { lessons: "lessons", activation: "activation", "knowledge-updates": "knowledge", "machine.yaml": "registry", "pack-grants.json": "grant", "project-grants.json": "projectGrant" }],
];
/** A wildcard as a pattern for one name; `{a,b}` is already written out (guard-shell.mjs). `dots`: `*` also stands for names that begin with a dot (PowerShell, find). */
function wildcard(name, dots) {
  const body = name.replace(/\[[^\]]*\]|[*?]|[.+^$()|\\[\]{}]/g, (c) => (c === "?" || c[0] === "[" && c.length > 1 ? "." : c === "*" ? ".*" : `\\${c}`));
  return new RegExp(`^${dots || name.startsWith(".") ? "" : "(?!\\.)"}${body}$`, "i");
}
const HOME_WORD_RE = /^(?:~|\$\{?(?:env:)?(?:HOME|USERPROFILE)\}?|%USERPROFILE%)(?=[\\/]|$)/i;
const HERE_WORD_RE = /^(?:\$\{?PWD\}?|\$\(pwd\))(?=[\\/]|$)/i;
const WS_WORD_RE = /^(?:\$\{?(?:env:)?DODD_HOME\}?|%DODD_HOME%)(?=[\\/]|$)/i;
/** A variable that says where a harness keeps its settings, with or without a default value. */
const SETTINGS_WORD_RE = new RegExp(String.raw`^(?:\$\{(?:env:)?(${HOME_NAMES.join("|")})(?::?[-=](?:[^{}]|\$\{[^{}]*\})*)?\}|\$(?:env:)?(${HOME_NAMES.join("|")})|%(${HOME_NAMES.join("|")})%)(?=[\\/]|$)`, "i");
const USUAL_HOME = { CLAUDE_CONFIG_DIR: ".claude", CODEX_HOME: ".codex" };
const settingsHome = (env) => (all, a, b, c) => {
  const name = (a ?? b ?? c).toUpperCase();
  return env[name] || path.join(os.homedir(), USUAL_HOME[name] ?? ".gemini");
};
/** A path word of a command with the names filled in that every shell knows, and a drive as Git Bash and WSL write it. A name in `own` was set by the command itself. */
function shellPath(word, ws, own = new Set(), env = {}) {
  const name = /^\$\{?(?:env:)?(\w+)/i.exec(word)?.[1];
  const w = own.has(name) ? word : word.replace(HOME_WORD_RE, () => os.homedir()).replace(HERE_WORD_RE, ".").replace(WS_WORD_RE, () => ws).replace(SETTINGS_WORD_RE, settingsHome(env));
  return process.platform === "win32" ? w.replace(/^[\\/](?:(?:mnt|cygdrive)[\\/])?([a-z])(?=[\\/]|$)/i, "$1:/") : w;
}
/** A path that isn't written out: a variable, a substitution or a pattern. */
const UNREAD_RE = /[$`*?[\]{}]|%\w+%/;
/** The state folder in a path whose beginning isn't known, with a variable right behind it. */
const STATE_THEN_RE = /(?:^|[\\/])\.dodd[\\/]+([^\\/$`]*)[$`]/i;
/** Can a name in the state folder that begins like this be one of the protected parts? */
const STATE_PARTS = ["lessons", "knowledge-updates", "activation", "machine.yaml", "pack-grants.json", "project-grants.json", "locks", "decisions", "feedback"];
const mayBePart = (start) => start !== undefined && STATE_PARTS.some((part) => part.startsWith(start.toLowerCase()));
/** Programs that delete or move what the pipe before them lists. */
const PIPE_REMOVES_RE = /^(?:truncate|rm|rmdir|mv|unlink|shred|remove-item|ri|del|rd|erase|move-item|mi|trash|rimraf)$/;
/** One call's way to look up a path, for the texts it hands on as well: each path once. (A name that is a symbol doesn't go to the worker.) */
const LOOKS = Symbol("looks");
function lookFor(call, textOnly) {
  const looks = (call[LOOKS] ??= {});
  if (looks[textOnly]) return looks[textOnly];
  const looked = new Map();
  // On Windows a path on a drive with nothing protected on it is compared as text: an external drive can take seconds to wake up.
  const drive = (p) => path.parse(path.resolve(p)).root.toLowerCase();
  const drives = new Set([call.ws, stateDirOf(call.ws), os.homedir(), ...HOME_NAMES.map((name) => call.env[name]).filter(Boolean)].map(drive));
  return (looks[textOnly] = (p) => {
    if (!looked.has(p)) looked.set(p, (textOnly || /^[\\/]{2}/.test(p) || !drives.has(drive(p)) ? foldCase : realTarget)(path.resolve(p)));
    return looked.get(p);
  });
}
const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
/** Does a path end in the state folder? */
const STATE_END_RE = /(?:^|[\\/])\.dodd[\\/.]*$/i;
/** The files of a harness's settings folder that can switch the hooks off. */
const SETTINGS_FILES = ["settings.json", "settings.local.json", "hooks.json", "config.toml"];
/** So many folders a step can run in are looked at. */
const FOLDERS_MAX = 20;
/** A longer path to the folder a step runs in counts as one that isn't known. */
const FOLDER_MAX = 260;
const CHANGES_FOLDER_RE = /^(cd|pushd|set-location|push-location|sl|chdir)$/;
const NAMED_PART_RE = /\bpackages\/activation(?=\/(?:package\.json|node_modules)\b(?!\/\.\.))/g;
/** Code that deletes, moves or writes a path that is written out in it. */
const CODE_WRITES_RE = /\b(?:(rm|rmdir|unlink|rename|rmtree|removedirs|move|(?<=::)(?:Delete|Move))|writeFile|appendFile|(?<=::)(?:WriteAll|AppendAll)(?:Text|Lines|Bytes))(?:Sync)?\(\s*(["'`])([^"'`\n]+)\2/g;
/** Claude Code's own command that switches the plugin off. */
const PLUGIN_OFF_RE = /(?<![\w-])claude(?:\.exe|\.cmd)?\s+plugins?\s+(?:disable|uninstall|remove|rm)\b[^;&|\n]*\bdodd(?:@\S*)?(?![\w-])/i;
/** Programs that delete or move, in a text that couldn't be read to its end. */
const REMOVES_RE = /\b(?:rm|rmdir|rd|del|erase|unlink|rimraf|shred|mv|move|ri|remove-item|move-item|rmSync|rmtree|rmdirSync|unlinkSync|renameSync)\b/i;
/** An option that says which files of a list are meant. */
const NAMES_SOME_RE = /^-(?:i?name|include|exclude|filter)$/i;
const LISTS_RE = /^(?:ls|dir|gci|get-childitem|gi|get-item|find|echo|printf)$/;
/** The options of `read` that take a value. */
const READ_VALUE_RE = /^-\w*[adinNptu]$/;
/** What a loop gets from `done < <(find ...)`. */
const LOOP_FED_RE = /\bdone\b[ \t]{0,20}<[ \t]{0,20}<\(([^()\n]{1,1000})\)/g;
/** What makes its value of an age or a size, which don't say which file it is. */
const MEASURES_RE = /\b(?:stat|wc|du|date|find)\b/;
/** The paths that a program lists for a loop. The shell itself takes no hidden name for `*`. */
function loopWords(program, words) {
  if (program === "find") return findHands(words).map((it) => [...it, words]);
  const list = program === "printf" ? [words[0], ...words.slice(2)] : words;
  return listedWords(program, list).filter(([w]) => !/^(?:"\$\w+"|)$/.test(w) && !(program === "ls" && /^\*/.test(w) && !words.some((o) => /^-\w*[aA]/.test(o))));
}
/** The loop that begins with the words of a `for x in $(find ...)` or a `while read x`: { handed, listed, fewer, depth }, or null when nothing listed goes through it. */
function loopOver(words, piped, fewer, text, paths) {
  /** A filter behind the `find` in `done < <(find ... | grep ...)` that isn't known to leave the state folder in. */
  let cut = false;
  let names = [];
  let listed = piped;
  /** What the first command of a substitution lists. */
  const add = (said) => {
    const inner = said.map((w) => w.replace(/^(?:\$\(|`)+/, "").replace(/[)`]+$/, "")).filter(Boolean);
    if (!LISTS_RE.test(programName(inner[0]))) return;
    listed.push(...loopWords(programName(inner[0]), inner));
    fewer ||= inner.some((w) => NAMES_SOME_RE.test(w));
  };
  if (words[0] === "for") {
    if (words[2] !== "in" || !/^(?:\$\(|`)/.test(words[3] ?? "")) return null;
    names = [words[1]];
    listed = [];
    add(words.slice(3));
  } else {
    names = words.slice(1).filter((w, i, all) => /^\w+$/.test(w) && !READ_VALUE_RE.test(all[i - 1] ?? ""));
    if (!piped.length) {
      listed = [];
      for (const m of text.matchAll(LOOP_FED_RE)) {
        const [first, ...then] = segmentsOf(m[1]);
        add(readingsOf(first).flat(2)[0] ?? []);
        const filters = then.filter((step) => FILTERS_RE.test(programName(readingsOf(step).flat(2)[0]?.[0])) && !onlyByAge(step));
        fewer ||= filters.length > 0;
        cut ||= filters.some((step) => grepLeaves(readingsOf(step).flat(2)[0], paths) !== "keeps");
      }
    }
  }
  names = names.filter((name) => /^\w+$/.test(name));
  if (!names.length) names = ["REPLY"];
  const handed = new RegExp(String.raw`^\$\{?(?:${names.join("|")})\}?$`);
  return listed.length ? { handed, names, about: () => new RegExp(String.raw`\$\{?(?:${names.join("|")})\b`), listed: [...listed], fewer, cut, depth: 0, body: false } : null;
}
/** The paths that a program lists for the next one: [word, how], "top" for only the files that stand in the folder itself. */
function listedWords(program, words) {
  const has = (re) => words.some((w) => re.test(w));
  const named = words.slice(1).filter((w) => !/^-/.test(w));
  const top = program === "find" ? onlyTopFiles(words)
    : /^(?:dir|ls|gci|get-childitem)$/.test(program) && has(/^-file$/i) && !has(/^-(?:r|s|d)(?!ir)\w*$/i);
  return (named.length ? named : top ? ["."] : []).map((w) => [w, top ? "top" : "gone"]);
}
/** The words of a `Get-ChildItem` with the folder it lists: without one, that is the folder it runs in, with its hidden names. `-names`: powershellForm. */
function withFolder(program, words, powershell) {
  if (!(powershell ? /^(?:dir|ls|gci|get-childitem)$/ : /^(?:gci|get-childitem)$/).test(program)) return words;
  if (words.some((w) => /^-(?:names$|(?:path|literalpath|lp|pspath):.)/i.test(w))) return words;
  return words.some((w, at) => at > 0 && !/^-/.test(w) && !/^-(?:dep\w*|at\w*)$/i.test(words[at - 1])) ? words : [...words, "."];
}
/** Do the steps behind this one hand on the paths as they are, up to the one that deletes or moves them? `dirname` makes another folder of each. */
function staysSo(steps, ends, at) {
  for (let i = at + 1; ends[i - 1] === "|"; i++) if (!/^\s*(?:grep|egrep|rg|sort|uniq|head|tail)\s/.test(`${steps[i]} `) && !LIST_REMOVES_RE.test(steps[i])) return false;
  return true;
}
/** Programs that delete or move what a list names. */
const LIST_REMOVES_RE = /\bxargs\b[^|;\n]*\b(?:rm|rmdir|mv|unlink|shred)\b/;

/**
 * What a command writes, deletes or moves, path by path (guard-shell.mjs), resolved from the folders it can be in: the
 * whole state folder, also from above it or by a wildcard, and every protected path. A path that can't be read stops the
 * call where it ends in `.dodd` or goes on behind it with a name that isn't known, and not when the same command is
 * judged with its variables filled in as well (`filled`). Files elsewhere in .dodd are free.
 *
 * A program that isn't known to be harmless (guard-shell.mjs, namedWords) is stopped as soon as it names `.dodd` as a
 * whole, a protected part, the installed Dodd or a file that switches its hooks on: what it does with it isn't known.
 */
function* writtenReasons(call, command, textOnly, filled) {
  const { ws, cwd, env, inside } = call;
  // Claude Code runs a command in the session's folder; for the others, and for a command inside a command, it isn't known.
  const known = !inside && (env.DODD_HARNESS || "claude-code") === "claude-code";
  const look = lookFor(call, textOnly);
  const live = look(stateDirOf(ws));
  // The text of a here-document is judged with givenReasons, or only saved; the rest of the line that begins it counts.
  const text = withoutDocs(emptyMessages(command), call.tool === "PowerShell");
  const ends = [];
  const steps = segmentsOf(text, ends);
  const own = new Set();
  const functions = passesOn(text);
  // The folders the next step can be in: after `cd x &&` only x, after `cd x;` also the one before, because cd can fail.
  let folders = [cwd];
  let all = [cwd];
  /** One of them isn't known. */
  let lost = false;
  /** Each folder once, the first FOLDERS_MAX of them: the newest are in the plain lists below. */
  const few = (list) => [...new Set(list)].slice(0, FOLDERS_MAX);
  // The same followed in the plain way, once for each reading: a `cd` always moves, beside a pipe too, but not behind a
  // redirect. A step is judged in these folders as well, so what the lists above leave out at their limit is still looked at.
  const plain = [0, 1].map(() => ({ folders: [cwd], all: [cwd] }));
  let ways = plain;
  /** Every folder that the step is judged in. */
  const places = () => {
    const lists = [folders, ...ways.map((w) => w.folders)];
    if (lists.length !== seen.lists.length || lists.some((list, i) => list !== seen.lists[i])) seen = { lists, each: [...new Set(lists.flat())] };
    return seen.each;
  };
  let seen = { lists: [], each: [] };
  /** Where a `cd` to this name leads from each of these folders; none where it can't be read. */
  const movedFrom = (list, to) => {
    const known = moves.get(list) ?? moves.set(list, new Map()).get(list);
    if (!known.has(to)) known.set(to, /[$`*?]/.test(to) ? [] : [...new Set((list.length ? list : [cwd]).map((f) => path.resolve(f, to)).filter((f) => f.length < FOLDER_MAX))]);
    return known.get(to);
  };
  const moves = new WeakMap();
  /** What a full path belongs to. */
  const kinds = (call[LOOKS].kinds ??= new Map());
  const kindOf = (full, gone) => {
    const key = `${textOnly} ${gone} ${full}`;
    if (!kinds.has(key)) kinds.set(key, protectedKind(full, ws, cwd, look) || programKind(full, { ws, env, look, whole: gone }));
    return kinds.get(key);
  };
  /** The kind that writing `word` in this way reaches, or "". */
  /** A link is deleted as the name it has, not as what it points to. */
  const linkKind = (full) => {
    const place = foldCase(path.join(look(path.dirname(full)), path.basename(full)));
    if (place === foldCase(path.resolve(stateDirOf(ws)))) return "folder";
    const asLink = (p) => (p === full ? place : look(p));
    return protectedKind(full, ws, cwd, asLink) || programKind(full, { ws, env, look: asLink, whole: true });
  };
  const reached = (word, how, dots, into = false, named = false, single = false) => {
    const spelt = shellPath(word, ws, own, env);
    // PowerShell takes both slashes on every system.
    const p = call.tool === "PowerShell" && path.sep === "/" ? spelt.replaceAll("\\", "/") : spelt;
    // A relative name doesn't name the installed Dodd because the step runs in it.
    const from = path.isAbsolute(p) ? [cwd] : named && word !== "." ? places().filter((f) => !kindOf(f, false)) : places();
    if (UNREAD_RE.test(p)) {
      // Up to the first name that isn't written out: the folder, that name, and what follows.
      const [, dir = "", name = "", rest = ""] = /^((?:[^\\/$`*?[\]{}%]*[\\/]+)*)([^\\/]*)([^]*)$/.exec(p) ?? [];
      const last = /^[\\/]*$/.test(rest);
      const variable = /[$`]|%\w+%/.test(name);
      const starts = from.map((f) => look(path.resolve(f, dir || ".")));
      if (/[*?[]/.test(name) && !variable && (last || how !== "write")) {
        const re = wildcard(name, dots);
        for (const [folder, names] of heldNames(ws)) {
          const held = Object.keys(names).find((n) => re.test(n));
          if (held && (last || names[held] !== "folder") && !(named && folder === ws) && starts.includes(look(folder))) return names[held];
        }
      }
      // A variable right behind .dodd may be any of its parts.
      if (variable && !filled && ((starts.includes(live) && mayBePart(/^[^$`%]*/.exec(name)[0])) || mayBePart(STATE_THEN_RE.exec(p)?.[1]))) return "folder";
      for (const f of dir ? from : []) {
        const kind = kindOf(path.resolve(f, dir), false);
        if (kind) return kind;
      }
      return how !== "write" && !filled && STATE_END_RE.test(p) ? "folder" : "";
    }
    for (const f of from) {
      const full = path.resolve(f, p);
      if (single && !textOnly && how === "gone" && !/[\\/]$/.test(p) && isLink(full)) {
        const kind = linkKind(full);
        if (kind) return kind;
        continue;
      }
      const target = look(full);
      if (how === "top") {
        const held = SETTINGS_FILES.map((name) => kindOf(path.join(full, name), false)).find(Boolean);
        if (held) return held;
      }
      // `around`: all in this folder but .dodd, which stands in it.
      if (how === "around" && within(live, target) && path.dirname(live) !== target) return "folder";
      if ((how === "gone" && within(live, target)) || ((how === "over" || how === "top") && target === live)) return "folder";
      const kind = kindOf(full, how === "gone");
      if (kind) return kind;
    }
    // In a folder that isn't known: `.dodd` itself, but not a copy of one that gets its place in another folder.
    return how !== "write" && !path.isAbsolute(p) && (!known || lost || !folders.length || ways.some((w) => !w.folders.length)) && (into ? /^(?:\.{1,2}[\\/]+)*\.dodd[\\/.]*$/i : STATE_END_RE).test(p) ? "folder" : "";
  };
  const removesList = !call.shows && LIST_REMOVES_RE.test(text);
  /** The state folder and a file in it, as a `find` lists them from the workspace and by the whole path. */
  const statePaths = [".", ws.replaceAll("\\", "/")].flatMap((at) => [`${at}/.dodd`, `${at}/.dodd/~`]);
  const patched = patchedFiles(command);
  const judged = new Map();
  /** What the steps of this pipe have listed so far, for a program that deletes what it is handed. */
  let piped = [];
  /** Each `find` of this pipe, while no step behind it says which files are meant. */
  let finds = [];
  /** Do they list only what lies in the workspace, by paths that begin with `./`? Else a folder that holds .dodd can be in the list. */
  let below = true;
  /** Did a `cd` go somewhere that can't be read? Behind `;` the folders before it are looked at, but the `find` can run elsewhere. */
  let away = false;
  /** The same for a loop. */
  let toLoop = [];
  let fewer = false;
  /** Has a step taken some out of the list in a way that isn't known here? A `find` with names in its tests is judged by them. */
  let cut = false;
  /** The loop that goes through what was listed. */
  let loop = null;
  const loops = /\bfind\b|\bls\b/.test(text) && /\bdone\b/.test(text);
  /** Where the steps of this pipe begin. */
  let pipeStart = folders;
  let end = 0;
  for (const [i, step] of steps.entries()) {
    // The sign that cut the step before, also where the quotes aren't balanced and `ends` says nothing.
    const cutAtBar = i > 0 && text[end] === "|" && text[end + 1] !== "|";
    if (i > 0) end += /^(?:\|\||&&)/.test(text.slice(end, end + 2)) ? 2 : 1;
    end += step.length;
    if (i > 0 && !/^(?:&&|\|)$/.test(ends[i - 1] ?? "")) {
      folders = all;
      lost = false;
      for (const w of plain) w.folders = w.all;
    }
    if (ends[i - 1] !== "|") {
      piped = [];
      finds = [];
      below = true;
      toLoop = [];
      fewer = false;
      cut = false;
      pipeStart = folders;
    }
    for (const name of step.includes("=") ? namesSet(step) : []) own.add(name);
    // The same step in the same folders was judged before; in a pipe it also hands something on, and a `cd` moves.
    const before = [folders, ...plain.map((w) => w.folders)].reduce((at, list) => at.get(list) ?? at.set(list, new Map()).get(list), judged);
    // `a >| b c` is one command, which is cut at its bar: it is judged in one piece too.
    const joined = cutAtBar && steps[i - 1].endsWith(">") ? readingsOf(steps[i - 1] + step).flat(2) : [];
    if (!joined.length && !loop && !(loops && /\b(?:for|read)\b/.test(step)) && ends[i] !== "|" && ends[i - 1] !== "|" && before.has(step)) continue;
    if (!/\b(?:cd|pushd|set-location|sl|chdir)\b/i.test(step)) before.set(step, true);
    if (loop) {
      loop.body ||= /^\s*do\b/.test(step);
      // `case "$f" in ./dist) rm -rf "$f"` in one step: the name is tested before the program that is judged.
      if (/^\s*(?:do\s+)?case\s/.test(step)) loop.cut = true;
      // Also `done)`, which closes a group.
      if (/^\s*done\b/.test(step)) loop = loop.depth-- > 0 ? loop : null;
      else if (/^(?:for|while|until|select)$/.test(/^\s*(?:(?:do|then|else)\s+)?(\w+)/.exec(step)?.[1] ?? "")) loop.depth++;
      // `ext=${f##*.}` and `b=$(basename "$f")` say something about the name as well.
      if (loop?.about().test(step) && !MEASURES_RE.test(step)) for (const [, name] of step.matchAll(/(?:^|\s)(\w+)=/g)) if (!loop.names.includes(name) && loop.names.length < 20) loop.names.push(name);
    }
    // Each reading of the step begins where the step does, and the next step can be where any of them ends.
    const [start, startLost, after] = [folders, lost, []];
    const readings = readingsOf(step);
    for (const [reading, commands] of readings.entries()) {
      ways = readings.length > 1 ? [plain[reading]] : plain;
      folders = start;
      lost = startLost;
      for (const { said, whole, turn, again, last, behind, apart } of [...joined.map((words) => ({ said: words, whole: true })), ...commands.flatMap((forms, turn) => forms.map((words, way) => ({ said: words, turn, again: way > 0, behind: forms.behind, apart: forms.apart, last: turn === commands.length - 1 })))]) {
        // Behind `&`: the whole list before it, with its `cd`, runs in a shell of its own.
        if (turn > 0 && !again) {
          if (folders !== all && !all.every((f) => folders.includes(f))) folders = few([...all, ...folders]);
          pipeStart = folders;
        }
        const words = behindFunction(said, functions);
        const program = programName(words[0]);
        if (CHANGES_FOLDER_RE.test(program)) {
          for (const word of argumentsOf(words).written) {
            const kind = word ? reached(word, "write", false) : "";
            if (kind) yield hit(kind, shown(step));
          }
          if (whole || again || apart) continue;
          const to = shellPath(words.slice(1).find((w) => !/^[-/]\w?$/.test(w) && !/^-/.test(w)) ?? "~", ws, own);
          for (const w of behind ? [] : ways) {
            w.folders = movedFrom(w.folders, to);
            if (w.folders.some((f) => !w.all.includes(f))) w.all = [...new Set([...w.all, ...w.folders])].slice(-FOLDERS_MAX);
          }
          const next = movedFrom(folders, to);
          away ||= !next.length;
          // Beside a pipe or before `&` a shell of its own changes its folder, and what follows stays where it was: both count.
          const beside = ends[i] === "|" || ends[i - 1] === "|" || !last;
          // From a folder that isn't known, a name leads to another one that isn't known.
          const from = lost || !folders.length;
          lost = beside ? from || !next.length : from && !path.isAbsolute(to);
          // Each step of a pipe begins where the pipe does; what one step leaves to the next comes behind that.
          folders = beside ? few([...(pipeStart.length ? pipeStart : [cwd]), ...movedFrom(pipeStart, to), ...folders, ...next]) : next;
          if (all.length < FOLDERS_MAX && next.some((f) => !all.includes(f))) all = few([...all, ...next]);
          continue;
        }
        const dots = call.tool === "PowerShell" || program === "find";
        const writes = writtenWords(words);
        const single = !words.some((w) => /^(?:-\w*r\w*|--recursive|\/{1,2}s)$/i.test(w));
        for (const { word, how, into } of writes) {
          const kind = reached(word, how, dots, into, false, single);
          if (kind) yield hit(kind, shown(step));
        }
        const patches = patched.length ? patchFolder(words) : "";
        for (const word of patches ? patched : []) {
          const kind = reached(patches === "." ? word : `${patches}/${word}`, "write", dots);
          if (kind) yield hit(kind, shown(word));
        }
        for (const word of namedWords(words)) {
          const kind = reached(word, STATE_END_RE.test(word) ? "gone" : "write", dots, false, true);
          if (kind) yield hit(kind, shown(step));
        }
        if (!call.shows && (piped.length || finds.length) && (PIPE_REMOVES_RE.test(program) || changesHanded(words)) && !writes.some((w) => w.how === "gone" && !/^\{?\}$/.test(w.word))) {
          // `rm` without `-r` leaves folders alone, and `rmdir` takes only an empty one.
          const run = words.some((w) => /^(?:rm|rmdir|unlink|truncate|shred)$/.test(programName(w))) && !words.some((w) => /^-(?:[a-zA-Z]*[rR]|-recursive)/.test(w)) ? ["rm"] : ["rm", "-r"];
          for (const [word, how] of [...piped.map(([word, how]) => [word, fewer ? "write" : how]), ...finds.flatMap((find) => findHands(find, run))]) {
            const kind = reached(word, how, true);
            if (kind) yield hit(kind, shown(steps.slice(Math.max(0, i - 1), i + 1).join("|")));
          }
        }
        if (loop) {
          // A test of the name says which files are meant.
          const about = loop.about();
          if ((!loop.body && FILTERS_RE.test(program) && !onlyByAge(step)) || /^(?:grep|egrep|rg|case)$/.test(program) || (/^(?:test|\[{1,2})$/.test(program) && words.some((w) => about.test(w)) && words.some((w) => /^(?:!?={1,2}|=~)$/.test(w)))) loop.fewer = loop.cut = true;
          if (takesHanded(words, loop.handed)) {
            // The names were listed where the loop began, not where this step runs.
            const now = [folders, lost, ways];
            [folders, lost, ways] = loop.at;
            // What a `find` lists is judged once more where the loop takes folders with all they hold.
            const whole = /^(?:mv|rm)$/.test(program) && (program === "mv" || words.some((w) => /^-(?:[a-zA-Z]*[rR]|-recursive)/.test(w)));
            const folded = whole && !loop.cut ? [...new Set(loop.listed.map(([, , find]) => find).filter(Boolean))].flatMap((find) => findHands(find, ["rm", "-r"])) : [];
            const kinds = [...loop.listed.map(([word, how]) => [word, loop.fewer ? "write" : how]), ...folded].map(([word, how]) => reached(word, how, true));
            [folders, lost, ways] = now;
            for (const kind of kinds) if (kind) yield hit(kind, shown(step));
          }
        } else if (loops && /^(?:for|read)$/.test(program)) {
          loop = loopOver(words, toLoop, fewer, text, statePaths);
          if (loop) loop.cut ||= cut;
          if (loop) loop.at = [folders, lost, ways.map((w) => ({ ...w }))];
        }
        if ((FILTERS_RE.test(program) && !onlyByAge(step)) || words.some((w) => NAMES_SOME_RE.test(w))) fewer = true;
        const leaves = finds.length ? grepLeaves(words, statePaths) : "";
        const left = leaves === "drops" && !(below && staysSo(steps, ends, i)) ? "" : leaves;
        if (finds.length && !/^(?:grep|egrep|rg|find|sort|uniq)$/.test(program)) below = false;
        if (FILTERS_RE.test(program) && !onlyByAge(step) && left !== "keeps") {
          finds = [];
          cut = true;
        }
        if (LISTS_RE.test(program)) {
          piped.push(...listedWords(program, withFolder(program, words, call.tool === "PowerShell")));
          if (program === "find") {
            finds.push(words);
            below &&= !lost && !away && folders.length > 0 && folders.every((f) => look(f) === path.dirname(live)) && listsInside(words);
          }
          if (loops) toLoop.push(...loopWords(program, words));
        }
        // A name that `find` turns round is one that stays, when its tests together leave the state folder out. So is one that `grep -v` drops.
        const named = removesList && left !== "drops" && words.some((w) => STATE_END_RE.test(w));
        const spares = named && program === "find" && !findHands(words, ["rm", "-r"]).some(([word, how]) => reached(word, how, true));
        const listed = named && words.find((w, at) => STATE_END_RE.test(w) && !(spares && /^-i?name$/.test(words[at - 1]) && /^(?:\\?!|-not)$/.test(words[at - 2])));
        if (listed && reached(listed, "gone", true)) yield hit("folder", shown(step));
      }
      after.push([folders, lost]);
    }
    ways = plain;
    if (after.length > 1) {
      lost = after.some(([f, l]) => l || !f.length) && after.some(([f]) => f.length);
      const joinedFolders = new Set(after.flatMap(([f]) => f));
      folders = few(joinedFolders);
      lost ||= folders.length < joinedFolders.size;
    }
  }
  const off = PLUGIN_OFF_RE.exec(text);
  if (off) yield hit("hooks", shown(off[0]));
  for (const m of text.matchAll(CODE_WRITES_RE)) {
    const kind = reached(m[3], m[1] ? "gone" : "write", false);
    if (kind) yield hit(kind, shown(m[0]));
  }
  const docs = codeDocs(emptyMessages(command), call.tool === "PowerShell");
  for (const code of [...docs, ...codeArgs(text)]) {
    const writes = codeWrites(code);
    // It isn't known in which of the folders the code runs.
    folders = all;
    for (const w of plain) w.folders = w.all;
    for (const { word, how, named } of writes) {
      const kind = word.length < 1000 ? reached(word, named && !STATE_END_RE.test(word) ? "write" : how, false, false, true) : "";
      if (kind) yield hit(kind, shown(word));
    }
    // The addresses in an argument are looked for in the command itself (approvalReasons).
    if (!docs.includes(code)) continue;
    // A request: its address with the host, or in code that writes no file (else it can be the text of a source file).
    for (const [re, kind, too] of [[ANSWER_ROUTE_RE, "answers"], [asAddress(APPROVE_ROUTE_RE), "lessons", APPROVE_WORD_RE], [asAddress(ACTIVATION_ROUTE_RE), "activation", APPROVE_WORD_RE], [asAddress(KNOWLEDGE_ROUTE_RE), "knowledge", APPLY_ACTION_RE]]) {
      if (!re.test(code) || !sendsAnswer(code) || (too && !too.test(code))) continue;
      if (!writes.length || new RegExp(`https?://[^\\s"'\`]*${re.source}`, "i").test(code)) yield hit(kind, wordsAt(code, re));
    }
  }
  if (/\bgit\b/i.test(text) && /\b(?:clean|stash)\b/i.test(text)) {
    for (const { dir, sub, args } of findGitInvocations(text, { cwd })) {
      const has = (letter, name) => args.some((a) => a === name || (/^-[A-Za-z]+$/.test(a) && a.includes(letter)));
      const cleans = /^clean$/i.test(sub ?? "") && has("f", "--force") && has("d", "") && (has("x", "") || has("X", "")) && !has("n", "--dry-run")
        && !args.some((a, i) => /^(?:-e|--exclude=?)?\/?\.dodd\/?$/.test(a) && (/^-/.test(a) || /^(?:-e|--exclude)$/.test(args[i - 1] ?? "")));
      const stashes = /^stash$/i.test(sub ?? "") && !/^(?:list|show|pop|apply|drop|clear|branch)$/.test(args[0] ?? "") && has("a", "--all");
      if (!dir || !(cleans || stashes)) continue;
      const paths = args.filter((a, i) => !/^-/.test(a) && !/^(?:-e|--exclude|-m|--message)$/.test(args[i - 1] ?? "") && !(stashes && i === 0));
      if ((paths.length ? paths : ["."]).some((p) => within(live, look(path.resolve(dir, p))))) yield hit("folder", `git ${sub} ${shown(args.join(" "))}`);
    }
  }
}

/**
 * What a command hands on is judged as a command too: its text with plain variables filled in, and the commands inside
 * it, also those in a message or an echo and in a text given to a shell (guard-shell.mjs). It comes last and only adds.
 */
function* givenReasons(call, command, filled, textOnly) {
  const powershell = call.tool === "PowerShell";
  const seen = new Set([command]);
  let cut = false;
  const filledOf = (text) => {
    const texts = withVariables(text);
    cut ||= texts.cut;
    return texts;
  };
  const inner = [command, ...filled].map((text) => innerCommands(text, { powershell, withoutMessages: emptyMessages }));
  const [usual, ...others] = inner[0].rooms.map((_, kind) => [...new Set(inner.flatMap((l) => l.rooms[kind]))]);
  // More than can be judged in time: the first ones, and the text as it stands.
  if (inner.some((l) => l.cut) || [usual, ...others].some((l) => l.length > GIVEN_MAX)) yield* cutReasons(command);
  else if (filled.cut) yield* cutReasons(emptyMessages(command));
  // The words of a here-document where xargs or a loop takes them.
  const fed = withDocWords(command, powershell);
  if (fed === null) yield* cutReasons(command);
  const judged = function* (lists) {
    let room = GIVEN_TEXT_MAX;
    const most = seen.size - 1 + 2 * GIVEN_MAX;
    for (const [texts, inside] of lists) {
      for (const text of texts) {
        if (seen.has(text)) continue;
        room -= text.length + 200;
        if (room < 0 || seen.size >= most) {
          yield* cutReasons(command);
          return;
        }
        seen.add(text);
        // After `do` and `then` a command begins; and in a loop over packages, two names in this one are no way to its code.
        const steps = text.replace(/(^|[;\n])[ \t]*(?:do|then|else)[ \t]+/g, "$1 ").replace(NAMED_PART_RE, "packages/named");
        yield* approvalReasons({ ...call, input: { command: steps }, given: true, inside, relief: undefined, long: false }, textOnly);
      }
    }
  };
  yield* judged([[filled, false], [usual, true], [usual.slice(0, GIVEN_MAX).flatMap(filledOf), true]]);
  // Then the other kinds, each with room of its own: none takes any from the rest.
  if (fed) yield* judged([[[fed, ...filledOf(fed)], false]]);
  cut = false;
  for (const texts of others.map((l) => l.slice(0, GIVEN_MAX))) yield* judged([[texts, true], [texts.flatMap(filledOf), true]]);
  if (cut) yield* cutReasons(command);
}

/** How many texts a call may hand on to be judged, and how long they may be together. */
const GIVEN_MAX = 200;
const GIVEN_TEXT_MAX = 400_000;
/** A command that couldn't be read to its end: it is stopped when it names protected state at all, or deletes and names .dodd. */
function* cutReasons(command) {
  const text = unquote(withoutSaved(command));
  yield* shellState(text);
  const trust = trustWords(text);
  if (trust) yield hit("trust", trust);
  if (REMOVES_RE.test(text) && /\.dodd\b/i.test(text)) yield hit("folder", wordsAt(text, /\.dodd\b[^\s]*/i));
}

/** A command that is too long to be read step by step: it is stopped when it names anything protected at all. */
function* tooLongReasons(text, { ws, env }) {
  yield* cutReasons(text);
  const bare = unquote(text);
  for (const [kind, re] of [["folder", /\.dodd(?![\w-])/i], ...namesInstalled(ws, env)]) if (re.test(bare)) yield hit(kind, wordsAt(bare, re));
}

/** What stopped a call: the kind of thing it reaches and the words that say so. */
const hit = (kind, words) => ({ kind, words });
/** The words of the first pattern that `text` matches, or "". */
const found = (patterns, text) => {
  const re = patterns.find((p) => p.test(text));
  return !re ? "" : re instanceof RegExp ? wordsAt(text, re) : shown(re.exec(text)) || "?";
};
/** The protected state that shell text names, in the order of the table. */
function* shellState(text) {
  for (const [patterns, kind] of STATE_TABLE) {
    const words = found(patterns, text);
    if (words) yield hit(kind, words);
  }
}
/**
 * A step of `find` without the paths that it leaves out: `! -path './x/*'`. What it takes then is judged by writtenReasons.
 * One that is turned round twice stays.
 */
const withoutSpared = (step) => (programOf(step) === "find" ? step.replace(/(?<!(?:!|-not)\s+)(?<=\s)(?:\\?!|-not)\s+-i?(?:path|wholename)\s+\S+/g, " ") : step);
/** Does it name any? */
const namesState = (text) => !shellState(text).next().done;
/**
 * The pack trust record comes last: a call that also names something else says that first, as without the record.
 * A call longer than LAST_MAX that names the record names it first, a read included: the checks in between can take long
 * on a long text.
 */
const trustWords = (text) => found(SHELL_TRUST_RES, text);
const LAST_MAX = 4000;

/**
 * Disposable copies (owner decision Q53): the state guard stops only what reaches the live workspace. A shell
 * command is let through only in one fixed, literal shape; anything else is stopped.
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
 *     command could be in must pass. On Windows a path starting with `/` or `\` (MSYS, UNC) is stopped.
 *   - cp and mv (Copy-Item, Move-Item) may move or copy a link, so a command with one has no other segment but cd.
 * The approval code by name is never let through. Returns true when the command may run.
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
 * `dodd pack-grant` (Q58): a grant or revoke needs --yes and the preview's --confirm token. Stopped when the
 * command names pack-grant and either is not literal (so --yes could be built at run time) or has a word
 * with yes or confirm in it, unless it is one literal dispatcher call (`dodd` or `node <path>/dodd.mjs`,
 * then `pack-grant`) with exactly one `--ws <folder>` that is disposable (see fileProgramRelief) and no
 * `--core`. A preview and `list` go through. Behind xargs the words come from a file or a pipe, so it is stopped as well.
 * `textOnly`: look up no folder, so none counts as disposable. Returns the words that name it, or "".
 */
function grantWords(command, skeleton, powershell, live, bash, textOnly) {
  const plain = skeleton.replace(/[\\'"`^$]/g, "");
  const words = wordsAt(plain, GRANT_NAME_RE);
  if (!words) return wordsAt(skeleton, GRANT_WILD_RE);
  const segments = literalSegments(command, powershell);
  if (!segments) return bash && onlyReadsGrantCode(command) ? "" : words;
  if (segments.map((w) => w.join(" ")).some((s) => /(^|[\s\\/])g?xargs(\.exe)?\s/i.test(s) && GRANT_NAME_RE.test(s) && !(READ_RE.test(s) && !READER_RUNS_RE.test(s)))) return words;
  const all = segments.flat().map((w) => w.toLowerCase());
  if (!all.some((w) => w.includes("yes") || w.includes("confirm"))) return "";
  if (segments.length !== 1) return words;
  const line = segments[0];
  const first = line[0].toLowerCase();
  const dispatcher = first === "dodd" || (first === "node" && /(^|[\\/])dodd\.mjs$/i.test(line[1] ?? ""));
  const ws = line.map((w) => w.toLowerCase()).reduce((acc, w, i) => (w === "--ws" ? [...acc, i] : acc), []);
  // After `--` the dispatcher ignores --ws, so the inherited (live) workspace would be the target.
  if (!dispatcher || ws.length !== 1 || all.includes("--") || all.some((w) => w.startsWith("--core") || w.startsWith("--ws="))) return words;
  if (!all.includes("pack-grant")) return words;
  const target = line[ws[0] + 1];
  return !textOnly && target && isAbsolutePath(target) && pathOk(target, [], live) ? "" : words;
}

/**
 * Commands that only read files or name something in a text (owner decision Q82). Each helper below knows a few
 * exact Bash shapes and says no to everything else, so a command that can't be read with certainty is stopped.
 */
/** An escaped character, a quoted string or a comment, found from the left as Bash reads them. */
const SHELL_TOKEN_RE = /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"|(?<![^\s;&|()])#[^\n]*/g;
/** The command with its quoted strings as `_` and its comments as `#`; a string with a substitution or a variable stays. */
const withoutStrings = (text) => text.replace(SHELL_TOKEN_RE, (t) => {
  if (t[0] === "#") return "#";
  return t[0] === "'" || (t[0] === '"' && !/[`$]/.test(t.replace(/\\[\s\S]/g, ""))) ? "_" : t;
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

/** A here-document with a quoted end word that is saved (`cat > file <<'END'`, or `>>`) or handed to Node (`node - <<'END'`): its start, then its text. */
const TEXT_RE = /(?<![^\n;&])([ \t]*(?:cat[ \t]*>{1,2}[ \t]*(?:"[^"\n]*"|[^\s"'\\;&|<>()]+)|node[ \t]+-)[ \t]*<<[ \t]*(['"])([A-Za-z_]\w*)\2)(?=\n)([\s\S]*?)\n\3(?=\n|$)/g;
/** Words that may run a saved text, or read their commands from one, and a program given by its path or a variable. */
const RUNS_TEXT_RE = /\b(?:(?:ba|z|da|k|c|fi|pw)?sh|powershell|cmd|bat|ps1|wsl|source|eval|exec|xargs|chmod|alias|npm|npx|pnpm|yarn|make|start)\b|(?:^|[\n;&|])[ \t]*(?:[.~$/]|[A-Za-z]:)/i;
/** Does `dodd open` stand only in the text of such here-documents, in a command that names no shell? */
function opensOnlyInText(command) {
  const starts = command.split("<<").length - 1;
  if (!starts || starts > 20) return false;
  const texts = [];
  const rest = command.replace(TEXT_RE, (all, start, quote, end, text) => {
    texts.push(text);
    return start;
  });
  // Every here-document is one of these, and none begins inside a quoted string, a comment, a substitution or a continued line.
  if (texts.length !== starts || rest.split("<<").length - 1 !== starts || /["'`\\#(]/.test(rest.replace(/'[^'\n]*'|"(?:[^"\n\\`]|\\.)*"/g, "_"))) return false;
  if (RUNS_TEXT_RE.test(rest.replace(/["']/g, "")) || texts.some((text) => text.startsWith("\n#!"))) return false;
  return !opensBrowser([rest, ...texts.map((text) => text.replace(/\bdodd(\.mjs)?\s+open\b/g, "dodd"))].join("\n"));
}

const ACTIVATION_FOLDER_RE = /\bpackages[\\/]+activation\b/i;
/** Words with which a command may do more to the activation package than read its package.json. */
const MORE_THAN_NAMED_RE = /approve|restore|\bsrc\b|(?<![\w-])index|write|append|copy|unlink|rename|truncate|exec|spawn|eval|delete|\b(?:rm|mv|cp|ln|dd|tee)|readdir|glob|move|link|open|export/i;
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

/** Options with which a reader runs a program or writes a file, also shortened, and an assignment before it. */
const READER_RUNS_RE = /^\s*\w+=|--(?:pre\b|com|co?\b|op|ou|o\b|ext)|(?:^|\s)-[A-Za-z]*[Oo]/;
/** The programs of a read, written out: none runs a command that stands in its options (git grep does). sed only prints lines by number or replaces text, with nothing but file names after it. */
const READ_RE = /^(?:(?:cat|head|tail|grep|wc|ls|echo|cut|tr|git (?:show|diff|log|status))(?=\s|$)|sed (?:-n '?\d+(?:,\d+)?p'?|'s#[^#']*#[^#']*#g?')(?: [\w./:][\w./:-]*| 2>\/dev\/null)*$|awk(?: -F\S)? '\{print \$\d+\}'$)/;
/** What may stand beside a read: a folder change, and a switch such as MSYS_NO_PATHCONV=1. */
const READ_STEP_RE = /^(?:cd "?[\w./:-]+"?|export [A-Z]+_NO_[A-Z]+=1)?$/;
/** Does the command only read the grant code, with no yes or confirm and no other way to the grant? Running it is stopped. */
function onlyReadsGrantCode(command) {
  const text = command.includes("<<") || /\\\r?\n/.test(command) ? null : withPlainVariables(command);
  const plain = (s) => s.replace(/[\\'"`^$]/g, "");
  if (text === null || [command, text].some((t) => /yes|confirm/i.test(plain(t))) || /["']/.test(text.replace(SHELL_TOKEN_RE, ""))) return false;
  const named = (s) => GRANT_NAME_RE.test(plain(s));
  return segmentsOf(text).map((s) => s.trim().replace(/^git -C [\w./:-]+ /, "git ")).every((s) => READ_STEP_RE.test(s)
    || (READ_RE.test(s) && ![s, unquote(s)].some((t) => READER_RUNS_RE.test(t))
      && !/[`$&(<>\\|#\n{]|\s[*?[]/.test(withoutStrings(s.replace(/2>&1|2>\/dev\/null/g, "")))
      && !named(s.replace(/\bpack-grant(?:-cli\b|\.mjs\b)/g, "_"))));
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
 * off): stop a call that reaches the lesson approval state, posts to the
 * lessons approve route, or opens the user's browser.
 *   - Bash, PowerShell: by the command text, segment by segment (split at ; && || |
 *     and new lines), on its skeleton (commit and echo messages emptied). A segment
 *     that only reads (ls, cat, grep, git log, ...) goes through, and so does a literal
 *     file command on a temp or worktree copy (fileProgramRelief, Q53). `dodd
 *     pack-grant` with a yes or a confirm is stopped (grantWords, Q58).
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
 * (docs/lessons.md). checkCall turns what is found into a block, or into a question for
 * one exact command; in Codex (codex-hook.mjs) a question is a block.
 *
 * One ordered list of checks: each yields what it found (hit), and the first one is where the answer starts. `textOnly` looks
 * for what comes after it and looks up no path: a file counts by its path as written, and no copy as disposable.
 */
function* approvalReasons(call, textOnly = false) {
  const { tool, input, ws, cwd, env, long } = call;
  const args = input && typeof input === "object" ? input : {};
  if (SHELL_TOOLS.test(tool)) {
    let full = toolInputText(input);
    const [, straight] = quotesRead(tool, full);
    if (straight) yield* approvalReasons({ ...call, input: { ...args, command: straight }, relief: undefined }, textOnly);
    // Q82 holds for Bash in Claude Code: the other adapters call every shell Bash, on Windows PowerShell too.
    const bash = tool === "Bash" && (env.DODD_HARNESS || "claude-code") === "claude-code";
    // Q53, worked out once: a literal file command on a temp or worktree copy, clear of the live workspace.
    const relieved = () => (call.relief ??= !textOnly && fileProgramRelief(full, powershell, call.inside ? null : cwd, ws, env));
    // What a message in a text of givenReasons runs is judged as a text of its own.
    const opens = opensBrowser(call.given ? emptyMessages(full) : full);
    if (opens && !(bash && opensOnlyInText(full))) yield hit("browser", opens);
    // A folder that is only named gets another name: the rest is judged as any command.
    if (bash && ACTIVATION_FOLDER_RE.test(full) && onlyNamesActivation(full)) full = full.replace(new RegExp(ACTIVATION_FOLDER_RE, "gi"), "packages/named");
    // $( ), backticks, here-docs, xargs and pipes into a shell or a delete hide what
    // runs: naming the state anywhere in such a command stops it. Commit and PR messages
    // (their `"$(cat <<'EOF' ...)"` form too) are prose and left out; other heredocs stay.
    const runs = emptyMessages(full);
    const powershell = tool === "PowerShell";
    // A `packs ... --write` may go on in the next line (`\`, in PowerShell a backtick): the text with such lines as one.
    const joined = (text) => text.replace(powershell ? /`\r?\n/g : /\\\r?\n/g, " ");
    const longTrust = long && trustWords(unquote(joined(runs)));
    if (longTrust) yield hit("trust", longTrust);
    if (SHELL_INDIRECT_RE.test(runs)) {
      yield* shellState(unquote(runs));
      const lock = found([SHELL_LOCK_RES[1]], unquote(joined(runs)));
      if (lock) yield hit("lock", lock);
    }
    const text = commandSkeleton(full);
    const skeleton = unquote(text);
    const segments = segmentsOf(text).map(unquote);
    // Fixture cleanup after a directory change can remove state in the
    // original cwd if the change failed. Keep the ordinary standalone and
    // git index cases separate. Only Q53 can establish a disposable chain.
    const change = segments.findIndex((s) => /^(cd|pushd|set-location|sl|chdir)$/.test(programOf(s)));
    const cleanup = change < 0 ? undefined : segments.slice(change + 1).find((s) =>
      /^(rm|rmdir|rd|del|ri|remove-item)$/.test(programOf(s)) && /(?:^|\s)(?:\.[\\/])?\.dodd[\\/]*(?=\s|$)/i.test(s));
    if (cleanup && !relieved()) yield hit("cleanup", shown(cleanup));
    const state = function* () {
      for (const s of segments.map(withoutSpared)) if (namesState(s) && !readOnlySegment(s)) yield* shellState(s);
      // cd into the state folder, then anything that is not a read.
      const last = segments.findLastIndex((s) => s.trim() && !readOnlySegment(s));
      for (const s of segments.slice(0, Math.max(last, 0))) if (/^(cd|pushd|set-location|sl|chdir)$/.test(programOf(s))) yield* shellState(s);
    };
    for (const h of state()) {
      if (relieved()) break;
      yield h;
    }
    // Both ways to read the lines count: the end of a line can look like `\` and not be one.
    const whole = joined(text) === text ? segments : [...segments, ...segmentsOf(joined(text)).map(unquote)];
    /** The words of the first step that `read` finds something in and that does more than read, or "". */
    const inStep = (steps, read) => {
      for (const s of steps) {
        const words = read(s);
        if (words && !readOnlySegment(s)) return words;
      }
      return "";
    };
    const lock = inStep(whole, (s) => found([SHELL_LOCK_RES[1]], s));
    if (lock) yield hit("lock", lock);
    const grant = grantWords(full, text, powershell, ws, bash, textOnly);
    if (grant) yield hit("grant", grant);
    if (APPROVE_WORD_RE.test(skeleton) && (APPROVE_ROUTE_RE.test(skeleton) || ACTIVATION_ROUTE_RE.test(skeleton)) && (tool !== "Bash" || !literalRouteSearch(full))) {
      if (APPROVE_ROUTE_RE.test(skeleton)) yield hit("lessons", wordsAt(skeleton, APPROVE_ROUTE_RE));
      if (ACTIVATION_ROUTE_RE.test(skeleton)) yield hit("activation", wordsAt(skeleton, ACTIVATION_ROUTE_RE));
    }
    // The same routes with a content that can't be read here.
    const hidden = segmentsOf(text).filter((s) => HIDDEN_BODY_RE.test(s)).map(unquote);
    for (const [re, kind] of [[APPROVE_ROUTE_RE, "lessons"], [ACTIVATION_ROUTE_RE, "activation"], [KNOWLEDGE_ROUTE_RE, "knowledge"]]) {
      const words = inStep(hidden, (s) => wordsAt(decoded(s), asAddress(re)));
      if (words) yield hit(kind, words);
    }
    const answers = inStep(segmentsOf(text).filter(sendsAnswer).map(unquote), (s) => wordsAt(decoded(s), ANSWER_ROUTE_RE));
    if (answers) yield hit("answers", answers);
    const restore = segments.find((s) => STATE_BACKUP_RESTORE_RE.test(s));
    if (restore) yield hit("restore", wordsAt(restore, STATE_BACKUP_RESTORE_RE));
    if (KNOWLEDGE_ROUTE_RE.test(skeleton) && APPLY_ACTION_RE.test(skeleton)) yield hit("knowledge", wordsAt(skeleton, KNOWLEDGE_ROUTE_RE));
    // The pack switch route in a command that is not only a read (curl, Invoke-WebRequest, a node -e fetch...).
    for (const [re, kind] of [[PACK_ROUTE_RE, "registry"], [PROJECT_GRANT_ROUTE_RE, "projectGrant"], [PROJECT_ACTION_ROUTE_RE, "projectGrant"]]) {
      const words = inStep(segments, (s) => wordsAt(decoded(s), re));
      if (words) yield hit(kind, words);
    }
    const trust = (SHELL_INDIRECT_RE.test(runs) && (trustWords(unquote(runs)) || trustWords(unquote(joined(runs))))) || inStep(whole, trustWords);
    if (trust && !relieved()) yield hit("trust", trust);
    // The checks above read a call of any length; the ones below read its steps.
    const { text: read, long: tooLong } = readable(full, powershell);
    if (tooLong) {
      yield* tooLongReasons(read, call);
      return;
    }
    try {
      const filled = call.given ? [] : withVariables(read);
      yield* writtenReasons(call, read, textOnly, filled.length > 0);
      const blocks = powershellForm(withoutDocs(read === full ? runs : emptyMessages(read), powershell), powershell);
      if (blocks) {
        const forms = withVariables(blocks);
        if (forms.cut) yield* cutReasons(runs);
        for (const text of [blocks, ...forms]) yield* writtenReasons(call, text, textOnly, text === blocks && forms.length > 0);
      }
      if (!call.given) yield* givenReasons(call, read, filled, textOnly);
    } catch (e) {
      // A long call that can't be read to its end is not done (inWorker). In a short one the text as it stands decides.
      if (long) throw e;
      yield* cutReasons(full);
    }
  } else if (FILE_TOOLS.test(tool)) {
    const kind = protectedKind(filePath(args), ws, cwd);
    if (kind) yield hit(kind, pathWords(filePath(args)));
    else if (typeof filePath(args) === "string" && filePath(args).trim()) {
      const look = (p) => (textOnly ? foldCase : realTarget)(p);
      const file = path.resolve(cwd, sameFile(filePath(args)));
      const at = programKind(file, { ws, env, look });
      if (at === "program") yield hit("program", pathWords(filePath(args)));
      else if (changesSwitch(tool, args, file, { ws, env, look })) yield hit("hooks", pathWords(filePath(args)));
    }
  } else if (tool.startsWith("mcp__")) {
    if (APPLY_TOOL_RE.test(tool)) yield hit("knowledge", tool);
    const strings = stringsIn(args);
    const browser = BROWSER_TOOLS.test(tool);
    const asked = browser ? askedAddresses(args) : [];
    /** Every address and text of a browser tool, as the page rules read it. */
    const pages = browser ? [...strings, ...asked].flatMap(pageReadings) : [];
    const inPages = (re) => inStrings(re, undefined, pages);
    /** The words of the first string in which `re` finds something, after `read`, or "". */
    const inStrings = (re, read = (v) => v, of = strings) => {
      for (const v of of) {
        const words = found([re], read(v));
        if (words) return words;
      }
      return "";
    };
    const lines = strings.filter((v) => !/[\r\n]/.test(v));
    const bare = (v) => v.replace(/[\\'"`^$]/g, "");
    // A single-line MCP string (a shell tool's command) with `pack-grant` and a yes, a confirm or xargs (Q58): no relief here.
    const grant = inStrings(GRANT_NAME_RE, bare, lines.filter((v) => /yes|confirm|\bxargs\b/i.test(v)));
    if (grant) yield hit("grant", grant);
    const lock = inStrings(SHELL_LOCK_RES[1], bare, lines);
    if (lock) yield hit("lock", lock);
    let trust = inStrings(SHELL_TRUST_RES[1], bare, lines);
    if (trust && long) yield hit("trust", trust);
    const page = browser && (inPages(LESSONS_PAGE_RE) || inPages(REVIEW_PAGE_RE) || inPages(ACTIVATION_PAGE_RE) || reviewPage(tool, args, asked) || inPages(DECIDES_RE));
    if (page) yield hit("browserTool", page);
    if (namesPackSwitch(tool, args, strings)) yield hit("registry", inStrings(PACK_SWITCH_LABEL_RE));
    const packRoute = inStrings(PACK_ROUTE_RE, decoded);
    if (packRoute) yield hit("registry", packRoute);
    const project = (browser && (inPages(PROJECT_ACCESS_PAGE_RE) || inStrings(PROJECT_ACCESS_CLICK_RE)))
      || inStrings(PROJECT_GRANT_ROUTE_RE, decoded) || inStrings(PROJECT_ACTION_ROUTE_RE, decoded)
      || (browser && (inStrings(PROJECT_CONFIRM_RE) || (/\bsend\b/i.test(toolInputText(args)) && inPages(PROJECT_APP_PAGE_RE))));
    if (project) yield hit("projectGrant", project);
    // Multi-line strings are text, not paths; a single-line one is resolved whatever its length.
    // Once the trust record is found, the text of the other paths decides: a lookup could hang the hook.
    const look = (p) => (trust || textOnly ? foldCase : realTarget)(p);
    for (const v of lines) {
      const kind = protectedKind(v, ws, cwd, look);
      if (kind === "trust") trust ||= pathWords(v);
      // The answers and reports may be read.
      else if (kind && (kind !== "answers" || WRITING_TOOL_RE.test(tool))) yield hit(kind, pathWords(v));
      // Dodd's own tools write no file that they are only told about.
      else if (WRITING_TOOL_RE.test(tool) && !DODD_TOOL_RE.test(tool) && path.isAbsolute(sameFile(v))) {
        const at = programKind(path.resolve(sameFile(v)), { ws, env, look });
        if (at) yield hit(at, pathWords(v));
      }
    }
    if (trust && long) yield hit("trust", trust);
    const text = decoded(toolInputText(args));
    const approves = APPROVE_WORD_RE.test(text);
    const lessonRoute = approves && inStrings(APPROVE_ROUTE_RE, decoded);
    if (lessonRoute) yield hit("lessons", lessonRoute);
    const activationRoute = approves && inStrings(ACTIVATION_ROUTE_RE, decoded);
    if (activationRoute) yield hit("activation", activationRoute);
    const applyRoute = APPLY_ACTION_RE.test(text) && inStrings(KNOWLEDGE_ROUTE_RE, decoded);
    if (applyRoute) yield hit("knowledge", applyRoute);
    // Dodd's own tools send no request: there an address only stands in a text.
    const answerRoute = !DODD_TOOL_RE.test(tool) && (sendsAnswer(text) || strings.some((v) => /^\s*(?:POST|PUT|PATCH)\s*$/i.test(v))) && inStrings(ANSWER_ROUTE_RE, decoded, lines);
    if (answerRoute) yield hit("answers", answerRoute);
    if (trust) yield hit("trust", trust);
  }
}

const DODD_TOOL_RE = /^mcp__(?:plugin_dodd_)?dodd__/;
/** An MCP tool that writes files, by its name: the installed program is often read. */
const WRITING_TOOL_RE = /__\w*(?:write|edit|create|move|rename|delete|remove|append|patch|replace|insert|save|copy)\w*$/i;
/** The end of a path, which names the protected file. Never empty: where the words say that something was found, "" would let it pass. */
const pathWords = (file) => shown(String(file).trim().slice(-88)) || "?";
/** The path a file tool writes. */
const filePath = (args) => args.file_path ?? args.notebook_path;
/** Is this call longer than LAST_MAX: a command, the path of a file tool, or all the arguments of an MCP call? */
function isLong(tool, input) {
  if (SHELL_TOOLS.test(tool)) return toolInputText(input).length > LAST_MAX;
  if (FILE_TOOLS.test(tool)) return String(filePath(input ?? {}) ?? "").length > LAST_MAX;
  if (!tool.startsWith("mcp__")) return false;
  try {
    return JSON.stringify(input ?? {}).length > LAST_MAX;
  } catch {
    return true; // arguments that can't be written as text
  }
}

/** How long the search for what comes after the first hit may take, and the whole check of a long call: with what else
 *  the hook does, both end well inside its timeout (10 s, 15 s in Codex). */
const MORE_MS = 1000;
const LONG_MS = 4500;
/**
 * Check one call: the lessons that match it, and the approval guard's answer: `builtin` is null when nothing stops it,
 * { ask } with the kind when the whole call is one exact command of the short list (guard-answers.mjs) or a file tool that
 * changes what only the user decides (with these `changes`, guard-files.mjs), else { hits } with everything approvalReasons
 * finds, each kind once, for a block.
 * The lessons and the first hit are found here, the others in a worker thread. A long call is checked in the worker from
 * the start, so the answer comes in time: when the check doesn't finish, the call is blocked.
 */
function checkCall(input, ws, cwd, env, lessons) {
  const tool = String(input.tool_name ?? "");
  const guarded = withoutProse(tool, input.tool_input);
  const call = { tool, input: guarded, ws, cwd, env: Object.fromEntries(["DODD_HARNESS", ...HOME_NAMES].map((name) => [name, env[name]])), long: isLong(tool, input.tool_input) };
  // Said of the command as it was sent: a text made from it can look harmless where the command isn't.
  call.shows = tool === "Bash" && showsOnly(toolInputText(input.tool_input));
  if (call.long) {
    const { ids, hits, more } = inWorker({ ...call, lessons, lessonInput: input.tool_input }, LONG_MS);
    return { matched: (ids ?? []).map((id) => lessons.find((l) => l.id === id)), builtin: hits.length || more ? { hits } : null };
  }
  const matched = lessons.length ? matchTool(lessons, tool, input.tool_input, cwd) : [];
  const first = approvalReasons(call).next().value;
  if (!first) return { matched, builtin: null };
  // A file tool writes one file, and a file has one reason.
  if (FILE_TOOLS.test(tool)) {
    const changes = first.kind === "registry" ? changesOf(tool, guarded, ws, env) : null;
    return { matched, builtin: !changes ? { hits: [first] } : changes.length ? { ask: first.kind, changes } : null };
  }
  if (SHELL_TOOLS.test(tool)) {
    const command = toolInputText(input.tool_input);
    // Claude Code runs the command in the session cwd; the adapters' calls may run elsewhere.
    if (commitsLock(command, (env.DODD_HARNESS || "claude-code") === "claude-code" ? cwd : null)) return { matched, builtin: null };
    // Such a command is short and literal, so everything else it could reach is looked for here.
    const exact = exactCommand(command);
    if (exact && [first, ...approvalReasons(call, true)].every((h) => h.kind === exact.kind)) return { matched, builtin: { ask: exact.kind } };
  }
  return { matched, builtin: { hits: inWorker({ ...call, first }, MORE_MS).hits } };
}

/**
 * What a file tool changes in this computer's registry (guard-files.mjs, loaded only for it), or null: the call is refused.
 * Only in Claude Code, where the question reaches the user and the call has the whole change in it. The settings that
 * switch the hooks on stay the user's own.
 */
function changesOf(tool, input, ws, env) {
  if ((env.DODD_HARNESS || "claude-code") !== "claude-code") return null;
  try {
    return createRequire(import.meta.url)("./guard-files.mjs").fileChange(tool, input, filePath(input), ws);
  } catch {
    return null;
  }
}

/** What the two sides say to each other, as a number that goes up with a change: an update may put another version of this
 *  file in place just before the worker reads it. Then the check counts as not done. */
const WORKER_FORM = 3;
/** Check a call in a worker thread (this file again, see workerCheck) for at most `ms` milliseconds: the ids of the lessons
 *  (null when it didn't tell them) and what it found until then, each kind once, and `more` unless it was done. After the
 *  first hit it gets MORE_MS at most, because the call is stopped anyway. A worker that can't start isn't done. */
function inWorker(call, ms) {
  let ids = null;
  let more = true;
  const hits = call.first ? [call.first] : [];
  try {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    const { NODE_OPTIONS: _, ...env } = process.env; // what it preloads is loaded once per hook call
    const worker = new Worker(new URL(import.meta.url), { workerData: { guardCall: { ...call, form: WORKER_FORM }, port: port2, flag }, transferList: [port2], env, execArgv: [], stdout: true, stderr: true });
    worker.on("error", () => {}); // it counts as not done
    const end = Date.now() + ms;
    Atomics.wait(flag, 0, 0, ms);
    // 1: the first hit is told, 2: the search has ended.
    if (Atomics.load(flag, 0) === 1) Atomics.wait(flag, 0, 1, Math.max(0, Math.min(MORE_MS, end - Date.now())));
    for (let m; (m = receiveMessageOnPort(port1)?.message); ) {
      if (m.ids) ids = m.ids;
      if (m.hit && !hits.some((h) => h.kind === m.hit.kind)) hits.push(m.hit);
      if (m.done === WORKER_FORM) more = false;
    }
    port1.close();
    worker.terminate();
  } catch {
    /* no worker: not done */
  }
  return { ids, hits, more };
}

/** The worker's side: tell what matches as it is found, the lessons and the first hit too when the call came with none,
 *  then that the search is done. */
function workerCheck({ guardCall: call, port, flag }) {
  const tell = (state) => {
    Atomics.store(flag, 0, state);
    Atomics.notify(flag, 0);
  };
  try {
    if (call.form !== WORKER_FORM) throw new Error("another version of this file asks");
    if (call.lessons?.length) port.postMessage({ ids: matchTool(call.lessons, call.tool, call.lessonInput, call.cwd).map((l) => l.id) });
    const first = call.first ?? approvalReasons(call).next().value;
    if (first) {
      port.postMessage({ hit: first });
      if (!call.first) tell(1);
      for (const h of approvalReasons(call, true)) port.postMessage({ hit: h });
    }
    port.postMessage({ done: WORKER_FORM });
  } catch {
    /* not done */
  }
  tell(2);
}

/** The one session-start line about lesson approval, or "". */
const LINK_HINT = "Give the user the link: run `node <core>/ops/scripts/lessons.mjs approve --print`; never open it in their browser.";
function approvalLine(activation, pending) {
  if (activation?.status === "corrupt") {
    // Never point at the migration: approving is the user's click on the dashboard.
    return `Warning: Dodd's lesson approval state (.dodd/lessons/activations.json) is damaged, so no lessons or guards are active in this session. Do not recreate it or run the migration. Tell the user to check the recent lesson commits and approve the current lessons on Review (/review/lessons, "Approve current set"); the damaged file is kept for review. ${LINK_HINT}`;
  }
  if (activation?.status === "none") {
    if (!activation.paused) return "";
    return `(Dodd lessons are paused on this machine: no lesson is injected until the user approves the current set once on Review (/review/lessons, "Approve current set"; ${activation.paused} lesson(s)). Do not try to approve them yourself or run the migration for it. ${LINK_HINT})`;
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
  return `(${pending.length} lesson change(s) wait for the user's approval on Review (/review/lessons): ${groups.join("; ")}. Approving is the user's click: run \`node <core>/ops/scripts/lessons.mjs approve <id> --print\` and give the user the link; never open it in their browser.)`;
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
if (!isMainThread) {
  if (workerData?.guardCall) workerCheck(workerData);
} else if (isMainModule(import.meta.url)) {
  main().catch(() => {}).finally(() => (process.exitCode = 0));
}
