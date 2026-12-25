// Self-test of run.mjs --shard: the six parts CI runs are together exactly the spec files, each once. No dashboard and no
// browser involved (run.mjs stops after --list).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { E2E_PARTS } from "../../../ops/scripts/ci-summary.mjs";
import { SECONDS, byLength, shard } from "../e2e/lib/shard.mjs";

const E2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "e2e");
const specs = fs.readdirSync(path.join(E2E, "specs")).filter((f) => f.endsWith(".spec.mjs"));
const run = (...args) => spawnSync(process.execPath, [path.join(E2E, "run.mjs"), ...args], { encoding: "utf8", windowsHide: true, timeout: 60_000 });
const list = (...args) => {
  const r = run("--list", ...args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split(/\r?\n/).filter(Boolean);
};
const sorted = (files) => [...files].sort();
/** The numbers of the parts CI runs, from 1. */
const PARTS = E2E_PARTS.map((_, i) => i + 1);
/** The files of all <parts> parts, one after the other. */
const together = (files, parts) => Array.from({ length: parts }, (_, i) => shard(files, `${i + 1}/${parts}`)).flat();

test("run.mjs: the parts of CI are together all spec files, each once", () => {
  const parts = PARTS.map((n) => list("--shard", `${n}/${PARTS.length}`));
  assert.ok(parts.every((p) => p.length > 0));
  assert.deepEqual(sorted(parts.flat()), sorted(specs));
  assert.deepEqual(sorted(list()), sorted(specs));
});

test("a new file without a known duration is in exactly one part, and so is every other", () => {
  const more = [...specs, "99-new.spec.mjs", "00-also-new.spec.mjs"];
  for (const parts of [1, 2, 3, 4, PARTS.length, 7]) assert.deepEqual(sorted(together(more, parts)), sorted(more), `${parts} parts`);
});

test("every spec file has its seconds in the table", () => {
  const without = specs.map((f) => f.replace(/\.spec\.mjs$/, "")).filter((name) => !(name in SECONDS));
  assert.deepEqual(without, [], `no seconds for ${without.join(", ")} in e2e/lib/shard.mjs. Run the file (--only <name>) and write down the seconds it prints: without them a long file starts last, and the whole run waits for it`);
});

test("the parts take about as long as each other", () => {
  const known = Object.keys(SECONDS).map((name) => `${name}.spec.mjs`); // only files with a figure: a new one must not fail this
  const load = PARTS.map((n) => shard(known, `${n}/${PARTS.length}`).reduce((sum, f) => sum + SECONDS[f.replace(/\.spec\.mjs$/, "")], 0));
  assert.ok(Math.max(...load) <= 1.1 * Math.min(...load), `seconds of the parts: ${load.join(", ")}`);
});

test("the longest first; a file without a figure counts as a middle one", () => {
  const seconds = { a: 10, b: 30, c: 20 };
  assert.deepEqual(byLength(["a.spec.mjs", "b.spec.mjs", "c.spec.mjs", "new.spec.mjs"], seconds), ["b.spec.mjs", "c.spec.mjs", "new.spec.mjs", "a.spec.mjs"]);
});

test("a wrong --shard and a part with no file stop the run with a clear line, never a run with no test", () => {
  for (const bad of ["5/4", "0/4", "4", "2/", "/4", "a/b", "1/0", "-1/4", "1.5/4", " 1/4", ""]) {
    assert.throws(() => shard(specs, bad), /is not <part>\/<parts>/, JSON.stringify(bad));
  }
  assert.throws(() => shard(specs.slice(0, 1), "2/4"), /^Error: --shard 2\/4 has no spec file: there are only 1 to run$/);
  for (const [args, line] of [
    [["--shard", "5/4"], /^e2e: --shard "5\/4" is not <part>\/<parts>/],
    [["--shard", "0/4"], /^e2e: --shard "0\/4" is not <part>\/<parts>/],
    [["--shard", "1/4", "--only", "no-such-spec"], /^e2e: no spec file matches "no-such-spec"/],
    [["--shard", "2/4", "--only", "00-names"], /^e2e: --shard 2\/4 has no spec file: there are only 1 to run/],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, line);
  }
});
