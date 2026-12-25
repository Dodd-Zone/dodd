// P28, the core and the packs with their versions, and the open pack: the ones of frame 0050. Nothing here can update, restart or check for
// real: the state answers what would, and the dashboard of a state refuses it (computer.cjs). The core is the one of this checkout, with its
// version and its branch.
import fs from "node:fs";
import path from "node:path";
import { ago, writeCheck, writeHistory, writeUpdate, writeVersions } from "../../fixtures/versions.mjs";

/** Only the rows say it. The name of a pack is in the menu too, which has to stand while the page still loads. */
const ROWS = "It is made for core";
const at = (id) => `/system?tab=versions&pack=${id}`;
const config = (...packs) => `moduleRoots:${packs.length ? packs.map((id) => `\n  - packs/${id}/modules`).join("") : " []"}\n`;
/** Answers what asks how an update stands and which job runs, and every press that would begin one. */
const updating = (status, pressed = { json: { ok: true } }, running = null) => (page) => page.route(/\/api\/install\/update(\?|$)/, (route) => route.fulfill(route.request().method() === "GET" ? { json: { status, running } } : pressed));
const askRestart = ({ page }) => page.getByRole("button", { name: "Restart", exact: true }).press("Enter");
const restart = async ({ page }) => {
  await askRestart({ page });
  await page.getByRole("alertdialog").getByRole("button", { name: "Restart", exact: true }).press("Enter");
};
const STOPPING = { state: "stopping", at: "2026-12-22T14:00:00.000Z", what: [] };
const failed = { state: "failed", phase: "prepare", error: "No space left on the disk" };

export const P28 = {
  url: "/system?tab=versions",
  // Each pack is a git repository: its commits are from the time of the workspace too, and git doesn't tidy up behind a commit, which would
  // change files while the workspace is already being read.
  write: ({ ws }) => {
    const env = { GIT_AUTHOR_DATE: ago(0), GIT_COMMITTER_DATE: ago(0), GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "maintenance.auto", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "gc.auto", GIT_CONFIG_VALUE_1: "0" };
    const was = Object.keys(env).map((key) => [key, process.env[key]]);
    Object.assign(process.env, env);
    try { writeVersions(ws); } finally {
      for (const [key, value] of was) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  },
  states: {
    default: { before: updating(null), expect: ["backups", "Update ready", "backups 1.5.0 and Disk space 0.4.0 are ready. The dashboard restarts after the update."] },
    "up-to-date": { change: ({ put }) => put("dodd.config.yaml", config("worktrees")), expect: ["worktrees", "Up to date"], never: "Update ready" },
    "update-ready": "the same as default",
    held: "not on this page: the pack check tells the dashboard of no such pack",
    "outside-version": { url: at("maps"), expect: "This pack is installed, and it does not run. It is made for core 9.0.0 or newer" },
    off: { url: at("notes"), expect: "This pack is turned off. It keeps its settings, caches and history" },
    pack: { url: at("worktrees"), expect: ["1 of 2 on", "Each job"] },
    core: { url: at("core"), expect: "Full check" },
    "update-running": { change: ({ ws }) => writeUpdate(ws, { state: "upgrading", at: ago(0) }), before: updating({ state: "upgrading", at: "2026-12-22T14:00:00.000Z" }), expect: "An update is running: Dodd core 0.63.0 to 0.64.0, backups 1.4.0 to 1.4.2." },
    "update-failed": { change: ({ ws }) => writeUpdate(ws, failed), expect: "The last update failed: No space left on the disk. Nothing was stopped or changed. Correct this, then update again." },
    "rolled-back": { change: ({ ws }) => writeUpdate(ws, { state: "rolled-back", error: "The build of the dashboard failed" }), expect: "The version from before is back." },
    restart: { before: updating(STOPPING), act: restart, expect: "The dashboard is restarting." },
    "restart-stops-a-job": { before: updating(null, undefined, { job: "nightly-backup" }), act: askRestart, expect: ["Restart Dodd now?", "nightly-backup is still running. Restarting stops it.", "Restart now"] },
    "restart-job-not-known": { before: updating(null, undefined, { job: null }), act: askRestart, expect: ["Restart Dodd now?", "Dodd can't read whether a job is running. Restarting stops one that is."] },
    "check-failed": { change: ({ ws }) => writeCheck(ws, { worktrees: { fetchError: "the network is down", latest: null } }), expect: "The last release check could not reach every release." },
    "rollback-incomplete": { change: ({ ws }) => writeUpdate(ws, { state: "rollback-incomplete", error: "2 files changed since" }), expect: ["After you restored them", "To keep them as they are"] },
    "never-checked": { change: ({ remove }) => remove(".dodd/cache/updates/release-check.json"), expect: ["Releases not checked yet", "No release check yet"], never: "Waiting for a release" },
    loading: { hold: ROWS, expect: "Loading versions", never: "backups" },
    empty: { change: ({ put }) => put("dodd.config.yaml", config()), expect: "No pack is installed", never: "worktrees" },
    "no-match": "not on this page: it has no search and no filter",
    "source-unreadable": { change: ({ put }) => put("dodd.config.yaml", "moduleRoots: 5\n"), expect: "Some of this page can't be read: dodd.config.yaml" },
    unreadable: { cut: ROWS, expect: ["Versions can't be read", "Retry"], never: "backups" },
    "old-data": {
      change: ({ remove }) => remove("packs/notes"),
      act: async ({ page, loseRefresh }) => { await loseRefresh(ROWS); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Versions can't be read now. These are the ones from before.", "worktrees"],
    },
    "unknown-record": { url: at("never-there"), expect: 'There is no pack "never-there" in this workspace.' },
    long: {
      change: ({ ws }) => { const file = path.join(ws, "packs", "disk-space", "dodd.pack.yaml"); fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("label: Disk space", `label: ${"A pack whose name goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`)); },
      url: at("disk-space"), expect: /^A pack whose name goes on/,
    },
    one: "the same as up-to-date",
    many: { change: ({ ws }) => writeHistory(ws, 103), expect: ["Dodd core 0.1.102 to 0.1.103", "Show 20 more"] }, // the attempts to update: nobody has more than a handful of packs
    "change-fails": {
      before: updating(null, { status: 500, json: {} }),
      act: restart,
      expect: ["Could not restart", "The dashboard answered with an error (500). Try again.", "Close"],
    },
    offline: { act: async ({ page, ctx }) => { await ctx.setOffline(true); await page.getByRole("switch", { name: "Pack worktrees" }).press("Space"); }, expect: (page) => page.locator(".dodd-row").getByText(/Not known|Not changed/) },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
