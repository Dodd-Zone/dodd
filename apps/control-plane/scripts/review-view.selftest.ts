// Self-test: the knowledge-update review page (contract-review.md), rendered to
// static markup. It pins:
//   - the status word and colour role for every engine state (frames 0031, 0032,
//     0095, 0101), and that no state says "Skipped", "Failed" or "Owner
//     authenticated" (errata E2, E10; the engine has no failed outcome);
//   - the per-file outcome words, including "Unknown" for an interrupted write;
//   - why Apply is unavailable, and that a single file's interrupted apply stays
//     appliable (applying again is how it is recovered);
//   - the decision panel: a disabled primary action points at a visible reason;
//   - every file's removed and added text on the page, numbered from the line
//     where the change begins, with a truncated file blocking approval.
// Run: node --import tsx scripts/review-view.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyBlock, fileOutcomeWord, fullyShown, restoreOffer, reviewState, toReviewModel, type ReviewFile, type ReviewModel } from "../lib/review-state";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { ReviewView, digestRows } = await import("../app/review/updates/ReviewView");
const { RevisionDetails } = await import("../app/review/updates/RevisionDetails");
const { RelatedFileDiffs } = await import("../app/review/updates/RelatedFileDiffs");
const { ApplyPanel, ReconcilePanel, applyMessage, effectSentence } = await import("../app/review/updates/ApplyUpdate");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failed.push(name); console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 10).join("\n")}`); }
};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const hex = (c: string) => c.repeat(64);

const file = (p: string, outcome: ReviewFile["outcome"], extra: Partial<ReviewFile> = {}): ReviewFile => ({
  path: p, baseDigest: hex("a"), nextDigest: hex("b"), currentDigest: outcome === "applied" ? hex("b") : outcome === "base" ? hex("a") : hex("c"), outcome,
  diff: { startLine: 3, removed: "- Confirm migration tests pass.", added: "- Confirm migration tests pass and verify <rollback>.\n- Record the checkpoint.", truncated: false }, ...extra,
});
const model = (over: Partial<ReviewModel>): ReviewModel => ({
  kind: "related", id: "0f1e2d3c-aaaa-bbbb-cccc-000000000001", project: "ATL", reason: "Require verified rollback checkpoints", createdAt: "2026-12-07T09:00:00Z",
  status: "proposed", files: [file("instructions/deployment.md", "base"), file("instructions/recovery.md", "base"), file("skills/deployment-check/SKILL.md", "base")],
  setDigest: hex("d"), currentSetDigest: hex("e"), receipt: null, sharedWith: [], ...over,
});

const STATES: [string, ReviewModel, string, string][] = [
  ["pending", model({}), "Pending: not attempted", "info"],
  ["blocked", model({ status: "conflict", files: [file("a.md", "base"), file("b.md", "conflict")] }), "Blocked: base changed", "warn"],
  ["changed since applied", model({ status: "conflict", receipt: { status: "applied" }, files: [file("a.md", "applied"), file("b.md", "base")] }), "Changed since applied", "warn"],
  ["interrupted", model({ status: "interrupted", receipt: { status: "intent" }, files: [file("a.md", "applied"), file("b.md", "base")] }), "Interrupted: needs reconciling", "danger"],
  ["applied", model({ status: "applied", receipt: { status: "applied", appliedAt: "2026-12-07T10:00:00Z" }, files: [file("a.md", "applied")] }), "Applied", "ok"],
  ["reconciled", model({ status: "applied", receipt: { status: "reconciled", appliedAt: "2026-12-03T10:00:00Z" }, files: [file("a.md", "applied"), file("b.md", "applied")] }), "Reconciled", "ok"],
];

check("a proposal a project view made names the view; an agent's proposal does not", () => {
  assert.match(html(h(ReviewView, { model: model({ origin: "view:ATL/app" }) })), /Proposed by view ATL\/app\./);
  assert.doesNotMatch(html(h(ReviewView, { model: model({}) })), /Proposed by view/);
});

for (const [name, m, word, role] of STATES) {
  check(`state "${name}": word "${word}", role ${role}, shown with a glyph`, () => {
    const s = reviewState(m);
    assert.equal(s.word, word);
    assert.equal(s.role, role);
    const out = html(h(ReviewView, { model: m }));
    assert.match(out, new RegExp(`data-role="${role}"[^>]*><span aria-hidden="true">[^<]+</span> ${word.replace(/[()]/g, "\\$&")}`));
  });
}

check("no state says Skipped, Failed or Owner authenticated; no sample evidence", () => {
  for (const [, m] of STATES) {
    const out = html(h(ReviewView, { model: m }));
    assert.doesNotMatch(out, /skipped|failed|owner authenticated|Dec 4|Supporting evidence/i);
  }
});

check("file outcome words: not attempted, written, original kept, changed elsewhere, unknown", () => {
  assert.equal(fileOutcomeWord({ outcome: "base" }, null), "Not attempted");
  assert.equal(fileOutcomeWord({ outcome: "applied" }, { status: "applied" }), "Written");
  assert.equal(fileOutcomeWord({ outcome: "base" }, { status: "reconciled" }), "Original kept");
  assert.equal(fileOutcomeWord({ outcome: "conflict" }, null), "Changed elsewhere");
  assert.equal(fileOutcomeWord({ outcome: "conflict", currentDigest: "" }, null), "Not available any more", "a declined update whose file is gone");
  assert.equal(fileOutcomeWord({ outcome: "base" }, { status: "intent" }), "Unknown: the write may have started");
  assert.equal(fileOutcomeWord({ outcome: "applied" }, { status: "intent" }), "Written");
});

check("an interrupted set lists a word per file and the receipt says it was not applied", () => {
  const out = html(h(ReviewView, { model: STATES[3][1] }));
  assert.match(out, /Written/);
  assert.match(out, /Unknown: the write may have started/);
  assert.match(out, /No applied receipt: the application was interrupted\./);
});

check("a proposal with no receipt shows no receipt block", () => {
  assert.doesNotMatch(html(h(ReviewView, { model: STATES[0][1] })), /aria-label="Receipt"/);
});

check("a blocked set says nothing was written and offers no rebase or retry", () => {
  const out = html(h(ReviewView, { model: STATES[1][1] }));
  assert.match(out, /Nothing was written/);
  assert.match(out, /Ask your agent for a new proposal/);
  assert.doesNotMatch(out, /rebase|retry/i);
});

check("applyBlock: why Apply is unavailable, per state", () => {
  assert.equal(applyBlock(STATES[0][1]), null);
  assert.match(applyBlock(STATES[1][1]) ?? "", /nothing can be applied/);
  assert.match(applyBlock(STATES[2][1]) ?? "", /can't be applied again/);
  assert.match(applyBlock(STATES[3][1]) ?? "", /Reconcile the interrupted application first/);
  assert.match(applyBlock(STATES[4][1]) ?? "", /already applied/);
  const cut = model({ files: [file("a.md", "base", { diff: { startLine: 1, removed: "x", added: "y", truncated: true } })] });
  assert.match(applyBlock(cut) ?? "", /too large to show in full/);
});

check("a single file's interrupted apply can be applied again (that is its recovery)", () => {
  const single = model({ kind: "single", status: "interrupted", receipt: { status: "intent" }, files: [file("a.md", "base")] });
  assert.equal(applyBlock(single), null);
});

check("toReviewModel: a single proposal and a related set", () => {
  const diff = { startLine: 2, removed: "a", added: "b", truncated: false };
  const single = toReviewModel({ id: "p1", project: "ATL", projects: ["ATL", "BCN"], shared: true, sourceId: "s", path: "x.md", reason: "r", createdAt: "t", baseDigest: hex("a"), nextDigest: hex("b"), currentDigest: hex("a"), status: "interrupted", diff } as never);
  assert.equal(single.kind, "single");
  assert.deepEqual(single.sharedWith, ["ATL", "BCN"]);
  assert.equal(single.files[0].outcome, "base");
  assert.equal(single.receipt?.status, "intent");
  const set = (projects: string[]) => toReviewModel({ id: "r1", project: "ATL", projects, reason: "r", createdAt: "t", revisionSetDigest: hex("d"), currentRevisionSetDigest: hex("e"), status: "applied",
    files: [{ path: "x.md", sourceId: "s", baseDigest: hex("a"), nextDigest: hex("b"), currentDigest: hex("b"), outcome: "applied", diff }], receipt: { status: "applied", appliedAt: "t" } } as never), related = set(["ATL"]);
  assert.deepEqual([related.sharedWith, set(["ATL", "BCN", "CRN"]).sharedWith], [[], ["ATL", "BCN", "CRN"]], "a set names the others, too");
  const said = (model: ReturnType<typeof set>) => html(h(ReviewView, { model })).replace(/<!-- -->/g, "");
  assert.match(said(single), /Shared with ATL, BCN: applying this changes the source for all of them\./);
  assert.match(said({ ...set(["ATL", "BCN"]), files: [related.files[0], related.files[0]] }), /Shared with ATL, BCN: applying this changes at least one file that each of them reads\./);
  assert.equal(related.kind, "related");
  assert.equal(related.setDigest, hex("d"));
  assert.equal(related.receipt?.status, "applied");
});

check("the decision panel: a blocked action points at its visible reason", () => {
  const out = html(h(ApplyPanel, { confirmed: true, onConfirm: () => {}, onApply: () => {}, blocked: "Reconcile the interrupted application first.", busy: false, done: false, message: "", files: 3 }));
  const id = out.match(/<button[^>]*aria-describedby="([^"]+)"[^>]*disabled/)?.[1] ?? out.match(/<button[^>]*disabled[^>]*aria-describedby="([^"]+)"/)?.[1];
  assert.ok(id, `a disabled button with aria-describedby in ${out}`);
  assert.match(out, new RegExp(`id="${id}"[^>]*>Reconcile the interrupted application first\\.<`));
  assert.match(out, /type="checkbox"[^>]*disabled/);
});

check("the decision panel: unticked asks for the tick; ticked and allowed has no reason", () => {
  const base = { onConfirm: () => {}, onApply: () => {}, blocked: null, busy: false, done: false, message: "", files: 1 };
  const unticked = html(h(ApplyPanel, { ...base, confirmed: false }));
  assert.match(unticked, /Tick the box to confirm you reviewed this change\./);
  assert.match(unticked, /<button[^>]*disabled/);
  const ready = html(h(ApplyPanel, { ...base, confirmed: true }));
  assert.doesNotMatch(ready, /Tick the box/);
  assert.doesNotMatch(ready, /<button[^>]*disabled/);
  assert.match(ready, /c-btn--primary/);
  assert.ok(ready.includes(effectSentence(1)), "the panel states what applying does");
  assert.ok(unticked.includes(effectSentence(1)), "also while it is disabled");
});

check("the busy state gives a visible, linked reason", () => {
  const out = html(h(ApplyPanel, { confirmed: true, onConfirm: () => {}, onApply: () => {}, blocked: null, busy: true, done: false, message: "", files: 2 }));
  const id = out.match(/<button[^>]*aria-describedby="([^"]+)"/)?.[1];
  assert.ok(id, out);
  assert.match(out, new RegExp(`id="${id}"[^>]*>Applying: wait for the result\\.<`));
});

check("what the page says after an apply: applied, recovered, or already applied in another tab", () => {
  assert.match(applyMessage({}), /^Update applied\./);
  assert.match(applyMessage({ recovered: true }), /^Interrupted update recovered and recorded\./);
  assert.match(applyMessage({ alreadyApplied: true }), /already applied, in another tab or window\. Nothing was written again\./);
  assert.doesNotMatch(applyMessage({ alreadyApplied: true }), /^Update applied/);
});

check("Reconcile is the large primary action, and it explains itself while busy", () => {
  const idle = html(h(ReconcilePanel, { busy: false, message: "", onReconcile: () => {} }));
  assert.match(idle, /class="c-btn c-btn--primary c-btn--lg"/);
  assert.match(idle, /Reconcile file outcomes/);
  const busy = html(h(ReconcilePanel, { busy: true, message: "", onReconcile: () => {} }));
  assert.match(busy, /Reconciling: wait for the result\./);
  assert.match(busy, /<button[^>]*aria-describedby=/);
});

check("the reconcile section is full width on a phone (the same rule as the decision panel)", () => {
  const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "styles", "review.css"), "utf8");
  assert.match(css, /\.rv-reconcile \.c-btn \{ width: 100%; \}/);
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "review", "updates", "page.tsx"), "utf8");
  assert.ok(page.includes('className="rv-card rv-reconcile"'));
});

check("ApplyUpdate shows applyMessage's text after an accepted apply", () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "review", "updates", "ApplyUpdate.tsx"), "utf8");
  assert.ok(src.includes("setMessage(applyMessage(result))"), "ApplyUpdate uses applyMessage");
});

check("the effect sentence names the files and the receipt", () => {
  assert.equal(effectSentence(3), "Writes these 3 files once after every base is checked again, and records a receipt.");
  assert.equal(effectSentence(1), "Writes this file once after its base is checked again, and records a receipt.");
});

check("every file's removed and added text is on the page, escaped, numbered from where the change begins", () => {
  const out = html(h(RelatedFileDiffs, { files: [file("a.md", "base"), file("b.md", "base", { diff: { startLine: 1, removed: "", added: "\r\nNew text.", truncated: false } })], receipt: null }));
  assert.match(out, /Confirm migration tests pass\./);
  assert.match(out, /verify &lt;rollback&gt;\./);
  assert.match(out, /New text\./);
  assert.match(out, /<td class="c-diff-no">3<\/td><td class="c-diff-no"><\/td>/);
  assert.match(out, /changed block begins at line 3/);
});

// Found by the headless axe run, which the markup checks above could not see.
check("a jump link's accessible name starts with its visible number (WCAG 2.5.3)", () => {
  const out = html(h(ReviewView, { model: STATES[0][1] }));
  const links = [...out.matchAll(/<a href="#file-(\d+)" aria-label="([^"]+)">(\d+)<\/a>/g)];
  assert.equal(links.length, 3);
  for (const [, n, label, text] of links) assert.ok(n === text && label.startsWith(`${text}:`), label);
});

check("each file has one landmark named for it, not two (axe landmark-unique)", () => {
  const out = html(h(ReviewView, { model: STATES[0][1] }));
  for (const f of STATES[0][1].files) assert.equal(out.split(`aria-label="Changes to ${f.path}"`).length - 1, 1, f.path);
});

check("the details slot is not inside the facts paragraph (an aside cannot be inside a p)", () => {
  const out = html(h(ReviewView, { model: STATES[0][1], details: h("aside", { id: "details" }) }));
  const facts = out.slice(out.indexOf('<p class="rv-facts">'), out.indexOf("</p>", out.indexOf('<p class="rv-facts">')));
  assert.ok(!facts.includes("<aside"), facts);
  assert.ok(out.includes('<aside id="details">'));
});

check("a reconciled set reads Reconciled, never Applied, in the chip and in the text", () => {
  const out = html(h(ReviewView, { model: STATES[5][1] }));
  assert.match(out, /data-state="reconciled"[^>]*>[^]*? Reconciled<\/span>/);
  assert.doesNotMatch(out, /data-state="applied"/);
  assert.match(out, /Every file holds the approved text/);
  assert.match(out, /Reconciled: every file holds the approved text\./);
  assert.doesNotMatch(out, /not a full application|partial/i);
});

check("restoreOffer: a set offers restore once a receipt exists and a file differs, an interrupted set included; a single file once applied", () => {
  const changed = file("a.md", "applied");
  assert.equal(restoreOffer(STATES[3][1]), "related", "interrupted set: restore is the way out when reconcile needs a decision");
  assert.equal(restoreOffer(STATES[4][1]), "related", "an applied set whose file differs from its original");
  assert.equal(restoreOffer(STATES[0][1]), null, "no receipt, nothing to restore");
  assert.equal(restoreOffer(model({ receipt: { status: "applied" }, files: [{ ...changed, currentDigest: changed.baseDigest }] })), null, "every file at its original");
  assert.equal(restoreOffer(model({ kind: "single", status: "applied", receipt: { status: "applied" }, files: [changed] })), "single");
  assert.equal(restoreOffer(model({ kind: "single", status: "interrupted", receipt: { status: "intent" }, files: [file("a.md", "base")] })), null, "a single interrupted apply is finished by applying again");
});

check("an interrupted set's message names reconcile first and restore only as the way out", () => {
  const out = html(h(ReviewView, { model: STATES[3][1] }));
  assert.match(out, /Finish the remaining files by hand and reconcile\. If reconciling says some outcomes still need a decision, prepare a restore proposal below\./);
  assert.doesNotMatch(out, /restore the changed files to their originals/);
});

check("a single interrupted apply whose file changed elsewhere cannot be applied again (the engine refuses)", () => {
  const changedElsewhere = model({ kind: "single", status: "interrupted", receipt: { status: "intent" }, files: [file("a.md", "conflict")] });
  assert.match(applyBlock(changedElsewhere) ?? "", /changed after the interrupted apply, so applying again would be refused/);
  const finished = model({ kind: "single", status: "interrupted", receipt: { status: "intent" }, files: [file("a.md", "applied")] });
  assert.equal(applyBlock(finished), null, "the file already holds the proposed text: applying again records it");
});

check("the revision details button is a disclosure, not a dialog opener (the panel is a landmark on a wide screen)", () => {
  const out = html(h(RevisionDetails, { title: "ATL", digests: [{ label: "Proposed", value: "a".repeat(64) }] }));
  assert.doesNotMatch(out, /aria-haspopup/);
  assert.match(out, /aria-expanded="false"/);
});

check("a truncated file says why the set cannot be approved", () => {
  const cut = file("a.md", "base", { diff: { startLine: 1, removed: "x", added: "y", truncated: true } });
  assert.equal(fullyShown([cut]), false);
  assert.match(html(h(RelatedFileDiffs, { files: [cut], receipt: null })), /cannot be approved here/);
});

check("the revision details carry whole digests", () => {
  const rows = digestRows(STATES[0][1]);
  assert.ok(rows.some((r) => r.value === hex("d")), "the reviewed set digest, whole");
  assert.ok(rows.every((r) => r.value.length === 64));
});

check("the page offers restore through restoreOffer and shows it open for an interrupted set", () => {
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "review", "updates", "page.tsx"), "utf8");
  assert.ok(page.includes("const restore = model && restoreOffer(model);"));
  assert.ok(page.includes('<details className="rv-card rv-more" open={model.status === "interrupted"}>'));
  assert.doesNotMatch(page, /Restore is available after/);
});

check("the page gates Apply on applyBlock and renders the review view", () => {
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "review", "updates", "page.tsx"), "utf8");
  assert.match(page, /<ReviewView/);
  assert.match(page, /blocked=\{applyBlock\(model\)\}/);
});

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
})();
