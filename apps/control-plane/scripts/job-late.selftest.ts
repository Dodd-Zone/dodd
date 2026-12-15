// Self-test: a job is "late" only while its scheduler is dispatching (not off, not paused). The one rule
// (lib/job-health.ts, jobIsLate) feeds the Late chip, Needs you (lib/data/attention.ts) and the brief.
// Run: node --conditions=react-server --import tsx scripts/job-late.selftest.ts
import assert from "node:assert/strict";
import type { JobWithState } from "@dodd/jobs";
import { buildAttention } from "../lib/data/attention.ts";
import { jobIsLate } from "../lib/job-health.ts";

const job = { name: "digest", managedBy: "jobs", enabled: true, cron: "0 7 * * *", late: true, nextDueAt: new Date(Date.now() - 3 * 86400_000).toISOString(), consecutiveFailures: 0, lastRun: { status: "success" } } as unknown as JobWithState;
const lateItems = (over: { schedulerRunning?: boolean; jobsPaused?: boolean }) =>
  buildAttention({ jobs: [job], reports: [], inbound: null, ci: null, investigations: [], rules: [], ...over }).filter((i) => i.id === "job:digest:late");

assert.equal(jobIsLate(job, true), true);
assert.equal(jobIsLate(job, false), false, "not late when the scheduler is off or paused");
assert.equal(jobIsLate({ ...job, enabled: false }, true), false, "a switched-off job is never late");
assert.equal(jobIsLate({ ...job, managedBy: "cron" }, true), false, "another scheduler's job is never late here");
assert.equal(lateItems({}).length, 1, "Needs you lists a late job on a running scheduler");
assert.equal(lateItems({ schedulerRunning: false }).length, 0, "no late item with the scheduler off");
assert.equal(lateItems({ jobsPaused: true }).length, 0, "no late item while jobs are paused");
console.log("job-late selftest: 7 checks ok");
