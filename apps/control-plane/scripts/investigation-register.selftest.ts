// Self-test: the Investigations register row (components/investigations/InvestigationListRow.tsx,
// frame 0184), rendered to static markup:
//   - a row carries the title, folder name, pinned marker, a status glyph and word, the causes and
//     evidence counts, the first linked ticket (+ more) and when it was last reviewed;
//   - a review older than two weeks is late (amber, a marker), never for a resolved investigation;
//   - never reviewed reads "never" (late) or a dash (resolved);
//   - the stylesheet shows the columns beside the detail and a wrapped row on a phone.
// Run: node --import tsx scripts/investigation-register.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { InvestigationRow } from "../lib/types";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { InvestigationListRow, reviewState } = await import("../components/investigations/InvestigationListRow");

  const NOW = Date.parse("2026-12-15T10:00:00Z");
  const days = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
  const row = (over: Partial<InvestigationRow["triage"]> = {}, rest: Partial<InvestigationRow> = {}): InvestigationRow => ({
    slug: "2026-12-02-hook-timeouts", id: "vault/investigations/2026-12-02-hook-timeouts/README.md", title: "Hook timeouts on Windows", symptom: "", candidateCount: 3, evidenceCount: 5,
    mdStatus: null, date: "2026-12-02", mtime: 0, pinned: true,
    triage: { status: "active", pinned: true, lastReviewed: days(2), linked: ["ATL-151", "T-0160"], updated: "", ...over }, ...rest,
  });

  let passed = 0;
  const failed: string[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
    }
  };
  const html = renderToStaticMarkup(h(InvestigationListRow, { row: row(), selected: true, onSelect() {}, now: NOW }));

  check("the row: title, folder name, pinned, status glyph and word, counts, tickets, review", () => {
    assert.match(html, /Hook timeouts on Windows/);
    assert.match(html, /2026-12-02-hook-timeouts<span class="inv-pin" title="pinned"> ★ pinned<\/span>/);
    assert.match(html, /<span class="inv-status" data-status="active"><span aria-hidden="true">◐<\/span> Active<\/span>/);
    assert.match(html, /aria-label="3 candidate causes">3<\/span>/);
    assert.match(html, /aria-label="5 evidence items">5<\/span>/);
    assert.match(html, /ATL-151 \+1/);
    assert.match(html, /2d ago/);
    assert.match(html, /aria-current="true"/);
  });

  check("a review is late after two weeks, except for a resolved investigation", () => {
    assert.deepEqual(reviewState(row({ lastReviewed: days(26) }), NOW), { text: "26d ago", late: true });
    assert.deepEqual(reviewState(row({ lastReviewed: days(13) }), NOW), { text: "13d ago", late: false });
    assert.deepEqual(reviewState(row({ lastReviewed: days(40), status: "resolved" }), NOW).late, false);
    assert.equal(reviewState(row({ lastReviewed: days(0) }), NOW).text, "today");
  });

  check("never reviewed: late and said, or a dash when resolved", () => {
    assert.deepEqual(reviewState(row({ lastReviewed: null }), NOW), { text: "never", late: true });
    assert.deepEqual(reviewState(row({ lastReviewed: null, status: "resolved" }), NOW), { text: "—", late: false });
    const late = renderToStaticMarkup(h(InvestigationListRow, { row: row({ lastReviewed: days(26) }), selected: false, onSelect() {}, now: NOW }));
    assert.match(late, /data-late="true"><span aria-hidden="true">△ <\/span>26d ago/);
    assert.match(renderToStaticMarkup(h(InvestigationListRow, { row: row({ linked: [] }), selected: false, onSelect() {}, now: NOW })), /<span class="soft">none<\/span>/);
  });

  const css = readFileSync(new URL("../app/styles/investigations-board.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  check("investigations-board.css: columns by default, a wrapped row at 1280px, 44px controls at 900px; role variables only", () => {
    assert.match(css, /\.inv-cols, \.inv-page \.inv-row \{[^}]*grid-template-columns: minmax\(0, 1fr\) 96px 44px 56px 84px 92px;/);
    const at = css.indexOf("@media (max-width: 1280px)");
    const laptop = css.slice(at, css.indexOf("@media (max-width: 900px)", at));
    assert.match(laptop, /\.inv-cols \{ display: none; \}/);
    assert.match(laptop, /\.inv-page \.inv-row \{ display: flex; flex-direction: row; flex-wrap: wrap;/, "the compact row lays its facts side by side (V60-17)");
    assert.match(laptop, /\.inv-cell-tickets::before, \.inv-cell-reviewed::before \{ content: attr\(data-label\)/, "the ticket and review cells name themselves");
    const phone = css.slice(css.lastIndexOf("@media (max-width: 900px)"));
    assert.match(phone, /\.inv-foot \.btn, \.inv-status-btn, \.inv-pin-btn, \.inv-filter \{ min-height: 44px; \}/);
    assert.doesNotMatch(css.slice(css.indexOf(".inv-cols")), /#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
  });

  console.log(`\ninvestigation register selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
