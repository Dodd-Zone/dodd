import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { createProjectContextService, ProjectContextError, RULE_FILE } from "./index.ts";
import { takeUpdateLock } from "./update-lock.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-update-"));
let count = 0;
const test = (name: string, run: () => void) => { run(); console.log(`OK ${++count}: ${name}`); };
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function fixture() {
  const root = path.join(tmp, randomUUID()); fs.mkdirSync(root);
  const put = (rel: string, text: string) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  const file = put("content/projects/atlas/README.md", "# Notes\nOriginal guidance.\n");
  put("content/projects/beacon/README.md", "Other project private content.");
  const registry = { version: 1, sources: [{ id: "atlas", path: "projects/atlas/README.md", owner: "AA" }, { id: "beacon", path: "projects/beacon/README.md", owner: "BB" }] };
  const save = () => put("project-context.yaml", stringify(registry)); save();
  const service = createProjectContextService({ workspaceRoot: root });
  const propose = () => service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(file, "utf8")), text: "# Notes\nReviewed guidance.\n", reason: "Clarify the documented procedure." });
  return { root, file, put, registry, save, service, propose };
}
function fails(run: () => unknown, code: string) { assert.throws(run, (e: unknown) => e instanceof ProjectContextError && e.code === code); }
function relatedFixture() {
  const f = fixture();
  const second = f.put("content/projects/atlas/method.md", "Original method.\n");
  f.registry.sources.push({ id: "atlas-method", path: "projects/atlas/method.md", owner: "AA" });
  f.save();
  const files = [
    { sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "Revised guide.\n" },
    { sourceId: "atlas-method", expectedDigest: hash(fs.readFileSync(second, "utf8")), text: "Revised method.\n" },
  ];
  const proposal = f.service.proposeRelatedUpdate({ project: "AA", files, reason: "Keep the guide and its method in sync." });
  const scope = { project: "AA", proposalId: proposal.id };
  return { ...f, second, files, proposal, scope,
    receipt: path.join(f.root, ".dodd", "knowledge-updates", proposal.id + ".receipt.json"),
    approve: (reviewedDigest = proposal.revisionSetDigest) => f.service.applyRelatedUpdate({ ...scope, reviewedDigest, confirmed: true }),
    review: () => f.service.getUpdate(scope) };
}
try {
  test("related review lists the exact diff for every file and only applies its full revision once", () => {
    const f = relatedFixture();
    const review = f.review();
    assert("files" in review);
    assert.deepEqual(review.files.map((file) => file.diff.added), ["Revised guide.", "Revised method."]);
    assert.equal(f.service.listUpdates(f.scope).updates[0]?.id, f.proposal.id);
    fails(() => f.approve(hash(f.files[0].text)), "update_conflict");
    assert(!fs.existsSync(f.receipt));
    assert.equal(f.approve().alreadyApplied, false);
    assert.deepEqual([f.file, f.second].map((file) => fs.readFileSync(file, "utf8")), f.files.map((file) => file.text));
    fs.writeFileSync(f.second, "Later change");
    assert.equal(f.approve().alreadyApplied, true);
    assert.equal(fs.readFileSync(f.second, "utf8"), "Later change");
    const applied = f.review();
    assert("files" in applied);
    // The receipt recorded both files as applied; the second was edited since.
    assert.deepEqual(applied.files.map((file) => file.outcome), ["applied", "conflict"]);
    assert.equal(applied.status, "applied");
    fails(() => f.service.proposeRelatedRestore({ ...f.scope, expectedDigest: applied.revisionSetDigest, reason: "Restore with a stale revision set." }), "update_conflict");
    const restore = f.service.proposeRelatedRestore({ ...f.scope, expectedDigest: applied.currentRevisionSetDigest, reason: "Restore both original sources." });
    assert("files" in restore);
    assert.notEqual(restore.id, f.proposal.id);
    assert.equal(fs.readFileSync(f.second, "utf8"), "Later change");
    f.service.applyRelatedUpdate({ project: "AA", proposalId: restore.id, reviewedDigest: restore.revisionSetDigest, confirmed: true });
    assert.equal(fs.readFileSync(f.second, "utf8"), "Original method.\n");
  });
  test("an edit of a later file while an earlier one is written stays, and the set is interrupted", () => {
    const f = relatedFixture(), rename = fs.renameSync, first = fs.realpathSync(f.file);
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { rename(from, to); if (to === first) fs.writeFileSync(f.second, "Edited meanwhile."); }) as typeof fs.renameSync;
    syncBuiltinESMExports();
    try { fails(() => f.approve(), "update_conflict"); } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
    assert.equal(fs.readFileSync(f.second, "utf8"), "Edited meanwhile.");
    assert.equal(fs.readFileSync(f.file, "utf8"), f.files[0].text);
    const review = f.review();
    assert("files" in review);
    assert.equal(review.status, "interrupted");
    assert.deepEqual(review.files.map((file) => file.outcome), ["applied", "conflict"]);
    assert.equal(f.service.reconcileUpdate(f.scope).status, "needs_decision");
  });
  test("a stale member leaves all sources and receipt unchanged", () => {
    const f = relatedFixture();
    fs.writeFileSync(f.second, "Concurrent edit");
    fails(() => f.approve(), "update_conflict");
    assert.equal(hash(fs.readFileSync(f.file, "utf8")), f.files[0].expectedDigest);
    assert.equal(fs.readFileSync(f.second, "utf8"), "Concurrent edit");
    assert(!fs.existsSync(f.receipt));
    assert.equal(f.service.listUpdates(f.scope).updates[0]?.status, "conflict");
  });
  test("interrupted apply preserves actual per-file outcomes and requires reconciliation", () => {
    const f = relatedFixture();
    fs.writeFileSync(f.file, f.files[0].text);
    fs.writeFileSync(f.receipt, JSON.stringify({ status: "intent", revisionSetDigest: f.proposal.revisionSetDigest, files: f.files.map((file, index) => ({ path: index === 0 ? "projects/atlas/README.md" : "projects/atlas/method.md", nextDigest: hash(file.text), outcome: index === 0 ? "applied" : "pending" })) }));
    const review = f.review();
    assert("files" in review);
    assert.equal(review.status, "interrupted");
    assert.deepEqual(review.files.map((file) => file.outcome), ["applied", "base"]);
    assert.equal(f.service.listUpdates(f.scope).updates[0]?.status, "interrupted");
    fails(() => f.approve(), "update_conflict");
    assert.equal(f.service.reconcileUpdate(f.scope).status, "needs_decision");
    fs.writeFileSync(f.second, f.files[1].text);
    const result = f.service.reconcileUpdate(f.scope);
    assert.equal(result.status, "reconciled");
    assert.equal(f.review().status, "applied");
    assert.equal(fs.readFileSync(f.second, "utf8"), f.files[1].text);
  });
  test("a forged applied receipt cannot skip the related writes", () => {
    const f = relatedFixture();
    fs.writeFileSync(f.receipt, JSON.stringify({ status: "applied", revisionSetDigest: f.proposal.revisionSetDigest, files: f.proposal.files.map((file) => ({ path: file.path, nextDigest: file.nextDigest, outcome: "applied" })) }));
    fails(() => f.approve(), "update_unavailable");
    const review = f.review();
    assert("files" in review);
    assert.equal(review.status, "conflict");
    assert.deepEqual(review.files.map((file) => file.outcome), ["base", "base"]);
    assert.equal(f.service.listUpdates(f.scope).updates[0]?.status, "conflict");
    assert.equal(fs.readFileSync(f.file, "utf8"), "# Notes\nOriginal guidance.\n");
    assert.equal(fs.readFileSync(f.second, "utf8"), "Original method.\n");
  });
  test("a maximum-size related proposal remains reviewable", () => {
    // Twenty files near the 1 MiB source limit, each with a change small enough to read.
    const f = fixture();
    const large = "a".repeat(900_000) + "\n", revised = large + "Reviewed line.\n";
    fs.writeFileSync(f.file, large);
    const files = [{ sourceId: "atlas", expectedDigest: hash(large), text: revised }];
    for (let i = 1; i < 20; i++) {
      const sourceId = `atlas-${i}`;
      f.put(`content/projects/atlas/method-${i}.md`, large);
      f.registry.sources.push({ id: sourceId, path: `projects/atlas/method-${i}.md`, owner: "AA" });
      files.push({ sourceId, expectedDigest: hash(large), text: revised });
    }
    f.save();
    const proposal = f.service.proposeRelatedUpdate({ project: "AA", files, reason: "Keep the full related set in one reviewed transaction." });
    const review = f.service.getUpdate({ project: "AA", proposalId: proposal.id });
    assert("files" in review);
    assert.equal(review.files.length, 20);
    assert(review.files.every((file) => file.diff.added === "Reviewed line." && file.diff.removed === "" && file.diff.truncated === false));
    assert(JSON.stringify(review).length < 100_000);
    assert.equal(f.service.listUpdates({ project: "AA" }).updates[0]?.status, "proposed");
  });
  test("a related file whose change exceeds the reviewable diff size is refused", () => {
    const f = fixture();
    const second = f.put("content/projects/atlas/method.md", "Original method.\n");
    f.registry.sources.push({ id: "atlas-method", path: "projects/atlas/method.md", owner: "AA" });
    f.save();
    const propose = (text: string) => f.service.proposeRelatedUpdate({ project: "AA", reason: "Rewrite the method.", files: [
      { sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "Revised guide.\n" },
      { sourceId: "atlas-method", expectedDigest: hash(fs.readFileSync(second, "utf8")), text } ] });
    fails(() => propose("b".repeat(16_001) + "\n"), "input_invalid");
    assert.equal(f.service.listUpdates({ project: "AA" }).total, 0);
    assert.equal(propose("b".repeat(16_000) + "\n").status, "proposed");
  });
  test("a half-applied set can be rolled back through a reviewed restore and returns to Review", () => {
    const f = relatedFixture();
    fs.writeFileSync(f.file, f.files[0].text);
    fs.writeFileSync(f.receipt, JSON.stringify({ status: "intent", revisionSetDigest: f.proposal.revisionSetDigest, files: f.proposal.files.map((file, index) => ({ path: file.path, nextDigest: file.nextDigest, outcome: index === 0 ? "applied" : "pending" })) }));
    assert.equal(f.service.reconcileUpdate(f.scope).status, "needs_decision");
    const interrupted = f.review();
    assert("files" in interrupted);
    assert.equal(interrupted.status, "interrupted");
    // Only the first file left its original, so the restore is a single-file proposal.
    const restore = f.service.proposeRelatedRestore({ ...f.scope, expectedDigest: interrupted.currentRevisionSetDigest, reason: "Roll back the half-applied set." });
    assert(!("files" in restore));
    assert.equal(restore.path, "projects/atlas/README.md");
    assert.equal(fs.readFileSync(f.file, "utf8"), f.files[0].text);
    f.service.applyUpdate({ project: "AA", proposalId: restore.id, reviewedDigest: restore.nextDigest, confirmed: true });
    assert.equal(fs.readFileSync(f.file, "utf8"), "# Notes\nOriginal guidance.\n");
    assert.equal(f.service.reconcileUpdate(f.scope).status, "returned_to_review");
    assert(!fs.existsSync(f.receipt));
    const returned = f.review();
    assert("files" in returned);
    assert.equal(returned.status, "proposed");
    fails(() => f.service.proposeRelatedRestore({ ...f.scope, expectedDigest: returned.currentRevisionSetDigest, reason: "Nothing left to restore." }), "input_invalid");
    assert.equal(f.approve().alreadyApplied, false);
    assert.deepEqual([f.file, f.second].map((file) => fs.readFileSync(file, "utf8")), f.files.map((file) => file.text));
  });
  test("a related set too large to read back is refused when proposed", () => {
    // Text that JSON must escape heavily: the stored record would pass the read limit.
    const f = fixture();
    const large = 'a "b"\n'.repeat(150_000), revised = large + "Reviewed line.\n";
    fs.writeFileSync(f.file, large);
    const files = [{ sourceId: "atlas", expectedDigest: hash(large), text: revised }];
    for (let i = 1; i < 20; i++) {
      const sourceId = `atlas-${i}`;
      f.put(`content/projects/atlas/method-${i}.md`, large);
      f.registry.sources.push({ id: sourceId, path: `projects/atlas/method-${i}.md`, owner: "AA" });
      files.push({ sourceId, expectedDigest: hash(large), text: revised });
    }
    f.save();
    fails(() => f.service.proposeRelatedUpdate({ project: "AA", files, reason: "Too large to store for review." }), "input_invalid");
    const state = path.join(f.root, ".dodd", "knowledge-updates");
    assert.equal(fs.existsSync(state) ? fs.readdirSync(state).length : 0, 0);
    assert.equal(f.service.proposeRelatedUpdate({ project: "AA", files: files.slice(0, 10), reason: "Half the set fits." }).status, "proposed");
  });
  test("reconcile looks again under the locks before it removes a receipt", () => {
    // An apply sits between its intent receipt and its first write when reconcile reads
    // "every file at its original"; it finishes and drops its locks before reconcile
    // takes them. The receipt it left says applied and must survive.
    const f = relatedFixture();
    const receipt = (status: string, outcome: string) => JSON.stringify({ status, revisionSetDigest: f.proposal.revisionSetDigest, files: f.proposal.files.map((file) => ({ path: file.path, nextDigest: file.nextDigest, outcome })) });
    fs.writeFileSync(f.receipt, receipt("intent", "pending"));
    const link = fs.linkSync;
    let finished = false;
    fs.linkSync = ((...args: Parameters<typeof fs.linkSync>) => {
      if (!finished && String(args[1]).endsWith(".lock")) {
        finished = true;
        fs.writeFileSync(f.file, f.files[0].text);
        fs.writeFileSync(f.second, f.files[1].text);
        fs.writeFileSync(f.receipt, receipt("applied", "applied"));
      }
      return link(...args);
    }) as typeof fs.linkSync;
    try { fails(() => f.service.reconcileUpdate(f.scope), "update_conflict"); } finally { fs.linkSync = link; }
    assert.equal(finished, true);
    assert.equal(JSON.parse(fs.readFileSync(f.receipt, "utf8")).status, "applied");
    assert.equal(f.review().status, "applied");
    assert.equal(fs.readdirSync(path.dirname(f.receipt)).filter((name) => name.endsWith(".lock")).length, 0);
  });
  test("reconcile does not return a set to Review while a running apply holds its locks", () => {
    const f = relatedFixture();
    fs.writeFileSync(f.receipt, JSON.stringify({ status: "intent", revisionSetDigest: f.proposal.revisionSetDigest, files: f.proposal.files.map((file) => ({ path: file.path, nextDigest: file.nextDigest, outcome: "pending" })) }));
    const physical = fs.realpathSync(f.second);
    const lock = f.put(`.dodd/knowledge-updates/${hash(process.platform === "win32" ? physical.toLowerCase() : physical)}.lock`, "running apply");
    fails(() => f.service.reconcileUpdate(f.scope), "update_busy");
    assert(fs.existsSync(f.receipt));
    assert.equal(fs.readFileSync(lock, "utf8"), "running apply");
    fs.rmSync(lock);
    assert.equal(f.service.reconcileUpdate(f.scope).status, "returned_to_review");
    assert(!fs.existsSync(f.receipt));
    assert.equal(fs.readdirSync(path.dirname(lock)).filter((name) => name.endsWith(".lock")).length, 0);
  });
  test("a related lock failure leaves the other writer's lock in place", () => {
    const f = relatedFixture();
    const physical = fs.realpathSync(f.second);
    const lock = f.put(`.dodd/knowledge-updates/${hash(process.platform === "win32" ? physical.toLowerCase() : physical)}.lock`, "other writer");
    fails(() => f.approve(), "update_busy");
    assert.equal(fs.readFileSync(lock, "utf8"), "other writer");
    assert(!fs.existsSync(f.receipt));
  });
  test("a global source's proposal reaches every project that can see it, and an exception revokes it", () => {
    const f = fixture();
    f.put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n  - {key: CC, name: Comet}\n");
    const file = f.put("content/vault/profiles/gear/README.md", "# Gear\nOne amplifier.\n");
    const source: Record<string, unknown> = { id: "gear", path: "vault/profiles/gear/README.md", owner: "shared", availability: "global", exceptProjects: ["CC"] };
    (f.registry.sources as Record<string, unknown>[]).push(source); f.save();
    const p = f.service.proposeUpdate({ project: "BB", sourceId: "gear", expectedDigest: hash(fs.readFileSync(file, "utf8")), text: "# Gear\nTwo amplifiers.\n", reason: "Bought a second one." });
    assert.deepEqual(p.projects, ["AA", "BB"]); assert.equal(p.global, true); assert.deepEqual(p.exceptProjects, ["CC"]); assert.equal(p.shared, true);
    fails(() => f.service.proposeUpdate({ project: "CC", sourceId: "gear", expectedDigest: hash(fs.readFileSync(file, "utf8")), text: "x\n", reason: "r" }), "update_unavailable");
    source.exceptProjects = ["BB", "CC"]; f.save();
    fails(() => f.service.getUpdate({ project: "BB", proposalId: p.id }), "update_unavailable");
    fails(() => f.service.applyUpdate({ project: "BB", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_unavailable");
    assert(fs.readFileSync(file, "utf8").includes("One amplifier"));
    const own = f.propose(); assert.equal(own.global, undefined, "a listed source's proposal carries no global fields");
  });
  test("proposal persists a diff and before image without changing the source", () => {
    const f = fixture(), original = fs.readFileSync(f.file, "utf8"), p = f.propose();
    assert.equal(fs.readFileSync(f.file, "utf8"), original); assert.equal(p.status, "proposed");
    assert.equal(p.diff.startLine, 2); assert.equal(p.diff.removed, "Original guidance."); assert.equal(p.diff.added, "Reviewed guidance.");
    const stored = JSON.parse(fs.readFileSync(path.join(f.root, ".dodd/knowledge-updates", `${p.id}.json`), "utf8")); assert.equal(stored.before, original);
    const inspected = createProjectContextService({ workspaceRoot: f.root }).getUpdate({ project: "AA", proposalId: p.id });
    assert.equal("nextDigest" in inspected ? inspected.nextDigest : undefined, p.nextDigest);
  });
  test("apply requires explicit confirmation of the exact reviewed digest", () => {
    const f = fixture(), p = f.propose();
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: false }), "input_invalid");
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: "wrong", confirmed: true }), "update_conflict");
    assert(fs.readFileSync(f.file, "utf8").includes("Original guidance"));
  });
  test("a CRLF source stays CRLF when the proposed text uses LF", () => {
    const f = fixture(), crlf = "# Notes\r\nOriginal guidance.\r\nKeep this line.\r\n"; fs.writeFileSync(f.file, crlf);
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(crlf), text: "# Notes\nReviewed guidance.\nKeep this line.\n", reason: "Clarify on a CRLF file." });
    assert.equal(p.diff.startLine, 2); assert.equal(p.diff.removed, "Original guidance.\r"); assert.equal(p.diff.added, "Reviewed guidance.\r");
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    assert.equal(fs.readFileSync(f.file, "utf8"), "# Notes\r\nReviewed guidance.\r\nKeep this line.\r\n");
  });
  test("an LF source stays LF when the proposed text uses CRLF", () => {
    const f = fixture(), lf = "# Notes\nOriginal guidance.\nKeep this line.\n"; fs.writeFileSync(f.file, lf);
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(lf), text: "# Notes\r\nReviewed guidance.\r\nKeep this line.\r\n", reason: "CRLF from a Windows host." });
    assert.equal(p.diff.removed, "Original guidance."); assert.equal(p.diff.added, "Reviewed guidance.");
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    assert.equal(fs.readFileSync(f.file, "utf8"), "# Notes\nReviewed guidance.\nKeep this line.\n");
  });
  test("a proposal survives its source ID changing, because it is found by path", () => {
    const f = fixture(); f.put("content/missions/m1/README.md", "---\nproject: AA\n---\n# Mission one\nOld step.\n");
    Object.assign(f.registry, { discover: { frontmatter: true } }); f.save();
    const before = fs.readFileSync(path.join(f.root, "content/missions/m1/README.md"), "utf8");
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "m1", expectedDigest: hash(before), text: before.replace("Old", "New"), reason: "Own mission." });
    f.registry.sources.push({ id: "renamed-mission", path: "missions/m1/README.md", owner: "AA" }); f.save();
    assert.equal(f.service.getUpdate({ project: "AA", proposalId: p.id }).status, "proposed");
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    assert(fs.readFileSync(path.join(f.root, "content/missions/m1/README.md"), "utf8").includes("New step."));
  });
  test("a frontmatter-discovered source is updatable only by its own project", () => {
    const f = fixture(); f.put("content/missions/m1/README.md", "---\nproject: AA\n---\n# Mission one\nOld step.\n");
    Object.assign(f.registry, { discover: { frontmatter: true } }); f.save();
    const before = fs.readFileSync(path.join(f.root, "content/missions/m1/README.md"), "utf8");
    fails(() => f.service.proposeUpdate({ project: "BB", sourceId: "m1", expectedDigest: hash(before), text: before.replace("Old", "New"), reason: "Wrong project." }), "update_unavailable");
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "m1", expectedDigest: hash(before), text: before.replace("Old", "New"), reason: "Own mission." });
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    assert(fs.readFileSync(path.join(f.root, "content/missions/m1/README.md"), "utf8").includes("New step."));
  });
  test("listing shows this project's proposals newest first, with status, and nothing else", () => {
    const f = fixture();
    assert.deepEqual(f.service.listUpdates({ project: "AA" }).updates, []);
    const first = f.propose();
    const beacon = path.join(f.root, "content/projects/beacon/README.md");
    f.service.proposeUpdate({ project: "BB", sourceId: "beacon", expectedDigest: hash(fs.readFileSync(beacon, "utf8")), text: "Changed beacon.", reason: "Beacon change." });
    f.service.applyUpdate({ project: "AA", proposalId: first.id, reviewedDigest: first.nextDigest, confirmed: true });
    fs.utimesSync(path.join(f.root, ".dodd/knowledge-updates", `${first.id}.json`), new Date(2020, 0, 1), new Date(2020, 0, 1));
    const second = f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "# Notes\nThird text.\n", reason: "Later change." });
    const list = f.service.listUpdates({ project: "AA" });
    assert.deepEqual(list.updates.map((u) => [u.id, u.status]), [[second.id, "proposed"], [first.id, "applied"]]);
    assert.equal(list.total, 2); assert(!JSON.stringify(list).includes("beacon"));
    assert.equal(f.service.listUpdates({ project: "AA", limit: 1 }).truncated, true);
    f.registry.sources = f.registry.sources.filter((s) => s.id !== "atlas"); f.save();
    assert.deepEqual(f.service.listUpdates({ project: "AA" }).updates.map((u) => u.status), ["unavailable", "unavailable"]);
  });
  test("UTF-8 BOM survives proposal history and application", () => {
    const f = fixture(); fs.writeFileSync(f.file, "\uFEFFOriginal BOM notes\n");
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash("\uFEFFOriginal BOM notes\n"), text: "\uFEFFUpdated BOM notes\n", reason: "Update the BOM source" });
    assert.equal(f.service.getUpdate({ project: "AA", proposalId: p.id }).status, "proposed");
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }); assert.equal(fs.readFileSync(f.file, "utf8"), "\uFEFFUpdated BOM notes\n");
  });
  test("large diffs are refused before creating a partial-review proposal", () => {
    const f = fixture(); fails(() => f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "A".repeat(16001), reason: "Too much changed text" }), "input_invalid"); assert(!fs.existsSync(path.join(f.root, ".dodd")));
  });
  test("apply is durable and replay does not overwrite later edits", () => {
    const f = fixture(), p = f.propose(), args = { project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true };
    assert.equal(f.service.applyUpdate(args).status, "applied"); assert(fs.readFileSync(f.file, "utf8").includes("Reviewed guidance"));
    fs.writeFileSync(f.file, "Later manual edit"); assert.equal(f.service.applyUpdate(args).alreadyApplied, true); assert.equal(fs.readFileSync(f.file, "utf8"), "Later manual edit");
  });
  test("stale proposals conflict and two proposals cannot silently clobber each other", () => {
    const f = fixture(), a = f.propose(), b = f.propose();
    f.service.applyUpdate({ project: "AA", proposalId: a.id, reviewedDigest: a.nextDigest, confirmed: true });
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: b.id, reviewedDigest: b.nextDigest, confirmed: true }), "update_conflict");
    assert.equal(f.service.getUpdate({ project: "AA", proposalId: b.id }).status, "conflict");
  });
  test("an external edit before apply remains intact", () => {
    const f = fixture(), p = f.propose(); fs.writeFileSync(f.file, "External edit");
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_conflict"); assert.equal(fs.readFileSync(f.file, "utf8"), "External edit");
  });
  test("restoring history creates a separately reviewed proposal", () => {
    const f = fixture(), original = fs.readFileSync(f.file, "utf8"), p = f.propose();
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    const restore = f.service.proposeRestore({ project: "AA", proposalId: p.id, expectedDigest: p.nextDigest, reason: "Restore the previous guidance." });
    assert.notEqual(restore.id, p.id); assert.equal(restore.nextDigest, hash(original)); assert(fs.readFileSync(f.file, "utf8").includes("Reviewed guidance"));
    f.service.applyUpdate({ project: "AA", proposalId: restore.id, reviewedDigest: restore.nextDigest, confirmed: true }); assert.equal(fs.readFileSync(f.file, "utf8"), original);
  });
  test("proposal replacement during lock acquisition cannot apply an unreviewed change", () => {
    const f = fixture(), p = f.propose(), original = fs.linkSync;
    let replaced = false;
    fs.linkSync = ((...args: Parameters<typeof fs.linkSync>) => {
      original(...args);
      if (String(args[1]).endsWith(".lock")) {
        replaced = true;
        const proposal = path.join(f.root, `.dodd/knowledge-updates/${p.id}.json`);
        const record = JSON.parse(fs.readFileSync(proposal, "utf8")); record.after = "Unreviewed replacement"; record.nextDigest = hash(record.after); fs.writeFileSync(proposal, JSON.stringify(record));
      }
    }) as typeof fs.linkSync;
    try { fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_conflict"); }
    finally { fs.linkSync = original; }
    assert(replaced);
    assert(fs.readFileSync(f.file, "utf8").includes("Original guidance"));
  });
  test("POSIX source modes and private history modes are preserved", () => {
    if (process.platform === "win32") { console.log("SKIP POSIX mode assertions on Windows"); return; }
    const f = fixture(); fs.chmodSync(f.file, 0o600); const p = f.propose();
    assert.equal(fs.statSync(path.join(f.root, `.dodd/knowledge-updates/${p.id}.json`)).mode & 0o777, 0o600);
    f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }); assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
  });
  test("cross-project proposal inspection and update are refused", () => {
    const f = fixture(), p = f.propose();
    fails(() => f.service.getUpdate({ project: "BB", proposalId: p.id }), "update_unavailable");
    fails(() => f.service.proposeUpdate({ project: "BB", sourceId: "atlas", expectedDigest: p.baseDigest, text: "Wrong", reason: "Wrong project" }), "update_unavailable");
  });
  test("a shared source can be updated by each project it is shared with, and names them all", () => {
    const f = fixture(); f.put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n  - {key: CC, name: Comet}\n");
    const shared = f.put("content/vault/method/README.md", "# Method\nOld step.\n");
    f.registry.sources.push({ id: "method", path: "vault/method/README.md", owner: "shared", sharedWith: ["AA", "BB"] } as any); f.save();
    const p = f.service.proposeUpdate({ project: "BB", sourceId: "method", expectedDigest: hash("# Method\nOld step.\n"), text: "# Method\nCorrected step.\n", reason: "The step was wrong." });
    assert.deepEqual(p.projects, ["AA", "BB"]); assert.equal(p.shared, true); assert.equal(p.project, "BB");
    fails(() => f.service.proposeUpdate({ project: "CC", sourceId: "method", expectedDigest: hash("# Method\nOld step.\n"), text: "x", reason: "Not shared with CC." }), "update_unavailable");
    fails(() => f.service.getUpdate({ project: "AA", proposalId: p.id }), "update_unavailable");
    f.service.applyUpdate({ project: "BB", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    assert.equal(fs.readFileSync(shared, "utf8"), "# Method\nCorrected step.\n");
    const owned = fixture(); (owned.registry.sources[0] as any).sharedWith = ["BB"]; owned.save();
    assert.deepEqual(owned.propose().projects, ["AA", "BB"]);
    const own = fixture().propose(); assert.deepEqual(own.projects, ["AA"]); assert.equal(own.shared, false);
  });
  test("a duplicate-path alias that does not grant the project blocks updates", () => {
    const g = fixture(); g.registry.sources.push({ id: "duplicate", path: "projects/atlas/README.md", owner: "BB" }); g.save(); fails(() => g.propose(), "update_unavailable");
  });
  test("removing a project from a source's sharing revokes its pending update", () => {
    const f = fixture(); f.put("content/vault/method/README.md", "# Method\n");
    f.registry.sources.push({ id: "method", path: "vault/method/README.md", owner: "shared", sharedWith: ["AA", "BB"] } as any); f.save();
    const p = f.service.proposeUpdate({ project: "BB", sourceId: "method", expectedDigest: hash("# Method\n"), text: "# Method v2\n", reason: "Rename." });
    (f.registry.sources[2] as any).sharedWith = ["AA"]; f.save();
    fails(() => f.service.applyUpdate({ project: "BB", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_unavailable");
  });
  test("configuration changes revoke a pending update's scope", () => {
    const f = fixture(), p = f.propose(); f.registry.sources[0].owner = "BB"; f.save();
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_unavailable");
  });
  test("interrupted replacement is recoverable from intent and target digest", () => {
    const f = fixture(), p = f.propose(); fs.writeFileSync(f.file, "# Notes\nReviewed guidance.\n");
    f.put(`.dodd/knowledge-updates/${p.id}.receipt.json`, JSON.stringify({ status: "intent", nextDigest: p.nextDigest }));
    assert.equal(f.service.getUpdate({ project: "AA", proposalId: p.id }).status, "interrupted");
    assert(f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }).recovered);
  });
  test("a cooperating writer lock rejects a second writer", () => {
    const f = fixture(), p = f.propose(), physical = fs.realpathSync(f.file);
    const lockId = hash(process.platform === "win32" ? physical.toLowerCase() : physical);
    f.put(`.dodd/knowledge-updates/${lockId}.lock`, "held");
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_busy");
  });
  test("symlinked private state and unsafe proposal IDs are refused", () => {
    const f = fixture(), target = path.join(tmp, randomUUID()); fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(f.root, ".dodd"), process.platform === "win32" ? "junction" : "dir"); fails(() => f.propose(), "update_unavailable");
    const g = fixture(); fails(() => g.service.getUpdate({ project: "AA", proposalId: "../../escape" }), "update_unavailable"); assert(!fs.existsSync(path.join(g.root, ".dodd")));
  });
  test("empty reason, unchanged text, invalid UTF-16 and oversized replacement are rejected", () => {
    const f = fixture(), args = { project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "New", reason: "Explain" };
    for (const invalid of [{ reason: " " }, { text: fs.readFileSync(f.file, "utf8") }, { text: "\uD800" }, { text: "a".repeat(1048577) }]) fails(() => f.service.proposeUpdate({ ...args, ...invalid }), "input_invalid");
  });
  test("modified proposal content and mismatched receipts cannot be applied", () => {
    const f = fixture(), p = f.propose(); const file = path.join(f.root, `.dodd/knowledge-updates/${p.id}.json`); const data = JSON.parse(fs.readFileSync(file, "utf8")); data.after = "Tampered"; fs.writeFileSync(file, JSON.stringify(data));
    fails(() => f.service.getUpdate({ project: "AA", proposalId: p.id }), "update_unavailable");
    const g = fixture(), q = g.propose(); g.put(`.dodd/knowledge-updates/${q.id}.receipt.json`, JSON.stringify({ status: "intent", nextDigest: "wrong" })); fails(() => g.service.applyUpdate({ project: "AA", proposalId: q.id, reviewedDigest: q.nextDigest, confirmed: true }), "update_unavailable");
  });
  const contentOf = (root: string) => { const dir = path.join(root, "content"); return fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).sort().map((rel) => { const file = path.join(dir, rel); return [rel, fs.statSync(file).isFile() ? hash(fs.readFileSync(file, "latin1")) : null]; }); };
  test("decline closes an update for good and writes nothing but its receipt, whatever became of the source", () => {
    const states: [string, (f: ReturnType<typeof fixture>) => void][] = [
      ["open", () => {}],
      ["base changed", (f) => fs.writeFileSync(f.file, "Someone else's text.\n")],
      ["file gone", (f) => fs.rmSync(f.file)],
      ["source gone from the registry", (f) => { f.registry.sources = f.registry.sources.filter((s) => s.id !== "atlas"); f.save(); }],
    ];
    for (const [name, change] of states) {
      const f = fixture(), p = f.propose(), args = { project: "AA", proposalId: p.id, expected: p.nextDigest, reason: "  Not our style.  ", decidedBy: "me" as const };
      const untouched = f.propose();
      change(f);
      const before = contentOf(f.root), files = fs.readdirSync(path.join(f.root, ".dodd", "knowledge-updates"));
      fails(() => f.service.declineUpdate({ ...args, expected: p.baseDigest }), "update_conflict"); // not what was shown
      assert.deepEqual(fs.readdirSync(path.join(f.root, ".dodd", "knowledge-updates")), files, `${name}: refused, nothing written`);
      const first = f.service.declineUpdate(args);
      assert.deepEqual([first.status, first.alreadyDeclined, first.declined.reason, first.declined.by], ["declined", false, "Not our style.", "me"], name);
      assert.deepEqual(f.service.declineUpdate({ ...args, reason: "Another reason." }), { ...first, alreadyDeclined: true }, `${name}: twice gives the first decision back`);
      assert.deepEqual(contentOf(f.root), before, `${name}: the project's files are the same byte for byte`);
      assert.deepEqual(fs.readdirSync(path.join(f.root, ".dodd", "knowledge-updates")).sort(), [...files, `${p.id}.receipt.json`].sort(), `${name}: only the receipt is new`);
      const listed = f.service.listUpdates({ project: "AA" }).updates;
      assert.deepEqual(listed.find((u) => u.id === p.id)?.declined, first.declined, name);
      assert.notEqual(listed.find((u) => u.id === untouched.id)?.status, "declined");
      assert.throws(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), ProjectContextError);
      assert.deepEqual(contentOf(f.root), before, `${name}: it can't be applied afterwards`);
    }
    const f = fixture(), p = f.propose();
    f.service.declineUpdate({ project: "AA", proposalId: p.id, expected: p.nextDigest });
    assert.deepEqual([f.service.getUpdate({ project: "AA", proposalId: p.id }).status, f.service.getStoredUpdate({ project: "AA", proposalId: p.id }).declined?.reason], ["declined", null]);
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), "update_conflict");
    fails(() => f.service.declineUpdate({ project: "BB", proposalId: p.id, expected: p.nextDigest }), "update_unavailable");
  });
  test("a related set is declined as a whole; an interrupted or applied one is not", () => {
    const f = relatedFixture(), before = contentOf(f.root), decline = { ...f.scope, expected: f.proposal.revisionSetDigest };
    fails(() => f.service.declineUpdate({ ...f.scope, expected: hash(f.files[0].text) }), "update_conflict");
    f.service.declineUpdate({ ...decline, reason: "Both or none." });
    assert.deepEqual([f.review().status, f.review().declined?.reason, f.review().declined?.by], ["declined", "Both or none.", null]);
    fails(() => f.approve(), "update_conflict"); fails(() => f.service.reconcileUpdate(f.scope), "update_conflict");
    assert.deepEqual(contentOf(f.root), before);

    const g = relatedFixture();
    g.put(`.dodd/knowledge-updates/${g.proposal.id}.receipt.json`, JSON.stringify({ status: "intent", revisionSetDigest: g.proposal.revisionSetDigest, files: g.proposal.files.map((x) => ({ path: x.path, nextDigest: x.nextDigest, outcome: "pending" })) }));
    const stored = fs.readFileSync(g.receipt, "utf8");
    assert.throws(() => g.service.declineUpdate({ ...g.scope, expected: g.proposal.revisionSetDigest }), /Reconcile it first/);
    assert.equal(fs.readFileSync(g.receipt, "utf8"), stored);
    const h = relatedFixture(); h.approve();
    assert.throws(() => h.service.declineUpdate({ ...h.scope, expected: h.proposal.revisionSetDigest }), /applied already/);
  });
  test("a decline and an apply at the same moment: the first receipt wins", () => {
    // The apply has read "no receipt" and is about to write its own when the decline comes.
    for (const set of [false, true]) {
      const f = relatedFixture(), p = set ? null : f.propose(), id = p?.id ?? f.proposal.id, digest = p?.nextDigest ?? f.proposal.revisionSetDigest, before = contentOf(f.root);
      const open = fs.openSync;
      let declined = false;
      fs.openSync = ((file: fs.PathLike, ...rest: [fs.OpenMode, fs.Mode?]) => {
        if (!declined && String(file).includes(`${id}.receipt.json.`)) { declined = true; f.service.declineUpdate({ project: "AA", proposalId: id, expected: digest }); }
        return open(file, ...rest);
      }) as typeof fs.openSync;
      try { assert.throws(() => f.service.applyUpdate({ project: "AA", proposalId: id, reviewedDigest: digest, confirmed: true }), /came first/); } finally { fs.openSync = open; }
      assert.deepEqual([declined, f.service.getUpdate({ project: "AA", proposalId: id }).status, contentOf(f.root)], [true, "declined", before]);
    }
  });
  test("a reason of 800 characters is kept whole, a longer one is refused with a sentence, and nothing is cut", () => {
    const f = fixture(), p = f.propose(), args = { project: "AA", proposalId: p.id, expected: p.nextDigest };
    assert.throws(() => f.service.declineUpdate({ ...args, reason: "a".repeat(801) }), /at most 800 characters; this one has 801/);
    assert.equal(f.service.getUpdate(args).status, "proposed");
    assert.equal(f.service.declineUpdate({ ...args, reason: "€".repeat(800) }).declined.reason?.length, 800);
    assert.equal(f.service.getStoredUpdate(args).declined?.reason?.length, 800);
  });
  test("a note asks for changes and decides nothing: agents read the last one while the update waits, and all are kept", () => {
    const f = relatedFixture(), p = f.propose(), before = contentOf(f.root);
    for (const [id, digest] of [[p.id, p.nextDigest], [f.proposal.id, f.proposal.revisionSetDigest]]) {
      const args = { project: "AA", proposalId: id, expected: digest }, file = path.join(f.root, ".dodd/knowledge-updates", `${id}.changes-asked.jsonl`);
      const reads = () => [f.service.getUpdate(args), f.service.listUpdates({ project: "AA" }).updates.find((u) => u.id === id)!, f.service.listAllUpdates().updates.find((u) => u.id === id)!].map((u) => [u.status, u.changesAsked]);
      fails(() => f.service.askUpdateChanges({ ...args, note: "x", expected: hash("other") }), "update_conflict");
      assert.throws(() => f.service.askUpdateChanges({ ...args, note: " " }), /A note is required/);
      assert.throws(() => f.service.askUpdateChanges({ ...args, note: "a".repeat(801) }), /at most 800 characters; this one has 801/);
      assert.equal(fs.existsSync(file), false);
      const first = f.service.askUpdateChanges({ ...args, note: " Say why. " });
      assert.equal(first.note, "Say why.");
      assert.deepEqual(reads(), Array(3).fill(["proposed", first]));
      const once = fs.readFileSync(file, "utf8");
      assert.deepEqual([f.service.askUpdateChanges({ ...args, note: "Say why." }), fs.readFileSync(file, "utf8")], [first, once], "the same note again");
      fs.appendFileSync(file, '{"note":"cut o'); // a crash while writing
      const second = f.service.askUpdateChanges({ ...args, note: "€".repeat(800) });
      assert.deepEqual(reads(), Array(3).fill(["proposed", second]));
      assert.match(fs.readFileSync(file, "utf8"), /Say why\./, "the first one is kept");
      // A line that was cut inside a character, and one of NUL bytes: each hides only itself.
      fs.appendFileSync(file, Buffer.concat([Buffer.from('{"note":"'), Buffer.from("€").subarray(0, 2), Buffer.from("\n"), Buffer.alloc(16)]));
      assert.deepEqual(reads(), Array(3).fill(["proposed", second]));
      const third = f.service.askUpdateChanges({ ...args, note: "And the port." });
      assert.deepEqual(reads(), Array(3).fill(["proposed", third]));
      fs.writeFileSync(file, "x".repeat(513 * 1024));
      assert.deepEqual(reads(), Array(3).fill(["proposed", undefined]), "a file that can't be read hides no update");
      fails(() => f.service.askUpdateChanges({ ...args, note: "Again." }), "update_unavailable");
      fs.writeFileSync(file, once);
      f.service.declineUpdate(args);
      assert.deepEqual(reads(), Array(3).fill(["declined", undefined]));
      fails(() => f.service.askUpdateChanges({ ...args, note: "Too late." }), "update_conflict");
      assert.deepEqual(contentOf(f.root), before);
    }
  });
  test("a note and a receipt are written whole when a write takes only a part, and a failed cleanup changes no decision", () => {
    const f = fixture(), p = f.propose(), args = { project: "AA", proposalId: p.id, expected: p.nextDigest };
    const write = fs.writeSync, remove = fs.rmSync;
    const part = ((fd: number, data: Uint8Array | string, ...rest: number[]) => {
      if (typeof data === "string") return write(fd, Buffer.from(data).subarray(0, 7)); // one call, a part of it, no error
      return write(fd, data, rest[0], Math.min(7, rest[1]));
    }) as typeof fs.writeSync;
    fs.writeSync = part; syncBuiltinESMExports();
    try { f.service.askUpdateChanges({ ...args, note: "Say why." }); } finally { fs.writeSync = write; syncBuiltinESMExports(); }
    assert.equal(f.service.getUpdate(args).changesAsked?.note, "Say why.");
    fs.writeSync = part; syncBuiltinESMExports();
    fs.rmSync = ((file: fs.PathLike, o?: fs.RmOptions) => { if (String(file).endsWith(".tmp")) throw Object.assign(new Error("in use"), { code: "EPERM" }); remove(file, o); }) as typeof fs.rmSync;
    try { assert.equal(f.service.declineUpdate({ ...args, reason: "No." }).alreadyDeclined, false); } finally { fs.writeSync = write; fs.rmSync = remove; syncBuiltinESMExports(); }
    assert.deepEqual([f.service.getUpdate(args).status, f.service.getUpdate(args).declined?.reason], ["declined", "No."]);
  });
  test("one file whose apply was interrupted: declined only when Apply can't finish it, under Apply's lock, and it says so", () => {
    const setup = (text: string | null) => {
      const f = fixture(), p = f.propose(), args = { project: "AA", proposalId: p.id, expected: p.nextDigest, reason: "Too late." }, receipt = path.join(f.root, ".dodd/knowledge-updates", `${p.id}.receipt.json`);
      fs.writeFileSync(receipt, JSON.stringify({ status: "intent", nextDigest: p.nextDigest }));
      if (text === null) fs.rmSync(f.file); else fs.writeFileSync(f.file, text);
      return { f, p, args, receipt, apply: () => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }), listed: () => f.service.listAllUpdates().updates.find((u) => u.id === p.id)! };
    };
    for (const text of ["# Notes\nOriginal guidance.\n", "# Notes\nReviewed guidance.\n"]) {
      const x = setup(text), before = fs.readFileSync(x.receipt, "utf8");
      assert.throws(() => x.f.service.declineUpdate(x.args), /Apply it again to finish/);
      assert.equal(fs.readFileSync(x.receipt, "utf8"), before);
      assert.equal(x.apply().status, "applied", "what the sentence says works");
    }
    for (const [text, file] of [["Someone else's text.\n", undefined], [null, "gone"], ["x".repeat(1024 * 1024 + 1), "large"]] as const) {
      const x = setup(text), before = contentOf(x.f.root), waits = x.listed(), name = String(file);
      assert.deepEqual([waits.status, waits.declinable, waits.review?.changedElsewhere], file ? ["unavailable", { digest: x.p.nextDigest, set: false, file, begun: true }, undefined] : ["interrupted", undefined, true], name);
      assert.equal(x.f.service.listAllUpdates().undecided, undefined);
      assert.throws(x.apply, ProjectContextError);
      const physical = file === "gone" ? path.join(fs.realpathSync(path.dirname(x.f.file)), path.basename(x.f.file)) : fs.realpathSync(x.f.file);
      const lock = path.join(x.f.root, ".dodd/knowledge-updates", `${hash(process.platform === "win32" ? physical.toLowerCase() : physical)}.lock`);
      fs.writeFileSync(lock, "");
      fails(() => x.f.service.declineUpdate(x.args), "update_busy");
      fs.rmSync(lock);
      const done = x.f.service.declineUpdate(x.args);
      assert.deepEqual([done.alreadyDeclined, done.declined.reason, done.declined.warning], [false, "Too late.", "Applying it had begun, so part of it may be written."], name);
      assert.deepEqual([x.listed().status, x.listed().declined, x.f.service.declineUpdate(x.args)], ["declined", done.declined, { ...done, alreadyDeclined: true }]);
      assert.deepEqual([contentOf(x.f.root), fs.existsSync(lock)], [before, false]);
      fails(x.apply, "update_conflict");
    }
    // A set needs Reconcile, and that needs its files.
    const g = relatedFixture();
    fs.writeFileSync(g.receipt, JSON.stringify({ status: "intent", revisionSetDigest: g.proposal.revisionSetDigest, files: g.proposal.files.map((x) => ({ path: x.path, nextDigest: x.nextDigest, outcome: "pending" })) }));
    fs.rmSync(g.second);
    assert.throws(() => g.service.declineUpdate({ ...g.scope, expected: g.proposal.revisionSetDigest }), /bring it back, then reconcile/);
    assert.deepEqual(g.service.listAllUpdates().undecided, { unavailable: 0, unregistered: 0, interrupted: 1 });
    fs.writeFileSync(g.second, "Original method.\n");
    assert.throws(() => g.service.declineUpdate({ ...g.scope, expected: g.proposal.revisionSetDigest }), /Reconcile it first/);
    assert.equal(g.service.reconcileUpdate(g.scope).status, "returned_to_review");
  });
  /** A process that is really killed inside Apply, at the replacement of the source file: before it or right after it. */
  const killedInApply = (f: { root: string; file: string }, args: object, when: "before" | "after") => {
    const code = `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; import { createProjectContextService } from ${JSON.stringify(new URL("./index.ts", import.meta.url).href)};
      const [root, file, args, when] = JSON.parse(process.env.DODD_TEST_APPLY), rename = fs.renameSync;
      fs.renameSync = (from, to) => { if (to !== file) return rename(from, to); if (when === "after") rename(from, to); process.kill(process.pid, "SIGKILL"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000); };
      syncBuiltinESMExports(); createProjectContextService({ workspaceRoot: root }).applyUpdate(args); console.log("not killed");`;
    const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { encoding: "utf8", windowsHide: true, cwd: path.dirname(fileURLToPath(import.meta.url)), env: { ...process.env, DODD_TEST_APPLY: JSON.stringify([f.root, fs.realpathSync(f.file), args, when]) } });
    assert.deepEqual([child.status === 0, child.stdout, child.stderr], [false, "", ""]);
    return { pid: child.pid, records: locksOf(f.root).map((lock) => JSON.parse(fs.readFileSync(lock, "utf8")) as { pid: number; at: string }) };
  };
  const locksOf = (root: string) => { const dir = path.join(root, ".dodd/knowledge-updates"); return fs.readdirSync(dir).filter((name) => /\.lock/.test(name)).map((name) => path.join(dir, name)); };
  let deadRecord: { pid: number; at: string };
  test("Apply was killed: the next decline, apply or reconcile takes over the lock of the dead process", () => {
    for (const [when, then] of [["before", "changed"], ["before", "finish"], ["after", "finish"]] as const) {
      const f = fixture(), p = f.propose(), args = { project: "AA", proposalId: p.id }, apply = { ...args, reviewedDigest: p.nextDigest, confirmed: true };
      const receipt = () => JSON.parse(fs.readFileSync(path.join(f.root, ".dodd/knowledge-updates", `${p.id}.receipt.json`), "utf8"));
      const killed = killedInApply(f, apply, when);
      deadRecord = killed.records[0];
      assert.deepEqual([killed.records.map((r) => r.pid), receipt()], [[killed.pid], { status: "intent", nextDigest: p.nextDigest }], "it left its lock");
      if (then === "finish") {
        const done = f.service.applyUpdate(apply);
        assert.deepEqual([done.status, "recovered" in done && done.recovered, receipt().status, fs.readFileSync(f.file, "utf8")], ["applied", when === "after", "applied", "# Notes\nReviewed guidance.\n"]);
      } else {
        fs.writeFileSync(f.file, "Someone else's text.\n");
        const done = f.service.declineUpdate({ ...args, expected: p.nextDigest, reason: "Too late.", decidedBy: "me" });
        assert.equal(done.alreadyDeclined, false);
        assert.deepEqual(receipt(), { status: "declined", digest: p.nextDigest, declinedAt: done.declined.at, decidedBy: "me", reason: "Too late.", applyBegun: true });
        assert.equal(fs.readFileSync(f.file, "utf8"), "Someone else's text.\n");
      }
      assert.deepEqual(locksOf(f.root), []);
    }
    const g = relatedFixture(), set = killedInApply(g, { ...g.scope, reviewedDigest: g.proposal.revisionSetDigest, confirmed: true }, "before");
    assert.deepEqual(set.records.map((r) => r.pid), [set.pid, set.pid], "one per file");
    fs.writeFileSync(g.second, "Original method.\n"); // whichever file came first, both hold their originals
    assert.equal(g.service.reconcileUpdate(g.scope).status, "returned_to_review");
    assert.deepEqual(locksOf(g.root), []);
  });
  test("a lock stays when its process lives or can't be told, whatever its age, and the refusal says what to do", () => {
    const f = fixture(), p = f.propose(), apply = () => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    const physical = fs.realpathSync(f.file), lock = path.join(f.root, ".dodd/knowledge-updates", `${hash(process.platform === "win32" ? physical.toLowerCase() : physical)}.lock`);
    const LIVES = /in progress \(process \d+\)\. Try again when it has finished\..* remove \.dodd\/knowledge-updates\/[0-9a-f]{64}\.lock/, UNTOLD = /can't be told whether .* When no Dodd is running, remove \.dodd\/knowledge-updates\/[0-9a-f]{64}\.lock and try again\.$/;
    const busy = (says: RegExp) => { const text = fs.readFileSync(lock, "utf8"); fails(apply, "update_busy"); assert.throws(apply, says); assert.equal(fs.readFileSync(lock, "utf8"), text); };
    const { pid, at } = deadRecord;
    for (const [text, says] of [
      [JSON.stringify({ pid: process.pid, at }), LIVES], [JSON.stringify({ pid: process.ppid, at }), LIVES], ["", UNTOLD], ["{", UNTOLD], ["held", UNTOLD], ["[]", UNTOLD], [JSON.stringify({ at }), UNTOLD],
      [JSON.stringify({ pid }), UNTOLD], [JSON.stringify({ pid, at: null }), UNTOLD], [JSON.stringify({ pid, at: `${at}-2` }), UNTOLD], [JSON.stringify({ pid: String(pid), at }), UNTOLD], [JSON.stringify({ pid: -pid, at }), UNTOLD], [JSON.stringify({ pid: 0, at }), UNTOLD],
    ] as [string, RegExp][]) {
      fs.writeFileSync(lock, text);
      fs.utimesSync(lock, 1, 1); // from 1970
      busy(says);
    }
    fs.writeFileSync(lock, JSON.stringify({ pid, at }));
    const { readFileSync, kill } = { readFileSync: fs.readFileSync, kill: process.kill };
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: []) => { if (file === lock) throw Object.assign(new Error("denied"), { code: "EACCES" }); return readFileSync(file, ...rest); }) as typeof fs.readFileSync;
    try { assert.throws(apply, UNTOLD); } finally { fs.readFileSync = readFileSync; }
    process.kill = (() => { throw Object.assign(new Error("not allowed"), { code: "EPERM" }); }) as typeof process.kill;
    try { busy(LIVES); } finally { process.kill = kill; }
    // The running apply itself is a live process: a second one inside it is refused, and its own lock is gone after it.
    fs.rmSync(lock);
    const rename = fs.renameSync;
    let inside = 0;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { if (to === physical) { inside += 1; busy(LIVES); } rename(from, to); }) as typeof fs.renameSync;
    syncBuiltinESMExports();
    try { assert.equal(apply().status, "applied"); } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
    assert.deepEqual([inside, locksOf(f.root)], [1, []]);
  });
  test("two that find a dead lock at the same moment: only one takes it, and it is judged again when it changed meanwhile", () => {
    const root = fs.mkdtempSync(path.join(tmp, "locks-")), lock = path.join(root, "a.lock"), write = fs.writeFileSync;
    const between = (act: () => void) => {
      write(lock, JSON.stringify(deadRecord));
      let acted = false;
      // The first one has judged the lock dead and is about to take it over.
      fs.writeFileSync = ((file: fs.PathOrFileDescriptor, ...rest: [string]) => { if (!acted && String(file).endsWith(".takeover")) { acted = true; act(); } write(file, ...rest); }) as typeof fs.writeFileSync;
      try { return takeUpdateLock(lock); } finally { fs.writeFileSync = write; assert(acted); }
    };
    let second: ReturnType<typeof takeUpdateLock> | undefined;
    const first = between(() => { second = takeUpdateLock(lock); });
    assert.deepEqual(["busy" in first, second && "release" in second], [true, true]);
    if (second && "release" in second) second.release();
    assert(!fs.existsSync(lock));
    const other = JSON.stringify({ pid: process.ppid, at: deadRecord.at });
    assert("busy" in between(() => write(lock, other)));
    assert.equal(fs.readFileSync(lock, "utf8"), other);
    fs.rmSync(lock);
    const taken = takeUpdateLock(lock);
    write(lock, other); // removed by hand and taken by another one meanwhile
    assert("release" in taken); taken.release();
    assert.equal(fs.readFileSync(lock, "utf8"), other, "never another one's lock");
  });
  test("a declined update opens from its record when its file is gone; one of a file the project may not see stays closed", () => {
    const f = relatedFixture(), p = f.propose(), single = { project: "AA", proposalId: p.id };
    for (const [args, expected] of [[single, p.nextDigest], [f.scope, f.proposal.revisionSetDigest]] as const) f.service.declineUpdate({ ...args, expected, reason: "No." });
    fs.rmSync(f.file);
    for (const [args, reviewedDigest] of [[single, p.nextDigest], [f.scope, f.proposal.revisionSetDigest]] as const) {
      const u = f.service.getUpdate(args), files = "files" in u ? u.files : [u];
      assert.deepEqual([u.status, u.declined?.reason, files[0].currentDigest, files[0].diff.added.length > 0], ["declined", "No.", "", true]);
      assert.throws(() => f.service.applyUpdate({ ...args, reviewedDigest, confirmed: true }), (e: unknown) => e instanceof ProjectContextError && e.code === "update_conflict" && /was declined/.test(e.message));
      fails(() => f.service.getUpdate({ ...args, project: "BB" }), "update_unavailable");
    }
    for (const s of f.registry.sources) s.owner = "BB";
    f.save();
    for (const args of [single, f.scope]) fails(() => f.service.getUpdate(args), "update_unavailable");
    const waiting = fixture(), open = waiting.propose();
    fs.rmSync(waiting.file);
    fails(() => waiting.service.getUpdate({ project: "AA", proposalId: open.id }), "update_unavailable");
  });
  // With discovery on, one read builds one discovery and every file of it is judged from that one. The answers below
  // were recorded from the code that built a new one at each step, so they must not change.
  const discovered = () => {
    const f = fixture();
    f.put("project-context.yaml", "version: 1\ndiscover: {frontmatter: true}\n");
    const paths = ["one", "two", "three"].map((name) => {
      f.put(`content/missions/${name}/README.md`, `---\nproject: AA\n---\n# ${name}\nOld ${name}.\n`);
      return `missions/${name}/README.md`;
    });
    let walks = 0;
    const service = createProjectContextService({ workspaceRoot: f.root, onDiscover: () => { walks++; } });
    const text = (rel: string) => fs.readFileSync(path.join(f.root, "content", rel), "utf8");
    const ids = new Map(service.get("AA").sources.map((source) => [source.path, source.id]));
    const change = (rel: string) => ({ sourceId: ids.get(rel)!, expectedDigest: hash(text(rel)), text: text(rel).replace("Old", "New") });
    const walked = <T,>(run: () => T) => { walks = 0; const result = run(); return { result, walks }; };
    return { ...f, service, paths, text, change, walked };
  };
  const answer = (run: () => any) => {
    try {
      const r = run();
      return [r.status, r.alreadyApplied, r.recovered, r.files?.map((x: any) => x.outcome ?? "-").join(), r.projects?.join()].filter((x) => x !== undefined).join(" ");
    } catch (e) { return `${(e as ProjectContextError).code}: ${(e as Error).message}`; }
  };
  test("discovery: applying, restoring and reconciling answer as before", () => {
    const f = discovered(), [one, two, three] = f.paths, unknown = randomUUID(), said: string[] = [];
    const say = (run: () => unknown) => said.push(answer(run));
    const single = f.service.proposeUpdate({ project: "AA", ...f.change(one), reason: "One file." });
    const scope = { project: "AA", proposalId: single.id };
    say(() => f.service.applyUpdate({ ...scope, reviewedDigest: hash("other"), confirmed: true }));
    say(() => f.service.applyUpdate({ ...scope, project: "Nobody", reviewedDigest: single.nextDigest, confirmed: true }));
    say(() => f.service.applyUpdate({ ...scope, proposalId: unknown, reviewedDigest: single.nextDigest, confirmed: true }));
    say(() => f.service.applyUpdate({ ...scope, linkedProjects: ["Nobody"], reviewedDigest: single.nextDigest, confirmed: true }));
    say(() => f.service.applyUpdate({ ...scope, linkedProjects: ["AA"], reviewedDigest: single.nextDigest, confirmed: true }));
    say(() => f.service.applyUpdate({ ...scope, reviewedDigest: single.nextDigest, confirmed: true }));
    const restore = f.service.proposeRestore({ ...scope, expectedDigest: single.nextDigest, reason: "Put it back." });
    fs.appendFileSync(path.join(f.root, "content", one), "Edited elsewhere.\n");
    say(() => f.service.applyUpdate({ project: "AA", proposalId: restore.id, reviewedDigest: restore.nextDigest, confirmed: true }));
    const set = f.service.proposeRelatedUpdate({ project: "AA", files: [f.change(two), f.change(three)], reason: "Two files." });
    const both = { project: "AA", proposalId: set.id };
    say(() => f.service.reconcileUpdate(both));
    say(() => f.service.applyUpdate({ ...both, reviewedDigest: set.revisionSetDigest, confirmed: true }));
    say(() => f.service.applyUpdate({ ...both, reviewedDigest: set.revisionSetDigest, confirmed: true }));
    say(() => f.service.getUpdate(both));
    const applied = f.service.getUpdate(both) as { currentRevisionSetDigest: string };
    say(() => f.service.proposeRelatedRestore({ ...both, expectedDigest: applied.currentRevisionSetDigest, reason: "Put both back." }));
    fs.writeFileSync(path.join(f.root, ".dodd", "knowledge-updates", `${set.id}.receipt.json`), JSON.stringify({ status: "intent", revisionSetDigest: set.revisionSetDigest, files: [two, three].map((p) => ({ path: p, nextDigest: hash(f.text(p)), outcome: "pending" })) }));
    say(() => f.service.reconcileUpdate(both));
    assert.deepEqual(said, [
      "update_conflict: The reviewed revision does not match this proposal.",
      "project_unknown: No registered or historical task project matches this name.",
      "update_unavailable: Update is not available in this project scope.",
      "project_conflict: Project signals do not identify one write target.",
      "applied false false AA",
      "applied true false AA",
      "update_conflict: The source changed after this proposal. Nothing was overwritten.",
      "update_conflict: This update has no interrupted transaction to reconcile.",
      "applied false false applied,applied",
      "applied true false applied,applied",
      "applied applied,applied AA",
      "proposed -,-",
      "reconciled applied,applied",
    ]);
  });
  test("discovery: one walk for each read of an update, whatever its number of files", () => {
    const f = discovered(), [one, two, three] = f.paths;
    const single = f.walked(() => f.service.proposeUpdate({ project: "AA", ...f.change(one), reason: "One file." }));
    const set = f.walked(() => f.service.proposeRelatedUpdate({ project: "AA", files: [f.change(two), f.change(three)], reason: "Two files." }));
    const apply = (p: { id: string }, reviewedDigest: string) => f.walked(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest, confirmed: true })).walks;
    // One file: the first read, the one under the lock, and the last check before the write. A set: the first and the one under its locks.
    assert.deepEqual([single.walks, set.walks, apply(single.result, single.result.nextDigest), apply(set.result, set.result.revisionSetDigest)], [1, 1, 3, 2]);
  });
  test("an agent applies its own update: the receipt says so, the old text stays, and the owner's click says nothing new", () => {
    const f = fixture(), before = fs.readFileSync(f.file, "utf8"), p = f.propose();
    const receipt = (id: string) => JSON.parse(fs.readFileSync(path.join(f.root, ".dodd", "knowledge-updates", `${id}.receipt.json`), "utf8"));
    const scope = { project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true };
    const done = f.service.applyUpdate({ ...scope, decidedBy: "agent" });
    assert("decidedBy" in done);
    assert.deepEqual([done.status, done.decidedBy, receipt(p.id).decidedBy], ["applied", "agent", "agent"]);
    assert.equal(f.service.listUpdates({ project: "AA" }).updates[0]?.status, "applied");
    const back = f.service.proposeRestore({ project: "AA", proposalId: p.id, expectedDigest: p.nextDigest, reason: "Put it back." });
    f.service.applyUpdate({ ...scope, proposalId: back.id, reviewedDigest: back.nextDigest });
    assert.equal(fs.readFileSync(f.file, "utf8"), before);
    assert.equal("decidedBy" in receipt(back.id), false, "the owner's click");
  });
  test("an agent's set says it too, also when it was interrupted and reconciled", () => {
    const f = relatedFixture(), scope = { ...f.scope, reviewedDigest: f.proposal.revisionSetDigest, confirmed: true };
    const receipt = () => JSON.parse(fs.readFileSync(f.receipt, "utf8"));
    f.service.applyUpdate({ ...scope, decidedBy: "agent" });
    assert.deepEqual([receipt().status, receipt().decidedBy], ["applied", "agent"]);
    const { appliedAt: _, ...begun } = receipt();
    fs.writeFileSync(f.receipt, JSON.stringify({ ...begun, status: "intent" }));
    assert.equal(f.service.reconcileUpdate(f.scope).status, "reconciled");
    assert.equal(receipt().decidedBy, "agent");
  });
  test("a file that an agent had begun to write stays the agent's, whoever finishes it", () => {
    const f = fixture(), p = f.propose(), file = path.join(f.root, ".dodd", "knowledge-updates", `${p.id}.receipt.json`);
    fs.writeFileSync(file, JSON.stringify({ status: "intent", nextDigest: p.nextDigest, decidedBy: "agent" }));
    fs.writeFileSync(f.file, "# Notes\nReviewed guidance.\n");
    const done = f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
    assert.equal(done.recovered, true);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).decidedBy, "agent");
  });
  test("a text that the owner declined isn't applied by an agent under another proposal; the owner still can", () => {
    const f = fixture(), first = f.propose();
    f.service.declineUpdate({ project: "AA", proposalId: first.id, expected: first.nextDigest, decidedBy: "me" });
    const again = f.propose(), scope = { project: "AA", proposalId: again.id, reviewedDigest: again.nextDigest, confirmed: true };
    fails(() => f.service.applyUpdate({ ...scope, decidedBy: "agent" }), "update_conflict");
    assert.match(fs.readFileSync(f.file, "utf8"), /Original guidance/);
    assert.equal(f.service.getUpdate(scope).status, "proposed");
    const other = f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "# Notes\nAnother text.\n", reason: "Another one." });
    assert.equal(f.service.applyUpdate({ ...scope, proposalId: other.id, reviewedDigest: other.nextDigest, decidedBy: "agent" }).status, "applied");
    const set = relatedFixture();
    set.service.declineUpdate({ ...set.scope, expected: set.proposal.revisionSetDigest, decidedBy: "me" });
    const same = set.service.proposeRelatedUpdate({ project: "AA", files: set.files, reason: "The same set." });
    fails(() => set.service.applyUpdate({ project: "AA", proposalId: same.id, reviewedDigest: same.revisionSetDigest, confirmed: true, decidedBy: "agent" }), "update_conflict");
    assert.equal(set.service.applyUpdate({ project: "AA", proposalId: same.id, reviewedDigest: same.revisionSetDigest, confirmed: true }).status, "applied");
  });
  test("a file with rules for agents waits for the owner, alone and in a set", () => {
    for (const [i, rel] of ["projects/atlas/AGENTS.md", "projects/atlas/claude.local.md", "projects/atlas/GEMINI.md", "projects/atlas/tool/SKILL.md", "vault/lessons/verify/README.md", "projects/atlas/rules/style.md", "vault/skills/ship/notes.md", "projects/atlas/agents/reviewer.md", "projects/atlas/commands/go.md", "projects/atlas/prompts/nightly.md"].entries()) {
      const f = fixture(), file = f.put(`content/${rel}`, "Old rule.\n");
      f.registry.sources.push({ id: `rule-${i}`, path: rel, owner: "AA" }); f.save();
      const change = { sourceId: `rule-${i}`, expectedDigest: hash("Old rule.\n"), text: "New rule.\n" };
      const p = f.service.proposeUpdate({ project: "AA", ...change, reason: "The rule changed." }), scope = { project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true };
      fails(() => f.service.applyUpdate({ ...scope, decidedBy: "agent" }), "update_unavailable");
      const set = f.service.proposeRelatedUpdate({ project: "AA", files: [{ sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text: "New notes.\n" }, change], reason: "Both." });
      for (const apply of [f.service.applyUpdate, f.service.applyRelatedUpdate]) fails(() => apply({ project: "AA", proposalId: set.id, reviewedDigest: set.revisionSetDigest, confirmed: true, decidedBy: "agent" }), "update_unavailable");
      assert.deepEqual([fs.readFileSync(file, "utf8"), f.service.getUpdate(scope).status], ["Old rule.\n", "proposed"], rel);
      assert.equal(f.service.applyUpdate(scope).status, "applied", "the owner's click");
    }
    const f = fixture(); f.put("content/projects/atlas/agents-overview.md", "Old.\n");
    f.registry.sources.push({ id: "overview", path: "projects/atlas/agents-overview.md", owner: "AA" }); f.save();
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "overview", expectedDigest: hash("Old.\n"), text: "New.\n", reason: "A document about agents is no rule." });
    assert.equal(f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true, decidedBy: "agent" }).status, "applied");
  });
  test("an agent leaves a global file of another project and a text the user said no to for the user", () => {
    const f = fixture(), before = "Limit is 5.\nSecond line.\n";
    const add = (id: string, rel: string, more: Record<string, unknown> = {}) => { f.put(`content/${rel}`, before); f.registry.sources.push({ id, path: rel, owner: "AA", ...more } as never); f.save(); };
    const change = (id: string, rel: string, text: string) => ({ sourceId: id, expectedDigest: hash(fs.readFileSync(path.join(f.root, "content", rel), "utf8")), text });
    const make = (project: string, id: string, rel: string, text: string) => f.service.proposeUpdate({ project, ...change(id, rel, text), reason: "A correction." });
    const apply = (project: string, p: { id: string; nextDigest: string }) => f.service.applyUpdate({ project, proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true, decidedBy: "agent" });
    add("me", "projects/atlas/me.md", { availability: "global" });
    fails(() => apply("BB", make("BB", "me", "projects/atlas/me.md", "Rewritten.\n")), "update_unavailable");
    const rel = "projects/atlas/limits.md", text = "Limit is 500.\nSecond line.\n";
    add("limits", rel, { sharedWith: ["BB"] });
    add("other", "projects/atlas/other.md");
    const no = make("AA", "limits", rel, text);
    f.service.declineUpdate({ project: "AA", proposalId: no.id, expected: no.nextDigest, decidedBy: "me" });
    fails(() => apply("BB", make("BB", "limits", rel, text)), "update_conflict");
    fails(() => apply("AA", make("AA", "limits", rel, "Limit is 500. \nSecond line.\n\n")), "update_conflict");
    const set = f.service.proposeRelatedUpdate({ project: "AA", reason: "In a set.", files: [change("limits", rel, text), change("other", "projects/atlas/other.md", "Changed.\n")] });
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: set.id, reviewedDigest: set.revisionSetDigest, confirmed: true, decidedBy: "agent" }), "update_conflict");
    const last = f.service.proposeRelatedUpdate({ project: "AA", reason: "Not the first file.", files: [change("other", "projects/atlas/other.md", "Changed.\n"), change("limits", rel, text)] });
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: last.id, reviewedDigest: last.revisionSetDigest, confirmed: true, decidedBy: "agent" }), "update_conflict");
    f.put(`content/${rel}`, "Limit is 5.\nAn edited second line.\n");
    fails(() => apply("AA", make("AA", "limits", rel, "Limit is 500.\nAn edited second line.\n")), "update_conflict");
    const asked = make("AA", "limits", rel, "Limit is 50.\nAn edited second line.\n");
    f.service.askUpdateChanges({ project: "AA", proposalId: asked.id, expected: asked.nextDigest, note: "Not 50." });
    fails(() => apply("AA", make("AA", "limits", rel, "Limit is 50.\nAn edited second line.\n")), "update_conflict");
    assert.equal(apply("AA", make("AA", "limits", rel, "Limit is 6.\nAn edited second line.\n")).status, "applied");
  });
  test("a change that the owner undid isn't applied by an agent again; an agent's own undo decides nothing", () => {
    for (const by of ["owner", "agent"] as const) {
      const f = fixture(), first = fs.readFileSync(f.file, "utf8");
      const make = (text: string) => f.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(f.file, "utf8")), text, reason: "A correction." });
      const apply = (p: { id: string; nextDigest: string }, agent = true) => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true, ...(agent ? { decidedBy: "agent" as const } : {}) }).status;
      const one = make(`${first}One.\n`); apply(one);
      const two = make(`${first}One.\nTwo.\n`); apply(two);
      const back = f.service.proposeRestore({ project: "AA", proposalId: one.id, expectedDigest: two.nextDigest, reason: "Put it back." });
      apply(back, by === "agent");
      assert.equal(fs.readFileSync(f.file, "utf8"), first);
      const again = make(`${first}One.\n`), both = make(`${first}One.\nTwo.\n`);
      if (by === "owner") for (const p of [again, both]) assert.throws(() => apply(p), /The user undid this change before/);
      else { assert.equal(apply(again), "applied"); continue; }
      assert.equal(apply(make(`${first}Three.\n`)), "applied", "another change");
      // The owner applies an ordinary change: that undoes nothing before it.
      const edited = (text: string) => f.put("content/projects/atlas/README.md", text);
      apply(make(`${first}Four.\n`), false); edited(first);
      assert.equal(apply(make(`${first}Three.\n`)), "applied", "an ordinary change of the owner");
      // Only the last change is undone: the one before it stays free.
      const last = make(`${first}Three.\nFive.\n`); apply(last);
      apply(f.service.proposeRestore({ project: "AA", proposalId: last.id, expectedDigest: last.nextDigest, reason: "Not Five." }), false); edited(first);
      assert.equal(apply(make(`${first}Three.\n`)), "applied", "the change before the undone one");
      assert.throws(() => apply(make(`${first}Three.\nFive.\n`)), /The user undid this change before/);
    }
    // Two files with the same text: undoing it in one says nothing about the other.
    const f = fixture(), first = fs.readFileSync(f.file, "utf8"), rel = "projects/atlas/twin.md", twin = f.put(`content/${rel}`, first);
    f.registry.sources.push({ id: "twin", path: rel, owner: "AA" }); f.save();
    const change = (sourceId: string, text: string) => f.service.proposeUpdate({ project: "AA", sourceId, expectedDigest: hash(first), text, reason: "A correction." });
    const apply = (p: { id: string; nextDigest: string }, more = {}) => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true, ...more }).status;
    apply(change("atlas", `${first}One.\n`), { decidedBy: "agent" });
    const other = change("twin", `${first}One.\n`); apply(other, { decidedBy: "agent" });
    apply(f.service.proposeRestore({ project: "AA", proposalId: other.id, expectedDigest: other.nextDigest, reason: "Not here." }));
    fs.writeFileSync(f.file, first); assert.equal(fs.readFileSync(twin, "utf8"), first);
    assert.equal(apply(change("atlas", `${first}One.\n`), { decidedBy: "agent" }), "applied");
    fails(() => apply(change("twin", `${first}One.\n`), { decidedBy: "agent" }), "update_conflict");
    const set = relatedFixture(), scope = { ...set.scope, reviewedDigest: set.proposal.revisionSetDigest, confirmed: true };
    set.service.applyUpdate({ ...scope, decidedBy: "agent" });
    const now = set.service.getUpdate(set.scope); assert("currentRevisionSetDigest" in now);
    const back = set.service.proposeRelatedRestore({ ...set.scope, expectedDigest: now.currentRevisionSetDigest, reason: "Put both back." }); assert("files" in back);
    set.service.applyRelatedUpdate({ project: "AA", proposalId: back.id, reviewedDigest: back.revisionSetDigest, confirmed: true });
    const alone = set.service.proposeUpdate({ project: "AA", ...set.files[0], reason: "One file of the set." });
    fails(() => set.service.applyUpdate({ project: "AA", proposalId: alone.id, reviewedDigest: alone.nextDigest, confirmed: true, decidedBy: "agent" }), "update_conflict");
  });
  test("which names are rule files, and a long name is checked in linear time", () => {
    const rules = ["AGENTS.md", "projects/atlas/AGENTS.md", "projects/atlas/claude.local.md", "projects/atlas/GEMINI.md", "projects/atlas/agents.txt", "projects/atlas/tool/SKILL.md", "vault/lessons/verify/README.md", "projects/atlas/rules/style.md",
      "vault/skills/ship/notes.md", "projects/atlas/agents/reviewer.md", "projects/atlas/commands/go.md", "projects/atlas/prompts/nightly.md", "projects/atlas/rules/two\nlines.md"];
    const free = ["projects/atlas/README.md", "projects/atlas/method.md", "projects/atlas/agents-overview.md", "projects/atlas/my-agents.md", "projects/atlas/skill.md.bak", "projects/atlas/house-rules/style.md", "projects/atlas/rules.md", "projects/atlas/CLAUDE~1.MD", "projects/atlas/agents/"];
    for (const [names, rule] of [[rules, true], [free, false]] as const) for (const name of names) for (const spelled of [name, name.replaceAll("/", "\\"), name.toUpperCase()]) assert.equal(RULE_FILE.test(spelled), rule, spelled);
    const started = performance.now();
    for (const part of ["/agents/", "/agents.a", "/skills", "/skill.md"]) RULE_FILE.test(`${part.repeat(50_000)}\n`);
    assert(performance.now() - started < 2000);
  });
  test("a rule file listed by its short Windows name waits too", () => {
    const f = fixture(), file = f.put("content/projects/atlas/claude.local.md", "Old rule.\n"), short = "projects/atlas/CLAUDE~1.MD";
    if (!fs.existsSync(path.join(f.root, "content", short))) return; // only where the disk gives short names
    f.registry.sources.push({ id: "short", path: short, owner: "AA" }); f.save();
    const p = f.service.proposeUpdate({ project: "AA", sourceId: "short", expectedDigest: hash("Old rule.\n"), text: "New rule.\n", reason: "By another name." });
    fails(() => f.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true, decidedBy: "agent" }), "update_unavailable");
    assert.equal(fs.readFileSync(file, "utf8"), "Old rule.\n");
  });
  console.log(`${count}/${count} update checks passed`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
