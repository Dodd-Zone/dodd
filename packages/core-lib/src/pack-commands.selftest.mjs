// Selftest for pack commands (the `command` contribution) and the core CLI shim:
//   node packages/core-lib/src/pack-commands.selftest.mjs
// Invented packs in temporary workspaces; the real workspace is never read.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePackManifest } from "./pack-host.mjs";
import { listPackCommands, resolvePackCommand, runPackCommand } from "./pack-commands.mjs";
import { packCommandMain } from "../../../ops/scripts/lib/pack-command-shim.mjs";

const CORE = fileURLToPath(new URL("../../../", import.meta.url));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  else console.error(`FAIL ${name}${detail ? `: ${String(detail).slice(0, 600)}` : ""}`);
}

// A command script that reports what it was given.
const ECHO = `const fs = require("node:fs");
const out = { args: process.argv.slice(2), core: process.env.DODD_CORE_ROOT, ws: process.env.DODD_WORKSPACE_ROOT, home: process.env.DODD_HOME, pack: process.env.DODD_PACK_ROOT };
if (process.env.FX_OUT) fs.writeFileSync(process.env.FX_OUT, JSON.stringify(out));
process.exit(Number(process.argv[2] === "exit" ? process.argv[3] : 0));
`;

/** A workspace with packs: [{ id, commands: [[name, entry]], extra }]. */
function workspace(packs, { overrides = null } = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-commands-"));
  const roots = [];
  for (const p of packs) {
    const dir = path.join(ws, "packs", p.id);
    fs.mkdirSync(path.join(dir, "modules", `${p.id}-mod`), { recursive: true });
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    fs.writeFileSync(path.join(dir, "modules", `${p.id}-mod`, "dodd.module.yaml"), `name: ${p.id}-mod\n`);
    fs.writeFileSync(path.join(dir, "bin", "echo.cjs"), ECHO);
    const lines = (p.commands ?? []).map(([name, entry, needs]) => `  - { id: ${name}, type: command, entry: ${entry}${needs ? `, needs: [${needs}]` : ""} }`);
    fs.writeFileSync(path.join(dir, "dodd.pack.yaml"), p.manifest ?? [
      "schema: dodd.pack/1", `id: ${p.id}`, "version: 1.0.0", "packApi: 1", "host:", `  core: "${p.core ?? ">=0.41.0 <1.0.0"}"`,
      ...(p.optional ? ["dependencies:", "  optional:", `    ${p.optional}: ">=1.0.0 <2.0.0"`] : []),
      "contributions:", ...lines, "",
    ].join("\n"));
    roots.push(path.join(dir, "modules"));
  }
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n${roots.map((r) => `  - ${JSON.stringify(r)}`).join("\n")}\n`);
  if (overrides) {
    fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
    fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), overrides);
  }
  return { ws, cleanup: () => fs.rmSync(ws, { recursive: true, force: true }) };
}
const opts = (ws) => ({ workspaceRoot: ws, coreRoot: CORE });

// ---- manifest
{
  const ok = parsePackManifest("schema: dodd.pack/1\nid: fx-tools\nversion: 1.0.0\npackApi: 1\nhost: { core: \">=0.41.0 <1.0.0\" }\ncontributions:\n  - { id: fx-echo, type: command, entry: bin/echo.cjs }\n");
  check("manifest: a command contribution is valid", ok.ok, JSON.stringify(ok.errors));
  const bare = parsePackManifest("schema: dodd.pack/1\nid: fx-tools\nversion: 1.0.0\npackApi: 1\nhost: { core: \">=0.41.0 <1.0.0\" }\ncontributions:\n  - { id: fx-echo, type: command }\n");
  check("manifest: a command without entry is refused", !bare.ok && bare.errors.some((e) => e.path.endsWith(".entry") && e.code === "missing"), JSON.stringify(bare.errors));
  const out = parsePackManifest("schema: dodd.pack/1\nid: fx-tools\nversion: 1.0.0\npackApi: 1\nhost: { core: \">=0.41.0 <1.0.0\" }\ncontributions:\n  - { id: fx-echo, type: command, entry: ../echo.cjs }\n");
  check("manifest: a command entry outside the pack is refused", !out.ok && out.errors.some((e) => e.code === "unsafe-path"), JSON.stringify(out.errors));
}

// ---- active command runs with the pack environment
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/echo.cjs"]] }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("active: resolves", r.ok && r.command.pack === "fx-tools", JSON.stringify(r));
    const outFile = path.join(ws, "out.json");
    const code = r.ok ? runPackCommand(r.command, ["exit", "7", "--flag"], { ...opts(ws), env: { ...process.env, FX_OUT: outFile }, stdio: "pipe" }) : null;
    const seen = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : { args: [] };
    check("active: arguments pass through and the exit code returns", code === 7 && seen.args.join(" ") === "exit 7 --flag", `${code} ${seen.args}`);
    check("active: DODD_CORE_ROOT, DODD_WORKSPACE_ROOT, DODD_HOME and DODD_PACK_ROOT are set",
      !!seen.core && !!seen.pack && path.resolve(seen.core) === path.resolve(CORE) && seen.ws === ws && seen.home === ws && path.resolve(seen.pack) === path.join(ws, "packs", "fx-tools"), JSON.stringify(seen));
    const none = resolvePackCommand({ name: "fx-other", ...opts(ws) });
    check("not declared: not-installed", !none.ok && none.code === "not-installed" && none.declared === false, JSON.stringify(none));
  } finally {
    cleanup();
  }
}

// ---- off: disabled by the owner, incompatible, optional dependency missing, entry missing
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/echo.cjs"]] }], { overrides: "packOverrides:\n  fx-tools:\n    enabled: false\n" });
  try {
    const r = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("disabled pack: no command", !r.ok && r.code === "off" && r.declared && /turned off/.test(r.message), JSON.stringify(r));
  } finally {
    cleanup();
  }
}
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", core: ">=9.0.0 <10.0.0", commands: [["fx-echo", "bin/echo.cjs"]] }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("incompatible pack: no command", !r.ok && r.code === "off", JSON.stringify(r));
  } finally {
    cleanup();
  }
}
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", optional: "fx-extra", commands: [["fx-echo", "bin/echo.cjs", "fx-extra"], ["fx-plain", "bin/echo.cjs"]] }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("optional dependency missing: that command is off", !r.ok && r.code === "off" && /missing-optional-dependency|fx-extra/.test(r.message), JSON.stringify(r));
    check("…and the pack's other command still runs", resolvePackCommand({ name: "fx-plain", ...opts(ws) }).ok);
  } finally {
    cleanup();
  }
}
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/gone.cjs"]] }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("entry file missing: off with the reason", !r.ok && r.code === "off" && /no runnable file/.test(r.message), JSON.stringify(r));
  } finally {
    cleanup();
  }
}
// ---- two active packs, one name
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/echo.cjs"]] }, { id: "fx-more", commands: [["fx-echo", "bin/echo.cjs"]] }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("two active packs declare one name: conflict, neither runs", !r.ok && r.code === "conflict" && /fx-tools/.test(r.message) && /fx-more/.test(r.message), JSON.stringify(r));
    check("list shows both", listPackCommands(opts(ws)).commands.filter((c) => c.name === "fx-echo").length === 2);
  } finally {
    cleanup();
  }
}

// ---- the shim: pack command or refusal; there is no fallback to a core copy
{
  const said = [];
  const say = (s) => said.push(s);
  const on = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/echo.cjs"]] }]);
  const code = await packCommandMain("fx-echo", ["exit", "3", "--home", on.ws], { missing: "the fixture pack is not installed or is off", core: CORE, say });
  check("shim: an active pack's command runs and its exit code returns", code === 3, `${code}`);
  on.cleanup();

  const off = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/echo.cjs"]] }], { overrides: "packOverrides:\n  fx-tools:\n    enabled: false\n" });
  const offCode = await packCommandMain("fx-echo", ["--home", off.ws], { missing: "the fixture pack is not installed or is off", core: CORE, say });
  check("shim: a pack that is off refuses with exit 2", offCode === 2 && /^dodd fx-echo: the fixture pack is not installed or is off \(/.test(said[0] ?? ""), `${offCode} ${said}`);
  off.cleanup();

  const empty = workspace([]);
  said.length = 0;
  const none = await packCommandMain("fx-echo", ["--home", empty.ws], { missing: "the fixture pack is not installed or is off", core: CORE, say });
  check("shim: no pack: refusal, exit 2", none === 2 && /not installed or is off \(no installed pack provides the command 'fx-echo'\)/.test(said[0] ?? ""), `${none} ${said}`);
  empty.cleanup();
}

// ---- one pack only: a name another pack declares is never run; a damaged folder of the pack is off
{
  const { ws, cleanup } = workspace([{ id: "fx-tools", commands: [["fx-echo", "bin/echo.cjs"]] }, { id: "fx-other", commands: [["fx-echo", "bin/echo.cjs"]] }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", pack: "fx-tools", ...opts(ws) });
    check("pack option: only the named pack's command resolves (no conflict with another pack)", r.ok && r.command.pack === "fx-tools", JSON.stringify(r));
    const other = resolvePackCommand({ name: "fx-echo", pack: "fx-missing", ...opts(ws) });
    check("pack option: another pack's command of that name is refused, not run", !other.ok && other.code === "not-installed" && /fx-tools.*also declares 'fx-echo', which only pack 'fx-missing' may provide/.test(other.message), JSON.stringify(other));
  } finally {
    cleanup();
  }
}
{
  const damaged = "schema: dodd.pack/1\nid: fx-tools\nversion: 1.0.0\nhost: oops\n";
  const { ws, cleanup } = workspace([{ id: "fx-tools", manifest: damaged }]);
  try {
    const r = resolvePackCommand({ name: "fx-echo", pack: "fx-tools", ...opts(ws) });
    check("pack option: the pack's folder with a damaged manifest is declared and off", !r.ok && r.code === "off" && r.declared && /pack 'fx-tools' is installed but held: .*invalid/.test(r.message), JSON.stringify(r));
    const any = resolvePackCommand({ name: "fx-echo", ...opts(ws) });
    check("without the pack option a damaged pack declares nothing", !any.ok && any.code === "not-installed" && !any.declared, JSON.stringify(any));
  } finally {
    cleanup();
  }
}

// ---- dodd wt: only the Worktrees pack (worktree-monitoring) may provide it
const wtRun = (ws, args, extra = {}) => spawnSync(process.execPath, [path.join(CORE, "ops", "scripts", "wt.mjs"), ...args], { env: { ...process.env, DODD_HOME: ws, ...extra }, encoding: "utf8" });
{
  const off = workspace([{ id: "worktree-monitoring", commands: [["wt", "bin/echo.cjs"]] }], { overrides: "packOverrides:\n  worktree-monitoring:\n    enabled: false\n" });
  try {
    const r = wtRun(off.ws, ["list"]);
    check("wt.mjs: pack off -> 'the Worktrees pack is not installed or is off', exit 2", r.status === 2 && /^dodd wt: the Worktrees pack is not installed or is off \(/.test(r.stderr), `${r.status} ${r.stderr}${r.stdout}`);
  } finally {
    off.cleanup();
  }
  const on = workspace([{ id: "worktree-monitoring", commands: [["wt", "bin/echo.cjs"]] }]);
  try {
    const outFile = path.join(on.ws, "out.json");
    const r = wtRun(on.ws, ["list", "--json"], { FX_OUT: outFile });
    const seen = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : null;
    check("wt.mjs: the Worktrees pack's `wt` command runs with the arguments", r.status === 0 && seen?.args.join(" ") === "list --json", `${r.status} ${r.stderr}`);
  } finally {
    on.cleanup();
  }
  const foreign = workspace([{ id: "fx-tools", commands: [["wt", "bin/echo.cjs"]] }]);
  try {
    const outFile = path.join(foreign.ws, "out.json");
    const r = wtRun(foreign.ws, ["help"], { FX_OUT: outFile });
    check("wt.mjs: another pack's `wt` is never run; without the Worktrees pack, exit 2", !fs.existsSync(outFile) && r.status === 2 && /^dodd wt: the Worktrees pack is not installed or is off \(no installed pack provides the command 'wt'; pack 'fx-tools' also declares 'wt'/.test(r.stderr), `${r.status} ${r.stderr}${r.stdout.slice(0, 200)}`);
  } finally {
    foreign.cleanup();
  }
  const damaged = workspace([{ id: "worktree-monitoring", manifest: "schema: dodd.pack/1\nid: worktree-monitoring\nhost: oops\n" }]);
  try {
    const r = wtRun(damaged.ws, ["help"]);
    check("wt.mjs: a Worktrees pack with a damaged manifest is off, with the reason", r.status === 2 && /^dodd wt: the Worktrees pack is not installed or is off \(pack 'worktree-monitoring' is installed but held: /.test(r.stderr) && !/worktrees of profiled repos/.test(r.stdout), `${r.status} ${r.stderr}${r.stdout.slice(0, 200)}`);
  } finally {
    damaged.cleanup();
  }
}

console.log(`pack-commands: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
