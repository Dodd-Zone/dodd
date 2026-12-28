// P27, Jobs: the jobs of frame 0047, without the two of the core that only maintainers see. Their times are in Asia/Yerevan, where it is 18:00.
import fs from "node:fs";
import path from "node:path";
import { definition, openRuns, writeJobs, writeRuns, ZONE } from "../../fixtures/jobs.mjs";
import { damage, outsideEnv, writeOutside } from "../../fixtures/outside.mjs";

const OFF = "The scheduler is off: 14 jobs are on and will not start by themselves.";
const own = "backup-nightly";
const history = ({ ws }, change) => { const runs = openRuns(ws); change(runs); runs.close(); };
/** Takes the run history away while the dashboard runs: at its start it would make a new one. */
const blind = async ({ page, ...kit }) => { history(kit, (runs) => runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away")); await page.reload(); };
/** Changes the definition of a job. */
const define = ({ ws, put }, name, change) => { const file = definition(ws, name); put(path.relative(ws, file), change(fs.readFileSync(file, "utf8"))); };
/** A run whose log is longer than the page shows. */
const longLog = (kit) => {
  kit.put(".dodd/jobs/long.log", `${"[content-health] one more document read, and nothing wrong with it\n".repeat(130_000)}[content-health] done\n`);
  history(kit, (runs) => runs.run("content-health", 1, "success", { logPath: path.join(kit.ws, ".dodd", "jobs", "long.log") }));
};
const LONG = "Quarterly reconciliation of the support threads, invoices and settlement notices of every connected mailbox";
/** As if a scheduler had just said that it starts the jobs of this workspace. */
const scheduler = ({ put }) => {
  const at = new Date().toISOString();
  put(".dodd/run/scheduler.lease.json", JSON.stringify({ pid: process.pid, instanceId: "made-up", startedAt: at, heartbeatAt: at }));
};

/** The folder with the made-up schedules of Claude Code, Codex and T3. There is none but in the states that write it. */
const tools = ({ root }) => path.join(root, "tools");
const otherTools = (kit, unread = []) => { scheduler(kit); writeOutside(tools(kit)); for (const tool of unread) damage[tool](tools(kit)); };

export const P27 = {
  url: "/system",
  write: (kit) => { writeJobs(kit.ws); writeRuns(kit.ws); return { env: { TZ: ZONE, ...outsideEnv(tools(kit)) } }; },
  states: {
    default: { change: scheduler, expect: ["content-review", "support-mail-read", "Runs elsewhere"], never: OFF },
    off: { url: "/system?status=off", expect: "Would run Mondays at 14:00", never: "content-review" },
    failed: { url: "/system?job=content-review", expect: "the lesson index is locked" },
    running: { change: (kit) => { scheduler(kit); history(kit, (runs) => runs.run(own, 2, "running")); }, url: `/system?q=${own}`, expect: "Running" },
    late: { change: (kit) => { scheduler(kit); history(kit, (runs) => runs.due("daily-brief", -300)); }, url: "/system?q=daily-brief", expect: "Late" },
    "never-ran": { url: "/system?job=release-check", expect: ["No runs recorded yet.", "Runs by itself"] },
    "outside-schedule": { url: "/system?job=cloud-digest", expect: ["Claude Cowork runs this job.", "Its runs are not recorded here."] },
    "scheduler-off": { expect: OFF },
    "restart-needed": {
      once: true, url: "/system?job=content-review",
      act: async (kit) => { define(kit, "content-review", (text) => text.replace('cron: "0 3 * * *"', 'cron: "0 4 * * *"')); await kit.page.reload(); },
      expect: [/Restart needed\. The definition of this job was changed/],
    },
    "other-tools": { change: (kit) => otherTools(kit), url: "/system?source=claude-code,codex,t3", expect: ["Scheduled in Claude Code · 2", "Scheduled in Codex · 2", "Scheduled in T3 Code · 2", "Nightly triage"], never: "content-review" },
    "other-tools-unreadable": {
      change: (kit) => otherTools(kit, ["codex", "t3"]), url: "/system?source=claude-code,codex,t3",
      expect: ["Scheduled in Codex · 2+", "Scheduled in T3 Code · –", /More may be scheduled in Codex than is shown here\./, /More may be scheduled in T3 Code than is shown here\./, "Morning brief"],
    },
    "other-tools-open": { change: (kit) => otherTools(kit), url: "/system?job=codex:nightly", expect: ["Sort the new issues.", "Codex keeps this schedule and runs it. Dodd only shows it."] },
    "other-tools-gone": { change: (kit) => otherTools(kit), url: "/system?job=codex:long-gone", expect: "There is no job codex:long-gone in this workspace. It may have been renamed or deleted in Codex." },
    "log-cut": { change: longLog, url: "/system?job=content-health", expect: "This log is longer than 8 MB, so only its end is shown." },
    "try-again": "the same as unreadable: Retry stands beside the message",
    loading: { hold: "support-mail-read", expect: "Loading jobs", never: "support-mail-read" },
    empty: "not on this page: Dodd brings jobs of its own",
    "no-match": { url: "/system?q=nothing-like-it", expect: ["No jobs match these filters", "Clear filters"] },
    "source-unreadable": { once: true, act: blind, expect: ["Some of this page can't be read: Job states and runs", "State unknown"] },
    unreadable: { change: ({ block }) => block("packs/studio-tools/modules"), expect: ["Jobs can't be read", "Retry"], never: "content-review" },
    "old-data": {
      change: (kit) => otherTools(kit, ["t3"]), // a Retry to press, while the jobs themselves are read
      act: async ({ page, loseRefresh }) => { await loseRefresh("support-mail-read"); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Jobs can't be read now. These are the ones from before.", "support-mail-read"], never: "State unknown",
    },
    "unknown-record": { url: "/system?job=never-there", expect: "There is no job never-there in this workspace" },
    long: { change: (kit) => define(kit, "daily-brief", (text) => text.replace("display: { name: daily-brief", `display: { name: "${LONG}"`)), url: "/system?job=daily-brief", expect: LONG },
    one: "not on this page: Dodd brings jobs of its own",
    many: "waits for the workspace of a real size (RD-12)",
    "change-fails": {
      act: async ({ page }) => {
        await page.route("**/api/jobs/pause", (route) => route.fulfill({ status: 500, json: { error: "The settings of this workspace can't be written: another program uses the file. Try again in a moment." } }));
        await page.getByRole("button", { name: "Pause all jobs", exact: true }).press("Enter");
        await page.getByRole("button", { name: "Pause all", exact: true }).press("Enter");
      },
      expect: /The jobs could not be paused\./,
    },
    offline: {
      act: async ({ page, ctx }) => {
        await ctx.setOffline(true);
        await page.getByRole("button", { name: "Pause all jobs", exact: true }).press("Enter");
        await page.getByRole("button", { name: "Pause all", exact: true }).press("Enter");
      },
      expect: "The jobs could not be paused. Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.",
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
