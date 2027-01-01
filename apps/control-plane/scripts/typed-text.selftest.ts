// Self-test: what is typed is never lost, and never lands on another record. The real forms in jsdom, with a browser's storage; only the
// server's answers are stood in for, and each comes when the test says so.
//   - a draft that is the same as what is stored by now is over: it doesn't come back as a conflict later;
//   - the owner's own save is no change from elsewhere, also where the file keeps a text in another form;
//   - the answer for one note is not shown at another, and a later note with the same name gets nothing that was typed about the first;
//   - a captured note is kept until it is saved, and one whose answer was lost is not offered as unsaved;
//   - a comment whose fate can't be read is not said to be either saved or not.
// Run: node --import tsx scripts/typed-text.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ReactNode } from "react";
import type { Task } from "@/lib/tasks-client";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/projects/ATLAS?tab=tasks", pretendToBeVisual: true });
for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLDialogElement", "MutationObserver", "Event", "CustomEvent", "KeyboardEvent", "getComputedStyle"])
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
// jsdom has no media queries and watches no sizes: the frame of a record asks for both. This is a wide screen.
page.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
Object.assign(globalThis, { innerWidth: 1600, innerHeight: 900, requestAnimationFrame: (go: () => void) => setTimeout(go), cancelAnimationFrame: clearTimeout, matchMedia: page.matchMedia, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
// Nor does it scroll.
page.HTMLElement.prototype.scrollIntoView = () => {};
// Nor a top layer: Capture is a <dialog>.
Object.assign(page.HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });

/** What was asked of the server and not answered yet. */
interface Asked { url: string; body: Record<string, unknown>; answer: (body: unknown, status?: number) => Promise<void>; drop: () => Promise<void>; late: () => Promise<void> }
const asked: Asked[] = [];
const went: string[] = [];
let forms: { unmount: () => void }[] = [];
beforeEach(() => {
  asked.length = went.length = 0;
  page.localStorage.clear();
});

const parts = (async () => {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { ToastHost } = await import("@/components/shell/ToastHost");
  const act = async (go: () => unknown) => { await React.act(async () => { await go(); }); };
  globalThis.fetch = ((url: string, init?: RequestInit) => new Promise<Response>((done, fail) => {
    init?.signal?.addEventListener("abort", () => fail(init.signal!.reason));
    const settled = (go: () => void) => act(async () => { go(); await new Promise((r) => setTimeout(r, 5)); });
    asked.push({
      url: String(url), body: init?.body ? JSON.parse(init.body as string) : {},
      answer: (body, status = 200) => settled(() => done(Response.json(body, { status }))),
      drop: () => settled(() => fail(new TypeError("Failed to fetch"))),
      late: () => settled(() => fail(new DOMException("The operation was aborted due to timeout", "TimeoutError"))),
    });
  })) as typeof fetch;
  // As in the browser, where the frame stands: the page's requests are watched.
  const { holdPages } = await import("@/components/page/page-asks");
  page.fetch = globalThis.fetch;
  holdPages(async () => {});
  globalThis.fetch = page.fetch;
  const router = { push: (to: string) => void went.push(to), replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: () => {} };
  /** Draws a form as its page would. Drawing it again changes what the page has read; `leave` goes to another page. */
  const open = async () => {
    const place = document.body.appendChild(document.createElement("div"));
    const root = createRoot(place);
    const form = {
      place,
      draw: (what: ReactNode) => act(() => root.render(React.createElement(AppRouterContext.Provider, { value: router as never }, what))),
      leave: () => act(() => { root.unmount(); place.remove(); }),
    };
    forms.push({ unmount: () => { root.unmount(); place.remove(); } });
    return form;
  };
  return { React, act, open, ToastHost };
})();
afterEach(async () => {
  const { act } = await parts;
  await act(() => { for (const form of forms) form.unmount(); });
  forms = [];
});

const field = (name: string) => {
  const label = [...document.querySelectorAll("label")].find((one) => one.textContent!.startsWith(name));
  return (label && (document.getElementById(label.htmlFor) ?? label.querySelector("input, textarea"))) as HTMLTextAreaElement | null;
};
async function type(name: string, text: string) {
  const { act } = await parts, at = field(name);
  assert.ok(at, `there is a field ${name}`);
  await act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")!.set!.call(at, text);
    at.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** What a button says. The words for a running action wait in it, hidden. */
const says = (one: Element) => [one, ...one.querySelectorAll("[aria-hidden='true']")].map((e) => e.textContent!).reduce((all, hidden) => all.replace(hidden, "")).trim();
const button = (name: string) => [...document.querySelectorAll("button")].find((one) => says(one) === name);
async function press(name: string) {
  const { act } = await parts;
  assert.ok(button(name), `there is a button ${name}`);
  await act(() => button(name)!.click());
}
/** The one request to this address that waits for its answer. */
function waiting(url: string): Asked {
  const at = asked.findIndex((one) => one.url.startsWith(url));
  assert.notEqual(at, -1, `${url} was asked`);
  return asked.splice(at, 1)[0]!;
}
/** The same for a request that the page makes from a timer of its own: whether that has fired when a step ends is a matter of a millisecond. */
async function soonAsked(url: string): Promise<Asked> {
  const { act } = await parts;
  for (let i = 0; i < 100 && !asked.some((one) => one.url.startsWith(url)); i++) await act(() => new Promise((r) => setTimeout(r, 5)));
  return waiting(url);
}

/** A form of texts on useDraft, as a page draws it. */
async function draftForm(keep?: string) {
  const { React, open } = await parts;
  const { useDraft } = await import("@/components/page/use-draft");
  type Fields = { note: string; place: string };
  const now = {} as { draft: ReturnType<typeof useDraft<Fields>> };
  const saves: { sent: Partial<Fields>; from: Partial<Fields>; done: (kept?: Partial<Fields>) => void }[] = [];
  const Form = ({ stored }: { stored: Fields }) => {
    now.draft = useDraft(stored, { note: "note", place: "place" }, (sent, from) => new Promise<Partial<Fields> | void>((done) => { saves.push({ sent, from, done }); }), { keep, at: "tab" });
    return null;
  };
  const form = await open();
  return { ...form, now, saves, read: (note: string, place = "") => form.draw(React.createElement(Form, { stored: { note, place } })) };
}

test("a kept draft that is what is stored by now is over, and no conflict later", async () => {
  const { act } = await parts;
  const form = await draftForm("task:T-0001");
  await form.read("Old.");
  await act(() => form.now.draft.set("note", "The same words."));
  assert.equal(form.now.draft.bar.state, "dirty");
  await form.read("The same words."); // an agent wrote them, too
  assert.equal(form.now.draft.bar.state, "clean");
  assert.equal(page.localStorage.length, 0, "nothing is left in the browser");
  await form.read("Newer words of an agent.");
  assert.deepEqual([form.now.draft.bar.state, form.now.draft.values.note], ["clean", "Newer words of an agent."]);
});

test("a kept draft that was stored while its page was closed is over as well", async () => {
  const { act } = await parts;
  const before = await draftForm("task:T-0002");
  await before.read("Old.");
  await act(() => before.now.draft.set("note", "The same words."));
  await before.leave();
  const after = await draftForm("task:T-0002");
  await after.read("The same words.");
  await after.read("Newer words of an agent.");
  assert.deepEqual([after.now.draft.bar.state, after.now.draft.values.note], ["clean", "Newer words of an agent."]);
});

test("text that is typed back to an older state in another tab is not taken from there", async () => {
  const { act } = await parts;
  const behind = await draftForm("task:T-0003"), here = await draftForm("task:T-0003");
  await behind.read("One."); // this tab has not read the newer state yet
  await here.read("Two.");
  await act(() => here.now.draft.set("note", "One."));
  assert.deepEqual([here.now.draft.bar.state, here.now.draft.values.note], ["dirty", "One."]);
});

test("while a text is kept, no other build is loaded under it", async () => {
  const { act } = await parts;
  const { kept } = await import("@/components/shell/not-saved");
  const form = await draftForm("task:T-0004");
  await form.read("Old.");
  assert.equal(kept.size, 0);
  await act(() => form.now.draft.set("note", "Half a senten"));
  assert.equal(kept.size, 1);
  await act(() => form.now.draft.bar.onDiscard!());
  assert.equal(kept.size, 0);
});

test("a change from elsewhere that nobody here has seen stays a conflict after a save", async () => {
  const { act } = await parts;
  const form = await draftForm();
  await form.read("Old.", "Here");
  await act(() => form.now.draft.set("note", "Mine."));
  await act(() => form.now.draft.save());
  await act(() => form.now.draft.set("place", "There"));
  // The answer has the whole record, with a place that somebody else has written meanwhile.
  await act(async () => { form.saves[0]!.done({ note: "Mine.", place: "Elsewhere" }); await new Promise((r) => setTimeout(r, 5)); });
  await form.read("Mine.", "Elsewhere");
  assert.deepEqual([form.now.draft.bar.state, form.now.draft.moved], ["conflict", ["place"]]);
});

test("a conflict: what was written elsewhere is known until mine is saved, and Discard mine takes nothing that was not asked about", async () => {
  const { act } = await parts;
  const form = await draftForm("task:T-0005");
  const now = () => [form.now.draft.bar.state, form.now.draft.theirs, form.now.draft.values.note, form.now.draft.values.place];
  await form.read("Old.", "Here");
  await act(() => form.now.draft.set("note", "Mine."));
  await act(() => form.now.draft.set("place", "There"));
  await form.read("Theirs.", "Here");
  assert.deepEqual(now(), ["conflict", ["note"], "Mine.", "There"]);
  await act(() => form.now.draft.save());
  assert.equal(form.saves.length, 0, "nothing is saved before the choice");

  await act(() => form.now.draft.bar.onKeep!());
  assert.deepEqual(now(), ["dirty", ["note"], "Mine.", "There"]);
  assert.match(form.now.draft.bar.change!, /^Saving replaces the note “Theirs\.”$/);
  await act(() => form.now.draft.set("note", "Mine, and more."));
  assert.deepEqual(now(), ["dirty", ["note"], "Mine, and more.", "There"], "typing on is no new choice");
  await form.read("Theirs, again.", "Here");
  assert.deepEqual(now(), ["conflict", ["note"], "Mine, and more.", "There"], "a later one is asked about again");

  // Another field meanwhile: the bar asks about that one, and still says what the first choice does.
  await act(() => form.now.draft.bar.onKeep!());
  await form.read("Theirs, again.", "Elsewhere");
  assert.deepEqual(now(), ["conflict", ["place", "note"], "Mine, and more.", "There"]);
  assert.equal(form.now.draft.bar.change, "The place is now “Elsewhere”. Saving replaces the note “Theirs, again.”");
  await form.read("Theirs, and more.", "Here");
  assert.equal(form.now.draft.bar.change, "The note is now “Theirs, and more.”");

  await act(() => form.now.draft.bar.onDiscard!());
  assert.deepEqual(now(), ["dirty", [], "Theirs, and more.", "There"], "the other field stays typed");
  await act(() => form.now.draft.set("note", "Mine after all."));
  await form.read("Theirs, once more.", "Here");
  await act(() => form.now.draft.bar.onKeep!());
  await act(() => form.now.draft.save());
  assert.deepEqual([form.saves[0]!.sent, form.saves[0]!.from], [{ note: "Mine after all.", place: "There" }, { note: "Theirs, once more.", place: "Here" }]);
  await act(async () => { form.saves[0]!.done(); await new Promise((r) => setTimeout(r, 5)); });
  await form.read("Mine after all.", "There");
  assert.deepEqual(now(), ["saved", [], "Mine after all.", "There"]);

  await act(() => form.now.draft.set("place", "Nowhere"));
  await form.read("Mine after all.", "Elsewhere");
  await act(() => form.now.draft.set("note", "Half a senten"));
  await act(() => form.now.draft.discard());
  assert.deepEqual([now(), page.localStorage.getItem("dodd.typed:draft:task:T-0005")], [["clean", [], "Mine after all.", "Elsewhere"], null], "all of it, for a record that can't be changed any more");

  // Typed on while a save was on its way, and thrown away right after it: "Saved" would be no answer to that.
  await act(() => form.now.draft.set("place", "There again"));
  await act(() => form.now.draft.save());
  await act(() => form.now.draft.set("note", "More"));
  await act(async () => { form.saves[1]!.done(); await new Promise((r) => setTimeout(r, 5)); });
  await form.read("Mine after all.", "There again");
  assert.equal(now()[0], "dirty");
  await act(() => form.now.draft.bar.onDiscard!());
  assert.deepEqual(now(), ["clean", [], "Mine after all.", "There again"]);
});

test("Enter on Save in the moment in which a conflict comes doesn't answer it with Keep mine", async (t) => {
  const { React: { createElement: h }, act, open } = await parts;
  const { SaveBar } = await import("@dodd/ui");
  const form = await open();
  let kept = 0;
  const show = (state: "dirty" | "conflict") => form.draw(h(SaveBar, { state, onSave: () => {}, onDiscard: () => {}, onKeep: () => { kept += 1; } }));
  // The clock stands still, so that a slow machine doesn't make the first press a late one.
  let now = Math.ceil(performance.now());
  t.mock.method(performance, "now", () => now);
  /** Enter, as the browser hands it on: a click without a pointer, with the time of the press. jsdom counts it from another beginning than the page. */
  const enter = () => act(() => {
    const click = new page.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 });
    Object.defineProperty(click, "timeStamp", { value: now });
    button("Keep mine")!.dispatchEvent(click);
  });
  await show("dirty");
  await act(() => button("Save")!.focus());
  await show("conflict");
  assert.ok(document.activeElement === button("Keep mine"), "it is the same button, and has the focus");
  await enter();
  assert.equal(kept, 0, "the press was meant for Save");
  now += 499;
  await enter();
  assert.equal(kept, 0, "nor one within half a second");
  now += 1;
  await enter();
  assert.equal(kept, 1, "a later one counts");
  // Where the focus was somewhere else, whoever presses it has gone there.
  await show("dirty");
  await act(() => (document.activeElement as HTMLElement).blur());
  await show("conflict");
  await enter();
  assert.equal(kept, 2);
});

test("Discard goes back to what was thrown away, also a choice, and never to a field that can only be read", async () => {
  const { React: { createElement: h }, act, open } = await parts;
  const { Field, SaveBar, Select, TextField } = await import("@dodd/ui");
  const { useDraft } = await import("@/components/page/use-draft");
  let choose = (_: string) => {};
  const Form = () => {
    const { values, set, bar } = useDraft({ name: "Atlas", status: "active" }, { name: "name", status: "status" }, async () => {}, { keep: "project:ATLAS" });
    choose = (to) => set("status", to);
    return h("form", null, h(Field, { label: "Key" }, h(TextField, { value: "ATLAS", readOnly: true })), h(Field, { label: "Name" }, h(TextField, { value: values.name, onChange: (e: { target: { value: string } }) => set("name", e.target.value) })),
      h(Field, { label: "Status" }, h(Select, { options: [{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }], value: values.status, onValueChange: (to: string) => set("status", to) })), h(SaveBar, bar));
  };
  const form = await open();
  const status = () => form.place.querySelector<HTMLElement>("[role=combobox]")!;
  // Chrome gives the focus to the button that is pressed, Safari to the bar around it.
  for (const pressed of ["button", "[role=group]"]) {
    await form.draw(h(Form));
    await act(() => choose("archived"));
    await form.draw(h(Form, { key: pressed })); // as after a reload: nothing here has had the focus
    assert.match(status().textContent!, /Archived/);
    await act(() => form.place.querySelector<HTMLElement>(`.dodd-save-bar ${pressed === "button" ? pressed : ""}`.trim())!.focus());
    await press("Discard");
    assert.match(status().textContent!, /Active/);
    assert.ok(document.activeElement === status(), `the focus after a press that gives it to ${pressed}`);
  }
});

test("Discard passes by a field and a button that lost nothing, and goes from a picture to what picks one", async () => {
  const { React: { createElement: h }, act, open } = await parts;
  const { Field, SaveBar, TextField } = await import("@dodd/ui");
  const { useDraft } = await import("@/components/page/use-draft");
  const { LogoField } = await import("@/app/projects/[key]/tabs/settings/LogoField");
  let put = (_name: "name" | "logo" | "rows", _to: string) => {};
  const Form = () => {
    const { values, set, bar } = useDraft({ name: "Atlas", logo: "logo.svg", rows: "a,b" }, { name: "name", logo: "logo", rows: "rows" }, async () => {}, { keep: "project:BEACON" });
    put = set;
    const nothing = () => {};
    return h("form", null,
      h(Field, { label: "Key" }, h(TextField, { value: "ATLAS", readOnly: true })),
      h(Field, { label: "Name" }, h(TextField, { value: values.name, onChange: (e: { target: { value: string } }) => set("name", e.target.value) })),
      h(LogoField, { label: "Logo", value: values.logo, href: "/logo", onChange: (to: string) => set("logo", to), onRefuse: nothing }),
      h("div", null, values.rows.split(",").map((row) => h(Field, { key: row, label: `Row ${row}` }, h(TextField, { value: row, onChange: nothing })))),
      h("button", { type: "button" }, "Remove project"), h(SaveBar, bar));
  };
  const form = await open();
  const focus = (at: HTMLElement) => act(() => at.focus());
  const after = async (name: "name" | "logo" | "rows", to: string, last: () => HTMLElement | null) => {
    await form.draw(h(Form, { key: `${name} ${to} ${String(last)}` }));
    await act(() => put(name, to));
    const from = last();
    if (from) await focus(from);
    await focus(button("Discard")!);
    await press("Discard");
    return document.activeElement!;
  };
  const isField = (at: Element, name: string) => assert.ok(at === field(name), `the focus is in ${name}, not on ${at.outerHTML.slice(0, 80)}`);
  const remove = () => button("Remove project")!;
  isField(await after("name", "Beacon", () => field("Key")), "Name");
  isField(await after("name", "Beacon", remove), "Name");
  for (const last of [() => null, remove]) assert.match((await after("logo", "data:image/png;base64,AA==", last)).textContent!, /^Browse/);
  isField(await after("rows", "b", remove), "Row a");
  // The field that had the focus is thrown away; later something else is, after a press on an empty place: the old place counts no more.
  await form.draw(h(Form, { key: "two" }));
  await act(() => put("rows", "a,b,c"));
  await focus(field("Row c")!);
  await focus(button("Discard")!);
  await press("Discard");
  isField(document.activeElement!, "Row b");
  await act(() => put("name", "Beacon"));
  await act(() => (document.activeElement as HTMLElement).blur());
  await focus(button("Discard")!);
  await press("Discard");
  isField(document.activeElement!, "Name");
});

test("Task settings: a second list that changes elsewhere doesn't hide that Save also replaces the first", async () => {
  const { React: { createElement: h }, act, open } = await parts;
  const { TaskSettings } = await import("@/components/tasks/settings/TaskSettings");
  const form = await open();
  let read = 0;
  const show = (doing: string, normal: string) => {
    const settings = { projects: [{ key: "ATLAS", name: "Atlas" }], defaultProject: "ATLAS", mtime: ++read, identityRevision: "r", statuses: [{ id: "todo", label: "To do", category: "open" }, { id: "doing", label: doing, category: "active" }, { id: "done", label: "Done", category: "closed" }], priorities: [{ id: "p1", label: "Urgent" }, { id: "p2", label: normal }] };
    const asOf = new Date(Date.now() + read).toISOString();
    return form.draw(h(TaskSettings, { view: { settings, readAt: asOf, asOf, usage: null, trash: [], partial: [], counts: {} } as never }));
  };
  const name = async (from: string, to: string) => {
    const at = [...form.place.querySelectorAll("input")].find((one) => one.value === from)!;
    await act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")!.set!.call(at, to);
      at.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const bar = () => form.place.querySelector(".dodd-save-bar")!.textContent!;
  await show("Doing", "Normal");
  await name("Doing", "At work");
  await name("Normal", "Usual");
  await show("Running", "Normal");
  assert.match(bar(), /The statuses changed elsewhere since you began/);
  assert.doesNotMatch(bar(), /also/);
  await press("Keep mine");
  await show("Running", "Medium");
  assert.match(bar(), /The priorities changed elsewhere since you began\. Saving also puts your statuses in the place of what was changed elsewhere/);
});

test("a smaller field of a task that was changed elsewhere opens the fold it is in", async () => {
  const { React: { createElement: h }, act, open } = await parts;
  const { TaskNotes } = await import("@/components/tasks/task/TaskNotes");
  const form = await open();
  const show = (estimate: string, updated = "2026-12-01T08:00:00.000Z", branch = "") => form.draw(h(TaskNotes, { level: 3, record: { task: { id: "T-0011", title: "Mine", status: "todo", owner: "me", body: "", estimate, branch, updated }, notes: "" } as never }));
  const close = async () => {
    await act(() => fold().querySelector("summary")!.click());
    assert.equal(fold().open, false, "and it can be closed again");
  };
  const fold = () => form.place.querySelector("details")!;
  await show("3h");
  await press("Edit");
  await type("Estimate", "5h");
  assert.equal(fold().open, false, "nobody has opened it");
  await show("8h", "2026-12-01T08:00:01.000Z");
  assert.deepEqual([fold().open, /Estimate, as saved now/.test(fold().textContent!)], [true, true]);
  await close();
  await show("9h", "2026-12-01T08:00:02.000Z");
  assert.equal(fold().open, true, "the same field, changed a second time");
  await type("Branch", "mine");
  await show("9h", "2026-12-01T08:00:03.000Z", "theirs");
  await close();
  await show("9h", "2026-12-01T08:00:04.000Z", "mine");
  assert.equal(fold().open, false, "one change less is nothing new");
});

test("typing on while a task is saved is no conflict with that save", async () => {
  const { React, act, open } = await parts;
  const { useTaskDraft } = await import("@/components/tasks/task/use-task-draft");
  const now = {} as { draft: ReturnType<typeof useTaskDraft> };
  const Form = ({ task }: { task: Task }) => { now.draft = useTaskDraft(task); return null; };
  const form = await open();
  const task = (over: Partial<Task>) => ({ id: "T-0009", title: "Mine", status: "todo", owner: "me", body: "", updated: "2026-12-01T08:00:00.000Z", ...over }) as Task;
  await form.draw(React.createElement(Form, { task: task({}) }));
  await act(() => now.draft.set("notes", "One line.\n"));
  await act(() => now.draft.set("labels", "bank,refund"));
  await act(() => now.draft.save());
  const sent = waiting("/api/tasks/T-0009");
  assert.deepEqual([sent.body.body, sent.body.labels], ["One line.\n", ["bank", "refund"]]);
  await act(() => now.draft.set("notes", "One line.\nAnd a second."));
  await act(() => now.draft.set("labels", "bank,refund,urgent"));
  // The file keeps the notes without the line break, and the page shows the labels with a space between them.
  const saved = task({ body: "One line.\n", labels: ["bank", "refund"], updated: "2026-12-01T08:00:01.000Z" });
  await sent.answer(saved);
  await form.draw(React.createElement(Form, { task: saved }));
  assert.deepEqual([now.draft.bar.state, now.draft.moved], ["dirty", []]);
  await act(() => now.draft.save());
  const next = waiting("/api/tasks/T-0009");
  assert.deepEqual([next.body.body, next.body.labels], ["One line.\nAnd a second.", ["bank", "refund", "urgent"]]);
  await next.answer(task({ body: "One line.\nAnd a second.\n", labels: ["bank", "refund", "urgent"], updated: "2026-12-01T08:00:02.000Z" }));
});

test("what is typed about a note stays with it, and so does the answer", async () => {
  const { React, open, ToastHost } = await parts;
  const { NOTE } = await import("@/components/inbox/NotePanel");
  const { RecordContext } = await import("@/components/page/record-context");
  const { asCleanHtml } = await import("@dodd/ui");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  Object.assign(page, { matchMedia: globalThis.matchMedia });
  const footer = document.body.appendChild(document.createElement("div"));
  const form = await open();
  const toasts = await open();
  await toasts.draw(React.createElement(ToastHost));
  let left = 0;
  const show = (name: string, over: Record<string, unknown> = {}, gone = false) => {
    const note = { id: `inbox/${name}.md`, file: `inbox/${name}.md`, status: "waiting", title: `Note ${name}`, text: `Text ${name}`, body: `Text ${name}`, html: asCleanHtml(`<p>Text ${name}</p>`), when: "2026-12-12T09:12:00Z", captured: "2026-12-12T09:12:00Z", became: [], projects: [], partial: [], counts: {}, asOf: "2026-12-15T10:00:00Z", ...over };
    const record = { id: note.id, title: note.title, param: "note", read: async () => {}, current: !gone, gone, trashed: false, leave: () => { left++; }, footer };
    return form.draw(React.createElement(PathnameContext.Provider, { value: "/inbox" }, React.createElement(SearchParamsContext.Provider, { value: new URLSearchParams() as never }, React.createElement(RecordContext.Provider, { value: record }, NOTE.sections(note as never, { level: 3 })))));
  };
  const value = (name: string) => field(name)?.value;
  const text = () => form.place.textContent!;

  await show("a");
  await type("Title", "A better title");
  await type("Reason", "Because");
  await show("b");
  assert.deepEqual([value("Title"), value("Reason")], ["Note b", ""], "another note");
  await show("a", { captured: "2026-12-13T09:12:00Z" });
  assert.deepEqual([value("Title"), value("Reason")], ["Note a", ""], "a later note with the same name");
  await show("a");
  assert.deepEqual([value("Title"), value("Reason")], ["A better title", "Because"], "back again");

  // The answer comes when another note is open.
  await press("Create");
  const a = waiting("/api/inbox/triage");
  assert.deepEqual(a.body, { noteId: "inbox/a.md", tasks: [{ title: "A better title" }] });
  await show("b");
  await a.answer({ tasks: [{ id: "T-0100", title: "A better title" }] });
  assert.doesNotMatch(text(), /T-0100|better/);
  assert.match(document.body.textContent!, /“Note a” became a task/);
  await press("Open");
  assert.deepEqual(went, ["/tasks?task=T-0100"]);
  assert.equal(value("Title"), "Note b");
  await press("Create");
  await waiting("/api/inbox/triage").answer({ error: "The file is locked" }, 500);
  assert.match(text(), /Could not create it: The file is locked/);

  // It was made, but the note could not be taken out: both are said, and what is typed stays for the next try.
  await type("Title", "Title for b");
  await press("Create");
  await waiting("/api/inbox/triage").answer({ tasks: [{ id: "T-0101", title: "Title for b" }], warning: "The note is still in the Inbox, because it could not be moved (EPERM)." });
  assert.match(document.body.textContent!, /“Note b” became a task\. The note is still in the Inbox, because it could not be moved \(EPERM\)/);
  assert.equal(value("Title"), "Title for b");

  // Somebody else made a task of the note a moment before: this title is in no task, so it stays.
  await type("Title", "Mine for b");
  await press("Create");
  await waiting("/api/inbox/triage").answer({ tasks: [{ id: "T-0102", title: "Theirs" }], repeated: true });
  assert.match(document.body.textContent!, /“Note b” had already become a task\. Nothing was created again, and your title is not in it\./);
  assert.equal(value("Title"), "Mine for b");
  await show("b", { status: "processed", became: [{ id: "T-0102", title: "Theirs", gone: false }] });
  assert.match(text(), /Typed and not saved[\s\S]*Mine for b/);
  await show("b");

  // The note goes away while something is typed about it: the words can be copied, and nothing is offered.
  await type("Title", "Half a senten");
  await show("b", {}, true);
  assert.match(text(), /Typed and not saved[\s\S]*Half a senten/);
  assert.deepEqual([Boolean(button("Create")), Boolean(button("Archive")), Boolean(button("Delete"))], [false, false, false]);
  await press("Discard");
  await press("Discard");
  assert.doesNotMatch(text(), /Typed and not saved/);
  assert.equal(page.localStorage.length, 1, "only the reason typed at the first note is left");

  // The text of a note: Create and Archive wait until it is saved, over what was seen and nothing newer.
  await show("c");
  await press("Edit");
  await type("Text of the note", "Text c, longer");
  await press("Create");
  assert.equal(asked.length, 0, "Create would leave the new text behind");
  await press("Save");
  await waiting("/api/inbox/note").answer({ id: "inbox/c.md", name: "c", title: "Note c", fields: { title: "Note c" }, body: "Written by an agent meanwhile", mtime: 5 });
  assert.match(footer.textContent!, /it was changed elsewhere/);
  assert.equal(value("Text of the note"), "Text c, longer");
  await show("c", { body: "Written by an agent meanwhile" });
  assert.match(footer.textContent!, /The text of the note is now “Written by an agent meanwhile”/);
  const saw = () => /The text as it is saved now[\s\S]*Written by an agent meanwhile/.test(text());
  assert.deepEqual([saw(), text().split("Choose a text first").length > 1, Boolean(button("Discard mine")), Boolean(button("Save"))], [true, true, true, false]);
  await press("Keep mine");
  assert.deepEqual([saw(), value("Text of the note"), /Saving replaces the text of the note/.test(footer.textContent!)], [true, "Text c, longer", true], "both texts stay until it is saved");
  await press("Save");
  await waiting("/api/inbox/note").answer({ id: "inbox/c.md", name: "c", title: "Note c", fields: { title: "Note c" }, body: "Written by an agent meanwhile", mtime: 7 });
  const saved = waiting("/api/inbox/note");
  assert.deepEqual(saved.body, { id: "inbox/c.md", ifMtime: 7, body: "Text c, longer" });
  await saved.answer({ id: "inbox/c.md", name: "c", title: "Note c", fields: { title: "Note c" }, body: "Text c, longer", mtime: 9, notRelinked: ["missions/x/README.md"] });
  assert.match(document.body.textContent!, /“Note c” is saved, but a link to it could not be changed in missions\/x\/README\.md/);
  await show("c", { body: "Text c, longer", text: "Text c, longer" });
  assert.ok(!field("Text of the note"), "saved, and read again");

  // Archive, and back again with one press.
  await press("Archive");
  await waiting("/api/inbox/archive").answer({ archivedAs: "inbox/triaged/2026-12/c.md" });
  assert.equal(left, 1, "the panel closes");
  await show("b");
  await press("Undo");
  const back = waiting("/api/inbox/restore");
  assert.deepEqual(back.body, { id: "inbox/triaged/2026-12/c.md" });
  await back.answer({ error: "The file is locked" }, 500);
  assert.match(document.body.textContent!, /The file is locked/);
  await press("Retry");
  const once = waiting("/api/inbox/restore");
  assert.deepEqual(once.body, back.body, "Retry asks for the same");
  await once.answer({ restored: "inbox/c.md" });
  assert.match(document.body.textContent!, /“Note c” is back in the Inbox/);
});

test("an Inbound record that Undo could not bring back is asked for once more by Retry", async () => {
  const { React, open, ToastHost } = await parts;
  const { RECORD } = await import("@/components/inbound/InboundRecordPanel");
  const { RecordContext } = await import("@/components/page/record-context");
  const row = { id: "github:o/r#1", source: "github", sourceLabel: "GitHub", key: "o/r#1", title: "Repair the gate", time: null, repository: null, project: null, state: "open", decision: null, url: null, activityAt: "2026-12-12T09:12:00Z", archivable: true, detail: {}, task: null, tasksUnread: null };
  const form = await open(), footer = document.body.appendChild(document.createElement("div"));
  const record = { id: row.id, title: row.title, param: "record", read: async () => {}, current: true, gone: false, trashed: false, leave: () => {}, footer };
  await form.draw(React.createElement(React.Fragment, null, React.createElement(ToastHost), React.createElement(RecordContext.Provider, { value: record }, RECORD.sections(row as never, { level: 3 }))));
  const previous = { archivedAt: "2026-12-01T00:00:00Z", activityAt: null };
  await press("Archive in Dodd");
  await waiting("/api/inbound/archive").answer({ previous });
  await press("Undo");
  const back = waiting("/api/inbound/archive");
  assert.deepEqual([back.body.archived, back.body.previous], [false, previous]);
  await back.answer({ error: "The file is locked" }, 500);
  assert.match(document.body.textContent!, /“Repair the gate” is still archived: The file is locked/);
  await press("Retry");
  const again = waiting("/api/inbound/archive");
  assert.deepEqual(again.body, back.body, "for the same");
  await again.answer({ previous: null });
  assert.ok(!button("Retry"));
  footer.remove();
});

/** Everything this browser keeps of what was typed. */
const stored = () => Object.keys(page.localStorage).map((key) => page.localStorage.getItem(key)).join(" ");
const dialogText = () => [...document.querySelectorAll(".app-dialog")].map((one) => one.textContent).join(" ");
const captureBox = () => document.getElementById("capture-text") as HTMLTextAreaElement | null;
const dialogSays = () => document.getElementById("capture")?.textContent ?? "";
const pageSays = () => document.body.textContent!;
const note = (text: string) => ({ id: "inbox/a.md", title: text, text, captured: new Date().toISOString() });

/** Opens Capture again, as the header's button does. */
let reopen: () => Promise<unknown>;
/** Capture, open. */
async function capture() {
  const { React, act, open } = await parts;
  const { ShellUIProvider, useShellUI } = await import("@/components/shell/shell-context");
  const { CaptureModal } = await import("@/components/shell/CaptureModal");
  const { ToastHost } = await import("@/components/shell/ToastHost");
  let shell!: ReturnType<typeof useShellUI>;
  const Opener = () => { shell = useShellUI(); return null; };
  const form = await open();
  await form.draw(React.createElement(ShellUIProvider, null, React.createElement(Opener), React.createElement(CaptureModal), React.createElement(ToastHost)));
  reopen = async () => act(() => shell.openCapture());
  await reopen();
}
async function typeNote(text: string) {
  const { act } = await parts, box = captureBox();
  assert.ok(box, "the box is there");
  await act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** A note typed and sent: the request that waits for its answer. */
async function send(text: string) {
  await typeNote(text);
  await press("Save");
  return waiting("/api/inbox");
}
const nothingSent = () => assert.ok(!asked.some((one) => one.url === "/api/inbox"), "nothing more goes out");

test("a note is kept until the answer says it is saved; then the box is empty and a toast leads to it", async () => {
  await capture();
  const post = await send("Buy oats.");
  assert.match(stored(), /Buy oats\./, "kept in the browser while it is on its way");
  assert.deepEqual([captureBox()!.value, captureBox()!.readOnly], ["Buy oats.", true]);
  await post.answer({ id: "inbox/a.md", title: "Buy oats." }, 201);
  assert.ok(captureBox() === null, "the dialog closes");
  assert.match(pageSays(), /Saved to Inbox/);
  assert.doesNotMatch(stored(), /oats/);
  await press("Open");
  assert.deepEqual(went, ["/inbox?note=inbox%2Fa.md"]);
});

test("an empty box sends nothing and says why", async () => {
  await capture();
  await press("Save");
  assert.match(dialogSays(), /Write something first\./);
  nothingSent();
});

test("a note that a reload has cut off is looked for in the Inbox, and is still typed text if it is not there", async () => {
  // What the page that sent it has left behind.
  page.localStorage.setItem("dodd.typed:capture", JSON.stringify({ text: "Buy oats." }));
  page.localStorage.setItem("dodd.typed:capture-out", JSON.stringify({ text: "Buy oats.", tab: "gone", since: Date.now() - 120_000 }));
  await capture();
  await waiting("/api/inbox").answer({ notes: [], skipped: [] });
  assert.equal(captureBox()!.value, "Buy oats.");
  assert.match(dialogSays(), /not among the waiting notes/);
});

test("a note of which only the answer was lost counts as saved and is not offered again", async () => {
  await capture();
  await (await send("Errand: buy oats")).drop();
  await waiting("/api/inbox").answer({ notes: [{ ...note("Errand: buy oats"), title: "Errand" }], skipped: [] });
  assert.ok(captureBox() === null, "the dialog is closed");
  assert.match(pageSays(), /Saved to Inbox/);
  assert.doesNotMatch(stored(), /oats/);
  nothingSent();
});

test("an answer without the note's id is not called saved: the Inbox is asked", async () => {
  await capture();
  await (await send("Buy oats.")).answer({}, 200);
  await waiting("/api/inbox").answer({ notes: [], skipped: [] });
  assert.equal(captureBox()!.value, "Buy oats.");
  assert.match(dialogSays(), /not among the waiting notes/);
  assert.doesNotMatch(pageSays(), /Saved to Inbox ·/);
});

test("while the Inbox can't be read, it says that it isn't known, and looks again before anything is sent", async () => {
  await capture();
  await (await send("Buy oats.")).drop();
  await waiting("/api/inbox").answer({ error: "no" }, 503);
  assert.equal(captureBox()!.value, "Buy oats.");
  assert.match(dialogSays(), /isn't known/);
  await typeNote("Buy oats. And milk.");
  await press("Save");
  const look = waiting("/api/inbox");
  assert.deepEqual(look.body, {}, "it looks first, and sends nothing");
  await look.answer({ notes: [], skipped: [] });
  const post = waiting("/api/inbox");
  assert.equal(post.body.text, "Buy oats. And milk.");
  await post.answer({ id: "inbox/a.md", title: "Buy oats." }, 201);
  assert.ok(captureBox() === null, "the dialog is closed");
});

test("more words than the note that turns out to be saved are not called saved, and wait for another Save", async () => {
  await capture();
  await (await send("Buy oats.")).drop();
  await waiting("/api/inbox").answer({ error: "no" }, 503);
  await typeNote("Buy oats. And milk.");
  await press("Save");
  await waiting("/api/inbox").answer({ notes: [note("Buy oats.")], skipped: [] });
  assert.equal(captureBox()!.value, "Buy oats. And milk.", "the dialog stays, with the words");
  assert.match(dialogSays(), /The earlier note is saved\. The text here is not saved yet/);
  nothingSent();
  await press("Save");
  const post = waiting("/api/inbox");
  assert.equal(post.body.text, "Buy oats. And milk.");
  await post.answer({ id: "inbox/b.md", title: "Buy oats. And milk." }, 201);
  assert.ok(captureBox() === null, "the dialog is closed");
});

test("a note that nothing else keeps comes back into the box when the Inbox does not have it", async () => {
  page.localStorage.setItem("dodd.typed:capture-out", JSON.stringify({ text: "Buy oats.", tab: "gone", since: Date.now() - 120_000 }));
  await capture();
  await waiting("/api/inbox").answer({ notes: [], skipped: [] });
  assert.equal(captureBox()!.value, "Buy oats.");
  assert.match(dialogSays(), /Your text is still here/);
});

test("a note that turns out to be saved is not sent a second time", async () => {
  await capture();
  await (await send("Buy oats.")).drop();
  await waiting("/api/inbox").answer({ error: "no" }, 503);
  await press("Save");
  await waiting("/api/inbox").answer({ notes: [note("Buy oats.")], skipped: [] });
  assert.ok(captureBox() === null, "the dialog is closed");
  nothingSent();
});

test("a note that the server refuses stays in the box, with the reason", async () => {
  await capture();
  await (await send("Buy oats.")).answer({ error: "note is too long" }, 400);
  assert.equal(captureBox()!.value, "Buy oats.");
  assert.match(dialogSays(), /note is too long\. Your text is still here\./);
  nothingSent();
});

test("an answer without words says that the note could not be saved", async () => {
  await capture();
  await (await send("Buy oats.")).answer({}, 413);
  assert.equal(captureBox()!.value, "Buy oats.");
  assert.match(dialogSays(), /The dashboard could not save the note: it answered with an error \(413\)\. Your text is still here\./);
  nothingSent();
});

test("a failure that comes after the dialog was closed is said in a toast, and the text is kept", async () => {
  const { act } = await parts;
  await capture();
  const post = await send("Buy oats.");
  await act(() => document.querySelector<HTMLButtonElement>("#capture [data-part=actions] button")!.click());
  assert.ok(captureBox() === null, "the dialog is closed");
  await post.answer({ error: "note is too long" }, 400);
  assert.match(pageSays(), /Capture: note is too long\./);
  await reopen();
  assert.equal(captureBox()!.value, "Buy oats.");
});

test("a note that is never answered is looked for after a while, and the text can be sent again", async (t) => {
  const { act } = await parts;
  const over: (() => void)[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const stop = new AbortController();
    if (ms > 15_000) over.push(() => stop.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
    return stop.signal;
  });
  await capture();
  await send("Buy oats.");
  assert.equal(over.length, 1, "the note has a time limit");
  await act(async () => { over[0]!(); await new Promise((r) => setTimeout(r, 5)); });
  await waiting("/api/inbox").answer({ notes: [], skipped: [] });
  assert.equal(captureBox()!.readOnly, false);
  assert.match(dialogSays(), /No answer came\. It is not among the waiting notes/);
  assert.equal(captureBox()!.value, "Buy oats.");
});

test("why a note could not be written is said also while the Inbox can't be read", async () => {
  await capture();
  await (await send("Buy oats.")).answer({ error: "The Inbox folder is full." }, 500);
  await waiting("/api/inbox").answer({ error: "no" }, 503);
  assert.match(dialogSays(), /The Inbox folder is full\. It isn't known whether the note was saved/);
});

test("the reason is said also when the Inbox gives no answer at all", async () => {
  await capture();
  await (await send("Buy oats.")).answer({ error: "The Inbox folder is full." }, 500);
  await waiting("/api/inbox").drop();
  assert.match(dialogSays(), /The Inbox folder is full\. It isn't known whether the note was saved\. Dodd isn't answering/);
});

test("a dashboard that was slow and then is gone is not called slow any more", async () => {
  const { askDashboard } = await import("@/components/page/page-asks");
  const { notAnswering } = await import("@/components/page/away");
  const health = askDashboard();
  await asked.at(-1)!.late();
  assert.equal(await health, "away");
  assert.equal(notAnswering(false), "Dodd is slow to answer.");
  await capture();
  await (await send("Buy oats.")).drop();
  await waiting("/api/inbox").drop();
  assert.match(dialogSays(), /Dodd isn't answering\./);
});

for (const [what, left] of [["is still on its way", { text: "Buy oats.", tab: "another", since: 5 }], ["was saved", null]] as const) {
  test(`a note that another window sent while this one looked for an earlier one, and that ${what}, is not sent twice`, async () => {
    const { act } = await parts;
    await capture();
    await (await send("Buy oats.")).drop();
    await waiting("/api/inbox").answer({ error: "no" }, 503);
    await press("Save");
    const look = waiting("/api/inbox");
    await act(() => {
      if (left) page.localStorage.setItem("dodd.typed:capture-out", JSON.stringify(left));
      else page.localStorage.removeItem("dodd.typed:capture-out");
      page.dispatchEvent(new page.Event("storage"));
    });
    await look.answer({ notes: [], skipped: [] });
    nothingSent();
    assert.match(dialogSays(), /Another window has just sent a note/);
    assert.equal(page.localStorage.getItem("dodd.typed:capture-out"), left && JSON.stringify(left), "its mark stays");
  });
}

test("a late answer leaves the mark of another window's newer note alone", async () => {
  const { act } = await parts;
  const newer = JSON.stringify({ text: "Call Ann.", tab: "another", since: Date.now() });
  await capture();
  const post = await send("Buy oats.");
  await act(() => {
    page.localStorage.setItem("dodd.typed:capture-out", newer);
    page.dispatchEvent(new page.Event("storage"));
  });
  await post.answer({ id: "inbox/a.md", title: "Buy oats." }, 201);
  assert.equal(page.localStorage.getItem("dodd.typed:capture-out"), newer);
});

test("an earlier note that is found saved while the dialog opens doesn't close it", async () => {
  page.localStorage.setItem("dodd.typed:capture", JSON.stringify({ text: "Buy oats." }));
  page.localStorage.setItem("dodd.typed:capture-out", JSON.stringify({ text: "Buy oats.", tab: "gone", since: Date.now() - 120_000 }));
  await capture();
  await waiting("/api/inbox").answer({ notes: [note("Buy oats.")], skipped: [] });
  assert.equal(captureBox()!.value, "", "the box is free for the next one");
  assert.equal(document.querySelector("#capture [role=status]")!.textContent, "Note: The earlier note is saved.");
});

test("Feedback opened again has nothing of the last opening from its first drawing on", async () => {
  const { React, open, act } = await parts;
  const { FeedbackDialog } = await import("@/components/shell/FeedbackDialog");
  const { recentErrors, recordError } = await import("@/lib/page-errors");
  const form = await open(), drawn: string[] = [];
  /** What stands there as soon as it is drawn, before any effect. */
  const Look = () => { React.useLayoutEffect(() => { drawn.push([document.querySelector(".dodd-feedback")?.textContent, ...[...document.querySelectorAll("textarea")].map((e) => e.value)].join("\n")); }); return null; };
  const show = (from: string | null) => form.draw(React.createElement(React.Fragment, null, React.createElement(FeedbackDialog, { from, nav: [], onClose: () => {} }), React.createElement(Look)));
  await show("/tasks");
  await type("What happened", "The list is empty.");
  await press("Cancel");
  assert.match(document.body.textContent!, /Discard what you typed\?/);
  await show(null);
  await act(() => recordError(new Error("made up")));
  drawn.length = 0;
  await show("/tasks");
  assert.match(drawn[0]!, /What happened/);
  assert.doesNotMatch(drawn[0]!, /Discard what you typed/);
  assert.ok(drawn[0]!.includes(recentErrors().at(-1)!), "and the errors of the page since then are in its details");
});

test("a page keeps the name of its tab to itself, so that a tab duplicated from it is another one", async () => {
  await import("@/lib/typed-text");
  page.dispatchEvent(new page.Event("pageshow"));
  assert.equal(page.sessionStorage.getItem("dodd.tab"), null, "a duplicate made now finds no name");
  page.dispatchEvent(new page.Event("pagehide"));
  assert.ok(page.sessionStorage.getItem("dodd.tab"), "a reload finds it");
  page.dispatchEvent(new page.Event("pageshow"));
});

/** The comments of a task in the frame of a record, read by the same hook as on the pages. */
async function taskComments() {
  const { React, open } = await parts;
  const { useRecord } = await import("@/components/page/use-record");
  const { RecordFrame } = await import("@/components/page/RecordPanel");
  const { TaskComments } = await import("@/components/tasks/task/TaskComments");
  const kind = {
    noun: "task", from: "/api/tasks/record", all: { href: "/tasks", label: "All tasks" }, of: () => "", header: () => ({ title: "Pay" }),
    sections: (record: never, at: { level: 2 | 3 }) => React.createElement(TaskComments, { record, ...at }),
  };
  const Frame = () => React.createElement(RecordFrame, { kind: kind as never, id: "T-0001", read: useRecord(kind.from, "T-0001") as never });
  const form = await open();
  await form.draw(React.createElement(Frame));
  return form;
}
const readTask = (...words: string[]) => ({
  task: { id: "T-0001", title: "Pay" }, partial: [], counts: {}, asOf: new Date().toISOString(),
  comments: words.map((text, i) => ({ id: `c${i}`, text, html: `<p>${text}</p>`, at: new Date().toISOString(), author: { kind: "me", name: "Me" } })),
});
const onItsWay = () => document.querySelector("[data-part=out]");
/** The button holds both of its labels, for its width, so it is found by its place. */
const pressComment = async () => { const { act } = await parts; await act(() => document.querySelector<HTMLButtonElement>(".dodd-task-form button")!.click()); };
/** A comment whose answer is lost, and the read after it fails, too. */
async function unknownComment() {
  await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  await type("Add a comment", "Paid on Friday.");
  await pressComment();
  await waiting("/api/tasks/T-0001/comments").drop();
  await waiting("/api/tasks/record").answer({ error: "no" }, 503);
}

test("a comment is not put back as unsaved from a list that was read before it was sent", async () => {
  await unknownComment();
  assert.equal(field("Add a comment")!.value, "");
  assert.match(onItsWay()!.textContent!, /Not known if it was saved.*Paid on Friday\./);
  assert.doesNotMatch(onItsWay()!.textContent!, /Sending…/);
  assert.equal(document.querySelector(".dodd-task-form button")!.getAttribute("aria-busy"), null, "nothing is shown as running");
  assert.doesNotMatch(document.body.textContent!, /Your text is in the field again/);
  // The button reads the task again, and only then is it decided: here it was saved.
  await pressComment();
  await waiting("/api/tasks/record").answer(readTask("Paid on Friday."));
  assert.equal(field("Add a comment")!.value, "");
  assert.ok(onItsWay() === null, "nothing is on its way");
  assert.equal(document.querySelectorAll(".dodd-task-comments > li").length, 1);
  assert.doesNotMatch(stored(), /Paid/);
});

test("a comment that the next good reading does not have is typed text again", async () => {
  await unknownComment();
  await pressComment();
  await waiting("/api/tasks/record").answer(readTask());
  assert.equal(field("Add a comment")!.value, "Paid on Friday.");
  assert.ok(onItsWay() === null, "nothing is on its way");
  assert.match(document.body.textContent!, /Your text is in the field again/);
});

test("another tab does not decide from the list it had when the wait ran out, however new", async () => {
  // Sent a moment less than a minute ago from another tab. The list here was read after the sender's, and before the comment was written.
  page.localStorage.setItem("dodd.typed:comment-out:T-0001", JSON.stringify({ text: "Paid on Friday.", tab: "other", since: Date.now() - 59_700, seen: new Date(Date.now() - 60_000).toISOString() }));
  const { act } = await parts;
  await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  await act(() => new Promise((r) => setTimeout(r, 450)));
  assert.equal(field("Add a comment")!.value, "");
  await waiting("/api/tasks/record").answer(readTask("Paid on Friday."));
  assert.equal(field("Add a comment")!.value, "");
  assert.ok(onItsWay() === null, "nothing is on its way");
});

test("a task closed and opened again while a comment is on its way is not decided by a reading from before the answer was lost", async () => {
  const first = await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  await type("Add a comment", "Paid on Friday.");
  await pressComment();
  const post = waiting("/api/tasks/T-0001/comments");
  await first.leave();
  await taskComments();
  await waiting("/api/tasks/record").answer(readTask()); // before it was written
  await post.drop();
  await type("Add a comment", "And more.");
  assert.equal(field("Add a comment")!.value, "And more.");
  await (await soonAsked("/api/tasks/record")).answer(readTask("Paid on Friday."));
  assert.equal(field("Add a comment")!.value, "And more.");
  assert.ok(onItsWay() === null, "nothing is on its way");
});

test("a task opened again reads for itself when the answer is lost, with nothing pressed or typed", async () => {
  const first = await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  await type("Add a comment", "Paid on Friday.");
  await pressComment();
  const post = waiting("/api/tasks/T-0001/comments");
  await first.leave();
  const second = await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  await post.drop();
  await (await soonAsked("/api/tasks/record")).answer(readTask());
  assert.equal(field("Add a comment")!.value, "Paid on Friday.");
  assert.ok(onItsWay() === null, "nothing is on its way");
  // It says so, also when the task is opened once more, until the text is sent or deleted.
  const said = /Not saved\. Your text is in the field again/;
  assert.match(document.body.textContent!, said);
  await second.leave();
  await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  assert.match(document.body.textContent!, said);
  await type("Add a comment", "");
  await type("Add a comment", "Another one.");
  assert.doesNotMatch(document.body.textContent!, said);
});

test("an older comment with the same words, unread when this one was sent, doesn't count as this one", async () => {
  const older = readTask("Paid on Friday.");
  await new Promise((r) => setTimeout(r, 5));
  await taskComments();
  await waiting("/api/tasks/record").answer({ ...readTask(), comments: null });
  await type("Add a comment", "Paid on Friday.");
  await pressComment();
  await waiting("/api/tasks/T-0001/comments").drop();
  await waiting("/api/tasks/record").answer({ ...older, asOf: new Date().toISOString() });
  assert.equal(field("Add a comment")!.value, "Paid on Friday.");
  assert.match(document.body.textContent!, /Your text is in the field again/);
});

test("a task closed while a comment is on its way says that it isn't known whether it was saved, and where to look", async () => {
  const { React, open, ToastHost } = await parts;
  await (await open()).draw(React.createElement(ToastHost));
  const form = await taskComments();
  await waiting("/api/tasks/record").answer(readTask());
  await type("Add a comment", "Paid on Friday.");
  await pressComment();
  await form.leave();
  await waiting("/api/tasks/T-0001/comments").drop();
  assert.match(document.body.textContent!, /isn’t known whether your comment was saved.*comments of “Pay”/);
  assert.doesNotMatch(document.body.textContent!, /was not saved/);
});
