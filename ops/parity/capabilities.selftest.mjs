import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HARNESSES, OS, KINDS, MAINTAINER_SKILLS, readCatalog, validateCatalog, catalogAllows, supportFor } from "./capabilities.mjs";
import { withDoddHooks } from "../scripts/codex-sync.mjs";
import { buildAgyPluginFiles } from "../scripts/lib/agy-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const catalog = readCatalog();
const result = validateCatalog(catalog, root);
assert.deepEqual(result.errors, []);
assert.deepEqual(new Set(result.source.map(r => r.kind)), new Set(KINDS));
// The catalog is kept sorted by ID (docs/capability-catalog.md) and enumeration
// returns the same order, so the declared order must match it exactly.
const declaredIds = catalog.capabilities.map(r => r.id);
assert.deepEqual(declaredIds, [...declaredIds].sort((a, b) => a < b ? -1 : Number(a > b)), "capabilities.json must be sorted by id");
assert.deepEqual(result.source.map(r => r.id), declaredIds);
function rejects(change, code) {
  const altered = structuredClone(catalog);
  change(altered);
  assert.ok(validateCatalog(altered, root).errors.some(issue => issue.code === code), code);
}
rejects(c => c.capabilities.push(c.capabilities[0]), "duplicate");
rejects(c => c.capabilities.shift(), "new-registration");
rejects(c => c.capabilities.push({ ...c.capabilities[0], id: "action:ghost" }), "missing-registration");
rejects(c => { c.capabilities[0].source = "wrong"; }, "source-path");
rejects(c => { c.evidence = "runtime"; }, "schema");
rejects(c => { delete c.profiles.shared.codex.windows; }, "invalid-support-pair");
rejects(c => { c.profiles.shared.codex.windows = "partial"; }, "invalid-support-pair");
rejects(c => { Object.values(c.exceptions)[0].workaround = " "; }, "reason-workaround");
rejects(c => { c.capabilities.find(r => r.kind === "hook").handlers = {}; }, "hook-registration");

assert.equal(supportFor(catalog, "mod:band", "codex", "windows").support, "missing");
assert.equal(supportFor(catalog, "skill:ship", "codex", "windows").support, "missing");
assert.equal(supportFor(catalog, "hook:precompact", "antigravity", "linux").support, "not-possible");
assert.equal(supportFor(catalog, "job-runner:claude", "antigravity", "macos").support, "missing");
assert.equal(catalogAllows(catalog, "action:sync", "codex", "freebsd"), false);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd parity & "));
try {
  const ws = path.join(temp, "workspace");
  fs.mkdirSync(ws);
  const codex = withDoddHooks({}, { core: root, ws }).hooks;
  const agyFiles = buildAgyPluginFiles({ coreRoot: root, workspace: ws }).files;
  const agy = JSON.parse(agyFiles.get("hooks.json")).hooks;
  for (const [host, hooks] of [["codex", codex], ["antigravity", agy]]) {
    const emitted = Object.values(hooks).flat().flatMap(group => group.hooks ?? [group])
      .map(cmd => /\s([\w-]+) --ws /.exec(cmd.command)?.[1]).sort();
    const declared = catalog.capabilities.filter(row => row.kind === "hook" && catalogAllows(catalog, row.id, host, process.platform))
      .map(row => row.id.slice(5)).sort();
    assert.deepEqual(emitted, declared, host);
  }
  for (const row of catalog.capabilities) {
    for (const host of HARNESSES) for (const os of OS) assert.ok(supportFor(catalog, row.id, host, os));
    const name = row.id.split(":")[1];
    const forMaintainers = row.source.startsWith(MAINTAINER_SKILLS); // this workspace doesn't enable their plugin
    if (row.kind === "skill") assert.equal(agyFiles.has("skills/" + name + "/SKILL.md"), !forMaintainers && catalogAllows(catalog, row.id, "antigravity", process.platform));
    if (row.kind === "agent") assert.equal(agyFiles.has("agents/" + name + ".md"), catalogAllows(catalog, row.id, "antigravity", process.platform));
  }
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
console.log("Capability source parity passed for " + result.declared + " registrations.");
