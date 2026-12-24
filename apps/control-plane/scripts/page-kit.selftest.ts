// Self-test: the parts of the page kit that need no browser (lib/pages, frames of components/page).
//   - a page's loader never throws: a failed read has the page's own fields blank, and says what failed and why;
//   - it lets the page go out before it reads;
//   - the fields of a list say which rows match, and a link with several projects or a value that no record has still works;
//   - its numbers are of what is found, its times say the exact one, and no style is imported twice;
//   - a list is drawn as empty, filtered away, failed or read in part, and never one for the other;
//   - a record says whether it is there, missing, failed or read in part, and each looks different;
//   - the example page is no route of a normal build.
// The rest is in e2e/specs/27-page-kit.spec.mjs and 31-page-kit-record.spec.mjs. Run: node --import tsx scripts/page-kit.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NONE, readFilters } from "../lib/filter-params";
import { ALL, choose, everything, isSet, linked, matching, order, pick, search, specOf, hides, notThere } from "../lib/pages/list-spec";
import { pageLoader, sinceYesterday, type PageView } from "../lib/pages/page-view";
import { recordLoader, recordRoute } from "../lib/pages/record-view";
import { idOf } from "../lib/pages/words";

interface Item { title: string; project: string; state: string }
const ITEMS: Item[] = [
  { title: "Retry failed payouts", project: "ATLAS", state: "doing" },
  { title: "Write the notes", project: "BOREAL", state: "todo" },
  { title: "Close the ledger", project: NONE, state: "done" },
];
const FIELDS = {
  q: search<Item>("Search", (r) => [r.title, r.project]),
  project: choose<Item>("Project", ["ATLAS", "BOREAL", NONE], (r) => r.project, "No project"),
  status: pick<Item>("Status", { open: "Open", done: "Done" }, (r) => (r.state === "done" ? "done" : ["open", r.state]), "open"),
  sort: order<Item>({ title: ["Title", (a, b) => a.title.localeCompare(b.title)], last: ["Last", (a, b) => b.title.localeCompare(a.title)] }, "title"),
};
const titles = (address: string) => matching(FIELDS, readFilters(specOf(FIELDS), address), ITEMS).map((r) => r.title.split(" ")[0]);

test("the address says which rows a list has, and in which order", () => {
  assert.deepEqual(titles(""), ["Retry", "Write"], "Open is the first value");
  assert.deepEqual(titles("?status=all&sort=last"), ["Write", "Retry", "Close"]);
  assert.deepEqual(titles("?status=all&project=ATLAS,none"), ["Close", "Retry"]);
  assert.deepEqual(titles("?status=all&q=FAILED+atlas"), ["Retry"], "every word, in any of the row's words");
  assert.deepEqual([titles("?status=nonsense"), titles("?sort=nonsense&q=++")], [[], ["Retry", "Write"]], "a filter doesn't ignore what it doesn't have; a sort does");
  assert.deepEqual([notThere(FIELDS.status, "nonsense"), notThere(FIELDS.project, ["ATLAS", "GONE"]), notThere(FIELDS.status, ALL), notThere(FIELDS.project, [])], ['Status has no "nonsense"', 'Project has no "GONE"', undefined, undefined]);
  assert.deepEqual([hides("open"), hides(ALL), hides([]), hides(["ATLAS"])], [true, false, false, true]);
  assert.deepEqual(choose<Item>("Project", [NONE, "NOVA", "ATLAS"], () => [], "No project").options.map((o) => o.label), ["All", "ATLAS", "NOVA", "No project"], "one order on every page");
  assert.deepEqual([titles("?project=GONE"), titles("?project=GONE,ATLAS"), titles("?project=all"), titles("?project=")], [[], ["Retry"], ["Retry", "Write"], ["Retry", "Write"]], "a value of the data that no record has shows none, not all");
  assert.deepEqual(matching(FIELDS, everything(FIELDS), ITEMS).length, 3);
  assert.equal(FIELDS.project.options.at(-1)!.label, "No project");
  // A field that only a link sets: it filters as the others do, has no "all" of its own, and a changed one is drawn as a chip.
  const withLink = { ...FIELDS, letter: linked<Item>("Letter", { r: "r", w: "w" }, (r) => r.title[0]!.toLowerCase()) };
  const found = (address: string) => matching(withLink, readFilters(specOf(withLink), address), ITEMS).map((r) => r.title.split(" ")[0]);
  assert.deepEqual([found("?letter=w"), found("?letter=x"), found("?letter=w,r"), isSet(withLink.letter, readFilters(specOf(withLink), "").letter!)], [["Write"], [], [], false]);
  assert.deepEqual([isSet(FIELDS.status, "open"), isSet(FIELDS.status, ALL), isSet(FIELDS.project, []), isSet(FIELDS.project, ["ATLAS"]), isSet(FIELDS.q, "a")], [false, true, false, true, true]);
});

test("a loader never throws, and a failed read is not an empty one", async () => {
  const good = await pageLoader("items", { rows: [] as Item[] }, () => ({ rows: ITEMS, counts: { waiting: null } }))();
  assert.deepEqual([good.rows.length, good.partial, good.counts, good.error], [3, [], { waiting: null }, undefined]);
  const bad = await pageLoader("items", { rows: [] as Item[] }, () => { throw new Error("no such folder"); })();
  assert.deepEqual([bad.rows, bad.error], [[], { name: "items", reason: "no such folder" }]);
  assert.ok(Date.parse(bad.asOf) > 0);
  const gone = Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  await assert.rejects(pageLoader("items", {}, () => { throw gone; })(), "notFound() reaches a page that awaits its loader");
});

test("a loader that reads without giving way starts once the page had its turns", async () => {
  let turns = 0;
  let at = -1;
  const count = () => { turns += 1; if (at < 0) setImmediate(count); };
  setImmediate(count);
  const view = pageLoader("items", {}, () => { at = turns; return {}; })();
  assert.equal(at, -1);
  await view;
  assert.ok(at >= 30, `it began after ${at} turns`);
});

test("a number without an earlier one says so", () => {
  assert.deepEqual(sinceYesterday(5, 3), { change: { by: 2, since: "since yesterday" } });
  assert.deepEqual([sinceYesterday(5, null), sinceYesterday(null, 3)], [{ note: "No comparison yet" }, {}]);
});

test("a list says whether it is empty, filtered away, failed or read in part", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { ListPage } = await import("../components/page/ListPage");
  const { Row } = await import("@dodd/ui");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (over: Partial<PageView<{ rows: Item[] }>>, query = "", more = {}) => {
    const view = { rows: ITEMS, partial: [], counts: {}, asOf: "2026-12-22T10:00:00Z", ...over };
    const list = h(ListPage<{ rows: Item[] }>, { view, noun: ["item", "items"], layout: { status: 80 }, fields: FIELDS, row: (r) => h(Row, { key: r.title, title: r.title, href: "/x" }), ...more });
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, list)));
    return { rows: html.match(/class="dodd-row"/g)?.length ?? 0, count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1], html };
  };
  const full = draw({});
  assert.deepEqual([full.rows, full.count], [2, "2 of 3"]);
  const inside = draw({}, "?project=BOREAL&status=all", { fixed: { project: "ATLAS" } });
  assert.deepEqual([inside.rows, inside.count, /aria-label="Project/.test(inside.html)], [1, "1 of 1", false], "a fixed project is not the address's");
  // The toolbar and the headers say how many are found, not how many are drawn, and what a page gives as the number of a group is not used.
  const heads = (html: string) => [...html.matchAll(/<h2[^>]*data-part="label"(.*?)<\/h2>/gs)].map((m) => m[1]!.replace(/^[^>]*>|<[^>]*>/g, ""));
  const byProject = { of: (r: Item) => r.project, order: ["ATLAS"], head: (id: string, all: unknown[]) => ({ label: id, level: 2, count: all.length }) };
  const paged = draw({ rows: Array.from({ length: 7 }, (_, i) => ({ title: `Item ${i}`, project: "ATLAS", state: i ? "todo" : "done" })) }, "", { pageSize: 4, groups: byProject });
  assert.deepEqual([paged.rows, paged.count, heads(paged.html), /Show 2 more/.test(paged.html)], [4, "6 of 7", ["ATLAS · 6"], true]);
  // Two levels: a group without a header of its own, and an outer one that stands last, also without a row.
  const levels = { of: (r: Item) => r.state, head: (id: string) => (id === "todo" ? null : { label: id, level: 3 }), within: { of: (r: Item) => r.project, head: (id: string) => ({ label: id, level: 2 }), last: ["ATLAS", "LOCKED", "OTHER"], stands: (id: string) => id === "LOCKED", top: (id: string) => (id === "LOCKED" ? h("p", null, "It is locked") : null) } };
  const two = draw({}, "", { groups: levels }).html;
  assert.deepEqual([heads(two), /<h3/.test(two), /<h3[^>]*>.{0,40}todo/s.test(two), /aria-label="BOREAL"/.test(two), /LOCKED.*It is locked/s.test(two)], [["BOREAL", "ATLAS", "LOCKED"], true, false, true, true]);
  assert.doesNotMatch(draw({ rows: [] }, "", { groups: levels }).html, /No items yet/, "there may be some that can't be read");
  const first = draw(undefined as never, "?project=GONE", { view: undefined });
  assert.match(first.html, /dodd-skeleton.*Loading items/s);
  assert.match(first.html, /aria-label="Project" role="combobox"[^>]*>.{0,300}?data-part="value"[^>]*>GONE</s, "the toolbar is there before the rows, with the project of the link");
  assert.deepEqual([first.count, /No items/.test(first.html)], [undefined, false]);
  assert.match(draw({ rows: [] }).html, /No items yet/);
  assert.match(draw({}, "?q=zzz").html, /No items match these filters.*Clear filters/s);
  assert.match(draw({}, "?project=GONE").html, /aria-label="Project" role="combobox"[^>]*>.{0,300}?data-part="value"[^>]*>GONE<.*No items match these filters.*Clear filters/s, "a project that is gone can be taken away");
  const looking = draw({}, "?q=zzz", { searching: "Searching the notes…" }).html;
  assert.deepEqual([/Searching the notes…/.test(looking), /No items/.test(looking)], [true, false], "more may still come");
  assert.match(draw({ rows: [ITEMS[2]!] }).html, /No items match these filters.*Show all items/s, "nothing to clear: the first values hide it");
  assert.match(draw({}, "?status=nonsense").html, /No items match these filters\. Status has no &quot;nonsense&quot;\./);
  assert.match(full.html, />Filters · 1</, "what hides rows from the start is said, too");
  assert.doesNotMatch(full.html, />Clear</, "but there is nothing to clear");
  const failed = draw({ rows: [], error: { name: "items", reason: "no such folder" } });
  assert.match(failed.html, /Items can&#x27;t be read.*no such folder/s);
  assert.deepEqual([failed.count, /No items/.test(failed.html)], ["–", false]);
  const part = draw({ partial: [{ name: "a.md", reason: "bad header", item: true }, { name: "b.md", reason: "bad header", item: true }] });
  assert.match(part.html, /2 items can&#x27;t be read/);
  assert.equal(part.rows, 2);
  assert.doesNotMatch(draw({ rows: [], partial: [{ name: "a.md", reason: "bad header", item: true }] }).html, /No items/);
});

const loadItem = recordLoader<Item>("item", async (id) => {
  if (id === "locked") throw new Error("The file is locked");
  const found = ITEMS.find((r) => r.title === id);
  return found ? { ...found, partial: found.project === "BOREAL" ? [{ name: "steps.yaml", reason: "bad header" }] : [] } : null;
});

test("the rows of every list say the exact time, and no style is imported twice", () => {
  const root = path.join(import.meta.dirname, "..");
  const files = fs.globSync("components/**/*.tsx", { cwd: root }).map((name) => ({ name, text: fs.readFileSync(path.join(root, name), "utf8") }));
  const lists = files.filter(({ text }) => /<(ListPage|Row)\b/.test(text));
  assert.ok(lists.length > 6);
  assert.deepEqual(lists.filter(({ text }) => text.includes("exact={false}")).map(({ name }) => name), []);
  const styles = [...fs.readFileSync(path.join(root, "app/globals.css"), "utf8").matchAll(/^@import "([^"]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(styles.filter((s, i) => styles.indexOf(s) !== i), []);
});

test("a record is there, missing, failed or read in part", async () => {
  const [good, gone, bad] = [await loadItem(ITEMS[0]!.title), await loadItem("x"), await loadItem("locked")];
  assert.deepEqual([good.project, good.missing, good.error], ["ATLAS", undefined, undefined]);
  assert.deepEqual([gone.missing, gone.trashed, gone.error], [true, undefined, undefined]);
  const thrown = await recordLoader<Item>("item", async () => ({ trashed: "Old plan" }))("x");
  assert.deepEqual([thrown.missing, thrown.trashed], [true, "Old plan"]);
  assert.deepEqual([bad.missing, bad.error], [undefined, { name: "item", reason: "The file is locked" }]);
  const asked = await recordRoute(loadItem)(new Request("http://x/read?id=Write%20the%20notes"));
  assert.equal(asked.headers.get("cache-control"), "no-store");
  assert.deepEqual((await asked.json()).partial, [{ name: "steps.yaml", reason: "bad header" }]);
  assert.deepEqual([idOf("a%20b"), idOf("100%")], ["a b", "100%"]);
});

test("each of them looks different, on the record's own page", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { RecordPage } = await import("../components/page/RecordPage");
  const { PanelSection } = await import("@dodd/ui");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const kind = {
    noun: "item", param: "item", from: "/read", all: { href: "/items", label: "All items" }, of: () => "",
    header: (r: Item) => ({ title: r.title }), sections: (r: Item, at: { level: 2 | 3 }) => h(PanelSection, { title: "Project", ...at }, r.project),
  };
  const draw = async (id: string) => {
    const page = h(RecordPage<Item>, { kind, id, view: await loadItem(id), trail: (r) => [{ href: "/items", label: r ? r.project : "Items" }] });
    return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams() as never }, page)));
  };
  const good = await draw("Retry failed payouts");
  assert.match(good, /<h1[^>]*>.*Retry failed payouts/s);
  assert.equal(good.match(/<h1/g)!.length, 1, "the record's own title is the page's");
  assert.match(good, /<h2[^>]*>.*Project/s);
  assert.match(good, /aria-label="Location".*ATLAS.*aria-current="page">Retry failed payouts/s, "the trail ends with it");
  assert.doesNotMatch(good, /role="alert"|All items/);
  assert.match(await draw("Write the notes"), /Some of this item can(?:'|&#x27;)t be read.*steps\.yaml.*BOREAL/s);
  const gone = await draw("x");
  assert.match(gone, /No item called “x”.*href="\/items"[^>]*>.*All items/s);
  assert.doesNotMatch(gone, /Retry|Project/);
  const bad = await draw("locked");
  assert.match(bad, /This item can(?:'|&#x27;)t be read.*The file is locked/s);
  assert.match(bad, /Retry/);
});

test("the example page is no route of a normal build", async () => {
  delete process.env.DODD_EXAMPLE_PAGES;
  const { default: config } = (await import("../next.config.mjs")) as { default: { pageExtensions?: string[] } };
  assert.equal(config.pageExtensions, undefined);
});
