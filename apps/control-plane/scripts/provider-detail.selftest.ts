// Self-test: a package table's row detail (register + inspector) and task chips,
// as the host checks and draws them. Fixture data only (an invented "fixture"
// source); nothing is read from a workspace.
//   - the table schema accepts a detail and refuses unknown keys, unsafe links,
//     oversized blocks, multi-line or too many commands and unknown icons;
//   - ProviderTable draws a Details button per row with a detail, opens the
//     Inspector with facts, blocks, commands to copy and the note, and marks the
//     open row; mono cells keep their full value in the tooltip;
//   - a table without details draws no Details column; task chips draw a word
//     with an icon and a tooltip.
// Run: node --import tsx scripts/provider-detail.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DashboardTable } from "@dodd/core-lib/dashboard-table";
import { dashboardTableSchema, taskChipSchema, DETAIL_LIMITS } from "../lib/dashboard-table";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { ProviderTable } = await import("../components/inbound/ProviderTable");
const { TaskChips } = await import("../components/tasks/TaskChips");
const { RecordMarks } = await import("../components/inbound/InboundBoard");
const { safeExternalHref } = await import("../lib/safe-href");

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

const detail = {
  title: "Item alpha",
  meta: "fixture · alpha",
  facts: [
    { label: "Where", cells: [{ text: "C:/fixture/a/very/long/location/alpha" }] },
    { label: "State", cells: [{ text: "Checked", kind: "chip" as const, tone: "ok" as const }, { text: "Pinned", kind: "chip" as const, icon: "pin" as const }] },
  ],
  blocks: [{ heading: "Output", text: "line one\nline two", mono: true }, { heading: "Why", text: "Plain words." }],
  commands: [{ label: "Run it in a terminal", text: "fixture run alpha --yes" }],
  note: "Nothing runs from this page.",
};
const table = (withDetail = true): DashboardTable => ({
  version: 1,
  columns: [{ header: "Name", fill: true }, { header: "Location", mono: true }],
  filters: [{ id: "", label: "All" }],
  empty: "Nothing here.",
  items: {
    alpha: { group: "", sort: "1", filters: [""], cells: [[{ text: "Alpha" }], [{ text: "C:/fixture/a/very/long/location/alpha" }]], ...(withDetail ? { detail } : {}) },
    beta: { group: "", sort: "2", filters: [""], cells: [[{ text: "Beta" }], [{ text: "C:/fixture/b" }]] },
  },
});
const parse = (t: unknown) => dashboardTableSchema.safeParse(t);
const withDetail = (d: Record<string, unknown>) => ({ ...table(), items: { ...table().items, alpha: { ...table().items.alpha, detail: { ...detail, ...d } } } });

check("schema: a table with a detail parses", () => assert.ok(parse(table()).success, JSON.stringify(parse(table()).error?.issues)));
check("schema: an unknown detail key is refused", () => assert.equal(parse(withDetail({ html: "<b>x</b>" })).success, false));
check("schema: an unsafe link in a fact is refused", () => {
  assert.equal(parse(withDetail({ facts: [{ label: "Link", cells: [{ text: "x", kind: "link", href: "javascript:alert(1)" }] }] })).success, false);
});
check("schema: an oversized block is refused", () => {
  assert.equal(parse(withDetail({ blocks: [{ heading: "Big", text: "x".repeat(DETAIL_LIMITS.blockText + 1) }] })).success, false);
  assert.equal(parse(withDetail({ blocks: [{ heading: "Fits", text: "x".repeat(DETAIL_LIMITS.blockText) }] })).success, true);
});
check("schema: a command is one line, at most three", () => {
  assert.equal(parse(withDetail({ commands: [{ label: "Two lines", text: "a\nb" }] })).success, false);
  assert.equal(parse(withDetail({ commands: Array.from({ length: 4 }, (_, i) => ({ label: `c${i}`, text: "x" })) })).success, false);
});
check("schema: a command with a bidi override or a C1 control is refused", () => {
  for (const code of [0x202e, 0x202a, 0x2066, 0x2069, 0x85, 0x9b]) {
    assert.equal(parse(withDetail({ commands: [{ label: "Hidden", text: `fixture run ${String.fromCharCode(code)}x` }] })).success, false, code.toString(16));
  }
  assert.equal(parse(withDetail({ commands: [{ label: "Plain", text: `fixture run ${String.fromCharCode(0xe9)}t${String.fromCharCode(0xe9)} --yes` }] })).success, true, "letters outside ASCII are fine");
});
check("schema: a chip icon must be one the host has", () => {
  assert.equal(parse(withDetail({ facts: [{ label: "S", cells: [{ text: "x", kind: "chip", icon: "skull" }] }] })).success, false);
});
check("schema: task chips: label, tone, icon, title only", () => {
  assert.ok(taskChipSchema.safeParse({ label: "Ready", tone: "ok", icon: "pin", title: "Ready since today" }).success);
  assert.equal(taskChipSchema.safeParse({ label: "x", href: "/x" }).success, false);
  assert.equal(taskChipSchema.safeParse({ label: "x".repeat(41) }).success, false);
});

const tab = (t: DashboardTable) => ({ id: "fixture", label: "Fixture", renderer: "provider", table: t });
const rows = [{ key: "alpha", type: "item", source: "fixture", srcLabel: "Fixture" }, { key: "beta", type: "item", source: "fixture", srcLabel: "Fixture" }] as never[];

check("table: a Details button only on rows with a detail, closed by default", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table()), filter: "", extras: {} }));
  assert.equal((m.match(/<span>Details<\/span><\/button>/g) ?? []).length, 1);
  assert.match(m, /aria-label="Details: Item alpha"/);
  assert.match(m, /aria-expanded="false"/);
  assert.doesNotMatch(m, /c-inspector/);
  assert.match(m, /<th[^>]*><span class="sr-only">Details<\/span><\/th>/, "the Details column has a header for screen readers");
});
check("table: an open detail is an Inspector with facts, blocks, commands and the note", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table()), filter: "", extras: {}, initialSelected: "alpha" }));
  assert.match(m, /class="c-inspector"/);
  assert.match(m, /<h2 id="[^"]+" tabindex="-1"[^>]*>Item alpha<\/h2>/);
  assert.match(m, /fixture · alpha/);
  assert.match(m, /<dt>Where<\/dt>/);
  assert.match(m, /<pre class="pt-pre" tabindex="0">line one\nline two<\/pre>/);
  assert.match(m, /<code class="pt-command-text">fixture run alpha --yes<\/code>/);
  assert.match(m, /aria-label="Copy: Run it in a terminal"/);
  assert.match(m, /role="status" aria-live="polite"/);
  assert.match(m, /Nothing runs from this page\./);
  assert.match(m, /<tr data-row-key="alpha" data-state="selected">/);
  assert.match(m, /aria-expanded="true"/);
});
check("table: the register sits in the page frame's layout, with the inspector's actions at its foot", () => {
  const extras = { inspectorActions: (r: { key: string }) => h("button", { type: "button" }, `Archive ${r.key}`) };
  const open = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table()), filter: "", extras, initialSelected: "alpha" }));
  assert.match(open, /class="pf-register" data-inspector=""/);
  assert.match(open, /role="region" aria-label="Fixture register"/);
  assert.match(open, /<footer class="c-inspector-actions"><button type="button">Archive alpha<\/button><\/footer>/);
  const closed = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table()), filter: "", extras }));
  assert.match(closed, /class="pf-register"(?! data-inspector)/);
  assert.doesNotMatch(closed, /c-inspector-actions/);
});
check("table: an inspector is open only for a row that is in the list", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows: [rows[1]], tab: tab(table()), filter: "", extras: {}, initialSelected: "alpha" }));
  assert.doesNotMatch(m, /c-inspector/, "alpha is not in rows (archived or gone): no inspector, so no stale actions");
  assert.doesNotMatch(m, /data-inspector/);
});
check("safe links: only plain http(s) addresses are links", () => {
  assert.equal(safeExternalHref("https://example.invalid/a?b=1"), "https://example.invalid/a?b=1");
  assert.equal(safeExternalHref("http://example.invalid/"), "http://example.invalid/");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "//example.invalid/x", "/relative", "https://a b", "https://a\\b", "https://a\u0000b", "", undefined, 5]) assert.equal(safeExternalHref(bad), null, String(bad));
});
check("table: no rows is an empty block that says what would be here", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows: [], tab: tab(table()), filter: "", extras: {} }));
  assert.match(m, /data-state="empty"/);
  assert.doesNotMatch(m, /<table/);
});
check("table: a filter with no rows is an empty block with a way back", () => {
  const withFilters = { ...table(), filters: [{ id: "", label: "All" }, { id: "none", label: "Nothing" }] } as DashboardTable;
  const m = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(withFilters), filter: "none", extras: {} }));
  assert.match(m, /data-state="empty"/);
  assert.match(m, /No records match “Nothing”/);
  assert.match(m, /Clear the filter \(2\)/);
});
check("record marks: a decision, a returned and an archived row each say so in words", () => {
  const word = (row: object) => renderToStaticMarkup(h(RecordMarks, { row: { key: "k", source: "s", srcLabel: "S", type: "item", ...row } as never }));
  assert.equal(word({}), "");
  assert.match(word({ decision: { kind: "review-request", label: null } }), /Owner decision/);
  assert.match(word({ returned: true }), /Returned/);
  assert.match(word({ archived: true }), /Archived/);
});
check("table: chips in a detail carry a word and an icon", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table()), filter: "", extras: {}, initialSelected: "alpha" }));
  assert.match(m, /class="s-chip" data-tone="ok"><svg[^>]*>.*?<\/svg>Checked</);
  assert.match(m, /class="s-chip"><svg[^>]*>.*?<\/svg>Pinned</);
});
check("table: a mono cell keeps its full value in the tooltip", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table()), filter: "", extras: {} }));
  assert.match(m, /<span class="dashboard-mono" title="C:\/fixture\/a\/very\/long\/location\/alpha">/);
});
check("table: without details there is no Details column and no inspector", () => {
  const m = renderToStaticMarkup(h(ProviderTable, { rows, tab: tab(table(false)), filter: "", extras: {} }));
  assert.doesNotMatch(m, /Details/);
  assert.doesNotMatch(m, /data-inspector/);
});
check("task chips: word, icon and tooltip; none draws nothing", () => {
  const m = renderToStaticMarkup(h(TaskChips, { chips: [{ label: "Ready", tone: "ok", title: "Ready since today" }, { label: "Pinned", icon: "pin" }] }));
  assert.match(m, /title="Ready since today"><svg[^>]*>.*?<\/svg>Ready</);
  assert.match(m, /title="Pinned"><svg[^>]*>.*?<\/svg>Pinned</);
  assert.equal(renderToStaticMarkup(h(TaskChips, { chips: [] })), "");
  assert.equal(renderToStaticMarkup(h(TaskChips, {})), "");
});

console.log(`provider detail: ${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
})();
