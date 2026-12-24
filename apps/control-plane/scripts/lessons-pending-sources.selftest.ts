// @selftest react-server
// Self-test: the sources of a lesson that waits (lib/data/lessons.ts). A new or changed lesson has the
// `sources:` of its current file, the text its digest covers; a removal has the last approved lesson's.
// Temp workspace only.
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
  const state = getLessonsState();
  const kinds = Object.fromEntries(state.approvals.map((p) => [p.id, p.kind]));
  assert.deepEqual(kinds, { "brand-new": "new", changed: "change", removed: "removal" });
  assert.deepEqual(state.pendingSources["brand-new"], ["notes/brand-new.md", "https://example.test/new", "memory: feedback_x.md"], "a new lesson shows its own file's sources");
  assert.deepEqual(state.pendingSources.changed, ["notes/new-source-a.md", "notes/new-source-b.md"], "a changed lesson shows the proposed file's sources, not the approved ones");
  assert.deepEqual(state.pendingSources.removed, ["notes/removed-source.md", "https://example.test/removed"], "a removal shows the last approved lesson's sources");
  assert.equal(state.expiryDays, 30);
  console.log("lessons pending sources selftest: 5 checks passed");
  fs.rmSync(workspace, { recursive: true, force: true });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
