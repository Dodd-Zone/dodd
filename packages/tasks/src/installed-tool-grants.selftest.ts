// Per-tool exposure grants for pack MCP tools (owner decisions Q36 and Q13): each tool has its own
// grant, bound to the pack's version, artifact and workspace; the store starts empty; a pack's
// task.get grant never exposes a tool.
//
//   node --import tsx src/installed-tool-grants.selftest.ts

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { moduleCandidates, moduleRootsOf } from "@dodd/core-lib/pack-commands";
import { currentInstalledToolGrant, installedTaskSubject, installedTaskWorkspace } from "./installed-actions.ts";
import { InstalledGrantStoreError, openInstalledTaskGrantStore } from "./installed-grants.ts";

const core = fileURLToPath(new URL("../../../", import.meta.url));
const code = (expected: string) => (e: unknown) => e instanceof InstalledGrantStoreError && e.code === expected;
const root = mkdtempSync(join(tmpdir(), "dodd tool grants "));
try {
  const packId = "fixture-tools";
  const packDir = join(root, "packs", packId);
  mkdirSync(join(packDir, "modules", "fixture"), { recursive: true });
  mkdirSync(join(root, "content"), { recursive: true });
  writeFileSync(join(packDir, "modules", "fixture", "dodd.module.yaml"), "name: fixture\n");
  writeFileSync(join(packDir, "dodd.pack.yaml"), JSON.stringify({
    schema: "dodd.pack/1", id: packId, version: "1.0.0", packApi: 1, host: { core: ">=0.50.0 <1.0.0" },
    contributions: [{ id: "echo", type: "tool", entry: "tools/echo.json", files: ["tools/handler.mjs"] }],
  }));
  mkdirSync(join(packDir, "tools"));
  writeFileSync(join(packDir, "tools", "echo.json"), "{}");
  writeFileSync(join(packDir, "tools", "handler.mjs"), "export {};\n");
  writeFileSync(join(root, "dodd.config.yaml"), `moduleRoots:\n  - ${JSON.stringify(join(packDir, "modules"))}\n`);
  const host = {
    workspaceRoot: root, coreRoot: core,
    coreVersion: JSON.parse(readFileSync(join(core, "package.json"), "utf8")).version as string,
    readCandidates: (ws: string) => moduleCandidates(moduleRootsOf(ws, core)),
  };
  const store = openInstalledTaskGrantStore(root);
  const exposed = (tool: string) => currentInstalledToolGrant(host, packId, tool, () => store.readToolGrant(packId, tool));

  // Q13: storage starts empty; nothing is exposed before an explicit grant.
  assert.deepEqual(store.toolSnapshot(), { revision: null, tools: [] });
  assert.equal(exposed("fx_echo"), false);
  mkdirSync(join(root, ".dodd"));
  const subject = installedTaskSubject(host, packId);
  assert.ok(subject, "active fixture pack");

  // A pack's task.get grant does not expose its tools.
  const task = store.write({ packId, grant: { ...subject, action: "task.get", projects: ["ORBIT"] }, ifRevision: null });
  assert.equal(exposed("fx_echo"), false, "task.get never exposes a tool");

  // One tool's grant exposes that tool only, and the two grant kinds share one revision.
  const granted = store.writeToolGrant({ packId, tool: "fx_echo", grant: { ...subject, tool: "fx_echo" }, ifRevision: task.revision });
  assert.equal(exposed("fx_echo"), true);
  assert.equal(exposed("fx_other"), false, "grants are per tool");
  assert.equal(currentInstalledToolGrant(host, packId, "fx_other", () => store.readToolGrant(packId, "fx_echo")), false, "another tool's grant");
  assert.equal(store.readGrant(packId)?.action, "task.get", "the task.get grant is kept");
  assert.equal(store.snapshot().revision, granted.revision);
  assert.throws(() => store.writeToolGrant({ packId, tool: "fx_other", grant: { ...subject, tool: "fx_other" }, ifRevision: task.revision }), code("conflict"));
  assert.throws(() => store.writeToolGrant({ packId, tool: "fx_other", grant: { ...subject, tool: "fx_echo" }, ifRevision: granted.revision }), code("invalid"));
  assert.throws(() => store.writeToolGrant({ packId, tool: "fx_other", grant: { ...subject, workspace: "0".repeat(64), tool: "fx_other" }, ifRevision: granted.revision }), code("invalid"));
  assert.throws(() => store.writeToolGrant({ packId, tool: "Bad-Name", grant: { ...subject, tool: "Bad-Name" }, ifRevision: granted.revision }), code("invalid"));

  // A task.get change keeps tool grants; the grants survive a reopen.
  const narrowed = store.write({ packId, grant: { ...subject, action: "task.get", projects: ["ORBIT", "ATLAS"] }, ifRevision: granted.revision });
  assert.deepEqual(openInstalledTaskGrantStore(root).toolSnapshot(), { revision: narrowed.revision, tools: granted.tools });

  // Gate and identity: off or changed bytes void the grant without touching it.
  const machine = join(root, ".dodd", "machine.yaml");
  writeFileSync(machine, `packOverrides:\n  ${packId}: { enabled: false }\n`);
  assert.equal(exposed("fx_echo"), false, "disabled pack");
  rmSync(machine);
  const handler = join(packDir, "tools", "handler.mjs");
  appendFileSync(handler, "// upgraded\n");
  assert.equal(exposed("fx_echo"), false, "changed bytes");
  writeFileSync(handler, "export {};\n");
  assert.equal(exposed("fx_echo"), true, "the granted bytes again");

  // Revoke hides the tool; revoking an absent grant changes nothing.
  const revoked = store.writeToolGrant({ packId, tool: "fx_echo", grant: null, ifRevision: narrowed.revision });
  assert.deepEqual(revoked.tools, []);
  assert.equal(exposed("fx_echo"), false);
  assert.equal(store.writeToolGrant({ packId, tool: "fx_echo", grant: null, ifRevision: revoked.revision }).revision, revoked.revision);
  assert.equal(store.readGrant(packId)?.projects.length, 2, "revoking a tool keeps task.get");
  assert.ok(!JSON.parse(readFileSync(join(root, ".dodd", "pack-grants.json"), "utf8")).tools, "an empty tool list is not written");
  // A bad tool entry voids only itself; task.get and the other tool grants keep working.
  const key = installedTaskWorkspace(root).key;
  const task0 = { ...subject, action: "task.get", projects: ["ORBIT"] };
  const { workspace: _w, ...bare } = subject;
  const entry = (tool: string) => ({ ...bare, tool });
  const raw = (tools: unknown[] | undefined) => {
    const { workspace: _x, ...t } = task0;
    const doc = { version: 1, workspace: key, changeId: randomUUID(), grants: [t], ...(tools !== undefined ? { tools } : {}) };
    const file = join(root, ".dodd", "pack-grants.json");
    rmSync(file, { force: true });
    writeFileSync(file, JSON.stringify(doc) + "\n", { mode: 0o600 });
    return openInstalledTaskGrantStore(root);
  };
  let fresh = raw([]);
  assert.deepEqual([fresh.readGrant(packId)?.projects, fresh.toolSnapshot().tools], [["ORBIT"], []], "an empty tools list reads as no tool grants");
  fresh = raw([entry("fx_echo"), { ...entry("fx_bad"), artifact: "corrupt" }, { nonsense: true }]);
  assert.equal(fresh.readGrant(packId)?.action, "task.get", "a corrupt tool entry leaves task.get");
  assert.deepEqual(fresh.toolSnapshot().tools.map((t) => t.tool), ["fx_echo"], "only the valid tool entry counts");
  for (const notAList of [{}, null, "fx_echo"]) {
    fresh = raw(notAList as unknown as unknown[]);
    assert.deepEqual([fresh.readGrant(packId)?.action, fresh.toolSnapshot().tools], ["task.get", []], `a tools field of ${JSON.stringify(notAList)} leaves task.get`);
  }
  fresh = raw([entry("fx_echo"), entry("fx_echo"), entry("fx_other")]);
  assert.deepEqual(fresh.toolSnapshot().tools.map((t) => t.tool), ["fx_other"], "a repeated pack/tool pair grants nothing");
  fresh = raw(Array.from({ length: 257 }, (_, i) => entry(`fx_t${i}`)));
  assert.deepEqual([fresh.toolSnapshot().tools.length, fresh.readGrant(packId)?.action], [0, "task.get"], "over 256 entries void the tool grants, not task.get");
  const cleaned = fresh.writeToolGrant({ packId, tool: "fx_echo", grant: { ...subject, tool: "fx_echo" }, ifRevision: fresh.snapshot().revision });
  assert.deepEqual(cleaned.tools.map((t) => t.tool), ["fx_echo"], "the next write keeps only valid entries");
  console.log("Per-tool grants passed: empty start, per-tool scope, task.get separation, shared revision, gate and identity, revoke, bad entries isolated.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
