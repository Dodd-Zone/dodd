// @selftest react-server
// Self-test: a job is "late" only while its scheduler is dispatching (not off, not paused). The one rule
// (lib/job-health.ts, jobIsLate) feeds the Late chip, Needs you (lib/data/attention.ts) and the brief.
// Run: node --conditions=react-server --import tsx scripts/job-late.selftest.ts
import assert from "node:assert/strict";
import type { JobWithState } from "@dodd/jobs";
import { buildAttention } from "../lib/data/attention.ts";
import { jobIsLate } from "../lib/job-health.ts";

const job = { name: "digest", managedBy: "jobs", enabled: true, cron: "0 7 * * *", late: true, nextDueAt: new Date(Date.now() - 3 * 86400_000).toISOString(), consecutiveFailures: 0, lastRun: { status: "success" } } as unknown as JobWithState;
const lateItems = (over: { schedulerRunning?: boolean; jobsPaused?: boolean }) =>
  buildAttention({ jobs: [job], reports: [], inbound: null, ci: null, rules: [], ...over }).filter((i) => i.id === "job:digest:late");

assert.equal(jobIsLate(job, true), true);
assert.equal(jobIsLate(job, false), false, "not late when the scheduler is off or paused");
assert.equal(jobIsLate({ ...job, enabled: false }, true), false, "a switched-off job is never late");
assert.equal(jobIsLate({ ...job, managedBy: "cron" }, true), false, "another scheduler's job is never late here");
assert.equal(lateItems({}).length, 1, "Needs you lists a late job on a running scheduler");
assert.equal(lateItems({ schedulerRunning: false }).length, 0, "no late item with the scheduler off");
assert.equal(lateItems({ jobsPaused: true }).length, 0, "no late item while jobs are paused");

// Failed three times: by the rule of the count and of System > Jobs, a skipped run after them ends it here, too.
const failing = (status: string) => buildAttention({ jobs: [{ ...job, late: false, consecutiveFailures: 3, lastRun: { status } } as unknown as JobWithState], reports: [], inbound: null, rules: [] }).map((i) => i.id);
assert.deepEqual([failing("failed"), failing("skipped")], [["job:digest:failing"], []], "Needs you and the count of failing jobs say the same");

// A broken task file has no due date left to be overdue by, so it gets its own row.
const bad = { id: "T-0099", title: "Broken task file: T-0099-x.md", status: "todo", category: "open", owner: "me", broken: "the file is empty", path: "tasks/T-0099-x.md" };
assert.deepEqual(
  buildAttention({ jobs: [], reports: [], inbound: null, rules: [], tasks: [bad as never] }).map((r) => [r.id, r.reason]),
  [["task:T-0099:broken", "task T-0099 can't be read (the file is empty); repair content/tasks/T-0099-x.md by hand"]],
  "Needs you names a broken task file and the reason",
);
console.log("job-late selftest: 9 checks ok");
