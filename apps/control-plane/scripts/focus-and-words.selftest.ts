// Self-test: whoever uses only the keyboard, or a screen reader, keeps their place and hears what happened. The real pages and parts in
// jsdom; only the server's answers are stood in for. jsdom says nothing aloud: what counts as said is the words in a status line that was
// in the page before they came.
//   - a record that is not there is said;
//   - the board of the tasks and the page of a roadmap say how many were found;
//   - a saved due date, status and title are said, and so are reports marked read and the end of a release check;
//   - a retry that works and "Remove" leave the focus somewhere;
//   - while a record's page is read again, its due dates stay;
//   - no single key acts while a dialog is open, and j, k and / work in the lists of the page kit;
//   - names that stood many times in one place say which one, and the phone's "More" says where it is.
// Run: node --import tsx scripts/focus-and-words.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ReactNode } from "react";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/tasks", pretendToBeVisual: true });
for (const name of [
  "document", "location", "history", "localStorage", "sessionStorage", "navigator", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement",
  "HTMLButtonElement", "HTMLAnchorElement", "HTMLDialogElement", "MutationObserver", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "FocusEvent", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame", "innerHeight", "AbortController", "AbortSignal",
]) Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no top layer: the phone's More is a <dialog>.
Object.assign(page.HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
// What jsdom leaves out.
class Unseen { observe() {} unobserve() {} disconnect() {} }
class Silent { addEventListener() {} removeEventListener() {} close() {} }
const media = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
Object.assign(globalThis, { ResizeObserver: Unseen, IntersectionObserver: Unseen, EventSource: Silent, matchMedia: media });
Object.assign(page, { ResizeObserver: Unseen, IntersectionObserver: Unseen, EventSource: Silent, matchMedia: media });
page.Element.prototype.scrollIntoView = () => {};
Object.assign(page.HTMLElement.prototype, { showPopover: () => {}, hidePopover: () => {} });

/** What was asked of the server and not answered yet. */
interface Asked { url: string; answer: (body: unknown, status?: number) => Promise<void> }
const asked: Asked[] = [];
let forms: { unmount: () => void }[] = [];
beforeEach(() => {
  asked.length = 0;
  page.localStorage.clear();
});

const parts = (async () => {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const act = async (go: () => unknown) => { await React.act(async () => { await go(); }); };
  const later = () => new Promise((r) => setTimeout(r, 5));
  globalThis.fetch = ((url: string) => new Promise<Response>((done) => {
    asked.push({ url: String(url), answer: (body, status = 200) => act(async () => { done(Response.json(body, { status })); await later(); }) });
  })) as typeof fetch;
  const router = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: () => {} };
  /** Draws what a page would, at `address`. Drawing it again changes what it was given. */
  const open = async (address = "/tasks") => {
    const at = new URL(address, "http://127.0.0.1:4000");
    page.history.replaceState(null, "", at.href);
    const place = document.body.appendChild(document.createElement("div"));
    const root = createRoot(place);
    forms.push({ unmount: () => { root.unmount(); place.remove(); } });
    const render = (what: ReactNode) => root.render(
      React.createElement(AppRouterContext.Provider, { value: router as never },
        React.createElement(PathnameContext.Provider, { value: at.pathname },
          React.createElement(SearchParamsContext.Provider, { value: at.searchParams }, what))),
    );
    return {
      place,
      draw: (what: ReactNode) => act(async () => {
        render(what);
        await later();
      }),
      /** As a browser draws what came from elsewhere: the effects that come after painting come after the microtasks too, unlike in `act`. */
      drawAsBrowser: async (what: ReactNode) => {
        Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
        try {
          render(what);
          await new Promise((r) => setTimeout(r, 30));
        } finally {
          Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
        }
      },
    };
  };
  return { React, h: React.createElement, act, later, open };
})();
afterEach(async () => {
  const { act } = await parts;
  await act(() => { for (const form of forms) form.unmount(); });
  forms = [];
  document.body.textContent = "";
});

/** The words of every status line that says something. */
const said = () => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent!.trim()).filter(Boolean);
const button = (name: string) => [...document.querySelectorAll("button")].find((one) => one.textContent!.trim().startsWith(name))!;
async function press(element: Element | null | undefined) {
  const { act, later } = await parts;
  assert.ok(element, "there is something to press");
  await act(async () => { (element as HTMLElement).focus(); (element as HTMLElement).click(); await later(); });
}
async function key(element: EventTarget, name: string) {
  const { act, later } = await parts;
  await act(async () => { element.dispatchEvent(new page.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); await later(); });
}
async function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const { act } = await parts;
  await act(() => {
    field.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
    field.dispatchEvent(new page.Event("input", { bubbles: true }));
  });
}
/** The one request to this address that waits for its answer. */
function waiting(url: string): Asked {
  const at = asked.findIndex((one) => one.url.startsWith(url));
  assert.notEqual(at, -1, `${url} was asked, not only ${asked.map((a) => a.url).join(", ") || "nothing"}`);
  return asked.splice(at, 1)[0]!;
}
const focused = () => {
  const at = document.activeElement;
  return !at || at === document.body ? null : at;
};

// 7: a record that is not there.

test("a record that is not there is said by the panel's status line", async () => {
  const { h, open } = await parts;
  const { SidePanel } = await import("@dodd/ui");
  const panel = await open();
  const draw = (state: "loading" | "missing", record: string) => panel.draw(h(SidePanel, { record, title: record, state, message: `No task called “${record}”.`, onClose: () => {} }));
  const line = () => panel.place.querySelector('.dodd-panel > [data-part="spoken"]')!;
  await draw("loading", "T-0009");
  const first = line();
  await draw("missing", "T-0009");
  assert.ok(line() === first, "the line was there before its words");
  assert.equal(line().textContent, "Record not found");
  assert.equal(panel.place.textContent!.split("No task called “T-0009”.").length - 1, 1, "the sentence of the notice stands once");
  await draw("loading", "T-0010");
  assert.equal(line().textContent, "");
  await draw("missing", "T-0010");
  assert.equal(line().textContent, "Record not found");
});

test("a page of a record that is missing from the start says so too", async () => {
  const { h, open } = await parts;
  const { SidePanel } = await import("@dodd/ui");
  const panel = await open();
  await panel.draw(h(SidePanel, { record: "T-0009", form: "page", title: "T-0009", state: "missing" }));
  assert.equal(panel.place.querySelector('.dodd-panel > [data-part="spoken"]')!.textContent, "Record not found");
});

// 8: how many were found.

test("a list drawn another way, such as the board, says how many were found, and draws no number", async () => {
  const { h, open } = await parts;
  const { ListPage } = await import("@/components/page/ListPage");
  const board = await open("/tasks?view=board");
  const { search } = await import("@/lib/pages/list-spec");
  const view = { rows: [{ id: "a" }, { id: "b" }], partial: [], counts: {}, asOf: "2026-12-20T10:00:00.000Z" };
  const list = { view: view as never, noun: ["task", "tasks"] as [string, string], layout: "task" as const, row: () => h("span") };
  const q = search<{ id: string }>("Search tasks", (r) => [r.id]);
  const live = () => board.place.querySelector('.dodd-toolbar > [data-part="live"]')!.textContent;
  const count = () => board.place.querySelector('.dodd-toolbar [data-part="count"]');
  await board.draw(h(ListPage, { ...list, fields: { q }, draw: () => h("div", null, "board") } as never));
  assert.equal(live(), "2 of 2 shown");
  assert.ok(count() === null, "no count is shown");
  await board.draw(h(ListPage, { ...list, fields: { q } } as never));
  assert.ok(count(), "a list that can be narrowed draws it");
  await board.draw(h(ListPage, { ...list, fields: {} } as never));
  assert.deepEqual([live(), count() === null], ["", true], "nothing narrows it, so there is no \"2 of 2\"");
});

const step = (title: string, more: object = {}) => ({ tie: `s:${title}`, title, status: "doing", ready: false, unproven: false, waitsOn: [], prs: [], links: [], files: [], ...more });
const ROADMAP = {
  slug: "year", title: "The year", status: "active", sections: [], drift: 0, unproven: 0, done: 0, total: 3, pct: 0, today: "2026-12-20", asOf: "2026-12-20T10:00:00.000Z", partial: [], counts: {},
  streams: [{ id: "s", anchor: "stream-s", title: "Main", next: null, sections: [], done: 0, total: 3, phases: [{ anchor: "phase-s-1", title: "", steps: [step("Retry payouts"), step("Write notes"), step("Close ledger")] }] }],
};
const TIES = { missions: {}, steps: { "year/s:Retry payouts": { waiting: [{ id: "Q-1", title: "Which limit?", href: "/review?item=question%3AQ-1" }], working: [] }, "year/s:Write notes": { waiting: [], working: [{ session: "a1", href: "/sessions?session=a1", startedAt: "2026-12-20T09:55:00.000Z" }] } } };

async function roadmap(address = "/roadmaps/year") {
  const { h, open } = await parts;
  const { RoadmapPage } = await import("@/components/roadmaps/RoadmapPage");
  const at = await open(address);
  await at.draw(h(RoadmapPage, { view: ROADMAP as never }));
  return at;
}

test("a roadmap's page says how many steps were found", async () => {
  const at = await roadmap("/roadmaps/year?q=notes");
  assert.equal(at.place.querySelector('.dodd-toolbar > [data-part="live"]')!.textContent, "1 of 3 shown");
  assert.ok(at.place.querySelector('.dodd-toolbar [data-part="count"]') === null, "no count is shown");
});

// 10: saved, marked and checked.

test("a saved due date is said, as a property chip says it", async () => {
  const { h, act, later, open } = await parts;
  const { DEFAULT_SETTINGS } = await import("@dodd/tasks");
  const { TaskProperties } = await import("@/components/tasks/task/TaskProperties");
  const panel = await open();
  const task = (due?: string) => ({ id: "T-0001", title: "Mine", status: "todo", owner: "me", body: "", updated: `2026-12-01T08:00:0${due ? 1 : 0}.000Z`, ...(due ? { due } : {}) });
  const draw = (due?: string) => panel.draw(h(TaskProperties, { fixed: false, record: { task: task(due), statuses: DEFAULT_SETTINGS.statuses, priorities: DEFAULT_SETTINGS.priorities, projects: [], project: null, today: "2026-12-20", asOf: "2026-12-20T10:00:00.000Z" } as never }));
  await draw();
  const field = panel.place.querySelector<HTMLInputElement>(".dodd-task-due input")!;
  await type(field, "2026-12-27");
  await key(field, "Enter");
  await act(later);
  assert.ok(said().some((words) => words.startsWith("Saving Due: ")), `on its way: ${said().join(" | ")}`);
  await waiting("/api/tasks/T-0001").answer(task("2026-12-27"));
  await draw("2026-12-27");
  assert.ok(said().some((words) => /^Due: .*27/.test(words)), `saved: ${said().join(" | ")}`);
});

test("a saved status of a mission is said", async () => {
  const { h, open } = await parts;
  const { MissionStatus } = await import("@/components/missions/MissionStatus");
  const { AppDialogHost } = await import("@/components/shell/AppDialog");
  const at = await open("/missions?mission=payouts");
  const mission = { slug: "payouts", title: "Payouts", statuses: ["active", "complete"] };
  const draw = (status: string) => at.draw(h("div", null, h(AppDialogHost), h(MissionStatus, { mission: mission as never, status })));
  await draw("active");
  await press(at.place.querySelector('[aria-label="Status"]'));
  await press([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent!.includes("Complete")));
  await press(button("Make it Complete"));
  assert.ok(said().includes("Saving Status: Complete"), `on its way: ${said().join(" | ")}`);
  await waiting("/api/missions/move").answer({ ok: true });
  await draw("complete");
  assert.ok(said().includes("Status: Complete"), said().join(" | "));
});

test("a new title is said once it is saved, and one that failed is not", async () => {
  const { h, open } = await parts;
  const { RecordHeader } = await import("@dodd/ui");
  const at = await open();
  const sent: string[] = [];
  const draw = (title: string, more: object = {}, record = "T-1") => at.draw(h(RecordHeader, { record, title, onRename: (to: string) => void sent.push(to), ...more }));
  const rename = async (to: string) => {
    await press(at.place.querySelector('[data-part="rename"]'));
    const field = at.place.querySelector("textarea")!;
    await type(field, to);
    await key(field, "Enter");
  };
  await draw("Old", { renaming: false });
  await rename("New");
  await draw("Old", { renaming: true });
  await draw("New", { renaming: false });
  assert.deepEqual(sent, ["New"]);
  assert.ok(said().includes("Title: New"), said().join(" | "));
  await draw("Another record", { renaming: false }, "T-2");
  assert.deepEqual(said(), [], "nothing of one record is said at the next");
  await rename("Refused");
  await draw("Another record", { renaming: true }, "T-2");
  await draw("Another record", { renaming: false, renameError: "Could not save the title: the file is locked" }, "T-2");
  assert.deepEqual(said(), ["Only Enter saves this title now."]);
});

test("a title whose save failed is told to the host until it is saved or dropped, and the field says both why and what saves it", async () => {
  const { h, open } = await parts;
  const { RecordHeader } = await import("@dodd/ui");
  const at = await open();
  const sent: string[] = [];
  const held: (string | null)[] = [];
  const onRename = (to: string) => void sent.push(to), onHeld = (title: string | null) => void held.push(title);
  const draw = (title: string, more: object = {}) => at.draw(h(RecordHeader, { record: "T-1", title, renaming: false, onRename, onHeld, ...more }));
  const field = () => at.place.querySelector("textarea")!;
  const begin = async (to: string) => { await press(at.place.querySelector('[data-part="rename"]')); await type(field(), to); };
  const renameError = "Could not save the title: the file is locked";
  await draw("Old");
  await begin("New");
  await key(field(), "Enter");
  await draw("Old", { renaming: true });
  assert.deepEqual(held, [], "not while it is being saved");
  await draw("Old", { renameError });
  assert.deepEqual(held, ["New"]);
  const described = field().getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent);
  assert.deepEqual(described, [renameError, "Only Enter saves this title now."]);
  await type(field(), "New one");
  assert.equal(held.at(-1), "New one", "also after typing on");
  await key(field(), "Enter");
  await draw("Old", { renaming: true });
  assert.equal(held.at(-1), null, "not while it is sent again");
  await draw("New one");
  assert.deepEqual([sent, held.at(-1), at.place.querySelector("textarea") === null], [["New", "New one"], null, true]);
  // Dropped with Escape; the error that is still there says nothing about the next editing.
  await begin("Third");
  await key(field(), "Enter");
  await draw("New one", { renaming: true });
  await draw("New one", { renameError });
  assert.equal(held.at(-1), "Third");
  await key(field(), "Escape");
  assert.equal(held.at(-1), null);
  await begin("Fourth");
  assert.equal(held.at(-1), null, "nothing has failed yet");
  await key(field(), "Escape");
  // The answer was lost, but the title was saved: there is nothing to ask about.
  await begin("Fifth");
  await key(field(), "Enter");
  await draw("New one", { renaming: true });
  await draw("Fifth", { renameError });
  assert.equal(held.at(-1), null);
  await key(field(), "Escape");
  // Another title came meanwhile: the one from before the editing is a new one then, and is neither dropped by Enter nor lost on the way out.
  await begin("Sixth");
  await key(field(), "Enter");
  await draw("Fifth", { renaming: true });
  await draw("Theirs", { renameError });
  await type(field(), "Fifth");
  assert.equal(held.at(-1), "Fifth");
  await key(field(), "Enter");
  assert.equal(sent.at(-1), "Fifth");
});

// What is said after a save is what was sent: never the value from before, never a change of somebody else.

test("a saved status is said as it was sent, also when the record can't be read again", async () => {
  const { h, open } = await parts;
  const { MissionStatus } = await import("@/components/missions/MissionStatus");
  const { AppDialogHost } = await import("@/components/shell/AppDialog");
  const at = await open("/missions?mission=payouts");
  const mission = { slug: "payouts", title: "Payouts", statuses: ["active", "complete", "on-hold"] };
  const draw = (status: string) => at.draw(h("div", null, h(AppDialogHost), h(MissionStatus, { mission: mission as never, status })));
  await draw("active");
  await press(at.place.querySelector('[aria-label="Status"]'));
  await press([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent!.includes("Complete")));
  await press(button("Make it Complete"));
  await waiting("/api/missions/move").answer({ ok: true }); // and the record stays as it was
  assert.deepEqual(said(), ["Status: Complete"]);
  await draw("on-hold");
  assert.ok(said().every((words) => words === "Status: Complete"), `a change from elsewhere: ${said().join(" | ")}`);
});

test("a saved title is said as it was sent, also when the record can't be read again", async () => {
  const { h, open } = await parts;
  const { RecordHeader } = await import("@dodd/ui");
  const at = await open();
  const draw = (title: string, renaming = false) => at.draw(h(RecordHeader, { record: "T-1", title, renaming, onRename: () => {} }));
  await draw("Old");
  await press(at.place.querySelector('[data-part="rename"]'));
  await type(at.place.querySelector("textarea")!, "New");
  await key(at.place.querySelector("textarea")!, "Enter");
  await draw("Old", true);
  await draw("Old");
  assert.deepEqual(said(), ["Title: New"]);
  await draw("Theirs");
  assert.ok(said().every((words) => words === "Title: New"), `a change from elsewhere: ${said().join(" | ")}`);
});

test("a saved due date is said as it was sent, also when the record can't be read again", async () => {
  const { h, act, later, open } = await parts;
  const { DEFAULT_SETTINGS } = await import("@dodd/tasks");
  const { TaskProperties } = await import("@/components/tasks/task/TaskProperties");
  const panel = await open();
  const task = (due?: string) => ({ id: "T-0002", title: "Mine", status: "todo", owner: "me", body: "", updated: "2026-12-01T08:00:00.000Z", ...(due ? { due } : {}) });
  const draw = (due?: string) => panel.draw(h(TaskProperties, { fixed: false, record: { task: task(due), statuses: DEFAULT_SETTINGS.statuses, priorities: DEFAULT_SETTINGS.priorities, projects: [], project: null, today: "2026-12-20", asOf: "2026-12-20T10:00:00.000Z" } as never }));
  await draw();
  const field = panel.place.querySelector<HTMLInputElement>(".dodd-task-due input")!;
  await type(field, "2026-12-27");
  await key(field, "Enter");
  await act(later);
  assert.ok(said().some((words) => words.startsWith("Saving Due: ")), `on its way: ${said().join(" | ")}`);
  await waiting("/api/tasks/T-0002").answer(task("2026-12-27")); // and the record stays as it was
  const after = said();
  assert.ok(after.length === 1 && /^Due: .*27/.test(after[0]!), `saved: ${after.join(" | ")}`);
  await draw("2026-12-30");
  assert.ok(said().every((words) => words === after[0]), `a change from elsewhere: ${said().join(" | ")}`);
});

test("a chip that does not know what was sent says nothing after the save", async () => {
  const { h, open } = await parts;
  const { PropertyChip } = await import("@dodd/ui");
  const at = await open();
  const draw = (state: "idle" | "saving") => at.draw(h(PropertyChip, { label: "Priority", value: "P1", state, onChoose: () => {} }));
  await draw("idle");
  await draw("saving");
  await draw("idle");
  assert.deepEqual(said(), []);
});

const report = (name: string, more: object = {}) => ({ id: `ops-runs/${name}.md`, kind: "report", title: name, at: Date.parse("2026-12-19T10:00:00Z"), reviewed: false, ...more });

test("Mark all read says how many were marked", async () => {
  const { h, open } = await parts;
  const { LibraryList } = await import("@/components/library/LibraryList");
  const { ShellUIProvider } = await import("@/components/shell/shell-context");
  const at = await open("/library");
  const view = { rows: [report("one"), report("two")], headers: [], partial: [], counts: { unread: 2 }, asOf: "2026-12-20T10:00:00.000Z" };
  await at.draw(h(ShellUIProvider, null, h(LibraryList, { view: view as never })));
  await press(button("Mark all read"));
  await press(button("Mark read"));
  await waiting("/api/bulk-read").answer({ marked: 2, failed: [] });
  assert.ok(said().includes("2 reports marked read"), said().join(" | "));
});

test("Mark all read says nothing as done when none was marked", async () => {
  const { h, open } = await parts;
  const { LibraryList } = await import("@/components/library/LibraryList");
  const { ShellUIProvider } = await import("@/components/shell/shell-context");
  const at = await open("/library");
  const view = { rows: [report("one")], headers: [], partial: [], counts: { unread: 1 }, asOf: "2026-12-20T10:00:00.000Z" };
  await at.draw(h(ShellUIProvider, null, h(LibraryList, { view: view as never })));
  await press(button("Mark all read"));
  await press(button("Mark read"));
  await waiting("/api/bulk-read").answer({ marked: 0, failed: [] });
  assert.deepEqual(said().filter((words) => words.includes("marked read")), []);
});

/** The open report's action, which has the key `m`. */
async function openReport(before?: ReactNode) {
  const { h, open } = await parts;
  const { DOCUMENT } = await import("@/components/library/DocumentPanel");
  const { ShellUIProvider } = await import("@/components/shell/shell-context");
  const at = await open("/library?item=ops-runs/one.md");
  const draw = (reviewed: boolean) => at.draw(h(ShellUIProvider, null, before, DOCUMENT.known(report("one", { reviewed })).aside));
  await draw(false);
  return { ...at, again: draw };
}

test("the key m says what it did to the report", async () => {
  const at = await openReport();
  await key(at.place.querySelector("button")!, "m");
  await waiting("/api/reports/read").answer({ ok: true });
  assert.ok(said().includes("Marked read"), said().join(" | "));
  await at.again(true);
  await key(at.place.querySelector("button")!, "m");
  await waiting("/api/reports/read").answer({ ok: true });
  assert.ok(said().includes("Marked unread"), said().join(" | "));
});

test("the end of a release check is said, and not that of one that failed", async () => {
  const { h, open } = await parts;
  const { VersionsList } = await import("@/components/versions/VersionsList");
  const at = await open("/system?tab=versions");
  const view = { rows: [], about: {}, core: [], install: null, packsRead: true, checkedAt: null, checkUnread: false, partial: [], counts: {}, asOf: "2026-12-20T10:00:00.000Z" };
  await at.draw(h(VersionsList, { view: view as never }));
  const run = (id: number, status: string) => ({ config: { timeoutMin: 3 }, recent: [{ id, status, startedAt: new Date().toISOString(), endedAt: status === "running" ? null : new Date().toISOString(), error: null }] });
  const job = async (id: number, status: string) => { while (asked.some((a) => a.url === "/api/jobs/release-check")) await waiting("/api/jobs/release-check").answer(run(id, status)); };
  const check = async (id: number, status: string) => {
    await press(button("Check for releases"));
    await job(id - 1, "success"); // the look before the run
    await waiting("/api/jobs/release-check/trigger").answer({ ran: true });
    await job(id, status);
  };
  await job(1, "success");
  assert.deepEqual(said().filter((w) => w.startsWith("Releases")), [], "a check of before is not news");
  await check(2, "success");
  assert.ok(said().includes("Releases checked"), said().join(" | "));
  await check(3, "failed");
  assert.ok(!said().includes("Releases checked"), said().join(" | "));
});

// 11: a retry that works.

test("when an alert goes away with the focus in it, the focus stays where the alert stood", async () => {
  const { h, open } = await parts;
  const { InlineAlert } = await import("@dodd/ui");
  const at = await open();
  const draw = (broken: boolean) => at.draw(h("main", null, h("div", { id: "around" }, broken ? h(InlineAlert, { tone: "error", text: "Broken", onRetry: () => {} }) : h("p", null, "read"))));
  await draw(true);
  await press(button("Retry"));
  await draw(false);
  assert.equal(focused()?.id, "around");
  (focused() as HTMLElement).blur();
  assert.equal(at.place.querySelector("#around")!.getAttribute("tabindex"), null, "and it is left as it was");
});

test("a retry that works on a roadmap's page leaves the focus in the page", async () => {
  const { h, open } = await parts;
  const { RoadmapPage } = await import("@/components/roadmaps/RoadmapPage");
  const at = await open("/roadmaps/year");
  await at.draw(h(RoadmapPage, { view: ROADMAP as never }));
  await at.draw(h(RoadmapPage, { view: { ...ROADMAP, error: { name: "Roadmap", reason: "locked" } } as never }));
  await press(button("Retry"));
  await at.draw(h(RoadmapPage, { view: ROADMAP as never }));
  assert.ok(focused() && at.place.contains(focused()), "not on the body");
});

test("a retry that works in a record that is already drawn does not scroll to its title", async () => {
  const { h, open } = await parts;
  const { SidePanel } = await import("@dodd/ui");
  const panel = await open();
  const drawn = (state: "ready" | "loading" | "error") => h(SidePanel, { record: "T-1", title: "Mine", state, onRetry: () => {}, onClose: () => {}, children: h("p", null, "read") });
  await panel.draw(drawn("ready"));
  await panel.draw(drawn("error"));
  await press(button("Retry"));
  // jsdom scrolls nothing: what a browser would do is in what the focus is asked for.
  const scrolled: string[] = [];
  const focus = page.HTMLElement.prototype.focus;
  page.HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    if (!options?.preventScroll) scrolled.push(this.tagName);
    focus.call(this, options);
  };
  try {
    await panel.drawAsBrowser(drawn("loading"));
  } finally {
    page.HTMLElement.prototype.focus = focus;
  }
  assert.equal(focused()?.tagName, "H2");
  assert.deepEqual(scrolled, []);
});

test("a dialog that closes over an alert gives the focus back by itself", async () => {
  const { h, open } = await parts;
  const { InlineAlert } = await import("@dodd/ui");
  const at = await open();
  const draw = (asked_: boolean) => at.draw(h("main", null, asked_ ? h("div", { role: "dialog" }, h(InlineAlert, { tone: "error", text: "Broken", onRetry: () => {} })) : null));
  await draw(true);
  await press(button("Retry"));
  await draw(false);
  assert.ok(focused() === null, "nothing has the focus");
});

// 12: single keys and dialogs.

test("no single key acts while a dialog is open", async () => {
  const { h } = await parts;
  const { pageKeyAllowed, singleKeyAllowed } = await import("@/lib/shortcuts");
  const at = await openReport(h("dialog", { open: true }, h("button", null, "In the dialog")));
  await key(button("In the dialog"), "m");
  assert.deepEqual(asked.filter((a) => a.url.startsWith("/api/reports/read")), [], "m leaves the report behind the dialog alone");
  const outside = at.place.querySelector(".dodd-document")!;
  assert.deepEqual([pageKeyAllowed({ key: "r", target: outside }), pageKeyAllowed({ key: "/", target: outside }), singleKeyAllowed({ target: outside })], [false, false, false]);
  at.place.querySelector("dialog")!.removeAttribute("open"); // closed: the keys are the page's again
  // A record's panel is no dialog for this, also as a sheet: its own keys go on working.
  const sheet = at.place.appendChild(document.createElement("div"));
  sheet.setAttribute("aria-modal", "true");
  assert.deepEqual([pageKeyAllowed({ key: "m", target: sheet }), singleKeyAllowed({ target: sheet })], [true, true]);
});

/** A list of these rows, with a search. `record`: its rows open beside it. `answers`: the server searches, and the rows are what it found for this. */
async function listOf(ids: string[], record?: { id: string | null; open: (id: string) => void }, noun: [string, string] = ["task", "tasks"], answers?: string) {
  const { h } = await parts;
  const { ListPage } = await import("@/components/page/ListPage");
  const { search } = await import("@/lib/pages/list-spec");
  type One = { id: string };
  const view = { rows: ids.map((id) => ({ id })), partial: [], counts: {}, asOf: "2026-12-20T10:00:00.000Z" };
  return h(ListPage, {
    view, noun, layout: "task", answers, fields: { q: search<One>(`Search ${noun[1]}`, answers === undefined ? (r) => [r.id] : undefined) },
    row: ({ id }: One) => h("div", { key: id, className: "dodd-row" }, h("a", { "data-part": "title", href: `#${id}` }, id)),
    ...(record ? { record: { ...record, of: (r: One) => r.id } } : {}),
  } as never);
}

/** In a window where the record stands beside its list. */
async function onWide(go: () => Promise<void>) {
  const before = [globalThis.matchMedia, page.matchMedia];
  const wide = () => ({ ...media(), matches: true });
  Object.assign(globalThis, { matchMedia: wide });
  Object.assign(page, { matchMedia: wide });
  try {
    await go();
  } finally {
    Object.assign(globalThis, { matchMedia: before[0] });
    Object.assign(page, { matchMedia: before[1] });
  }
}

test("where the open row has left the list by itself, j and k go on from where it stood", () => onWide(async () => {
  const { open, act } = await parts;
  const all = ["a", "b", "c", "d"];
  const steps = [["b", "j", "c"], ["b", "k", "a"], ["a", "j", "b"], ["a", "k", null], ["d", "k", "c"], ["d", "j", null]] as const;
  // What was typed in the search before the row goes, one after the other: nothing; a word that keeps it; one that is cleared again; one that took it away.
  for (const typed of [[], ["-1"], ["-1", ""], ["none", ""], ["none", "-1"]]) for (const [id, pressed, to] of steps) {
    const opened: string[] = [];
    const record = { id: `${id}-1`, open: (next: string) => { opened.push(next); } };
    // The one that comes first in the list is left out by "-1": a place from before the search would be one too far.
    const rows = ["first", ...all.map((one) => `${one}-1`)];
    const at = await open();
    await at.draw(await listOf(rows, record));
    const search = at.place.querySelector<HTMLInputElement>("input[type='search']")!;
    for (const words of typed) {
      await type(search, words);
      await at.draw(await listOf(rows, record));
    }
    await act(() => search.blur());
    await at.draw(await listOf(rows.filter((one) => one !== `${id}-1`), record));
    await key(document.body, pressed);
    const before = typed.at(-1) === "-1" ? null : "first";
    const next = to ? `${to}-1` : pressed === "k" ? before : null;
    assert.deepEqual(opened, next ? [next] : [], `${pressed} where ${id} stood, after ${JSON.stringify(typed)}`);
    await act(() => forms.pop()!.unmount());
  }
}));

test("where the focus was on the open row, the row that takes it is the next one, unless the reader has moved since", () => onWide(async () => {
  const { open, act } = await parts;
  const rows = ["a", "b", "c", "d", "e"];
  const steps = [
    ["b", "c", "j", "c"], ["b", "c", "ArrowDown", "c"], ["b", "c", "k", "a"], ["b", "c", "ArrowUp", "a"],
    ["a", "b", "j", "b"], ["a", "b", "k", null], ["e", "d", "k", "d"], ["e", "d", "j", null],
  ] as const;
  for (const [id, next, pressed, to] of steps) for (const moved of [false, true]) {
    const opened: string[] = [];
    const record = { id, open: (one: string) => { opened.push(one); } };
    const at = await open();
    const link = (one: string) => [...at.place.querySelectorAll<HTMLElement>(".dodd-row a")].find((a) => a.textContent === one)!;
    await at.draw(await listOf(rows, record));
    await act(() => link(id).focus());
    await at.draw(await listOf(rows.filter((one) => one !== id), record));
    assert.ok(focused() === link(next), `the focus after ${id} left`);
    // The same row takes the focus again when the reader comes back from another window; from another row they go on from there.
    await act(() => { link(next).blur(); link(next).focus(); if (moved) link("c").focus(); });
    await key(focused()!, pressed);
    const left = rows.filter((one) => one !== id), beside = left[left.indexOf("c") + (pressed === "j" || pressed === "ArrowDown" ? 1 : -1)]!;
    const wanted = moved && next !== "c" ? beside : to;
    assert.deepEqual(opened, wanted ? [wanted] : [], `${pressed} where ${id} stood${moved ? ", from c" : ""}`);
    await act(() => forms.pop()!.unmount());
  }
}));

test("a row that takes the focus and doesn't open beside the list holds nobody up", () => onWide(async () => {
  const { open, act } = await parts;
  // As in Review, where the owner's actions stand after what waits and lead to pages of their own.
  for (const [pressed, walked] of [["j", ["x", "y", "z", "z"]], ["ArrowDown", ["x", "y", "z", "z"]], ["k", ["a", "a", "a", "a"]]] as const) {
    const record = { id: "b", open: () => {} };
    const at = await open();
    await at.draw(await listOf(["a", "b", "x", "y", "z"], record));
    await act(() => [...at.place.querySelectorAll<HTMLElement>(".dodd-row a")][1]!.focus());
    await at.draw(await listOf(["a", "x", "y", "z"], record));
    const went: (string | null)[] = [];
    for (let i = 0; i < walked.length; i++) {
      await key(focused()!, pressed);
      went.push(focused()!.textContent);
    }
    assert.deepEqual(went, walked, pressed);
    await act(() => forms.pop()!.unmount());
  }
}));

test("where the server searches, the place counts only among the rows of one answer",() => onWide(async () => {
  const { open, act } = await parts;
  const before = ["s1", "s2", "s3", "s4", "s5"];
  // What the search finds, and what is left of it once the open one has gone by itself.
  for (const [answer, later, down, up] of [[["s7", "s8", "s9", "s10"], null, "s7", null], [["s2", "s3", "s4", "s5"], ["s2", "s4", "s5"], "s4", "s2"]] as const) for (const pressed of ["j", "k"]) {
    const opened: string[] = [];
    const list = (ids: readonly string[], answers: string) => listOf([...ids], { id: "s3", open: (one: string) => { opened.push(one); } }, undefined, answers);
    const at = await open();
    await at.draw(await list(before, ""));
    const search = at.place.querySelector<HTMLInputElement>("input[type='search']")!;
    await type(search, "word"); // the rows of before stay until the answer is there
    await at.draw(await list(before, ""));
    await at.draw(await list(answer, "word"));
    if (later) await at.draw(await list(later, "word"));
    await act(() => search.blur());
    await key(document.body, pressed);
    const to = pressed === "j" ? down : up;
    assert.deepEqual(opened, to ? [to] : [], `${pressed} among ${(later ?? answer).join(", ")}`);
    await act(() => forms.pop()!.unmount());
  }
}));

test("where a search has taken the open row away, j begins at the first one that is found",() => onWide(async () => {
  const { open, act } = await parts;
  const all = ["apple-1", "apple-2", "apple-3", "pear-1", "pear-2"];
  for (const [id, words, to] of [["apple-3", "pear", "pear-1"], ["pear-2", "apple", "apple-1"], ["apple-2", "pear", "pear-1"], ["apple-2", "apple", "apple-3"]] as const) {
    const opened: string[] = [];
    const at = await open();
    const list = await listOf(all, { id, open: (next: string) => { opened.push(next); } });
    await at.draw(list);
    const search = at.place.querySelector<HTMLInputElement>("input[type='search']")!;
    await type(search, words);
    await at.draw(list);
    assert.ok([...at.place.querySelectorAll(".dodd-row a")].every((a) => a.textContent!.startsWith(words)), "only what was found is there");
    await act(() => search.blur());
    await key(document.body, "j");
    assert.deepEqual(opened, [to], `${id} open, and "${words}" typed`);
    await act(() => forms.pop()!.unmount());
  }
}));

test("in a list whose rows lead to pages of their own, j and k move the focus and / goes to the search", async () => {
  const { h, open, act } = await parts;
  const at = await open("/roadmaps");
  await at.draw(h("div", null, h("section", null, await listOf(["a", "b", "c"])), h("section", null, await listOf(["x", "y"], undefined, ["note", "notes"]))));
  const walked: (string | null)[] = [];
  for (const one of ["j", "j", "j", "j", "k"]) {
    await key(focused() ?? document.body, one);
    walked.push(focused()?.textContent ?? null);
  }
  assert.deepEqual(walked, ["a", "b", "c", "c", "b"], "they stay in their list, past its last row too");
  await act(() => at.place.querySelector<HTMLElement>('a[href="#x"]')!.focus());
  await key(focused()!, "j");
  assert.equal(focused()!.textContent, "y", "the list with the focus moves, not the one above it");
  await key(focused()!, "/");
  const search = at.place.querySelector<HTMLInputElement>("input[type='search']")!;
  assert.ok(focused() === search, "the search has the focus");
  await key(search, "j");
  assert.ok(focused() === search, "in a field it is a letter");
});

test("the switch turns j, k and / off, and the arrow keys stay", async () => {
  const { open, act } = await parts;
  const { setShortcutsOn } = await import("@/lib/shortcuts");
  const at = await open("/roadmaps");
  await at.draw(await listOf(["a", "b"]));
  await act(() => setShortcutsOn(false));
  try {
    for (const one of ["j", "/"]) {
      await key(document.body, one);
      assert.ok(focused() === null, one);
    }
    await act(() => at.place.querySelector<HTMLElement>("a")!.focus());
    await key(focused()!, "ArrowDown");
    assert.equal(focused()!.textContent, "b");
  } finally {
    await act(() => setShortcutsOn(true));
  }
});

// 13: names that say which one.

const names = (selector: string) => [...document.querySelectorAll(selector)].map((e) => e.getAttribute("aria-label") ?? e.textContent);

test("a roadmap's steps say which one an agent works on and which one waits for a decision", async () => {
  await roadmap();
  await waiting("/api/ties").answer(TIES);
  assert.deepEqual(names("a.dodd-working-now"), ["Agent working now · 5 min: Write notes"]);
  assert.deepEqual(names('a[data-part="fact"]'), ["Decide in Review: Retry payouts"]);
});

test("a step that waits for an action of the owner doesn't send them to Review", async () => {
  await roadmap();
  await waiting("/api/ties").answer({ missions: {}, steps: { "year/s:Retry payouts": { waiting: [{ id: "owner:year:0", kind: "owner", title: "Sign it", href: "/tasks?task=T-0001" }], working: [] } } });
  assert.deepEqual([names('a[data-part="fact"]'), names('.rp-stream span[data-part="fact"]')], [[], ["Waiting on you"]]);
});

test("a mission's row says which mission an agent works on", async () => {
  const { h, open } = await parts;
  const { MissionRow, RowList } = await import("@dodd/ui");
  const at = await open("/missions");
  const row = (title: string) => h(MissionRow, { key: title, title, href: `/missions?mission=${title}`, progress: { total: 0, done: 0 }, session: { startedAt: 0, href: `/sessions?session=${title}` }, waiting: { count: 1, href: "/review" }, now: 0, timeZone: "UTC" });
  await at.draw(h(RowList, { label: "Missions", children: [row("Payouts"), row("Webhooks")] }));
  const links = names("a.dodd-working-now");
  assert.equal(new Set(links).size, 2, links.join(" | "));
  assert.match(links[0]!, /^Agent working now.*: Payouts$/);
  assert.deepEqual(names('a[data-part="fact"]'), ["1 waiting: Payouts", "1 waiting: Webhooks"]);
});

test("a project's overview says which record an agent works on", async () => {
  const { h, open } = await parts;
  const { ProjectPageContext } = await import("@/components/projects/project-context");
  const { RecordLinks } = await import("@/components/page/record-context");
  const { OverviewTab } = await import("@/app/projects/[key]/tabs/overview/OverviewTab");
  const at = await open("/projects/ATLAS?tab=overview");
  const link = (id: string) => ({ href: `/projects/ATLAS?tab=overview&task=${id}`, selected: false, linkProps: { onClick: () => {} } });
  const asOf = "2026-12-20T10:00:00.000Z";
  const read = (more: object) => Promise.resolve({ partial: [], counts: {}, asOf, rows: [], ...more });
  const tree = (branch: string) => ({ repo: "core", branch, path: `/w/${branch}`, usedBy: { href: `/sessions?session=${branch}` }, changedAt: null, missing: false, merged: false, removable: false, changed: 0, unpushed: 0 });
  const view = {
    facts: read({ facts: [], feeds: false }), missions: read({}), roadmaps: read({ others: 0 }), tasks: read({ statuses: [] }), activity: read({}),
    worktrees: read({ worktrees: { rows: [tree("fix/a"), tree("fix/b")], total: 2, state: "ok" } }),
  };
  const working = [
    { session: "a1", task: { id: "T-1", key: null, title: "Retry payouts" }, branch: null, href: "/sessions?session=a1", startedAt: asOf },
    { session: "a2", task: null, branch: "fix/b", href: "/sessions?session=a2", startedAt: asOf },
  ];
  const state = { clock: { now: Date.parse(asOf), timeZone: "UTC" }, ties: { working, missions: {}, partial: [], counts: {}, asOf }, refresh: () => {}, refreshing: false };
  await at.draw(h(ProjectPageContext.Provider, { value: state as never }, h(RecordLinks.Provider, { value: { task: link, mission: link } }, h(OverviewTab, { project: { key: "ATLAS" } as never, view: view as never }))));
  assert.deepEqual(names('[data-part="agents"] a.dodd-working-now'), ["Agent working now: Retry payouts", "Agent working now: Branch fix/b"]);
  assert.deepEqual(names('[data-part="worktrees"] a[href^="/sessions"]'), ["Agent working now: core, fix/a", "Agent working now: core, fix/b"]);
});

const missionRecord = (tasks: number) => ({
  slug: "payouts", title: "Payouts", statuses: [], progress: { total: 2, done: 0 }, partial: [], file: "missions/payouts/README.md",
  streams: ["Retries", "Ledger"].map((title, i) => ({ id: `s${i}`, roadmap: "year", roadmapTitle: "The year", title, steps: [{ id: "a", title: "Step", status: "todo", ready: false, waitsOn: [] }] })),
  tasks: Array.from({ length: tasks }, (_, i) => ({ id: `T-${i}`, title: `Task ${i}`, owner: "me", state: { kind: "todo", label: "To do" } })),
});

async function missionPanel(tasks: number) {
  const { h, open } = await parts;
  const { MISSION } = await import("@/components/missions/MissionPanel");
  const at = await open("/missions?mission=payouts");
  await at.draw(h("div", null, MISSION.sections(missionRecord(tasks) as never, { level: 3 })));
  return at;
}

test("two streams of one roadmap have two names for their link", async () => {
  await missionPanel(0);
  assert.deepEqual(names('a[data-kind="more"]'), ["Open in The year: Retries", "Open in The year: Ledger"]);
});

// A change on disk reads a record's page again.

test("while a record's page is read again, its due dates stay as they were", async () => {
  const { h, open } = await parts;
  const { RecordPage } = await import("@/components/page/RecordPage");
  const { MISSION } = await import("@/components/missions/MissionPanel");
  const at = await open("/missions/payouts");
  const record = { ...missionRecord(1), status: "active", asOf: "2026-12-20T10:00:00.000Z", counts: {} };
  Object.assign(record.tasks[0]!, { due: "2026-12-23" });
  const draw = (view: unknown) => at.draw(h(RecordPage<never>, { kind: MISSION as never, id: "payouts", view: view as never, trail: () => [] }));
  const task = () => [...at.place.querySelectorAll(".dodd-row")].find((row) => row.textContent!.includes("Task 0"))?.textContent ?? "no row";
  await draw(record);
  assert.match(task(), /in 3 days/);
  // The next reading of the page is on its way.
  await draw(new Promise(() => {}));
  assert.match(task(), /in 3 days/);
});

// 14: the phone's "More".

test("the phone's More says that the page is one of its own, and what each number counts", async () => {
  const { h, open } = await parts;
  const { PhoneTabs } = await import("@/components/shell/PhoneTabs");
  const { resolveNav } = await import("@/lib/nav");
  const at = await open("/library");
  const none = () => {};
  const draw = (current: string) => at.draw(h(PhoneTabs, {
    nav: resolveNav().destinations, current, badges: { versions: 3 }, counted: false, onCapture: none, onSearch: none, onFeedback: none,
  }));
  const more = () => at.place.querySelector('[data-action="more"]')!;
  await draw("work");
  assert.equal(more().getAttribute("aria-current"), null);
  await draw("knowledge");
  assert.equal(more().getAttribute("aria-current"), "true");
  await press(more());
  /** What a screen reader reads of each badge. */
  const badges = [...document.querySelectorAll(".dodd-more .dodd-count-badge")].map((badge) => {
    const read = badge.cloneNode(true) as Element;
    for (const hidden of read.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return read.textContent;
  });
  assert.deepEqual(badges, ["3 releases waiting"]);
});

// 15: the tasks that the panel does not draw, and "Remove".

test("the panel draws eight tasks, and a link says where all of them are", async () => {
  await missionPanel(10);
  assert.ok(button("Show all") === undefined, "no button that goes away under the focus");
  assert.match(document.querySelector('a[href="/missions/payouts#tasks"]')?.textContent ?? "nothing", /^All 10 on the mission page/);
});

test("Remove at the logo leaves the focus on Browse", async () => {
  const { React, h, open } = await parts;
  const { LogoField } = await import("@/app/projects/[key]/tabs/settings/LogoField");
  const at = await open("/projects/ATLAS?tab=settings");
  const Form = () => {
    const [value, onChange] = React.useState("logo.png");
    return h(LogoField, { label: "Logo", value, href: null, onChange, onRefuse: () => {} });
  };
  await at.draw(h(Form));
  await press([...at.place.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Remove")));
  assert.match(focused()?.textContent ?? "nothing", /^Browse/);
});

test("a long title is cut between two characters, never inside one", async () => {
  const { named } = await import("@/lib/pages/words");
  assert.equal(named(`${"a".repeat(78)}🙂 and more`), `“${"a".repeat(78)}🙂…”`);
  assert.equal(named(`${"a".repeat(78)}👩‍🚀 and more`), `“${"a".repeat(78)}👩‍🚀…”`);
  assert.equal(named("🙂".repeat(80)), `“${"🙂".repeat(80)}”`);
  assert.equal(named(`${"a".repeat(78)} bcd`), `“${"a".repeat(78)}…”`);
});

test("the list of shortcuts: the words beside the switch turn it, and a step in the history closes it", async () => {
  const { h, act, open } = await parts;
  const { ShellUIProvider, useShellUI } = await import("@/components/shell/shell-context");
  const { ShortcutsDialog } = await import("@/components/shell/ShortcutsDialog");
  let shell!: ReturnType<typeof useShellUI>;
  const Opener = () => { shell = useShellUI(); return null; };
  const form = await open("/tasks");
  await form.draw(h(ShellUIProvider, null, h(Opener), h(ShortcutsDialog)));
  await act(() => shell.openShortcuts());
  const turned = () => document.querySelector<HTMLInputElement>("#shortcuts [role=switch]")!;
  assert.equal(turned().checked, true);
  await act(() => [...document.querySelectorAll<HTMLElement>("#shortcuts label")].find((one) => one.textContent === "Single-key shortcuts")?.click());
  assert.equal(turned().checked, false);
  await act(() => { page.history.replaceState(null, "", "/tasks?task=T-1"); page.dispatchEvent(new page.PopStateEvent("popstate")); });
  assert.ok(document.getElementById("shortcuts") === null, "the list of shortcuts is closed");
});
