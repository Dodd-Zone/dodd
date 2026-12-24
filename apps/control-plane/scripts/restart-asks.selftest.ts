// @selftest react-server
// Self-test: a restart and an update don't stop a running job without a yes for that job (lib/data/running-job.ts, app/api/install/update).
//   - which job would stop: one of this process or of a role of its supervisor. Not one of a terminal, nor what a crash left behind;
//   - what can't be read is said, and needs a yes too;
//   - the server starts nothing without the yes, nor with one for another job, and with the right one it starts the restart.
// Nothing here restarts anything: the programs that would are answered by this test.
// Run: node --conditions=react-server --import tsx scripts/restart-asks.selftest.ts
import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { allowed, stopsJob } from "../lib/restart-words";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-restart-asks-")));
Object.assign(process.env, { DODD_HOME: root, TMPDIR: root, TMP: root, TEMP: root });
delete process.env.DODD_SCHEDULER;
// A process that lives beside this one, as a role of the supervisor or a terminal does.
const beside = cp.spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
const started: string[] = [];
const checked: string[] = [];
let slow = false;
let knowsOnly = true;
Object.assign(cp, {
  spawn: (_: string, args: string[]) => { started.push(args.join(" ")); return { unref() {} }; },
  execFile: (_: string, args: string[], __: unknown, done: (err: null, out: { stdout: string }) => void) => {
    if (args.includes("--check")) {
      checked.push(args.join(" "));
      if (slow) return done(Object.assign(new Error(`Command failed: ${args.join(" ")}`), { killed: true }) as never, { stdout: "" });
      const only = args.includes("--only") && knowsOnly ? args[args.indexOf("--only") + 1] : undefined;
      return done(null, { stdout: JSON.stringify({ plan: { planId: "plan-1", blockers: [], only }, blockers: [] }) });
    }
    started.push(fs.readFileSync(args.at(-1)!, "utf8"));
    done(null, { stdout: "0" });
  },
});
syncBuiltinESMExports();
after(() => {
  beside.kill();
  fs.rmSync(root, { recursive: true, force: true });
});

const LOCK = path.join(root, ".dodd", "jobs", "jobs.lock");
const STATUS = path.join(root, ".dodd", "run", "status.json");
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const now = (ms = 0) => new Date(Date.now() + ms).toISOString();
const lock = (pid: number, startedAt = now(), label: string | undefined = "nightly-backup") => put(LOCK, JSON.stringify({ pid, startedAt, label }));
const supervised = (pid: number, startedAt = now(-60_000)) =>
  put(STATUS, JSON.stringify({ schema: "dodd.supervisor.status/1", supervisor: { pid: process.pid }, updatedAt: now(), roles: { web: { pid: 1, startedAt }, scheduler: { pid, startedAt } } }));

test("the job that would stop", async () => {
  const { runningJob } = await import("../lib/data/running-job");
  assert.equal(await runningJob(), null, "nothing ever ran");
  lock(process.pid);
  assert.deepEqual(await runningJob(), { job: "nightly-backup" });
  const { uptime } = process;
  process.uptime = () => uptime() - 3600; // on Linux it stands still while the computer sleeps
  assert.deepEqual(await runningJob(), { job: "nightly-backup" }, "after an hour of sleep");
  process.uptime = uptime;
  lock(process.pid, now(-3 * 86_400_000));
  assert.equal(await runningJob(), null, "taken before this process began, so by another one with the same number");
  lock(2 ** 22 + 1);
  assert.equal(await runningJob(), null, "its process is gone");

  lock(beside.pid!);
  assert.equal(await runningJob(), null, "started in a terminal: it goes on");
  supervised(beside.pid!);
  assert.deepEqual(await runningJob(), { job: "nightly-backup" }, "the supervisor's scheduler runs it");
  supervised(beside.pid!, now(60_000));
  assert.equal(await runningJob(), null, "that scheduler began after the lock was taken");
  supervised(process.pid);
  assert.equal(await runningJob(), null, "a terminal beside a supervised dashboard");
  fs.rmSync(STATUS);
  process.env.DODD_SCHEDULER = "0";
  try {
    assert.deepEqual(await runningJob(), { job: null }, "a supervisor that says nothing");
  } finally {
    delete process.env.DODD_SCHEDULER;
  }

  for (const text of ["", "{", "[]", "null", JSON.stringify({ pid: process.pid, startedAt: now() }), JSON.stringify({ pid: "x", startedAt: now(), label: "a" })]) {
    put(LOCK, text);
    assert.deepEqual(await runningJob(), { job: null }, `not readable: ${text}`);
  }
  put(LOCK, "");
  const soon = runningJob();
  lock(process.pid);
  assert.deepEqual(await soon, { job: "nightly-backup" }, "the file was only just made");
  fs.rmSync(LOCK);
  fs.mkdirSync(LOCK);
  assert.deepEqual(await runningJob(), { job: null }, "no file, and not nothing either");
  fs.rmSync(LOCK, { recursive: true });
});

test("the words, and what a yes allows", () => {
  assert.deepEqual([stopsJob({ job: "nightly-backup" }, "restart"), stopsJob({ job: null }, "restart"), stopsJob({ job: "nightly-backup" }, "update"), stopsJob({ job: null }, "update")], [
    "nightly-backup is still running. Restarting stops it.",
    "Dodd can't read whether a job is running. Restarting stops one that is.",
    "nightly-backup is still running. The update stops it if it has not finished by then.",
    "Dodd can't read whether a job is running. The update stops one that is.",
  ]);
  const a = { job: "a" }, unknown = { job: null };
  assert.deepEqual([allowed(null, undefined), allowed(null, a), allowed(a, a), allowed(unknown, unknown)], [true, true, true, true]);
  for (const [running, yes] of [[a, undefined], [a, null], [a, true], [a, "a"], [a, {}], [a, { job: "b" }], [a, unknown], [unknown, a], [unknown, {}], [unknown, undefined]] as const) assert.equal(allowed(running, yes), false, JSON.stringify([running, yes]));
});

test("the server starts nothing without a yes for the job that runs", async () => {
  const { GET, POST } = await import("../app/api/install/update/route");
  const post = async (body: unknown) => {
    const res = await POST(new Request("http://localhost:38472/api/install/update", { method: "POST", body: JSON.stringify(body) }));
    return [res.status, await res.json()];
  };
  const look = async () => (await GET(new Request("http://localhost:38472/api/install/update?running=1"))).json();
  const running = { job: "nightly-backup" };
  lock(process.pid);
  assert.deepEqual(await look(), { running });
  const no = [409, { error: "nightly-backup is still running. Restarting stops it.", running }];
  for (const stopping of [undefined, true, { job: "weekly-review" }, { job: null }]) assert.deepEqual(await post({ restartOnly: true, stopping }), no, JSON.stringify(stopping));
  put(LOCK, "{");
  assert.deepEqual(await post({ restartOnly: true, stopping: running }), [409, { error: "Dodd can't read whether a job is running. Restarting stops one that is.", running: { job: null } }]);
  assert.deepEqual(started, []);
  assert.equal(fs.existsSync(path.join(root, ".dodd", "updates", "status.json")), false, "no attempt is written down either");

  lock(process.pid);
  assert.deepEqual(await post({ restartOnly: true, stopping: running }), [202, { started: true }]);
  assert.equal(started.length, 1);
  assert.match(started[0]!, /--restart-only/);
  // It ended by itself: the yes is not needed any more, and doesn't hinder.
  fs.rmSync(LOCK);
  assert.deepEqual(await look(), { running: null });
  assert.equal((await post({ restartOnly: true, stopping: running }))[0], 202);
  assert.equal((await post({ restartOnly: true }))[0], 202);
});

test("an update of one pack is checked and started for that pack", async () => {
  const { GET, POST } = await import("../app/api/install/update/route");
  const url = "http://localhost:38472/api/install/update";
  const post = (body: unknown) => POST(new Request(url, { method: "POST", body: JSON.stringify(body) }));
  fs.rmSync(LOCK, { force: true });
  started.length = 0;
  assert.equal((await GET(new Request(`${url}?only=backups`))).status, 200);
  assert.match(checked.at(-1)!, /--check .*--only backups$/);
  assert.equal((await GET(new Request(url))).status, 200);
  assert.doesNotMatch(checked.at(-1)!, /--only/, "everything, when no pack is named");

  checked.length = 0;
  assert.equal((await post({ only: "backups" })).status, 202);
  assert.match(checked.join(), /--only backups/, "checked again before the start");
  assert.match(started.at(-1)!, /--expected-plan.*plan-1.*--only.*backups/, "and the updater gets the pack");

  started.length = 0;
  for (const only of [null, "core", "", "Backups", "a b", "--yes", 3]) assert.equal((await post({ only })).status, 400, JSON.stringify(only));
  assert.deepEqual(started, []);
});

test("a plan that is not the one asked for starts nothing, and a check that takes too long says so", async () => {
  const { GET, POST } = await import("../app/api/install/update/route");
  const url = "http://localhost:38472/api/install/update";
  fs.rmSync(LOCK, { force: true });
  started.length = 0;
  knowsOnly = false; // an older core leaves --only out and plans everything
  const res = await POST(new Request(url, { method: "POST", body: JSON.stringify({ only: "backups" }) }));
  assert.equal(res.status, 409);
  assert.deepEqual(started, []);
  knowsOnly = true;
  slow = true;
  const late = await GET(new Request(url));
  assert.equal(late.status, 500);
  assert.match(((await late.json()) as { error: string }).error, /^Looking at what an update would do took more than 60 seconds/);
  slow = false;
});
