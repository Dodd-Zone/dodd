// Self-test of the second try of run.mjs: only in the merge queue, and only for a few files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MOST, secondTry, tryAgain } from "../e2e/lib/second-try.mjs";

test("in the merge queue a few failed files run once more", () => {
  assert.deepEqual(secondTry([4], "merge_group"), [4]);
  assert.deepEqual(secondTry([0, 4, 7], "merge_group"), [0, 4, 7]);
  assert.deepEqual(secondTry([], "merge_group"), []);
});

test("many failed files are no chance", () => {
  assert.deepEqual(secondTry(Array.from({ length: MOST + 1 }, (_, i) => i), "merge_group"), []);
});

test("everywhere else red stays red", () => {
  for (const event of ["pull_request", "push", "workflow_dispatch", ""]) assert.deepEqual(secondTry([1], event), []);
});

test("the run is green only when every one passes at its second try", async () => {
  const said = [], ran = [], run = (codes) => async (i) => { ran.push(i); return { code: codes[i] }; }, name = (i) => `spec-${i}`;
  assert.equal(await tryAgain([1, 2], run({ 1: 0, 2: 0 }), name, (l) => said.push(l)), 0);
  assert.deepEqual(ran, [1, 2]);
  assert.deepEqual(said.filter((l) => l.startsWith("::warning")).map((l) => /spec-\d/.exec(l)[0]), ["spec-1", "spec-2"]);
  said.length = 0;
  assert.equal(await tryAgain([1, 2], run({ 1: 7, 2: 0 }), name, (l) => said.push(l)), 7);
  assert.equal(said.some((l) => l.startsWith("::warning") && l.includes("spec-1")), false, "one that failed twice is no chance");
});
