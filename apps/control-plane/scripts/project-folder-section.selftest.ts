// Self-test: the folder section of a project's Settings tab, the real one in jsdom; only the server's answers are stood in for.
//   - a chosen path stays in its field after a refusal, after "the settings changed" and after no answer, with Retry;
//   - a second choice made during a save waits its turn and is sent with the newest revision;
//   - a machine file that can't be read is said also where a project has no repository;
//   - taking a folder out keeps the keyboard in the section, and a replaced folder is said to be one.
// Run: node --import tsx scripts/project-folder-section.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ProjectSettingsForm } from "@/lib/project-settings-form";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/projects/ATL?tab=settings", pretendToBeVisual: true });
for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLDialogElement", "MutationObserver", "Event", "CustomEvent", "KeyboardEvent", "getComputedStyle"])
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
page.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
Object.assign(globalThis, { matchMedia: page.matchMedia, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, requestAnimationFrame: (go: () => void) => setTimeout(go, 0), cancelAnimationFrame: clearTimeout });
// Nor a top layer: the picker's list is a popover.
Object.assign(page.HTMLElement.prototype, { scrollIntoView: () => {}, showPopover: () => {}, hidePopover: () => {} });
Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });

interface Asked { url: string; method: string; body: Record<string, unknown>; answer: (body: unknown, status?: number) => Promise<void>; drop: () => Promise<void> }
const asked: Asked[] = [];
let leave = async () => {};
beforeEach(() => { asked.length = 0; });
afterEach(() => leave());

const CLONE = "C:\\made\\up\\clone", WEB = "C:\\made\\up\\web";
const form = (over: Partial<ProjectSettingsForm> = {}, revision = "r1", dirs: string[] = []): ProjectSettingsForm => ({
  repositories: [{ name: "app", path: null, missing: true }, { name: "web", path: null, missing: true }], unread: [], local: { revision, dirs }, ...over,
} as ProjectSettingsForm);

/** Draws the section as the tab does: what a save or a reread answers is what it has from then on. */
async function open(first: ProjectSettingsForm) {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { Places } = await import("@/app/projects/[key]/tabs/settings/Places");
  const { ToastHost } = await import("@/components/shell/ToastHost");
  const act = async (go: () => unknown) => { await React.act(async () => { await go(); await new Promise((r) => setTimeout(r, 5)); }); };
  globalThis.fetch = ((url: string, init?: RequestInit) => new Promise<Response>((done, fail) => {
    asked.push({
      url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : {},
      answer: (body, status = 200) => act(() => done(Response.json(body, { status }))),
      drop: () => act(() => fail(new TypeError("Failed to fetch"))),
    });
  })) as typeof fetch;
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  function Tab() {
    const [now, setNow] = React.useState(first);
    return React.createElement(React.Fragment, null,
      React.createElement(Places, { project: { key: "ATL" } as never, form: now, onSaved: setNow }),
      React.createElement(ToastHost));
  }
  await act(() => root.render(React.createElement(Tab)));
  leave = async () => { await act(() => { root.unmount(); place.remove(); }); };

  const field = (name: string) => {
    const label = [...document.querySelectorAll("label")].find((one) => one.textContent!.startsWith(name));
    assert.ok(label, `there is a field ${name}`);
    return document.getElementById(label.htmlFor) as HTMLInputElement;
  };
  /** Types a path into a field and takes it from the list. */
  const choose = async (name: string, value: string) => {
    const at = field(name);
    await act(() => {
      at.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")!.set!.call(at, value);
      at.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const own = [...document.querySelectorAll("[role='option']")].find((one) => one.textContent!.includes(`Use “${value}”`));
    assert.ok(own, `the list offers ${value}`);
    await act(() => (own as HTMLElement).click());
  };
  /** The requests to the project's own address: the picker's listings are left waiting. */
  const sent = () => asked.filter((one) => one.url === "/api/projects/ATL/settings");
  const next = () => {
    const one = sent()[0];
    assert.ok(one, "a request was made");
    asked.splice(asked.indexOf(one), 1);
    return one;
  };
  const press = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find((one) => one.getAttribute("aria-label") === label || one.textContent!.trim().startsWith(label));
    assert.ok(button, `there is a button ${label}`);
    await act(() => button.click());
  };
  return { field, choose, sent, next, press, text: () => document.body.textContent! };
}

const APP = "Folder of app on this computer";

test("a refused path stays in its field, and Retry sends it again", async () => {
  const at = await open(form());
  await at.choose(APP, CLONE);
  const first = at.next();
  assert.equal(first.body.add, CLONE);
  await first.answer({ error: "folder: There is no folder there." }, 422);
  assert.equal(at.field(APP).value, CLONE);
  assert.match(at.text(), /There is no folder there\./);
  await at.press("Retry");
  const again = at.next();
  assert.equal(again.body.add, CLONE);
  await again.answer(form({}, "r2"));
  assert.equal(at.field(APP).value, "");
  assert.doesNotMatch(at.text(), /There is no folder there/);
});

test("after 'the settings changed' the page reads again, keeps the path and retries with the new revision", async () => {
  const at = await open(form());
  await at.choose(APP, CLONE);
  await at.next().answer({ error: "changed", reason: "changed" }, 409);
  const read = at.next();
  assert.equal(read.method, "GET");
  await read.answer(form({}, "r7"));
  assert.equal(at.field(APP).value, CLONE);
  assert.match(at.text(), /The page has read them again\./);
  assert.doesNotMatch(at.text(), /Reload it/);
  await at.press("Retry");
  assert.equal(at.next().body.revision, "r7");
});

test("without an answer the path stays, and nothing is said to be saved", async () => {
  const at = await open(form());
  await at.choose(APP, CLONE);
  await at.next().drop();
  await at.next().answer(form({}, "r3"));
  assert.equal(at.field(APP).value, CLONE);
  assert.match(at.text(), /isn't known whether the folder was changed/);
});

test("a second folder chosen during a save waits for it and goes with its revision", async () => {
  const at = await open(form());
  await at.choose(APP, CLONE);
  await at.choose("Folder of web on this computer", WEB);
  assert.equal(at.sent().length, 1, "one save at a time");
  await at.next().answer(form({}, "r2"));
  const second = at.next();
  assert.deepEqual([second.body.repo, second.body.add, second.body.revision], ["web", WEB, "r2"]);
});

test("a machine file that can't be read is said also without a repository", async () => {
  const at = await open(form({ repositories: [], local: undefined }));
  assert.match(at.text(), /machine\.yaml can't be read/);
  assert.doesNotMatch(at.text(), /No folder is set/);
});

test("taking a folder out keeps the keyboard in the section", async () => {
  const at = await open(form({ repositories: [] }, "r1", [CLONE]));
  await at.press("Take out up/clone");
  // Not assert.equal: on two page elements it writes out both whole pages when they differ, which takes gigabytes.
  assert.ok(document.activeElement === at.field("Folders of this project on this computer"), "the keyboard stays in the section");
});

test("a folder that takes the place of another one is said to do so", async () => {
  const had = [{ name: "app", path: CLONE, missing: false }];
  const at = await open(form({ repositories: had as never }));
  await at.choose(APP, WEB);
  await at.next().answer(form({ repositories: [{ ...had[0]!, path: WEB }] as never }, "r2"));
  assert.match(at.text(), /folder of app was replaced/);
});
