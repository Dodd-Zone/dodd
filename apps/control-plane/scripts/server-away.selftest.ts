// Self-test: what the reads of a page do while the dashboard is away (components/page/page-asks.ts, away.ts), in the orders that a browser
// can't be made to follow each time:
//   - a read that Next began before the press says why nothing happens as soon as the page is asked for, and is silent before;
//   - who begins to write stays, until the answer is handed to Next, also when that read is an earlier one;
//   - an update goes on being the reason after one answer in between, for a while also where nothing follows it.
// With the real process: e2e/specs/46-server-away.spec.mjs.
// Run: node --import tsx scripts/server-away.selftest.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { mock, test } from "node:test";

type Answer = { ok: boolean; status: number; type: string; json: () => Promise<unknown> };
const answer = (status = 200, body: unknown = {}): Answer => ({ ok: status < 400, status, type: "basic", json: async () => body });
const PAGE = { rsc: "1" };
const AHEAD = { rsc: "1", "next-router-prefetch": "1" };
const TASKS = new URL("http://127.0.0.1:4000/tasks");
const AWAY = "Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.";

void (async () => {
  Object.assign(globalThis, { React: await import("react") });
  /** Each request waits here until the test answers it. */
  const open: { url: string; ends: (with_: Answer | Error) => void }[] = [];
  const stays: string[] = [];
  const location = { href: "http://127.0.0.1:4000/missions", origin: "http://127.0.0.1:4000", pathname: "/missions", search: "" };
  const page = Object.assign(new EventTarget(), {
    location,
    history: { replaceState: (_: unknown, __: string, to: string) => { stays.push(to); } },
    fetch: (input: unknown) => new Promise((done, fail) => { open.push({ url: String(input), ends: (w) => (w instanceof Error ? fail(w) : done(w)) }); }),
  });
  Object.assign(globalThis, { window: page, location, fetch: page.fetch });
  document();
  /** The messages that stand on the page. */
  const shown = new Set<{ text: string }>();
  const messages = () => [...shown].map((one) => one.text);
  const host = path.resolve(import.meta.dirname, "../components/shell/ToastHost.tsx");
  const toast = (text: string) => { const one = { text }; shown.add(one); return () => { shown.delete(one); }; };
  createRequire(import.meta.url).cache[host] = { id: host, filename: host, loaded: true, exports: { toast }, children: [], paths: [] } as unknown as NodeJS.Module;
  const { guards } = await import("../components/shell/not-saved");
  const { setWorking, workLeft, notAnswering } = await import("../components/page/away");
  const { holdPages, pagePressed, untilBack } = await import("../components/page/page-asks");
  let anew = 0;
  holdPages(async () => { anew++; });

  const turn = async () => { for (let n = 0; n < 20; n++) await null; };
  /** Ends the oldest request to that address. */
  const end = async (part: string, w: Answer | Error) => {
    await turn();
    const at = open.findIndex((r) => r.url.includes(part));
    assert.ok(at >= 0, `nothing asks for ${part}: ${open.map((r) => r.url).join()}`);
    open.splice(at, 1)[0]!.ends(w);
    await turn();
  };
  const gone = new TypeError("Failed to fetch");
  const HEALTH = answer(200, { buildId: null, roles: { web: { dev: true } } });
  const later = async () => { await turn(); mock.timers.tick(3000); await turn(); };
  const read = (headers: Record<string, string>) => {
    const seen: { answer?: unknown } = {};
    void (window.fetch("/tasks?_rsc=a", { headers }) as Promise<unknown>).then((a) => { seen.answer = a; });
    return seen;
  };
  const write = () => {
    const guard = { what: "a note", stays: () => false, freeUntil: 0 };
    guards.add(guard);
    return () => guards.delete(guard);
  };
  let visits = 0;
  const elsewhere = () => {
    location.search = `?visit=${++visits}`;
    location.href = location.origin + location.pathname + location.search;
  };
  /** The next case, at an address of its own: a press counts only where it was made. */
  const fresh = () => {
    stays.length = 0;
    elsewhere();
    assert.deepEqual([messages(), open.length], [[], 0]);
  };

  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

  await test("a read ahead is silent, and speaks once its page is asked for", async () => {
    for (const when of ["before the look", "while it is asked", "while it waits"]) {
      fresh();
      const seen = read(AHEAD);
      if (when === "before the look") pagePressed(TASKS);
      await end("/tasks", gone);
      if (when === "while it is asked") pagePressed(TASKS);
      await end("/api/health", gone);
      if (when === "while it waits") {
        assert.deepEqual(messages(), [], "nobody has asked for it");
        pagePressed(TASKS);
      }
      assert.deepEqual(messages(), [AWAY], when);
      await later();
      await end("/api/health", HEALTH);
      assert.deepEqual(messages(), []);
      await end("/tasks", answer());
      assert.ok(seen.answer, "and it opens");
      assert.deepEqual(stays, []);
    }
  });

  await test("another link, or one of an address from before, leaves it silent", async () => {
    fresh();
    pagePressed(TASKS);
    fresh();
    pagePressed(new URL("http://127.0.0.1:4000/roadmaps"));
    read(AHEAD);
    await end("/tasks", gone);
    await end("/api/health", gone);
    assert.deepEqual(messages(), []);
    await later();
    await end("/api/health", HEALTH);
    await end("/tasks", answer());
  });

  await test("who begins to write stays, whenever that is", async () => {
    for (const headers of [PAGE, AHEAD]) for (const when of ["while it waits", "while the answer is on its way", "after one read that failed"]) {
      fresh();
      const seen = read(headers);
      pagePressed(TASKS);
      await end("/tasks", gone);
      let saved: (() => void) | null = null;
      if (when !== "after one read that failed") {
        await end("/api/health", gone);
        if (when === "while it waits") saved = write();
        await later();
      }
      await end("/api/health", HEALTH);
      saved ??= write();
      if (headers === AHEAD || when !== "while it waits") await end("/tasks", answer());
      assert.deepEqual(stays, [location.href], `${when}: Next gives up the move, once`);
      assert.equal(Boolean(seen.answer), headers === AHEAD, "a read ahead is kept for the next press");
      saved();
    }
  });

  await test("after Back the page of before is given up, and only until the other one has come", async () => {
    fresh();
    const TYPED = AWAY.replace(". If", ". What you typed is still here. If");
    const saved = write();
    const back = () => (window.fetch(`${location.pathname}${location.search}&_rsc=a`, { headers: PAGE }) as Promise<unknown>).then(() => { came++; });
    let came = 0;
    page.dispatchEvent(new Event("popstate"));
    void back();
    await end("/missions", gone);
    await end("/api/health", gone);
    assert.deepEqual(messages(), [AWAY], "it promises nothing about the text");
    await later();
    await end("/api/health", answer(200, { buildId: "another", roles: { web: { dev: false } } }));
    await end("/missions", answer());
    assert.deepEqual([came, stays], [1, []], "Next gets the answer, also of another build");
    // The page is there now: what is written on it counts again.
    read(PAGE);
    await end("/tasks", gone);
    await end("/api/health", gone);
    assert.deepEqual(messages(), [TYPED]);
    await later();
    await end("/api/health", HEALTH);
    assert.deepEqual(stays, [location.href]);
    saved();
  });

  await test("the answer to a Back is given up once somebody has gone on, and the page that is there is read anew", async () => {
    for (const next of ["Forward", "Forward, and a text", "a link", "a page opened in code", "nothing", "a link of an earlier visit"]) for (const how of ["at once", "after a wait", "an error"]) {
      fresh();
      anew = 0;
      const mine = location.href;
      let came = 0;
      let saved = () => false;
      if (next === "a link of an earlier visit") pagePressed(TASKS);
      page.dispatchEvent(new Event("popstate"));
      void (window.fetch(`${location.pathname}${location.search}&_rsc=a`, { headers: PAGE }) as Promise<unknown>).then(() => { came++; }, () => { came++; });
      if (how === "after a wait") {
        await end("/missions", gone);
        await end("/api/health", gone);
      }
      if (next.startsWith("Forward")) {
        elsewhere();
        page.dispatchEvent(new Event("popstate"));
        if (next.endsWith("text")) saved = write();
      }
      if (next === "a link") pagePressed(TASKS);
      if (next === "a page opened in code") read(PAGE);
      if (how === "after a wait") {
        await later();
        await end("/api/health", HEALTH);
      }
      if (how === "an error") {
        await end("/missions", gone);
        await end("/api/health", HEALTH);
        await end("/missions", gone);
        await end("/api/health", HEALTH);
      } else await end("/missions", answer());
      if (next === "a page opened in code") await end("/tasks", answer());
      const stayed = next === "nothing" || next === "a link of an earlier visit";
      assert.deepEqual([came, anew, stays], stayed ? [1, 0, []] : [0, 1, []], `${next}, ${how}`);
      saved();
      // Back at that address, with its page there: what is written counts again.
      location.href = mine;
      saved = write();
      assert.match(notAnswering(), /What you typed is still here/);
      read(PAGE);
      await end("/tasks", gone);
      await end("/api/health", HEALTH);
      await end("/tasks", answer());
      assert.deepEqual(stays, [mine], `${next}, ${how}: and holds a link back`);
      saved();
    }
  });

  await test("a read that is answered at once is Next's, whatever is written", async () => {
    fresh();
    const saved = write();
    const seen = read(PAGE);
    await end("/tasks", answer());
    assert.ok(seen.answer);
    assert.deepEqual(stays, []);
    saved();
  });

  await test("an answer in between does not end an update", async () => {
    fresh();
    const once = async () => {
      const back = untilBack();
      await later();
      await end("/api/health", HEALTH);
      await back;
    };
    const words = "The dashboard is restarting.";
    setWorking(words, 3_600_000);
    await once();
    mock.timers.tick(600_000);
    assert.equal(notAnswering(false), words, "Versions follows it, and says when it is over");
    workLeft();
    await once();
    assert.equal(notAnswering(false), words, "Versions was left");
    mock.timers.tick(120_000);
    assert.equal(notAnswering(false), AWAY, "and nobody says that it is over");
    setWorking(words, 3_600_000);
    setWorking(null);
    assert.equal(notAnswering(false), AWAY);
  });
})();

/** The little of a document that the modules look at while they load. */
function document(): void {
  Object.assign(globalThis, { document: Object.assign(new EventTarget(), { querySelector: () => null, documentElement: { dataset: {} } }) });
}
