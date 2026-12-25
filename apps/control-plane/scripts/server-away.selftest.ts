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
  const { guards, kept } = await import("../components/shell/not-saved");
  const { setWorking, workLeft, notAnswering, isAway } = await import("../components/page/away");
  const { askDashboard, holdPages, pagePressed, untilBack } = await import("../components/page/page-asks");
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

  await test("a page that a link asked for is given up once another link or Back has led on; nobody else's read is", async () => {
    const ROADMAPS = new URL("http://127.0.0.1:4000/roadmaps");
    // `at`: Next asks for a page before its address is there, or after it, where the loading screen of the page stands already.
    for (const at of ["before its address", "after it"]) for (const next of ["another link", "Back", "the same link", "a filter", "nothing"]) for (const how of ["after a wait", "after one that failed", "at once"]) {
      const waits = how === "after a wait", other = answer(200, { buildId: "another", roles: { web: { dev: false } } });
      fresh();
      anew = 0;
      let came = 0;
      const to = at === "after it" ? new URL(location.href) : ROADMAPS;
      pagePressed(to);
      void (window.fetch(`${to.pathname}${to.search || "?a=1"}&_rsc=a`.replace("a=1&", ""), { headers: PAGE }) as Promise<unknown>).then(() => { came++; });
      if (waits) {
        await end(to.pathname, gone);
        await end("/api/health", gone);
      }
      if (how === "after one that failed") {
        await end(to.pathname, gone);
        await end("/api/health", other);
      }
      if (next === "another link") pagePressed(TASKS);
      if (next === "the same link") pagePressed(to);
      if (next === "a filter" || next === "Back") elsewhere();
      if (next === "Back") page.dispatchEvent(new Event("popstate"));
      if (waits) {
        await later();
        await end("/api/health", other);
      }
      await end(to.pathname, answer());
      const left = how !== "at once" && (next === "another link" || next === "Back");
      assert.deepEqual([came, anew], left ? [0, 1] : [1, 0], `${at}: ${next}, ${how}`);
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

  await test("what was given up, or is kept by its record, before the press holds nothing back; what is begun after it does", async () => {
    for (const headers of [PAGE, AHEAD]) for (const begun of [false, true]) for (const what of ["given up", "kept"]) {
      const name = `${what}, ${begun ? "and then something new" : "and nothing more"}, ${headers === AHEAD ? "read ahead" : "read at the press"}`;
      fresh();
      // The yes to "Discard changes" is over long before the dashboard is back.
      const mine = { what: "a note", stays: () => false, freeUntil: Infinity };
      const form = {};
      if (what === "kept") kept.add(form);
      else guards.add(mine);
      const seen = read(headers);
      pagePressed(TASKS);
      await end("/tasks", gone);
      await end("/api/health", gone);
      mine.freeUntil = 0;
      assert.deepEqual(messages(), [what === "kept" ? AWAY.replace(". If", ". What you typed is still here. If") : AWAY], name);
      const more = {};
      if (begun) kept.add(more);
      await later();
      await end("/api/health", HEALTH);
      if (!begun || headers === AHEAD) await end("/tasks", answer());
      assert.deepEqual(stays, begun ? [location.href] : [], name);
      assert.equal(Boolean(seen.answer), !begun || headers === AHEAD, name);
      for (const one of [form, more]) kept.delete(one);
      guards.delete(mine);
    }
  });

  await test("a yes is for the page that it was given for, until that has come; the next question takes it back", async () => {
    const OTHER = new URL("http://127.0.0.1:4000/roadmaps");
    type Mine = { what: string; stays: () => boolean; freeUntil: number; gone?: string };
    const ask = (mine: Mine) => { mine.gone = undefined; };
    const yes = (mine: Mine) => { ask(mine); mine.freeUntil = Infinity; };
    for (const then of ["nothing", "Keep editing", "a yes to another link", "another link at once"]) {
      fresh();
      const mine: Mine = { what: "a note", stays: () => false, freeUntil: 0 };
      guards.add(mine);
      yes(mine);
      const seen = read(AHEAD);
      pagePressed(TASKS);
      await end("/tasks", gone);
      await end("/api/health", gone);
      if (then === "another link at once") pagePressed(OTHER);
      mine.freeUntil = 0;
      if (then === "Keep editing") ask(mine);
      if (then === "a yes to another link") { yes(mine); pagePressed(OTHER); mine.freeUntil = 0; }
      await later();
      await end("/api/health", HEALTH);
      await end("/tasks", answer());
      assert.ok(seen.answer);
      assert.deepEqual(stays, then === "Keep editing" ? [location.href] : [], then);
      if (then === "nothing") {
        assert.ok(mine.freeUntil > performance.now(), "the browser doesn't ask when it loads the page");
        // The read of the page itself begins only now, and fails once.
        mine.freeUntil = 0;
        const own = read(PAGE);
        await end("/tasks", gone);
        await end("/api/health", HEALTH);
        await end("/tasks", answer());
        assert.ok(own.answer, "the yes is for that one, too");
        assert.deepEqual(stays, []);
      } else assert.equal(mine.freeUntil, 0, `${then}: it is asked about again`);
      guards.delete(mine);
    }
  });

  await test("a new form on the page of before does not hold back a filter of that page", async () => {
    fresh();
    const seen: { answer?: unknown } = {};
    void (window.fetch("/missions?status=done&_rsc=a", { headers: PAGE }) as Promise<unknown>).then((a) => { seen.answer = a; });
    await end("/missions", gone);
    await end("/api/health", gone);
    const form = {};
    kept.add(form);
    await later();
    await end("/api/health", HEALTH);
    await end("/missions", answer());
    assert.ok(seen.answer);
    kept.delete(form);
  });

  await test("a read that failed before a wait has its second try after it, too", async () => {
    fresh();
    const seen = read(PAGE);
    await end("/tasks", gone);
    await end("/api/health", HEALTH);
    await end("/tasks", gone);
    await end("/api/health", gone);
    await later();
    await end("/api/health", HEALTH);
    await end("/tasks", gone);
    await end("/api/health", HEALTH);
    await end("/tasks", answer());
    assert.ok(seen.answer);
  });

  await test("a dashboard that is only slow is called that, for a minute", async () => {
    const late = new DOMException("The operation timed out.", "TimeoutError");
    const SLOW = "Dodd is slow to answer.";
    fresh();
    read(PAGE);
    await end("/tasks", gone);
    await end("/api/health", late);
    assert.deepEqual(messages(), [SLOW]);
    assert.ok(isAway(messages()[0]!));
    await later();
    await end("/api/health", gone);
    assert.deepEqual(messages(), [AWAY], "now nobody is there");
    await later();
    await end("/api/health", late);
    assert.deepEqual(messages(), [SLOW]);
    for (let n = 0; n < 20; n++) {
      await later();
      await end("/api/health", late);
    }
    assert.deepEqual(messages(), [AWAY], "it hangs");
    await later();
    await end("/api/health", HEALTH);
    await end("/tasks", answer());
    assert.deepEqual(messages(), []);
  });

  await test("an answer that is an error is one, unless something in front of the dashboard gives it", async () => {
    for (const [status, is] of [[500, "other"], [403, "other"], [502, "away"], [530, "away"]] as const) {
      const asked = askDashboard();
      await end("/api/health", answer(status));
      assert.equal(await asked, is, String(status));
    }
  });

  await test("a restart that nobody follows is over soon, also without an answer; an update can take its time", async () => {
    for (const [words, then] of [["The dashboard is restarting.", AWAY], ["An update is running.", "An update is running."]] as const) {
      setWorking(words, 3_600_000);
      workLeft();
      mock.timers.tick(119_000);
      assert.equal(notAnswering(false), words);
      mock.timers.tick(1_000);
      assert.equal(notAnswering(false), then);
      setWorking(null);
    }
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
