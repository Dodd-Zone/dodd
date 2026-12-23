// Self-test: the Inbox list and its panel (components/inbox), drawn without a browser, and the words and times of a note.
//   - the notes that wait are shown first, each one link with its age and source; the address finds the processed and archived ones;
//   - among others a note that waits says so;
//   - the panel offers what can be done with a note, says what became of one that has left, and what was typed about one that is gone;
//   - the old /library?view=inbox leads to the Inbox and keeps the open note only when it is an inbox note.
// What is read is in inbox-read.selftest.ts, the rest in e2e/specs/32-inbox-list.spec.mjs.
// Run: node --import tsx scripts/inbox.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { agoValue, capturedAt, inboxHref, noteStamp, shownTitle, sourceLabel } from "../lib/inbox-notes";
import type { ListedNote, NoteRecord } from "../lib/pages/inbox";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const note = (name: string, title: string, hoursAgo: number, over: Partial<ListedNote> = {}): ListedNote => ({
  id: `inbox/${name}.md`, file: `inbox/${name}.md`, status: "waiting", title, text: `${title}: more about ${name}`, captured: "", when: new Date(NOW - hoursAgo * 3600_000).toISOString(), became: [], ...over,
});
const ROWS = [
  note("a", "Call the vendor", 2, { source: "capture" }),
  note("b", "Snapshot retention", 20, { source: "session 41 in atlas" }),
  note("c", "Written by hand", 50, { when: "2026-12-13" }),
  note("d", "Rotate the key", 60, { status: "processed", file: "inbox/triaged/2026-12/d.md", left: "2026-12-14T08:00:00Z", became: [{ id: "T-0007", key: "ATLAS-7", title: "Rotate the staging key" }, { id: "T-0008", gone: true }] }),
  note("e", "Done already", 70, { status: "archived", file: "inbox/triaged/2026-12/e.md", reason: "duplicate" }),
];

test("the Inbox list", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { InboxList } = await import("../components/inbox/InboxList");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (query = "", rows = ROWS, partial: { name: string; reason: string; item?: boolean }[] = []) => {
    const view = { rows, partial, counts: {}, asOf: new Date(NOW).toISOString() };
    const list = h(PathnameContext.Provider, { value: "/inbox" }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(InboxList, { view })));
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, list));
    const [before, panel = ""] = html.split('data-part="panel"');
    return { html, panel, rows: before!.split('class="dodd-row"').slice(1), found: [...before!.matchAll(/href="\/inbox\?[^"]*note=inbox%2F(\w)\.md"/g)].map((m) => m[1]).join(""), count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1] };
  };

  const plain = draw();
  assert.deepEqual([plain.found, plain.count, plain.panel], ["abc", "3 of 5", ""], "what waits, and no note opened by itself");
  for (const words of ["Call the vendor", "2h ago", "Capture"]) assert.ok(plain.rows[0]!.includes(words), words);
  assert.ok(plain.rows[1]!.includes("Agent") && !plain.rows[2]!.includes("dodd-tag"), "a note that names no source gets no tag");
  assert.ok(plain.rows[2]!.includes("2 days ago"));
  assert.ok(plain.rows.every((row) => row.match(/<a /g)?.length === 1 && !row.includes("Waiting")), "one row is one link");
  assert.deepEqual([draw("status=all").found, draw("status=processed").found, draw("status=archived").found], ["abcde", "d", "e"]);
  assert.deepEqual(draw("status=all").rows.map((row) => /Waiting|Processed|Archived/.exec(row)?.[0]), ["Waiting", "Waiting", "Waiting", "Processed", "Archived"], "every row says where its note is");
  assert.ok(draw("status=processed").rows[0]!.includes("Processed") && draw("status=archived").rows[0]!.includes("Archived"));
  assert.deepEqual([draw("q=VENDOR+call").found, draw("q=retention+about").found, draw("q=vendor+snapshot").found], ["a", "b", ""], "every word, in the title or the text");
  assert.match(draw("q=snapshot").rows[0]!, /href="\/inbox\?q=snapshot&amp;note=inbox%2Fb\.md"/, "a row keeps the search");

  // Nothing waits: the page says so, and the others are one press away.
  const done = draw("", ROWS.slice(3)).html;
  assert.match(done, /Inbox is empty/);
  assert.match(done, /Show all notes/);
  assert.match(draw("", []).html, /Inbox is empty/);
  assert.doesNotMatch(draw("", []).html, /Show all notes/);
  assert.match(draw("q=nothing").html, /No notes match these filters/);
  assert.match(draw("", ROWS, ["quick-idea.md", "untitled-3.md"].map((name) => ({ name, reason: "why", item: true }))).html, /2 notes can&#x27;t be read: quick-idea\.md, untitled-3\.md</);

  const open = draw("note=inbox/a.md");
  assert.match(open.html, /data-selected=""/);
  assert.match(open.panel, /Call the vendor[\s\S]*Captured [\s\S]*2h ago[\s\S]* · Capture</, "what the row knows stands there while the note is read");
});

test("the open note", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { NOTE } = await import("../components/inbox/NotePanel");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { asCleanHtml } = await import("@dodd/ui");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (row: ListedNote, over: Partial<NoteRecord> = {}) => {
    const record = { ...row, body: "more", html: asCleanHtml("<p>more</p>"), projects: [], partial: [], counts: {}, asOf: new Date(NOW).toISOString(), ...over } as never;
    const drawn = h(PathnameContext.Provider, { value: "/inbox" }, h(SearchParamsContext.Provider, { value: new URLSearchParams() as never }, NOTE.sections(record, { level: 3 })));
    return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, drawn));
  };
  const parts = (html: string) => [...html.matchAll(/<h3[^>]*>(?:<[^>]*>)*([^<]*)/g)].map((m) => m[1]);
  const waits = draw(ROWS[0]!, { project: "NOVA" });
  assert.deepEqual(parts(waits), ["Note", "Process", "Archive"]);
  for (const words of ["<p>more</p>", ">Edit<", 'value="Call the vendor"', 'value="NOVA"', "Creates a task for you in NOVA. Nothing is written until you choose Create.", "Why it needs no action"]) assert.ok(waits.includes(words), words);
  assert.match(draw(ROWS[0]!), /Creates a task for you, without a project\./);
  assert.match(draw(ROWS[0]!, { body: "", html: asCleanHtml("") }), /The title is the whole note\./);

  const done = draw(ROWS[3]!);
  assert.deepEqual(parts(done), ["Result", "Note"]);
  assert.match(done, /Task created: Rotate the staging key · <a[^>]*href="\/tasks\?task=T-0007"[^>]*>(?:<[^>]*>)*Open ATLAS-7/);
  assert.match(done, /It became the task T-0008, which has been deleted since\./);
  assert.doesNotMatch(done, /<input|<textarea|>(?:Edit|Create|Archive|Delete)</, "a processed note is only read");
  assert.match(draw(note("f", "Tasks can't be read", 9, { status: "processed", became: [{ id: "T-0009" }] })), /Task created · <a[^>]*>(?:<[^>]*>)*Open T-0009/, "its number is known all the same");
  const filed = note("h", "Filed", 9, { status: "processed", filed: { id: "vault/learnings/x/README.md", kind: "learning" } });
  assert.match(draw(filed), /Filed as Learning · <a[^>]*href="\/library\?item=vault%2Flearnings%2Fx%2FREADME\.md"[^>]*>(?:<[^>]*>)*Open it/);
  assert.match(draw(filed, { filedGone: true }), /Filed as Learning, which has been moved or deleted since\./);
  const archived = draw(ROWS[4]!);
  assert.deepEqual([parts(archived), /duplicate/.test(archived), /<input/.test(archived)], [["Archived", "Note"], true, false]);
  assert.match(draw(note("g", "No reason", 9, { status: "archived" })), /No reason was given\./);
  assert.deepEqual([NOTE.header({ ...ROWS[0]! } as never).status, NOTE.header({ ...ROWS[3]! } as never).status], [undefined, { kind: "done", label: "Processed" }]);
  assert.deepEqual([Boolean(NOTE.rename!(ROWS[0] as never)), Boolean(NOTE.rename!(ROWS[4] as never))], [true, false]);
});

test("the words and the times of a note", () => {
  assert.equal(inboxHref(), "/inbox");
  assert.equal(inboxHref("inbox/2026-12-01-first note.md"), "/inbox?note=inbox%2F2026-12-01-first%20note.md");
  for (const other of ["missions/x/README.md", "inbox/triaged/2026-12/a.md", "inbox/../secrets.md"]) assert.equal(inboxHref(other), "/inbox");
  // Capturing cuts a long first line. The page shows it whole, as far as a title can go.
  assert.equal(shownTitle("Ask the accountant about…", "Ask the accountant about the wording\nand more"), "Ask the accountant about the wording");
  assert.equal(shownTitle("To be continued…", "Another text"), "To be continued…", "a title somebody wrote like this");
  assert.equal(shownTitle("Short", "Short\nand more"), "Short");
  const endless = shownTitle("word word…", "word ".repeat(100));
  assert.ok(endless.length <= 200 && endless.endsWith("word…"), endless);
  assert.equal(noteStamp("2026-12-12T09:12:00.000Z", "UTC"), "2026-12-12 09:12");
  assert.deepEqual(["2026-12-12T13:12:00+04:00", "2026-12-12", "2026-12-12T09:12", "nonsense", ""].map((at) => capturedAt(at, NOW)), ["2026-12-12T09:12:00.000Z", "2026-12-12", "2026-12-12T09:12", "2026-12-15T10:00:00.000Z", "2026-12-15T10:00:00.000Z"]);
  assert.deepEqual(["2026-12-12T09:12:00.000Z", "2026-12-12T09:12"].map(agoValue), ["2026-12-12T09:12:00.000Z", "2026-12-12"]);
  assert.deepEqual(["capture bar", "Widget", "session 41 in atlas", undefined].map(sourceLabel), ["Capture", "Capture", "Agent", undefined]);
});
