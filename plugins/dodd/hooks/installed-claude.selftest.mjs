// Mirror a directory marketplace install without requiring a Claude login or CLI.
// Execute the registered commands from an isolated cache, never the handler by name.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { approveLesson, createBaseline, lessonDigests } from "../../../packages/lessons/src/activation.mjs";
import { readFireLog, readSessionState } from "../../../packages/lessons/src/store.mjs";

const core = path.resolve(import.meta.dirname, "../../..");
const json = file => JSON.parse(fs.readFileSync(file, "utf8"));
const market = json(path.join(core, ".claude-plugin/marketplace.json"));
const source = path.resolve(core, market.plugins.find(p => p.name === "dodd").source);
const { version } = json(path.join(source, ".claude-plugin/plugin.json"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd cache "));
const ws = path.join(tmp, "workspace");
const outside = path.join(tmp, "other repo");
const lessons = path.join(ws, "content/vault/lessons");

function install(profile) {
  const plugins = path.join(tmp, profile, "plugins");
  const cache = path.join(plugins, "cache", market.name, "dodd", version);
  fs.cpSync(source, cache, { recursive: true });
  const registry = path.join(plugins, "known_marketplaces.json");
  fs.writeFileSync(registry, JSON.stringify({ dodd: { source: { source: "directory", path: core }, installLocation: core } }));
  return { cache, registry };
}

function run(root, event, handler, input, extra = {}) {
  const { hooks } = json(path.join(root, "hooks/hooks.json"));
  const match = input.tool_name ?? input.source ?? "";
  const commands = hooks[event].filter(g => !g.matcher || new RegExp(g.matcher).test(match))
    .flatMap(g => g.hooks).filter(h => h.command.includes("/" + handler + ".mjs"));
  assert.equal(commands.length, 1, event + " " + handler);
  const { command, timeout } = commands[0];
  const [node, ...args] = Array.from(command.matchAll(/"([^"]+)"|(\S+)/g),
    m => (m[1] ?? m[2]).replace("${CLAUDE_PLUGIN_ROOT}", () => root));
  assert.equal(node, "node");
  const cwd = input.cwd ?? ws;
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: "utf8", timeout: timeout * 1000, windowsHide: true,
    input: JSON.stringify({ cwd, session_id: "test", hook_event_name: event, ...input }),
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmp, USERPROFILE: tmp,
      CLAUDE_PLUGIN_ROOT: root, DODD_PRESENCE: "0", DODD_NOTICES: "0", ...extra,
    },
  });
  assert.equal(result.status, 0, String(result.error ?? result.stderr));
  assert.equal(result.stderr, "");
  return result.stdout;
}

function lesson(id, summary, fields) {
  const dir = path.join(lessons, id);
  fs.mkdirSync(dir, { recursive: true });
  const data = { type: "lesson", id, title: id, summary, category: "action", status: "active",
    severity: "high", created: "2026-12-01", last_verified: "2026-12-01", ...fields };
  fs.writeFileSync(path.join(dir, "README.md"), ["---", ...Object.entries(data).map(([k, v]) =>
    k + ": " + JSON.stringify(v)), "---", "Details."].join("\n"));
}

try {
  fs.mkdirSync(outside);
  lesson("start", "Approved startup.", { always: true });
  lesson("prompt", "Prompt matched.", { triggers: { prompt: ["investigate"] } });
  lesson("plain-git", "Check worktree before git.", { triggers: { tools: ["^Bash$"], input: ["git reset"] } });
  lesson("guard", "Guard matched.", { guard: "deny", triggers: { tools: ["^Bash$"], input: ["blocked-action"] } });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  const { cache, registry } = install(".claude");
  const proxy = install("profiles/claude proxy").cache;
  const start = (root, session_id, cwd = ws, env) =>
    run(root, "SessionStart", "lessons-hook", { source: "startup", session_id, cwd }, env);
  assert.match(start(cache, "paused"), /lessons are paused/);
  assert.doesNotMatch(start(cache, "paused"), /Approved startup/);
  createBaseline(ws, id => fs.readFileSync(path.join(lessons, id, "README.md"), "utf8"));
  assert.match(start(source, "source"), /Approved startup/);
  assert.match(start(cache, "inside"), /Approved startup/);
  assert.equal(start(proxy, "detached", outside), "");
  assert.match(start(proxy, "outside", outside, { DODD_HOME: ws }), /Approved startup/);
  function output(event, handler, input, env) {
    const raw = run(cache, event, handler, input, env);
    assert.ok(raw, handler + " returned no " + event + " decision or context");
    return JSON.parse(raw).hookSpecificOutput;
  }
  assert.match(output("UserPromptSubmit", "lessons-hook", { prompt: "please investigate" }).additionalContext, /Prompt matched/);
  const bash = command => ({ tool_name: "Bash", tool_input: { command } });
  const preToolMatches = tool => json(path.join(cache, "hooks/hooks.json")).hooks.PreToolUse
    .filter(g => !g.matcher || new RegExp(g.matcher).test(tool)).flatMap(g => g.hooks);
  assert.equal(preToolMatches("Bash").length, 1, "Bash must match exactly one PreToolUse command");
  assert.equal(preToolMatches("PowerShell").length, 1, "PowerShell must match exactly one PreToolUse command");
  for (let i = 0; i < 2; i++) {
    assert.equal(output("PreToolUse", "lessons-hook", bash("blocked-action")).permissionDecision, "deny");
  }
  for (const file_path of [".dodd/lessons/activations.json", ".dodd/activation/state.json"]) {
    const edit = { tool_name: "Write", tool_input: { file_path, content: "{}" } };
    const answer = output("PreToolUse", "lessons-hook", edit);
    assert.equal(answer.permissionDecision, "deny");
    assert.match(answer.permissionDecisionReason, /change only by the user's click on Review \(\/review\/(?:lessons|activation)\)/);
  }
  const reset = { ...bash("git reset --hard"), cwd: outside };
  assert.equal(output("PreToolUse", "lessons-hook", reset, { DODD_PROTECTED_PATHS: outside }).permissionDecision, "deny");
  assert.equal(output("PreToolUse", "lessons-hook", reset, { DODD_PROTECTED_PATHS: outside, DODD_LESSONS_TOOL: "0" }).permissionDecision, "deny");
  assert.equal(output("PreToolUse", "lessons-hook", reset, { DODD_PROTECTED_PATHS: outside, DODD_LESSONS: "0" }).permissionDecision, "deny");
  assert.equal(run(cache, "PreToolUse", "lessons-hook", reset, { DODD_PROTECTED_PATHS: outside, DODD_GIT_GUARD: "0" }), "");
  assert.equal(run(cache, "PreToolUse", "lessons-hook", reset, { DODD_PROTECTED_PATHS: outside, DODD_LESSONS_TOOL: "0", DODD_GIT_GUARD: "0" }), "");
  assert.equal(run(cache, "PreToolUse", "lessons-hook", bash("ls -la"), { DODD_LESSONS_TOOL: "0" }), "");
  assert.equal(output("PreToolUse", "lessons-hook", bash("blocked-action"), { DODD_GIT_GUARD: "0" }).permissionDecision, "deny");
  const combined = output("PreToolUse", "lessons-hook", { ...bash("git reset --hard"), cwd: outside, session_id: "combo-1" }, { DODD_HOME: ws, DODD_PROTECTED_PATHS: outside });
  assert.equal(combined.permissionDecision, "deny");
  assert.match(combined.permissionDecisionReason, /worktree|protected/i);
  assert.equal(combined.additionalContext, undefined, "a guard deny skips lessons");
  assert.ok(run(cache, "PreCompact", "checkpoint-hook", {}).trim());
  run(cache, "UserPromptSubmit", "model-advisor", { prompt: "hello" });
  assert.equal(json(path.join(ws, ".dodd/advisor/test.json")).prompts, 1);

  lesson("start", "New startup.", { always: true });
  const pending = start(cache, "pending");
  assert.match(pending, /Approved startup/);
  assert.doesNotMatch(pending, /New startup/);
  const { currentDigest, approvedDigest } = lessonDigests(ws, "start");
  approveLesson(ws, "start", { expectedCurrentDigest: currentDigest, expectedApprovedDigest: approvedDigest });
  assert.match(start(cache, "reload"), /New startup/);
  console.log("Passed source, installed startup, attachment, prompt, guards, checkpoint, advisor and approval reload");

  const transcript_path = path.join(tmp, "transcript.jsonl");
  const assignment = '[T3 Code: the agent in T3 thread "parent" sent this message, not the user.]\r\nWork';
  const t3 = { T3CODE_THREAD_ID: "example" };
  function stop(session_id, prompts, env = t3, extra = {}) {
    const rows = [{ type: "system" }, ...prompts.map(content => ({ type: "user", message: { role: "user", content } })),
      ...Array(20).fill({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash" }] } })];
    fs.writeFileSync(transcript_path, rows.map(row => JSON.stringify(row)).join("\n"));
    const result = run(cache, "Stop", "lessons-hook", { session_id, transcript_path, ...extra }, env);
    return result && JSON.parse(result);
  }
  assert.equal(stop("owner", ["My request", assignment]).decision, "block");
  assert.equal(stop("owner", ["My request"]), "");
  assert.equal(readSessionState(ws, "owner").reminders, 1);
  assert.match(stop("quoted", ["Explain " + assignment]).reason, /session-summary/);
  assert.match(stop("no-thread", [assignment], {}).reason, /session-summary/);
  assert.equal(stop("child", [assignment]), "");
  assert.equal(stop("blocks", [[{ type: "text", text: assignment }]]), "");
  assert.equal(readSessionState(ws, "child").reminders, undefined);
  const check = stop("child", [assignment], { ...t3, DODD_LESSONS_SELFCHECK: "1" }, { last_assistant_message: "Fixed" });
  assert.match(check.reason, /self-check/);
  assert.doesNotMatch(check.reason, /session-summary/);
  assert.equal(stop("child", [assignment], t3, { stop_hook_active: true, last_assistant_message: "Corrected" }), "");
  const audit = id => readFireLog(ws).filter(e => e.event === "Stop" && e.session === id).map(e => e.lesson);
  assert.deepEqual(audit("owner"), ["stop:log-reminder"]);
  assert.deepEqual(audit("child"), ["stop:self-check", "stop:self-check:corrected"]);
  // The separate verify handler must still be able to block a delegated Stop.
  const pack = path.join(tmp, "worktrees");
  fs.mkdirSync(path.join(pack, "modules/worktrees"), { recursive: true });
  fs.writeFileSync(path.join(pack, "modules/worktrees/dodd.module.yaml"), "name: worktrees\n");
  fs.writeFileSync(path.join(pack, "dodd.pack.yaml"), [
    "schema: dodd.pack/1", "id: worktree-monitoring", "version: 0.2.0", "packApi: 1",
    'host: { core: ">=0.41.0 <1.0.0" }', "contributions:", "  - { id: wt, type: command, entry: wt.cjs }",
  ].join("\n"));
  fs.writeFileSync(path.join(pack, "wt.cjs"), 'process.stdout.write(JSON.stringify({ decision: "block", reason: "verify" }));');
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots:\n  - " + JSON.stringify(path.join(pack, "modules")) + "\n");
  const verify = run(cache, "Stop", "verify-hook", { session_id: "child", transcript_path }, t3);
  assert.deepEqual(JSON.parse(verify), { decision: "block", reason: "verify" });
  console.log("Passed owner reminder, delegated Stop, self-check audit and independent verification");

  fs.writeFileSync(registry, "{");
  assert.equal(start(cache, "broken"), "");
  fs.writeFileSync(registry, JSON.stringify({ dodd: { source: { source: "directory", path: "." } } }));
  assert.equal(start(cache, "relative", core, { DODD_HOME: ws }), "");
  assert.match(start(proxy, "still-working"), /New startup/);
  console.log("Passed fail-open and profile isolation");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
