// P05, the Tasks list: the tasks of frame 0035.
import { fileOf, writeMany, writeTask, writeTasks } from "../../fixtures/tasks.mjs";
import fs from "node:fs";

const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");

export const P05 = {
  url: "/tasks",
  write: ({ ws }) => { writeTasks(ws); },
  states: {
    default: { expect: ["ATLAS", "Audit idempotency key TTL in webhook worker", "3 days overdue", "Collect feedback on the event browser"] },
    "file-unreadable": { change: ({ ws }) => fs.writeFileSync(fileOf(ws, 2), "---\nid: T-0002\ntitle: [\n---\n"), expect: ["Can't be read", "File can't be read", "Audit idempotency key TTL in webhook worker"] },
    "settings-ignored": { change: ({ put }) => put("content/tasks/settings.yaml", "projects: [\n"), expect: "The task settings can't be read. The built-in statuses are used" },
    "filter-chip": { url: "/tasks?due=overdue", expect: ["Due: overdue", "Audit idempotency key TTL in webhook worker"], never: "Rotate staging gateway signing secret" },
    "filter-sheet": {
      // In a narrow page the filters stand behind one button, and on a phone they are choices that are all to be seen.
      act: async ({ page }) => {
        const folded = page.getByRole("button", { name: /^Filters/ }), owner = page.getByRole("combobox", { name: "Owner", exact: true });
        if (await folded.isVisible()) await folded.click();
        await owner.or(page.getByRole("radio", { name: "Agent", exact: true }).locator("..")).first().waitFor();
        if (await owner.isVisible()) await owner.click();
      },
      expect: (page) => page.getByRole("option", { name: "Agent", exact: true }).or(page.getByRole("radio", { name: "Agent", exact: true }).locator("..")),
    },
    loading: { hold: "Audit idempotency key", expect: "Loading tasks", never: "Audit idempotency key" },
    empty: { write: config, expect: ["No tasks yet", "Create task"] },
    "no-match": { url: "/tasks?q=nothing-like-it", expect: ["No tasks match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ put }) => put("content/projects/kite/project.yaml", "version: 1\nkey: KITE\nname: [\n"), expect: ["Some project files can't be read, so a task may be missing from a project or stand under its former name.", "Audit idempotency key TTL in webhook worker"] },
    unreadable: { change: ({ block }) => block("content/tasks"), expect: ["Tasks can't be read", "Retry"] },
    "old-data": {
      once: true,
      act: async ({ page, block, listening }) => { await listening(); block("content/tasks"); await page.getByText("Tasks can't be read now").waitFor(); },
      expect: ["Tasks can't be read now. These are the ones from before.", "Audit idempotency key TTL in webhook worker"],
    },
    "unknown-record": { url: "/tasks?task=T-9999", expect: "T-9999" },
    long: {
      change: ({ ws }) => writeTask(ws, 900, { key: "LONGESTKEY-10452", title: `${"A title that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, project: "ATLAS", owner: "ai", due: 1, priority: "p1", status: "doing" }),
      expect: "LONGESTKEY-10452",
    },
    one: { write: (kit) => { config(kit); writeTask(kit.ws, 1, { title: "The only task there is" }); }, expect: "The only task there is", never: "Audit idempotency key" },
    many: { change: ({ ws }) => writeMany(ws, 1200), expect: ["Show 50 more", "Audit idempotency key TTL in webhook worker"] },
    "change-fails": "the same as P07 save-fails: the list itself changes nothing, only Create task does",
    offline: "waits for a word on a lost connection in the page kit (RD-27)",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
