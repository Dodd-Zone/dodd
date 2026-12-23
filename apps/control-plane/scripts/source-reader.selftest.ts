// Self-test: the source reader's "Propose a change" and open proposals (3.3c-3; contract-review.md,
// frames 0138 and 0140). Pins:
//   - which proposals show for a source (open ones that start from it) and with which words;
//   - that the editor is only offered with the whole document in hand (a partial read could propose
//     replacing a document with a truncated copy), and not for a document too large for the page;
//   - the exact request: the engine's `propose` keys, a trimmed reason, never `apply`;
//   - the panel: a disabled action says why (linked), a changed text and a reason enable it, nothing
//     is said to be applied, a second proposal on the same source is warned about;
//   - the page wiring, and that nothing claims a source is "protected" (the engine has no such marker).
// Run: node --import tsx scripts/source-reader.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import os from "node:os";
import { createHash } from "node:crypto";
import { createProjectContextService } from "@dodd/project-context";
import { EDIT_LIMIT, editableText, openProposalsFor, proposeBody } from "../lib/source-proposals";
import { isOpen } from "../lib/review-index";
import { loadProjectInspector } from "../lib/project-context-inspector";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { SourceProposals } = await import("../components/library/SourceProposals");
const { ProposePanel } = await import("../components/library/ProposeChange");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failed.push(name); console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 10).join("\n")}`); }
};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
type Status = "proposed" | "conflict" | "interrupted" | "applied" | "unavailable";
/** A proposal summary as listAllUpdates gives it: its project, every file it concerns, and a set's receipt. */
const row = (id: string, paths: string[], status: Status, extra: Partial<{ project: string; receipt: "intent" | "applied" | "reconciled" }> = {}) =>
  ({ id, project: "ATL", sourceId: "s", path: paths[0], paths, reason: `Reason ${id}`, createdAt: "2026-12-01T10:00:00Z", status, ...extra });
const NOTES = "projects/atlas/notes.md";

check("open proposals that include this source, with the Review page's words", () => {
  const items = openProposalsFor("ATL", { path: NOTES }, [
    row("p1", [NOTES], "proposed"), row("p2", [NOTES], "conflict"), row("p3", [NOTES], "interrupted"),
    row("p4", [NOTES], "applied"), row("p5", [NOTES], "unavailable"), row("p6", ["projects/atlas/other.md"], "proposed"),
  ]);
  assert.deepEqual(items.map((i) => [i.id, i.word]), [["p1", "Pending: not attempted"], ["p2", "Blocked: base changed"], ["p3", "Interrupted: needs reconciling"]]);
  assert.equal(items[0].href, "/review/updates?project=ATL&proposalId=p1");
  assert.deepEqual(openProposalsFor("ATL", { path: "projects/atlas/nothing.md" }, [row("p1", [NOTES], "proposed")]), []);
});

check("a set is listed under every file it includes, not only its first", () => {
  const set = row("set", ["projects/atlas/first.md", NOTES, "projects/atlas/third.md"], "proposed");
  for (const path of set.paths) assert.deepEqual(openProposalsFor("ATL", { path }, [set]).map((i) => i.id), ["set"], path);
  assert.deepEqual(openProposalsFor("ATL", { path: "projects/atlas/fourth.md" }, [set]), []);
});

check("a set applied and then changed is not open: it is History on the Review page, and not listed here", () => {
  const changed = row("changed", [NOTES, "projects/atlas/second.md"], "conflict", { receipt: "applied" });
  assert.deepEqual(openProposalsFor("ATL", { path: NOTES }, [changed]), []);
  assert.equal(isOpen(changed), false);
  const blocked = row("blocked", [NOTES, "projects/atlas/second.md"], "conflict");
  assert.deepEqual(openProposalsFor("ATL", { path: "projects/atlas/second.md" }, [blocked]).map((i) => i.word), ["Blocked: base changed"], "blocked (no receipt) is open, under its later file too");
});

check("another project's proposals, and an external-root source, are never listed", () => {
  assert.deepEqual(openProposalsFor("ATL", { path: NOTES }, [row("p1", [NOTES], "proposed", { project: "BCN" })]), []);
  assert.deepEqual(openProposalsFor("ATL", { path: NOTES, rootId: "repo" }, [row("p1", [NOTES], "proposed")]), [], "an external file is not a content file a proposal can concern");
});

check("the editor is offered only with the whole document in hand", () => {
  assert.equal(editableText("abc", 3), "yes");
  assert.equal(editableText(undefined, 3), "unavailable", "a paged raw view has no whole text");
  assert.equal(editableText("abc", 10), "partial", "the source changed while it was read: the text is cut short");
  assert.equal(editableText("a".repeat(EDIT_LIMIT), EDIT_LIMIT), "yes", "exactly at the limit");
  assert.equal(editableText("a".repeat(EDIT_LIMIT + 1), EDIT_LIMIT + 1), "too-large");
});

check("the request is the engine's propose with a trimmed reason, and never an apply", () => {
  const body = proposeBody({ project: "ATL", sourceId: "atlas-notes", digest: "d".repeat(64), text: "New text.\n", reason: "  Clarify the procedure.  " });
  assert.deepEqual(body, { action: "propose", project: "ATL", sourceId: "atlas-notes", expectedDigest: "d".repeat(64), text: "New text.\n", reason: "Clarify the procedure." });
  assert.ok(!("confirmed" in body) && !("reviewedDigest" in body));
});

check("open proposals: the title is the link, the word has a glyph, and nothing renders without any", () => {
  assert.equal(html(h(SourceProposals, { items: [] })), "");
  const out = html(h(SourceProposals, { items: openProposalsFor("ATL", { path: NOTES }, [row("p1", [NOTES], "interrupted")]) }));
  assert.match(out, /<a href="\/review\/updates\?project=ATL&amp;proposalId=p1">Reason p1<\/a>/);
  assert.match(out, /data-role="danger"><span aria-hidden="true">■<\/span> Interrupted: needs reconciling/);
  assert.match(out, /<h4>Open in Review<\/h4>/);
});

const panel = (over: Partial<Parameters<typeof ProposePanel>[0]> = {}) =>
  html(h(ProposePanel, { open: true, onToggle: () => {}, draft: "old", onDraft: () => {}, reason: "", onReason: () => {}, changed: false, busy: false, message: "", onSubmit: () => {}, openCount: 0, ...over }));
/** The visible reason the "Prepare proposal" button points at with aria-describedby, or null when it has none. */
const reasonFor = (out: string): string | null => {
  const id = out.match(/<button[^>]*aria-describedby="([^"]+)"[^>]*><span>(?:Prepare proposal|Preparing…)/)?.[1];
  if (!id) return null;
  return out.match(new RegExp(`id="${id}"[^>]*>([^<]+)<`))?.[1] ?? null;
};

check("closed: only the button, a disclosure, and the sentence that nothing is applied", () => {
  const out = panel({ open: false });
  assert.match(out, /aria-expanded="false"[^>]*>|>Propose a change<\/span>/);
  assert.match(out, /Nothing is applied: this prepares a proposal you review and apply on its own page\./);
  assert.doesNotMatch(out, /<textarea/);
});

check("open: the new text and the reason are labelled fields, and the action says why it is disabled", () => {
  const out = panel();
  assert.match(out, /<label class="c-field-label" for="([^"]+)">New text<\/label><textarea[^>]*id="\1"/);
  assert.match(out, /The whole document, as it should read after the change\./);
  assert.match(out, /Reason<span class="c-field-req"> \(required\)<\/span>/);
  assert.equal(reasonFor(out), "Change the text first.", out);
  assert.equal(reasonFor(panel({ changed: true })), "Say why you are changing it.");
  assert.equal(reasonFor(panel({ changed: true, reason: "   " })), "Say why you are changing it.", "a blank reason is not a reason");
  assert.equal(reasonFor(panel({ changed: true, reason: "Clearer.", busy: true })), "Preparing: wait for the result.");
});

check("a document that changed under the draft can't be proposed over, and offers its new version", () => {
  const out = panel({ changed: true, reason: "Clearer.", onRestart: () => {} });
  assert.match(out, /This document has changed since you began to write/);
  assert.match(out, /Start from the new version/);
  assert.equal(reasonFor(out), "The document has changed since you began.");
});

check("a changed text and a reason enable it, with no reason shown", () => {
  const out = panel({ changed: true, reason: "Clearer." });
  assert.match(out, /<button[^>]*class="c-btn c-btn--primary c-btn--lg"[^>]*><span>Prepare proposal/, "the button is there");
  assert.doesNotMatch(out, /<button[^>]*disabled[^>]*><span>Prepare proposal/);
  assert.equal(reasonFor(out), null);
  assert.match(out, /c-btn--primary c-btn--lg/);
});

check("a failure is announced; a second proposal on the same source is warned about", () => {
  assert.match(panel({ message: "The source changed; read it again before proposing an update." }), /<p role="alert">The source changed; read it again before proposing an update\.<\/p>/);
  assert.doesNotMatch(panel(), /role="note"/);
  assert.match(panel({ openCount: 1 }), /1 open proposal already starts from this source\. A second one is based on the same current text: review the open one first\./);
  assert.match(panel({ openCount: 2 }), /2 open proposals already start from this source/);
});

check("the page shows this only for a registered project's readable source, and never calls a source protected", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const page = fs.readFileSync(path.join(here, "..", "app", "projects", "[key]", "tabs", "context", "ContextTab.tsx"), "utf8");
  assert.ok(page.includes('<SourceChange readable={data.project?.status === "registered" && data.read.source.status === "ready"}'));
  assert.ok(page.includes("editableText(rv.fullText, rv.totalChars)"));
  assert.ok(page.includes("openProposalsFor(project, source, proposals)"));
  assert.ok(page.includes("data.proposals.filter(isOpen)") && !/const OPEN\b/.test(page), "the Knowledge updates list splits open from closed the same way");
  assert.ok(page.includes('u.receipt ? "Changed since applied" : "Blocked: base changed"'), "and uses the Review page's words for a conflict");
  // The text this slice puts on screen never says "protected": the engine has no such marker for a source.
  const added = page.slice(page.indexOf("function SourceChange"), page.indexOf("export function ContextTab"));
  assert.ok(added.length > 200);
  const shown = [added, panel({ openCount: 2, message: "x", changed: true, reason: "r" }), html(h(SourceProposals, { items: openProposalsFor("ATL", { path: NOTES }, [row("p", [NOTES], "proposed")]) }))].join("\n");
  assert.doesNotMatch(shown, /protected/i);
  const client = fs.readFileSync(path.join(here, "..", "components", "library", "ProposeChange.tsx"), "utf8");
  assert.ok(client.includes('fetch("/api/knowledge-updates"') && client.includes("proposeBody({") && !/action:\s*"apply"/.test(client));
});

// ---- The inspector, through the real engine ----
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-source-reader-"));
const put = (rel: string, text: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
const files = ["first", "second", "solo"].map((n) => ({ id: n, file: put(`content/projects/atlas/${n}.md`, `# ${n}\nOriginal.\n`), path: `projects/atlas/${n}.md` }));
put("project-context.yaml", JSON.stringify({ version: 1, sources: files.map((f) => ({ id: f.id, path: f.path, owner: "AA" })) }));
const svc = createProjectContextService({ workspaceRoot: root });
const text = (f: { file: string }) => fs.readFileSync(f.file, "utf8");
const pending = svc.proposeRelatedUpdate({ project: "AA", reason: "A pending set", files: files.slice(0, 2).map((f) => ({ sourceId: f.id, expectedDigest: sha(text(f)), text: `${text(f)}- Added.\n` })) });
const solo = svc.proposeUpdate({ project: "AA", sourceId: "solo", expectedDigest: sha(text(files[2])), text: `${text(files[2])}- Added.\n`, reason: "A single file" });
svc.applyUpdate({ project: "AA", proposalId: solo.id, reviewedDigest: solo.nextDigest, confirmed: true });

check("the inspector hands the page every file of a proposal, and the page finds a set under its later file", () => {
  const data = loadProjectInspector(root, { project: "AA" });
  const mine = data.proposals.find((u) => u.id === pending.id)!;
  assert.deepEqual(mine.paths, [files[0].path, files[1].path]);
  assert.equal(data.proposalsTotal, 2);
  assert.deepEqual(openProposalsFor("AA", { path: files[1].path }, data.proposals).map((i) => i.id), [pending.id], "the second file of the set");
  assert.deepEqual(openProposalsFor("AA", { path: files[2].path }, data.proposals), [], "the single file was applied: History");
  assert.deepEqual(loadProjectInspector(root, { project: "BB" }).proposals, [], "another project sees none of them");
});

check("a set applied and then changed leaves the open list, through the real engine", () => {
  svc.applyRelatedUpdate({ project: "AA", proposalId: pending.id, reviewedDigest: pending.revisionSetDigest, confirmed: true });
  assert.deepEqual(openProposalsFor("AA", { path: files[1].path }, loadProjectInspector(root, { project: "AA" }).proposals).map((i) => i.id), [], "applied: not open");
  fs.writeFileSync(files[1].file, "# second\nOriginal.\n");
  const after = loadProjectInspector(root, { project: "AA" }).proposals.find((u) => u.id === pending.id)!;
  assert.equal(after.status, "conflict");
  assert.equal(after.receipt, "applied");
  assert.equal(isOpen(after), false);
  assert.deepEqual(openProposalsFor("AA", { path: files[0].path }, [after]), [], "applied then changed: not offered as open under any of its files");
});

check("the inspector reads every project's proposals in one listing, never listUpdates per project", () => {
  const inspector = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "project-context-inspector.ts"), "utf8");
  assert.ok(inspector.includes("service.listAllUpdates({ limit: 500 })") && !inspector.includes(".listUpdates("));
  assert.ok(inspector.includes("older ones for this project may be missing"), "and says so when the listing is cut");
});
fs.rmSync(root, { recursive: true, force: true });

console.log(`\nsource-reader selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(`failed: ${failed.join("; ")}`); process.exit(1); }
})();
