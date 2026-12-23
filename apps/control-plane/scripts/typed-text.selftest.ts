// Self-test: what is typed is never lost, and never lands on another record. The real forms in jsdom, with a browser's storage; only the
// server's answers are stood in for, and each comes when the test says so.
//   - a draft that is the same as what is stored by now is over: it doesn't come back as a conflict later;
//   - the owner's own save is no change from elsewhere, also where the file keeps a text in another form;
//   - a proposed change stays until it is prepared, also when its page was left while it was on its way;
//   - the answer for one note is not shown at another, and a later note with the same name gets nothing that was typed about the first.
// Run: node --import tsx scripts/typed-text.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ReactNode } from "react";
import type { Task } from "@/lib/tasks-client";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/projects/ATLAS?tab=context&item=guide", pretendToBeVisual: true });
for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "MutationObserver", "Event", "CustomEvent", "KeyboardEvent", "getComputedStyle"])
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });

/** What was asked of the server and not answered yet. */
interface Asked { url: string; body: Record<string, unknown>; answer: (body: unknown, status?: number) => Promise<void> }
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
  globalThis.fetch = ((url: string, init?: RequestInit) => new Promise<Response>((done) => {
    asked.push({
      url: String(url), body: init?.body ? JSON.parse(init.body as string) : {},
      answer: (body, status = 200) => act(async () => { done(Response.json(body, { status })); await new Promise((r) => setTimeout(r, 5)); }),
    });
  })) as typeof fetch;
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

const GUIDE = { digest: "d1", text: "The guide." };
/** "Propose a change" at a source, in the page around it. */
async function proposal(now: { digest: string; text: string } | null = GUIDE) {
  const { React, act, open, ToastHost } = await parts;
  const { ProposeChange } = await import("@/components/library/ProposeChange");
  const toasts = await open();
  await toasts.draw(React.createElement(ToastHost));
  const form = await open();
  const read = (now: { digest: string; text: string } | null, sourceId = "guide") => form.draw(React.createElement(ProposeChange, { key: sourceId, project: "ATLAS", sourceId, now, instead: null, openCount: 0 }));
  await read(now);
  return { ...form, read };
}
const typed = () => [field("New text")?.value, field("Reason")?.value];

test("a proposed change is still there when its page was left while it was sent, and it failed", async () => {
  const form = await proposal();
  await press("Propose a change");
  await type("New text", "The guide, longer.");
  await type("Reason", "It was too short.");
  await press("Prepare proposal");
  await form.leave();
  await waiting("/api/knowledge-updates").answer({ error: "The store is busy." }, 503);
  assert.match(document.body.textContent!, /The store is busy\./, "somebody hears of it");
  const back = await proposal();
  assert.deepEqual(typed(), ["The guide, longer.", "It was too short."]);
  await back.read({ digest: "d9", text: "Other rules." }, "rules");
  await press("Propose a change");
  assert.deepEqual(typed(), ["Other rules.", ""], "another source has its own text");
});

test("a proposal that is ready after its page was left opens nothing, and says so", async () => {
  const form = await proposal();
  await press("Propose a change");
  await type("New text", "The guide, longer.");
  await type("Reason", "It was too short.");
  await press("Prepare proposal");
  await form.leave();
  await waiting("/api/knowledge-updates").answer({ id: "p1" });
  assert.deepEqual(went, [], "nobody is taken away from another page");
  assert.match(document.body.textContent!, /Your proposal is ready/);
  await press("Open");
  assert.deepEqual(went, ["/review/updates?project=ATLAS&proposalId=p1"]);
  await proposal();
  await press("Propose a change");
  assert.deepEqual(typed(), ["The guide.", ""], "what was sent is not typed any more");
});

test("a kept proposal is measured by the text it was begun from, and opens its review page once it is ready", async () => {
  const first = await proposal();
  await press("Propose a change");
  await type("New text", "The guide, longer.");
  await type("Reason", "It was too short.");
  await first.leave();
  const form = await proposal({ digest: "d2", text: "The guide of an agent." });
  assert.match(document.body.textContent!, /This document has changed since you began to write/);
  assert.deepEqual(typed(), ["The guide, longer.", "It was too short."]);
  await form.read(null); // it can't be read for a moment
  assert.deepEqual(typed(), ["The guide, longer.", "It was too short."]);
  await form.read(GUIDE);
  await press("Prepare proposal");
  const sent = waiting("/api/knowledge-updates");
  assert.deepEqual([sent.body.expectedDigest, sent.body.text], ["d1", "The guide, longer."]);
  await sent.answer({ id: "p2" });
  assert.deepEqual(went, ["/review/updates?project=ATLAS&proposalId=p2"]);
  assert.equal(page.localStorage.length, 0);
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
  await press("Review");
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
  await press("Undo");
  const back = waiting("/api/inbox/restore");
  assert.deepEqual(back.body, { id: "inbox/triaged/2026-12/c.md" });
  await back.answer({ restored: "inbox/c.md" });
  assert.match(document.body.textContent!, /“Note c” is back in the Inbox/);
});
