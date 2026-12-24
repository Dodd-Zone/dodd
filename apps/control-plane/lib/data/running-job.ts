import "server-only";

// Which job ends when this dashboard is stopped. Only one job runs at a time in a workspace: it holds <state>/jobs/jobs.lock with its name and
// the process it runs in (services/jobs/src/execute.ts). A job of the dashboard's own process, or of a role beside it that its supervisor
// started, ends with it. One that somebody started in a terminal has a process of its own and goes on, so nobody has to be asked for it.
// Pinned by scripts/restart-asks.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { pidAlive } from "@dodd/core-lib/scheduler-lease";
import { readSupervisorStatus } from "@dodd/core-lib/service-health";
import { STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import type { RunningJob } from "@/lib/restart-words";

/** A process that began this much after the lock was taken is another one with the same number. */
const SAME_MS = 2_000;
const UNKNOWN: RunningJob = { job: null };

function lock(): { pid: number; at: number; job: string } | "none" | "unread" {
  try {
    const { pid, startedAt, label } = JSON.parse(fs.readFileSync(path.join(STATE_ROOT, "jobs", "jobs.lock"), "utf8")) as Record<string, unknown>;
    const at = Date.parse(String(startedAt));
    return Number.isInteger(pid) && !Number.isNaN(at) && typeof label === "string" && label ? { pid: pid as number, at, job: label } : "unread";
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "none" : "unread";
  }
}

/** The job that a restart or an update would stop now. Null: none. Its `job` is null where nobody can tell. */
export async function runningJob(): Promise<RunningJob | null> {
  let held = lock();
  if (held === "unread") {
    // A job that starts this moment has made the file and not written it yet.
    await new Promise((go) => setTimeout(go, 150));
    held = lock();
  }
  if (held === "none") return null;
  if (held === "unread") return UNKNOWN;
  const { pid, at, job } = held;
  if (!pidAlive(pid)) return null; // what a crash left behind
  const itsOwn = (began: number) => !(began > at + SAME_MS);
  if (pid === process.pid) return itsOwn(Date.now() - process.uptime() * 1000) ? { job } : null;
  const status = readSupervisorStatus(WORKSPACE_ROOT) as { roles: Record<string, { pid?: number | null; startedAt?: string | null }> } | null;
  if (status) {
    const role = Object.values(status.roles).find((r) => r?.pid === pid);
    return role && itsOwn(Date.parse(String(role.startedAt))) ? { job } : null;
  }
  // This dashboard starts no jobs itself, so a supervisor may, and that one doesn't say which processes are its own.
  return process.env.DODD_SCHEDULER === "0" ? UNKNOWN : null;
}
