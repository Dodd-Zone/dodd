// Self-test: only the newest request's answer is applied (lib/latest-request.ts, V60-30).
// Run: node --import tsx scripts/latest-request.selftest.ts

import assert from "node:assert/strict";
import { createLatest } from "../lib/latest-request";

/** A request whose answer the test releases by hand, standing in for a slow transcript search. */
function pending<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** The shape of SessionsView's search: show only what the newest query returned. */
function makeSearch(load: (q: string) => Promise<string[]>) {
  const latest = createLatest();
  const shown: { query: string | null; rows: string[] } = { query: null, rows: [] };
  return {
    shown,
    latest,
    async run(query: string) {
      const isCurrent = latest.begin();
      shown.query = query;
      shown.rows = [];
      const rows = await load(query);
      if (!isCurrent()) return;
      shown.rows = rows;
    },
  };
}

void (async () => {
  // A delayed older response must not replace the newer query's results.
  {
    const slow = pending<string[]>();
    const fast = pending<string[]>();
    const answers: Record<string, Promise<string[]>> = { Orbit: slow.promise, runbook: fast.promise };
    const s = makeSearch((q) => answers[q]);
    const first = s.run("Orbit");
    const second = s.run("runbook");
    fast.resolve(["runbook-session"]);
    await second;
    assert.deepEqual(s.shown, { query: "runbook", rows: ["runbook-session"] });
    slow.resolve(["orbit-session"]);
    await first;
    assert.deepEqual(s.shown, { query: "runbook", rows: ["runbook-session"] }, "the older Orbit answer was dropped");
  }

  // The answers arriving in order still apply.
  {
    const a = pending<string[]>();
    const b = pending<string[]>();
    const answers: Record<string, Promise<string[]>> = { one: a.promise, two: b.promise };
    const s = makeSearch((q) => answers[q]);
    const first = s.run("one");
    a.resolve(["1"]);
    await first;
    const second = s.run("two");
    b.resolve(["2"]);
    await second;
    assert.deepEqual(s.shown, { query: "two", rows: ["2"] });
  }

  // A cancelled search (cleared or closed) is not revived by its late answer.
  {
    const slow = pending<string[]>();
    const s = makeSearch(() => slow.promise);
    const run = s.run("late");
    s.latest.cancel();
    slow.resolve(["late-session"]);
    await run;
    assert.deepEqual(s.shown.rows, [], "a cancelled search stays empty");
  }

  console.log("latest-request: 3 passed, 0 failed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
