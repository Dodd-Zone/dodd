// @selftest react-server
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function main() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-page-"));
  try {
    process.env.DODD_HOME = workspace;
    const moduleDir = path.join(workspace, "sample-pack/modules/reviewer");
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "moduleRoots: [sample-pack/modules]\n");
    fs.writeFileSync(path.join(workspace, "sample-pack/dodd.pack.yaml"), "id: sample-pack\n");
    fs.writeFileSync(path.join(moduleDir, "dodd.module.yaml"), [
      "name: reviewer",
      "contributes:",
      "  pages:",
      "    - { id: reviews, label: Reviews, snapshot: true, today: true }",
      "    - { id: invalid, label: Invalid, sources: [github], snapshot: true }",
    ].join("\n"));

    const { listPacks, packNav } = await import("../lib/data/packs");
    const { readPackSnapshot } = await import("../lib/data/pack-snapshot");
    const pack = listPacks().find(p => p.id === "sample-pack");
    assert.ok(pack);
    assert.deepEqual(pack.pages.map(p => [p.id, p.today, p.sources]), [["reviews", true, []]]);
    assert.ok(packNav().some(p => p.pages.some(page => page.href === "/packs/sample-pack/reviews")));
    const read = () => readPackSnapshot("reviewer", "reviews");
    assert.equal(read().status, "empty");
    const dir = path.join(workspace, ".dodd/cache/pack-pages/reviewer");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "reviews.json");
    const snapshot = { html: "<p>Review queue</p>", summary: "Two reviews" };
    fs.writeFileSync(file, JSON.stringify(snapshot));
    assert.deepEqual(read(), { status: "ready", data: snapshot });
    fs.writeFileSync(file, "{");
    assert.equal(read().status, "error");
    console.log("Package snapshot discovery, navigation and cache states passed");
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
