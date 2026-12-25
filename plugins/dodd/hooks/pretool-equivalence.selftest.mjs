// The registered PreToolUse command as a real process: its switches, malformed input, and that every
// harness starts one Node process per call. What the guards decide is tested in their own suites.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const current = path.resolve(import.meta.dirname, "../../..");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pretool-")));
const ws = path.join(tmp, "workspace");
const repo = path.join(tmp, "protected");

const plugin = path.join(current, "plugins/dodd");
function registered(tool) {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(plugin, "hooks/hooks.json"), "utf8"));
  const commands = hooks.PreToolUse.filter((g) => !g.matcher || new RegExp(g.matcher).test(tool)).flatMap((g) => g.hooks);
  assert.equal(commands.length, 1);
  const [node, ...args] = Array.from(commands[0].command.matchAll(/"([^"]+)"|(\S+)/g), (m) => (m[1] ?? m[2]).replace("${CLAUDE_PLUGIN_ROOT}", () => plugin));
  assert.equal(node, "node");
  return args;
}
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmp, USERPROFILE: tmp, DODD_HOME: ws, DODD_PRESENCE: "0", DODD_NOTICES: "0" };
function run(args, input, more) {
  const r = spawnSync(process.execPath, args, { cwd: repo, input, timeout: 15000, windowsHide: true, encoding: "utf8", env: { ...env, ...more } });
  assert.ifError(r.error);
  return r;
}

try {
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/dodd-zone/dodd.git"]);
  const reset = "git reset --hard";
  const file = path.win32.join("C:/", "Users", "fixture", "tmp");
  const outward = `gh pr create -R dodd-zone/dodd --title test --body "${file}"`;
  const payload = (command, tool_name) => JSON.stringify({
    cwd: repo, hook_event_name: "PreToolUse", tool_name, tool_input: { command },
  });
  const cases = [
    [reset, "deny"], ["git status", "allow"], ["", "allow", {}, ""], ["", "allow", {}, "{bad"], ["", "allow", {}, "{git"],
    [reset, "deny", { DODD_LESSONS_TOOL: "0" }], [reset, "deny", { DODD_LESSONS: "0" }],
    [reset, "deny", { DODD_OUTWARD_GUARD: "0" }], [reset, "allow", { DODD_GIT_GUARD: "0" }],
    [outward, "deny", { DODD_LESSONS: "0" }], [outward, "deny", { DODD_LESSONS_TOOL: "0" }],
    [outward, "allow", { DODD_OUTWARD_GUARD: "0" }], [outward, "allow", { DODD_GIT_GUARD: "0" }],
    [`echo x > "${ws}/.dodd/lessons/activations.json"`, "deny", { DODD_GIT_GUARD: "0" }],
    [reset, "allow", { DODD_LESSONS_TOOL: "0", DODD_GIT_GUARD: "0" }],
    ["", "allow", { DODD_GIT_GUARD: "0" }, "{git"],
    [reset, "allow", {}, (raw) => raw.replace("git", "\\u0067it")],
  ];
  assert.deepEqual(registered("PowerShell"), registered("Bash"));
  for (const [command, decision, switches = {}, raw] of cases) {
    const json = payload(command, "Bash");
    const input = typeof raw === "function" ? raw(json) : raw ?? json;
    const label = `${input} ${JSON.stringify(switches)}`;
    const r = run(registered("Bash"), input, { DODD_PROTECTED_PATHS: repo, LEAK_SCAN_IDENTITY: "0", ...switches });
    assert.equal(r.status, 0, label);
    assert.equal(r.stdout ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision ?? "allow" : "allow", decision, label);
  }
  // Count actual Node starts, including any descendants of the adapter.
  // Use an approval guard so an adapter which silently skips lessons fails too.
  const probe = path.join(tmp, "count.cjs");
  const counts = path.join(tmp, "starts");
  fs.writeFileSync(probe, 'require("node:fs").appendFileSync(process.env.COUNT_FILE, "x");');
  const command = `echo x > "${ws}/.dodd/lessons/activations.json"`;
  for (const [args, input] of [
    [registered("Bash"), payload(command, "Bash")],
    [[path.join(import.meta.dirname, "codex-hook.mjs"), "tool"], payload(command, "Bash")],
    [[path.join(import.meta.dirname, "agy-hook.mjs"), "pre-tool-use"],
      JSON.stringify({ cwd: repo, toolCall: { name: "run_command", args: { CommandLine: command } } })],
  ]) {
    fs.writeFileSync(counts, "");
    const r = run(args, input, { COUNT_FILE: counts, NODE_OPTIONS: `--require "${probe.replaceAll("\\", "/")}"` });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(counts, "utf8"), "x", args.join(" "));
    assert.match(r.stdout, /"(?:(?:permissionD|d)ecision)":"deny"/);
  }
  console.log(`${cases.length} PreToolUse cases through the registered command`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
