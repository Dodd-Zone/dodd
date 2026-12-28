// Self-test: a page follows its event stream only while it is seen. A browser opens six connections to one address for all its tabs
// together, so with a stream in each hidden tab the seventh request, a save too, would wait until a tab is closed.
//   - a visible page holds one stream, and none after it is left;
//   - a hidden page holds none, also one that was opened in the background;
//   - seen again, it follows its stream again and is read once, because it may have missed a change;
//   - the stream begins with the time of the last change: the page is read again only when that was after its own reading.
// Run: node --import tsx scripts/page-stream.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, test } from "node:test";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/inbox", pretendToBeVisual: true });
for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "navigator", "Node", "Element", "HTMLElement", "Event", "CustomEvent"]) {
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
}
Object.assign(globalThis, { window: page, self: page, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), IS_REACT_ACT_ENVIRONMENT: true });

/** The streams that hold a connection now. */
const held = new Set<Stream>();
class Stream {
  onmessage?: (message: { data: string }) => void; onerror?: () => void; onopen?: () => void;
  constructor(readonly url: string) { held.add(this); }
  close() { held.delete(this); }
}
Object.assign(globalThis, { EventSource: Stream });

let hidden = false;
Object.defineProperty(page.document, "hidden", { get: () => hidden });
Object.defineProperty(page.document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });

const kit = (async () => {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { usePageRefresh } = await import("../components/page/use-page-refresh");
  const act = (go: () => unknown) => React.act(async () => { await go(); });
  return { React, createRoot, AppRouterContext, SearchParamsContext, usePageRefresh, act };
})();

/** What is still open after a test that failed: its clocks would keep this process alive. */
const open = new Set<() => Promise<void>>();
afterEach(async () => { for (const leave of open) await leave(); });

/** A tab with a page that follows /api/inbox/events. `reads`: how often it was read again. */
async function tab() {
  const { React, createRoot, AppRouterContext, SearchParamsContext, usePageRefresh, act } = await kit;
  let reads = 0;
  const router = { push() {}, replace() {}, refresh() { reads++; }, back() {}, forward() {}, prefetch() {} };
  const query = new URLSearchParams();
  const Page = () => { usePageRefresh("2026-12-01T10:00:00Z", "/api/inbox/events"); return null; };
  const root = createRoot(document.createElement("div"));
  await act(() => root.render(React.createElement(AppRouterContext.Provider, { value: router as never }, React.createElement(SearchParamsContext.Provider, { value: query }, React.createElement(Page)))));
  const leave = async () => { open.delete(leave); await act(() => root.unmount()); };
  open.add(leave);
  /** React draws at the end of an act, so the wait for the reading is one of its own. Changes that come together are one reading. */
  const then = async (go: () => void) => { await act(go); await act(() => new Promise((r) => setTimeout(r, 300))); };
  return {
    leave,
    reads: () => reads,
    see: (seen: boolean) => then(() => {
      hidden = !seen;
      document.dispatchEvent(new page.Event("visibilitychange"));
    }),
    say: (time: string) => then(() => { for (const stream of held) stream.onmessage?.({ data: String(Date.parse(time)) }); }),
    connect: () => then(() => { for (const stream of held) stream.onopen?.(); }),
  };
}

// The same dashboard answers.
globalThis.fetch = (async () => Response.json({ buildId: null, roles: { web: { dev: true } } })) as typeof fetch;

test("a hidden page holds no stream, and is read once when it is seen again", async () => {
  hidden = false;
  const it = await tab();
  await it.connect();
  assert.deepEqual([held.size, it.reads()], [1, 0]);
  await it.see(false);
  assert.deepEqual([held.size, it.reads()], [0, 0], "hidden: no connection, and nothing is read");
  await it.see(true);
  await it.connect();
  assert.deepEqual([held.size, it.reads()], [1, 1], "seen again: one stream and one reading");
  await it.leave();
  assert.equal(held.size, 0);
});

test("a page that opens in the background takes no connection before it is seen", async () => {
  hidden = true;
  const it = await tab();
  assert.equal(held.size, 0);
  await it.see(true);
  await it.connect();
  assert.deepEqual([held.size, it.reads()], [1, 1], "it may be older than the last change");
  await it.see(true);
  assert.equal(held.size, 1, "never two");
  await it.leave();
  await it.see(true);
  assert.equal(held.size, 0, "a page that was left opens none");
});

test("a change after the page was read and before its stream was open is not missed", async () => {
  hidden = false;
  const it = await tab(); // read at 10:00:00
  await it.connect();
  await it.say("2026-12-01T09:59:59.999Z");
  assert.equal(it.reads(), 0, "the page knows of it");
  await it.say("2026-12-01T09:59:59.999Z");
  assert.equal(it.reads(), 1, "a later message is a change, whatever the clocks say");
  await it.leave();
  const old = await tab();
  await old.connect();
  await old.say("2026-12-01T10:00:00.300Z");
  assert.equal(old.reads(), 1, "the page is older");
  await old.leave();
});
