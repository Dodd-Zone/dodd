// `dodd pack-grant` through the real entry (ops/scripts/dodd.mjs) on a disposable workspace with one
// installed pack: preview writes nothing, --yes applies against the previewed revision, list shows
// current and stale grants, revoke works with the pack gone.
//
//   node --import tsx src/pack-grant-cli.selftest.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openInstalledTaskGrantStore } from "./installed-grants.ts";
import { runCli } from "./pack-grant-cli.ts";

const core = fileURLToPath(new URL("../../../", import.meta.url));
const ws = mkdtempSync(join(tmpdir(), "dodd pack grant "));
const env: NodeJS.ProcessEnv = { ...process.env, DODD_NO_BROWSER: "1" };
delete env.DODD_HOME;
const spawnDoddAt = (root: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [join(core, "ops", "scripts", "dodd.mjs"), "pack-grant", "--ws", root, ...args], { env, encoding: "utf8", windowsHide: true });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const spawnDodd = (...args: string[]) => spawnDoddAt(ws, ...args);
const doddAt = (root: string, ...args: string[]) => runCli(args, root);
const dodd = (...args: string[]) => doddAt(ws, ...args);
const other = mkdtempSync(join(tmpdir(), "dodd pack grant other "));
const grantFile = join(ws, ".dodd", "pack-grants.json");
const HANDLER = "process.stdout.write('{}');\n";
try {
  mkdirSync(join(ws, "content"), { recursive: true });
  mkdirSync(join(ws, ".dodd"), { recursive: true });
  const dir = join(ws, "packs", "fx");
  mkdirSync(join(dir, "modules", "fx-mod"), { recursive: true });
  mkdirSync(join(dir, "tools"), { recursive: true });
  writeFileSync(join(dir, "modules", "fx-mod", "dodd.module.yaml"), "name: fx-mod\n");
  writeFileSync(join(dir, "tools", "handler.mjs"), HANDLER);
  const tool = (name: string, extra = {}) => JSON.stringify({ schema: "dodd.tool/1", name, description: `The ${name} fixture.`, inputSchema: { type: "object" }, grants: ["task.get"], handler: "tools/handler.mjs", ...extra });
  writeFileSync(join(dir, "tools", "echo.json"), tool("fx_echo"));
  writeFileSync(join(dir, "tools", "wipe.json"), tool("fx_wipe", { annotations: { destructiveHint: true } }));
  writeFileSync(join(dir, "tools", "calm.json"), tool("fx_calm"));
  writeFileSync(join(dir, "tools", "land.json"), tool("wt_land"));
  writeFileSync(join(dir, "dodd.pack.yaml"), ["schema: dodd.pack/1", "id: fx", "version: 1.0.0", "packApi: 1", "host:", '  core: ">=0.41.0 <1.0.0"', "contributions:",
    "  - { id: echo, type: tool, entry: tools/echo.json, files: [tools/] }",
    "  - { id: wipe, type: tool, entry: tools/wipe.json, files: [tools/] }",
    "  - { id: calm, type: tool, entry: tools/calm.json, files: [tools/] }",
    "  - { id: land, type: tool, entry: tools/land.json, files: [tools/] }", ""].join("\n"));
  const config = `moduleRoots:\n  - ${JSON.stringify(join(dir, "modules"))}\n`;
  writeFileSync(join(ws, "dodd.config.yaml"), config);
  const list = () => JSON.parse(dodd("list", "--json").out);
  const grantOf = (name: string) => list().packs[0].tools.find((t: { name: string }) => t.name === name).grant;

  const tokenOf = (out: string) => /^  dodd pack-grant .* --yes --confirm ([0-9a-f]+)$/m.exec(out)?.[1];
  /** Preview, then apply with the token the preview printed. */
  const confirm = (...args: string[]) => {
    const token = tokenOf(dodd(...args).out);
    assert.ok(token, `a preview of ${args.join(" ")} prints its apply command`);
    return dodd(...args, "--yes", "--confirm", token!);
  };
  const bytes = () => (existsSync(grantFile) ? readFileSync(grantFile) : null);

  assert.deepEqual(JSON.parse(spawnDodd("list", "--json").out).packs[0].tools.map((t: { name: string; grant: string }) => [t.name, t.grant]).sort(), [["fx_calm", "none"], ["fx_echo", "none"], ["wt_land", "none"], ["fx_wipe", "none"]].sort());
  const preview = spawnDodd("tool", "fx", "fx_echo");
  assert.equal(preview.code, 0);
  assert.match(preview.out, /preview: expose MCP tool fx_echo of fx 1\.0\.0[\s\S]*needs the pack's task\.get grant \(not granted yet\)[\s\S]*Nothing written/);
  assert.match(preview.out, /\n  dodd pack-grant --ws "[^"]+" tool fx fx_echo --yes --confirm [0-9a-f]{24}\n$/, "the command stands on its own line, with nothing after the token");
  assert.equal(existsSync(grantFile), false, "a preview writes nothing");
  assert.equal(spawnDodd("tool", "fx", "fx_echo", "--yes").code, 2, "--yes needs the preview's token");
  assert.equal(dodd("tool", "fx", "fx_echo", "--yes", "--confirm", "0".repeat(24)).code, 1, "a wrong token is refused");
  assert.equal(existsSync(grantFile), false, "a refused apply writes nothing");
  assert.ok(preview.out.includes(`  dodd pack-grant --ws "${ws}" tool fx fx_echo --yes --confirm `), "the apply command names its workspace");

  // A token binds its workspace. The other workspace shares the pack folder and has no grants either,
  // so only the workspace differs, yet the token is refused there and nothing is written.
  mkdirSync(join(other, "content"), { recursive: true });
  mkdirSync(join(other, ".dodd"), { recursive: true });
  writeFileSync(join(other, "dodd.config.yaml"), config);
  const tokenA = tokenOf(preview.out)!;
  assert.notEqual(tokenOf(doddAt(other, "tool", "fx", "fx_echo").out), tokenA, "each workspace previews its own token");
  assert.equal(doddAt(other, "tool", "fx", "fx_echo", "--yes", "--confirm", tokenA).code, 1, "a token from another workspace is refused");
  assert.equal(existsSync(join(other, ".dodd", "pack-grants.json")), false);
  assert.equal(spawnDodd("tool", "fx", "fx_echo", "--yes", "--confirm", tokenA).code, 0, "the shown token applies");
  assert.equal(grantOf("fx_echo"), "current");
  assert.equal(grantOf("fx_wipe"), "none", "one tool's grant leaves the others ungranted");
  assert.match(dodd("tool", "fx", "fx_wipe").out, /a DESTRUCTIVE tool/);

  // The token binds what the preview showed: the grant file, the artifact and the descriptor.
  const before = bytes();
  const staleFile = tokenOf(dodd("task", "fx", "--projects", "ORBIT").out)!;
  assert.equal(confirm("tool", "fx", "fx_wipe").code, 0);
  const afterWipe = bytes();
  const staleRev = dodd("task", "fx", "--projects", "ORBIT", "--yes", "--confirm", staleFile);
  assert.equal(staleRev.code, 1);
  assert.match(staleRev.err, /changed since the preview/);
  assert.deepEqual(bytes(), afterWipe, "a refused apply writes nothing");
  assert.notDeepEqual(before, afterWipe);
  const handler = join(dir, "tools", "handler.mjs");
  const calm = tokenOf(dodd("tool", "fx", "fx_calm").out)!;
  writeFileSync(handler, "process.stdout.write('{\"swapped\":true}');\n");
  assert.equal(dodd("tool", "fx", "fx_calm", "--yes", "--confirm", calm).code, 1, "an artifact swapped after the preview is refused");
  writeFileSync(handler, HANDLER);
  const calm2 = tokenOf(dodd("tool", "fx", "fx_calm").out)!;
  writeFileSync(join(dir, "tools", "calm.json"), tool("fx_calm", { annotations: { destructiveHint: true } }));
  assert.equal(dodd("tool", "fx", "fx_calm", "--yes", "--confirm", calm2).code, 1, "a tool made destructive after the preview is refused");
  assert.equal(grantOf("fx_calm"), "none");
  assert.deepEqual(bytes(), afterWipe);

  const orbitOnly = tokenOf(dodd("task", "fx", "--projects", "ORBIT").out)!;
  assert.equal(dodd("task", "fx", "--projects", "ORBIT,ATLAS", "--yes", "--confirm", orbitOnly).code, 1, "a token for other projects is refused");
  const twice = dodd("task", "fx", "--projects", "ORBIT,ORBIT");
  assert.equal(twice.code, 1);
  assert.match(twice.err, /"ORBIT" is listed twice/);
  const bare = dodd("tool", "fx", "fx_echo", "--yes", "--confirm");
  assert.equal(bare.code, 2);
  assert.match(bare.err, /--confirm needs a value/);
  assert.equal(confirm("task", "fx", "--projects", "ORBIT,ATLAS").code, 0);
  assert.deepEqual(list().packs[0].task_get, { projects: ["ATLAS", "ORBIT"], state: "current" });
  const badKey = dodd("task", "fx", "--projects", "orbit;rm");
  assert.equal(badKey.code, 1);
  assert.match(badKey.err, /"orbit;rm" is not a project key/);
  const off = dodd("tool", "fx", "wt_land");
  assert.equal(off.code, 1, "an off tool cannot be granted");
  assert.match(off.err, /tool wt_land is off \(reserved-name\)/);
  assert.equal(dodd("tool", "fx", "fx_nope").code, 1, "an undeclared tool is refused");
  assert.equal(dodd("task", "fx").code, 2, "task needs --projects");

  // A changed covered file voids the grants: list says stale.
  appendFileSync(handler, "// changed\n");
  assert.equal(grantOf("fx_echo"), "stale");
  assert.equal(list().packs[0].task_get.state, "stale");

  // Revoke works with the pack gone; revoking nothing writes nothing.
  writeFileSync(join(ws, "dodd.config.yaml"), "{}\n");
  assert.equal(list().packs[0].installed, "not active");
  assert.equal(dodd("tool", "fx", "fx_echo").code, 1, "nothing to grant without the pack");
  assert.equal(confirm("revoke-tool", "fx", "fx_echo").code, 0);
  assert.equal(confirm("revoke-task", "fx").code, 0);
  const untouched = bytes();
  const none = dodd("revoke-tool", "fx", "fx_echo");
  assert.match(none.out, /nothing to revoke/);
  assert.deepEqual(bytes(), untouched, "revoking nothing writes nothing");
  const left = openInstalledTaskGrantStore(ws);
  assert.deepEqual(left.toolSnapshot().tools.map((t) => t.tool), ["fx_wipe"]);
  assert.deepEqual(left.snapshot().grants, []);
  console.log("dodd pack-grant passed: preview token bound to file, artifact and descriptor; per-tool grants, stale state, off tools, bad keys and revoke without the pack.");
} finally {
  rmSync(other, { recursive: true, force: true });
  rmSync(ws, { recursive: true, force: true });
}
