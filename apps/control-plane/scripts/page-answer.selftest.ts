// Self-test: the answer to a refresh is always shown, whenever its parts arrive.
//
// A page's answer comes in parts. React asks for a part that is not there yet, and starts to listen for it one
// turn later. A part that came in between woke React while it was rendering, and the React inside Next 15.5
// dropped that call: the page kept its old content until something else changed (a task set to Doing and closed,
// and its mission still said "todo"). patches/next-*.patch has React's own fix (facebook/react#36134).
//
// Everything here is Next's own code as it runs in the browser (the router with its queue and its history
// handling, the reader of the answer, React DOM), in jsdom. Only the server and the Navigation API are stood in
// for. The parts are sent when React asks, not after a time, so the order is the same in every run.
// Run: node --import tsx scripts/page-answer.selftest.ts
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import path from "node:path";

Object.assign(process.env, { NODE_ENV: "production" });

const here = createRequire(import.meta.url);
const next = (file: string) => here.resolve(`next/dist/${file}`);
// The browser build of the dashboard uses the React that Next brings, not the one in node_modules.
const OWN: Record<string, string> = {
  react: next("compiled/react"),
  "react/jsx-runtime": next("compiled/react/jsx-runtime"),
  "react-dom": next("compiled/react-dom"),
  "react-dom/client": next("compiled/react-dom/client"),
  scheduler: next("compiled/scheduler"),
  "react-server-dom-webpack/client": next("compiled/react-server-dom-webpack/client.browser"),
};
const loader = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = loader._resolveFilename;
loader._resolveFilename = function (request, ...rest) {
  return OWN[request] ?? resolve.call(this, request, ...rest);
};

const LIST = "/missions?mission=alpha";
const RECORD = "/tasks?task=T-0001";
const tree = (segment: string) => ["", { children: [segment, { children: ["__PAGE__", {}] }] }, null, null, true];

/** When the part with the task's status is sent. */
type Arrival = "with the rest" | "when React asks" | "after React listens";

void (async () => {
  const { JSDOM } = createRequire(path.resolve(import.meta.dirname, "../../../packages/view-kit/package.json"))("jsdom");
  const { window } = new JSDOM("<!doctype html><html><body></body></html>", { url: `http://127.0.0.1:4000${LIST}`, pretendToBeVisual: true });
  for (const name of ["document", "location", "history", "Node", "Element", "HTMLElement", "HTMLIFrameElement", "customElements", "MutationObserver"])
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
  Object.assign(globalThis, { window, self: window });

  // The one client component of the answer. It stands before the late part, so React renders it in the same turn
  // in which it asks for that part.
  let asked = () => {};
  const Before = () => (asked(), null);
  Object.assign(globalThis, { __webpack_require__: Object.assign(() => ({ Before }), { u: () => "" }), __next_require__: () => ({ Before }) });

  const React = here(OWN.react);
  const { createRoot } = here(OWN["react-dom/client"]);
  const { default: AppRouter } = here(next("client/components/app-router"));
  const { createMutableActionQueue, publicAppRouterInstance: router } = here(next("client/components/app-router-instance"));
  const { createInitialRouterState } = here(next("client/components/router-reducer/create-initial-router-state"));
  const { closeDetail } = await import("../lib/use-detail-param");

  const turn = () => new Promise((r) => setImmediate(r));
  // By time, not by turns: some of these wait for a real timer, and 500 turns can be over in two milliseconds.
  const until = async (what: string, done: () => boolean) => {
    for (const end = Date.now() + 10_000; Date.now() < end; ) {
      if (done()) return;
      await turn();
    }
    assert.fail(`never happened: ${what}`);
  };

  // ---- the server: every read of a page, answered by hand ----
  const reads: { path: string; send: (rows: string) => void; end: () => void }[] = [];
  globalThis.fetch = (async (url: URL | string) => {
    if (typeof url === "string") return Response.json({ buildId: null, roles: { web: { dev: true } } }); // /api/health: the same dashboard
    let out!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) });
    url.searchParams.delete("_rsc");
    reads.push({ path: url.pathname + url.search, send: (rows) => out.enqueue(new TextEncoder().encode(rows)), end: () => out.close() });
    return new Response(body, { headers: { "content-type": "text/x-component" } });
  }) as typeof fetch;

  const page = (status: unknown) => ["$", "main", null, { children: [["$", "$L2", null, {}], ["$", "$1", null, { fallback: "loading", children: status }]] }];
  const answer = (segment: string) =>
    `1:"$Sreact.suspense"\n2:I["before",[],"Before"]\n0:${JSON.stringify({ b: "", f: [[tree(segment), ["", page("$L3"), {}, null, false], null, false]], S: false })}\n`;
  const part = (status: string) => `3:["$","p",null,{"children":"${status}"}]\n`;

  // ---- the dashboard, on the list ----
  const queue = createMutableActionQueue(
    createInitialRouterState({
      navigatedAt: Date.now(),
      initialFlightData: [[tree("missions"), ["", React.createElement("main", null, React.createElement("p", null, "todo")), {}, null, false], null, false]],
      initialCanonicalUrlParts: LIST.split("/"),
      initialParallelRoutes: new Map(),
      location: window.location,
    }),
    null,
  );
  const root = window.document.body.appendChild(window.document.createElement("div"));
  const browserPush = window.history.pushState;
  createRoot(root).render(React.createElement(AppRouter, { actionQueue: queue, globalErrorState: [() => null, null], assetPrefix: "" }));
  const shown = () => root.querySelector("p")?.textContent;
  await until("the list is shown, and Next follows the browser's history", () => shown() === "todo" && window.history.pushState !== browserPush);

  // The Navigation API over jsdom's history: `finished` settles once the page was told (popstate), as in Chrome.
  const entries = [{ key: "list", url: window.location.href }, { key: "record", url: `http://127.0.0.1:4000${RECORD}` }];
  const navigation = {
    currentEntry: { index: 0, key: "list" },
    entries: () => entries,
    traverseTo: () => {
      const finished = new Promise<void>((done) => window.addEventListener("popstate", () => {
        navigation.currentEntry = { index: 0, key: "list" };
        done();
      }, { once: true }));
      window.history.back();
      return { committed: finished, finished };
    },
  };

  let now = "todo";
  /** Save a status in the open record, close it while the read after the save is still out, and answer the list's read. */
  async function saveAndClose(status: string, arrival: Arrival, back: boolean) {
    // The record opens over the list, by the browser's own history as a shallow page does.
    (window as { navigation?: unknown }).navigation = back ? navigation : undefined;
    window.history.pushState(null, "", back ? RECORD : `${LIST}&task=T-0001`);
    if (back) navigation.currentEntry = { index: 1, key: "record" };
    await until("the router is at the record", () => queue.pending === null && queue.state.canonicalUrl === (back ? RECORD : `${LIST}&task=T-0001`));

    // Any change of the page also frees an answer that got stuck, so a failed case does not spoil the next one.
    await until("the page shows the last saved status", () => shown() === now);
    const before = now;

    reads.length = 0;
    router.refresh(); // what a save does
    await until("the read after the save is out", () => reads.length === 1);
    closeDetail(router, "task", { shallow: !back });
    await until("the list is read again", () => reads.length === 2);
    assert.equal(window.location.pathname + window.location.search, LIST, "the record is closed");
    assert.equal(queue.state.canonicalUrl, LIST, "the router is at the list");
    assert.equal(reads[1].path, LIST, "and the list is what is read");
    assert.equal(shown(), before, "the old status, until the answer is here");

    const read = reads[1];
    let askedFor = 0;
    asked = () => {
      askedFor += 1;
      // Still inside React's turn: the part is read after it, and before the next one.
      if (askedFor === 1 && arrival === "when React asks") read.send(part(status));
    };
    read.send(answer("missions") + (arrival === "with the rest" ? part(status) : ""));
    await until("React renders the answer", () => askedFor > 0);
    if (arrival === "after React listens") {
      for (let i = 0; i < 20; i++) await turn();
      assert.equal(shown(), before, "the old status, until the part is here");
      read.send(part(status));
    }
    read.end();
    for (let i = 0; i < 50 && shown() !== status; i++) await turn();
    const result = shown();
    now = status;
    // The router did its work either way: what is missing, if anything, is only on the screen.
    assert.equal(queue.pending, null, "the router has taken the answer");

    // The read that closing dropped answers last, with the older status: it changes nothing.
    reads[0].send(answer("tasks") + part("older"));
    reads[0].end();
    for (let i = 0; i < 20; i++) await turn();
    assert.equal(result, status, `the part came ${arrival}: the page still shows the old status`);
    assert.equal(shown(), status, "an older answer does not replace a newer one");
    assert.equal(reads.length, 2, "the list was read once");
  }

  let failed = 0;
  let n = 0;
  for (const back of [true, false]) {
    for (const arrival of ["with the rest", "after React listens", "when React asks"] as const) {
      const name = `${back ? "closed by going back" : "closed by rewriting the address"}, the late part came ${arrival}`;
      try {
        await saveAndClose(`doing ${++n}`, arrival, back);
        console.log(`  ok  ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`  FAIL  ${name}\n        ${String((err as Error).message).split("\n")[0]}`);
      }
    }
  }
  console.log(`\npage-answer selftest: ${n - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
