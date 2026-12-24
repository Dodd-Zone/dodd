// Self-test: the lessons page and the technical workstation (frames 0099/0129, 0100). It pins what no type catches:
//   - the side-by-side rows of the workstation: context on both sides, a removed run paired with the
//     added run after it, the shorter side left empty;
//   - the workstation as markup: every affected file in the navigator, Unified pressed, the digests
//     closed until asked for, a link back to the document review, the decision slot rendered;
//   - how a lesson reaches sessions, in words (advisory, always, guard, withheld).
// Run: node --import tsx scripts/lessons-workstation.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { diffLines } from "../lib/line-diff";
import { splitRows } from "../lib/split-diff";
import type { ReviewFile, ReviewModel } from "../lib/review-state";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { Workstation } = await import("../app/review/updates/Workstation");
  const { deliveryOf, deliveryPair, setOffBy, whyStronger } = await import("../lib/lesson-delivery");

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

  check("split rows pair a removed run with the added run after it", () => {
    const rows = splitRows(diffLines("keep\nold one\nold two\nold three\ntail", "keep\nnew one\nnew two\ntail").rows);
    assert.deepEqual(
      rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null]),
      [["keep", "keep"], ["old one", "new one"], ["old two", "new two"], ["old three", null], ["tail", "tail"]],
    );
    assert.equal(rows[0].left, rows[0].right, "a context line is the same row on both sides");
  });

  check("split rows keep a pure addition and a pure removal", () => {
    const added = splitRows(diffLines("a", "a\nb").rows);
    assert.deepEqual(added.map((r) => [r.left?.text ?? null, r.right?.text ?? null]), [["a", "a"], [null, "b"]]);
    const removed = splitRows(diffLines("a\nb", "a").rows);
    assert.deepEqual(removed.map((r) => [r.left?.text ?? null, r.right?.text ?? null]), [["a", "a"], ["b", null]]);
    assert.deepEqual(splitRows([]), []);
  });

  const hex = (c: string) => c.repeat(64);
  const file = (p: string, added: string): ReviewFile => ({
    path: p, baseDigest: hex("a"), nextDigest: hex("b"), currentDigest: hex("a"), outcome: "base",
    diff: { startLine: 3, removed: "- Confirm migration tests pass.", added, truncated: false },
  });
  const model: ReviewModel = {
    kind: "related", id: "0f1e2d3c-aaaa-bbbb-cccc-000000000001", project: "ATL", reason: "Require verified rollback checkpoints", createdAt: "2026-12-07T09:00:00Z", status: "proposed",
    files: [file("instructions/deployment.md", "- Confirm tests pass and a rollback checkpoint exists."), file("instructions/recovery.md", "- Require the checkpoint."), file("skills/deployment-check/SKILL.md", "- Verify it.")],
    setDigest: hex("d"), currentSetDigest: hex("e"), receipt: null, sharedWith: [],
  };

  check("the workstation lists every file, starts unified with digests closed, links back and holds the decision", () => {
    const html = renderToStaticMarkup(
      h(Workstation, { model, documentHref: "/review/updates?project=ATL&proposalId=x", digests: [{ label: "Proposed", value: hex("d") }], message: null }, h("button", null, "Apply reviewed update")),
    );
    for (const p of model.files.map((f) => f.path)) assert.ok(html.includes(p), `navigator lists ${p}`);
    assert.match(html, /aria-pressed="true"[^>]*>Unified/);
    assert.match(html, /aria-pressed="false"[^>]*>Split/);
    assert.ok(!html.includes('id="ws-digests"'), "digests stay closed until asked for");
    assert.match(html, /aria-expanded="false"/);
    assert.ok(html.includes("Return to document review"));
    assert.ok(html.includes("Apply reviewed update"), "the decision slot is rendered");
    assert.ok(html.includes("3 of 3 current"), "the bases line says how many are current");
    assert.match(html, /aria-current="true"/, "the first file is the open one");
  });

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

  check("a pending change says what is live now and what it becomes, never Not delivered for a live version", () => {
    const approved = rec({ guard: "ask" });
    const removal = deliveryPair({ kind: "removal", approved, current: null, errors: [] });
    assert.equal(removal.live.word, "Guard: asks");
    assert.equal(removal.after.word, "Removed");
    const broken = deliveryPair({ kind: "change", approved, current: null, errors: ["bad trigger"] });
    assert.equal(broken.live.word, "Guard: asks", "the approved version is still live");
    assert.equal(broken.after.word, "Cannot be approved");
    const fresh = deliveryPair({ kind: "new", approved: null, current: rec({ always: true }), errors: [] });
    assert.equal(fresh.live.word, "Not delivered");
    assert.equal(fresh.after.word, "Always");
  });

  console.log(`\nlessons-workstation selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})();
