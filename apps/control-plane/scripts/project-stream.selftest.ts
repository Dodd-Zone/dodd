// Self-test: the page of a project opens its event stream when its facts are there. The stream begins with the time of the last
// change, and without the time of its own reading the page would take that for news and read itself a second time.
// Run: node --import tsx scripts/project-stream.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
const { window: page } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:4000/projects/ATLAS", pretendToBeVisual: true });
for (const name of ["document", "location", "history", "localStorage", "sessionStorage", "navigator", "Node", "Element", "HTMLElement", "Event", "CustomEvent", "MutationObserver"]) {
  Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
}
class Unseen { observe() {} unobserve() {} disconnect() {} }
const media = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
Object.assign(page, { ResizeObserver: Unseen, IntersectionObserver: Unseen, matchMedia: media });
Object.assign(globalThis, {
  window: page, self: page, getComputedStyle: page.getComputedStyle.bind(page), requestAnimationFrame: page.requestAnimationFrame.bind(page), cancelAnimationFrame: page.cancelAnimationFrame.bind(page),
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), ResizeObserver: Unseen, IntersectionObserver: Unseen, matchMedia: media, IS_REACT_ACT_ENVIRONMENT: true,
});

const held = new Set<Stream>();
class Stream {
  onmessage?: (message: { data: string }) => void; onerror?: () => void; onopen?: () => void;
  constructor(readonly url: string) { held.add(this); }
  close() { held.delete(this); }
}
Object.assign(globalThis, { EventSource: Stream });
globalThis.fetch = (async () => Response.json({ buildId: null, roles: { web: { dev: true } } })) as typeof fetch;

test("nothing changed: the page is not read again, however late its facts come", async () => {
  const React = await import("react");
  Object.assign(globalThis, { React });
  const { createRoot } = await import("react-dom/client");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext, PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { ProjectPage } = await import("../components/projects/ProjectPage");
  const act = (go: () => unknown) => React.act(async () => { await go(); });

  const read = Date.now(), lastChange = read - 60 * 60_000;
  let reads = 0, arrive!: (view: unknown) => void;
  const router = { push() {}, replace() {}, refresh() { reads++; }, back() {}, forward() {}, prefetch() {} };
  const facts = new Promise((resolve) => { arrive = resolve; }), never = new Promise(() => {});
  const props = { project: { key: "ATLAS", name: "Atlas" }, branding: { vars: {}, hasLogo: false }, tabs: [{ id: "overview", name: "Overview" }], open: "overview", ownEvents: false, notices: [], facts, figures: never, ties: never, children: null };
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const provide = (Context: { Provider: unknown }, value: unknown, child: React.ReactNode) => React.createElement(Context.Provider as never, { value } as never, child);
  await act(() => root.render(provide(AppRouterContext, router, provide(PathnameContext, "/projects/ATLAS", provide(SearchParamsContext, new URLSearchParams(), React.createElement(ProjectPage as never, props as never))))));
  const begins = async () => {
    await act(() => { for (const stream of held) { stream.onopen?.(); stream.onmessage?.({ data: String(lastChange) }); } });
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  };
  try {
    await begins();
    await act(() => arrive({ state: "Active", lastActivity: null, missions: 0, lostMissions: 0, repos: [], partial: [], counts: {}, asOf: new Date(read).toISOString() }));
    await begins();
    assert.deepEqual([held.size, reads], [1, 0]);
  } finally {
    await act(() => root.unmount());
  }
});
