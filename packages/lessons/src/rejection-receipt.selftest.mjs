// Exercise public CLI rejection and private backup/restore on disposable workspaces.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addCandidate, mutateQueue, readQueue } from "./queue.mjs";

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "dodd-rejection-receipt-"));
const cli = fileURLToPath(new URL("../../../ops/scripts/lessons.mjs", import.meta.url));
const backupCli = fileURLToPath(new URL("../../../ops/scripts/state-backup.mjs", import.meta.url));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const run = (script, args, expected = 0) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", windowsHide: true, timeout: 30000 });
  assert.ifError(r.error);
  assert.equal(r.status, expected, r.stdout + r.stderr);
  return r;
};
function workspace(name, legacy = false) {
  const ws = path.join(root, name);
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  if (legacy) fs.mkdirSync(path.join(ws, ".jarvis"));
  return ws;
}
const state = (ws) => path.join(ws, fs.existsSync(path.join(ws, ".jarvis")) ? ".jarvis" : ".dodd");
const queue = (ws) => path.join(state(ws), "lessons", "queue.json");
const bytes = (ws) => fs.readFileSync(queue(ws), "utf8");
const item = (ws, cid) => readQueue(ws).items.find((i) => i.cid === cid);
const candidate = (ws, title) => addCandidate(ws, {
  source: { kind: "migration", path: "private/evidence.md" },
  draft: { title, summary: "Private candidate fixture." },
}).cid;
const reject = (ws, cid, expected = 0) => run(cli, ["reject", cid, "--ws", ws], expected);
function concurrentReject(ws, cid) {
  return new Promise((resolve, rejectPromise) => {
    const child = spawn(process.execPath, [cli, "reject", cid, "--ws", ws], { windowsHide: true, timeout: 30000, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (x) => { text += x; });
    child.stderr.on("data", (x) => { text += x; });
    child.once("error", rejectPromise);
    child.once("exit", (code) => code === 0 ? resolve() : rejectPromise(new Error(text)));
  });
}

try {
  for (const mode of ["missing", "malformed", "custom", "unreadable"]) {
    const ws = workspace(mode, mode === "custom");
    const model = path.join(ws, "content.yaml");
    if (mode === "malformed") fs.writeFileSync(model, "kinds: [");
    if (mode === "custom") fs.writeFileSync(model, JSON.stringify({
      classify: [{ match: "vault/review-decisions/{slug}/README.md", kind: "decision" }],
      kinds: [{ id: "decision", label: "Custom decision", capture: {
        folder: "vault/review-decisions/{slug}", file: "README.md", destination: "Custom destination", frontmatter: { type: "decision" },
      } }], statuses: ["active"], stale: [],
    }));
    if (mode === "unreadable") fs.mkdirSync(model);
    const cid = candidate(ws, mode);
    mutateQueue(ws, (q) => { q.items.find((i) => i.cid === cid).suggestion = { action: "reject", note: "Fixture", at: new Date().toISOString() }; });
    const activation = path.join(state(ws), "lessons", "activations.json");
    fs.writeFileSync(activation, "private approval fixture\n");
    const beforeModel = fs.existsSync(model) && fs.statSync(model).isFile() ? fs.readFileSync(model, "utf8") : null;
    reject(ws, cid);
    const first = item(ws, cid);
    assert.equal(first.status, "rejected");
    assert.match(first.rejectionOutcome.id, uuid);
    assert.deepEqual(Object.keys(first.rejectionOutcome), ["id"]);
    assert.equal(new Date(first.decidedAt).toISOString(), first.decidedAt);
    assert.equal(first.suggestion, undefined);
    const stable = bytes(ws);
    reject(ws, cid);
    assert.equal(bytes(ws), stable, "replay must preserve the entire queue, including updated");
    assert.deepEqual(item(ws, cid), first);
    assert.equal(readQueue(ws).version, 1);
    assert.equal(readQueue(ws).items.length, 1);
    assert.equal(fs.readFileSync(activation, "utf8"), "private approval fixture\n");
    assert.deepEqual(fs.readdirSync(path.join(ws, "content")), ["outcomes"], "only the shareable outcome is tracked");
    assert.equal(fs.existsSync(queue(ws) + ".lock"), false);
    if (beforeModel !== null) assert.equal(fs.readFileSync(model, "utf8"), beforeModel);
    if (mode === "missing") assert.equal(fs.existsSync(model), false);
    if (mode === "unreadable") assert.equal(fs.statSync(model).isDirectory(), true);
    if (mode === "custom") assert.equal(fs.existsSync(path.join(ws, ".dodd")), false);
  }
  console.log("CLI: missing, malformed, custom and unreadable models do not affect private rejection; replay preserves queue bytes, approval state and content.");

  const ws = workspace("concurrent");
  const a = candidate(ws, "Concurrent A"), b = candidate(ws, "Concurrent B");
  await Promise.all([concurrentReject(ws, a), concurrentReject(ws, a), concurrentReject(ws, b)]);
  assert.equal(readQueue(ws).items.length, 2);
  assert.match(item(ws, a).rejectionOutcome.id, uuid);
  assert.match(item(ws, b).rejectionOutcome.id, uuid);
  assert.notEqual(item(ws, a).rejectionOutcome.id, item(ws, b).rejectionOutcome.id);
  const stable = bytes(ws);
  reject(ws, a);
  reject(ws, b);
  assert.equal(bytes(ws), stable);
  console.log("CLI: concurrent same/different candidate rejections retain one distinct receipt per decision and both updates.");

  for (const status of ["rejected", "accepted", "merged", "expired"]) {
    const cid = candidate(ws, "Historical " + status);
    mutateQueue(ws, (q) => { Object.assign(q.items.find((i) => i.cid === cid), { status, decidedAt: "2026-01-01T00:00:00.000Z" }); });
    const before = bytes(ws);
    reject(ws, cid, 1);
    assert.equal(bytes(ws), before);
    assert.equal(item(ws, cid).rejectionOutcome, undefined);
  }
  reject(ws, "missing-candidate", 1);
  mutateQueue(ws, (q) => { q.items.find((i) => i.cid === a).rejectionOutcome = { id: "invalid" }; });
  const invalid = bytes(ws);
  reject(ws, a, 1);
  assert.equal(bytes(ws), invalid);
  fs.writeFileSync(queue(ws), "{");
  reject(ws, a, 1);
  assert.equal(bytes(ws), "{");
  console.log("CLI: historical and other closed decisions are not backfilled; invalid receipts and damaged queues remain unchanged.");

  const original = path.join(root, "custom");
  const cid = readQueue(original).items[0].cid;
  const before = bytes(original);
  const backup = path.join(root, "private-backup");
  run(backupCli, ["create", backup, "--ws", original, "--json"]);
  run(backupCli, ["verify", backup, "--json"]);
  const restored = workspace("restored");
  run(backupCli, ["restore", backup, "--ws", restored, "--json"]);
  assert.equal(bytes(restored), before);
  reject(restored, cid);
  assert.equal(bytes(restored), before);
  assert.deepEqual(fs.readdirSync(path.join(restored, "content")), ["outcomes"], "a replay in a restored workspace republishes the same outcome");
  console.log("Private backup/verify/restore CLI: legacy queue receipt and decision time survive restore and replay to a fresh workspace.");
} finally {
  assert.equal(path.dirname(root), fs.realpathSync.native(os.tmpdir()));
  assert(path.basename(root).startsWith("dodd-rejection-receipt-"));
  fs.rmSync(root, { recursive: true, force: true });
}
