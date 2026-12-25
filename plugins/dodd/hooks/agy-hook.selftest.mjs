#!/usr/bin/env node
// Self-test for plugins/dodd/hooks/agy-hook.mjs:
//   - SessionStart: injects the session_id line and always-on lessons via injectSteps,
//     writes presence with harness="antigravity", and skips Claude's external-imports warning.
//   - PreInvocation: strips <USER_REQUEST> tags and injects prompt-matched lessons via injectSteps.
//   - PreToolUse: maps run_command/edit_file/call_mcp_tool, enforces git-guard (deny on reset --hard)
//     and guard lessons (deny/ask).
//   - Stop: counts Antigravity tool_calls in transcript.jsonl and emits { decision: "continue" }
//     when substantial tool calls have no session log yet; respects continuationActive.
//
//   node plugins/dodd/hooks/agy-hook.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cleanAgyPrompt, mapAgyToolCall } from "./agy-hook.mjs";
import { readPresence } from "../../../packages/core-lib/src/presence.mjs";
import { selftestEnv } from "../../../packages/core-lib/src/test-env.mjs";
import { activationsFile, createBaseline } from "../../../packages/lessons/src/activation.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "agy-hook.mjs");

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)})` : ""}`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hook-selftest-"));
const ws = path.join(tmp, "ws");
const protectedCore = path.join(tmp, "dodd-core");
fs.mkdirSync(path.join(protectedCore, ".git"), { recursive: true });
const lessonsDir = path.join(ws, "content", "vault", "lessons");
fs.mkdirSync(path.join(lessonsDir, "always-one"), { recursive: true });
fs.mkdirSync(path.join(lessonsDir, "prompt-one"), { recursive: true });
fs.mkdirSync(path.join(lessonsDir, "guard-one"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "instance:\n  name: personal\n  kind: personal\n");
// Unapproved external import in CLAUDE.md — Antigravity should not warn about Claude's /memory prompt.
fs.writeFileSync(path.join(ws, "CLAUDE.md"), "@../dodd-core/CLAUDE.core.md\n");

fs.writeFileSync(
  path.join(lessonsDir, "always-one", "README.md"),
  [
    "---",
    "type: lesson",
    "id: always-one",
    "title: Always lesson",
    "category: behaviour",
    "status: active",
    "severity: high",
    "created: 2026-11-15",
    "last_verified: 2026-11-15",
    "summary: Verify before claiming anything.",
    "always: true",
    "---",
    "Body.",
  ].join("\n"),
);

fs.writeFileSync(
  path.join(lessonsDir, "prompt-one", "README.md"),
  [
    "---",
    "type: lesson",
    "id: prompt-one",
    "title: Prompt lesson",
    "category: behaviour",
    "status: active",
    "severity: medium",
    "created: 2026-11-15",
    "last_verified: 2026-11-15",
    "summary: Check candidate causes before pulling logs.",
    "triggers:",
    "  prompt:",
    "    - investigate",
    "---",
    "Body.",
  ].join("\n"),
);

fs.writeFileSync(
  path.join(lessonsDir, "guard-one", "README.md"),
  [
    "---",
    "type: lesson",
    "id: guard-one",
    "title: Guard lesson",
    "category: action",
    "status: active",
    "severity: high",
    "created: 2026-11-15",
    "last_verified: 2026-11-15",
    "guard: deny",
    "summary: Never touch production.db directly.",
    "triggers:",
    "  tools:",
    "    - ^(Bash|Edit|Write)$",
    "  input:",
    "    - production\\.db",
    "---",
    "Body.",
  ].join("\n"),
);

const SESSION = "54f63748-3549-4ca5-8de9-6391152e1fd5";

/**
 * The environment for a hook process: the parent's, minus every variable a live
 * Dodd session sets (T-0114: DODD_HOME from the session running this selftest
 * otherwise beats --ws, so the hook reads the real workspace, not the temp one).
 */
function cleanEnv(extra = {}) {
  const env = selftestEnv(process.env, { DODD_CLAUDE_JSON: path.join(tmp, "no-claude.json") });
  delete env.T3CODE_THREAD_ID;
  return { ...env, ...extra };
}

/**
 * Lessons are served only once approved on a machine (docs/lessons.md, "Approving
 * lesson changes"). These fixtures test the Antigravity adapter, so the lessons on
 * disk are approved (the real createBaseline) before each hook run.
 */
function approveAll() {
  fs.rmSync(activationsFile(ws), { force: true });
  createBaseline(ws, (id) => {
    try {
      return fs.readFileSync(path.join(ws, "content", "vault", "lessons", id, "README.md"), "utf8");
    } catch {
      return null;
    }
  });
}

function runHook(mode, payload, extraArgs = ["--ws", ws], extraEnv = {}) {
  approveAll();
  const env = cleanEnv(extraEnv);
  const r = spawnSync(process.execPath, [HOOK, mode, ...extraArgs], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env,
    timeout: 15_000,
  });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = { raw: r.stdout };
  }
  return { status: r.status, out, stderr: r.stderr };
}

try {
  // 1. Unit helpers
  check(
    "cleanAgyPrompt strips <USER_REQUEST> wrapper and trailing metadata",
    cleanAgyPrompt("<USER_REQUEST>\nPlease investigate the bug\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>") === "Please investigate the bug",
  );
  check(
    "mapAgyToolCall maps run_command, edit_file and call_mcp_tool",
    mapAgyToolCall({ name: "run_command", args: { CommandLine: "git status" } }).tool_name === "Bash" &&
      mapAgyToolCall({ name: "edit_file", args: { Path: "a.txt" } }).tool_name === "Edit" &&
      mapAgyToolCall({ name: "call_mcp_tool", args: { ServerName: "dodd", ToolName: "task_list", Arguments: { status: "open" } } }).tool_name === "mcp__dodd__task_list",
  );

  // 2. SessionStart
  const rStart = runHook("session-start", {
    conversationId: SESSION,
    workspacePaths: [ws],
    cwd: ws,
    hookEventName: "SessionStart",
  }, ["--ws", ws], { DODD_HARNESS: "codex" });
  const startMsg = rStart.out?.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
  check("SessionStart returns injectSteps with systemMessage", rStart.status === 0 && startMsg.includes(`session_id: ${SESSION}`) && startMsg.includes("always-one"), rStart.out);
  check("SessionStart omits Claude external-imports warning under Antigravity", !startMsg.includes("accept the external-imports prompt"), startMsg);
  const pres = readPresence(path.join(ws, ".dodd"), SESSION);
  check("SessionStart records presence as Antigravity despite an inherited Codex harness", pres?.harness === "antigravity" && pres?.lastEvent === "start", pres);

  // 3. PreInvocation
  const rPrompt = runHook("pre-invocation", {
    conversationId: SESSION,
    cwd: ws,
    lastUserInput: "<USER_REQUEST>\nLet us investigate the outage\n</USER_REQUEST>\n<ADDITIONAL_METADATA>now</ADDITIONAL_METADATA>",
    hookEventName: "PreInvocation",
  });
  const promptMsg = rPrompt.out?.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
  check("PreInvocation matches prompt keywords inside <USER_REQUEST> and emits injectSteps", rPrompt.status === 0 && promptMsg.includes("prompt-one"), rPrompt.out);

  // 4. PreToolUse: git-guard on protected prod core checkout
  const rGit = runHook("pre-tool-use", {
    conversationId: SESSION,
    cwd: protectedCore,
    toolCall: { id: "tc-1", name: "run_command", args: { CommandLine: "git reset --hard HEAD~1" } },
    hookEventName: "PreToolUse",
  });
  check("PreToolUse blocks mutating git in protected checkout via git-guard", rGit.status === 0 && rGit.out?.decision === "deny" && /worktree|protected/i.test(rGit.out?.reason ?? ""), rGit.out);

  // One address of the protected repo and another machine's: the same answer as from the other harnesses' hooks.
  for (const [i, [address, stopped]] of [["mygithub.com:dodd-zone/dodd.git", true], ["https:///GitHub.com/dodd-zone/dodd", true], ["github-backup:mirrors/dodd-zone/dodd.git", false]].entries()) {
    const push = runHook("pre-tool-use", { conversationId: SESSION, cwd: ws, toolCall: { id: "tc-1", name: "run_command", args: { CommandLine: `git push ${address} HEAD:main` } }, hookEventName: "PreToolUse" });
    check(`PreToolUse: the git guard reads the address of a push (${i + 1} of 3)`, push.status === 0 && (push.out?.decision === "deny") === stopped, push.out);
  }

  // 5. PreToolUse: guard lesson on edit_file
  const rGuard = runHook("pre-tool-use", {
    conversationId: SESSION,
    cwd: ws,
    toolCall: { id: "tc-2", name: "edit_file", args: { Path: "/srv/production.db" } },
    hookEventName: "PreToolUse",
  });
  check("PreToolUse enforces guard lesson on edit_file", rGuard.status === 0 && rGuard.out?.decision === "deny" && /guard-one/.test(rGuard.out?.reason ?? ""), rGuard.out);

  // A browser MCP tool on the Review page, and on another page.
  for (const [url, stopped] of [["http://localhost:38472/review?item=a", true], ["http://localhost:38472/tasks", false]]) {
    const r = runHook("pre-tool-use", {
      conversationId: SESSION,
      cwd: ws,
      toolCall: { id: "tc-2b", name: "call_mcp_tool", args: { ServerName: "playwright", ToolName: "browser_navigate", Arguments: { url } } },
      hookEventName: "PreToolUse",
    });
    check(`PreToolUse: a browser tool on ${url} is ${stopped ? "blocked" : "allowed"}`, r.status === 0 && (stopped ? r.out?.decision === "deny" && /a scripted browser stays away/.test(r.out.reason) : r.out === null), r.out);
  }

  // 6. PreToolUse: safe command -> allow (null output)
  const rSafe = runHook("pre-tool-use", {
    conversationId: SESSION,
    cwd: ws,
    toolCall: { id: "tc-3", name: "run_command", args: { CommandLine: "git status -sb" } },
    hookEventName: "PreToolUse",
  });
  check("PreToolUse allows safe command silently", rSafe.status === 0 && rSafe.out === null, rSafe.out);

  // 7. Stop: Antigravity transcript with >= 20 tool_calls triggers { decision: "continue" }
  const txPath = path.join(tmp, "transcript.jsonl");
  const lines = Array.from({ length: 22 }, (_, i) =>
    JSON.stringify({
      step_index: i + 1,
      type: "PLANNER_RESPONSE",
      tool_calls: [{ name: "read_file", args: { Path: `"file-${i}.txt"` } }],
    }),
  );
  fs.writeFileSync(txPath, `${lines.join("\n")}\n`);
  const rStop = runHook("stop", {
    conversationId: SESSION,
    cwd: ws,
    transcriptPath: txPath,
    continuationActive: false,
    hookEventName: "Stop",
  });
  check("Stop translates block reminder to Antigravity decision=continue", rStop.status === 0 && rStop.out?.decision === "continue" && /22 tool calls/.test(rStop.out?.reason ?? ""), rStop.out);

  const rStopActive = runHook("stop", {
    conversationId: SESSION,
    cwd: ws,
    transcriptPath: txPath,
    continuationActive: true,
    hookEventName: "Stop",
  });
  // A delegated child (T3 names its thread "thread:delegated-task:...") never gets the reminder.
  const childStop = runHook("stop", { conversationId: "cccc3333-0000-1111-2222-333344445555", cwd: ws, transcriptPath: txPath, continuationActive: false, hookEventName: "Stop" }, ["--ws", ws], { T3CODE_THREAD_ID: "thread:delegated-task:command%3Amcp%3Aabc:delegate-task:def" });
  check("Stop: a delegated T3 child (Antigravity) gets no reminder", childStop.status === 0 && childStop.out === null, childStop.out);
  const ownerThreadStop = runHook("stop", { conversationId: "dddd4444-0000-1111-2222-333344445555", cwd: ws, transcriptPath: txPath, continuationActive: false, hookEventName: "Stop" }, ["--ws", ws], { T3CODE_THREAD_ID: "a1b2c3d4-owner-thread" });
  check("Stop: a T3 owner thread (Antigravity) still gets the reminder", ownerThreadStop.out?.decision === "continue", ownerThreadStop.out);
  const offStop = runHook("stop", { conversationId: "eeee5555-0000-1111-2222-333344445555", cwd: ws, transcriptPath: txPath, continuationActive: false, hookEventName: "Stop" }, ["--ws", ws], { DODD_LESSONS_STOP: "0" });
  check("Stop: DODD_LESSONS_STOP=0 silences the reminder", offStop.status === 0 && offStop.out === null, offStop.out);

  check("Stop does not loop when continuationActive is true", rStopActive.status === 0 && rStopActive.out === null, rStopActive.out);

  const loggedSession = "bbbb2222-0000-1111-2222-333344445555";
  const logFolder = path.join(ws, "content", "missions", "general", "sessions", "2026-11-15-moved");
  fs.mkdirSync(logFolder, { recursive: true });
  const summary = path.join(logFolder, "summary.md");
  fs.writeFileSync(summary, `---\ntype: session\nsession_id: ${loggedSession}\n---\n# Moved summary\n`);
  const past = new Date(Date.now() - 2 * 86_400_000);
  fs.utimesSync(summary, past, past);
  const loggedStop = runHook("stop", { conversationId: loggedSession, cwd: ws, transcriptPath: txPath, hookEventName: "Stop" });
  check("Stop recognizes an older summary with the same Antigravity session ID", loggedStop.status === 0 && loggedStop.out === null, loggedStop.out);

  // 7b. Session facts and the checkpoint (T-0118): no compaction event in Antigravity.
  const factsFile = path.join(ws, ".dodd", "sessions", SESSION, "facts.jsonl");
  check("Stop appends the session facts from the Antigravity transcript", fs.existsSync(factsFile) && JSON.parse(fs.readFileSync(factsFile, "utf8").trim().split("\n")[0]).tools?.read_file === 22);
  fs.appendFileSync(txPath, `${JSON.stringify({ step_index: 40, type: "PLANNER_RESPONSE", tool_calls: [{ name: "edit_file", args: { Path: "src/app.ts" } }] })}\n${JSON.stringify({ step_index: 41, type: "GENERIC", error: 'permission check failed for edit_file "src/app.ts": user denied permission' })}\n`);
  const rPost = runHook("post-invocation", { conversationId: SESSION, cwd: ws, transcriptPath: txPath, hookEventName: "PostInvocation" });
  const cpFile = path.join(ws, ".dodd", "sessions", SESSION, "checkpoint.md");
  const cpText = fs.existsSync(cpFile) ? fs.readFileSync(cpFile, "utf8") : "";
  check("PostInvocation writes a mechanical checkpoint, with no output to Antigravity", rPost.status === 0 && rPost.out === null && cpText.includes("harness: antigravity") && cpText.includes("src/app.ts") && cpText.includes("No compaction summary"), cpText);
  const lastFacts = JSON.parse(fs.readFileSync(factsFile, "utf8").trim().split("\n").pop());
  check("an Antigravity permission failure is a denial in the facts", lastFacts.denied?.[0]?.tool === "edit_file", JSON.stringify(lastFacts));
  fs.appendFileSync(txPath, `${JSON.stringify({ step_index: 42, type: "PLANNER_RESPONSE", tool_calls: [{ name: "read_file", args: { Path: "b" } }] })}\n`);
  const before = fs.readFileSync(cpFile, "utf8");
  runHook("post-invocation", { conversationId: SESSION, cwd: ws, transcriptPath: txPath, hookEventName: "PostInvocation" });
  check("PostInvocation is throttled (10 minutes)", fs.readFileSync(cpFile, "utf8") === before);
  const { agyCheckpoint, AGY_CHECKPOINT_EVERY_MS } = await import("./agy-hook.mjs");
  const later = agyCheckpoint({ session_id: SESSION, cwd: ws, transcript_path: txPath }, { DODD_HOME: ws }, Date.now() + AGY_CHECKPOINT_EVERY_MS + 1000);
  check("after the throttle window it saves again", later.checkpoint === cpFile && /compactions: 2/.test(fs.readFileSync(cpFile, "utf8")), JSON.stringify(later));
  check("DODD_CHECKPOINT=0 turns it off", agyCheckpoint({ session_id: SESSION, cwd: ws, transcript_path: txPath }, { DODD_CHECKPOINT: "0" }).skipped === "off");
  const rGone = runHook("post-invocation", { conversationId: "agy-missing-0001", cwd: ws, transcriptPath: path.join(tmp, "no-such.jsonl"), hookEventName: "PostInvocation" });
  check("PostInvocation with a missing transcript: exit 0, no output, nothing written", rGone.status === 0 && rGone.out === null && !fs.existsSync(path.join(ws, ".dodd", "sessions", "agy-missing-0001")));
  const hugePath = path.join(tmp, "huge.jsonl");
  const stepLine = `${JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", tool_calls: [{ name: "run_command", args: { CommandLine: "x".repeat(1000) } }] })}\n`;
  fs.writeFileSync(hugePath, stepLine.repeat(Math.ceil((12 * 1024 * 1024) / stepLine.length)));
  const t0 = Date.now();
  const rHuge = runHook("post-invocation", { conversationId: "agy-huge-0001", cwd: ws, transcriptPath: hugePath, hookEventName: "PostInvocation" });
  const hugeMs = Date.now() - t0;
  const hugeFacts = JSON.parse(fs.readFileSync(path.join(ws, ".dodd", "sessions", "agy-huge-0001", "facts.jsonl"), "utf8").trim());
  check("PostInvocation on a 12 MB transcript: exit 0, no output, facts from the last 8 MB only, well inside the 3 s cap", rHuge.status === 0 && rHuge.out === null && hugeFacts.from === fs.statSync(hugePath).size - 8 * 1024 * 1024 && hugeMs < 6000, `${hugeMs} ms`);
  console.log(`     (PostInvocation on 12 MB took ${hugeMs} ms)`);
  fs.rmSync(hugePath, { force: true });

  // A command's own folder (Cwd) is checked beside the session's folder
  {
    fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
    const decision = (CommandLine, Cwd) => runHook("pre-tool-use", { conversationId: SESSION, cwd: ws, toolCall: { id: "tc-cwd", name: "run_command", args: { CommandLine, Cwd } }, hookEventName: "PreToolUse" }).out?.decision ?? "pass";
    const got = [["git reset --hard HEAD~1", protectedCore], ["rm -rf lessons", path.join(ws, ".dodd")], ["rm -rf lessons", ".dodd"], ["rm -rf .dodd/lessons", tmp], ["git reset --hard HEAD~1", tmp], ["ls", protectedCore]].map((c) => decision(...c));
    check("PreToolUse checks a command from its own folder and from the session's", got.join() === "deny,deny,deny,deny,pass,pass", got.join());
  }

  // 8. PreToolUse on run_command does not mark non-guard tool lessons as fired
  {
    const plainToolLessonDir = path.join(ws, "content", "vault", "lessons", "plain-bash-lesson");
    fs.mkdirSync(plainToolLessonDir, { recursive: true });
    fs.writeFileSync(
      path.join(plainToolLessonDir, "README.md"),
      [
        "---",
        "id: plain-bash-lesson",
        "title: Plain Bash Lesson",
        "type: lesson",
        "status: active",
        "severity: medium",
        "category: behaviour",
        "created: 2026-11-15",
        "last_verified: 2026-11-15",
        "summary: Plain bash lesson should not be consumed silently by PreToolUse.",
        "triggers:",
        "  tools:",
        "    - ^Bash$",
        "  input:",
        "    - echo hello",
        "  prompt:",
        "    - plainbashkeyword",
        "---",
        "",
        "Body.",
      ].join("\n"),
    );
    const rTool = runHook("pre-tool-use", {
      conversationId: "conv-plain-1",
      cwd: ws,
      toolCall: { id: "tc-plain", name: "run_command", args: { CommandLine: "echo hello" } },
      hookEventName: "PreToolUse",
    });
    const rPrompt = runHook("pre-invocation", {
      conversationId: "conv-plain-1",
      cwd: ws,
      lastUserInput: "<USER_REQUEST>plainbashkeyword</USER_REQUEST>",
      hookEventName: "PreInvocation",
    });
    const msg = rPrompt.out?.injectSteps?.[0]?.systemMessage?.systemMessage || "";
    check(
      "PreToolUse does not consume non-guard tool lessons before PreInvocation",
      rTool.status === 0 && rTool.out === null && msg.includes("Plain Bash Lesson"),
      msg,
    );
  }

  // 9. Invoking agy-hook.mjs through a directory junction/symlink still runs main()
  {
    const linkDir = path.join(tmp, "core-junction");
    fs.symlinkSync(HERE, linkDir, process.platform === "win32" ? "junction" : "dir");
    const linkedHook = path.join(linkDir, "agy-hook.mjs");
    const env = cleanEnv();
    const rLinked = spawnSync(
      process.execPath,
      [linkedHook, "pre-invocation", "--ws", ws],
      {
        input: JSON.stringify({
          conversationId: "conv-junction-1",
          cwd: ws,
          lastUserInput: "<USER_REQUEST>investigate</USER_REQUEST>",
          hookEventName: "PreInvocation",
        }),
        encoding: "utf8",
        env,
        timeout: 15_000,
      },
    );
    const outLinked = rLinked.stdout ? JSON.parse(rLinked.stdout) : null;
    const msg = outLinked?.injectSteps?.[0]?.systemMessage?.systemMessage || "";
    check(
      "agy-hook.mjs executes main() when invoked through a directory junction/symlink",
      rLinked.status === 0 && msg.includes("Prompt lesson"),
      rLinked.stdout || rLinked.stderr,
    );
  }

  // 10. PreInvocation runs model-advisor with raw lastUserInput (<USER_SETTINGS_CHANGE>)
  {
    const rAdvice = runHook("pre-invocation", {
      conversationId: "conv-advisor-1",
      cwd: ws,
      lastUserInput:
        "<USER_REQUEST>\nwhat's the status of T-0061?\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from None to Gemini 4 Argon (High).\n</USER_SETTINGS_CHANGE>",
      hookEventName: "PreInvocation",
    });
    const msg = rAdvice.out?.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
    check(
      "PreInvocation injects model-advisor advice from <USER_SETTINGS_CHANGE>",
      rAdvice.status === 0 && msg.includes("Dodd model advice") && msg.includes("Gemini 3.8 Flash"),
      rAdvice.out,
    );
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${pass}/${total} agy-hook checks passed`);
process.exit(pass === total ? 0 : 1);
