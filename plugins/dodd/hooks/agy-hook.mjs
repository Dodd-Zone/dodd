#!/usr/bin/env node
// Antigravity hook adapter for the Dodd plugin.
//
// Translates Antigravity's hook stdin/stdout contract (SessionStart,
// PreInvocation, PreToolUse, Stop) into Dodd's hook pipeline:
//   - lessons-hook.mjs (always-on, prompt and tool lessons, guard lessons,
//     presence feed, change notices, Stop session-log reminder)
//   - git-guard.mjs    (destructive git commands, push to main/master, merge to main, outward text)
//   - verify-hook.mjs  (records test/typecheck runs and checks verification tier before push/PR)
//
// Invoked by <agy-home>/config/plugins/dodd/hooks.json:
//   node agy-hook.mjs <session-start|pre-invocation|pre-tool-use|stop> [--ws <workspace>]
//
// Fail open, always: any unexpected error exits 0 silently.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readStdin } from "./hook-input.mjs";
import { scan } from "./git-guard.mjs";
import { decide as decideGitGuard, holdDecision, mergesByTool, outwardDecision, repoOfOrigin } from "./git-guard-lib.mjs";
import { TOO_LONG } from "./guard-answers.mjs";
import { answerInTime, needsClock } from "./guard-clock.mjs";
import { runLessons, sessionOffLine } from "./lessons-hook.mjs";
import { decide as decideVerify, workspace as findVerifyWorkspace } from "./verify-hook.mjs";
import { adviseForHook } from "./model-advisor.mjs";
import { activeHold } from "../../../packages/core-lib/src/notices.mjs";
import { gitInfo } from "../../../packages/core-lib/src/presence.mjs";
import { stateDirOf } from "../../../packages/lessons/src/names.mjs";
import { collectFacts, factsDir } from "../../../packages/lessons/src/facts.mjs";
import { writeCheckpoint } from "../../../packages/lessons/src/checkpoint.mjs";
import { findWorkspace } from "../../../packages/lessons/src/store.mjs";

/** Extract the user's text from an Antigravity prompt (which may wrap it in <USER_REQUEST>). */
export function cleanAgyPrompt(raw) {
  const s = String(raw ?? "");
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(s);
  return (m ? m[1] : s).trim();
}

/** The new text of an edit of a settings file, which the guard compares (guard-program.mjs), when the call holds it under a name that is known. */
function newText(args) {
  if (!/(?:^|[\\/])(?:settings(?:\.local)?|hooks|installed_plugins)\.json$/i.test(String(args.Path ?? args.file_path ?? ""))) return {};
  const first = (...names) => names.map((n) => args[n]).find((v) => typeof v === "string");
  const content = first("Content", "content", "CodeContent");
  const from = first("OldString", "old_string", "TargetContent");
  const to = first("NewString", "new_string", "ReplacementContent");
  return { ...(content === undefined ? {} : { content }), ...(from === undefined || to === undefined ? {} : { old_string: from, new_string: to }) };
}

/** Map an Antigravity toolCall ({ id, name, args }) to Claude Code's { tool_name, tool_input }. */
export function mapAgyToolCall(toolCall) {
  const name = String(toolCall?.name ?? "");
  const args = toolCall?.args && typeof toolCall.args === "object" ? toolCall.args : {};
  if (name === "run_command") {
    return {
      tool_name: "Bash",
      tool_input: { command: String(args.CommandLine ?? args.command ?? "") },
    };
  }
  if (name === "edit_file" || name === "multi_edit_file") {
    return {
      tool_name: "Edit",
      tool_input: { file_path: String(args.Path ?? args.file_path ?? ""), ...newText(args) },
    };
  }
  if (name === "write_file") {
    return {
      tool_name: "Write",
      tool_input: { file_path: String(args.Path ?? args.file_path ?? ""), ...newText(args) },
    };
  }
  if (name === "read_file") {
    return {
      tool_name: "Read",
      tool_input: { file_path: String(args.Path ?? args.file_path ?? "") },
    };
  }
  if (name === "call_mcp_tool") {
    const server = String(args.ServerName ?? "");
    const tool = String(args.ToolName ?? "");
    return {
      tool_name: server && tool ? `mcp__${server}__${tool}` : "call_mcp_tool",
      tool_input: args.Arguments && typeof args.Arguments === "object" ? args.Arguments : {},
    };
  }
  const mcpMatch = /^mcp_([a-zA-Z0-9_-]+?)_(.+)$/.exec(name);
  if (mcpMatch) {
    return {
      tool_name: `mcp__${mcpMatch[1]}__${mcpMatch[2]}`,
      tool_input: args,
    };
  }
  return { tool_name: name, tool_input: args };
}

/** Translate Antigravity stdin JSON to the Claude Code hook input shape. */
export function toClaudeInput(mode, input = {}, fallbackCwd = process.cwd()) {
  const sessionId = input.conversationId ?? input.session_id ?? null;
  const wsPaths = Array.isArray(input.workspacePaths) ? input.workspacePaths.filter(Boolean) : [];
  const cwd = input.cwd || wsPaths[0] || fallbackCwd;
  const transcriptPath = input.transcriptPath ?? input.transcript_path ?? null;
  const base = {
    session_id: sessionId,
    cwd,
    transcript_path: transcriptPath,
  };
  if (mode === "session-start") {
    return {
      ...base,
      source: input.source ?? "startup",
      hook_event_name: "SessionStart",
    };
  }
  if (mode === "pre-invocation") {
    return {
      ...base,
      prompt: cleanAgyPrompt(input.lastUserInput ?? input.prompt ?? ""),
      hook_event_name: "UserPromptSubmit",
    };
  }
  if (mode === "pre-tool-use") {
    const mapped = input.toolCall ? mapAgyToolCall(input.toolCall) : { tool_name: input.tool_name ?? "", tool_input: input.tool_input ?? {} };
    return {
      ...base,
      ...mapped,
      hook_event_name: "PreToolUse",
    };
  }
  if (mode === "stop") {
    return {
      ...base,
      stop_hook_active: Boolean(input.continuationActive ?? input.stop_hook_active),
      last_assistant_message: input.lastAssistantMessage ?? input.last_assistant_message ?? "",
      hook_event_name: "Stop",
    };
  }
  return base;
}

function runLessonsHook(args, payload, env, offLine) {
  try {
    const mode = args[0];
    const guardsOnly = args.includes("--guards-only");
    return runLessons(mode, payload, { env, guardsOnly, offLine });
  } catch {
    return null;
  }
}

function normalizeMode(rawMode, hookEventName) {
  const m = String(rawMode || hookEventName || "").toLowerCase();
  if (m === "session-start" || m === "sessionstart") return "session-start";
  if (m === "pre-invocation" || m === "preinvocation" || m === "prompt" || m === "userpromptsubmit") return "pre-invocation";
  if (m === "pre-tool-use" || m === "pretooluse" || m === "tool") return "pre-tool-use";
  if (m === "stop") return "stop";
  if (m === "post-invocation" || m === "postinvocation") return "post-invocation";
  return null;
}

/** Antigravity has no compaction event: after model calls, at most every this often,
 *  the session's facts and a mechanical checkpoint are saved instead (T-0118, D7). */
export const AGY_CHECKPOINT_EVERY_MS = 10 * 60_000;

/**
 * PostInvocation: append the session facts and refresh the local checkpoint (no summary:
 * Antigravity gives none), at most once per AGY_CHECKPOINT_EVERY_MS per session and only
 * when the transcript grew. The throttle state is <workspace>/.dodd/sessions/<id>/agy-checkpoint.json.
 * Returns what it did, for the selftest; never throws, never outputs anything to Antigravity.
 */
export function agyCheckpoint(claudeInput, env, now = Date.now()) {
  try {
    if (env.DODD_CHECKPOINT === "0" || env.DODD_LESSONS === "0") return { skipped: "off" };
    const ws = findWorkspace(claudeInput.cwd, env);
    const sessionId = claudeInput.session_id;
    const transcriptPath = claudeInput.transcript_path;
    if (!ws || !sessionId || !transcriptPath || !fs.existsSync(transcriptPath)) return { skipped: "no workspace, session or transcript" };
    const stateFile = path.join(factsDir(ws, sessionId), "agy-checkpoint.json");
    let prev = {};
    try {
      prev = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    } catch {
      /* first time */
    }
    const size = fs.statSync(transcriptPath).size;
    if (prev.at && now - prev.at < AGY_CHECKPOINT_EVERY_MS) return { skipped: "throttled" };
    if (prev.size === size) return { skipped: "transcript unchanged" };
    const facts = collectFacts(ws, { sessionId, transcriptPath, harness: "antigravity", event: "post-invocation", now: new Date(now) });
    const cp = writeCheckpoint(ws, { sessionId, harness: "antigravity", trigger: "periodic", summary: null, transcriptPath, event: "after model calls", now: new Date(now) });
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify({ at: now, size }));
    fs.renameSync(`${stateFile}.tmp`, stateFile);
    return { facts: !!facts, checkpoint: cp?.file ?? null };
  } catch {
    return { skipped: "error" };
  }
}

function parseWsArg(argv) {
  const idx = argv.indexOf("--ws");
  return idx >= 0 && argv[idx + 1] ? path.resolve(argv[idx + 1]) : null;
}

/** The answer to one tool call: { decision: "deny" | "ask", reason }, or null. `runsHere`: the command runs in this folder, so a text without a repo goes to the one of the folder. */
function toolAnswer(claudeInput, env, folderKnown, runsHere) {
  const toolName = claudeInput.tool_name;
  const decisions = [];

  if (toolName === "Bash" || toolName === "PowerShell" || mergesByTool(toolName)) {
    if (env.DODD_GIT_GUARD !== "0") {
      try {
        const home = findVerifyWorkspace(claudeInput.cwd, env);
        let g = decideGitGuard(claudeInput, { home, folderKnown });
        if (!g && home) {
          const stateDir = stateDirOf(home);
          g = holdDecision(claudeInput, {
            holdFor: (repo) => activeHold(stateDir, repo),
            cwdRepo: () => gitInfo(claudeInput.cwd, repoOfOrigin).repo,
          });
        }
        if (!g && runsHere && env.DODD_OUTWARD_GUARD !== "0") {
          try {
            g = outwardDecision(claudeInput, { scan, repoOf: (dir) => gitInfo(dir, repoOfOrigin).repo, env });
          } catch {
            // its own fail-open
          }
        }
        if (g?.decision) decisions.push(g);
      } catch {
        // fail open
      }
    }
  }

  if (!decisions.some((d) => d.decision === "deny")) {
    // Antigravity PreToolUse only supports { decision, reason } (no context injection),
    // so run --guards-only for all tools to avoid marking plain tool lessons as fired.
    const l = runLessonsHook(["tool", "--guards-only"], claudeInput, env);
    const perm = l?.hookSpecificOutput?.permissionDecision;
    const reason = l?.hookSpecificOutput?.permissionDecisionReason;
    if (perm === "deny" || perm === "ask") {
      decisions.push({ decision: perm, reason: reason || "Gated by Dodd lesson guard." });
    }
  }

  const deny = decisions.find((d) => d.decision === "deny");
  if (deny) return { decision: "deny", reason: deny.reason };
  const asks = decisions.filter((d) => d.decision === "ask");
  if (asks.length) return { decision: "ask", reason: asks.map((a) => a.reason).join("\n\n") };
  return null;
}

const envFor = (baseEnv, wsArg = parseWsArg(process.argv)) => ({ ...baseEnv, DODD_HARNESS: "antigravity", ...(wsArg && !baseEnv.DODD_HOME ? { DODD_HOME: wsArg } : {}) });

export function runAgyHook(mode, rawInput, baseEnv = process.env, { offLine } = {}) {
  const env = envFor(baseEnv);
  const resolvedMode = normalizeMode(mode, rawInput?.hookEventName);
  if (!resolvedMode) return null;

  const claudeInput = toClaudeInput(resolvedMode, rawInput, env.DODD_HOME || process.cwd());

  if (resolvedMode === "post-invocation") {
    agyCheckpoint(claudeInput, env);
    return null;
  }

  if (resolvedMode === "session-start") {
    const out = runLessonsHook(["session-start"], claudeInput, env, offLine);
    const ctx = out?.hookSpecificOutput?.additionalContext ?? "";
    // The lessons hook names the session as `session_id: <id> with harness: antigravity` when
    // the workspace has lessons; otherwise say it here, with the same key.
    const sessionLine = claudeInput.session_id && !ctx.includes(`session_id: ${claudeInput.session_id}`) ? `Record this session in a session log as session_id: ${claudeInput.session_id} with harness: antigravity.` : "";
    const msg = [sessionLine, ctx].filter(Boolean).join("\n\n");
    if (!msg) return null;
    return { injectSteps: [{ systemMessage: { systemMessage: msg } }] };
  }

  if (resolvedMode === "pre-invocation") {
    const parts = [];
    const out = runLessonsHook(["prompt"], claudeInput, env);
    const ctx = out?.hookSpecificOutput?.additionalContext ?? "";
    if (ctx) parts.push(ctx);
    try {
      const rawPrompt = rawInput?.lastUserInput ?? rawInput?.prompt ?? "";
      const advice = adviseForHook({ ...claudeInput, raw_prompt: rawPrompt, harness: "antigravity" }, env);
      if (advice) parts.push(advice);
    } catch {
      // fail open
    }
    if (!parts.length) return null;
    return { injectSteps: [{ systemMessage: { systemMessage: parts.join("\n\n") } }] };
  }

  if (resolvedMode === "pre-tool-use") {
    // A command names its own folder (Cwd). It is checked from there and, as before, from the session's folder.
    const own = rawInput?.toolCall?.args?.Cwd;
    const named = claudeInput.tool_name === "Bash" && typeof own === "string" && own.trim() !== "";
    const folders = [claudeInput.cwd, ...(named ? [path.resolve(claudeInput.cwd, own)] : [])];
    const answers = [];
    for (const cwd of new Set(folders)) {
      const answer = toolAnswer({ ...claudeInput, cwd }, env, named, cwd === folders.at(-1));
      if (answer?.decision === "deny") return answer;
      if (answer) answers.push(answer);
    }
    return answers.at(-1) ?? null;
  }

  if (resolvedMode === "stop") {
    try {
      const ws = env.DODD_CHECKPOINT === "0" || env.DODD_LESSONS === "0" ? null : findWorkspace(claudeInput.cwd, env);
      if (ws && claudeInput.session_id && claudeInput.transcript_path) collectFacts(ws, { sessionId: claudeInput.session_id, transcriptPath: claudeInput.transcript_path, harness: "antigravity", event: "stop" });
    } catch {
      // fail open
    }
    const reasons = [];
    try {
      const v = decideVerify(claudeInput, env);
      if (v?.decision === "block" && v?.reason) reasons.push(v.reason);
    } catch {
      // fail open
    }
    const out = runLessonsHook(["stop"], claudeInput, env);
    if (out?.decision === "block" && out?.reason) {
      reasons.push(out.reason);
    }
    if (reasons.length) {
      return { decision: "continue", reason: reasons.join("\n\n") };
    }
    return null;
  }

  return null;
}

async function main() {
  const modeArg = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "";
  // After model calls the hook must never hold Antigravity up: whatever is still running
  // after 3 s is abandoned (it writes only local state; exit 0, no output).
  if (/^post-?invocation$/i.test(modeArg)) setTimeout(() => process.exit(0), 3000).unref();
  let input = {};
  try {
    input = JSON.parse((await readStdin()) || "{}");
  } catch {
    return;
  }
  const started = normalizeMode(modeArg, input?.hookEventName);
  const offLine = started === "session-start" ? await sessionOffLine(started, toClaudeInput(started, input).cwd, envFor(process.env)) : "";
  const args = input?.toolCall?.args ?? input?.tool_input;
  const answer = needsClock(args?.CommandLine ?? args?.command) ? answerInTime(import.meta.url, "runAgyHook", [modeArg, input]) : null;
  const result = answer?.late ? { decision: "deny", reason: TOO_LONG } : answer ? answer.value : runAgyHook(modeArg, input, process.env, { offLine });
  if (result) process.stdout.write(JSON.stringify(result));
}

const norm = (p) => {
  let resolved = path.resolve(p);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // fallback to path.resolve if path does not exist
  }
  const r = resolved.replace(/\\/g, "/");
  return process.platform === "win32" ? r.toLowerCase() : r;
};
if (process.argv[1] && norm(process.argv[1]) === norm(fileURLToPath(import.meta.url))) {
  main().catch(() => {}).finally(() => (process.exitCode = 0));
}
