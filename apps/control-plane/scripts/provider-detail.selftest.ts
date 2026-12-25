// Self-test: the table that a pack sends for its source, as the host checks it and draws it as a list, and what it accepts as a task
// chip. Fixture data only (an invented "fixture" source); nothing is read from a workspace.
//   - the table schema accepts a detail and refuses unknown keys, unsafe links,
//     oversized blocks, multi-line or too many commands, unknown icons and unknown tones;
//   - each record is a row, and opens with facts, blocks, commands to copy and the note; what has no room in the row stands there;
//   - 700 records: 50 rows with one stop for Tab each;
//   - the filter and the source of the address, a failure above the rows, as text, and what the list says about all projects.
// Run: node --import tsx scripts/provider-detail.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DashboardTable } from "@dodd/core-lib/dashboard-table";
import { dashboardTableSchema, taskChipSchema, DETAIL_LIMITS } from "../lib/dashboard-table";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { columnsOf, rowsOf, sourceRows } = await import("../lib/pages/source-rows");
const { healthOf } = await import("../lib/pages/source-health");
const { Cell } = await import("../components/inbound/ProviderParts");
const { HealthSources } = await import("../components/pulse/HealthSources");
const { markOf, offers } = await import("../components/inbound/InboundRecordPanel");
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

const rowOf = (key: string, more: object = {}) => ({ key, type: "item", source: "fixture", srcLabel: "Fixture", ...more }) as never;
const rows = [rowOf("alpha"), rowOf("beta")];
const source = (t: DashboardTable | undefined, more: object = {}) => ({ tab: { id: "fixture", label: "Fixture", renderer: "provider", table: t }, rows, freshness: null, error: null, ...more });
/** A page of sources at an address, as the server sends it. */
const draw = (health: object[], query = "", alone = true) => renderToStaticMarkup(
  h(AppRouterContext.Provider, { value: { refresh() {}, push() {}, replace() {}, prefetch() {} } as never },
    h(PathnameContext.Provider, { value: "/packs/fixture/list" },
      h(SearchParamsContext.Provider, { value: new URLSearchParams(query) }, h(HealthSources, { health: health as never, asOf: "2026-12-24T12:00:00.000Z", ...(alone ? { alone } : {}) }))))).replaceAll("<!-- -->", "");
const listOf = (m: string) => m.slice(m.indexOf('data-part="rows"'), m.includes('<div data-part="panel">') ? m.indexOf('<div data-part="panel">') : undefined);
const titles = (m: string) => [...listOf(m).matchAll(/<a data-part="title"[^>]*>(?:<span[^>]*>)?([^<]+)/g)].map((x) => x[1]);
/** What Tab stops at among the rows. */
const stops = (m: string) => (listOf(m).match(/<(?:a|button|summary|input)\b(?![^>]*tabindex="-1")/g) ?? []).length;

check("rows: a source's records are the rows of a list: a title that opens the record, and its cells", () => {
  const m = draw([source(table())]);
  assert.deepEqual(titles(m).sort(), ["Alpha", "Beta"]);
  assert.match(m, /<a data-part="title"[^>]*href="\/packs\/fixture\/list\?row=fixture%3Aalpha"/);
  assert.match(m, /C:\/fixture\/a\/very\/long\/location\/alpha/);
  assert.doesNotMatch(m, /<table|dodd-panel/, "no table, and nothing is open");
});
check("rows: the open record has facts, blocks, commands to copy and the note", () => {
  const m = draw([source(table())], "row=fixture:alpha");
  const panel = m.slice(m.indexOf('<div data-part="panel">'));
  for (const words of [/<h2[^>]*>(?:<[^>]*>)*Item alpha</, /fixture · alpha/, /<dt>Where<\/dt>/, /<pre class="pt-pre" tabindex="0">line one\nline two<\/pre>/, /<code class="pt-command-text">fixture run alpha --yes<\/code>/, /aria-label="Copy: Run it in a terminal"/, /role="status" aria-live="polite"/, /Nothing runs from this page\./]) assert.match(panel, words);
  assert.match(m, /<li class="dodd-row" data-link="" data-selected="">/, "its row says that it is open");
});
check("rows: a record that is not sent any more says so, and shows nothing of another one", () => {
  const m = draw([source(table(), { rows: [rows[1]] })], "row=fixture:alpha");
  assert.match(m, /The source does not send this record any more/);
  assert.doesNotMatch(m, /line one/);
});
check("rows: a record without a detail of its own has the source's columns", () => {
  const m = draw([source(table(false))], "row=fixture:beta");
  assert.match(m.slice(m.indexOf('<div data-part="panel">')), /<dt>Location<\/dt><dd><span>C:\/fixture\/b<\/span>/);
});
check("safe links: only plain http(s) addresses are links", () => {
  assert.equal(safeExternalHref("https://example.invalid/a?b=1"), "https://example.invalid/a?b=1");
  assert.equal(safeExternalHref("http://example.invalid/"), "http://example.invalid/");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "//example.invalid/x", "/relative", "https://a b", "https://a\\b", "https://a\u0000b", "", undefined, 5]) assert.equal(safeExternalHref(bad), null, String(bad));
});
check("record marks: a decision, a returned, an archived and an open record each say so in words", () => {
  const word = (state: "open" | "returned" | "archived", decision: string | null = null) => markOf({ state, decision }).label;
  assert.equal(word("open"), "Open");
  assert.equal(word("open", "Review requested"), "Review requested", "the words of its item in Review");
  assert.equal(word("returned"), "Returned");
  assert.equal(word("archived", "Review requested"), "Archived");
});
check("record: one that no source sends any more can only be restored", () => {
  const of = (state: string, more: object = {}) => ({ state, archivable: true, task: null, ...more }) as never;
  assert.deepEqual([offers(of("open"), false), offers(of("open"), true)], [{ task: true, archive: true }, { task: false, archive: false }]);
  assert.deepEqual(offers(of("archived"), true), { task: false, archive: true }, "its entry in the archive is still there");
  assert.deepEqual([offers(of("open", { task: {} }), false), offers(of("open", { archivable: false }), false)], [{ task: false, archive: true }, { task: false, archive: false }]);
});
check("cells: a chip in a record carries a word and an icon, and what still runs is no warning", () => {
  const cell = (more: object) => renderToStaticMarkup(h(Cell, { cell: { text: "Running", kind: "chip", ...more } as never }));
  assert.match(cell({ text: "Checked", tone: "ok" }), /class="s-chip" data-tone="ok"><svg[^>]*>.*?<\/svg>Checked</);
  assert.match(cell({ text: "Pinned", icon: "pin" }), /class="s-chip"><svg[^>]*>.*?<\/svg>Pinned</);
  for (const running of [cell({ tone: "running" }), cell({ tone: "running", text: "Building" }), cell({ tone: "warn" })]) {
    assert.match(running, /class="dodd-status" data-kind="running"/);
    assert.doesNotMatch(running, /s-chip|data-tone="warn"/);
  }
  assert.doesNotMatch(cell({ tone: "danger" }), /data-kind="running"/, "a tone that a source chose stays");
});
check("schema: `running` is a tone of a cell, and an unknown one is still refused", () => {
  const toned = (tone: string) => withDetail({ facts: [{ label: "Check", cells: [{ text: "Running", kind: "chip", tone }] }] });
  assert.equal(parse(toned("running")).success, true);
  assert.equal(parse(toned("busy")).success, false);
  assert.equal(taskChipSchema.safeParse({ label: "x", tone: "running" }).success, true, "a task chip takes every tone of a cell");
});

const cells = (name: string, more: object[] = []) => [[{ text: name }], [{ text: `…/${name}`, title: `C:/fixture/${name}` }, ...more]];
const two = { ...table(false), filters: [{ id: "", label: "All" }, { id: "mine", label: "Mine" }], items: {
  alpha: { group: "", sort: "1", filters: ["", "mine"], cells: cells("alpha") },
  beta: { group: "", sort: "2", filters: [""], cells: cells("beta") },
} } as DashboardTable;
check("page of sources: the filter of the address, and the source it names", () => {
  const other = { ...source(two), tab: { id: "other", label: "Other", renderer: "provider", table: two } };
  for (const [query, shown] of [["", 4], ["tab=fixture&filter=mine", 1], ["filter=mine", 2], ["tab=other", 2], ["q=beta", 2], ["filter=nobody", 0]] as const) assert.equal(titles(draw([source(two), other], query)).length, shown, query);
  assert.match(draw([source(two)]), /title="C:\/fixture\/alpha"/, "a cell's title is its tooltip");
  assert.match(draw([source(two)], "filter=nobody"), /No records match these filters\. Show has no &quot;nobody&quot;\./);
  assert.equal(titles(draw([source(two)], "tab=fixture&q=nothing", false)).length, 2, "under another list the search and the tab are that one's");
});
check("page of sources: a failure and its detail, as text, above the rows that are there", () => {
  const m = draw([source(two, { failed: true, error: "Only some rows could be read.", detail: "exit 4: <b>sign in</b> first" })]);
  assert.equal(titles(m).length, 2);
  assert.match(m, /Only some rows could be read\..*exit 4: &lt;b&gt;sign in&lt;\/b&gt; first.*data-part="title"/s);
  const none = draw([source(undefined, { rows: [], failed: true, error: "Nothing could be read." })]);
  assert.match(none, /Fixture.* · –.*Nothing could be read\./s, "how many there are is not known");
  assert.match(none, /Fixture can&#x27;t be read, so its records are missing here\. Retry,/, "what is missing, and what to do");
  assert.doesNotMatch(none, /Nothing here|No records/, "a failure is not an empty list");
  const torn = { ...source(undefined, { rows: [], failed: true, error: "Nothing could be read." }), tab: { id: "torn", label: "Torn", renderer: "provider" } };
  const alone = draw([source(two), torn], "tab=torn");
  assert.match(alone, /Torn can&#x27;t be read/);
  assert.equal(titles(alone).length, 0, "only the source that the address names");
});
check("page of sources: one that was never read is no empty one, and its number is not known", () => {
  const at = "2026-12-24T11:00:00.000Z", tab = { id: "fixture", label: "Fixture", renderer: "provider", table: two };
  const read = (src: object | undefined) => healthOf(tab as never, src as never);
  const hint = "No cache at .dodd/cache/fixture.json.", producer = { job: "fixture-fetch", enabled: true, managedBy: "jobs", lastSuccessAt: null, lastRunAt: null };
  const cant = "can&#x27;t be read, so", yet = "was not fetched yet, so", failed = { state: "failed", at, reason: "HTTP 401" }, wait = "Retry, or wait", run = "Run the job fixture-fetch under System &gt; Jobs, then retry";
  for (const [src, says, asks] of [
    [{ rows: [], cached: false, hint: "Sign in first." }, cant, wait], [undefined, cant, wait],
    [{ rows: [], cached: false, unfetched: true, hint }, yet, wait], [{ rows: [], cached: false, unfetched: true, hint, producer }, yet, run],
    [{ rows: [], cached: false, unfetched: true, hint, producer: { ...producer, enabled: false } }, yet, "Turn the job fixture-fetch on under System &gt; Jobs and run it, then retry"],
    [{ rows: [], cached: false, unfetched: true, hint, producer, fetchStatus: { state: "off", at, reason: "MAIL_KEY is not set" } }, yet, "Give its fetcher what it lacks, then retry"],
    ...[undefined, producer, { ...producer, enabled: false }].map((p) => [{ rows: [], cached: false, shut: true, error: "The cache file, or a folder it is in, can't be opened.", producer: p, fetchStatus: failed }, cant, "Allow Dodd to open its cache file and the folder it is in, then retry"] as const),
    [{ rows: [], cached: false, unfetched: true, hint, producer: { ...producer, enabled: false, managedBy: null, missing: true } }, yet, "Its job fixture-fetch is not installed here: look for the pack that has it under System &gt; Versions, then retry"],
    [{ rows: [], cached: false, fetchStatus: failed }, cant, wait],
    [{ rows: [], cached: true, fetchedAt: at, producer, fetchStatus: failed }, cant, run],
    ...["Dashboard table is missing a source row.", "This source's dashboard provider is unavailable.", "This cached source's dashboard presenter is unavailable.", "This cached source did not supply a dashboard table."]
      .map((error) => [{ rows: [], cached: false, producer, error }, cant, "Look for a newer version of its pack under System &gt; Versions"] as const),
  ] as const) {
    for (const query of ["", "q=nothing"]) {
      const m = draw([read(src), { ...source(two), tab: { id: "other", label: "Other", renderer: "provider", table: two } }], query);
      assert.ok(m.includes(`Fixture ${says} its records are missing here. ${asks}`), `${JSON.stringify(src)} ${query}`);
      assert.doesNotMatch(m, /Fixture[^A-Z]*· 0/);
    }
  }
  const none = read({ rows: [], cached: true, fetchedAt: at });
  assert.equal(none.failed, false, "one that was read and has nothing keeps its 0");
  const old = draw([read({ rows, cached: true, fetchedAt: at, producer, fetchStatus: failed })]);
  assert.match(old, /last fetch failed.*<p>Run the job fixture-fetch under System &gt; Jobs\.<\/p>/s, "the rows of before stay, with what to do for new ones");
  assert.doesNotMatch(draw([read({ rows, cached: true, fetchedAt: at, fetchStatus: failed })]), /Retry/, "there is no such button beside rows that are there");
  assert.doesNotMatch(old, /role="alert"/);
});
check("page of sources: only what is chosen says that something is missing, and it says so once", () => {
  const torn = { ...source(undefined, { rows: [], failed: true, error: "Nothing could be read." }), tab: { id: "torn", label: "Torn", renderer: "provider" } };
  assert.match(draw([source(two), torn]), /2 of 2\+/, "all of them: there may be more");
  assert.doesNotMatch(draw([source(two), torn], "tab=fixture"), /\d\+/, "one that was read in full has no more");
  assert.doesNotMatch(draw([source(two), torn], "tab=torn"), /None of the records|match these filters/, "the alert has said it, and no filter hides anything");
  assert.match(draw([source(two), torn], "tab=torn&q=beta"), /None of the records that could be read match these filters/);
  assert.match(draw([source(two), torn], "tab=torn&filter=mine"), /None of the records that could be read match these filters/);
});
check("page of sources: a source without records says so in its own words, beside how it was read", () => {
  const m = draw([source(two, { rows: [], freshness: { text: "fetched 4m ago", tone: "muted" } })]);
  assert.match(m, /Fixture.*fetched 4m ago.*Nothing here\./s);
  assert.doesNotMatch(m, /role="alert"|No records/);
});

const LONG = Array.from({ length: 700 }, (_, i) => `tree-${i}`);
const long = { ...table(false), items: Object.fromEntries(LONG.map((key, i) => [key, {
  group: `repo-${i % 7}`, sort: String(i), filters: [""], cells: cells(key, [{ text: `#${i}`, kind: "link", href: `https://example.invalid/${i}` }]),
}])) } as DashboardTable;
check("a long list: 50 rows with one stop for Tab each, and the others behind a button", () => {
  const m = draw([source(long, { rows: LONG.map((key) => rowOf(key)) })]);
  assert.equal(titles(m).length, 50);
  assert.ok(stops(m) <= 50 + 3, `${stops(m)} stops: the rows, and the headers of the source and its groups`);
  assert.match(m, /Show 50 more/);
  // The link that the keys pass by stands in the open record.
  const open = draw([source(long, { rows: LONG.map((key) => rowOf(key)) })], "row=fixture:tree-3");
  assert.match(open.slice(open.indexOf('<div data-part="panel">')), /<a\b(?![^>]*tabindex)[^>]*href="https:\/\/example\.invalid\/3"/);
});
check("worktrees: the list says that it shows all projects, as long as nothing narrows it", () => {
  const trees = { ...two, items: two.items };
  const all = source(trees, { rows: [rowOf("alpha", { type: "worktree" }), rowOf("beta", { type: "worktree" })], freshness: { text: "fetched 4m ago", tone: "muted" } });
  assert.match(draw([all]), /fetched 4m ago · all projects/);
  for (const query of ["filter=mine", "q=beta"]) assert.doesNotMatch(draw([all], query), /all projects/, query);
  assert.doesNotMatch(draw([{ ...all, failed: true, error: "Only some rows could be read." }]), /all projects/, "nor where some may be missing");
  assert.doesNotMatch(draw([source(two)]), /all projects/, "other records say nothing about projects");
});
check("columns: one that says the same of every record is left out, and what has no room stands in the record", () => {
  const wide = { ...table(false), columns: [{ header: "Name", fill: true }, { header: "State", hideWhenConstant: true }, ...Array.from({ length: 9 }, (_, i) => ({ header: `C${i}` }))], items: Object.fromEntries(["alpha", "beta"].map((key) => [key, {
    group: "", sort: "", filters: [""], cells: [[{ text: key }], [{ text: "open" }], ...Array.from({ length: 9 }, (_, i) => [{ text: `${key}-${i}` }])], detail: { title: key, facts: [{ label: "Own", cells: [{ text: "fact" }] }] },
  }])) } as DashboardTable;
  assert.equal(parse(wide).success, true);
  const [first] = sourceRows({ id: "fixture", table: wide }, rows);
  assert.equal(first!.cells.length, 8, "a row has eight at most");
  assert.deepEqual(first!.detail.facts!.map((f) => f.label), ["Own", "State", "C8"]);
  // The whole value of a short one: no tooltip on a phone or with the keys.
  const short = sourceRows({ id: "fixture", table: { ...two, items: { alpha: { ...two.items.alpha!, detail: { title: "alpha", facts: [] } }, beta: two.items.beta! } } as DashboardTable }, rows).find((r) => r.title === "alpha")!;
  assert.deepEqual(short.detail.facts!.flatMap((f) => f.cells.map((c) => c.text)), ["C:/fixture/alpha"]);
  const tips = sourceRows({ id: "fixture", table: { ...two, items: { ...two.items, alpha: { ...two.items.alpha!, cells: [[{ text: "alpha" }], [{ text: "3d", kind: "age", title: "since Monday" }, { text: "#1", kind: "link", href: "https://example.invalid/1" }]], detail: { title: "alpha", facts: [{ label: "Address", cells: [{ text: "https://example.invalid/1" }] }] } } } } as DashboardTable }, rows).find((r) => r.title === "alpha")!;
  assert.deepEqual(tips.detail.facts!.flatMap((f) => f.cells.map((c) => [c.text, c.href])), [["https://example.invalid/1", undefined], ["3d", undefined], ["since Monday", undefined], ["#1", "https://example.invalid/1"]], "a tooltip as words, and the link also where the detail has only its address");
  assert.ok(columnsOf([first!]).every((w) => w >= 48 && w <= 240));
  // Columns that would leave the title no room stand in the record, too.
  const broad = { ...wide, items: Object.fromEntries(["alpha", "beta"].map((key) => [key, { ...wide.items[key]!, cells: wide.items[key]!.cells.map((cell, at) => (at < 2 ? cell : [{ text: `${key} ${"long ".repeat(12)}${at}` }])) }])) } as DashboardTable;
  const { rows: [full], widths } = rowsOf([{ tab: { id: "fixture", table: broad }, rows }]);
  assert.ok(widths.length && widths.reduce((sum, w) => sum + w, 0) <= 720, "the cells leave the title its room");
  assert.equal(full!.cells.length + full!.detail.facts!.length, 9 + 2, "and none is lost");
  // Two sources share the widths: one is wide where the other is narrow.
  const uneven = (wideAt: (at: number) => boolean) => ({ ...wide, columns: wide.columns.slice(0, 8), items: Object.fromEntries(["alpha", "beta"].map((key) => [key, { ...wide.items[key]!, cells: wide.items[key]!.cells.slice(0, 8).map((cell, at) => (at < 2 ? cell : [{ text: wideAt(at) ? `${key} ${"long ".repeat(12)}${at}` : `${key} ${at}` }])) }])) }) as DashboardTable;
  const both = rowsOf([{ tab: { id: "a", table: uneven((at) => at < 5) }, rows }, { tab: { id: "b", table: uneven((at) => at >= 5) }, rows }]);
  assert.ok(both.widths.length && both.widths.reduce((sum, w) => sum + w, 0) <= 720, `together ${both.widths}`);
  for (const r of both.rows) assert.equal(r.cells.length + r.detail.facts!.length, 6 + 2, `${r.id}: none is lost`);
  // What the source's own detail says already is not added to it. The same text under another name is another fact.
  const own = (facts: object[]) => rowsOf([{ tab: { id: "fixture", table: { ...broad, items: { ...broad.items, alpha: { ...broad.items.alpha!, detail: { title: "alpha", facts } } } } as DashboardTable }, rows }]).rows.find((r) => r.title === "alpha")!;
  const last = { label: "C8", cells: broad.items.alpha!.cells.at(-1)! };
  assert.equal(own([]).detail.facts!.filter((f) => f.label === "C8").length, 1);
  assert.equal(own([last]).detail.facts!.filter((f) => f.label === "C8").length, 1, "once");
  assert.deepEqual(own([{ ...last, label: "Other" }]).detail.facts!.map((f) => f.label).filter((l) => l === "C8" || l === "Other"), ["Other", "C8"]);
  // A tooltip that only repeats its text is no second value.
  const same = sourceRows({ id: "fixture", table: { ...two, items: { ...two.items, alpha: { ...two.items.alpha!, cells: [[{ text: "alpha" }], [{ text: "3d", kind: "age", title: "3d" }]] } } } as DashboardTable }, rows).find((r) => r.title === "alpha")!;
  assert.deepEqual(same.detail.facts!.flatMap((f) => f.cells.map((c) => c.text)), ["3d"]);
});

console.log(`provider detail: ${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
})();
