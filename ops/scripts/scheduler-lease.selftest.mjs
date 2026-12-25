// Run with: node ops/scripts/scheduler-lease.selftest.mjs
//
// The scheduler lease (packages/core-lib/src/scheduler-lease.mjs), the dashboard's
// lease-gated embedded scheduler (embedded-scheduler.mjs, what instrumentation.ts
// runs) and the read-only health report (service-health.mjs, GET /api/health).
// Everything runs against disposable temp workspaces; no real workspace is read.
import assert from "node:assert/strict";
import http from "node:http";
import { fork } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { acquireSchedulerLease, childEnv, refreshSchedulerLease, releaseSchedulerLease, schedulerLeaseFile } from "./lib/service-supervisor.mjs";
import { SCHEDULER_BOOTSTRAP, probeWebHealth, writeFixtureWorkspace } from "./lib/service-roles.mjs";
import { embeddedSchedulerStatus, publicSchedulerState, schedulerDispatching, startEmbeddedScheduler } from "../../packages/core-lib/src/embedded-scheduler.mjs";
import { buildHealthReport, collectHealth, safeVersion } from "../../packages/core-lib/src/service-health.mjs";
import { describeSchedulerLease } from "../../packages/core-lib/src/scheduler-lease.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-lease-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "scheduler.lease.json");
}

const read = (file) => fs.readFileSync(file, "utf8");
const acquire = (file, instanceId) => acquireSchedulerLease(file, { instanceId });

function workspaceFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-ws-"));
  fs.mkdirSync(path.join(dir, "content"), { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A fake dispatcher: every tick appends {who, pid, t} to the dispatch log, so the
// log shows exactly which process dispatched and when.
function fakeDispatch(log, who, everyMs = 40) {
  const tick = () => fs.appendFileSync(log, JSON.stringify({ who, pid: process.pid, t: Date.now() }) + "\n");
  tick();
  const timer = setInterval(tick, everyMs);
  return { stop: () => clearInterval(timer) };
}

// Both children reach the IPC barrier before either is allowed to acquire.
// Keep the winner's event loop blocked until the parent kills and reaps it.
if (process.argv[2] === "--embedded") {
  // What instrumentation.ts runs, with the fake dispatcher in place of startScheduler.
  const [, , , workspace, log, who] = process.argv;
  let controller = null;
  process.on("message", (m) => {
    if (m === "go") {
      controller = startEmbeddedScheduler({
        workspace,
        env: { DODD_SCHEDULER: process.env.DODD_SCHEDULER },
        start: async () => fakeDispatch(log, who),
        retryMs: 150,
        refreshMs: 100,
        log: () => {},
        logError: () => {},
      });
      process.send({ type: "started" });
    } else if (m === "status") process.send({ type: "status", status: controller?.status() ?? null });
    else if (m === "stop") void (async () => {
      await controller?.stop();
      process.send({ type: "stopped" });
      setTimeout(() => process.exit(0), 20);
    })();
  });
  process.send("ready");
} else if (process.argv[2] === "--supervised") {
  // A synthetic owner using the same lease. The real supervised role is exercised
  // separately below, including standby and takeover.
  const [, , , workspace, log, who] = process.argv;
  process.once("message", () => {
    const file = schedulerLeaseFile(workspace);
    const instanceId = `${process.pid}-supervised`;
    const lease = acquireSchedulerLease(file, { pid: process.pid, instanceId });
    process.send({ type: "lease", ok: lease.ok });
    if (!lease.ok) process.exit(75);
    const dispatch = fakeDispatch(log, who);
    const beat = setInterval(() => {
      if (!refreshSchedulerLease(file, instanceId)) {
        dispatch.stop();
        process.exit(75);
      }
    }, 100);
    process.on("message", (m) => {
      if (m === "stop") {
        clearInterval(beat);
        dispatch.stop();
        releaseSchedulerLease(file, instanceId);
        process.exit(0);
      }
    });
  });
  process.send("ready");
} else if (process.argv[2] === "--contender") {
  const file = process.argv[3];
  process.once("message", () => {
    const result = acquire(file, String(process.pid));
    process.send(result);
    if (result.ok) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
    process.exit(result.ok ? 0 : 75);
  });
  process.send("ready");
} else {
  function contender(file) {
    const child = fork(new URL(import.meta.url), ["--contender", file], { execArgv: [], env: childEnv(), windowsHide: true });
    const message = () => once(child, "message", { signal: AbortSignal.timeout(10000) }).then(([reply]) => reply);
    return { child, ready: message(), message, exit: once(child, "exit") };
  }

  async function race(file, stall) {
    const pair = [contender(file), contender(file)];
    try {
      assert.deepEqual(await Promise.all(pair.map((p) => p.ready)), ["ready", "ready"]);
      const replies = Promise.all(pair.map((p) => p.message()));
      for (const { child } of pair) child.send("acquire");
      const results = await replies;
      assert.equal(results.filter((r) => r.ok).length, 1);
      const winner = pair[results.findIndex((r) => r.ok)].child;
      const owner = JSON.parse(read(file));
      assert.equal(owner.pid, winner.pid);
      assert.equal(owner.instanceId, String(winner.pid));
      if (stall) {
        const before = performance.now();
        await sleep(5200); // beyond the previous five-second lease timeout
        assert.ok(performance.now() - before > 5000);
        process.kill(winner.pid, 0);
        assert.equal(acquire(file, "challenger").ok, false);
        assert.equal(refreshSchedulerLease(file, owner.instanceId), false);
        releaseSchedulerLease(file, owner.instanceId);
        assert.deepEqual(JSON.parse(read(file)), owner);
      }
    } finally {
      for (const { child } of pair) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await Promise.all(pair.map((p) => p.exit));
    }
  }

  test("one winner in ten two-process races, including stalled ownership and crash recovery", async (t) => {
    const file = fixture(t);
    for (let i = 0; i < 10; i++) await race(file, i === 0);
    assert.equal(acquire(file, "successor").ok, true);
    releaseSchedulerLease(file, "successor");
    assert.equal(fs.existsSync(file), false);
  });

  test("empty, malformed and incomplete records fail closed", (t) => {
    const file = fixture(t);
    for (const value of ["", "{", "null", "{}", '{"pid":-1,"instanceId":"old"}']) {
      fs.writeFileSync(file, value);
      assert.equal(acquire(file, "candidate").ok, false);
      assert.equal(read(file), value);
    }
  });

  test("a former owner cannot refresh or release its successor in the same process", (t) => {
    const file = fixture(t);
    assert.equal(acquire(file, "previous").ok, true);
    releaseSchedulerLease(file, "previous");
    assert.equal(acquire(file, "current").ok, true);
    try {
      const owner = read(file);
      assert.equal(refreshSchedulerLease(file, "previous"), false);
      releaseSchedulerLease(file, "previous");
      assert.equal(read(file), owner);
      assert.equal(refreshSchedulerLease(file, "current"), true);
    } finally {
      releaseSchedulerLease(file, "current");
    }
  });

  test("a stale record whose pid was reused by a live process does not block recovery", (t) => {
    const file = fixture(t);
    const now = new Date().toISOString();
    // process.pid is alive but holds no lock for this file: the crash-then-reuse case.
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, instanceId: "crashed", startedAt: now, heartbeatAt: now }));
    assert.equal(acquire(file, "recovered").ok, true);
    try {
      assert.equal(JSON.parse(read(file)).instanceId, "recovered");
    } finally {
      releaseSchedulerLease(file, "recovered");
    }
  });

  test("temporary read denial preserves the record and permits a later retry", (t) => {
    const file = fixture(t);
    assert.equal(acquire(file, "original").ok, true);
    const original = read(file);
    releaseSchedulerLease(file, "original");
    fs.writeFileSync(file, original);
    const reader = fs.readFileSync;
    const denied = t.mock.method(fs, "readFileSync", (name, ...args) => {
      if (name === file) throw Object.assign(new Error("fixture read denied"), { code: "EACCES" });
      return reader(name, ...args);
    });
    assert.equal(acquire(file, "challenger").ok, false);
    assert.ok(denied.mock.calls.some((c) => c.arguments[0] === file));
    denied.mock.restore();
    assert.equal(read(file), original);
    assert.equal(acquire(file, "challenger").ok, true);
    releaseSchedulerLease(file, "challenger");
  });

  // ------------------------------------------- embedded scheduler on the lease ----

  function role(kind, workspace, log, who, env = {}) {
    const child = fork(new URL(import.meta.url), [`--${kind}`, workspace, log, who], {
      execArgv: [],
      env: childEnv({ ...env }),
      windowsHide: true,
    });
    const messages = [];
    const waiters = [];
    child.on("message", (m) => {
      messages.push(m);
      for (const w of [...waiters]) if (w.match(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(m);
      }
    });
    const next = (match) =>
      new Promise((resolve, reject) => {
        const found = messages.find(match);
        if (found) {
          messages.splice(messages.indexOf(found), 1);
          return resolve(found);
        }
        const w = { match, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error(`${who}: no message in time`)), 10000).unref();
      });
    const exit = once(child, "exit");
    return {
      child,
      who,
      exit,
      ready: next((m) => m === "ready"),
      go: () => child.send("go"),
      status: async () => {
        child.send("status");
        return (await next((m) => m?.type === "status")).status;
      },
      next,
      stop: async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        child.send("stop");
        await exit;
      },
      kill: async () => {
        // Hard kill: SIGKILL on POSIX; on Windows Node maps it to TerminateProcess.
        child.kill("SIGKILL");
        await exit;
        return Date.now();
      },
    };
  }

  const ticks = (log) =>
    fs.existsSync(log)
      ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
      : [];
  const by = (log, who) => ticks(log).filter((x) => x.who === who);

  async function until(fn, ms = 8000, step = 25) {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) return v;
      await sleep(step);
    }
  }

  /** Exactly one writer at any time: every tick of `first` precedes every tick of `second`. */
  function assertHandover(log, first, second, killedAt) {
    const a = by(log, first);
    const b = by(log, second);
    assert.ok(a.length > 0, `${first} dispatched`);
    assert.ok(b.length > 0, `${second} took over`);
    const lastA = Math.max(...a.map((x) => x.t));
    const firstB = Math.min(...b.map((x) => x.t));
    assert.ok(lastA <= killedAt, `${first} dispatched after it was killed`);
    assert.ok(firstB > lastA, `overlap: ${second} dispatched at ${firstB} before ${first} stopped at ${lastA}`);
    assert.deepEqual([...new Set(ticks(log).map((x) => x.who))].sort(), [first, second].sort());
  }

  test("supervised owner, embedded standby: one dispatches; a hard-killed owner hands over without overlap", async (t) => {
    const ws = workspaceFixture(t);
    const log = path.join(ws, "dispatch.log");
    const sup = role("supervised", ws, log, "supervised");
    const emb = role("embedded", ws, log, "embedded");
    try {
      await Promise.all([sup.ready, emb.ready]);
      sup.go();
      assert.equal((await sup.next((m) => m?.type === "lease")).ok, true);
      emb.go();
      await emb.next((m) => m?.type === "started");
      const standby = await until(async () => {
        const s = await emb.status();
        return s?.state === "standby" ? s : null;
      });
      assert.equal(standby?.state, "standby");
      assert.equal(standby.reason, "held");
      assert.equal(standby.ownerPid, sup.child.pid, "standby names the live owner");
      assert.match(standby.message, /another scheduler \(pid \d+\) owns dispatch/);
      await sleep(500);
      assert.equal(by(log, "embedded").length, 0, "the standby scheduler never dispatched");
      assert.ok(by(log, "supervised").length > 3);
      const killedAt = await sup.kill();
      const owner = await until(async () => ((await emb.status())?.state === "owner" ? true : null));
      assert.equal(owner, true, "the embedded scheduler took over");
      await until(() => by(log, "embedded").length > 2);
      assertHandover(log, "supervised", "embedded", killedAt);
      const desc = describeSchedulerLease(schedulerLeaseFile(ws));
      assert.equal(desc.state, "held");
      assert.equal(desc.ownerPid, emb.child.pid);
    } finally {
      await emb.stop();
      if (sup.child.exitCode === null && sup.child.signalCode === null) sup.child.kill("SIGKILL");
      await sup.exit;
    }
    assert.equal(fs.existsSync(schedulerLeaseFile(ws)), false, "a clean stop releases the lease record");
  });

  test("two embedded schedulers: one dispatches; a hard-killed owner hands over without overlap", async (t) => {
    const ws = workspaceFixture(t);
    const log = path.join(ws, "dispatch.log");
    const a = role("embedded", ws, log, "a");
    const b = role("embedded", ws, log, "b");
    try {
      await Promise.all([a.ready, b.ready]);
      // Both start in the same instant: exactly one becomes owner.
      a.go();
      b.go();
      await Promise.all([a.next((m) => m?.type === "started"), b.next((m) => m?.type === "started")]);
      const states = await until(async () => {
        const s = [await a.status(), await b.status()].map((x) => x.state).sort();
        return s[0] === "owner" && s[1] === "standby" ? s : null;
      });
      assert.deepEqual(states, ["owner", "standby"]);
      await sleep(400);
      const owner = (await a.status()).state === "owner" ? a : b;
      const other = owner === a ? b : a;
      assert.equal(by(log, other.who).length, 0, "only the owner dispatched");
      const killedAt = await owner.kill();
      assert.equal(await until(async () => ((await other.status()).state === "owner" ? true : null)), true);
      await until(() => by(log, other.who).length > 2);
      assertHandover(log, owner.who, other.who, killedAt);
    } finally {
      for (const r of [a, b]) {
        if (r.child.exitCode === null && r.child.signalCode === null) await r.stop();
      }
    }
  });

  test("embedded owner: the real supervised scheduler role waits on standby, never dispatches, and takes over when the owner exits", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-role-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { workspace: ws } = writeFixtureWorkspace(dir);
    const log = path.join(ws, "dispatch.log");
    const hbFile = path.join(ws, ".dodd", "run", "scheduler.heartbeat.json");
    const schedLog = path.join(ws, ".dodd", "jobs", "scheduler.log");
    const hb = () => {
      try {
        return JSON.parse(fs.readFileSync(hbFile, "utf8"));
      } catch {
        return null;
      }
    };
    const emb = role("embedded", ws, log, "embedded");
    let sup = null;
    try {
      await emb.ready;
      emb.go();
      await until(async () => ((await emb.status()).state === "owner" ? true : null));
      // The real bootstrap (supervisor-roles/scheduler.mjs) with the real @dodd/jobs.
      sup = fork(SCHEDULER_BOOTSTRAP, [], {
        execArgv: [],
        env: childEnv({ DODD_HOME: ws, DODD_SERVICE_TOKEN: "standby-test", DODD_SUPERVISOR_HEARTBEAT_MS: "150", DODD_SCHEDULER_LEASE_RETRY_MS: "150" }),
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true,
      });
      let out = "";
      sup.stdout.on("data", (c) => (out += c));
      sup.stderr.on("data", (c) => (out += c));
      const supExit = once(sup, "exit");
      const standby = await until(() => {
        assert.ok(sup.exitCode === null && sup.signalCode === null,
          `the supervised role reports ready on standby (exit ${sup.exitCode ?? sup.signalCode}; ${out.slice(-400)})`);
        const b = hb();
        return b?.pid === sup.pid && b.ready === true && b.standby === true ? b : null;
      }, 40000, 50);
      assert.ok(standby, `the supervised role reports ready on standby (exit ${sup.exitCode}; ${out.slice(-400)})`);
      assert.equal(standby.ownerPid, emb.child.pid, "standby names the live owner");
      assert.equal(sup.exitCode, null, "the supervised role did not exit (no permanent refusal)");
      await sleep(600);
      assert.equal(JSON.parse(fs.readFileSync(schedulerLeaseFile(ws), "utf8")).pid, emb.child.pid, "the owner keeps the lease");
      assert.equal(fs.existsSync(schedLog) && fs.readFileSync(schedLog, "utf8").includes(`boot: pid ${sup.pid}`), false, "the standby role never started the scheduler");

      await emb.kill();
      const owner = await until(() => {
        const b = hb();
        // Ready once it owns dispatch; catchingUp false once its boot plan has run.
        return b?.pid === sup.pid && b.lease === "owner" && b.ready === true && b.catchingUp === false ? b : null;
      }, 20000, 50);
      assert.ok(owner, `the supervised role took over (${out.slice(-400)})`);
      assert.equal(owner.standby, false);
      assert.equal(JSON.parse(fs.readFileSync(schedulerLeaseFile(ws), "utf8")).pid, sup.pid, "the lease names the supervised role");
      assert.ok(fs.readFileSync(schedLog, "utf8").includes(`boot: pid ${sup.pid}`), "the scheduler started only after the takeover");
      assert.equal(by(log, "embedded").length > 0, true);

      sup.send({ type: "shutdown" });
      const [code] = await supExit;
      assert.equal(code, 0);
      assert.equal(fs.existsSync(schedulerLeaseFile(ws)), false, "a clean stop releases the lease record");
    } finally {
      if (sup && sup.exitCode === null && sup.signalCode === null) {
        const exited = once(sup, "exit");
        sup.kill("SIGKILL");
        await exited;
      }
      if (emb.child.exitCode === null && emb.child.signalCode === null) await emb.stop();
    }
  });

  test("DODD_SCHEDULER=0 never acquires: no start, no lease files, even in a child process", async (t) => {
    const ws = workspaceFixture(t);
    let started = 0;
    const c = startEmbeddedScheduler({ workspace: ws, env: { DODD_SCHEDULER: "0" }, start: async () => (started++, { stop() {} }), log: () => {}, logError: () => {} });
    assert.equal(c.status().state, "disabled");
    assert.equal(embeddedSchedulerStatus().state, "disabled");
    assert.equal(schedulerDispatching(), false);
    await c.stop();
    assert.equal(started, 0);
    assert.equal(fs.existsSync(path.join(ws, ".dodd")), false, "nothing under .dodd/ was created");

    const log = path.join(ws, "dispatch.log");
    const child = role("embedded", ws, log, "disabled", { DODD_SCHEDULER: "0" });
    try {
      await child.ready;
      child.go();
      await child.next((m) => m?.type === "started");
      assert.equal((await child.status()).state, "disabled");
      await sleep(300);
      assert.equal(ticks(log).length, 0);
      assert.equal(fs.existsSync(schedulerLeaseFile(ws)), false);
      assert.equal(fs.existsSync(`${schedulerLeaseFile(ws)}.lock`), false);
      // The lease stays free for a real owner.
      assert.equal(acquireSchedulerLease(schedulerLeaseFile(ws), { instanceId: "after-disabled" }).ok, true);
      releaseSchedulerLease(schedulerLeaseFile(ws), "after-disabled");
    } finally {
      await child.stop();
    }
  });

  test("without node:sqlite the embedded scheduler refuses dispatch with a message and does not throw", async (t) => {
    const ws = workspaceFixture(t);
    let started = 0;
    const errors = [];
    const c = startEmbeddedScheduler({ workspace: ws, env: {}, sqlite: null, start: async () => (started++, { stop() {} }), log: () => {}, logError: (l) => errors.push(l) });
    const s = c.status();
    assert.equal(s.state, "refused");
    assert.equal(s.reason, "sqlite-unavailable");
    assert.match(s.message, /node:sqlite/);
    assert.equal(started, 0);
    assert.equal(schedulerDispatching(s), false);
    assert.ok(errors.some((l) => /node:sqlite/.test(l) && /still serves/.test(l)));
    assert.equal(fs.existsSync(path.join(ws, ".dodd")), false);
    assert.deepEqual(acquireSchedulerLease(path.join(ws, "x.json"), { instanceId: "i", sqlite: null }), { ok: false, owner: null, reason: "sqlite-unavailable" });
    await c.stop();
  });

  test("a failing start releases the lease; a lost lease stops dispatch before standby; stop releases", async (t) => {
    const ws = workspaceFixture(t);
    const file = schedulerLeaseFile(ws);
    const quiet = { log: () => {}, logError: () => {} };
    const failing = startEmbeddedScheduler({ workspace: ws, env: {}, start: async () => { throw new Error(`boom in ${ws}`); }, ...quiet });
    await until(() => failing.status().state === "failed");
    assert.equal(failing.status().state, "failed");
    assert.equal(acquireSchedulerLease(file, { instanceId: "probe" }).ok, true, "the failed scheduler released the lease");
    releaseSchedulerLease(file, "probe");
    await failing.stop();

    // A transient heartbeat failure (fewer than LOST_AFTER_FAILURES in a row) keeps
    // ownership: dispatch is not stopped and the counter resets on the next success.
    {
      let tStops = 0;
      const t1 = startEmbeddedScheduler({ workspace: ws, env: {}, retryMs: 60, refreshMs: 150, start: async () => ({ stop: () => tStops++ }), ...quiet });
      try {
        await until(() => t1.status().ready);
        const original = fs.readFileSync(file, "utf8");
        const at = new Date().toISOString();
        fs.writeFileSync(file, JSON.stringify({ pid: 1, instanceId: "transient", startedAt: at, heartbeatAt: at }));
        await until(() => t1.status().heartbeatFailures >= 1);
        fs.writeFileSync(file, original);
        await until(() => t1.status().heartbeatFailures === 0);
        assert.equal(tStops, 0, "one failed heartbeat must not stop dispatch");
        assert.equal(t1.status().state, "owner");
      } finally {
        await t1.stop();
      }
      assert.equal(fs.existsSync(file), false);
    }

    // A heartbeat that can't be written (a full disk) is not a lost lease, however long it lasts: the SQLite lock is still
    // held, and stopping would end the job that runs.
    {
      let fullStops = 0;
      const errors = [];
      const full = startEmbeddedScheduler({ workspace: ws, env: {}, retryMs: 60, refreshMs: 20, start: async () => ({ stop: () => fullStops++ }), log: () => {}, logError: (line) => errors.push(line) });
      const { fsyncSync } = fs;
      try {
        await until(() => full.status().ready);
        fs.fsyncSync = () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); };
        await until(() => fullStops > 0 || full.status().heartbeatFailures >= 6);
        assert.equal(fullStops, 0, "a full disk must not stop dispatch");
        assert.equal(full.status().state, "owner");
        assert.equal(errors.length, 1, "it is said once");
        assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith(".tmp")), [], "no heartbeat leaves a file behind");
        fs.fsyncSync = fsyncSync;
        await until(() => full.status().heartbeatFailures === 0);
      } finally {
        fs.fsyncSync = fsyncSync;
        await full.stop();
      }
    }

    let starts = 0;
    let stops = 0;
    const c = startEmbeddedScheduler({ workspace: ws, env: {}, retryMs: 60, refreshMs: 40, start: async () => (starts++, { stop: () => stops++ }), ...quiet });
    try {
      await until(() => c.status().ready);
      assert.equal(c.status().state, "owner");
      // Someone rewrote the record: the next refresh fails, dispatch stops first.
      const now = new Date().toISOString();
      fs.writeFileSync(file, JSON.stringify({ pid: 1, instanceId: "intruder", startedAt: now, heartbeatAt: now }));
      await until(() => stops >= 1);
      assert.equal(stops, 1, "the handle stopped when the lease was lost");
      // The lock was released with the lost lease, so the retry takes it back.
      await until(() => starts >= 2 && c.status().state === "owner");
      assert.equal(c.status().state, "owner");
    } finally {
      await c.stop();
    }
    assert.equal(c.status().state, "stopped");
    assert.equal(stops, 2);
    assert.equal(fs.existsSync(file), false);
  });

  test("a lease record that cannot be removed (EPERM) never leaves an unhandled rejection or a stale state", async (t) => {
    const ws = workspaceFixture(t);
    const file = schedulerLeaseFile(ws);
    const rejections = [];
    const onRejection = (r) => rejections.push(r);
    process.on("unhandledRejection", onRejection);
    t.after(() => process.off("unhandledRejection", onRejection));
    const errors = [];
    const opts = { workspace: ws, env: {}, retryMs: 60_000, refreshMs: 60_000, log: () => {}, logError: (l) => errors.push(l) };
    // A Windows sharing violation on the record's unlink, as when a scanner has it open.
    const realUnlink = fs.unlinkSync;
    const denied = t.mock.method(fs, "unlinkSync", (p, ...rest) => {
      if (path.resolve(String(p)) === path.resolve(file)) throw Object.assign(new Error("EPERM: operation not permitted, unlink"), { code: "EPERM" });
      return realUnlink(p, ...rest);
    });

    // The startup-rejection path.
    const failing = startEmbeddedScheduler({ ...opts, start: async () => { throw new Error("boom"); } });
    await until(() => failing.status().state === "failed");
    await sleep(50);
    assert.equal(failing.status().state, "failed", "the final state is published despite the failed unlink");
    assert.ok(errors.some((l) => /could not be removed \(EPERM\)/.test(l)));
    await failing.stop();
    assert.equal(failing.status().state, "stopped");

    // The stop() path.
    const c = startEmbeddedScheduler({ ...opts, start: async () => ({ stop() {} }) });
    await until(() => c.status().ready);
    await c.stop();
    await sleep(50);
    assert.equal(c.status().state, "stopped");
    assert.ok(denied.mock.calls.length >= 2, "both paths hit the failing unlink");
    assert.deepEqual(rejections, [], "no unhandled rejection");

    // The lock itself was closed both times: the stale record does not block a successor.
    denied.mock.restore();
    assert.equal(acquireSchedulerLease(file, { instanceId: "after-eperm" }).ok, true);
    releaseSchedulerLease(file, "after-eperm");
  });

  // ------------------------------------------------------------- /api/health ----

  const ABSOLUTE = [/[A-Za-z]:[\\/]/, /\/Users\//, /\/home\//, /\/tmp\//];
  function assertNoPrivate(json, extra = []) {
    for (const re of ABSOLUTE) assert.doesNotMatch(json, re);
    for (const s of extra) assert.equal(json.includes(s), false, `leaked ${s}`);
  }

  test("health report: embedded shape, scheduler lease, no paths or ids", async (t) => {
    const ws = workspaceFixture(t);
    const c = startEmbeddedScheduler({ workspace: ws, env: {}, start: async () => ({ stop() {} }), log: () => {}, logError: () => {} });
    try {
      await until(() => c.status().ready);
      const report = await collectHealth({
        workspace: ws,
        dashboardDir: path.join(ws, "no-dashboard"),
        version: "0.50.0",
        embedded: embeddedSchedulerStatus(),
        mcpPort: 9, // nothing listens: reported down, not an error
        mcpEnabled: true,
      });
      assert.equal(report.schema, "dodd.health/1");
      assert.equal(report.mode, "embedded");
      assert.equal(report.version, "0.50.0");
      assert.equal(report.buildId, null);
      assert.deepEqual(Object.keys(report.roles).sort(), ["mcp", "scheduler", "web"]);
      for (const r of Object.values(report.roles)) for (const k of ["live", "pid", "uptimeMs"]) assert.ok(k in r, `role has ${k}`);
      assert.equal(report.roles.web.live, true);
      assert.equal(report.roles.web.pid, process.pid);
      assert.equal(report.roles.mcp.live, false);
      const s = report.roles.scheduler;
      assert.equal(s.state, "owner");
      assert.equal(s.live, true);
      assert.equal(s.pid, process.pid);
      assert.equal(s.lease.state, "held");
      assert.equal(s.lease.self, true);
      assert.equal(s.version, "0.50.0");
      assert.equal(s.lease.ownerPid, process.pid);
      const json = JSON.stringify(report);
      assertNoPrivate(json, [ws, path.basename(ws), "embedded-"]);
    } finally {
      await c.stop();
    }
  });

  // A remote-access pack's launch adapter reports the dashboard ready only when
  // /api/health?scope=web names the process it started and the build it verified.
  test("health report: web scope carries this process's pid and the build id of the selected dist dir", async (t) => {
    const ws = workspaceFixture(t);
    const dashboardDir = path.join(ws, "dashboard");
    fs.mkdirSync(path.join(dashboardDir, ".next-custom"), { recursive: true });
    fs.writeFileSync(path.join(dashboardDir, ".next-custom", "BUILD_ID"), "fixture-build_42\n");
    const report = await collectHealth({ workspace: ws, dashboardDir, distDir: ".next-custom", version: "0.52.0",
      embedded: embeddedSchedulerStatus(), mcpPort: 9, mcpEnabled: true, scope: "web" });
    assert.equal(report.schema, "dodd.health/1");
    assert.equal(report.scope, "web");
    assert.equal(report.buildId, "fixture-build_42");
    assert.equal(report.roles.web.buildId, "fixture-build_42");
    assert.equal(report.roles.web.pid, process.pid);
    // The default dist dir has no BUILD_ID here: another build is never reported.
    assert.equal((await collectHealth({ workspace: ws, dashboardDir, version: "0.52.0", embedded: embeddedSchedulerStatus(), mcpPort: 9, scope: "web" })).buildId, null);
  });

  test("health report: supervised mode reads the supervisor status without its secrets", async (t) => {
    const ws = workspaceFixture(t);
    const token = "a1b2c3d4e5f6a7b8c9d0";
    const run = path.join(ws, ".dodd", "run");
    fs.mkdirSync(run, { recursive: true });
    const now = new Date().toISOString();
    // A stand-in for the supervised MCP role on its own recorded port.
    let version = "9.9.9";
    const mcpServer = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "dodd-mcp", version, workspace: ws, codeRoot: path.resolve("."), pid: 222, startedAt: now }));
    });
    await new Promise((r) => mcpServer.listen(0, "127.0.0.1", r));
    t.after(() => mcpServer.close());
    const mcpPort = mcpServer.address().port;
    fs.writeFileSync(path.join(run, "status.json"), JSON.stringify({
      schema: "dodd.supervisor.status/1",
      supervisor: { pid: process.pid, instanceId: "sup-instance-secret", startedAt: now, host: "127.0.0.1", controlPort: 45999 },
      updatedAt: now,
      roles: {
        web: { kind: "web", state: "ready", pid: 111, uptimeMs: 5000, restarts: 0, crashes: 0, logTail: [`[stdout] serving ${ws}`] },
        mcp: { kind: "mcp", state: "ready", pid: 222, port: mcpPort, uptimeMs: 4000, restarts: 1, crashes: 1, logTail: [`token=${token}`] },
        scheduler: { kind: "scheduler", state: "refused", refused: { code: "scheduler-already-owned", message: `role exited 75; not restarted (${ws})` }, pid: null, uptimeMs: null, restarts: 0, crashes: 0, logTail: [ws] },
      },
    }));
    const now2 = new Date().toISOString();
    fs.writeFileSync(schedulerLeaseFile(ws), JSON.stringify({ pid: process.pid, instanceId: `${process.pid}-${token}`, startedAt: now2, heartbeatAt: now2 }));
    // mcpPort 9 is the "shared" port: supervised mode must probe the recorded one instead.
    const opts = { workspace: ws, dashboardDir: ws, version: "0.50.0", embedded: null, mcpPort: 9 };
    const report = await collectHealth(opts);
    assert.equal(report.mode, "supervised");
    assert.equal(report.roles.mcp.pid, 222);
    assert.equal(report.roles.mcp.live, true);
    assert.equal(report.roles.mcp.restarts, 1);
    assert.equal(report.roles.mcp.version, "9.9.9", "version from the supervised MCP's own port");
    assert.equal(report.roles.scheduler.version, "0.50.0");
    assert.equal(report.roles.scheduler.state, "refused");
    assert.equal(report.roles.scheduler.refused, "scheduler-already-owned", "the allowlisted code from the supervisor's {code, message}");
    assert.equal(report.roles.scheduler.dispatching, false);
    assert.equal(report.roles.scheduler.lease.ownerPid, process.pid);
    assert.equal(report.roles.scheduler.lease.self, false, "a record without a held lock is not ours");
    assert.deepEqual(Object.keys(report.supervisor).sort(), ["pid", "startedAt", "updatedAt"]);
    assertNoPrivate(JSON.stringify(report), [ws, token, "sup-instance-secret", "45999", "logTail", "instanceId"]);
    version = "customer.example";
    assert.equal((await collectHealth(opts)).roles.mcp.version, null, "the remote MCP version cannot carry arbitrary text");

    // A stale status file (old updatedAt) falls back to the embedded view.
    const old = new Date(Date.now() - 60_000).toISOString();
    const doc = JSON.parse(fs.readFileSync(path.join(run, "status.json"), "utf8"));
    fs.writeFileSync(path.join(run, "status.json"), JSON.stringify({ ...doc, updatedAt: old }));
    const stale = await collectHealth({ ...opts, version: null, mcpEnabled: false });
    assert.equal(stale.mode, "embedded");
    assert.equal(stale.roles.mcp.state, "disabled");
    assert.equal(stale.roles.scheduler.state, "unknown");
  });

  test("health and pause scheduler status use fixed messages and allowlisted fields", (t) => {
    const ws = workspaceFixture(t);
    const unc = String.raw`\\PRIVATEHOST\finance\accounts.db`;
    const failed = { state: "failed", reason: "start-failed", message: `startup error ${unc} ${ws}`, since: unc, ready: false };
    const report = buildHealthReport({
      self: { pid: 1, uptimeMs: 1 },
      embedded: failed,
    });
    assert.equal(report.roles.scheduler.live, false);
    const pause = publicSchedulerState(failed); // also used by GET /api/jobs/pause
    assert.equal(pause.message, "the scheduler failed to start; the reason is in the local log, and a restart retries");
    assert.equal(report.roles.scheduler.message, pause.message);
    assertNoPrivate(JSON.stringify({ report, pause }), [ws, "PRIVATEHOST", "finance", "accounts.db"]);
    assert.equal(publicSchedulerState({ state: "failed", reason: unc }).reason, "other");
    assert.equal(safeVersion("v0.50.0-rc.1+build.9"), "v0.50.0-rc.1+build.9");
    for (const value of ["private.example", "9.9.9\n", "9.9.9-rc..1", unc]) assert.equal(safeVersion(value), null);
    // Standby behind a live owner: a dispatcher is live for the workspace, not here.
    const lease = { state: "held", ownerPid: 999, ownerLive: true, self: false, startedAt: null, heartbeatAt: null };
    const standby = buildHealthReport({ self: { pid: 1, uptimeMs: 1 }, embedded: { state: "standby", reason: "held", ready: false }, lease }).roles.scheduler;
    assert.deepEqual([standby.live, standby.dispatchingHere, standby.pid, standby.state], [true, false, 999, "standby"]);
    const orphan = buildHealthReport({ self: { pid: 1, uptimeMs: 1 }, embedded: { state: "standby", reason: "unreadable", ready: false }, lease: { ...lease, state: "unreadable", ownerLive: false, ownerPid: null } }).roles.scheduler;
    assert.deepEqual([orphan.live, orphan.pid], [false, null]);
  });

  test("web readiness uses health's web scope and never probes stalled MCP", async (t) => {
    const ws = workspaceFixture(t);
    let mcpRequests = 0;
    const mcp = http.createServer(() => { mcpRequests++; }); // deliberately never responds
    await new Promise((r) => mcp.listen(0, "127.0.0.1", r));
    t.after(() => { mcp.closeAllConnections(); mcp.close(); });

    let override = null;
    const scopes = [];
    const web = http.createServer(async (req, res) => {
      const scope = new URL(req.url, "http://localhost").searchParams.get("scope");
      scopes.push(scope);
      const report = override ?? await collectHealth({ workspace: ws, dashboardDir: ws, scope, mcpPort: mcp.address().port });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(report));
    });
    await new Promise((r) => web.listen(0, "127.0.0.1", r));
    t.after(() => web.close());
    const { port } = web.address();
    const ok = await probeWebHealth(port);
    assert.equal(ok.ok, true);
    assert.deepEqual(scopes, ["web"]);
    assert.equal(mcpRequests, 0);
    const full = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json());
    assert.ok(mcpRequests > 0, "full health does probe MCP");
    assert.equal(full.roles.mcp.reason, "no-answer");
    override = { hello: "world" };
    assert.equal((await probeWebHealth(port)).ok, false);
  });
}
