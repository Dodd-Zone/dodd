// The real startScheduler under the scheduler-lease controller
// (@dodd/core-lib/embedded-scheduler, what the dashboard and the supervised role
// run). Called from selftest.ts. Synthetic code root and workspace in a temp
// folder, trivial node jobs (no Claude), cron timers swapped for one-second ones
// through the cronSchedule seam where a live fire is needed.
//
// What it pins down:
//   - a startup that fails after one cron task is registered leaves no task, no
//     open run-state store and no lease behind (an invalid timezone is skipped);
//   - stop() or a lost lease during boot catch-up dispatches nothing more, lets
//     the running catch-up finish and be recorded, and releases the lease only then;
//   - a lost lease while a cron run is executing records that run's outcome before
//     the store closes and the lease is released.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import cron from "node-cron";
import { openRunStore } from "@dodd/run-state";
import { startEmbeddedScheduler } from "@dodd/core-lib/embedded-scheduler";
import { acquireSchedulerLease, releaseSchedulerLease, schedulerLeaseFile } from "@dodd/core-lib/scheduler-lease";
import { startScheduler, type SchedulerOptions } from "./scheduler.ts";

type Check = (name: string, cond: boolean, detail?: string) => void;
type Job = { name: string; ms?: number; timezone?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 15000, step = 25): Promise<boolean> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) return false;
    await sleep(step);
  }
  return true;
}
const quiet = { log: () => {}, logError: () => {} };

/** A code root with one module of node jobs, a workspace, and an events log the jobs append to. */
function fixture(base: string, jobs: Job[], { seen = true } = {}) {
  const code = join(base, "code");
  const ws = join(base, "ws");
  const events = join(base, "events.log");
  mkdirSync(join(code, "modules", "t"), { recursive: true });
  mkdirSync(join(ws, "content"), { recursive: true });
  writeFileSync(join(ws, "dodd.config.yaml"), "{}\n");
  writeFileSync(join(code, "modules", "t", "dodd.module.yaml"), "name: t\n");
  writeFileSync(
    join(code, "job.mjs"),
    [
      'import fs from "node:fs";',
      "const [log, name, ms] = process.argv.slice(2);",
      'fs.appendFileSync(log, JSON.stringify({ name, ev: "start", pid: process.pid, t: Date.now() }) + "\\n");',
      "await new Promise((r) => setTimeout(r, Number(ms)));",
      'fs.appendFileSync(log, JSON.stringify({ name, ev: "done", pid: process.pid, t: Date.now() }) + "\\n");',
      "",
    ].join("\n"),
  );
  // A day two months ahead: no live fire during the test, and the previous
  // period (unhandled) is a catch-up for a job the store has seen.
  const month = ((new Date().getUTCMonth() + 2) % 12) + 1;
  for (const j of jobs) {
    const dir = join(code, "modules", "t", "jobs", j.name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "config.yaml"),
      JSON.stringify({
        name: j.name,
        type: "cache-writer",
        outputs: [`.dodd/cache/${j.name}.json`],
        frequency: "yearly",
        cron: `15 9 1 ${month} *`,
        timezone: j.timezone ?? "UTC",
        runner: "node",
        model: "none",
        exec: { command: "node", args: ["job.mjs", events, j.name, String(j.ms ?? 0)] },
        display: { name: j.name, label: "T", color: "#111111" },
        timeoutMin: 1,
        enabled: true,
        managedBy: "jobs",
      }),
    );
  }
  const dbPath = join(ws, ".dodd", "jobs", "run-state.db");
  mkdirSync(join(ws, ".dodd", "jobs"), { recursive: true });
  if (seen) {
    const store = openRunStore(dbPath);
    for (const j of jobs) store.setNextDue(j.name, "2020-01-01T00:00:00.000Z");
    store.close();
  }
  const evs = () =>
    existsSync(events)
      ? readFileSync(events, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { name: string; ev: string; t: number })
      : [];
  const lastRunRow = (name: string) => {
    const store = openRunStore(dbPath);
    try {
      return store.getLastRun(name);
    } finally {
      store.close();
    }
  };
  const lastRun = (name: string) => lastRunRow(name)?.status ?? null;
  const walClosed = () => !existsSync(`${dbPath}-wal`) || statSync(`${dbPath}-wal`).size === 0;
  return { code, ws, dbPath, evs, lastRun, lastRunRow, walClosed, lease: schedulerLeaseFile(ws) };
}

/** Whether another owner could take the lease right now (taken and released at once). */
function leaseFree(file: string): boolean {
  const instanceId = `contender-${Date.now()}`;
  const r = acquireSchedulerLease(file, { instanceId });
  if (!r.ok) return false;
  releaseSchedulerLease(file, instanceId);
  return true;
}

/** Make the lease record someone else's: the owner's next refreshes fail (lost lease). */
function tamper(file: string): void {
  const at = new Date().toISOString();
  writeFileSync(file, JSON.stringify({ pid: 1, instanceId: "intruder", startedAt: at, heartbeatAt: at }));
}

async function withHome<T>(ws: string, fn: () => Promise<T>): Promise<T> {
  const old = process.env.DODD_HOME;
  const legacy = process.env.JARVIS_HOME;
  process.env.DODD_HOME = ws;
  delete process.env.JARVIS_HOME;
  try {
    return await fn();
  } finally {
    if (old === undefined) delete process.env.DODD_HOME;
    else process.env.DODD_HOME = old;
    if (legacy !== undefined) process.env.JARVIS_HOME = legacy;
  }
}

export async function handoverChecks(dir: string, check: Check): Promise<void> {
  // A real scheduler process and store. Simulate Next exiting before its async
  // cleanup completes. Windows Node cannot send a console SIGINT with child.kill().
  for (const how of ["signal", "hard-kill"] as const) {
    const jobs = [{ name: "a-catchup", ms: 1500 }];
    if (how === "hard-kill") jobs.push({ name: "b-missed", ms: 0 });
    const f = fixture(join(dir, `exit-${how}`), jobs);
    const program = `
      import { startEmbeddedScheduler } from "@dodd/core-lib/embedded-scheduler";
      import { startScheduler } from "./src/scheduler.ts";
      const [workspace, repoRoot, dbPath] = process.argv.slice(1);
      process.on("SIGINT", () => process.exit(0));
      process.on("message", () => process.emit("SIGINT"));
      const controller = startEmbeddedScheduler({
        workspace,
        start: (signal) => startScheduler({ repoRoot, dbPath, signal, drainMs: 0, leaseOwned: true }),
      });
      process.prependOnceListener("SIGINT", () => void controller.stop());
    `;
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program, f.ws, f.code, f.dbPath], {
      env: { ...process.env, DODD_HOME: f.ws },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    const exited = once(child, "exit");
    try {
      const started = await until(() => f.evs().some((e) => e.ev === "start"));
      const running = f.lastRunRow("a-catchup");
      check(`handover ${how}: catch-up records its slot before shutdown`,
        started && running?.status === "running" && !!running.scheduledAt && running.scheduledAt < running.startedAt);
      const stopAt = Date.now();
      if (how === "hard-kill") child.kill("SIGKILL");
      else if (process.platform === "win32") child.send("SIGINT");
      else child.kill("SIGINT");
      await exited;
      check(`handover ${how}: bounded exit and available lease`, Date.now() - stopAt < 3000 && leaseFree(f.lease));
      if (how === "signal") {
        const row = f.lastRunRow("a-catchup");
        check("handover signal: interrupted outcome persisted before lease takeover", row?.status === "failed" && /interrupted/.test(row.error ?? ""), JSON.stringify(row));
      }
      await withHome(f.ws, async () => {
        const successor = startEmbeddedScheduler({
          workspace: f.ws,
          start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal, leaseOwned: true }),
          ...quiet,
        });
        try {
          await until(() => successor.status().ready);
          const row = f.lastRunRow("a-catchup");
          check(`handover ${how}: successor records interruption and does not replay the period`,
            successor.status().ready && row?.status === "failed" && /interrupted/.test(row.error ?? "")
              && f.evs().filter((e) => e.ev === "start" && e.name === "a-catchup").length === 1);
          if (how === "hard-kill") {
            const sibling = f.lastRunRow("b-missed");
            check("handover hard-kill: successor runs the other job's missed slot once",
              successor.status().ready && sibling?.status === "success" && sibling.scheduledAt === row?.scheduledAt &&
                f.evs().filter((e) => e.ev === "start" && e.name === "b-missed").length === 1);
          }
        } finally {
          await successor.stop();
        }
      });
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    }
  }

  // 1. Partial startup failure: the first task registers, the second throws.
  {
    const f = fixture(join(dir, "partial"), [{ name: "a-first" }, { name: "b-second" }], { seen: false });
    let calls = 0;
    let fires = 0;
    const tasks: Array<{ stop(): unknown }> = [];
    const flaky: SchedulerOptions["cronSchedule"] = (_expr, fn, opts) => {
      if (++calls === 2) throw new Error("injected: the second registration fails");
      const t = cron.schedule("* * * * * *", (ctx) => { fires++; fn(ctx); }, opts);
      tasks.push(t);
      return t;
    };
    await withHome(f.ws, async () => {
      const errors: string[] = [];
      const c = startEmbeddedScheduler({
        workspace: f.ws,
        start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal, cronSchedule: flaky }),
        log: () => {},
        logError: (l) => errors.push(l),
      });
      try {
        await until(() => c.status().state === "failed");
        check("handover: a startup failing after one registration ends in state failed", c.status().state === "failed" && calls === 2 && tasks.length === 1, `${c.status().state} calls=${calls}`);
        check("handover: the failed start released the lease", leaseFree(f.lease));
        await sleep(1500); // a leaked one-second task would fire here
        check("handover: no cron task registered before the failure fires afterwards", fires === 0, `fires=${fires}`);
        check("handover: the failed start closed the run-state store (WAL closed)", f.walClosed());
        check("handover: the raw start error stays in the local log, not in the status", errors.some((l) => l.includes("injected")) && !String(c.status().message).includes("injected"));
      } finally {
        for (const task of tasks) task.stop();
        await c.stop();
      }
    });
  }

  // 1b. The reviewer's reproduction: a valid job, then one with an unknown timezone.
  {
    const f = fixture(join(dir, "badtz"), [{ name: "a-valid" }, { name: "b-badtz", timezone: "Not/AZone" }], { seen: false });
    await withHome(f.ws, async () => {
      const c = startEmbeddedScheduler({ workspace: f.ws, start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal }), ...quiet });
      await until(() => c.status().ready || c.status().state === "failed");
      const log = readFileSync(join(f.ws, ".dodd", "jobs", "scheduler.log"), "utf8");
      check(
        "handover: an unknown timezone is skipped before anything registers; the scheduler starts",
        c.status().state === "owner" && c.status().ready &&
          /cannot schedule b-badtz: unknown time zone[\s\S]*scheduled a-valid/.test(log) && !/scheduled b-badtz/.test(log),
        c.status().state,
      );
      await c.stop();
      check("handover: stop released the lease and closed the store", leaseFree(f.lease) && f.walClosed());
    });
  }

  // 1c. A first start seeds the jobs and runs nothing; the next start finds nothing to
  // catch up either (docs/jobs.md: a seeded job is "recorded, not run").
  {
    const f = fixture(join(dir, "seed-restart"), [{ name: "a-seeded" }, { name: "b-seeded" }], { seen: false });
    await withHome(f.ws, async () => {
      const boot = async () => {
        const c = startEmbeddedScheduler({ workspace: f.ws, start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal }), ...quiet });
        await until(() => c.status().ready || c.status().state === "failed");
        await c.stop();
        return readFileSync(join(f.ws, ".dodd", "jobs", "scheduler.log"), "utf8");
      };
      const first = await boot();
      check("seed: the first start seeds both jobs and runs nothing", /seed a-seeded/.test(first) && /seed b-seeded/.test(first) && f.evs().length === 0);
      const second = await boot();
      const row = f.lastRunRow("a-seeded");
      check("seed: the passed fire is recorded as skipped, with the reason", row?.status === "skipped" && /seeded on first start/.test(row.error ?? "") && !!row.scheduledAt, JSON.stringify(row));
      check("seed: the next start catches up nothing and runs nothing", !/catchup (a|b)-seeded/.test(second) && /handled a-seeded/.test(second) && f.evs().length === 0, second);
    });
  }

  // 2. stop() or a lost lease during boot catch-up.
  for (const how of ["stop", "lease-lost"] as const) {
    const f = fixture(join(dir, `catchup-${how}`), [{ name: "a-catchup", ms: 1500 }, { name: "b-catchup", ms: 1500 }]);
    await withHome(f.ws, async () => {
      const c = startEmbeddedScheduler({
        workspace: f.ws,
        start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal }),
        retryMs: 600_000, // stay on standby after a loss
        refreshMs: 40,
        ...quiet,
      });
      const started = await until(() => f.evs().some((e) => e.ev === "start"));
      const first = f.evs().find((e) => e.ev === "start")?.name ?? "";
      const other = first === "a-catchup" ? "b-catchup" : "a-catchup";
      let stopped: Promise<void> | null = null;
      if (how === "stop") stopped = c.stop();
      else tamper(f.lease);
      await until(() => c.status().state === "stopping", 5000, 5);
      // While the catch-up run is still executing, no successor may take over.
      let heldDuringDrain = true;
      const completed = await until(() => {
        if (f.evs().some((e) => e.name === first && e.ev === "done")) return true;
        if (leaseFree(f.lease)) heldDuringDrain = false;
        return false;
      }, 5000, 50);
      if (stopped) await stopped;
      else await until(() => c.status().state === "standby");
      await sleep(300);
      const evs = f.evs();
      check(`handover (${how} during catch-up): the run in progress finished`, started && completed);
      check(`handover (${how} during catch-up): the next catch-up job never started`, !evs.some((e) => e.name === other), JSON.stringify(evs));
      check(`handover (${how} during catch-up): the lease stayed held until the run finished`, heldDuringDrain);
      check(
        `handover (${how} during catch-up): then the lease is free and the state is ${how === "stop" ? "stopped" : "standby"}`,
        leaseFree(f.lease) && c.status().state === (how === "stop" ? "stopped" : "standby"),
        c.status().state,
      );
      check(`handover (${how} during catch-up): the run's outcome was recorded, store closed`, f.lastRun(first) === "success" && f.lastRun(other) === null && f.walClosed(), `${f.lastRun(first)}`);
      await c.stop();
    });
  }

  // 3. A lost lease while a cron run executes: the outcome is recorded first.
  {
    const f = fixture(join(dir, "cron-loss"), [{ name: "c-cron", ms: 1500 }], { seen: false });
    const everySecond: SchedulerOptions["cronSchedule"] = (_expr, fn, opts) => cron.schedule("* * * * * *", fn, opts);
    await withHome(f.ws, async () => {
      const c = startEmbeddedScheduler({
        workspace: f.ws,
        start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal, cronSchedule: everySecond }),
        retryMs: 600_000,
        refreshMs: 40,
        ...quiet,
      });
      await until(() => f.evs().some((e) => e.ev === "start"));
      tamper(f.lease);
      await until(() => c.status().state === "stopping", 5000, 5);
      let heldDuringDrain = true;
      const completed = await until(() => {
        if (f.evs().some((e) => e.ev === "done")) return true;
        if (leaseFree(f.lease)) heldDuringDrain = false;
        return false;
      }, 5000, 50);
      await until(() => c.status().state === "standby");
      await sleep(1500); // a live task would fire again here
      const starts = f.evs().filter((e) => e.ev === "start").length;
      check("handover (lease lost mid-run): the run's outcome was recorded before the store closed", f.lastRun("c-cron") === "success", String(f.lastRun("c-cron")));
      check("handover (lease lost mid-run): the lease stayed held until the run finished", completed && heldDuringDrain);
      check("handover (lease lost mid-run): nothing dispatched after the loss; standby, lease free", starts === 1 && c.status().state === "standby" && leaseFree(f.lease) && f.walClosed(), `starts=${starts} ${c.status().state}`);
      await c.stop();
    });
  }

  {
    const f = fixture(join(dir, "bounded-drain"), [{ name: "slow-catchup", ms: 4500 }]);
    await withHome(f.ws, async () => {
      const c = startEmbeddedScheduler({
        workspace: f.ws,
        start: (signal) => startScheduler({ repoRoot: f.code, dbPath: f.dbPath, signal, drainMs: 100 }),
        ...quiet,
      });
      const started = await until(() => f.evs().some((e) => e.ev === "start"));
      await c.stop();
      const row = f.lastRunRow("slow-catchup");
      check("handover (drain deadline): cancellation was recorded before release",
        started && row?.status === "failed" && row.error === "cancelled during scheduler shutdown" &&
          f.walClosed() && leaseFree(f.lease) && !f.evs().some((e) => e.ev === "done"), String(row?.error));
    });
  }
}
