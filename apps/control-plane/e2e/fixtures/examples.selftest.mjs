// Exercise the fixture generator only. No build, browser, server or network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readQueue, readProposals } from "@dodd/lessons";
import { approvedView } from "@dodd/activation";

const app = fileURLToPath(new URL("../../", import.meta.url));
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-examples-")));
const run = path.join(temp, "dodd-e2e", "20260101000000-1234");
const ws = path.join(run, "ro", "demo");
const other = path.join(temp, "existing");
const child = (mode, dir) => spawnSync(process.execPath, ["--import", "tsx", "e2e/fixtures/e2e-workspace.ts", mode, dir], {
  cwd: app, encoding: "utf8", windowsHide: true,
  env: { ...process.env, DODD_HOME: "", JARVIS_HOME: "", TMPDIR: temp, TEMP: temp, TMP: temp, DODD_NO_BROWSER: "1" },
});
try {
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, ".e2e-workspace"), "pretend marker");
  fs.writeFileSync(path.join(other, "keep"), "unchanged");
  fs.mkdirSync(path.dirname(ws), { recursive: true });
  const rejects = (dir) => {
    const result = child("examples", dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /examples require a new/);
  };
  rejects(other);
  rejects("relative");
  const linked = path.join(temp, "dodd-e2e", "20260101000001-1234", "ro");
  fs.mkdirSync(path.dirname(linked));
  const empty = path.join(temp, "empty-target");
  fs.mkdirSync(empty);
  fs.symlinkSync(empty, linked, process.platform === "win32" ? "junction" : "dir");
  try {
    rejects(path.join(linked, "demo"));
    assert.deepEqual(fs.readdirSync(empty), []);
  } finally {
    fs.unlinkSync(linked);
  }
  const first = child("examples", ws);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout.trim().split("\n").at(-1)).root, ws);
  assert.equal(readQueue(ws).items.filter(i => i.status === "pending").length, 1);
  assert.equal(readProposals(ws).items.filter(i => i.status === "pending").length, 1);
  assert.equal(approvedView(ws, "ORBIT").status, "ok");
  assert.equal(fs.existsSync(path.join(ws, ".dodd", "project-grants.json")), false);
  rejects(ws);
  assert.equal(readQueue(ws).items.length, 1);
  assert.equal(fs.readFileSync(path.join(other, "keep"), "utf8"), "unchanged");
  const clean = child("empty", path.join(run, "empty", "sample"));
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(readQueue(path.join(run, "empty", "sample")).items.length, 0);
  console.log("Example fixtures passed. Populated, empty, repeat, arbitrary path, relative path and redirected parent.");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
