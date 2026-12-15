// Self-test: an applied or reconciled knowledge update publishes one short shareable outcome.
//   node --import tsx src/knowledge-outcomes.selftest.ts   (from packages/project-context)
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { readOutcome } from "@dodd/core-lib/outcomes";
import { readActivity } from "@dodd/tasks";
import { createProjectContextService, ProjectContextError } from "./index.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-knowledge-outcomes-"));
let n = 0;
const ok = (c: unknown, m: string) => { n += 1; assert.ok(c, m); };
const eq = (a: unknown, b: unknown, m: string) => { n += 1; assert.deepEqual(a, b, m); };
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function fixture() {
  const root = path.join(tmp, randomUUID());
  const put = (rel: string, text: string) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n");
  const first = put("content/projects/atlas/README.md", "# Notes\nOriginal guidance with a private detail: hunter2secret.\n");
  const second = put("content/projects/atlas/method.md", "Original method.\n");
  const registry = { version: 1, sources: [{ id: "atlas", path: "projects/atlas/README.md", owner: "AA" }, { id: "atlas-method", path: "projects/atlas/method.md", owner: "AA" }] };
  put("project-context.yaml", stringify(registry));
  const service = createProjectContextService({ workspaceRoot: root });
  const text = (file: string) => fs.readFileSync(file, "utf8");
  return { root, put, first, second, service, text, outDir: path.join(root, "content", "outcomes", "knowledge") };
}
const files = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

try {
  // One-file update.
  const a = fixture();
  eq(a.service.updateQueueState(), "absent", "no knowledge-updates folder: absent");
  fs.mkdirSync(path.join(a.root, ".dodd", "knowledge-updates"), { recursive: true, mode: 0o700 }); // owner-only, as the service requires on POSIX
  eq(a.service.updateQueueState(), "empty", "an existing folder with no proposal is empty");
  const p = a.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(a.text(a.first)), text: "# Notes\nReviewed guidance.\n", reason: "Clarify the guidance" });
  eq(files(a.outDir), [], "a proposal alone publishes nothing");
  eq(a.service.updateQueueState(), "present", "a queue with a proposal is present");
  const apply = () => a.service.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
  ok(!apply().alreadyApplied, "the update applies");
  eq(files(a.outDir), [`${p.id}.md`], "one outcome for the effect");
  const body = fs.readFileSync(path.join(a.outDir, `${p.id}.md`), "utf8");
  ok(body.includes('store: "knowledge"') && body.includes('effect: "applied"') && body.includes('subject: "project AA"') && body.includes("Applied knowledge update") && !body.includes("Clarify the guidance"), "project, effect and reason are recorded");
  ok(!body.includes("hunter2secret") && !body.includes("projects/atlas") && !body.includes("Reviewed guidance"), "no source text and no path in the outcome");
  ok(apply().alreadyApplied, "a repeat apply reports the earlier apply");
  eq(files(a.outDir), [`${p.id}.md`], "the repeat adds no second file");
  ok(fs.readFileSync(path.join(a.outDir, `${p.id}.md`), "utf8") === body, "and rewrites nothing");

  // A refused apply is not an effect.
  const b = fixture();
  const stale = b.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(b.text(b.first)), text: "# Notes\nNew.\n", reason: "Stale proposal" });
  fs.writeFileSync(b.first, "changed elsewhere\n");
  assert.throws(() => b.service.applyUpdate({ project: "AA", proposalId: stale.id, reviewedDigest: stale.nextDigest, confirmed: true }), (e) => e instanceof ProjectContextError && e.code === "update_conflict");
  n += 1;
  eq(files(b.outDir), [], "a conflict publishes nothing");

  // A failed publish leaves the apply intact; the next apply call publishes the outcome.
  const c = fixture();
  const pc = c.service.proposeUpdate({ project: "AA", sourceId: "atlas", expectedDigest: hash(c.text(c.first)), text: "# Notes\nLater.\n", reason: "Retry me" });
  c.put("content/outcomes", "a file where the folder belongs");
  const applyC = () => c.service.applyUpdate({ project: "AA", proposalId: pc.id, reviewedDigest: pc.nextDigest, confirmed: true });
  ok(!applyC().alreadyApplied && c.text(c.first) === "# Notes\nLater.\n", "the source is updated although the outcome could not be written");
  ok(readActivity(path.join(c.root, ".dodd"), {}).some((e) => e.kind === "outcome.unpublished" && e.ref === pc.id), "the outcome that could not be written is recorded in Activity");
  fs.rmSync(path.join(c.root, "content", "outcomes"));
  ok(applyC().alreadyApplied, "the retry sees the receipt");
  eq(readOutcome(c.root, "knowledge", pc.id).state, "present", "and publishes the outcome the first attempt could not");

  // Related update (two files), then an interrupted one that is reconciled.
  const d = fixture();
  const files2 = [
    { sourceId: "atlas", expectedDigest: hash(d.text(d.first)), text: "Revised guide.\n" },
    { sourceId: "atlas-method", expectedDigest: hash(d.text(d.second)), text: "Revised method.\n" },
  ];
  const related = d.service.proposeRelatedUpdate({ project: "AA", files: files2, reason: "Keep the guide and its method in sync" });
  d.service.applyRelatedUpdate({ project: "AA", proposalId: related.id, reviewedDigest: related.revisionSetDigest, confirmed: true });
  ok(fs.readFileSync(path.join(d.outDir, `${related.id}.md`), "utf8").includes("Applied 2-file knowledge update") && !fs.readFileSync(path.join(d.outDir, `${related.id}.md`), "utf8").includes("Keep the guide"), "a related update is one outcome with its file count");

  const e = fixture();
  const e2 = [
    { sourceId: "atlas", expectedDigest: hash(e.text(e.first)), text: "Revised guide.\n" },
    { sourceId: "atlas-method", expectedDigest: hash(e.text(e.second)), text: "Revised method.\n" },
  ];
  const inter = e.service.proposeRelatedUpdate({ project: "AA", files: e2, reason: "Interrupted pair" });
  fs.writeFileSync(e.first, e2[0].text);
  fs.writeFileSync(e.second, e2[1].text);
  const receipt = path.join(e.root, ".dodd", "knowledge-updates", `${inter.id}.receipt.json`);
  fs.writeFileSync(receipt, JSON.stringify({ status: "intent", revisionSetDigest: inter.revisionSetDigest, files: inter.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) }));
  eq(files(e.outDir), [], "an interrupted apply has no outcome yet");
  const blocked = path.join(e.root, "content", "outcomes");
  fs.mkdirSync(blocked, { recursive: true });
  fs.writeFileSync(path.join(blocked, "knowledge"), "a file where the folder belongs");
  eq(e.service.reconcileUpdate({ project: "AA", proposalId: inter.id }).status, "reconciled", "reconcile settles it");
  eq(readOutcome(e.root, "knowledge", inter.id).state, "invalid", "although its outcome could not be written");
  fs.rmSync(path.join(blocked, "knowledge"));
  const again = e.service.reconcileUpdate({ project: "AA", proposalId: inter.id });
  ok(again.status === "reconciled" && (again as { alreadyReconciled?: boolean }).alreadyReconciled === true, "reconciling again changes nothing in the update");
  ok(fs.readFileSync(path.join(e.outDir, `${inter.id}.md`), "utf8").includes('effect: "reconciled"'), "and that is the outcome");
  eq(files(e.outDir), [`${inter.id}.md`], "one file");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`knowledge outcomes selftest: ${n} checks passed`);
