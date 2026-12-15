// Self-test: a lesson candidate's rejection leaves one shareable outcome, on any file system.
//   node packages/lessons/src/lesson-outcomes.selftest.mjs
// Real CLI processes, disposable workspaces. Set DODD_TEST_TMP to a folder on another file
// system (a WSL mount of a Windows drive, an exFAT volume) to run the same checks there.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { addCandidate, mutateQueue, readQueue, rejectCandidate, rejectionOutcomeOf } from "./queue.mjs";
import { publishOutcome, readOutcome } from "../../core-lib/src/outcomes.mjs";

const base = process.env.DODD_TEST_TMP ? path.resolve(process.env.DODD_TEST_TMP) : fs.realpathSync.native(os.tmpdir());
const root = fs.mkdtempSync(path.join(base, "dodd-lesson-outcomes-"));
const cli = fileURLToPath(new URL("../../../ops/scripts/lessons.mjs", import.meta.url));
const backupCli = fileURLToPath(new URL("../../../ops/scripts/state-backup.mjs", import.meta.url));
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const eq = (a, b, m) => { n += 1; assert.deepEqual(a, b, m); };
const run = (script, args, expected = 0) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", windowsHide: true, timeout: 60000 });
  assert.ifError(r.error);
  assert.equal(r.status, expected, r.stdout + r.stderr);
  return r;
};
const workspace = (name) => {
  const ws = path.join(root, name);
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  return ws;
};
const candidate = (ws, title) => addCandidate(ws, {
  source: { kind: "migration", path: "private/evidence.md", session: "private-session" },
  draft: { title, summary: "Private summary: hunter2secret-SUMMARY", detail: "Private detail" },
}).cid;
const reject = (ws, cid) => run(cli, ["reject", cid, "--ws", ws]);
const dir = (ws) => path.join(ws, "content", "outcomes", "lesson");
const files = (ws) => (fs.existsSync(dir(ws)) ? fs.readdirSync(dir(ws)).sort() : []);
const receiptOf = (ws, cid) => readQueue(ws).items.find((i) => i.cid === cid).rejectionOutcome.id;
const tick = (ws) => fs.readdirSync(dir(ws)).map((f) => fs.statSync(path.join(dir(ws), f)).mtimeMs).join();

try {
  // One outcome per rejection, with the candidate id only.
  const ws = workspace("one");
  const cid = candidate(ws, "Check the base branch before pushing");
  eq(rejectionOutcomeOf(ws, cid), null, "a pending candidate has no outcome");
  const first = reject(ws, cid);
  const id = receiptOf(ws, cid);
  eq(files(ws), [`${id}.md`], "one file named by the private receipt id");
  const text = fs.readFileSync(path.join(dir(ws), `${id}.md`), "utf8");
  ok(text.includes('effect: "rejected"') && /Rejected lesson candidate [0-9a-f]{10}\n/.test(text) && !text.includes(cid), "the effect and a short hash of the candidate id are recorded, not the id");
  ok(!text.includes("Check the base branch"), "and not its title");
  ok(!/hunter2secret|Private detail|private\/evidence|private-session/.test(text), "no summary, detail, source path or session");
  ok(/^rejected .*\noutcome created: content\/outcomes\/lesson\//.test(first.stdout), "the CLI says it rejected, then that it published");

  // A scanned candidate's id holds the source path: neither the path nor a name in it may be published.
  const wp = workspace("pathcid");
  const pathCid = "memory:C-Users-Someone-Name/memory/feedback_private_person_name.md#draft-0123abcd";
  mutateQueue(wp, (q) => { q.items.push({ cid: pathCid, status: "pending", source: { kind: "memory", path: "memory/feedback_private_person_name.md" }, draft: { title: "Private person name", summary: "x" }, why: "x", created: new Date().toISOString() }); });
  reject(wp, pathCid);
  const pathFile = fs.readdirSync(dir(wp)).filter((f) => f.endsWith(".md"));
  eq(pathFile.length, 1, "a path-bearing candidate id still publishes one outcome");
  const pathText = fs.readFileSync(path.join(dir(wp), pathFile[0]), "utf8");
  ok(!/Someone|private_person|feedback|memory|draft-0123|C-Users/i.test(pathText), "and nothing from the id's path or file name");

  // A retry changes nothing.
  const before = tick(ws);
  const again = reject(ws, cid);
  eq(files(ws), [`${id}.md`], "a retry adds no second file");
  ok(fs.readFileSync(path.join(dir(ws), `${id}.md`), "utf8") === text && tick(ws) === before && !/outcome/.test(again.stdout), "and rewrites nothing");

  // Concurrent rejections of one candidate leave one file.
  const wc = workspace("concurrent");
  const cc = candidate(wc, "Concurrent candidate");
  await Promise.all([1, 2, 3, 4].map(() => new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, "reject", cc, "--ws", wc], { windowsHide: true, stdio: "ignore" });
    child.on("close", resolve);
  })));
  eq(files(wc).length, 1, "four concurrent rejections publish one outcome");
  eq(readOutcome(wc, "lesson", receiptOf(wc, cc)).state, "present", "and it is whole");

  // Crash safety: the private rejection survives a process that never published; the next
  // rejection publishes the same identity.
  const wk = workspace("crash");
  const ck = candidate(wk, "Crash between save and publish");
  rejectCandidate(wk, ck); // what a process killed right after the private save leaves behind
  eq(files(wk), [], "nothing is tracked yet");
  const idk = receiptOf(wk, ck);
  reject(wk, ck);
  eq(files(wk), [`${idk}.md`], "the retry publishes it under the same receipt id");

  // A file where the folder belongs refuses the write; the rejection stands; a later retry succeeds.
  const wb = workspace("blocked");
  const cb = candidate(wb, "Blocked folder");
  fs.writeFileSync(path.join(wb, "content", "outcomes"), "a file where the folder belongs");
  const blocked = reject(wb, cb);
  ok(/outcome unavailable/.test(blocked.stdout) && readQueue(wb).items[0].status === "rejected", "the private rejection stands when the outcome cannot be written");
  fs.rmSync(path.join(wb, "content", "outcomes"));
  reject(wb, cb);
  eq(files(wb), [`${receiptOf(wb, cb)}.md`], "removing the obstacle and retrying publishes it");

  // A file system without hard links (a network share, a mount of another system) still gets the outcome.
  const wl = workspace("nolinks");
  const cl = candidate(wl, "No hard links here");
  const realLink = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error("hard links are not supported"), { code: "EPERM" }); };
  syncBuiltinESMExports();
  try {
    eq(publishOutcome(wl, (rejectCandidate(wl, cl), rejectionOutcomeOf(wl, cl))).status, "created", "a refused hard link falls back to an exclusive copy");
  } finally {
    fs.linkSync = realLink;
    syncBuiltinESMExports();
  }
  eq(files(wl).length, 1, "and leaves one file and no temp file");
  eq(publishOutcome(wl, rejectionOutcomeOf(wl, cl)).status, "same", "a retry after the fallback is a no-op");

  // Historical rejections have no receipt and no outcome.
  const wh = workspace("historical");
  const ch = candidate(wh, "Rejected before receipts");
  mutateQueue(wh, (q) => { Object.assign(q.items[0], { status: "rejected", decidedAt: new Date().toISOString() }); });
  eq(rejectionOutcomeOf(wh, ch), null, "a rejection with no receipt publishes nothing");

  // Fresh clone and private restore: the clone sees the outcome; the restore recovers the receipt;
  // a retry in the restored workspace writes the same bytes.
  const clone = workspace("clone");
  fs.cpSync(path.join(ws, "content", "outcomes"), path.join(clone, "content", "outcomes"), { recursive: true });
  eq(readOutcome(clone, "lesson", id).state, "present", "a clone has the shareable outcome");
  eq(fs.existsSync(path.join(clone, ".dodd")), false, "and no private state");
  const backup = path.join(root, "private-backup");
  run(backupCli, ["create", backup, "--ws", ws, "--json"]);
  run(backupCli, ["restore", backup, "--ws", clone, "--json"]);
  eq(receiptOf(clone, cid), id, "the private restore recovers the receipt id");
  const cloneBefore = tick(clone);
  reject(clone, cid);
  ok(fs.readFileSync(path.join(dir(clone), `${id}.md`), "utf8") === text && tick(clone) === cloneBefore && files(clone).length === 1, "a retry in the restored clone writes nothing new");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`lesson outcomes selftest: ${n} checks passed`);
