// Self-test of e2e/lib/shard-times.mjs, over made-up job logs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { middleTimes, table } from "../e2e/lib/shard-times.mjs";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "e2e", "lib", "shard-times.mjs");
// A line as "gh run view --log" saves it: job, step and time stand before the text of the run.
const line = (name, seconds) => `dashboard-e2e-1\tEnd-to-end suite\t2000-01-01T00:00:00.0000000Z e2e: ${name}.spec.mjs took ${seconds} s\r\n`;

test("the middle value of each file over all the logs; other lines do not count", () => {
  const logs = [line("a", 10) + line("b", 7), line("a", 90) + line("b", 8), line("a", 12) + "e2e: serving ro\ne2e: c.spec.mjs took long\n" + line("z", 0)];
  assert.deepEqual(Object.fromEntries(middleTimes(logs)), { a: 12, b: 8, z: 1 });
});

test("the table: the longest first, no file that is gone, and a new one is named", () => {
  const times = new Map([["a", 5], ["gone", 99], ["b", 30]]);
  const { text, missing } = table(times, ["a.spec.mjs", "b.spec.mjs", "new.spec.mjs"]);
  assert.equal(text, 'export const SECONDS = {\n  "b": 30,\n  "a": 5,\n};');
  assert.deepEqual(missing, ["new"]);
});

test("a file in pieces has a figure for each; a way of cutting with a piece missing does not count, and of two the one seen most often", () => {
  const piece = (name, n, seconds) => line("x", seconds).replace("x.spec.mjs", `${name}.spec.mjs#${n}`);
  const logs = [
    line("a", 100) + piece("a", "1/2", 60) + piece("b", "1/2", 9) + line("b", 20) + piece("c", "2/2", 5),
    piece("a", "2/2", 30) + piece("a", "1/2", 80) + piece("a", "2/2", 50),
  ];
  const times = middleTimes(logs);
  assert.deepEqual(Object.fromEntries(times), { a: [70, 40], b: 20 });
  const { text, missing } = table(new Map([...times, ["d", 90]]), ["a.spec.mjs", "b.spec.mjs", "c.spec.mjs", "d.spec.mjs"]);
  assert.equal(text, 'export const SECONDS = {\n  "a": [70, 40],\n  "d": 90,\n  "b": 20,\n};');
  assert.deepEqual(missing, ["c"]);
});

test("by hand: reads a folder of logs, and stops with a line when there is nothing to read", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "shard-times-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", windowsHide: true, timeout: 60_000 });
  for (const args of [[], [path.join(folder, "none")], [folder]]) assert.equal(run(...args).status, 2, args.join(" "));
  fs.writeFileSync(path.join(folder, "1.log"), line("00-names-selftest", 3));
  const r = run(folder);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"00-names-selftest": 3,/);
  assert.match(r.stderr, /^shard-times: no time for /);
});
