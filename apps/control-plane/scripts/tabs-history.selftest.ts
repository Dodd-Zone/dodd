// Self-test: a change of tab replaces the entry in the browser's history, so Back leaves the page. The real links, the list's place and the
// question about typed text in jsdom, over a history of this file's own: jsdom has no Navigation API, and Next's router isn't here.
//   - the tabs of a project and its number cards, and the tabs under the top bar: three tabs, one Back, the page before;
//   - a pack's pages, in the same way; a filter adds an entry;
//   - a page that is no tab, and one that is still on its way, keep their entry;
//   - a press with Ctrl, Shift or the middle button is the browser's;
//   - the focus stays on the tab, and typed text is asked about first;
//   - a list never takes the place of the tab before it, and Back from a record still finds its own.
// In a real browser: e2e/specs/31-page-kit-record.spec.mjs (record.tabs) and 38-project-page.spec.mjs (project.tabs, project.typed).
// Run: node --import tsx scripts/tabs-history.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, test } from "node:test";
import type { ReactNode } from "react";
import { resolveNav } from "../lib/nav";

const BASE = "http://127.0.0.1:4000";
const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: `${BASE}/`, pretendToBeVisual: true });
for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "navigator", "Node", "Element", "HTMLElement", "HTMLAnchorElement", "HTMLDialogElement", "HTMLInputElement", "HTMLTextAreaElement", "MutationObserver", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "getComputedStyle"])
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
// What jsdom leaves out.
class Unseen { observe() {} unobserve() {} disconnect() {} }
const media = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
for (const at of [globalThis, page]) Object.assign(at, { ResizeObserver: Unseen, IntersectionObserver: Unseen, matchMedia: media });
Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), requestAnimationFrame: (go: () => void) => setTimeout(go), cancelAnimationFrame: clearTimeout, IS_REACT_ACT_ENVIRONMENT: true });
// Nor a top layer: a question is a <dialog>.
Object.assign(page.HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });

let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
  page.sessionStorage.clear();
});

/** A window with these pages behind it, the last one open. `draw` is the app: it gives what stands at an address. */
async function browser(visited: string[], draw: (at: URL) => ReactNode) {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { AppDialogHost } = await import("@/components/shell/AppDialog");
  const act = async (go: () => unknown) => { await React.act(async () => { await go(); await new Promise((r) => setTimeout(r, 10)); }); };
  const h = React.createElement;

  let made = 0;
  const entry = (href: string) => ({ key: `entry-${++made}`, url: new URL(href, BASE).href });
  const entries = visited.map(entry);
  let index = entries.length - 1;
  page.navigation = { get currentEntry() { return { index, ...entries[index] }; }, entries: () => entries, addEventListener() {}, removeEventListener() {} };

  const place = document.body.appendChild(document.createElement("div"));
  place.className = "page-container";
  const root = createRoot(place);
  /** The address changes before the page does, as with Next. */
  const show = () => {
    const at = new URL(entries[index]!.url);
    page.history.replaceState(null, "", at.href);
    root.render([
      [AppRouterContext, router], [RouterContext, router], [PathnameContext, at.pathname], [SearchParamsContext, at.searchParams],
    ].reduceRight<ReactNode>((inside, [context, value]) => h((context as typeof PathnameContext).Provider, { value: value as string }, inside), h(React.Fragment, null, h(AppDialogHost), draw(at))));
  };
  const went: string[] = [];
  const go = (how: "push" | "replace") => (href: string, { scroll }: { scroll?: boolean } = {}) => {
    went.push(`${how} ${href}${scroll === false ? "" : ", from the top"}`);
    if (how === "push") entries.splice(++index, Infinity, entry(href));
    else entries[index] = { ...entries[index]!, url: new URL(href, BASE).href }; // it keeps its key
    show();
  };
  const router = { push: go("push"), replace: go("replace"), refresh() {}, prefetch: async () => {}, back() {}, forward() {} };
  close = async () => {
    await act(() => root.unmount());
    place.remove();
  };
  await act(show);

  const link = (name: string) => {
    const found = [...place.querySelectorAll("a")].find((a) => a.textContent!.includes(name));
    assert.ok(found, `there is a link ${name}`);
    return found;
  };
  return {
    act, place, link, went,
    urls: () => entries.map((e) => e.url.slice(BASE.length)),
    here: () => entries[index]!.url.slice(BASE.length),
    press: (name: string) => act(() => { link(name).focus(); link(name).click(); }),
    back: () => act(() => { index--; show(); }),
  };
}

const NAV = resolveNav().destinations;
const parts = (async () => ({
  React: await import("react").then((React) => Object.assign(globalThis, { React }).React),
  ...(await import("@/components/projects/TabLink")),
  ...(await import("@/components/shell/TopBar")),
}))();

/** The tabs of a project with one of its number cards, as components/projects/ProjectPage.tsx draws them. */
async function project() {
  const { React: { createElement: h }, TabLink } = await parts;
  const { Metric } = await import("@dodd/ui");
  const tab = (id: string, name: string) => h(TabLink, { key: id, href: `/projects/ATLAS?tab=${id}` }, name);
  return () => h("nav", null, tab("overview", "Overview"), tab("tasks", "Tasks"), tab("missions", "Missions"), h(Metric, { as: TabLink, layout: "card", label: "Overdue", value: 2, href: "/projects/ATLAS?tab=tasks&due=overdue" }));
}
/** The tabs under the top bar. `address`: what the shell takes for the open page, such as one that is on its way. */
async function strip(address?: string) {
  const { React: { createElement: h }, DestinationTabs } = await parts;
  return (at: URL) => h(DestinationTabs, { nav: NAV, address: address ?? at.pathname + at.search, badges: {} });
}

test("a project: three tabs and a number card, and one Back leads to the page before", async () => {
  const app = await browser(["/projects", "/projects/ATLAS"], await project());
  for (const name of ["Tasks", "Missions", "Overview", "Overdue"]) {
    await app.press(name);
    assert.ok(document.activeElement === app.link(name), `${name}: the focus stays`);
  }
  assert.deepEqual(app.went, ["replace /projects/ATLAS?tab=tasks", "replace /projects/ATLAS?tab=missions", "replace /projects/ATLAS?tab=overview", "replace /projects/ATLAS?tab=tasks&due=overdue"], "and nothing scrolls");
  assert.deepEqual(app.urls(), ["/projects", "/projects/ATLAS?tab=tasks&due=overdue"]);
  await app.back();
  assert.equal(app.here(), "/projects");
});

test("the tabs under the top bar: three tabs, one Back, the page before", async () => {
  for (const [start, ...presses] of [
    ["/tasks?status=done", "Missions", "Roadmaps", "Inbox"], ["/review", "History", "Waiting", "History"],
    ["/library", "Lessons", "Library", "Health"], ["/system", "Versions and updates", "Providers", "Jobs"], ["/sessions", "Feed", "Sessions", "Feed"],
  ]) {
    const app = await browser(["/projects", start!], await strip());
    for (const name of presses) {
      const pressed = app.link(name);
      await app.press(name);
      assert.equal(app.here(), pressed.getAttribute("href"), name);
      assert.ok(pressed.isConnected && document.activeElement === pressed, `${name}: the focus stays`);
      assert.match(app.went.at(-1)!, /^replace .*, from the top$/, name);
    }
    await app.back();
    assert.equal(app.here(), "/projects", start);
    await close!();
  }
});

test("a pack's pages: one Back leads to the page before, and a filter is an entry of its own", async () => {
  const { React: { createElement: h } } = await parts;
  const { PackPage } = await import("@/components/packs/PackPage");
  const { FilterChips } = await import("@/components/ui/Segmented");
  const pages = ["board", "list", "more"].map((id) => ({ id, label: `Page ${id}`, href: `/packs/demo/${id}` }));
  const view = { own: true, snapshot: null, sources: [], absent: [], why: { kind: "not installed" as const, reason: "" }, partial: [], counts: {}, asOf: "2026-01-03T00:00:00Z" };
  const pack = await browser(["/projects", "/packs/demo/board"], (at) => h(PackPage, { key: at.pathname, around: { ...pages.find((p) => p.href === at.pathname)!, description: null, pack: { id: "demo", label: "Demo" }, pages }, view, query: {} }));
  for (const name of ["Page list", "Page more"]) {
    await pack.press(name);
    assert.ok(document.activeElement === pack.link(name), `${name}: the focus stays, though the page is a new one`);
  }
  assert.deepEqual(pack.urls(), ["/projects", "/packs/demo/more"]);
  await close!();
  const chips = await browser(["/projects", "/demo"], () => h(FilterChips, { label: "State", selected: "all", options: [{ id: "open", label: "Open", href: "/demo?state=open" }] }));
  await chips.press("Open");
  assert.deepEqual(chips.urls(), ["/projects", "/demo", "/demo?state=open"], "a filter is no tab");
});

test("a record open beside the list: the tab takes its entry, and Back leads to the list", async () => {
  const app = await browser(["/projects", "/tasks", "/tasks?task=T-0001"], await strip());
  await app.press("Missions");
  assert.deepEqual(app.urls(), ["/projects", "/tasks", "/missions"]);
  await app.back();
  assert.equal(app.here(), "/tasks");
});

test("a page that is no tab of the strip keeps its entry", async () => {
  // Work was pressed on a project, and one of its tabs before the page of Work was there: the entry is still the project's.
  const early = await browser(["/projects", "/projects/ATLAS"], await strip("/tasks"));
  await early.press("Missions");
  assert.deepEqual(early.urls(), ["/projects", "/projects/ATLAS", "/missions"]);
  await close!();
  const under = await browser(["/tasks", "/tasks/settings"], await strip());
  await under.press("Inbox");
  assert.deepEqual(under.urls(), ["/tasks", "/tasks/settings", "/inbox"]);
});

test("a press for a new tab or window is left to the browser", async () => {
  const app = await browser(["/tasks"], await strip());
  // Seen last, and stopped: jsdom can't open a window.
  const left: boolean[] = [];
  const last = (e: Event) => { left.push(!e.defaultPrevented); e.preventDefault(); };
  for (const type of ["click", "auxclick"]) page.addEventListener(type, last);
  try {
    // The middle button is no click: a browser sends auxclick for it.
    for (const [type, by] of [["click", { ctrlKey: true }], ["click", { metaKey: true }], ["click", { shiftKey: true }], ["auxclick", { button: 1 }]] as const)
      await app.act(() => app.link("Missions").dispatchEvent(new page.MouseEvent(type, { bubbles: true, cancelable: true, ...by })));
  } finally {
    for (const type of ["click", "auxclick"]) page.removeEventListener(type, last);
  }
  assert.deepEqual([left, app.went, app.urls()], [[true, true, true, true], [], ["/tasks"]]);
  assert.equal(app.link("Missions").getAttribute("href"), "/missions", "with the address of the tab");
});

test("typed text: a press on a tab asks first, and only a yes changes the tab", async () => {
  const { React } = await parts, draw = await project();
  const { useLeaveGuard } = await import("@/components/shell/leave-guard");
  const Typed = ({ on }: { on: boolean }) => { useLeaveGuard(on ? "description" : null, "tab"); return null; };
  const app = await browser(["/projects", "/projects/ATLAS?tab=missions"], (at) => React.createElement(React.Fragment, null, draw(), React.createElement(Typed, { on: at.search === "?tab=missions" })));
  const dialog = () => document.querySelector('[role="alertdialog"]');
  const answer = async (name: string) => {
    await new Promise((r) => setTimeout(r, 600)); // a press right after the question appears is not one that was meant
    const button = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent!.includes(name));
    assert.ok(button, `the question has ${name}`);
    await app.act(() => button.click());
  };
  await app.press("Tasks");
  assert.match(dialog()?.textContent ?? "", /Not saved: description/);
  await answer("Keep editing");
  assert.ok(dialog() === null, "the question is closed");
  assert.deepEqual(app.went, []);
  await app.press("Tasks");
  await answer("Discard changes");
  assert.ok(dialog() === null, "the question is closed");
  assert.deepEqual(app.urls(), ["/projects", "/projects/ATLAS?tab=tasks"]);
});

test("typed text of one record: a row of another list beside it asks nothing, one of its own list does", async () => {
  const { React: { createElement: h, Fragment } } = await parts;
  const { useLeaveGuard } = await import("@/components/shell/leave-guard");
  const { useRecordPanel } = await import("@/components/page/RecordPanel");
  const kind = (param: string) => ({ param, of: String }) as unknown as Parameters<typeof useRecordPanel>[0];
  const [JOB, SOURCE] = [kind("job"), kind("row")];
  const Lists = () => {
    const job = useRecordPanel(JOB), source = useRecordPanel(SOURCE);
    useLeaveGuard("schedule", "job");
    return h(Fragment, null, h("button", { onClick: () => source.go("feed") }, "Source"), h("button", { onClick: source.close }, "Close source"), h("button", { onClick: () => job.go("backup") }, "Job"), h("button", { onClick: job.close }, "Close job"));
  };
  const app = await browser(["/system?job=review"], () => h(Lists));
  const press = (name: string) => app.act(() => [...app.place.querySelectorAll("button")].find((b) => b.textContent === name)!.click());
  const asks = () => Boolean(document.querySelector('[role="alertdialog"]'));
  await press("Source");
  assert.deepEqual([asks(), page.location.search], [false, "?job=review&row=feed"]);
  await press("Close source");
  assert.deepEqual([asks(), page.location.search], [false, "?job=review"]);
  for (const name of ["Job", "Close job"]) {
    await press(name);
    assert.deepEqual([asks(), page.location.search], [true, "?job=review"], name);
    await new Promise((r) => setTimeout(r, 600)); // a press right after the question appears is not one that was meant
    await app.act(() => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find((b) => b.textContent!.includes("Keep editing"))!.click());
  }
});

test("typed text: the schedule of a job is held as soon as the key is drawn", async () => {
  const { React: { createElement: h, useState } } = await parts;
  const { ScheduleEditor } = await import("@dodd/ui");
  const { useLeaveGuard } = await import("@/components/shell/leave-guard");
  const { holding } = await import("@/components/shell/not-saved");
  const Schedule = () => {
    const [dirty, setDirty] = useState(false);
    useLeaveGuard(dirty ? "schedule" : null, "job");
    return h(ScheduleEditor, { label: "Review", cron: "5 * * * *", timezone: "UTC", localTimezone: "UTC", now: 0, timezones: [{ value: "UTC", label: "UTC" }], defaultOpen: true, onSave() {}, onDirtyChange: setDirty } as never);
  };
  const app = await browser(["/system?job=review"], () => h(Schedule));
  const minute = app.place.querySelector<HTMLInputElement>('[aria-label="Minute"]')!;
  const type = async (text: string) => {
    Object.getOwnPropertyDescriptor(page.HTMLInputElement.prototype, "value")!.set!.call(minute, text);
    minute.dispatchEvent(new page.Event("input", { bubbles: true }));
    for (let turn = 0; turn < 5; turn++) await Promise.resolve(); // React draws at the end of the event, before the next one
    return holding().map((g) => g.what);
  };
  // As in a browser: nothing waits for what React puts off.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  try {
    assert.deepEqual([await type("7"), await type("5"), await type("8")], [["schedule"], [], ["schedule"]]);
  } finally {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  }
});

/** Two lists behind the tabs of Work or of a project, and a record at an address of its own. Each list says how many rows it draws. */
async function lists() {
  const { React: { createElement: h } } = await parts;
  const { useListFocus } = await import("@/components/page/use-list-focus");
  const { default: Link } = await import("next/link");
  const List = ({ name, ready }: { name: string; ready: boolean }) => {
    const { list, limit, setLimit, watch } = useListFocus(50, ready);
    return h("div", { ref: list, "data-limit": limit, ...watch }, h("button", { onClick: () => setLimit(limit + 50) }, "Show more"), ready ? h("div", { className: "dodd-row" }, h(Link, { href: "/tasks/T-0001", "data-part": "title" } as never, `Row of ${name}`)) : null);
  };
  return (tabs: (at: URL) => ReactNode, state = { ready: true }) => (at: URL) => {
    const name = at.pathname === "/tasks/T-0001" ? null : `${at.pathname}${at.searchParams.get("tab") ?? ""}`;
    return h("div", null, tabs(at), name ? h(List, { key: name, name, ready: state.ready }) : "The record");
  };
}
const limit = () => Number(document.querySelector("[data-limit]")!.getAttribute("data-limit"));
const keptPlaces = () => Object.keys(page.sessionStorage).filter((key) => key.startsWith("dodd.list:"));

for (const [what, start, tabs, first, second] of [
  ["Work", "/tasks", strip, "Tasks", "Missions"], ["a project", "/projects/ATLAS?tab=tasks", project, "Tasks", "Missions"], ["System", "/system", strip, "Jobs", "Versions and updates"],
] as const) test(`${what}: a list does not begin at the place of the tab before it, there and back`, async () => {
  const app = await browser(["/projects", start], (await lists())(await tabs()));
  await app.act(() => document.querySelector("button")!.click());
  assert.equal(limit(), 100);
  app.place.scrollTop = 800;
  for (const name of [second, first]) {
    await app.press(name);
    assert.deepEqual([limit(), keptPlaces()], [50, []], name);
    assert.ok(document.activeElement === app.link(name), `${name}: the focus stays on the tab`);
  }
});

test("Back from a record finds the row, the place and the number of rows", async () => {
  const app = await browser(["/projects", "/tasks"], (await lists())(await strip()));
  await app.press("Missions");
  await app.act(() => document.querySelector("button")!.click());
  app.place.scrollTop = 800;
  await app.press("Row of /missions");
  assert.deepEqual(app.urls(), ["/projects", "/missions", "/tasks/T-0001"], "a record adds an entry, as before");
  app.place.scrollTop = 0;
  await app.back();
  assert.deepEqual([limit(), app.place.scrollTop, document.activeElement!.textContent], [100, 800, "Row of /missions"]);
});

test("a list that was still being read when its tab was left keeps nothing for the next one", async () => {
  const state = { ready: true };
  const app = await browser(["/projects", "/tasks"], (await lists())(await strip(), state));
  app.place.scrollTop = 800;
  await app.press("Row of /tasks");
  state.ready = false;
  app.place.scrollTop = 0;
  await app.back();
  assert.equal(keptPlaces().length, 1, "the rows aren't there yet, so the place waits");
  await app.press("Missions");
  assert.deepEqual(keptPlaces(), []);
  state.ready = true;
  await app.press("Tasks");
  assert.equal(app.place.scrollTop, 0);
  assert.ok(document.activeElement === app.link("Tasks"), "the focus is on the Tasks tab");
});
