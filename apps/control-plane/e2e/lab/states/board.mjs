// P08, the board of Tasks, over the tasks of frame 0035.
import fs from "node:fs";
import { fileOf, writeMany, writeTask, writeTasks } from "../../fixtures/tasks.mjs";

const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");
const handle = (page, key) => page.getByRole("button", { name: `Move ${key}`, exact: true });
/** Lifts a card and goes one column to the right with it. */
const lift = async (page, key) => { await handle(page, key).focus(); await page.keyboard.press("Space"); await page.keyboard.press("ArrowRight"); };
const answer = (page, status, json) => page.route("**/api/tasks/T-*", (route) => (route.request().method() === "PATCH" ? route.fulfill({ status, json }) : route.continue()));

export const P08 = {
  url: "/tasks?view=board",
  write: ({ ws }) => { writeTasks(ws); },
  states: {
    default: { expect: ["To do", "Retry failed payouts after bank timeout", "last 14 days", "Not on the board:"] },
    "empty-column": { change: ({ ws }) => writeTask(ws, 28, { key: "ORBIT-70", title: "Drop the old event format", project: "ORBIT", owner: "ai", due: 12, priority: "p3", status: "doing" }), expect: ["Blocked", "No tasks"] },
    "many-cards": { once: true, change: ({ ws }) => writeMany(ws, 1200), expect: ["Audit idempotency key TTL in webhook worker", "Task 1 of many"] },
    "move-by-keyboard": { act: ({ page }) => lift(page, "ATLAS-142"), expect: (page) => page.locator("[data-column=blocked][data-drop]") },
    "move-fails": {
      act: async ({ page }) => { await answer(page, 500, { error: "The task's file can't be written now, because Dodd isn't allowed to write there. Check that its folder can be written to, then try again." }); await lift(page, "ATLAS-142"); await page.keyboard.press("Space"); },
      expect: ["Not moved", "was not moved: The task's file can't be written now, because Dodd isn't allowed to write there. Check that its folder can be written to, then try again."],
    },
    "changed-elsewhere": {
      once: true,
      act: async ({ page, ws }) => {
        const task = (status) => ({ id: "T-0004", title: "Retry failed payouts after bank timeout", status, owner: "me", updated: new Date().toISOString() });
        await answer(page, 409, { error: "changed", current: task("waiting") });
        await lift(page, "ATLAS-142");
        writeTask(ws, 4, { key: "ATLAS-142", title: "Retry failed payouts after bank timeout", project: "ATLAS", owner: "me", due: 3, priority: "p1", status: "waiting" });
        await page.keyboard.press("Space");
      },
      expect: ["Changed elsewhere", "it was changed elsewhere"],
    },
    "record-open": { url: "/tasks?view=board&task=T-0004", expect: ["Retry failed payouts after bank timeout", "Checklist"] },
    "file-unreadable": { change: ({ ws }) => fs.writeFileSync(fileOf(ws, 2), "---\nid: T-0002\ntitle: [\n---\n"), expect: ["1 task file can't be read", "Audit idempotency key TTL in webhook worker"] },
    loading: { hold: "Audit idempotency key", expect: "Loading tasks", never: "Audit idempotency key" },
    empty: { write: config, expect: ["No tasks yet", "Create task"] },
    "no-match": { url: "/tasks?view=board&q=nothing-like-it", expect: ["No tasks match these filters", "Clear filters"] },
    "source-unreadable": "the same as P05 source-unreadable: it stands above the list and the board alike",
    unreadable: { change: ({ block }) => block("content/tasks"), expect: ["Tasks can't be read", "Retry"] },
    "old-data": {
      once: true,
      act: async ({ page, block, listening }) => { await listening(); block("content/tasks"); await page.getByText("Tasks can't be read now").waitFor(); },
      expect: ["Tasks can't be read now. These are the ones from before.", "Audit idempotency key TTL in webhook worker"],
    },
    "unknown-record": "the same as P05 unknown-record: the panel is the list's",
    long: {
      change: ({ ws }) => writeTask(ws, 900, { key: "LONGESTKEY-10452", title: `${"A title that goes on for as long as anybody could type it ".repeat(2)}${"without-a-place-to-break-".repeat(4)}`, project: "ATLAS", due: 1, priority: "p1", status: "waiting", waiting_on: `the answer of a vendor ${"about-their-retry-window-".repeat(3)}` }),
      act: ({ page }) => page.getByText("LONGESTKEY-10452").scrollIntoViewIfNeeded(), // its column is beside the window on a phone
      expect: ["LONGESTKEY-10452", "Waiting on the answer of a vendor"],
    },
    one: { write: (kit) => { config(kit); writeTask(kit.ws, 1, { title: "The only task there is" }); }, expect: "The only task there is", never: "Audit idempotency key" },
    many: "the same as many-cards",
    "change-fails": "the same as move-fails",
    offline: "waits for a word on a lost connection in the page kit (RD-27)",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
