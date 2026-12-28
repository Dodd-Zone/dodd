// Selftest for the scaling check: node packages/core-lib/src/scaling-cost.selftest.mjs
// One injected pause stands for a stall of the machine while the call count is being found.
import assert from "node:assert/strict";
import { scaling } from "./scaling-cost.mjs";

let callsOnSmall = 0;
let pauseNext = true;
const sum = (text) => {
  if (pauseNext) {
    pauseNext = false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  }
  if (text.length === 1000) callsOnSmall++;
  let n = 0;
  for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
  return n;
};

const result = scaling(sum, (size) => "a".repeat(size), 1000);
assert.equal(pauseNext, false, "the pause ran");
// A call takes microseconds, so a sample long enough to time needs far more than one call a round.
assert.ok(callsOnSmall > 1000, `the call count stayed at ${callsOnSmall} small calls after one stall`);
assert.ok(Number.isFinite(result.ratio) && result.linear, result.text);
console.log(`PASS the scaling check keeps its ratio after one stall (${result.text})`);
const steep = scaling((text) => text.replace(/\/+$/, ""), (size) => `${"/".repeat(size)}a`, 1 << 10, 9);
assert.ok(!steep.linear, steep.text);
console.log(`PASS a pattern that starts again at each character is not linear (${steep.text})`);
