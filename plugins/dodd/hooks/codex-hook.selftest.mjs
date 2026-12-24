#!/usr/bin/env node
// Self-test for the lessons modes of plugins/dodd/hooks/codex-hook.mjs (docs/codex.md, "The
// hooks piece"), run as Codex runs it: `node codex-hook.mjs <mode> --ws <workspace>` with a
// Codex-shaped payload on stdin, in a temp workspace.
//   - session-start: the session line, always-on lessons, presence with harness codex, the
//     checkpoint line after a compaction; no Claude external-imports warning.
//   - prompt: prompt lessons; model advice is wired (its state is written for harness codex).
//   - tool: Bash (git guard deny, guard lessons, the built-in approval guard, plain lesson
//     context, outward text), apply_patch (each target file as Edit or Write), MCP tools.
//     A Dodd "ask" is a deny with ASK_NOTE: Codex rejects permissionDecision "ask".
//   - stop: the log reminder from a Codex rollout's calls; facts written once; stop_hook_active.
//   - verify: no Worktrees pack, or off: {}.
//   - Every answer has only the fields Codex's output schema accepts for its event (it rejects
//     unknown fields); bad input, an unknown mode and a missing workspace exit 0 with nothing
//     on stderr.
//
//   node plugins/dodd/hooks/codex-hook.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ASK_NOTE, commandText, patchTargets, patchText, toolOutput } from "./codex-hook.mjs";
import { readPresence } from "../../../packages/core-lib/src/presence.mjs";
import { activationsFile, createBaseline } from "../../../packages/lessons/src/activation.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "codex-hook.mjs");

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600)})` : ""}`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codex-hook-selftest-"));
const ws = path.join(tmp, "ws");
const protectedCore = path.join(tmp, "dodd-core");
fs.mkdirSync(path.join(protectedCore, ".git"), { recursive: true });
fs.mkdirSync(path.join(ws, "content", "vault", "lessons"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "instance:\n  name: personal\n  kind: personal\n");
fs.writeFileSync(path.join(ws, "CLAUDE.md"), "@../dodd-core/CLAUDE.core.md\n");

function lesson(id, fields) {
  const dir = path.join(ws, "content", "vault", "lessons", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "README.md"),
    ["---", "type: lesson", `id: ${id}`, `title: ${id} title`, "category: behaviour", "status: active", "severity: high", "created: 2026-12-01", "last_verified: 2026-12-01", ...fields, "---", "Body.", ""].join("\n"),
  );
}
lesson("always-one", ["summary: Verify before claiming anything.", "always: true"]);
lesson("prompt-one", ["summary: Check candidate causes before pulling logs.", "triggers:", "  prompt:", "    - investigate"]);
lesson("guard-one", ["guard: deny", "summary: Never touch production.db directly.", "triggers:", "  tools:", "    - ^(Bash|Edit|Write)$", "  input:", "    - production\\.db"]);
lesson("ask-one", ["guard: ask", "summary: Confirm before running the danger script.", "triggers:", "  tools:", "    - ^Bash$", "  input:", "    - danger-script"]);
lesson("plain-bash", ["summary: Plain Bash lesson for echo hello.", "triggers:", "  tools:", "    - ^Bash$", "  input:", "    - echo hello"]);
lesson("mcp-one", ["summary: Read the task before updating it.", "triggers:", "  tools:", "    - ^mcp__dodd__task_update$"]);

/** The parent's environment minus what a live Dodd session sets (DODD_HOME would beat --ws). */
function cleanEnv(extra = {}) {
  const env = { ...process.env, DODD_CLAUDE_JSON: path.join(tmp, "no-claude.json"), CODEX_HOME: path.join(tmp, "codex-home") };
  for (const k of ["DODD_HOME", "JARVIS_HOME", "DODD_HARNESS", "DODD_LESSONS", "DODD_LESSONS_TOOL", "DODD_LESSONS_STOP", "DODD_PRESENCE", "DODD_NOTICES", "DODD_MODEL_ADVICE", "DODD_CHECKPOINT", "DODD_GIT_GUARD", "DODD_OUTWARD_GUARD", "DODD_VERIFY_ON_STOP", "DODD_PROTECTED_PATHS", "T3CODE_THREAD_ID"]) delete env[k];
  return { ...env, ...extra };
}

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

/** Run the hook as Codex does; stdin is the payload (an object is sent as JSON, a string as is). */
function runHook(mode, payload, { args = ["--ws", ws], env = {} } = {}) {
  approveAll();
  const r = spawnSync(process.execPath, [HOOK, mode, ...args], { input: typeof payload === "string" ? payload : JSON.stringify(payload), encoding: "utf8", env: cleanEnv(env), timeout: 30_000 });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = { unparsable: r.stdout };
  }
  return { status: r.status, out, raw: r.stdout, stderr: r.stderr };
}

/**
 * The fields Codex accepts in a command hook's JSON answer, per event (codex-rs/hooks/src/schema.rs:
 * every wire type is deny_unknown_fields). PreToolUse also rejects continue:false, stopReason,
 * suppressOutput and permissionDecision "ask" (engine/output_parser.rs).
 */
const UNIVERSAL = ["continue", "stopReason", "suppressOutput", "systemMessage"];
const SCHEMA = {
  SessionStart: { top: [...UNIVERSAL, "hookSpecificOutput"], specific: ["hookEventName", "additionalContext"] },
  UserPromptSubmit: { top: [...UNIVERSAL, "decision", "reason", "hookSpecificOutput"], specific: ["hookEventName", "additionalContext"] },
  PreToolUse: { top: [...UNIVERSAL, "decision", "reason", "hookSpecificOutput"], specific: ["hookEventName", "permissionDecision", "permissionDecisionReason", "updatedInput", "additionalContext"] },
  Stop: { top: [...UNIVERSAL, "decision", "reason"], specific: null },
};
function validFor(event, out) {
  if (out === null) return true; // empty stdout: a no-op for every event
  const s = SCHEMA[event];
  if (!out || typeof out !== "object" || Object.keys(out).some((k) => !s.top.includes(k))) return false;
  if (out.decision !== undefined && (out.decision !== "block" || !String(out.reason ?? "").trim())) return false;
  const h = out.hookSpecificOutput;
  if (h !== undefined) {
    if (!s.specific || !h || typeof h !== "object" || h.hookEventName !== event || Object.keys(h).some((k) => !s.specific.includes(k))) return false;
    if (event === "PreToolUse") {
      if (h.permissionDecision !== undefined && h.permissionDecision !== "deny") return false;
      if (h.permissionDecision === "deny" && !String(h.permissionDecisionReason ?? "").trim()) return false;
      if (h.permissionDecision === undefined && h.permissionDecisionReason !== undefined) return false;
    }
  }
  return true;
}

const SID = "019b0000-aaaa-4bbb-8ccc-0000000000c1";
const base = (event, extra = {}) => ({ session_id: SID, transcript_path: null, cwd: ws, hook_event_name: event, model: "gpt-5.5", turn_id: "turn-1", permission_mode: "default", ...extra });
const ctxOf = (r) => r.out?.hookSpecificOutput?.additionalContext ?? "";
const factsFile = (sid) => path.join(ws, ".dodd", "sessions", sid, "facts.jsonl");

try {
  // 1. Helpers
  const patch = ["*** Begin Patch", "*** Add File: src/new.ts", "+x", "*** Update File: src/a.ts", "*** Move to: src/b.ts", "@@", "-a", "+b", "*** Delete File: old.txt", "*** Update File: src/a.ts", "*** End Patch"].join("\r\n");
  const t = patchTargets(patch, ws);
  check(
    "patchTargets: Add and Move to are Write, Update and Delete are Edit, resolved against cwd, each once",
    t.length === 4 && t[0].tool === "Write" && t[0].file === path.join(ws, "src", "new.ts") && t[1].tool === "Edit" && t[1].file === path.join(ws, "src", "a.ts") && t[2].tool === "Write" && t[2].file === path.join(ws, "src", "b.ts") && t[3].tool === "Edit" && t[3].file === path.join(ws, "old.txt"),
    t,
  );
  check("patchText and commandText read Codex's tool_input shapes", patchText({ command: "P" }) === "P" && patchText("Q") === "Q" && commandText({ command: ["git", "status"] }) === "git status" && commandText({ command: "ls" }) === "ls" && commandText(null) === "");
  check("toolOutput: an ask becomes a deny with the note; nothing gives no output", JSON.parse(toolOutput({ decisions: [{ decision: "ask", reason: "R" }] })).hookSpecificOutput.permissionDecisionReason === `R\n\n${ASK_NOTE}` && toolOutput({}) === "");

  // 2. SessionStart
  const start = runHook("session-start", base("SessionStart", { source: "startup" }));
  check("session-start: the session line (harness codex) and the always-on lesson", start.status === 0 && ctxOf(start).includes(`session_id: ${SID} with harness: codex`) && ctxOf(start).includes("always-one"), start.raw);
  check("session-start: no Claude external-imports warning in Codex", !ctxOf(start).includes("external-imports"), ctxOf(start));
  check("session-start: the answer has only SessionStart fields", validFor("SessionStart", start.out), start.out);
  check("session-start: nothing on stderr", start.stderr === "", start.stderr);
  const pres = readPresence(path.join(ws, ".dodd"), SID);
  check("session-start: presence records the session with harness codex", pres?.harness === "codex" && pres?.lastEvent === "start", pres);
  check("session-start: no session facts written (only stop and precompact write them)", !fs.existsSync(factsFile(SID)));
  const cpFile = path.join(ws, ".dodd", "sessions", SID, "checkpoint.md");
  fs.mkdirSync(path.dirname(cpFile), { recursive: true });
  fs.writeFileSync(cpFile, "# checkpoint\n");
  const afterCompact = runHook("session-start", base("SessionStart", { source: "compact" }));
  check("session-start after a compaction: names the checkpoint, and the always-on lesson again", ctxOf(afterCompact).includes(".dodd/sessions/") && ctxOf(afterCompact).includes("checkpoint.md") && ctxOf(afterCompact).includes("always-one"), ctxOf(afterCompact));
  fs.rmSync(path.dirname(cpFile), { recursive: true, force: true });

  // 3. UserPromptSubmit
  const prompt = runHook("prompt", base("UserPromptSubmit", { prompt: "Please investigate the outage" }));
  check("prompt: a prompt-matched lesson as UserPromptSubmit additionalContext", prompt.status === 0 && ctxOf(prompt).includes("prompt-one") && validFor("UserPromptSubmit", prompt.out), prompt.raw);
  const advisorState = path.join(ws, ".dodd", "advisor", `${SID}.json`);
  check("prompt: the model advisor ran for harness codex", fs.existsSync(advisorState) && JSON.parse(fs.readFileSync(advisorState, "utf8")).harness === "codex");
  const quiet = runHook("prompt", base("UserPromptSubmit", { prompt: "hello there" }), { env: { DODD_MODEL_ADVICE: "0" } });
  check("prompt: nothing to say, no output", quiet.status === 0 && quiet.raw === "", quiet.raw);

  // 4. PreToolUse
  const gitDeny = runHook("tool", base("PreToolUse", { cwd: protectedCore, tool_name: "Bash", tool_input: { command: "git reset --hard HEAD~1" }, tool_use_id: "call_1" }));
  const gd = gitDeny.out?.hookSpecificOutput;
  check("tool Bash: the git guard denies a mutating git command in a protected checkout", gitDeny.status === 0 && gd?.permissionDecision === "deny" && /worktree|protected/i.test(gd?.permissionDecisionReason ?? "") && !gd.permissionDecisionReason.includes(ASK_NOTE), gitDeny.raw);
  check("tool: a deny has only PreToolUse fields (no ask, a reason)", validFor("PreToolUse", gitDeny.out), gitDeny.out);
  const ask = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: "./danger-script --now" } }));
  const ad = ask.out?.hookSpecificOutput;
  check("tool Bash: an ask guard lesson is a deny with its reason and the ask note", ad?.permissionDecision === "deny" && ad.permissionDecisionReason.includes("ask-one") && ad.permissionDecisionReason.includes(ASK_NOTE) && validFor("PreToolUse", ask.out), ask.raw);
  const builtin = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: "rm .dodd/lessons/activations.json" } }));
  check("tool Bash: the built-in approval guard blocks and names the page", builtin.out?.hookSpecificOutput?.permissionDecision === "deny" && /lesson approvals .*\/review\/lessons/.test(builtin.out.hookSpecificOutput.permissionDecisionReason) && !builtin.out.hookSpecificOutput.permissionDecisionReason.includes(ASK_NOTE), builtin.raw);
  // One of the few commands Dodd asks about: Codex can't ask, so it blocks and says who runs it.
  const listed = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: "dodd pack-grant tool acme read --yes --confirm 0123456789ab" } }));
  check("tool Bash: a command Dodd asks about is a deny with the question and the note", listed.out?.hookSpecificOutput?.permissionDecision === "deny" && /^Dodd asks the user: .*dodd pack-grant tool acme read --yes --confirm 0123456789ab \(code [0-9a-f]{12}\)/.test(listed.out.hookSpecificOutput.permissionDecisionReason) && listed.out.hookSpecificOutput.permissionDecisionReason.includes(ASK_NOTE), listed.raw);
  const plain = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: "echo hello" } }));
  check("tool Bash: a plain tool lesson is additionalContext, with no decision", ctxOf(plain).includes("plain-bash") && plain.out?.hookSpecificOutput?.permissionDecision === undefined && validFor("PreToolUse", plain.out), plain.raw);
  const safe = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: "git status -sb" } }));
  check("tool Bash: a safe command gets no output", safe.status === 0 && safe.raw === "" && safe.stderr === "", safe.raw);
  // A home-folder path, built at run time so the repo's own leak scan does not flag this file.
  const homePath = ["C:", "Users", "alice", "notes.txt"].join("\\");
  const outward = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: `gh pr create --repo dodd-zone/dodd --title t --body "see ${homePath}"` } }));
  check("tool Bash: outward text with a local path for dodd-zone/dodd is blocked", outward.out?.hookSpecificOutput?.permissionDecision === "deny" && /outward-text guard/.test(outward.out.hookSpecificOutput.permissionDecisionReason), outward.raw);
  // One address of the protected repo and another machine's: the same answer as from the other harnesses' hooks.
  for (const [i, [address, stopped]] of [["mygithub.com:dodd-zone/dodd.git", true], ["https:///GitHub.com/dodd-zone/dodd", true], ["github-backup:mirrors/dodd-zone/dodd.git", false]].entries()) {
    const push = runHook("tool", base("PreToolUse", { tool_name: "Bash", tool_input: { command: `git push ${address} HEAD:main` } }));
    check(`tool Bash: the git guard reads the address of a push (${i + 1} of 3)`, push.status === 0 && (push.out?.hookSpecificOutput?.permissionDecision === "deny") === stopped, push.raw);
  }
  const offGuard = runHook("tool", base("PreToolUse", { cwd: protectedCore, tool_name: "Bash", tool_input: { command: "git reset --hard HEAD~1" } }), { env: { DODD_GIT_GUARD: "0" } });
  check("tool Bash: DODD_GIT_GUARD=0 turns the git guard off", offGuard.out?.hookSpecificOutput?.permissionDecision === undefined, offGuard.raw);

  const patchDeny = runHook("tool", base("PreToolUse", { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: src/ok.ts\n@@\n-a\n+b\n*** Update File: data/production.db\n@@\n-a\n+b\n*** End Patch\n" } }));
  check("tool apply_patch: a guard lesson on one target file denies the whole patch", patchDeny.out?.hookSpecificOutput?.permissionDecision === "deny" && /guard-one/.test(patchDeny.out.hookSpecificOutput.permissionDecisionReason) && validFor("PreToolUse", patchDeny.out), patchDeny.raw);
  const patchState = runHook("tool", base("PreToolUse", { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Add File: .dodd/lessons/activations.json\n+{}\n*** End Patch\n" } }));
  check("tool apply_patch: a new file under .dodd/lessons is blocked by the approval guard", patchState.out?.hookSpecificOutput?.permissionDecision === "deny" && /lesson approvals/.test(patchState.out.hookSpecificOutput.permissionDecisionReason), patchState.raw);
  const patchOk = runHook("tool", base("PreToolUse", { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: src/ok.ts\n@@\n-echo hello\n+b\n*** End Patch\n" } }));
  check("tool apply_patch: a harmless patch gets no output (plain lessons never fire on edits)", patchOk.status === 0 && patchOk.raw === "", patchOk.raw);

  const mcp = runHook("tool", base("PreToolUse", { tool_name: "mcp__dodd__task_update", tool_input: { id: "T-0001", status: "done" } }));
  check("tool MCP: a tool lesson for an MCP tool is additionalContext", ctxOf(mcp).includes("mcp-one") && validFor("PreToolUse", mcp.out), mcp.raw);
  const browser = runHook("tool", base("PreToolUse", { tool_name: "mcp__playwright__browser_navigate", tool_input: { url: "http://localhost:38472/library/lessons" } }));
  check("tool MCP: a browser tool on the lessons pages is blocked", browser.out?.hookSpecificOutput?.permissionDecision === "deny" && /a scripted browser stays away/.test(browser.out.hookSpecificOutput.permissionDecisionReason), browser.raw);
  const review = runHook("tool", base("PreToolUse", { tool_name: "mcp__playwright__browser_navigate", tool_input: { url: "http://localhost:38472/review?item=a" } }));
  check("tool MCP: a browser tool on the Review page is blocked", review.out?.hookSpecificOutput?.permissionDecision === "deny" && /a scripted browser stays away/.test(review.out.hookSpecificOutput.permissionDecisionReason), review.raw);
  const other = runHook("tool", base("PreToolUse", { tool_name: "web_search", tool_input: { query: "production.db" } }));
  check("tool: a tool outside the matcher's set gets no output", other.status === 0 && other.raw === "", other.raw);
  check("tool: no session facts written by the tool hook", !fs.existsSync(factsFile(SID)));

  // 5. Stop: the log reminder from a Codex rollout
  const rollout = path.join(tmp, "rollout.jsonl");
  const ri = (payload) => JSON.stringify({ timestamp: "2026-12-13T00:00:00Z", type: "response_item", payload });
  const calls = Array.from({ length: 22 }, (_, i) => [ri({ type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["echo", String(i)] }), call_id: `c${i}` }), ri({ type: "function_call_output", call_id: `c${i}`, output: "ok" })]).flat();
  fs.writeFileSync(rollout, `${calls.join("\n")}\n`);
  const stop = runHook("stop", base("Stop", { transcript_path: rollout, stop_hook_active: false, last_assistant_message: "Done." }));
  check("stop: 22 Codex calls and no session log: decision block with the reminder", stop.status === 0 && stop.out?.decision === "block" && /22 tool calls/.test(stop.out?.reason ?? "") && validFor("Stop", stop.out), stop.raw);
  const facts = fs.readFileSync(factsFile(SID), "utf8").trim().split("\n");
  check("stop: the facts are written once, by this handler", facts.length === 1 && JSON.parse(facts[0]).harness === "codex" && JSON.parse(facts[0]).tools.shell === 22, facts);
  const again = runHook("stop", base("Stop", { transcript_path: rollout, stop_hook_active: true }));
  check("stop: stop_hook_active (the continued turn) answers {}", again.status === 0 && again.raw === "{}", again.raw);
  const offStop = runHook("stop", base("Stop", { session_id: "019b0000-aaaa-4bbb-8ccc-0000000000c2", transcript_path: rollout }), { env: { DODD_LESSONS_STOP: "0" } });
  check("stop: DODD_LESSONS_STOP=0 answers {}", offStop.raw === "{}", offStop.raw);

  // 5b. A delegated child (Codex writes thread_source "subagent" in the rollout's session_meta) never
  // gets the reminder, so its last message stays its result; an owner thread keeps it.
  const meta = (thread_source) => JSON.stringify({ timestamp: "2026-12-13T00:00:00Z", type: "session_meta", payload: { id: "x", originator: "T3 Code", source: "vscode", thread_source } });
  const report = ri({ type: "message", role: "user", content: [{ type: "input_text", text: '[T3 Code: the agent in T3 thread "child" sent this message, not the user.]\nresult' }] });
  const rolloutWith = (name, lines) => {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, `${lines.join("\r\n")}\r\n`);
    return file;
  };
  const sidN = (n) => `019b0000-aaaa-4bbb-8ccc-0000000001${String(n).padStart(2, "0")}`;
  const stopWith = (n, file, opts) => runHook("stop", base("Stop", { session_id: sidN(n), transcript_path: file }), opts);
  const delegatedId = { env: { T3CODE_THREAD_ID: "thread:delegated-task:synthetic" } };
  const childStop = stopWith(1, rolloutWith("child.jsonl", [meta("subagent"), ...calls]));
  check("stop: a delegated child (thread_source subagent) with 22 calls and no log gets no reminder", childStop.status === 0 && childStop.raw === "{}", childStop.raw);
  const ownerFile = rolloutWith("owner.jsonl", [meta("user"), ...calls]);
  const ownerStop = stopWith(2, ownerFile);
  check("stop: an owner thread (thread_source user) with 22 calls still gets the reminder", ownerStop.out?.decision === "block" && /22 tool calls/.test(ownerStop.out?.reason ?? ""), ownerStop.raw);
  const reported = stopWith(3, rolloutWith("report.jsonl", [meta("user"), ...calls, report]), delegatedId);
  check("stop: owner metadata takes precedence over a T3 report and a delegated ID", reported.status === 0 && reported.out?.decision === "block", reported.raw);
  const ownerOff = stopWith(5, ownerFile, { env: { DODD_LESSONS_STOP: "0" } });
  check("stop: DODD_LESSONS_STOP=0 silences an owner thread", ownerOff.raw === "{}", ownerOff.raw);
  for (const [index, [name, firstRows]] of [
    ["malformed-metadata", ["{"]],
    ["missing-metadata", []],
    ["missing-thread-source", [meta()]],
  ].entries()) {
    const file = rolloutWith(`${name}.jsonl`, [...firstRows, ...calls]);
    const owner = stopWith(6 + index * 2, file);
    const child = stopWith(7 + index * 2, file, delegatedId);
    check(
      `stop: ${name} with CRLF keeps the reminder without a delegated ID and skips it with one`,
      owner.status === 0 && owner.out?.decision === "block" && /22 tool calls/.test(owner.out?.reason ?? "") &&
        child.status === 0 && child.raw === "{}",
      { withoutId: owner.raw, withId: child.raw },
    );
  }

  // 6. verify: no Worktrees pack here
  const verify = runHook("verify", base("Stop", { transcript_path: rollout }));
  check("verify: without the Worktrees pack, {} and nothing on stderr", verify.status === 0 && verify.raw === "{}" && verify.stderr === "", verify.raw + verify.stderr);
  const verifyOff = runHook("verify", base("Stop"), { env: { DODD_VERIFY_ON_STOP: "0" } });
  check("verify: DODD_VERIFY_ON_STOP=0 answers {}", verifyOff.raw === "{}");

  // 7. Fail open
  for (const [mode, want] of [["session-start", ""], ["prompt", ""], ["tool", ""], ["stop", "{}"], ["verify", "{}"]]) {
    const bad = runHook(mode, "not json");
    check(`fail open: ${mode} with bad stdin exits 0, stdout ${want || "empty"}, nothing on stderr`, bad.status === 0 && bad.raw === want && bad.stderr === "", JSON.stringify(bad));
  }
  const weird = runHook("tool", base("PreToolUse", { tool_name: "apply_patch", tool_input: 42 }));
  check("fail open: an apply_patch without patch text gets no output", weird.status === 0 && weird.raw === "", weird.raw);
  const unknown = runHook("interrupt", base("Interrupt"));
  check("fail open: an unknown mode exits 0 with no output", unknown.status === 0 && unknown.raw === "" && unknown.stderr === "");
  const nows = runHook("tool", { ...base("PreToolUse", { tool_name: "Bash", tool_input: { command: "echo hello" } }), cwd: tmp }, { args: ["--ws", path.join(tmp, "no-workspace")] });
  check("fail open: no workspace, no lessons and no output", nows.status === 0 && nows.raw === "" && nows.stderr === "", nows.raw);
  const off = runHook("session-start", base("SessionStart", { source: "startup" }), { env: { DODD_LESSONS: "0" } });
  check("DODD_LESSONS=0: no lessons; only the session line", off.status === 0 && !ctxOf(off).includes("always-one") && ctxOf(off).includes(`session_id: ${SID}`), off.raw);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${pass}/${total} codex-hook checks passed`);
process.exit(pass === total ? 0 : 1);
