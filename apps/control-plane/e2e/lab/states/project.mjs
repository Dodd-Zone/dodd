// P17, the page of a project with its Overview: the ATLAS of frame 0051. Its other tabs have states of their own.
import { atlas, hoursAgo, tree, writeProjectPage } from "../../fixtures/project-page.mjs";
import fs from "node:fs";
import path from "node:path";

const MANIFEST = "content/projects/atlas/project.yaml";
const part = (page, name) => page.getByRole("region", { name, exact: true });
/** The project's own values: one from a file, two of which it says "Warning" and "Problem", one whose file is damaged, and one from a feed that was not asked yet. */
const values = ({ ws, put }) => {
  put(MANIFEST, atlas({ lag: "{file: lag.json}", backup: "{file: backup.json}", queue: "{file: queue.json}", retries: "{file: retries.json}", rate: "{feed: rate}" }));
  put("content/projects/atlas/_local/widgets/retries.json", "{");
  put("content/projects/atlas/_local/widgets/backup.json", JSON.stringify({ value: 41, unit: "h", label: "Last backup", status: "warn", updatedAt: hoursAgo(1) }));
  put("content/projects/atlas/_local/widgets/queue.json", JSON.stringify({ value: 9, unit: "days", label: "Oldest payout", status: "danger", updatedAt: hoursAgo(1) }));
  fs.appendFileSync(path.join(ws, ".dodd", "machine.yaml"), "providers:\n  http:\n    rate: {kind: feed, url: \"https://example.com/rate.json\", projects: [ATLAS]}\n");
};
const LONG = "A title that goes on for as long as anybody could type it and a bit further still, until nobody reads it";
/** Something happened to a task with a long title: its new line is the first of the activity. */
const longActivity = ({ ws, put }) => {
  const now = new Date().toISOString(), log = `.dodd/activity/${now.slice(0, 7)}.jsonl`;
  put("content/tasks/T-9191-long.md", `---\nid: T-9191\nkey: ATLAS-191\ntitle: "${LONG}"\nstatus: todo\nowner: me\nproject: ATLAS\ncreated: "${now}"\nupdated: "${now}"\n---\n\nMade up.\n`);
  fs.appendFileSync(path.join(ws, log), `${JSON.stringify({ at: now, kind: "task.edited", ref: "T-9191", title: "T-9191", detail: "due", due: { from: null, to: "2026-12-24" }, actor: "claude", via: "mcp" })}\n`);
};
const refresh = (page) => page.getByRole("button", { name: "Refresh feed values" }).press("Enter");

export const P17 = {
  url: "/projects/ATLAS",
  write: ({ root }) => { writeProjectPage(root); },
  states: {
    default: { expect: ["Payments platform", "Settlement lag", "Payout rounding", "Payments 2027", "fix/payout-retry", "2 changed files", "merged, can be removed", "folder missing"], never: "feat/elsewhere" },
    quiet: { url: "/projects/STILL", expect: ["No activity yet", "No missions yet", "No roadmaps yet", "No tasks yet", "No agent works on it now", "Nothing happened yet"], never: "Project facts" },
    "tab-gone": { url: "/projects/ATLAS?tab=burndown", expect: ["This project has no tab “burndown”, so the overview is shown.", "Payout rounding"] },
    "worktrees-off": { change: ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n"), expect: ["Payout rounding", "Recent activity"], never: (page) => part(page, "Worktrees") },
    "worktrees-on": {
      change: ({ ws, put }) => {
        const scan = JSON.parse(fs.readFileSync(path.join(ws, "scan.json"), "utf8"));
        put("scan.json", JSON.stringify({ ...scan, rows: [...scan.rows, tree("feat/more-1", { unpushed: 2 }), tree("feat/more-2", { missing: true }), ...[3, 4].map((n) => tree(`feat/more-${n}`, { changedAt: hoursAgo(20 * n) }))] }));
      },
      act: ({ page }) => part(page, "Worktrees").getByRole("button", { name: "Show all 7" }).press("Enter"),
      expect: ["feat/more-4", "Show fewer", "2 not pushed"],
    },
    "own-values": { change: values, expect: ["Settlement lag", "Warning", "Problem", "No value yet", "Not all of it can be read: Retries", "Not fetched yet"] },
    loading: { hold: "Settlement lag", expect: "Loading active missions", never: "Payout rounding" },
    empty: "the same as quiet",
    "no-match": "not on this page: nothing is searched here",
    "source-unreadable": { change: ({ block }) => block("content/roadmaps"), expect: ["Roadmap progress can't be read", "Payout rounding"] },
    unreadable: { change: ({ put }) => put(MANIFEST, "version: 1\nkey: ATLAS\nname: [\n"), expect: "This project can't be read" },
    // Something that can't be read brings a Retry, and by then the missions can't be read either.
    "old-data": { once: true, change: values, act: async ({ page, block, listening }) => { await listening(); block("content/missions"); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); }, expect: ["Active missions can't be read now. This is from before.", "Payout rounding"], never: "Some of this page can't be read" },
    "unknown-record": { url: "/projects/NOWHERE", expect: ["No project called “NOWHERE”", "All projects"] },
    "long-activity": { change: longActivity, expect: (page) => part(page, "Recent activity").locator(".dodd-row").filter({ hasText: "ATLAS-191" }).filter({ hasText: "due date set to 24 Dec" }) },
    long: { url: "/projects/WORDY", expect: (page) => page.getByRole("heading", { name: /with a word without an end/ }) },
    one: "the same as default: it has one mission and one roadmap",
    many: { url: "/projects/MANY", act: ({ page }) => page.getByRole("button", { name: "10 more" }).press("Enter"), expect: ["repository-12", "Show fewer", "Report number 9"] },
    "change-fails": { change: values, act: async ({ page }) => { await page.route("**/api/projects/ATLAS/feeds", (route) => route.fulfill({ status: 500, json: {} })); await refresh(page); }, expect: "Could not refresh the feed values: the dashboard answered with an error (500)." },
    offline: { change: values, act: async ({ page, ctx }) => { await page.getByRole("button", { name: "Refresh feed values" }).waitFor(); await ctx.setOffline(true); await refresh(page); }, expect: "Dodd isn't answering. If it doesn't come back in a minute, start Dodd again." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
