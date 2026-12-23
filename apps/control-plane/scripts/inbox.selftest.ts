// Self-test: the Inbox list and its panel (components/inbox), drawn without a browser, and the words and times of a note.
//   - the notes that wait are shown first, each one link with its age and source; the address finds the processed and archived ones;
//   - the panel says what became of a note that has left, and that a note is gone;
//   - the old /library?view=inbox leads to the Inbox and keeps the open note only when it is an inbox note.
// What is read is in inbox-read.selftest.ts, the rest in e2e/specs/32-inbox-list.spec.mjs.
// Run: node --import tsx scripts/inbox.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { agoValue, capturedAt, inboxHref, noteStamp, sourceLabel } from "../lib/inbox-notes";
import type { ListedNote } from "../lib/pages/inbox";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const note = (name: string, title: string, hoursAgo: number, over: Partial<ListedNote> = {}): ListedNote => ({
  id: `inbox/${name}.md`, file: `inbox/${name}.md`, status: "waiting", title, text: `${title}: more about ${name}`, when: new Date(NOW - hoursAgo * 3600_000).toISOString(), at: NOW, became: [], ...over,
});
const ROWS = [
  note("a", "Call the vendor", 2, { source: "capture" }),
  note("b", "Snapshot retention", 20, { source: "session 41 in atlas" }),
  note("c", "Written by hand", 50, { when: "2026-12-13" }),
  note("d", "Rotate the key", 60, { status: "processed", file: "inbox/triaged/2026-12/d.md", left: "2026-12-14T08:00:00Z", became: [{ id: "T-0007", key: "ATLAS-7", title: "Rotate the staging key" }, { id: "T-0008", gone: true }] }),
  note("e", "Done already", 70, { status: "archived", file: "inbox/triaged/2026-12/e.md", reason: "duplicate" }),
];

test("the Inbox list and its panel", async () => {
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
  for (const words of ["Captured note", "Call the vendor: more about a", "Process note", "Edit note", "Archive note", "Delete note Call the vendor"]) assert.ok(open.panel.includes(words), words);
  assert.match(open.html, /data-selected=""/);
  // Processed: what it became, under its old address and under the one it has now, also while the list shows others.
  for (const at of ["inbox/d.md", "inbox/triaged/2026-12/d.md"]) {
    const { panel, found } = draw(`note=${at}`);
    assert.equal(found, "abc");
    for (const words of ["Processed note", 'href="/tasks?task=T-0007">ATLAS-7 Rotate the staging key', "T-0008, a task that has since been deleted", "Processed</dt><dd>2026-12-14 "]) assert.ok(panel.includes(words), words);
    assert.doesNotMatch(panel, /Process note|Edit note|Archive note|Delete note/);
  }
  assert.match(draw("note=inbox/e.md").panel, /Archived note[\s\S]*Reason<\/dt><dd>duplicate/);
  assert.match(draw("note=inbox/gone.md").panel, /This note is no longer in the Inbox/);
  // Its file can't be read, or the folder it may be in: then nobody deleted it, and the Inbox is not empty.
  for (const part of [{ name: "gone.md", reason: "why", item: true }, { name: "Processed and archived notes", reason: "why" }]) {
    const { html, panel } = draw("note=inbox/gone.md", ROWS.slice(3), [part]);
    assert.match(panel, /This note can&#x27;t be read\. See the message above the list\./);
    assert.doesNotMatch(html, /deleted\.|Inbox is empty/);
  }
  assert.match(draw("note=inbox/gone.md", ROWS, [{ name: "Tasks", reason: "why" }]).panel, /This note is no longer in the Inbox/);
});

test("the result of processing says what was made, and when nothing was", async () => {
  const { ProcessResult } = await import("../components/inbox/NoteProcess");
  const outcome = { what: "task" as const, key: "ATLAS-7", id: "T-0007", title: "Call the vendor", href: "/tasks?task=T-0007", counts: { inbox: 4, openTasks: 7 }, repeated: false, gone: false };
  const said = (over = {}) => renderToStaticMarkup(h(ProcessResult, { outcome: { ...outcome, ...over }, source: "inbox/a.md" }));
  assert.match(said(), /Inbox <b>4<\/b> · Open tasks <b>7<\/b>[\s\S]*Display key<\/dt><dd>ATLAS-7[\s\S]*Internal ID<\/dt><dd>T-0007/);
  assert.match(said({ repeated: true }), /Already processed: nothing was created again/);
  assert.match(said({ repeated: true, gone: true }), /has since been deleted/);
});

test("the words and the times of a note", () => {
  assert.equal(inboxHref(), "/inbox");
  assert.equal(inboxHref("inbox/2026-12-01-first note.md"), "/inbox?note=inbox%2F2026-12-01-first%20note.md");
  for (const other of ["missions/x/README.md", "inbox/triaged/2026-12/a.md", "inbox/../secrets.md"]) assert.equal(inboxHref(other), "/inbox");
  assert.equal(noteStamp("2026-12-12T09:12:00.000Z", "UTC"), "2026-12-12 09:12");
  assert.deepEqual(["2026-12-12T13:12:00+04:00", "2026-12-12", "2026-12-12T09:12", "nonsense", ""].map((at) => capturedAt(at, NOW)), ["2026-12-12T09:12:00.000Z", "2026-12-12", "2026-12-12T09:12", "2026-12-15T10:00:00.000Z", "2026-12-15T10:00:00.000Z"]);
  assert.deepEqual(["2026-12-12T09:12:00.000Z", "2026-12-12T09:12"].map(agoValue), ["2026-12-12T09:12:00.000Z", "2026-12-12"]);
  assert.deepEqual(["capture bar", "Widget", "session 41 in atlas", undefined].map(sourceLabel), ["Capture", "Capture", "Agent", undefined]);
});
