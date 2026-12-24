// Self-test: how a lesson reaches sessions, in words (advisory, always, guard, not delivered), what sets it off, and why
// it should be made stronger (lib/lesson-delivery.ts).
// Run: node --import tsx scripts/lesson-delivery.selftest.ts
import assert from "node:assert/strict";

void (async () => {
  const { deliveryOf, setOffBy, whyStronger } = await import("../lib/lesson-delivery");

  let passed = 0;
  const failed: string[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 10).join("\n")}`);
    }
  };

  const rec = (over: Record<string, unknown>) => ({ title: "t", summary: "s", category: "action", status: "active", superseded_by: null, severity: "medium", always: false, guard: null, triggers: { tools: [], input: [], prompt: [], cwd: [] }, ...over }) as never;
  check("delivery is said in words for each way a lesson reaches a session", () => {
    assert.equal(deliveryOf(null).word, "Not delivered");
    assert.equal(deliveryOf(rec({ status: "retired" })).word, "Not delivered");
    assert.equal(deliveryOf(rec({ always: true })).word, "Always");
    assert.equal(deliveryOf(rec({ guard: "ask", triggers: { tools: ["^Bash$"], input: [], prompt: [], cwd: [] } })).word, "Guard: asks");
    assert.equal(deliveryOf(rec({ guard: "deny" })).word, "Guard: refuses");
    const advisory = deliveryOf(rec({ triggers: { tools: [], input: [], prompt: ["deploy"], cwd: [] } }));
    assert.equal(advisory.word, "Advisory");
    assert.match(advisory.text, /when a message matches it/);
    assert.match(deliveryOf(rec({})).text, /no session gets it by itself/);
    const triggers = { tools: ["^Bash$"], input: ["deploy"], prompt: ["payout"], cwd: ["C:/work"] };
    assert.equal(deliveryOf(rec({ always: true, triggers })).text, "Every session in one of its folders gets it at its start.");
    const all = { words: ["payout"], tools: ["^Bash$"], inputs: ["deploy"], folders: ["C:/work"] };
    assert.deepEqual([{}, { guard: "ask", always: true }, { always: true }, { status: "retired" }].map((over) => setOffBy(rec({ triggers, ...over }))), [all, all, { words: [], tools: [], inputs: [], folders: ["C:/work"] }, { words: [], tools: [], inputs: [], folders: [] }]);
    assert.deepEqual(setOffBy(rec({ triggers: { ...triggers, prompt: [" ", "payout"] } })).words, ["payout"], "an empty word sets nothing off");
    const back = { lesson: "a", title: "A", recurrences: 2, afterFire: 0, unfired: 0, unknown: 0, last: null };
    assert.equal(whyStronger({ ...back, rung: 2, afterFire: 2, proposal: { next: 4, reason: "", auto: true } }), "Its problem came back 2 times after a session got it, so a reminder alone is not enough.");
    assert.match(whyStronger({ ...back, rung: 4, afterFire: 1, proposal: { next: 3, reason: "", auto: false } }), /came back 2 times, once after .* To make it a guard, add a tool trigger to its file first\.$/);
    assert.equal(whyStronger({ ...back, rung: 1, unfired: 2, proposal: { next: 2, reason: "", auto: false } }), "Its problem came back 2 times in sessions that did not get it. Add words of a message to its triggers, in its file.");
    assert.equal(whyStronger({ ...back, rung: 2, unknown: 2, proposal: { next: 3, reason: "", auto: false } }), "Its problem came back 2 times. Add a tool call to its triggers, in its file.", "whether a session got it is not known");
  });

  console.log(`\nlesson-delivery selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})();
