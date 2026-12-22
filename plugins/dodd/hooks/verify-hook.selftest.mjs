// Selftest for the Stop hook shim: node plugins/dodd/hooks/verify-hook.selftest.mjs
// The verify logic is the Worktrees pack's (its own self-tests cover it). This checks the
// shim: it hands the Stop payload to the pack's `wt hook-stop` and passes its answer
// on, and it fails open without the pack, with the pack off, or on a pack error.
// A stand-in pack (id worktree-monitoring) in a temporary workspace plays the command.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runCodexHook } from "./codex-hook.mjs";
import { decide, workspace } from "./verify-hook.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "verify-hook.mjs");
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  else console.error(`FAIL ${name}${detail ? `: ${String(detail).slice(0, 500)}` : ""}`);
}

// The stand-in `wt` command: records its arguments, stdin and DODD_CORE_ROOT, then answers
// as FAKE_MODE says (block, nothing, crash, junk, slow).
const WT = `const fs = require("node:fs");
let input = ""; process.stdin.on("data", (c) => (input += c)); process.stdin.on("end", () => {
  fs.writeFileSync(process.env.FAKE_SEEN, JSON.stringify({ args: process.argv.slice(2), input: JSON.parse(input || "{}"), core: process.env.DODD_CORE_ROOT, ws: process.env.DODD_WORKSPACE_ROOT }));
  const mode = process.env.FAKE_MODE;
  if (mode === "block") process.stdout.write(JSON.stringify({ decision: "block", reason: "verify --quick failed" }));
  if (mode === "crash") { process.stderr.write("boom\\n"); process.exit(1); }
  if (mode === "junk") process.stdout.write("not json");
  if (mode === "slow") setTimeout(() => {}, 4000);
});
`;

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-verify-shim-")));
try {
  const ws = path.join(tmp, "ws");
  const pack = path.join(tmp, "packs", "worktree-monitoring");
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.mkdirSync(path.join(pack, "modules", "worktrees"), { recursive: true });
  fs.mkdirSync(path.join(pack, "dist"), { recursive: true });
  fs.writeFileSync(path.join(pack, "modules", "worktrees", "dodd.module.yaml"), "name: worktrees\n");
  fs.writeFileSync(path.join(pack, "dist", "wt.cjs"), WT);
  fs.writeFileSync(path.join(pack, "dodd.pack.yaml"), 'schema: dodd.pack/1\nid: worktree-monitoring\nversion: 0.2.0\npackApi: 1\nhost: { core: ">=0.41.0 <1.0.0" }\ncontributions:\n  - { id: wt, type: command, entry: dist/wt.cjs }\n');
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n  - ${JSON.stringify(path.join(pack, "modules"))}\n`);
  const seen = path.join(tmp, "seen.json");
  const env = { ...process.env, DODD_HOME: ws, FAKE_SEEN: seen };
  delete env.DODD_VERIFY_ON_STOP;
  const payload = { session_id: "s-1", cwd: ws, stop_hook_active: false, hook_event_name: "Stop" };
  const read = () => (fs.existsSync(seen) ? JSON.parse(fs.readFileSync(seen, "utf8")) : null);

  check("workspace() finds the workspace from DODD_HOME", workspace(tmp, env) === ws);
  check("workspace() walks up from cwd to dodd.config.yaml and content/", workspace(path.join(ws, "content"), { ...env, DODD_HOME: "" }) === ws);

  const blocked = decide(payload, { ...env, FAKE_MODE: "block" });
  check("the pack's block passes through", blocked?.decision === "block" && blocked.reason === "verify --quick failed", JSON.stringify(blocked));
  const got = read();
  check("the pack gets `hook-stop` and the Stop payload on stdin", got?.args[0] === "hook-stop" && got.input.session_id === "s-1" && got.input.stop_hook_active === false, JSON.stringify(got));
  check("…with DODD_CORE_ROOT and the workspace set", !!got?.core && fs.existsSync(path.join(got.core, "ops", "scripts", "wt.mjs")) && got.ws === ws, JSON.stringify(got));
  fs.rmSync(seen, { force: true });
  check("nothing to say: no output", decide(payload, { ...env, FAKE_MODE: "none" }) === null && read() !== null);
  check("a pack error allows the stop", decide(payload, { ...env, FAKE_MODE: "crash" }) === null);
  check("unreadable pack output allows the stop", decide(payload, { ...env, FAKE_MODE: "junk" }) === null);

  // Cut off at the deadline (0.5 s here; the stand-in ends by itself): allowed, and said on both channels.
  const said = [];
  const write = process.stderr.write;
  process.stderr.write = (s) => (said.push(String(s)), true);
  let late, codex;
  try {
    late = decide(payload, { ...env, FAKE_MODE: "slow" }, { deadlineMs: 500 });
    codex = JSON.parse(runCodexHook("verify", payload, { env: { ...env, FAKE_MODE: "slow" }, ws, verifyMs: 500 }));
  } finally {
    process.stderr.write = write;
  }
  check("checks that ran out of time allow the stop", late !== null && late.decision === undefined, JSON.stringify(late));
  check("...and tell the user the work is not verified", /ran out of time/.test(late?.systemMessage ?? "") && /not verified/.test(late?.systemMessage ?? "") && /ran out of time/.test(said.join("")), JSON.stringify([late, said]));

  check("...in Codex too, with nothing that blocks the stop", codex.systemMessage === late?.systemMessage && Object.keys(codex).length === 1, JSON.stringify(codex));
  const codexBlock = JSON.parse(runCodexHook("verify", payload, { env: { ...env, FAKE_MODE: "block" }, ws }));
  check("a block still reaches Codex as a block", codexBlock.decision === "block" && codexBlock.reason === "verify --quick failed" && !("systemMessage" in codexBlock), JSON.stringify(codexBlock));

  fs.rmSync(seen, { force: true });
  check("DODD_VERIFY_ON_STOP=0: off, the pack is not run", decide(payload, { ...env, DODD_VERIFY_ON_STOP: "0", FAKE_MODE: "block" }) === null && read() === null);

  fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), "packOverrides:\n  worktree-monitoring:\n    enabled: false\n");
  check("with the Worktrees pack off, the stop is allowed and the pack is not run", decide(payload, { ...env, FAKE_MODE: "block" }) === null && read() === null);
  fs.rmSync(path.join(ws, ".dodd"), { recursive: true, force: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\n");
  check("without the Worktrees pack, the stop is allowed", decide(payload, { ...env, FAKE_MODE: "block" }) === null && read() === null);
  check("outside any workspace, nothing runs", decide({ ...payload, cwd: tmp }, { ...env, DODD_HOME: "" }) === null);

  // The hook as Claude Code runs it.
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n  - ${JSON.stringify(path.join(pack, "modules"))}\n`);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env: { ...env, FAKE_MODE: "block" }, encoding: "utf8" });
  check("as a Claude Code hook: the block JSON on stdout, exit 0", r.status === 0 && JSON.parse(r.stdout || "{}").decision === "block", `${r.status} ${r.stdout} ${r.stderr}`);
  const bad = spawnSync(process.execPath, [HOOK], { input: "not json", env, encoding: "utf8" });
  check("as a hook: unreadable input is allowed and said", bad.status === 0 && bad.stdout === "" && /unreadable hook input, allowed/.test(bad.stderr), `${bad.status} ${bad.stderr}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`verify-hook shim: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
