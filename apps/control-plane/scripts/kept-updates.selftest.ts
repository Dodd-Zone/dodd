// @selftest slow
// The kept list of the knowledge updates (lib/data/kept-updates.ts), on a made-up workspace with the real service: it is used again only
// while everything it came from is the same, so Review never shows an update that was decided, edited or lost its file meanwhile.
//
//   node --import tsx scripts/kept-updates.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createProjectContextService } from "@dodd/project-context";
import { writeContext } from "../e2e/fixtures/project-context.mjs";
import { writeProjects } from "../e2e/fixtures/projects.mjs";
import { keepUpdates, keptUpdates } from "../lib/data/kept-updates";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-kept-updates-")));
const settle = () => new Promise((resolve) => setTimeout(resolve, 2_200));
const list = (open: boolean) => createProjectContextService({ workspaceRoot: root }).listAllUpdates({ limit: 500, open });
const keep = () => keepUpdates(root, "test", list(false), Date.now());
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
    await drops("a project file changed", () => fs.appendFileSync(path.join(root, "content", "projects", "atlas", "project.yaml"), "\n# a remark\n"));
    await drops("the list of sources changed", () => fs.appendFileSync(path.join(root, "project-context.yaml"), "\n# a remark\n"));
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
