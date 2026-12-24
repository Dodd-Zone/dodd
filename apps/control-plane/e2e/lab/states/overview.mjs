// P01, Overview: ten projects with work of every kind, a day of job runs, three packs and a backup, frame 0033.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { writeTask } from "../../fixtures/tasks.mjs";
import { NOW } from "../open.mjs";

const app = path.resolve(import.meta.dirname, "..", "..", "..");
const NEXT = "Retry failed payout webhooks across regional gateways", LAST = "Update the invoice footer";
const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");
const backup = ({ put }) => put(".dodd/state-backup.json", "{");
// The fixture is a program of its own. It gets the same made-up computer as the dashboard, so its clock stands at NOW too, and so do git's times.
const write = (mode) => ({ root, ws }) => {
  const at = new Date(NOW).toISOString(), home = path.join(root, "home");
  const { status, stderr } = spawnSync(process.execPath, ["--require", path.join(import.meta.dirname, "..", "computer.cjs"), "--import", "tsx", path.join(app, "e2e", "fixtures", "overview-workspace.ts"), ws, mode], {
    cwd: app, encoding: "utf8", windowsHide: true,
    env: { ...process.env, HOME: home, USERPROFILE: home, TZ: "UTC", DODD_LAB_NOW: at, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
  });
  if (status) throw new Error(`the workspace could not be written: ${stderr}`);
};

export const P01 = {
  url: "/",
  write: write("full"),
  states: {
    default: { expect: [NEXT, "45 of 48 ok in 24h", /failed .+, ok since/, "and 4 quieter projects", "Tax rounding on refunds"], never: "Some of this page can't be read" },
    "all-quiet": { write: write("quiet"), expect: ["All healthy", "No project needs attention", "Nothing is due in the next 7 days", "No release, mission, roadmap step or agent task was finished since yesterday"], never: NEXT },
    "changed-since": {
      before: (page) => page.addInitScript((at) => localStorage.setItem("dodd.overview.seen", JSON.stringify({ at, until: {} })), new Date(NOW - 5 * 3_600_000).toISOString()),
      expect: (page) => page.locator(".dodd-overview-new").filter({ hasText: "Tax rounding on refunds" }),
    },
    "no-yesterday": "the same as default: nothing keeps how many decisions waited yesterday, so that number shows no change",
    // Reports of feedback belong to no project: only the number of the decisions is uncertain then.
    "kind-unreadable": { change: ({ put }) => put(".dodd/feedback", ""), expect: ["4+", "4 questions · The feedback reports can't be read"], never: "Some of this page can't be read" },
    "phone-focus": {
      act: async ({ page, eventually }) => {
        await page.locator("[data-part='coming'] .dodd-row").filter({ hasText: LAST }).locator("a[data-part='title']").click();
        await page.waitForURL("**/tasks?task=T-*");
        const task = page.locator(".dodd-panel");
        await task.waitFor();
        if (page.viewportSize().width < 700) await eventually(async () => { if (!(await task.evaluate((e) => e.contains(document.activeElement)))) throw new Error("the focus is not in the task"); });
      },
      expect: (page) => page.locator(".dodd-panel").filter({ hasText: LAST }),
    },
    "settings-unreadable": { change: ({ put }) => put("dodd.config.yaml", "moduleRoots: [\n"), expect: [NEXT, (page) => page.locator('[data-page="review"] .dodd-count-badge[data-state="partial"]')] },
    "pack-unreadable": { change: ({ ws }) => { fs.mkdirSync(path.join(ws, "mods", "shut"), { recursive: true }); fs.chmodSync(path.join(ws, "mods", "shut"), 0o444); }, expect: [NEXT, (page) => page.locator('[data-page="review"] .dodd-count-badge[data-state="partial"]')] },
    late: "the same as offline: without a good read for five minutes the top bar says so",
    loading: { hold: NEXT, expect: ["Loading projects", "Loading what comes up"], never: NEXT },
    empty: { write: config, expect: ["none yet", "No project needs attention", "Nothing is due in the next 7 days"], never: NEXT },
    "no-match": "not on this page: it has no filters",
    "source-unreadable": { change: ({ block }) => block(".dodd/decisions"), expect: [/^Some of this page can't be read: Questions$/, "– waiting", NEXT], never: "0 waiting" },
    unreadable: { cut: NEXT, expect: ["Overview can't be read", "Not known: Overview can't be read.", "Retry"], never: NEXT },
    "old-data": {
      change: backup,
      act: async ({ page, loseRefresh }) => { await loseRefresh(NEXT); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Overview can't be read now. This is what was read before.", NEXT],
    },
    "unknown-record": "not on this page: the address of a task or question leads to the page that has it",
    long: {
      change: ({ ws }) => writeTask(ws, 900, { key: "LONGESTKEY-10452", title: `${"A title that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, project: "ATLAS", owner: "ai", due: 1, status: "doing" }),
      expect: "LONGESTKEY-10452",
    },
    one: { write: (kit) => { config(kit); writeTask(kit.ws, 1, { title: "The only task there is", due: 1 }); }, expect: ["The only task there is", "1 tomorrow"], never: NEXT },
    many: { change: ({ ws }) => { for (let i = 1; i <= 188; i++) writeTask(ws, 1000 + i, { title: `Task ${i} of many`, project: "ATLAS", due: 1 }); }, expect: [/^Task \d+ of many$/, "190 tomorrow"] },
    "change-fails": "not on this page: nothing is changed here",
    offline: {
      // The page as it was read six minutes ago, from a dashboard that no longer answers. It looks at the clock once a minute, and here once a second.
      before: async (page) => {
        await page.addInitScript(() => { const every = globalThis.setInterval; globalThis.setInterval = (run, ms, ...more) => every(run, ms === 60_000 ? 1000 : ms, ...more); });
        await page.route("**/api/health*", (route) => route.abort());
        await page.route((url) => url.pathname === "/", async (route) => {
          if (route.request().resourceType() !== "document") return route.abort();
          const response = await route.fetch();
          await route.fulfill({ response, body: (await response.text()).replace(/(asOf\\*":\\*")([^"\\]+)/g, (_, name, when) => name + new Date(Date.parse(when) - 6 * 60_000).toISOString()) });
        });
      },
      expect: ["Not updated for 6 min", "Retry", NEXT],
    },
    "read-only": "not on this page: nothing is changed here",
  },
};
