// P27, Jobs: the eighteen jobs of frame 0047. Their times are in Asia/Yerevan, where it is 18:00.
import { openRuns, writeJobs, writeRuns, ZONE } from "../../fixtures/jobs.mjs";

const OFF = "The scheduler is off: 14 jobs are on and will not start by themselves.";
const own = "backup-nightly";
const history = ({ ws }, change) => { const runs = openRuns(ws); change(runs); runs.close(); };
/** Takes the run history away while the dashboard runs: at its start it would make a new one. */
const blind = async ({ page, ...kit }) => { history(kit, (runs) => runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away")); await page.reload(); };
/** As if a scheduler had just said that it starts the jobs of this workspace. */
const scheduler = ({ put }) => {
  const at = new Date().toISOString();
  put(".dodd/run/scheduler.lease.json", JSON.stringify({ pid: process.pid, instanceId: "made-up", startedAt: at, heartbeatAt: at }));
};

export const P27 = {
  url: "/system",
  write: ({ ws }) => { writeJobs(ws); writeRuns(ws); return { env: { TZ: ZONE } }; },
  states: {
    default: { change: scheduler, expect: ["content-review", "support-mail-read", "Runs elsewhere"], never: OFF },
    off: { url: "/system?status=off", expect: "Would run Mondays at 14:00", never: "content-review" },
    failed: { url: "/system?job=content-review", expect: "the lesson index is locked" },
    running: { change: (kit) => { scheduler(kit); history(kit, (runs) => runs.run(own, 2, "running")); }, url: `/system?q=${own}`, expect: "Running" },
    late: { change: (kit) => { scheduler(kit); history(kit, (runs) => runs.due("daily-brief", -300)); }, url: "/system?q=daily-brief", expect: "Late" },
    "never-ran": { url: "/system?job=release-check", expect: "No runs recorded yet." },
    "outside-schedule": { url: "/system?job=cloud-digest", expect: "Its runs are not recorded here." },
    "scheduler-off": { expect: OFF },
    "restart-needed": "waits for the new job panel (RD-64)",
    "log-cut": "waits for the new job panel (RD-64)",
    "try-again": "the same as unreadable: Retry stands beside the message",
    loading: { hold: "support-mail-read", expect: "Loading jobs", never: "support-mail-read" },
    empty: "not on this page: Dodd brings jobs of its own",
    "no-match": { url: "/system?q=nothing-like-it", expect: ["No jobs match these filters", "Clear filters"] },
    "source-unreadable": { once: true, act: blind, expect: ["Some of this page can't be read: Run state", "State unknown"] },
    unreadable: { change: ({ block }) => block("packs/studio-tools/modules"), expect: ["Jobs can't be read", "Retry"], never: "content-review" },
    "old-data": {
      once: true,
      act: async (kit) => { const { page, loseRefresh } = kit; await blind(kit); await loseRefresh("support-mail-read"); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Jobs can't be read now. These are the ones from before.", "support-mail-read"],
    },
    "unknown-record": { url: "/system?job=never-there", expect: "There is no job never-there in this workspace" },
    long: "waits for a job with a long name in the fixture (RD-64)",
    one: "not on this page: Dodd brings jobs of its own",
    many: "waits for the workspace of a real size (RD-12)",
    "change-fails": {
      act: async ({ page }) => {
        await page.route("**/api/jobs/pause", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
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
      expect: "The jobs could not be paused. The dashboard did not answer.",
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
