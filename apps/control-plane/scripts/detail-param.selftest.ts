// Self-test: the address of a page. Records (lib/use-detail-param.ts), filters
// (lib/filter-params.ts), the old Tasks addresses (lib/tasks-redirects.ts) and
// the Inspector's overlay form (the v0.52 phone bug hunt, B01 to B03).
//   - withoutParam drops the record's parameter(s) and keeps the rest of the query;
//   - close goes Back to the entry before when it is another page of this app (a
//     task opened from a mission closes onto the mission, D17), or this page's
//     own address without the record; after a filter change, a deep link, in a
//     new tab, after another site and without the Navigation API it replaces, so
//     a changed filter stays and closing never leaves the app;
//   - opening from the list pushes one entry, moving between records replaces it, with the steps inside the record before;
//   - filters: comma lists, `none`, defaults left out, unknown values dropped,
//     written with replaceState, the open record kept;
//   - every old Tasks address has its new one;
//   - an overlay Inspector is a modal dialog at every width (a roadmap and
//     System's not-found sheet have no register column), and an ordinary one is
//     still the panel beside the list until the width says otherwise.
// Run: node --import tsx scripts/detail-param.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@dodd/tasks";
import { WORK_SCOPES } from "@dodd/tasks/selectors";
import { filterHref, many, one, projectFilter, readFilters, text, writeFilters } from "../lib/filter-params";
import { SCOPE_REDIRECTS, tasksRedirect } from "../lib/old-addresses";
import { closeDetail, useDetailParam, withoutParam } from "../lib/use-detail-param";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { Inspector } = await import("../components/ui/Inspector");
const { ReviewList } = await import("../app/review/ReviewList");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");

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

const checkAsync = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
    check(name, () => {});
  } catch (err) {
    check(name, () => {
      throw err;
    });
  }
};

const ORIGIN = "http://127.0.0.1:4000";
const abs = (u: string) => (u.startsWith("http") ? u : `${ORIGIN}${u}`);

/**
 * A browser at the last of `urls`, with what it was asked to do. `api: false` is one without the Navigation
 * API (which lists this origin's entries only, so an entry from another site is simply not in the list).
 */
function browser(urls: (string | null)[], { api = true, movesOn = false, loadedSince = false } = {}) {
  const calls: string[] = [];
  const entries = urls.map((u, i) => ({ url: u === null ? null : abs(u), key: `k${i}`, sameDocument: !loadedSince || i === urls.length - 1 }));
  const navigation = {
    currentEntry: { index: urls.length - 1, key: `k${urls.length - 1}` },
    entries: () => entries,
    traverseTo: (key: string) => {
      calls.push(`back to ${urls[Number(key.slice(1))]}`);
      // Lands there, unless the user has already gone elsewhere; the promise rejects, as an interrupted one does.
      navigation.currentEntry = { index: Number(key.slice(1)), key: movesOn ? "elsewhere" : key };
      return { committed: Promise.resolve(), finished: Promise.reject(new Error("interrupted")) };
    },
  };
  const write = (method: string) => (_state: unknown, _title: string, url: string) => calls.push(`${method} ${url}`);
  (globalThis as { window?: unknown }).window = {
    location: { href: abs(urls[urls.length - 1]!) },
    history: { pushState: write("pushState"), replaceState: write("replaceState"), back: () => calls.push("history.back") },
    ...(api ? { navigation } : {}),
  };
  const router = {
    push: (url: string) => calls.push(`push ${url}`),
    replace: (url: string) => calls.push(`replace ${url}`),
    refresh: () => calls.push("refresh"),
  } as never;
  return { calls, router };
}

/** What one press of ✕ does at the last of `urls`. */
function close(urls: (string | null)[], param: string | string[] = "task", options: { api?: boolean; shallow?: boolean } = {}) {
  const b = browser(urls, options);
  closeDetail(b.router, param, options);
  return b.calls;
}

check("withoutParam drops the record and keeps the other query", () => {
  assert.equal(withoutParam("/tasks?view=board&task=T-0003&q=run", "task"), "/tasks?view=board&q=run");
  assert.equal(withoutParam("/system?job=notes-digest", "job"), "/system");
  assert.equal(withoutParam("/review/activation?group=skill%3Aa&state=new", ["group", "state"]), "/review/activation");
});

check("a task opened from a mission closes back onto that mission", () => {
  assert.deepEqual(close(["/missions?mission=alpha", "/tasks?task=T-0003"]), ["back to /missions?mission=alpha"]);
  assert.deepEqual(close(["/", "/missions/alpha", "/tasks?task=T-0003"]), ["back to /missions/alpha"]);
});

check("a record opened from its own list goes back to it", () => {
  assert.deepEqual(close(["/tasks?q=run&view=board", "/tasks?view=board&q=run&task=T-0003"]), ["back to /tasks?q=run&view=board"]);
  assert.deepEqual(close(["/", "/?task=T-0003"], "task", { shallow: true }), ["back to /"]);
});

// The page is read again only while the same dashboard answers.
let answers = true;
globalThis.fetch = (async () => (answers ? Response.json({ buildId: null, roles: { web: { dev: true } } }) : new Response("Bad gateway", { status: 502 }))) as typeof fetch;

// The read of the page is asked for in a later task.
const settled = () => new Promise((r) => setTimeout(r, 10));

/** close() on a shallow page, with what it does in a later task too. */
async function closeShallow(urls: (string | null)[], param = "task", opts: { api?: boolean } = {}) {
  const calls = close(urls, param, { ...opts, shallow: true });
  await settled();
  return calls;
}

await checkAsync("a deep link or a new tab stays in Dodd: the address is replaced with the list", async () => {
  assert.deepEqual(close(["/tasks?view=board&task=T-0003"]), ["replace /tasks?view=board"]);
  assert.deepEqual(await closeShallow(["/system?job=notes-digest"], "job"), ["replaceState /system", "refresh"]);
});

check("an entry from another site is never gone back to", () => {
  // The Navigation API leaves it out; were it ever listed, the origin check refuses it.
  assert.deepEqual(close(["https://example.com/tasks", "/tasks?task=T-0003"]), ["replace /tasks"]);
  assert.deepEqual(close(["http://127.0.0.1:4001/", "/tasks?task=T-0003"]), ["replace /tasks"], "another port is another app");
});

await checkAsync("without the Navigation API close replaces", async () => {
  assert.deepEqual(close(["/missions?mission=alpha", "/tasks?task=T-0003"], "task", { api: false }), ["replace /tasks"]);
  assert.deepEqual(await closeShallow(["/tasks", "/tasks?task=T-0003"], "task", { api: false }), ["replaceState /tasks", "refresh"]);
});

check("an entry that is not a page is not gone back to", () => {
  assert.deepEqual(close(["/api/health", "/tasks?task=T-0003"]), ["replace /tasks"]);
  assert.deepEqual(close([null, "/tasks?task=T-0003"]), ["replace /tasks"], "an entry with no url");
});

check("an entry that still shows the record is replaced, or ✕ would not close it", () => {
  assert.deepEqual(close(["/tasks?view=list&task=T-0003", "/tasks?view=board&task=T-0003"]), ["replace /tasks?view=board"]);
  // The same record on another page is where it was opened from.
  assert.deepEqual(close(["/?task=T-0003", "/tasks?task=T-0003"]), ["back to /?task=T-0003"]);
});

await checkAsync("a filter changed while the record was open stays: replace, not Back", async () => {
  assert.deepEqual(close(["/tasks?view=list", "/tasks?view=list&q=run&task=T-0003"]), ["replace /tasks?view=list&q=run"]);
  assert.deepEqual(close(["/tasks?q=old&view=list", "/tasks?view=list&q=new&task=T-0003"]), ["replace /tasks?view=list&q=new"]);
  assert.deepEqual(await closeShallow(["/system?status=failing", "/system?job=notes-digest"], "job"), ["replaceState /system", "refresh"]);
  // Unchanged, in another order and encoding, is still the list.
  assert.deepEqual(close(["/tasks?status=todo,doing&view=list", "/tasks?view=list&status=todo%2Cdoing&task=T-0003"]), ["back to /tasks?status=todo,doing&view=list"]);
});

check("another record on the same page is not gone back to", () => {
  assert.deepEqual(close(["/tasks?task=T-0001", "/tasks?task=T-0002"]), ["replace /tasks"]);
});

check("closing leads past the steps inside the record: from a run of a job to the list, not to the job", () => {
  assert.deepEqual(close(["/system?q=a", "/system?q=a&job=x", "/system?q=a&job=x&run=3"], ["job", "run"]), ["back to /system?q=a"]);
  assert.deepEqual(close(["/activity", "/system?job=x", "/system?job=x&run=3"], ["job", "run"]), ["back to /activity"]);
  assert.deepEqual(close(["/system?job=x", "/system?job=x&run=3"], ["job", "run"]), ["replace /system"], "the job was opened by a link");
  assert.deepEqual(close(["/system", "/system?job=y", "/system?job=x&run=3"], ["job", "run"]), ["replace /system"], "another job");
  assert.deepEqual(close(["/system", "/system?job=x", "/system?q=a&job=x&run=3"], ["job", "run"]), ["replace /system?q=a"], "a filter was changed in between");
});

check("an address that names no record is never a reason to leave the page", () => {
  // The Inbox shows its first note beside the list with no ?note= in the address.
  assert.deepEqual(close(["/", "/inbox"], "note"), ["replace /inbox"]);
});

check("the array form: any of the names counts, all of them are dropped", () => {
  assert.deepEqual(close(["/review", "/review/activation?group=a&state=new"], ["group", "state"]), ["back to /review"]);
  assert.deepEqual(close(["/review/activation?group=a&state=new"], ["group", "state"]), ["replace /review/activation"]);
  assert.deepEqual(close(["/review/activation?group=a&state=new", "/review/activation?group=a&state=new"], ["group", "state"]), ["replace /review/activation"]);
  assert.deepEqual(close(["/review/activation", "/review/activation?group=a&state=new"], ["group", "state"]), ["back to /review/activation"]);
  assert.deepEqual(close(["/review/activation", "/review/activation?kind=skill&group=a&state=new"], ["group", "state"]), ["replace /review/activation?kind=skill"]);
});

check("a second press before the first lands asks for the same entry, not one further", () => {
  const b = browser(["/", "/tasks", "/tasks?task=T-0003"]);
  // Before the first lands the address and the current entry are still the record's.
  const nav = (globalThis as unknown as { window: { navigation: { currentEntry: unknown } } }).window.navigation;
  const before = nav.currentEntry;
  closeDetail(b.router, "task");
  nav.currentEntry = before;
  closeDetail(b.router, "task");
  assert.deepEqual(b.calls, ["back to /tasks", "back to /tasks"]);
});

await checkAsync("the read is not asked for in the same turn as the history change, where the router loses it", async () => {
  const calls = close(["/?task=T-0001"], "task", { shallow: true });
  assert.deepEqual(calls, ["replaceState /"]);
  await settled();
  assert.deepEqual(calls, ["replaceState /", "refresh"]);
});

await checkAsync("after going back the page is read again, also when the traversal's promise rejects", async () => {
  for (const urls of [["/missions?mission=alpha", "/tasks?task=T-0003"], ["/tasks", "/tasks?task=T-0003"]]) {
    const b = browser(urls);
    closeDetail(b.router, "task");
    await settled();
    assert.deepEqual(b.calls, [`back to ${urls[0]}`, "refresh"]);
  }
});

await checkAsync("while the dashboard is away the record closes, and nothing is read", async () => {
  answers = false;
  assert.deepEqual(await closeShallow(["/tasks?task=T-0003"]), ["replaceState /tasks"]);
  assert.deepEqual(await closeShallow(["/tasks", "/tasks?task=T-0003"]), ["back to /tasks"]);
  answers = true;
});

await checkAsync("a page the user has already left again is not read", async () => {
  const b = browser(["/missions", "/tasks?task=T-0003"], { movesOn: true });
  closeDetail(b.router, "task");
  await settled();
  assert.deepEqual(b.calls, ["back to /missions"]);
});

/** The hook on a page rendered for `url`, with the address at `live`: its open() and what it did. */
function hook(url: string, shallow = false, live = url, { before = [], parts = ["pane"], ...how }: { before?: string[]; parts?: readonly string[]; movesOn?: boolean; loadedSince?: boolean } = {}) {
  const b = browser([...before, live], how);
  const u = new URL(abs(url));
  let call: (id: string) => void = () => {};
  let close = () => {};
  const Probe = () => {
    ({ open: call, close } = useDetailParam("task", { shallow, parts }));
    return null;
  };
  renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: b.router },
      h(PathnameContext.Provider, { value: u.pathname },
        h(SearchParamsContext.Provider, { value: u.searchParams }, h(Probe)))),
  );
  return { open: (id: string) => call(id), close: () => close(), calls: b.calls };
}

/** One open() on such a page. */
function open(url: string, id: string, shallow = false, live = url, parts?: readonly string[]) {
  const page = hook(url, shallow, live, { parts });
  page.open(id);
  return page.calls;
}

check("a second move before the first renders is compared with the record asked for, not the rendered one", () => {
  const h = hook("/tasks?task=T-0001");
  h.open("T-0002");
  h.open("T-0002");
  h.open("T-0001");
  assert.deepEqual(h.calls, ["replace /tasks?task=T-0002", "replace /tasks?task=T-0001"]);
});


check("opening from the list pushes one entry; moving between records replaces it", () => {
  assert.deepEqual(open("/tasks?q=run", "T-0001"), ["push /tasks?q=run&task=T-0001"]);
  assert.deepEqual(open("/tasks?q=run&task=T-0001", "T-0002"), ["replace /tasks?q=run&task=T-0002"]);
  assert.deepEqual(open("/", "T-0001", true), ["pushState /?task=T-0001"]);
  assert.deepEqual(open("/?task=T-0001", "T-0002", true), ["replaceState /?task=T-0002"]);
  assert.deepEqual(open("/tasks?task=T-0001", "T-0001"), [], "the open record again is nothing");
  const project = "/projects/ATLAS?tab=missions";
  assert.deepEqual(open(`${project}&mission=payouts`, "T-0001", true, undefined, ["mission"]), [`replaceState ${project}&task=T-0001`], "in the place of a record of another kind");
  assert.deepEqual(open(project, "T-0001", true, undefined, ["mission"]), [`pushState ${project}&task=T-0001`]);
});

await checkAsync("another record takes the place of the open one and of its own steps: one Back leads to the list, not into the record before", async () => {
  const [list, first, pane] = ["/tasks?q=a", "/tasks?q=a&task=T-0001", "/tasks?q=a&task=T-0001&pane=log"];
  const run = async (before: string[], go: (page: ReturnType<typeof hook>) => void, how: { movesOn?: boolean; loadedSince?: boolean } = {}) => {
    const page = hook(pane, true, pane, { before, ...how });
    go(page);
    await settled();
    return page.calls;
  };
  const next = (page: ReturnType<typeof hook>) => page.open("T-0002");
  assert.deepEqual(await run([list, first], next), [`back to ${first}`, "replaceState /tasks?q=a&task=T-0002"]);
  assert.deepEqual(await run([list, first, `${first}&pane=text`], next), [`back to ${first}`, "replaceState /tasks?q=a&task=T-0002"], "several steps");
  assert.deepEqual(await run([first], next), [`back to ${first}`, "replaceState /tasks?q=a&task=T-0002"], "opened by a link");
  for (const before of [[], [list], ["/tasks?task=T-0001"], [list, "/tasks?q=a&task=T-0009"]]) assert.deepEqual(await run(before, next), ["replaceState /tasks?q=a&task=T-0002"], `after ${before.at(-1) ?? "nothing"}`);
  // Two keys one after the other, a close before the first has landed, and somebody who has left by then.
  assert.deepEqual((await run([list, first], (page) => { next(page); page.open("T-0003"); })).filter((call) => call.startsWith("replaceState")), ["replaceState /tasks?q=a&task=T-0003"]);
  assert.deepEqual((await run([list, first], (page) => { next(page); page.close(); })).filter((call) => call !== "refresh"), [`back to ${first}`, `back to ${list}`]);
  assert.deepEqual(await run([list, first], next, { movesOn: true }), [`back to ${first}`]);
  assert.deepEqual(await run([list, first], next, { loadedSince: true }), ["replaceState /tasks?q=a&task=T-0002"], "going there would load the page, and nobody would write the address");
});

check("push or replace follows the live address, not the parameters the page has rendered", () => {
  // The address already names a record (a second arrow press before the first rendered): replace.
  assert.deepEqual(open("/tasks", "T-0002", false, "/tasks?task=T-0001"), ["replace /tasks?task=T-0002"]);
  assert.deepEqual(open("/", "T-0002", true, "/?task=T-0001"), ["replaceState /?task=T-0002"]);
  // The page still shows a record the address no longer names (the first move has not landed): push.
  assert.deepEqual(open("/tasks?task=T-0001", "T-0002", false, "/tasks"), ["push /tasks?task=T-0002"]);
});

// The Tasks parameters of page-specs 2.1, as a page would declare them.
const TASKS = {
  view: one(["list", "board"], "list"),
  group: one(["project", "status", "priority", "owner", "none"], "project"),
  project: projectFilter(["CSA", "META"]),
  owner: many(["me", "agent"]),
  status: many(["todo", "doing", "waiting", "blocked", "done", "dropped", "open", "closed", "all"], ["open"]),
  due: one(["overdue", "today", "week", "none"]),
  only: one(["ready", "planned"]),
  q: text(),
  sort: one(["due", "priority", "updated", "created", "title"], "due"),
};
const DEFAULTS = { view: "list", group: "project", project: [], owner: [], status: ["open"], due: "", only: "", q: "", sort: "due" };

check("filters read from the address: comma lists, none for unfiled, defaults filled in", () => {
  assert.deepEqual(readFilters(TASKS, ""), DEFAULTS);
  const read = readFilters(TASKS, "?project=CSA,none&status=todo,doing&owner=agent&q=run&sort=title&view=board");
  assert.deepEqual(read, { ...DEFAULTS, view: "board", project: ["CSA", "none"], status: ["todo", "doing"], owner: ["agent"], q: "run", sort: "title" });
  // The same from the browser's parameters and from a server page's searchParams.
  assert.deepEqual(readFilters(TASKS, new URLSearchParams("project=META%2Cnone")).project, ["META", "none"]);
  assert.deepEqual(readFilters(TASKS, { project: "CSA,META", status: ["done", "todo"], q: undefined }), { ...DEFAULTS, project: ["CSA", "META"], status: ["done"] });
});

check("a search takes a space between words: trimmed only to tell that it is empty", () => {
  assert.equal(readFilters(TASKS, "?q=a%20").q, "a ");
  assert.equal(readFilters(TASKS, "?q=a+b").q, "a b");
  assert.equal(filterHref(TASKS, "/tasks", { q: "a " }), "/tasks?q=a+");
  assert.equal(filterHref(TASKS, "/tasks", { q: "a b" }), "/tasks?q=a+b");
  assert.equal(filterHref(TASKS, "/tasks?q=run", { q: "  " }), "/tasks");
  assert.equal(readFilters(TASKS, "?q=%20%20").q, "");
});

check("unknown values are dropped, and nothing known means the default", () => {
  const read = readFilters(TASKS, "?project=NOPE,CSA,CSA&status=nope&owner=ai&sort=size&view=week&due=someday");
  assert.deepEqual(read, { ...DEFAULTS, project: ["CSA"] });
});

check("writing leaves defaults out, keeps the open record and what the spec does not name", () => {
  const here = "/tasks?task=T-0003&label=ui&sort=due&status=open&owner=ai&view=board#notes";
  assert.equal(filterHref(TASKS, here), "/tasks?task=T-0003&label=ui&view=board#notes");
  assert.equal(filterHref(TASKS, "/tasks?task=T-0003", { project: ["CSA", "none"], q: "a b" }), "/tasks?task=T-0003&project=CSA,none&q=a+b");
  assert.equal(filterHref(TASKS, "/tasks?project=CSA&q=run&status=all", { project: [], q: "", status: [] }), "/tasks");
  assert.equal(filterHref(TASKS, "/tasks", { status: ["nope"], sort: "size" }), "/tasks");
});

check("a filter change is written with replaceState only: no history entry", () => {
  const b = browser(["/tasks?task=T-0003"]);
  writeFilters(TASKS, { q: "run" });
  assert.deepEqual(b.calls, ["replaceState /tasks?task=T-0003&q=run"]);
});

const REDIRECTS: [string, string | null][] = [
  ["view=today", "/tasks?due=today"],
  ["view=week", "/tasks?due=week"],
  ["view=list", "/tasks"],
  ["scope=overdue&view=list", "/tasks?due=overdue"],
  ["view=list&scope=open", "/tasks"],
  ["view=list&scope=ready", "/tasks?owner=agent&status=todo&only=ready"],
  ["view=list&scope=overdue-ready", "/tasks?due=overdue&owner=agent&status=todo&only=ready"],
  ["view=list&scope=overdue-workable", "/tasks?due=overdue&status=todo,doing"],
  ["view=list&scope=due-today", "/tasks?due=today"],
  ["view=list&scope=due-week", "/tasks?due=week&status=todo,doing"],
  ["view=list&scope=in-progress", "/tasks?status=doing"],
  ["view=list&scope=waiting", "/tasks?status=waiting"],
  ["view=list&scope=blocked", "/tasks?status=blocked"],
  ["view=list&scope=planned", "/tasks?only=planned"],
  ["scope=nonsense", "/tasks"],
  ["unfiled=1", "/tasks?project=none"],
  ["view=list&scope=overdue&unfiled=1", "/tasks?due=overdue&project=none"],
  ["show=all", "/tasks?status=all"],
  ["view=list&show=done&task=T-0003", "/tasks?task=T-0003&status=closed"],
  ["view=list&scope=ready&show=all", "/tasks?owner=agent&status=todo&only=ready"],
  ["view=today&scope=overdue", "/tasks?due=overdue"],
  ["owner=ai&label=ui&q=run&group=priority&project=CSA", "/tasks?owner=agent&label=ui&q=run&group=priority&project=CSA"],
  ["", null],
  ["view=board&task=T-0003", null],
  ["project=CSA&owner=me&status=todo,doing&label=ui", null],
];

check("old Tasks addresses have their new ones, once, and the new page reads them in full", () => {
  for (const [from, to] of REDIRECTS) {
    assert.equal(tasksRedirect(from, DEFAULT_SETTINGS.statuses), to, from || "(bare)");
    if (to === null) continue;
    const query = to.split("?")[1] ?? "";
    assert.equal(tasksRedirect(query, DEFAULT_SETTINGS.statuses), null, `${to} redirects again`);
    const kept = new URL(filterHref(TASKS, to), ORIGIN).searchParams;
    for (const [name, value] of new URLSearchParams(query)) assert.equal(kept.get(name), value, `${to}: ${name} is not read`);
  }
  assert.deepEqual(Object.keys(SCOPE_REDIRECTS).sort(), [...WORK_SCOPES].sort(), "every work scope has a row");
});

delete (globalThis as { window?: unknown }).window;

check("Review History: the first receipt pushes an entry, another one replaces it", () => {
  const item = { key: "update:a", kind: "update", title: "A", href: "/review/updates/a", role: "done", glyph: "x", word: "Applied", detail: "d" };
  const titleLink = (node: unknown): { replace?: boolean } | null => {
    if (Array.isArray(node)) return node.map(titleLink).find(Boolean) ?? null;
    const props = (node as { props?: { className?: string; children?: unknown; replace?: boolean } } | null)?.props;
    if (!props) return null;
    return props.className === "rv-row-title" ? props : titleLink(props.children);
  };
  const rows = (selected: string | null) => titleLink(ReviewList({ items: [item as never], empty: "", label: "History", selected, hrefOf: (i) => `/review?item=${i.key}` }))!.replace;
  assert.equal(rows(null), false);
  assert.equal(rows("update:b"), true);
});

check("an overlay Inspector is a modal dialog at every width", () => {
  const m = renderToStaticMarkup(h(Inspector, { title: "Lessons Intake", meta: "lessons-intake", open: true, overlay: true, onClose: () => {}, children: "detail" }));
  // The scrim comes first (a tap on it closes the sheet), then the sheet itself.
  assert.match(m, /^<div class="c-scrim" aria-hidden="true"><\/div><div[^>]*class="c-inspector"/);
  assert.match(m, /role="dialog"/);
  assert.match(m, /aria-modal="true"/);
  assert.match(m, /data-overlay="true"/);
});

check("without overlay the Inspector is still the panel beside the list (until the width says otherwise)", () => {
  const m = renderToStaticMarkup(h(Inspector, { title: "T-0003", open: true, onClose: () => {}, children: "detail" }));
  // The same element as the sheet: with another one the open record is drawn anew at 1240px, and typed text is gone.
  assert.match(m, /^<div[^>]*class="c-inspector"[^>]*role="complementary"/);
  assert.doesNotMatch(m, /data-overlay|aria-modal/);
});

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
})();
