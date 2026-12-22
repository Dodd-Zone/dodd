// @selftest react-server
// Self-test: what a pending lesson card is built from (lib/data/lessons.ts). A new or changed lesson shows the
// `sources:` of its current file, the text its digest covers; a removal shows the last approved lesson's; a
// delivery words for "live now" and "after approval" never say "Not delivered" while
// the approved version is live. Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/lessons-pending-sources.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-pending-sources-"));
process.env.DODD_HOME = workspace;
const lessonsDir = path.join(workspace, "content", "vault", "lessons");
const lesson = (id: string, sources: string[], extra = "") => {
  fs.mkdirSync(path.join(lessonsDir, id), { recursive: true });
  fs.writeFileSync(
    path.join(lessonsDir, id, "README.md"),
    `---\ntype: lesson\nid: ${id}\ntitle: Title ${id}\nsummary: Summary ${id}.\ncategory: action\nstatus: active\nseverity: medium\ntriggers:\n  tools: ["^Bash$"]\ncreated: 2026-10-01\nlast_verified: 2026-10-23\nsources:\n${sources.map((s) => `  - ${JSON.stringify(s)}`).join("\n")}\n${extra}---\n\nBody.\n`,
  );
};

void (async () => {
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "{}\n");
  lesson("changed", ["notes/old-source.md"]);
  lesson("removed", ["notes/removed-source.md", "https://example.test/removed"]);
  const lessons = await import("@dodd/lessons");
  lessons.createBaseline(workspace, (id: string) => fs.readFileSync(path.join(lessonsDir, id, "README.md"), "utf8"));
  lesson("changed", ["notes/new-source-a.md", "notes/new-source-b.md"], "guard: ask\n"); // an activation field changed
  lesson("brand-new", ["notes/brand-new.md", "https://example.test/new", "memory: feedback_x.md"]);
  fs.rmSync(path.join(lessonsDir, "removed"), { recursive: true });

  const { getLessonsState } = await import("../lib/data/lessons");
  const { deliveryPair } = await import("../lib/lesson-delivery");
  const state = getLessonsState();
  const kinds = Object.fromEntries(state.approvals.map((p) => [p.id, p.kind]));
  assert.deepEqual(kinds, { "brand-new": "new", changed: "change", removed: "removal" });
  assert.deepEqual(state.pendingSources["brand-new"], ["notes/brand-new.md", "https://example.test/new", "memory: feedback_x.md"], "a new lesson shows its own file's sources");
  assert.deepEqual(state.pendingSources.changed, ["notes/new-source-a.md", "notes/new-source-b.md"], "a changed lesson shows the proposed file's sources, not the approved ones");
  assert.deepEqual(state.pendingSources.removed, ["notes/removed-source.md", "https://example.test/removed"], "a removal shows the last approved lesson's sources");
  assert.equal(state.expiryDays, 30);

  const by = Object.fromEntries(state.approvals.map((p) => [p.id, deliveryPair(p)]));
  assert.equal(by["brand-new"].live.word, "Not delivered");
  assert.equal(by["brand-new"].after.word, "Advisory");
  assert.equal(by.changed.live.word, "Advisory", "the approved version is live");
  assert.equal(by.changed.after.word, "Guard: asks");
  assert.equal(by.removed.live.word, "Advisory", "a removal keeps delivering until it is approved");
  assert.equal(by.removed.after.word, "Removed");
  console.log("lessons pending sources selftest: 11 checks passed");
  fs.rmSync(workspace, { recursive: true, force: true });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
