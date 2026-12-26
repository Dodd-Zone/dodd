// @selftest slow
// The kept list of the knowledge updates (lib/data/kept-updates.ts), on a made-up workspace with the real service: it is used again only
// while everything it came from is the same, so Review never shows an update that was decided, edited or lost its file meanwhile.
//
//   node --import tsx scripts/kept-updates.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MACHINE_FILE } from "@dodd/core-lib/project-identity";
import { createProjectContextService } from "@dodd/project-context";
import { writeContext } from "../e2e/fixtures/project-context.mjs";
import { writeProjects } from "../e2e/fixtures/projects.mjs";
import { keepUpdates, keptUpdates } from "../lib/data/kept-updates";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-kept-updates-")));
const settle = () => new Promise((resolve) => setTimeout(resolve, 2_200));
const list = (open: boolean) => createProjectContextService({ workspaceRoot: root }).listAllUpdates({ limit: 500, open });
const keep = () => { const startedAt = Date.now(); return keepUpdates(root, "test", list(false), startedAt); };
let passed = 0;
const ok = (name: string) => { passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  try {
    writeProjects(root);
    await writeContext(root);
    keep();
    assert.equal(keptUpdates(root, "test"), undefined);
    ok("a list made from files that were written a moment ago is not kept");

    await settle();
    const first = keep();
    assert.ok(first.updates.length > 1);
    assert.deepEqual(keptUpdates(root, "test"), first);
    assert.equal(keptUpdates(root, "another"), undefined);
    keptUpdates(root, "test")!.updates.length = 0;
    assert.deepEqual(keptUpdates(root, "test"), first);
    ok("while nothing changes it is the same list, and a caller that changes its own copy changes nobody else's");

    const waits = first.updates.find((u) => u.status === "proposed")!, records = path.join(root, ".dodd", "knowledge-updates");
    /** `file` is written or taken away: the kept list may not be used after that. */
    const drops = async (what: string, change: () => void) => {
      await settle();
      keep();
      assert.ok(keptUpdates(root, "test"), `kept before: ${what}`);
      change();
      assert.equal(keptUpdates(root, "test"), undefined, what);
      ok(`not used any more: ${what}`);
    };
    const source = path.join(root, "content", waits.paths[0]!), text = fs.readFileSync(source);
    await drops("the source of an update was edited", () => fs.appendFileSync(source, "\nOne more line.\n"));
    await drops("the source of an update is gone", () => fs.rmSync(source));
    assert.notEqual(list(false).updates.find((u) => u.id === waits.id)!.status, "proposed");
    await drops("the source came back", () => fs.writeFileSync(source, text));
    await settle();
    const before = list(false);
    fs.rmSync(source);
    keepUpdates(root, "test", before, Date.now());
    assert.equal(keptUpdates(root, "test"), undefined);
    fs.writeFileSync(source, text);
    ok("a list whose source went away while it was made is not kept");
    // A session's summary has its project from the README over it.
    const over = path.join(root, "content", "research", "kept"), summary = path.join(over, "sessions", "2026-12-01-first", "summary.md");
    fs.mkdirSync(path.dirname(summary), { recursive: true });
    fs.writeFileSync(summary, "# First\n");
    fs.writeFileSync(path.join(over, "README.md"), "---\nproject: ATLAS\n---\n# Kept\n");
    await settle();
    keepUpdates(root, "test", { ...before, updates: before.updates.map((u) => (u.id === waits.id ? { ...u, paths: ["research/kept/sessions/2026-12-01-first/summary.md"] } : u)) }, Date.now());
    assert.ok(keptUpdates(root, "test"));
    fs.writeFileSync(path.join(over, "README.md"), "---\nproject: BEACON\n---\n# Kept\n");
    assert.equal(keptUpdates(root, "test"), undefined);
    ok("not used any more: the README that gives a session its project changed");
    await drops("a project file changed", () => fs.appendFileSync(path.join(root, "content", "projects", "atlas", "project.yaml"), "\n# a remark\n"));
    for (const file of ["project-context.yaml", "dodd.config.yaml", MACHINE_FILE, "content/tasks/settings.yaml"]) {
      await drops(`${file} changed`, () => fs.appendFileSync(path.join(root, file), "\n# a remark\n"));
    }
    await drops("the owner asked for changes", () => void createProjectContextService({ workspaceRoot: root }).askUpdateChanges({ project: waits.project, proposalId: waits.id, expected: waits.review!.digest, note: "Shorter, please." }));
    await drops("the update was declined", () => void createProjectContextService({ workspaceRoot: root }).declineUpdate({ project: waits.project, proposalId: waits.id, expected: waits.review!.digest }));

    await settle();
    fs.writeFileSync(path.join(records, "00000000-0000-4000-8000-000000000000.json"), "{");
    await settle();
    keep();
    assert.equal(keptUpdates(root, "test"), undefined);
    ok("a list with a record that can't be read is not kept: the right to read it can come back without a new date");
    fs.rmSync(path.join(records, "00000000-0000-4000-8000-000000000000.json"));

    await settle();
    keep();
    const now = Date.now;
    Date.now = () => now() + 601_000;
    try { assert.equal(keptUpdates(root, "test"), undefined); } finally { Date.now = now; }
    ok("after ten minutes it is made again, whatever the files say");
    console.log(`${passed} checks of the kept list passed`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
void main();
