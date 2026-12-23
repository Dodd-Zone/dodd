// Self-test: the Library list (components/library/LibraryList.tsx) and its filters (lib/pages/library-fields.ts), without a browser.
//   - a row is one link with its type, project and age; a report that was not read has a dot with a name;
//   - the ready-made filters carry the number they show, and a number that is not known is not drawn;
//   - an old address of the Library becomes the filters that show the same, or stays, and then the page says so;
//   - what is typed in a note is kept until it is saved or discarded, also where the browser's storage is closed.
// What is read is in library-read.selftest.ts, the rest in e2e/specs/37-library-list.spec.mjs.
// Run: node --import tsx scripts/library-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { contentView } from "../lib/content-model-client";
import { displayTitle } from "../lib/format/display";
import { formOf, keepNoteDraft, noteDraft, onto, sameText, type NoteDraft } from "../lib/note-draft";
import type { ListedDocument } from "../lib/pages/library";
import { libraryFields, libraryQuery } from "../lib/pages/library-fields";
import { everything, matching } from "../lib/pages/list-spec";
import { libraryAt } from "./lib/library-at";

const NOW = "2026-12-15T10:00:00Z";
const doc = (id: string, kind: string, title: string, hoursAgo: number, over: Partial<ListedDocument> = {}): ListedDocument => ({ id, kind, title, at: Date.parse(NOW) - hoursAgo * 3600_000, ...over });
const ROWS = [
  doc("ops-runs/health/1.md", "report", "Content health", 2, { reviewed: false, job: "health", tags: ["daily"] }),
  doc("ops-runs/health/2.md", "report", "Content health before", 30, { reviewed: true, job: "health" }),
  doc("missions/a/README.md", "mission", "Audit payouts", 3 * 24, { status: "active", project: "ATLAS", slug: "a" }),
  doc("missions/b/README.md", "mission", "Replay webhooks", 40 * 24, { status: "complete", project: "ORBIT", slug: "b" }),
  doc("inbox/n.md", "inbox-item", "Call the vendor", 200 * 24),
];
const draw = (query = "", over: object = {}) => {
  const html = libraryAt({ query, now: NOW, rows: ROWS, active: "active", counts: { unread: 1, active: 1 }, ...over });
  const [before, panel = ""] = html.split('data-part="panel"');
  return { html, panel, rows: before!.split('class="dodd-row"').slice(1), found: [...before!.matchAll(/data-part="name" dir="auto">([^<]*)/g)].map((m) => m[1]) };
};

test("the rows and the ready-made filters", () => {
  const { rows, html, panel, found } = draw();
  assert.deepEqual([found, panel], [["Content health", "Content health before", "Audit payouts", "Replay webhooks", "Call the vendor"], ""], "newest first, and nothing opens by itself");
  assert.ok(rows.every((row) => row.match(/<a /g)?.length === 1 && !row.includes("<button")), "one row is one link");
  assert.deepEqual(rows.map((row) => row.includes('aria-label="Unread"')), [true, false, false, false, false]);
  for (const words of ["ATLAS", "3 days ago", "Mission"]) assert.ok(rows[2]!.includes(words), words);
  assert.ok(rows[4]!.includes(">Note<"));
  const links = (from: string) => [...from.matchAll(/href="([^"]*)"[^>]*><span data-part="label">([^<]*)<\/span>(?:<span data-part="count">(\d+))?/g)].map((m) => [m[2], m[3], m[1]!.replaceAll("&amp;", "&")]);
  assert.deepEqual(links(html), [
    ["Unread reports · ", "1", "/library?type=report&status=unread"],
    ["Active missions · ", "1", "/library?type=mission&status=active"],
    ["Last 7 days", undefined, "/library?updated=7d"],
  ]);
  assert.deepEqual(links(draw("", { counts: {}, active: undefined }).html).map((l) => l[1]), [undefined, undefined], "no number and no status, and none made up");
  assert.deepEqual(links(draw("item=inbox/n.md").html).find((l) => l[0] === "Last 7 days")![2], "/library?updated=7d&item=inbox%2Fn.md", "the open document stays");
  // The one that is set is marked and takes only its own filters away.
  const set = (query: string) => [...draw(query).html.matchAll(/<a [^>]*aria-current="true"[^>]*href="([^"]*)"|<a [^>]*href="([^"]*)"[^>]*aria-current="true"/g)].map((m) => (m[1] ?? m[2])!.replaceAll("&amp;", "&"));
  assert.deepEqual(["", "type=report", "type=report&status=unread", "type=report&status=unread&updated=7d&q=health&item=inbox/n.md"].map(set), [[], [], ["/library"], ["/library?updated=7d&q=health&item=inbox%2Fn.md", "/library?type=report&status=unread&q=health&item=inbox%2Fn.md"]]);
  assert.match(draw("view=stale").html, /That view no longer exists; showing everything/);
  assert.match(draw("", { rows: [], counts: {} }).html, /No documents yet/);
  assert.match(draw("type=project").html, /No documents match these filters/);
  const looking = draw("q=nothing").html;
  assert.deepEqual([/Searching the text of the documents…/.test(looking), /No documents match/.test(looking)], [true, false], "the texts are not searched yet");
  const none = draw("type=mission&status=active", { rows: ROWS.filter((d) => d.status !== "active"), counts: { unread: 1, active: 0 } });
  assert.deepEqual([links(none.html)[1]![1], none.found], ["0", []], "Active missions 0 shows none");
  assert.match(none.html, /aria-label="Status: active, remove this filter"/);
  for (const gone of ["project=GONE", "tag=gone", "job=gone", "status=gone", "type=gone"]) assert.deepEqual(draw(gone).found, [], gone);
  // Mark all read is only there where it can mark something.
  const learnings = Array.from({ length: 50 }, (_, i) => doc(`vault/learnings/${i}/README.md`, "learning", `Learning ${i}`, 1));
  assert.deepEqual(
    [draw(), draw("type=mission"), draw("", { rows: [...learnings, ...ROWS] }), draw("", { loading: true }), draw("", { rows: [], counts: {}, error: { name: "The library", reason: "why" } })].map((d) => d.html.includes("Mark all read")),
    [true, false, false, false, false],
  );
  assert.match(draw("", { headers: [{ name: "content/a.md", reason: "why" }] }).html, /The details at the top of 1 document can(?:'|&#x27;)t be read: content\/a\.md\. Its title and project may be missing\./);
  const open = draw("item=missions/a/README.md").panel;
  for (const words of ["Audit payouts", ">Mission<", ">3 days ago<", "content/missions/a/README.md", "Loading"]) assert.ok(open.includes(words), `what the row knows stands there while the rest is read: ${words}`);
  assert.match(open, /href="\/missions\?mission=a"[^>]*>(<[^>]*>)*Open mission/);
  assert.match(open, /href="\/library\/item\/missions\/a\/README\.md"/);
});

test("search, filters and sort", () => {
  const found = (values: Record<string, unknown>, hits?: Parameters<typeof libraryFields>[1]) => {
    const fields = libraryFields({ rows: ROWS, headers: [], asOf: NOW }, hits);
    return matching(fields, { ...everything(fields), ...values } as never, ROWS).map((d) => ROWS.indexOf(d));
  };
  assert.deepEqual(found({ q: "payouts atlas" }), [2], "every word, wherever it stands");
  assert.deepEqual(found({ q: "vendor" }, { term: "vendor", ids: new Set(["missions/b/README.md"]) }), [4, 3], "a document that has the words in its text comes after one that has them in its title");
  assert.deepEqual(found({ q: "vendors" }, { term: "vendor", ids: new Set(["missions/b/README.md"]) }), [], "an answer for other words is none for these");
  // The title first, then what else the row says, then the texts: a later answer of the server moves no row that is there, in any order.
  const audit = { term: "payouts", ids: new Set(["ops-runs/health/1.md", "missions/a/README.md"]) };
  assert.deepEqual([found({ q: "payouts" }), found({ q: "payouts" }, audit), found({ q: "payouts", sort: "title" }, audit)], [[2], [2, 0], [2, 0]]);
  assert.deepEqual([found({ q: "a" }), found({ q: "missions", sort: "title" }, { term: "missions", ids: new Set(["inbox/n.md"]) })], [[0, 1, 2, 3, 4], [2, 3, 4]]);
  assert.deepEqual(found({ q: " " }), [0, 1, 2, 3, 4], "a space searches for nothing");
  assert.deepEqual([found({ updated: "7d" }), found({ updated: "90d" })], [[0, 1, 2], [0, 1, 2, 3]]);
  assert.deepEqual([found({ status: "unread" }), found({ job: "health" }), found({ tag: "daily" })], [[0], [0, 1], [0]]);
  assert.deepEqual(found({ sort: "title" }), [2, 4, 0, 1, 3]);
});

test("a title that a job wrote with a number", () => {
  const said = (title: string) => displayTitle({ title });
  for (const [written, title] of [
    ["1 worktree(s) removable, 34 need attention", "1 worktree removable, 34 need attention"],
    ["Report: 3 file(s), 1 link(s)", "3 files, 1 link"],
    ["1 stale worktree(s), 3 open item(s) need attention", "1 stale worktree, 3 open items need attention"],
    ["1 health-check item(s), 2 open-link item(s)", "1 health-check item, 2 open-link items"],
    ["2 reports and 1 old item(s)", "2 reports and 1 old item"],
    ["0.1 file(s), 1,234 file(s), 21 file(s), 0 file(s)", "0.1 files, 1,234 files, 21 files, 0 files"],
    ["The file(s) of 2026", "The file(s) of 2026"],
  ] as const) assert.equal(said(written), title);
});

test("the addresses from before this page", () => {
  const views = () => [{ id: "today", preset: "today" }, { id: "activity", preset: "activity" }, { id: "reading", filter: { kind: "report", reviewed: false } }, { id: "all", filter: {} }, { id: "vault", filter: { kindIn: ["decision", "learning"] } }, { id: "notes", filter: { kind: "inbox-item", tag: "Later" } }, { id: "two", filter: { statusIn: ["active", "draft"] } }];
  const now = (query: string) => libraryQuery(query, views);
  assert.deepEqual(["", "type=mission&q=a", "item=missions/a/README.md", "tag=daily"].map(now), [null, null, null, null], "an address of today is left alone");
  assert.equal(now("view=all"), "");
  assert.equal(now("view=reading&item=ops-runs/a.md"), "item=ops-runs%2Fa.md&type=report&status=unread");
  assert.equal(now("view=vault&q=x"), "q=x&type=decision,learning");
  assert.equal(now("view=activity&layout=feed"), "");
  assert.equal(now("view=notes"), "type=note&tag=later");
  assert.equal(now("view=reading&kind=mission"), "type=mission&status=unread", "what the address says itself comes first");
  assert.equal(now("tag=Later"), "tag=later");
  for (const lost of ["today", "two", "nowhere"]) assert.equal(now(`view=${lost}`), null, lost);
  assert.ok(contentView().labels["inbox-item"], "the workspace names the type of a captured note");
});

test("typed text on top of a newer note", () => {
  const note = (over: object = {}) => ({ id: "inbox/a.md", name: "a", title: "A", body: "text", fields: { type: "inbox", k: "v", tags: ["x"] }, mtime: 1, ...over });
  const read = formOf(note());
  assert.deepEqual(read.props, [{ key: "k", value: "v" }, { key: "tags", value: '["x"]' }]);
  // Only what was typed since stays; the rest is the newer version, also a property that came or went.
  const typed = { ...read, title: "A, typed" };
  const side = onto(typed, note({ body: "newer", fields: { k: "v", more: "1" }, mtime: 2 }), read);
  assert.deepEqual([side.title, side.body, side.props, side.newer, side.doc.mtime], ["A, typed", "newer", [{ key: "k", value: "v" }, { key: "more", value: "1" }], undefined, 2]);
  // Both changed the same: the typed text stays in the form, the other one beside it, also after a second change elsewhere.
  const both = onto({ ...read, body: "mine", props: [] }, note({ body: "newer", fields: { k: "w" } }), read);
  assert.deepEqual([both.body, both.props, both.newer], ["mine", [], [{ label: "Content", value: "newer" }, { label: "k", value: "w" }]]);
  assert.deepEqual(onto(both, note({ body: "newer", title: "B", fields: {} }), { name: "a", title: "A", body: "newer", props: both.read }).newer, [{ label: "Content", value: "newer" }]);
  assert.deepEqual([sameText(read, { ...read, newer: [] }), sameText(read, { ...read, newValue: "x" })], [true, false]);
});

test("what is typed is kept", () => {
  const read: NoteDraft = { doc: { id: "inbox/a.md", name: "a", title: "A", body: "text", fields: {}, mtime: 1 } as unknown as NoteDraft["doc"], name: "a", title: "A", body: "text", props: [{ key: "k", value: "v" }], read: [{ key: "k", value: "v" }], newKey: "", newValue: "" };
  const kept = new Map<string, string>();
  const open = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const closed = { getItem() { throw new Error("no"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("no"); } };
  for (const storage of [open, closed]) {
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
    keepNoteDraft("inbox/a.md", read);
    assert.equal(noteDraft("inbox/a.md"), null, "a form in which nothing is typed is not kept");
    for (const typed of [{ body: "text and more" }, { props: [] }, { newKey: "o" }]) {
      keepNoteDraft("inbox/a.md", { ...read, ...typed });
      assert.deepEqual(noteDraft("inbox/a.md"), { ...read, ...typed });
      assert.equal(noteDraft("inbox/b.md"), null);
    }
    keepNoteDraft("inbox/a.md", null);
    assert.equal(noteDraft("inbox/a.md"), null, "saved or discarded");
  }
  assert.equal(kept.size, 0);
  kept.set("dodd.note-draft:inbox/a.md", "{");
  Object.defineProperty(globalThis, "localStorage", { value: open, configurable: true });
  assert.equal(noteDraft("inbox/a.md"), null, "what is not ours is no draft");
});
