// Compare the two independent handlers with the registered single command.
// Pass a pre-change core root to replay its actual two registrations. Shallow
// CI checkouts use today's standalone guard and the lessons-only switch instead.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendNotice } from "../../../packages/core-lib/src/notices.mjs";

const current = path.resolve(import.meta.dirname, "../../..");
const previous = process.argv[2] && path.resolve(process.argv[2]);
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pretool-")));
const ws = path.join(tmp, "workspace");
const repo = path.join(tmp, "protected");

function registered(root, tool) {
  const plugin = path.join(root, "plugins/dodd");
  const { hooks } = JSON.parse(fs.readFileSync(path.join(plugin, "hooks/hooks.json"), "utf8"));
  return hooks.PreToolUse.filter(g => !g.matcher || new RegExp(g.matcher).test(tool))
    .flatMap(g => g.hooks).map(({ command }) => {
      const [node, ...args] = Array.from(command.matchAll(/"([^"]+)"|(\S+)/g),
        m => (m[1] ?? m[2]).replace("${CLAUDE_PLUGIN_ROOT}", () => plugin));
      assert.equal(node, "node");
      return args;
    });
}

try {
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/dodd-zone/dodd.git"]);
  appendNotice(path.join(ws, ".dodd"), { kind: "release.hold", repo: "example/project", text: "hold" });
  const reset = "git reset --hard";
  const file = path.win32.join("C:/", "Users", "fixture", "tmp");
  const outward = `gh pr create -R dodd-zone/dodd --title test --body "${file}"`;
  const payload = (command, tool_name) => JSON.stringify({
    cwd: repo, hook_event_name: "PreToolUse", tool_name, tool_input: { command },
  });
  // Each case has at most one responding handler, so stdout is compared
  // byte-for-byte. Simultaneous decisions are covered in git-guard.selftest.
  const cases = [
    [reset, "deny"], ["git clean -fd", "deny"], ["git push origin HEAD:main", "deny"],
    ["git push origin v9.9.9", "deny"], ["git status", "allow"], ["echo hello", "allow"],
    ["gh pr merge 1 --repo example/project && echo ok", "deny"], [outward, "deny"],
    ['gh issue create -R dodd-zone/dodd --body "clean"', "allow"],
    [reset, "deny", { DODD_LESSONS_TOOL: "0" }], [reset, "deny", { DODD_LESSONS: "0" }],
    [reset, "deny", { DODD_OUTWARD_GUARD: "0" }], [reset, "allow", { DODD_GIT_GUARD: "0" }],
    [outward, "deny", { DODD_LESSONS: "0" }], [outward, "deny", { DODD_LESSONS_TOOL: "0" }],
    [outward, "allow", { DODD_OUTWARD_GUARD: "0" }], [outward, "allow", { DODD_GIT_GUARD: "0" }],
    [`echo x > "${ws}/.dodd/lessons/activations.json"`, "deny", { DODD_GIT_GUARD: "0" }],
    ["dodd pack-grant tool acme read --yes --confirm 0123456789ab", "ask"],
    [reset, "allow", { DODD_LESSONS_TOOL: "0", DODD_GIT_GUARD: "0" }],
    [`git -C "${repo}" reset --hard`, "deny"], [`git -C "${repo}" clean -fd`, "deny"],
    [`git -C "${repo}" push origin HEAD:main`, "deny"], [`git -C "${repo}" status`, "allow"],
    [`git -C "${repo}" reset --hard`, "deny", { DODD_LESSONS_TOOL: "0" }],
    [`git -C "${repo}" reset --hard`, "allow", { DODD_GIT_GUARD: "0" }],
    ["git log --oneline -3", "allow"], ["git diff HEAD", "allow"], ["git checkout main", "deny"],
    [`cd "${repo}" && git commit -m x`, "deny"], ["gh pr view 1", "allow"],
    ["", "allow", {}, ""], ["", "allow", {}, "{bad"], ["", "allow", {}, "{git"],
    ["", "allow", { DODD_GIT_GUARD: "0" }, "{git"],
    [reset, "allow", {}, raw => raw.replace("git", "\\u0067it")],
  ];
  for (const tool of ["Bash", "PowerShell"]) {
    const after = registered(current, tool);
    const before = previous ? registered(previous, tool) : [
      after[0], [path.join(import.meta.dirname, "git-guard.mjs")],
    ];
    assert.equal(before.length, 2);
    assert.equal(after.length, 1);
    for (const [command, decision, switches = {}, raw] of cases) {
      const json = payload(command, tool);
      const input = typeof raw === "function" ? raw(json) : raw ?? json;
      const label = tool + " case " + input + " " + JSON.stringify(switches);
      function run(args, extra) {
        const r = spawnSync(process.execPath, args, {
          cwd: repo, input, timeout: 15000, windowsHide: true,
          env: {
            PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmp, USERPROFILE: tmp,
            DODD_HOME: ws, DODD_PROTECTED_PATHS: repo, DODD_PRESENCE: "0", DODD_NOTICES: "0",
            LEAK_SCAN_IDENTITY: "0", ...switches, ...extra,
          },
        });
        assert.ifError(r.error);
        assert.equal(r.status, 0, label);
        return r;
      }
      const old = before.map((args, i) => run(args, !previous && i === 0 ? { DODD_GIT_GUARD: "0" } : {}));
      const combined = run(after[0]);
      for (const stream of ["stdout", "stderr"]) {
        assert.deepEqual(combined[stream], Buffer.concat(old.map(r => r[stream])), label + " " + stream);
      }
      const out = combined.stdout.length ? JSON.parse(combined.stdout) : null;
      assert.equal(out?.hookSpecificOutput?.permissionDecision ?? "allow", decision, label);
    }
  }
  // Count actual Node starts, including any descendants of the adapter.
  // Use an approval guard so an adapter which silently skips lessons fails too.
  const probe = path.join(tmp, "count.cjs");
  const counts = path.join(tmp, "starts");
  fs.writeFileSync(probe, 'require("node:fs").appendFileSync(process.env.COUNT_FILE, "x");');
  const command = `echo x > "${ws}/.dodd/lessons/activations.json"`;
  for (const [args, input] of [
    [registered(current, "Bash")[0], payload(command, "Bash")],
    [[path.join(import.meta.dirname, "codex-hook.mjs"), "tool"], payload(command, "Bash")],
    [[path.join(import.meta.dirname, "agy-hook.mjs"), "pre-tool-use"],
      JSON.stringify({ cwd: repo, toolCall: { name: "run_command", args: { CommandLine: command } } })],
  ]) {
    fs.writeFileSync(counts, "");
    const r = spawnSync(process.execPath, args, {
      cwd: repo, input, timeout: 15000, windowsHide: true, encoding: "utf8",
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmp, USERPROFILE: tmp,
        DODD_HOME: ws, DODD_PRESENCE: "0", DODD_NOTICES: "0", COUNT_FILE: counts,
        NODE_OPTIONS: `--require "${probe.replaceAll("\\", "/")}"`,
      },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(counts, "utf8"), "x", args.join(" "));
    assert.match(r.stdout, /"(?:(?:permissionD|d)ecision)":"deny"/);
  }
  console.log(2 * cases.length + " equivalent PreToolUse cases (" + (previous ? "previous registrations" : "split handlers") + ")");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
