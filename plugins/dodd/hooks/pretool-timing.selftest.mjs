// The git guard shares a process with the lessons hook, so a slow lessons run must
// not cost the guard its decision. Notices and presence stay ON here (the equivalence
// test turns them off): a push to checkouts whose remote never answers makes the
// throttled stage check wait, and the hook's answer has to land well inside the
// hook timeout anyway (Claude 10 s, Codex 15 s). The slow remote is a local bare repo
// whose upload-pack sleeps; nothing here touches the network.
// Also: a lessons module that fails to load must not take the guard with it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readHeads } from "../../../packages/core-lib/src/notices.mjs";
import { readPresence } from "../../../packages/core-lib/src/presence.mjs";
import { runCodexHook } from "./codex-hook.mjs";

const core = path.resolve(import.meta.dirname, "../../..");
const hooks = path.join(core, "plugins/dodd/hooks");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-timing-")));
const ws = path.join(tmp, "workspace");
const state = path.join(ws, ".dodd");
const TARGETS = 4;
const SESSION = "timing-session-1";
const git = (...args) => execFileSync("git", args, { stdio: "ignore", windowsHide: true });
const clearState = () => fs.rmSync(state, { recursive: true, force: true });

try {
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  const sleeper = path.join(tmp, "sleep.mjs");
  fs.writeFileSync(sleeper, "setTimeout(() => {}, 12000);\n");
  const repos = [];
  for (let i = 0; i < TARGETS; i++) {
    const dir = path.join(tmp, "r" + i);
    const bare = path.join(tmp, "bare" + i);
    const url = `https://github.com/example/slow${i}.git`;
    git("init", "-q", "-b", "main", dir);
    git("init", "-q", "--bare", bare);
    git("-C", dir, "remote", "add", "origin", url);
    git("-C", dir, "config", `url.${bare.replaceAll("\\", "/")}.insteadOf`, url);
    git("-C", dir, "config", "remote.origin.uploadpack", `node ${sleeper.replaceAll("\\", "/")}`);
    repos.push(dir);
  }
  const push = (branch) => repos.map(r => `git -C "${r}" push origin HEAD:${branch}`).join(" && ");
  const outward = ` && gh pr create -R dodd-zone/dodd --title t --body "${path.win32.join("C:/", "Users", "fixture", "tmp")}"`;
  const baseEnv = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmp, USERPROFILE: tmp,
    DODD_HOME: ws, LEAK_SCAN_IDENTITY: "0",
  };

  function run(args, command, env = {}, tool = "Bash") {
    // A fresh presence/heads state each time: no throttle record, so every call checks the remote.
    clearState();
    const input = JSON.stringify({
      cwd: tmp, session_id: SESSION, hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command },
    });
    const t0 = Date.now();
    const r = spawnSync(process.execPath, args, {
      cwd: tmp, input, encoding: "utf8", timeout: 20000, windowsHide: true, env: { ...baseEnv, ...env },
    });
    const ms = Date.now() - t0;
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
    return { ms, decision: out?.permissionDecision ?? "allow", out };
  }

  const claude = [path.join(hooks, "lessons-hook.mjs"), "tool"];
  const codex = [path.join(hooks, "codex-hook.mjs"), "tool", "--ws", ws];

  // B1: protected checkouts + unresponsive remotes: the deny arrives fast, notices on.
  const protectedEnv = { DODD_PROTECTED_PATHS: repos.join(";") };
  let r = run(claude, push("main"), protectedEnv);
  assert.equal(r.decision, "deny", "claude deny with slow remotes");
  assert.ok(r.ms < 5000, `claude deny took ${r.ms} ms`);
  // The deny skips lessons: nothing about notices or lessons in the answer.
  assert.ok(!r.out.additionalContext, "a deny carries no lesson context");

  // B1, outward text: it is blocked before any stage check.
  r = run(claude, push("feat-x") + outward);
  assert.equal(r.decision, "deny", "claude blocks the outward text with slow remotes");
  assert.ok(r.ms < 5000, `claude outward deny took ${r.ms} ms`);

  // B1, no block: the stage checks are capped, so the answer lands in budget.
  r = run(claude, push("feat-x"));
  assert.equal(r.decision, "allow", "claude allows a push to a feature branch");
  assert.ok(r.ms < 7000, `claude push with slow remotes took ${r.ms} ms`);

  // B2: the same in Codex, well inside its 15 s handler timeout.
  r = run(codex, push("feat-x"), { DODD_HARNESS: "codex" });
  assert.equal(r.decision, "allow", "codex allows a push to a feature branch");
  assert.ok(r.ms < 9000, `codex push with slow remotes took ${r.ms} ms`);
  assert.ok(Object.keys(readHeads(state).heads).length, "Codex checks a stage head with a full deadline");
  r = run(codex, push("main"), { ...protectedEnv, DODD_HARNESS: "codex" });
  assert.equal(r.decision, "deny", "codex protected deny with slow remotes");
  assert.ok(r.ms < 9000, `codex deny took ${r.ms} ms`);

  // Less than the 2 s reserve remains, so even the first stage lookup must be skipped.
  await test("Codex skips stage lookups near its deadline", () => {
    clearState();
    runCodexHook("tool", {
      cwd: tmp, session_id: SESSION, tool_name: "Bash", tool_input: { command: push("feat-x") },
    }, { ws, env: { ...baseEnv, DODD_GIT_GUARD: "0" }, started: Date.now() - 9250 });
    assert.ok(readPresence(state, SESSION)?.targets?.length, "lessons still tracks the push targets");
    assert.deepEqual(readHeads(state).heads, {}, "no stage lookup ran");
  });

  // The cap leaves the stage check working when the remote answers (covered by notices.selftest).

  // A lessons run that throws still lets the guard's verdict out, and a deny skips lessons.
  const { preToolUse } = await import("./lessons-hook.mjs");
  const throwing = () => { throw new Error("lessons broke"); };
  const verdicts = { ask: { decision: "ask", reason: "git ask" }, deny: { decision: "deny", reason: "git deny" } };
  const bash = { tool_name: "Bash", tool_input: { command: "git push" } };
  for (const kind of ["ask", "deny"]) {
    const out = preToolUse(bash, { gitGuardOn: true, run: throwing, guard: () => verdicts[kind] });
    assert.equal(out.hookSpecificOutput.permissionDecision, kind, "guard " + kind + " survives a lessons error");
  }
  assert.equal(preToolUse(bash, { gitGuardOn: true, run: throwing, guard: () => null }), null);
  let ran = false;
  preToolUse(bash, { gitGuardOn: true, run: () => (ran = true), guard: () => verdicts.deny });
  assert.equal(ran, false, "a guard deny does not wait for lessons");
  const lessonsAsk = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "lesson" } };
  assert.match(preToolUse(bash, { gitGuardOn: true, run: () => lessonsAsk, guard: () => verdicts.ask }).hookSpecificOutput.permissionDecisionReason, /git ask[^]*lesson/);
  assert.equal(preToolUse(bash, { gitGuardOn: true, run: throwing, guard: () => { throw new Error("guard broke"); } }), null);

  // A lessons module that fails to load: through run-hook.mjs the guard still runs.
  const broken = path.join(tmp, "core-copy");
  fs.cpSync(core, broken, {
    recursive: true,
    filter: (src) => !/[\\/](\.git|node_modules|\.evidence)([\\/]|$)/.test(src),
  });
  const viaRunHook = [path.join(broken, "plugins/dodd/run-hook.mjs"), "./hooks/lessons-hook.mjs", "tool"];
  const viaCodex = [path.join(broken, "plugins/dodd/hooks/codex-hook.mjs"), "tool", "--ws", ws];
  const boom = "\nthrow new Error('boom');\n";
  for (const module of [
    "plugins/dodd/hooks/lessons-hook.mjs",
    "plugins/dodd/hooks/t3-delegation.mjs",
    "packages/lessons/src/session-roots.mjs",
  ]) {
    const file = path.join(broken, module);
    const source = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, boom + source);
    try {
      await test(`Claude guard survives an evaluation error in ${path.basename(file)}`, () => {
        assert.equal(run(viaRunHook, push("main"), protectedEnv).decision, "deny");
      });
      if (module === "plugins/dodd/hooks/lessons-hook.mjs") {
        await test("Codex guard survives a lessons evaluation error", () => {
          assert.equal(run(viaCodex, push("main"), protectedEnv).decision, "deny");
        });
      }
    } finally {
      fs.writeFileSync(file, source);
    }
  }
  fs.appendFileSync(path.join(broken, "packages/lessons/src/store.mjs"), boom);
  r = run(viaRunHook, push("main"), protectedEnv);
  assert.equal(r.decision, "deny", "guard runs although the lessons modules fail to load");
  r = run(viaRunHook, "git status", protectedEnv);
  assert.equal(r.decision, "allow");
  // A scanner that cannot load turns the outward guard into a block, not into silence.
  const clean = 'gh pr create -R dodd-zone/dodd --title t --body "clean"';
  assert.equal(run(viaRunHook, clean).decision, "allow", "clean outward text passes with a working scanner");
  fs.appendFileSync(path.join(broken, "ops/scripts/lib/leak-rules.mjs"), boom);
  r = run(viaRunHook, clean);
  assert.equal(r.decision, "deny", "outward text is blocked when the scanner cannot load");
  assert.match(r.out.permissionDecisionReason, /scanner could not load/);
  console.log("pretool timing: guard decisions land inside the hook budgets");
} finally {
  // Stranded upload-pack sleepers exit on their own (12 s) and may hold the folder until then.
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 500 });
  } catch {
    /* the temp folder is cleaned by the OS later */
  }
}
