// Self-test: the questions and notices of the shell (components/shell/AppDialog.tsx) over the real Dialog of @dodd/ui, in jsdom.
//   - a question opens on Cancel, one that throws something away on "Keep editing", a notice on its one button;
//   - Escape, Back, the cross and a press beside it mean no, and the focus goes back to the control that asked;
//   - several wait in line, each with a focus of its own;
//   - where the address goes elsewhere, every open question is answered with no;
//   - one that comes up while somebody types opens on the dialog itself, and so does the next behind it.
// In a real browser: e2e/specs/31-page-kit-record.spec.mjs (record.draft) and 34-lessons-list.spec.mjs.
// Run: node --import tsx scripts/app-dialog.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/tasks", pretendToBeVisual: true });
for (const name of ["document", "location", "history", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLDialogElement", "MutationObserver", "Event", "KeyboardEvent", "MouseEvent", "getComputedStyle"])
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
Object.assign(globalThis, { window: page, self: page, requestAnimationFrame: (go: () => void) => setTimeout(go), cancelAnimationFrame: clearTimeout, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no top layer. As in a browser: closing gives the focus back to what had it.
const before = new WeakMap<HTMLDialogElement, HTMLElement>();
Object.assign(page.HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) { before.set(this, document.activeElement as HTMLElement); this.open = true; },
  close(this: HTMLDialogElement) { if (!this.open) return; this.open = false; before.get(this)?.focus(); },
});

const parts = (async () => {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const dialogs = await import("@/components/shell/AppDialog");
  return { React, createRoot, PathnameContext, ...dialogs, act: async (go: () => unknown) => { await React.act(async () => { await go(); await new Promise((r) => setTimeout(r, 5)); }); } };
})();

let at: (pathname: string) => Promise<void>;
let close: () => Promise<void>;
beforeEach(async () => {
  const { React: { createElement: h }, createRoot, PathnameContext, AppDialogHost, act } = await parts;
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  at = (pathname) => act(() => root.render(h(PathnameContext.Provider, { value: pathname }, h("button", { id: "asker" }, "Delete"), h("input", { id: "field" }), h(AppDialogHost))));
  close = async () => { await act(() => root.unmount()); place.remove(); };
  await at("/tasks");
});
afterEach(() => close());

const all = () => [...document.querySelectorAll("dialog")];
const dialog = () => { const [one, more] = all(); assert.ok(one && !more, "one dialog at a time"); return one; };
const title = () => dialog().querySelector("[data-part=title]")!.textContent;
const focus = () => (document.activeElement as HTMLElement).id || document.activeElement!.textContent;
const from = (id: string) => document.getElementById(id)!.focus();
/** Asks as a press on a button does, and notes the answer. */
async function ask<T>(go: () => Promise<T>): Promise<{ said?: T }> {
  const { act } = await parts, answer: { said?: T } = {};
  await act(() => { void go().then((said) => { answer.said = said; }); });
  return answer;
}
const press = async (name: string) => {
  const { act } = await parts;
  const button = [...dialog().querySelectorAll<HTMLElement>("[data-part=foot] button")].find((b) => b.textContent === name);
  assert.ok(button, `a button "${name}"`);
  await new Promise((r) => setTimeout(r, 600)); // a press right after the question appears is not one that was meant
  await act(() => button.click());
};
const ways: Record<string, () => unknown> = {
  Escape: () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
  Back: () => dialog().dispatchEvent(new Event("cancel", { cancelable: true })), // what a browser makes of it
  "the cross": () => dialog().querySelector<HTMLElement>("[data-part=head] button")!.click(),
  "a press beside it": () => dialog().querySelector<HTMLElement>("[data-part=scrim]")!.click(),
};

test("a question opens on Cancel; every way out but its button means no and gives the focus back", async () => {
  const { act, askConfirm } = await parts;
  for (const [way, go] of Object.entries(ways)) {
    from("asker");
    const answer = await ask(() => askConfirm("Two servers stop.\n\n- one\n- two", { title: "Restart Dodd?", confirmLabel: "Restart" }));
    assert.deepEqual([dialog().getAttribute("role"), title(), focus()], ["alertdialog", "Restart Dodd?", "Cancel"]);
    assert.deepEqual([...dialog().querySelectorAll("li")].map((one) => one.textContent), ["one", "two"]);
    await new Promise((r) => setTimeout(r, 600));
    await act(go);
    assert.deepEqual([answer.said, all().length, focus()], [false, 0, "asker"], way);
  }
  const answer = await ask(() => askConfirm("", { confirmLabel: "Restart" }));
  await press("Restart");
  assert.deepEqual([answer.said, focus()], [true, "asker"]);
});

test("before something typed is lost, the focus is on Keep editing; a notice has one button", async () => {
  const { askDiscard, showNotice } = await parts;
  from("asker");
  const kept = await ask(() => askDiscard("Not saved: note."));
  assert.equal(focus(), "Keep editing");
  await press("Keep editing");
  assert.equal(kept.said, false);
  const seen = await ask(() => showNotice("A job is running.", { title: "Could not restart" }).then(() => "seen"));
  assert.deepEqual([dialog().getAttribute("role"), title(), focus()], ["dialog", "Could not restart", "Close"]);
  await press("Close");
  assert.deepEqual([seen.said, focus()], ["seen", "asker"]);
});

test("several questions wait in line, and each opens on its Cancel", async () => {
  const { askConfirm } = await parts;
  from("asker");
  const first = await ask(() => askConfirm("", { title: "First?", confirmLabel: "One" }));
  const second = await ask(() => askConfirm("", { title: "Second?", confirmLabel: "Two" }));
  assert.equal(title(), "First?");
  await press("One");
  assert.deepEqual([first.said, second.said, title(), focus()], [true, undefined, "Second?", "Cancel"]);
  await press("Two");
  assert.deepEqual([second.said, all().length, focus()], [true, 0, "asker"]);
});

test("another address answers every open question with no", async () => {
  const { askConfirm, act } = await parts;
  const two = async () => [await ask(() => askConfirm("", { confirmLabel: "One" })), await ask(() => askConfirm("", { confirmLabel: "Two" }))];
  const said = (answers: { said?: boolean }[]) => answers.map((one) => one.said);
  let answers = await two();
  await at("/projects");
  assert.deepEqual([said(answers), all().length], [[false, false], 0], "another page");
  answers = await two();
  await act(() => { page.history.replaceState(null, "", "/tasks?task=T-0002"); page.dispatchEvent(new page.PopStateEvent("popstate")); });
  assert.deepEqual([said(answers), all().length], [[false, false], 0], "a step in the history to another record");
  const [stays] = await two();
  await act(() => page.dispatchEvent(new page.PopStateEvent("popstate")));
  assert.deepEqual([stays!.said, all().length], [undefined, 1], "the same address");
  await at("/tasks");
});

test("a question that comes up while somebody types opens on the dialog, and so does the next", async () => {
  const { askConfirm, act } = await parts;
  from("field");
  const first = await ask(() => askConfirm("", { title: "First?", confirmLabel: "One" }));
  const second = await ask(() => askConfirm("", { title: "Second?", confirmLabel: "Two" }));
  assert.ok(document.activeElement === dialog(), "no key meant for the field answers it");
  await act(ways.Escape!);
  assert.deepEqual([first.said, title()], [false, "Second?"]);
  assert.ok(document.activeElement === dialog(), "the focus stays on the dialog");
  await act(ways.Escape!);
  assert.deepEqual([second.said, focus()], [false, "field"]);
});
