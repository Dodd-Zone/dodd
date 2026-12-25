// Self-test: what the Jobs list says about a job, without a browser (lib/job-health.ts, lib/job-schedule.ts, lib/job-groups.ts).
//   - a row's state is one rule: failing is the counter's (this scheduler runs it, it is on, its latest run failed), and each
//     state that a row names is one that ?status= finds, or none;
//   - a schedule is told at the time it is in the workspace, days included, and with the job's own zone where that can't be said;
//   - what is wrong with a job, a run's state, tokens and the clocks of a schedule are said in words (components/jobs/troubles.ts);
//   - the jobs stand by source and purpose, whatever their state is.
// The rest is in e2e/specs/33-jobs-list.spec.mjs. Run: node --import tsx scripts/jobs-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCron } from "../lib/format/display";
import { CORE_SOURCE, inJobOrder, OTHER_GROUP, purposeOf, sourceForDir } from "../lib/job-groups";
import { SCHEDULER_REASONS, SCHEDULER_STATES } from "@dodd/core-lib/embedded-scheduler";
import { jobFails, jobRunner, jobStatus, jobSummary, runsLine, runStatus, tokenWords, whyOff } from "../lib/job-health";
import { clockWords, scheduleWords, shiftCron, wouldRun } from "../lib/job-schedule";
import type { JobState } from "../lib/types";

const state = (over: Partial<Omit<JobState, "lastRun">> & { lastRun?: unknown } = {}) =>
  ({ name: "digest", display: { name: "digest" }, runner: "node", managedBy: "jobs", enabled: true, late: false, scheduleError: null, lastRun: { status: "success" }, ...over }) as unknown as JobState;
const says = (over: Parameters<typeof state>[0] | null, firing = true, invalid?: string) => {
  const { label, is } = jobStatus({ state: over && state(over), invalid }, firing);
  return [label, ...is].join(" ");
};

test("a job's state is one rule", () => {
  assert.equal(says({}), "On on");
  assert.equal(says({ lastRun: null }), "On on", "one that never ran is on");
  assert.equal(says({ enabled: false }), "Off off");
  assert.equal(says({ lastRun: { status: "failed" } }), "Failed failing on");
  assert.equal(says({ lastRun: { status: "failed" }, late: true }), "Failed failing on", "a failing one says so, whatever else it is");
  assert.equal(says({ lastRun: { status: "failed" }, enabled: false }), "Off off", "one that is off is not failing");
  assert.equal(says({ lastRun: { status: "failed" }, managedBy: "cron" }), "Runs elsewhere");
  assert.equal(says({ lastRun: { status: "running" } }), "Running on", "a run on its way hides the failure before it");
  assert.equal(says({ lastRun: { status: "running" }, enabled: false }), "Running off", "Run now on a job that is off");
  assert.equal(says({ late: true }), "Late on");
  assert.equal(says({ late: true }, false), "On on", "nothing was due to start it");
  assert.equal(says({ lastRun: { status: "success", degraded: true } }), "Check result on");
  assert.equal(says({ scheduleError: "no such zone" }), "Not scheduled on");
  assert.equal(says({ scheduleError: "no such zone", late: true }), "Not scheduled on", "why it is late");
  assert.equal(says(null), "State unknown");
  assert.deepEqual(jobStatus({ state: null, restart: "added" }, true), { kind: "waiting", label: "Restart needed", is: [] }, "a new job has no state before the restart");
  assert.equal(jobStatus({ state: state(), restart: "changed" }, true).label, "On", "the old definition still runs");
  assert.equal(says({}, true, "frequency: Required"), "Can't be read");
});

test("what is wrong with a job", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { troubles } = await import("../components/jobs/troubles");
  const clock = { now: Date.parse("2026-12-23T10:00:00Z"), timeZone: "Asia/Yerevan" };
  const wrong = (over: Parameters<typeof state>[0] | null, more: Partial<Parameters<typeof troubles>[0]> = {}) => troubles({ state: over && state(over), restart: null, starts: true, held: Boolean(more.invalid), ...more }, clock).map((t) => [t.tone, t.text, t.more?.reason]);
  assert.deepEqual(wrong({}), []);
  assert.deepEqual(wrong(null), [], "what can't be read is said elsewhere");
  assert.deepEqual(wrong({ lastRun: { status: "failed", error: "exit 1: the index is locked" } }), [["error", "The last run failed: exit 1: the index is locked", undefined]]);
  assert.deepEqual(wrong({ lastRun: { status: "failed", error: "exit 1\nat line 3" }, consecutiveFailures: 3 }), [["error", "The last 3 runs failed: exit 1", "exit 1\nat line 3"]], "a long error is whole in the fold");
  assert.deepEqual(wrong({ lastRun: { status: "failed", error: null } }), [["error", "The last run failed.", undefined]]);
  assert.deepEqual(wrong({ lastRun: { status: "failed", error: "x" }, enabled: false }), [], "one that is off is not failing");
  const late = { late: true, nextDueAt: "2026-12-23T07:00:00Z" };
  assert.deepEqual(wrong(late), [["warning", "It was due 3h ago, and no run has started.", undefined]]);
  assert.deepEqual(wrong(late, { starts: false }), [], "nothing was due to start it");
  assert.deepEqual(wrong({ ...late, scheduleError: "no such zone" }), [["warning", "Dodd can't use its schedule, so it does not start by itself.", "no such zone"]], "why it is late, and not both");
  assert.deepEqual(wrong({ lastRun: { status: "success", degraded: true, deniedTools: ["WebFetch", "Bash", "WebFetch"] } }), [["warning", "The last run ended, but its agent was refused WebFetch ×2, Bash. Check what it made.", undefined]]);
  assert.match(wrong({ lastRun: { status: "success", degraded: true, deniedTools: null, error: "no report" } })[0]![1]!, /report could not be read: no report\. Check/);
  assert.deepEqual(wrong({}, { restart: "changed" }).map((t) => t[0]), ["warning"]);
  assert.deepEqual(wrong(null, { restart: "added" }).map((t) => t[0]), ["info"]);
  assert.deepEqual(wrong(null, { invalid: "frequency: Required" }).map((t) => t[2]), ["frequency: Required"]);
  assert.deepEqual([wrong({}, { invalid: "x" }), wrong({ managedBy: "cowork" }, { invalid: "x" }), wrong(null, { invalid: "x" })].map(([t]) => /Until its file is correct it does not start by itself\.$/.test(String(t![1]))), [true, false, false], "its scheduled starts are left out, as jobPackHeld has it");
  assert.match(wrong({}, { invalid: "x", held: false })[0]![1]!, /^A definition .* Another definition of the same name can be used, so its scheduled starts go on\.$/, "defined twice: the scheduler asks only whether one can be used");
  const broken = (over: Parameters<typeof state>[0], more: Parameters<typeof wrong>[1] = {}) => String(wrong(over, { invalid: "x", ...more })[0]![1]).split("then start Dodd again.")[1];
  assert.deepEqual([broken({ enabled: false }), broken({ enabled: false }, { held: false })], [" It is off, so it does not start by itself.", " It is off, so it does not start by itself."], "no starts are promised for one that is off");
  assert.deepEqual([broken({}, { held: false, starts: false }), broken({ scheduleError: "no such zone" }, { held: false })], ["", ""], "nor while nothing starts it");
  assert.match(broken({}, { starts: false })!, /^ Until its file is correct/, "a pause that ends does not start it either");
  const { nextRun } = await import("../components/jobs/job-words");
  const starts = { paused: false, scheduler: { running: true, state: "running", reason: null, message: null } };
  const next = (held: boolean) => nextRun({ state: state({ nextDueAt: "2026-12-23T12:00:00Z" }), held }, starts, clock, "row");
  assert.deepEqual([next(true), typeof next(false)], ["not scheduled", "object"], "no next run for a job that is held back");
});

test("the question before all jobs are paused goes with its button", async () => {
  const { canAsk } = await import("../components/jobs/PauseAll");
  const read = (paused: boolean | null, configError: string | null = null) => [{ paused, configError }, paused] as const;
  assert.deepEqual([canAsk(null, undefined, false), canAsk(...read(false), false)], [true, true], "also a press before the first reading");
  assert.deepEqual([canAsk(null, undefined, true), canAsk(...read(true), false), canAsk(...read(null), false), canAsk(...read(false, "x"), false)], [false, false, false, false], "a first reading that fails ends it, so a later one brings no old question");
});

test("a reason without a next step gets one", async () => {
  const { answeredWith, withStep } = await import("../lib/pages/words");
  assert.deepEqual(["The file is locked", answeredWith(500), "The disk is full. Free some space, then try again.", "If it doesn't come back in a minute, start Dodd again."].map(withStep),
    ["The file is locked. Try again.", "The dashboard answered with an error (500). Try again.", "The disk is full. Free some space, then try again.", "If it doesn't come back in a minute, start Dodd again."]);
});

test("what came of a run, and what it took", () => {
  const run = (outcome: Parameters<typeof runStatus>[0]["outcome"], over = {}) => { const { kind, label } = runStatus({ outcome, degraded: false, lockBusy: false, ...over }); return `${kind} ${label}`; };
  assert.deepEqual([run("completed"), run("completed", { degraded: true }), run("failed"), run("interrupted"), run("refused"), run("running"), run("missed"), run("skipped"), run("skipped", { lockBusy: true })],
    ["done Success", "attention Check result", "failed Failed", "failed Interrupted", "failed Refused", "running Running", "skipped Missed", "skipped Skipped", "skipped Not started"]);
  assert.deepEqual([999, 1000, 12_400, 99_999, 100_000, 400_000, 1_250_000].map(tokenWords), ["999", "1K", "12K", "100K", "0.1M", "0.4M", "1.3M"]);
});

test("failing is what the counter of failing jobs counts", () => {
  // As packages/tasks/src/counts.ts: a job of this scheduler that is on, by its latest run; a refused run is none.
  for (const enabled of [true, false]) for (const managedBy of ["jobs", "cron"]) for (const status of ["failed", "success", "running", "skipped", null]) {
    const st = state({ enabled, managedBy, lastRun: status && { status } });
    const counted = enabled && managedBy === "jobs" && status === "failed";
    assert.deepEqual([jobFails(st), jobStatus({ state: st }, true).is.includes("failing")], [counted, counted], `${enabled} ${managedBy} ${status}`);
  }
});

test("why no job starts by itself, in words for people", () => {
  for (const state of SCHEDULER_STATES) for (const reason of [null, "other", ...SCHEDULER_REASONS]) {
    const why = whyOff({ state, reason });
    assert.match(why, /^[A-Z].*\.$/, `${state} ${reason}`);
    assert.doesNotMatch(why, /DODD_|sqlite|lease|dispatch|pid/i, `${state} ${reason}`);
  }
  assert.notEqual(whyOff({ state: "disabled", reason: "DODD_SCHEDULER=0" }), whyOff({ state: "unknown", reason: null }), "what is not known is not blamed on a setting");
});

test("what runs a job, and what it does", () => {
  assert.deepEqual(jobRunner(state()), { is: "script", label: "Script · node" });
  assert.deepEqual(jobRunner(state({ runner: "claude" })), { is: "agent", label: "Agent · claude" });
  assert.equal(jobRunner(state({ runner: "claude", agent: { harness: "claude-code", model: "m", promptFile: "p" } })).label, "Agent · claude");
  assert.deepEqual(jobRunner(state({ runner: "claude", agent: { harness: "codex", model: "m", promptFile: "p" } })), { is: "agent", label: "Agent · codex" });
  assert.equal(jobSummary(state({ display: { name: "d", label: "D", color: "", summary: "Sums up." }, description: "Long. More." })), "Sums up.");
  assert.equal(jobSummary(state({ description: "Reads the notes.\nThen it writes." })), "Reads the notes.");
  assert.equal(jobSummary(state({ description: "x".repeat(200) }))!.length, 158);
  assert.equal(jobSummary(null), undefined);
});

test("30 days of runs add up, and what never started stands apart", () => {
  const none = { completed: 0, failed: 0, interrupted: 0, refused: 0, missed: 0, skipped: 0, running: 0 };
  const line = (runs: number, outcomes: Partial<typeof none>, rest = {}, cost?: string) =>
    runsLine({ runs, failed: 0, degraded: 0, costUsd: 0, costUnknown: 0, outcomes: { ...none, ...outcomes }, ...rest }, cost);
  // `runs` counts a run whose preparation was refused, and not one that the busy run lock refused.
  assert.equal(line(3, { completed: 1, refused: 2 }), "1 run: 1 completed. Not started: 2 refused");
  assert.equal(line(1, { completed: 1, refused: 2 }), "1 run: 1 completed. Not started: 2 refused");
  assert.equal(line(1, { refused: 1 }, {}, "$0"), "no runs. Not started: 1 refused");
  assert.equal(line(6119, { completed: 6058, failed: 61, refused: 3 }), "6119 runs: 6058 completed, 61 failed. Not started: 3 refused");
  assert.equal(line(4, { completed: 2, failed: 1, interrupted: 1, missed: 1, skipped: 2 }, { degraded: 1 }, "$1.20 (+1 unknown)"),
    "4 runs: 2 completed, 1 failed, 1 interrupted, 1 to check, $1.20 (+1 unknown). Not started: 1 missed, 2 skipped");
  assert.equal(line(2, { completed: 1, interrupted: 1 }, { cleanupNotVerified: 1 }, "$1.20"), "2 runs: 1 completed, 1 interrupted, 1 stopped (some processes may still be running), $1.20");
  assert.equal(line(0, { running: 1 }), "no runs");
  assert.equal(runsLine({ runs: 2, failed: 1, degraded: 0, costUsd: 0, costUnknown: 0 }), "2 runs: 1 failed");
  assert.equal(runsLine(undefined), "no runs");
});

test("a schedule in words", () => {
  const rows: [string, string | null][] = [
    ["0 3 * * *", "Daily at 03:00"], ["30 6 * * *", "Daily at 06:30"], ["0 8 * * 1", "Mondays at 08:00"], ["0 8 * * 7", "Sundays at 08:00"], ["45 8 * * 1,4", "Mon, Thu at 08:45"],
    ["0 9 * * 1-5", "Weekdays at 09:00"], ["0 9 * * 0-6", "Daily at 09:00"], ["0 6 1 * *", "Monthly on the 1st at 06:00"], ["*/15 * * * *", "Every 15 min"], ["* * * * *", "Every minute"],
    ["0 * * * *", "Hourly"], ["15 * * * *", "Hourly at :15"], ["10,40 * * * *", "Twice an hour at :10, :40"], ["0 */4 * * *", "Every 4 hours"], ["5 */4 * * *", "Every 4 hours at :05"],
    ["*/15 * * * 1", null], ["0 9,17 * * *", null], ["0 9 1 * 1", null], ["0 9 * 3 *", null], ["0 9 * * 5-1", null], ["nonsense", null],
  ];
  for (const [cron, words] of rows) assert.equal(describeCron(cron), words, cron);
  assert.deepEqual(["Daily at 07:00", "Mondays at 08:00", "Hourly", "Every 15 min"].map(wouldRun), ["Would run daily at 07:00", "Would run Mondays at 08:00", "Would run hourly", "Would run every 15 min"]);
});

test("a schedule at the time it is here", () => {
  assert.equal(shiftCron("0 7 * * *", 240), "0 11 * * *");
  assert.equal(shiftCron("0 22 * * 1", 240), "0 2 * * 2", "the day after");
  assert.equal(shiftCron("0 2 * * 1-5", -300), "0 21 * * 0,1,2,3,4", "the day before");
  assert.equal(shiftCron("0 22 1 * *", 240), null, "the day after the first is no fixed day");
  assert.equal(shiftCron("0 12 1 * *", 240), "0 16 1 * *");
  assert.equal(shiftCron("15 * * * *", 240), "15 * * * *");
  assert.equal(shiftCron("*/15 * * * *", 330), "*/15 * * * *");
  const now = Date.parse("2026-12-23T10:00:00Z");
  const words = (cron: string | null, timezone?: string, zone = "Asia/Yerevan", nextDueAt: string | null = null) => scheduleWords({ cron, timezone, nextDueAt }, zone, now);
  assert.equal(words("5 8 * * *", "UTC"), "Daily at 12:05");
  assert.equal(words("0 22 * * 7", "UTC"), "Mondays at 02:00");
  assert.equal(words("0 7 * * *", "Asia/Yerevan"), "Daily at 07:00");
  assert.equal(words("0 7 * * *"), "Daily at 07:00", "no zone of its own");
  assert.equal(words("0 22 1 * *", "UTC"), "Monthly on the 1st at 22:00 (UTC)");
  assert.equal(words("0 9,17 * * *", "UTC"), "0 9,17 * * * (UTC)");
  assert.equal(words("0 9,17 * * *", "Asia/Yerevan"), "0 9,17 * * *");
  assert.equal(words(null, "UTC"), null);
  // The clock change between now and the next run: what the next run says is what counts.
  assert.equal(words("0 7 * * *", "UTC", "Europe/Berlin"), "Daily at 08:00");
  assert.equal(words("0 7 * * *", "UTC", "Europe/Berlin", "2027-04-01T07:00:00Z"), "Daily at 09:00");
});

test("the clocks of a schedule", () => {
  const now = Date.parse("2026-12-23T10:00:00Z");
  const clocks = (cron: string | null, timezone?: string, zone = "Asia/Yerevan") => clockWords({ cron, timezone, nextDueAt: null }, zone, now);
  assert.equal(clocks("0 3 * * *", "Asia/Yerevan"), "23:00 UTC · 03:00 your time");
  assert.equal(clocks("0 23 * * *", "UTC"), "23:00 UTC · 03:00 your time");
  assert.equal(clocks("0 8 * * *", "Europe/Berlin"), "08:00 Europe/Berlin · 07:00 UTC · 11:00 your time");
  assert.equal(clocks("0 3 * * *", "UTC", "UTC"), "03:00 UTC", "the owner lives by it");
  for (const cron of ["*/15 * * * *", "0 9,17 * * *", "nonsense", null]) assert.equal(clocks(cron, "UTC"), null, String(cron));
});

test("by source and purpose, whatever the state is", () => {
  const packs = [{ id: "mail", label: "inbound-mail", dir: "C:\\org\\packages\\inbound-mail" }, { id: "acme", label: "acme-pack", dir: "C:/org/packages/acme/" }];
  const job = (name: string, dir: string, category?: string) => ({ name, source: sourceForDir(dir, packs), about: category === undefined ? null : { display: { category } } });
  const all = [
    job("support-read", "c:/ORG/packages/inbound-mail/modules/m/jobs/s", "Sources"), job("digest", "C:\\org\\core\\modules\\a\\jobs\\d", "Reports"), job("lost", "C:\\org\\core\\modules\\a\\jobs\\l"),
    job("ci", "C:\\org\\packages\\acme\\modules\\c\\jobs\\ci", "CI"), job("brief", "C:\\org\\core\\modules\\a\\jobs\\b", " Reports "), job("lookalike", "C:\\org\\packages\\acme-old\\modules\\c\\jobs\\x", "Knowledge"),
  ];
  assert.deepEqual(inJobOrder(all).map((j) => `${j.source.label}/${purposeOf(j)}/${j.name}`), [
    "Core/Knowledge/lookalike", "Core/Reports/brief", "Core/Reports/digest", `Core/${OTHER_GROUP}/lost`, "acme-pack/CI/ci", "inbound-mail/Sources/support-read",
  ]);
  assert.equal(sourceForDir(null, packs), CORE_SOURCE);
});
