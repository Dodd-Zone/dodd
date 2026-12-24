// P10, the missions and the open one: the ones of frame 0044.
import fs from "node:fs";
import path from "node:path";
import { settled } from "../../lib/record.mjs";
import { RETRIES, writeMission, writeMissions } from "../../fixtures/missions.mjs";

const [FIRST, SECOND] = ["Payouts reliability", "EU tax rates 2027"];
const open = "/missions?mission=payouts-reliability";
const status = (page) => page.locator(".dodd-panel").getByRole("combobox", { name: "Status", exact: true });
/** Up to the press that changes the status. A list that has just come refuses a press. */
const hold = async (page) => {
  await status(page).waitFor();
  await settled(page);
  await status(page).press("Enter");
  await page.getByRole("option", { name: "On hold", exact: true }).click();
  await page.getByRole("button", { name: "Make it On hold" }).press("Enter");
};

export const P10 = {
  url: "/missions",
  write: ({ ws }) => writeMissions(ws),
  states: {
    default: { expect: [FIRST, SECOND, (page) => page.locator(".dodd-row").filter({ hasText: /1\s*waiting/ })] },
    "on-hold": { url: "/missions?status=on-hold", expect: "Queue move" },
    completed: { url: "/missions?status=complete", expect: "Cart rewrite" },
    "no-project": { url: "/missions?project=none", expect: "Office move", never: SECOND },
    mission: { url: open, expect: ["Checkpoints by stream", "Should failed payouts retry at once or on the next business day?", "Open tasks"] },
    "file-unreadable": { change: ({ put }) => put("content/missions/style-guide/README.md", "---\ntitle: [\n---\n"), url: "/missions?mission=style-guide", expect: "Some of this mission can't be read" },
    "waiting-unreadable": { before: (page) => page.route("**/api/ties", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })), expect: ["Some of this page can't be read: what waits for you and which agents work", FIRST] },
    loading: { hold: SECOND, expect: "Loading missions", never: SECOND },
    empty: { write: ({ put }) => put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Avery Lane\n"), expect: "No missions yet" },
    "no-match": { url: "/missions?q=nothing-like-it", expect: ["No missions match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ put, ws }) => put(RETRIES(ws).slice(ws.length + 1), "phases: ["), expect: ["Some of this page can't be read: content/roadmaps/payments-2027", FIRST] },
    unreadable: { change: ({ block }) => block("content/missions"), expect: ["Missions can't be read", "Retry"], never: "No missions yet" },
    "old-data": { once: true, act: async ({ block, listening }) => { await listening(); block("content/missions"); }, expect: ["Missions can't be read now. These are the ones from before.", SECOND] },
    "unknown-record": { url: "/missions?mission=never-there", expect: "No mission called “never-there”. It may have been renamed or deleted." },
    long: { change: ({ put }) => put("content/missions/a-long-one/README.md", `---\ntype: mission\ntitle: ${"A mission whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}\nstatus: active\nproject: KITE\n---\n\n# A long one\n`), url: "/missions?mission=a-long-one", expect: "A mission whose title goes on" },
    one: { write: ({ put, ws }) => { put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Avery Lane\n"); writeMission(ws, "The only mission", { done: 1, total: 3 }); }, expect: "The only mission" },
    many: { change: ({ ws }) => { for (let i = 1; i <= 150; i++) writeMission(ws, `Mission ${i} of many`, { project: "KITE", age: 60 * 86_400_000 + i }); }, expect: "Show 50 more" },
    "change-fails": {
      url: open,
      act: async ({ page }) => { await page.route("**/api/missions/move", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })); await hold(page); },
      expect: "Could not change the status: The file is locked",
    },
    offline: { url: open, act: async ({ page, ctx }) => { await status(page).waitFor(); await ctx.setOffline(true); await hold(page); }, expect: ["Could not change the status: The dashboard did not answer", "Checkpoints by stream"] },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};

// P11, one mission on its own page: the one of frame 0054.
const own = "/missions/payouts-reliability";
// The frame shows a priority on its task rows; the shared fixture gives none.
const ranked = (ws) => {
  writeMissions(ws);
  const tasks = path.join(ws, "content", "tasks");
  fs.readdirSync(tasks).filter((f) => f.endsWith(".md")).sort().forEach((f, n) => {
    const file = path.join(tasks, f);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^status: /m, `priority: "p${(n % 3) + 1}"\nstatus: `));
  });
};
const TEXT = "content/missions/payouts-reliability/README.md";
const made = (status, word) => ({
  change: ({ ws }) => { const file = path.join(ws, TEXT); fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^status: .*$/m, `status: ${status}`)); },
  expect: (page) => page.locator(".dodd-record-header").getByRole("combobox", { name: "Status", exact: true }).filter({ hasText: word }),
});
const holdOwn = async (page) => {
  const button = page.locator(".dodd-record-header").getByRole("combobox", { name: "Status", exact: true });
  await button.waitFor();
  await settled(page);
  await button.press("Enter");
  await page.getByRole("option", { name: "On hold", exact: true }).click();
  await page.getByRole("button", { name: "Make it On hold" }).press("Enter");
};
const failing = {
  act: async ({ page }) => { await page.route("**/api/missions/move", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })); await holdOwn(page); },
  expect: "Could not change the status: The file is locked",
};

export const P11 = {
  url: own,
  write: ({ ws }) => ranked(ws),
  states: {
    default: { expect: [FIRST, "Retries and backoff", "Should failed payouts retry at once or on the next business day?", "Keep payouts moving"] },
    draft: made("draft", "Draft"),
    active: "the same as the usual state: this mission is active",
    "on-hold": made("on-hold", "On hold"),
    complete: made("complete", "Complete"),
    // What waits is drawn above the tasks and later than they are: a press before that lands beside the row.
    "task-open": { act: async ({ page }) => { await page.locator("#waiting").getByText("Should failed payouts").waitFor(); await settled(page); await page.locator("#tasks").getByRole("link", { name: "Verify dead-letter queue alert threshold" }).click(); }, expect: (page) => page.locator(".dodd-over > .dodd-panel[data-state='ready']") },
    "status-fails": failing,
    "change-fails": failing,
    offline: { act: async ({ page, ctx }) => { await page.locator(".dodd-record-header").getByRole("combobox").waitFor(); await ctx.setOffline(true); await holdOwn(page); }, expect: "Could not change the status: The dashboard did not answer" },
    "no-roadmap": { url: "/missions/office-move", expect: "None yet. A checkpoint is a step in a roadmap stream that names this mission." },
    "files-unreadable": { change: ({ put }) => put(TEXT, "---\ntitle: [\n---\n"), expect: ["Some of this mission can't be read", "It can't be read."] },
    "waiting-unreadable": { before: (page) => page.route("**/api/ties", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })), expect: ["Some of this page can't be read: what waits for you and which agents work", FIRST] },
    loading: "not on this page: its data comes with the page, from files on this PC",
    empty: { write: ({ put, ws }) => { put("dodd.config.yaml", "moduleRoots: []\n"); writeMission(ws, "Quiet one"); }, url: "/missions/quiet-one", expect: "No task names this mission." },
    "no-match": "not on this page: nothing is searched or filtered here",
    "source-unreadable": { change: ({ put, ws }) => put(RETRIES(ws).slice(ws.length + 1), "phases: ["), expect: ["Some of this mission can't be read", "None that can be read"] },
    unreadable: { change: ({ block }) => block("content/missions"), expect: ["This mission can't be read", "Retry"] },
    "old-data": { once: true, act: async ({ block, listening }) => { await listening(); block("content/missions"); }, expect: ["This mission can't be read now. What you see is from before.", "Retries and backoff"] },
    "unknown-record": { url: "/missions/never-there", expect: ["No mission called “never-there”", "All missions"] },
    long: { change: ({ put }) => put("content/missions/a-long-one/README.md", `---\ntype: mission\ntitle: ${"A mission whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}\nstatus: active\nproject: KITE\n---\n\n# A long one\n\n${"without-a-place-to-break-".repeat(20)}\n`), url: "/missions/a-long-one", expect: "A mission whose title goes on" },
    one: { write: ({ put, ws }) => { put("dodd.config.yaml", "moduleRoots: []\n"); writeMission(ws, "The only mission", { done: 1, total: 3 }); }, url: "/missions/the-only-mission", expect: "Step 3" },
    many: {
      change: ({ put }) => { for (let n = 200; n < 350; n++) put(`content/tasks/T-0${n}-task.md`, `---\nid: T-0${n}\nkey: ATLAS-${n}\nproject: ATLAS\ntitle: Task ${n} of many\nstatus: ${n % 2 ? "done" : "todo"}\nowner: me\nlinks: ["[[payouts-reliability]]"]\n---\n`); },
      expect: "Task 348 of many",
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
