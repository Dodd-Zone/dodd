// Self-test: the notice of paused lessons (components/review/PausedNotice.tsx), drawn without a browser. With a new lesson that the
// set leaves out, it names the two approvals that are left; with none, it says nothing more than before. After the approval
// the lesson opens with the list's filter kept, and only for a person who is still on the page (in jsdom).
// Run: node --import tsx scripts/review-steps.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReviewNotice } from "../lib/review-queue";

const notice = (waiting: { name: string; reason: string }[]): ReviewNotice => ({
  id: "lessons-paused", kind: "lesson", title: "Lessons are paused on this machine", why: "No lesson is approved here yet.", effect: "Agents get no lesson until you approve the current set.",
  state: { word: "Not approved yet", role: "warn" }, set: { remark: "The lessons as they are committed.", approve: [], waiting }, actions: [],
});

test("the paused notice names the steps that are left", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { PausedNotice } = await import("../components/review/PausedNotice");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (waiting: { name: string; reason: string }[]) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PausedNotice, { notice: notice(waiting), focusAfter: { current: null } }))).replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

  assert.match(draw([{ name: "quote-paths", reason: "isn't committed yet" }]), /Two steps are left for quote-paths: approve the current set here, then approve that lesson\. No commit is needed/);
  assert.match(draw([{ name: "a", reason: "isn't committed yet" }, { name: "b", reason: "isn't committed yet" }]), /Two steps are left for 2 new lessons: .* then approve each of them\./);
  for (const waiting of [[], [{ name: "big", reason: "isn't a valid lesson" }]]) assert.doesNotMatch(draw(waiting), /steps are left/);
});

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");

test("the lesson opens after the first step with the filter kept, and only while the person is still there", async () => {
  const React = await import("react");
  (globalThis as { React?: unknown }).React = React;
  const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/review?kind=lesson", pretendToBeVisual: true });
  for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "Node", "Element", "HTMLElement", "Event", "CustomEvent", "MutationObserver"])
    Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
  Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import("react-dom/client");
  const { PausedNotice } = await import("../components/review/PausedNotice");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const act = (go: () => unknown) => React.act(async () => { await go(); await new Promise((r) => setTimeout(r, 5)); });

  const offered = { ...notice([{ name: "quote-paths", reason: "isn't committed yet" }]), actions: [{ id: "approve-current", label: "Approve current set", effect: "Approves it.", risk: null, primary: true, needs: ["confirm"], call: { method: "POST", path: "/api/lessons", body: {} } }] } as ReviewNotice;
  for (const stays of [true, false]) {
    let answer = () => {};
    globalThis.fetch = (() => new Promise<Response>((done) => { answer = () => done(Response.json({ ok: true })); })) as typeof fetch;
    const went: string[] = [];
    const router = { refresh() {}, push: (to: string) => void went.push(to), replace() {}, back() {}, forward() {}, prefetch() {} };
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(() => root.render(h(AppRouterContext.Provider, { value: router as never }, h(PausedNotice, { notice: offered, focusAfter: { current: null } }))));
    const press = (words: string) => act(() => {
      const button = [...document.querySelectorAll("button, input[type='checkbox'], label")].find((one) => (one.textContent ?? "").trim().startsWith(words));
      assert.ok(button, `there is ${words}`);
      (button as HTMLElement).click();
    });
    await press("Look at the set");
    await press("I reviewed this set");
    await press("Approve current set");
    if (!stays) await act(() => root.unmount());
    await act(() => answer());
    assert.deepEqual(went, stays ? ["/review?kind=lesson&item=lesson%3Aquote-paths"] : [], `stays: ${stays}`);
    if (stays) await act(() => root.unmount());
    document.body.innerHTML = "";
  }
});
