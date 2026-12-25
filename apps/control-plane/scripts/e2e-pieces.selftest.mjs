// Self-test of a browser spec in pieces (e2e/lib/pieces.mjs), on a made-up file and started as run.mjs starts one: every step is in exactly
// one piece, so a fault in any step turns one piece red. No dashboard and no browser involved.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SECONDS } from "../e2e/lib/shard.mjs";

const E2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "e2e");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-pieces-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));
const FILE = path.join(folder, "made-up.spec.mjs");
fs.writeFileSync(FILE, `
import assert from "node:assert/strict";
import { after, before } from "node:test";
import { describe, test } from ${JSON.stringify(pathToFileURL(path.join(E2E, "lib", "pieces.mjs")).href)};
let open = false;
before(() => { open = true; });
after(() => console.log("closed"));
const step = (name) => () => { assert.ok(open); console.log("ran " + name); assert.notEqual(process.env.FAULT, name); };
for (const n of [1, 2, 3]) describe("flow " + n, () => { for (const size of ["phone", "desktop"]) test(size, step("flow-" + n + "-" + size)); });
test("plain", step("plain"));
test("with options", { timeout: 5_000 }, step("options"));
`);
const STEPS = ["flow-1-phone", "flow-1-desktop", "flow-2-phone", "flow-2-desktop", "flow-3-phone", "flow-3-desktop", "plain", "options"];

function run(piece, fault) {
  const env = { ...process.env, E2E_PIECE: piece, FAULT: fault };
  for (const name of ["NODE_TEST_CONTEXT", ...(piece === undefined ? ["E2E_PIECE"] : []), ...(fault ? [] : ["FAULT"])]) delete env[name];
  const r = spawnSync(process.execPath, ["--test", FILE], { encoding: "utf8", env, windowsHide: true, timeout: 60_000 });
  return { ...r, out: `${r.stdout}${r.stderr}`, ran: [...r.stdout.matchAll(/ran (\S+)/g)].map((m) => m[1]) };
}
const inAll = (pieces, fault) => Array.from({ length: pieces }, (_, i) => run(`${i + 1}/${pieces}`, fault));

test("without E2E_PIECE the file runs whole", () => {
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.ran, STEPS);
  assert.doesNotMatch(r.out, /e2e: piece/);
});

test("the pieces have together every step, each once, and each piece its before and after", () => {
  for (const pieces of [2, 3]) {
    const all = inAll(pieces);
    for (const r of all) {
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /closed/);
    }
    assert.deepEqual(all.flatMap((r) => r.ran).sort(), [...STEPS].sort());
    assert.match(all[0].out, new RegExp(`e2e: piece 1/${pieces} has ${Math.ceil(5 / pieces)} of 5 steps`));
  }
});

test("a fault in any step turns exactly the piece red that has it", () => {
  for (const fault of STEPS) {
    const all = inAll(2, fault);
    assert.deepEqual(all.map((r) => r.status !== 0), all.map((r) => r.ran.includes(fault)), fault);
    assert.equal(all.filter((r) => r.status !== 0).length, 1, fault);
  }
});

test("a piece without a step is red, and so is a wrong E2E_PIECE", () => {
  const r = run("6/6");
  assert.equal(r.status, 1);
  assert.match(r.out, /a piece without a step/);
  for (const bad of ["3/2", "0/2", "2", ""]) {
    const wrong = run(bad);
    assert.equal(wrong.status, 1, bad);
    assert.deepEqual(wrong.ran, [], bad);
  }
});

test("a describe with an async function is red: a step after its await would be in no piece", () => {
  const file = path.join(folder, "later.spec.mjs");
  fs.writeFileSync(file, `import { describe, test } from ${JSON.stringify(pathToFileURL(path.join(E2E, "lib", "pieces.mjs")).href)};
describe("later", async () => { await null; test("a", () => { throw new Error("planted"); }); });
test("b", () => {}); test("c", () => {});`);
  const status = [1, 2].map((n) => {
    const env = { ...process.env, E2E_PIECE: `${n}/2` };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ["--test", file], { encoding: "utf8", env, windowsHide: true, timeout: 60_000 }).status;
  });
  assert.deepEqual(status, [1, 0]);
});

test("a spec that runs in pieces has no test beside them (it would run in every piece) and does not write on the shared dashboard", () => {
  for (const name of Object.keys(SECONDS).filter((n) => Array.isArray(SECONDS[n]))) {
    const text = fs.readFileSync(path.join(E2E, "specs", `${name}.spec.mjs`), "utf8");
    const taken = [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"node:test"/g)].flatMap((m) => m[1].split(",").map((s) => s.trim()).filter(Boolean));
    assert.deepEqual(taken.filter((s) => !["after", "before"].includes(s)), [], `${name}: take describe and test from ../lib/pieces.mjs`);
    assert.doesNotMatch(text, /server: "rw"/, `${name}: two pieces would write on the shared dashboard at the same time`);
    if (!text.includes("startDashboard(")) assert.doesNotMatch(text, /["'`]\/page-kit-record/, `${name}: the server keeps what is changed in these records, so two pieces would count the changes of each other`);
    assert.doesNotMatch(text, /lib\/examples\.mjs/, `${name}: check() of examples.mjs is a test of node:test`);
  }
});
