// P10, the missions and the open one: the ones of frame 0044.
import { removeMission, RETRIES, writeMission, writeMissions } from "../../fixtures/missions.mjs";

const [FIRST, SECOND] = ["Payouts reliability", "EU tax rates 2027"];
const open = "/missions?mission=payouts-reliability";
const status = (page) => page.locator(".dodd-panel").getByRole("combobox", { name: "Status", exact: true });
/** Up to the press that changes the status. */
const hold = async (page) => {
  await status(page).press("Enter");
  await page.getByRole("option", { name: "On hold", exact: true }).press("Enter");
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
    "waiting-unreadable": { before: (page) => page.route("**/api/ties", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })), expect: ["What waits for you and which agents work can't be read", FIRST] },
    loading: { hold: SECOND, expect: "Loading missions", never: SECOND },
    empty: { write: ({ put }) => put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Avery Lane\n"), expect: "No missions yet" },
    "no-match": { url: "/missions?q=nothing-like-it", expect: ["No missions match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ put, ws }) => put(RETRIES(ws).slice(ws.length + 1), "phases: ["), expect: ["Some of this page can't be read: content/roadmaps/payments-2027", FIRST] },
    unreadable: { change: ({ block }) => block("content/missions"), expect: ["Missions can't be read", "Retry"], never: "No missions yet" },
    "old-data": { once: true, act: ({ block }) => block("content/missions"), expect: ["Missions can't be read now. These are the ones from before.", SECOND] },
    "unknown-record": { url: "/missions?mission=never-there", expect: "No mission called “never-there”. It may have been renamed or deleted." },
    long: { change: ({ put }) => put("content/missions/a-long-one/README.md", `---\ntype: mission\ntitle: ${"A mission whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}\nstatus: active\nproject: KITE\n---\n\n# A long one\n`), url: "/missions?mission=a-long-one", expect: "A mission whose title goes on" },
    one: { write: ({ put, ws }) => { put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Avery Lane\n"); writeMission(ws, "The only mission", { done: 1, total: 3 }); }, expect: "The only mission" },
    many: { change: ({ ws }) => { for (let i = 1; i <= 150; i++) writeMission(ws, `Mission ${i} of many`, { project: "KITE", age: 60 * 86_400_000 + i }); }, expect: "Show 50 more" },
    "change-fails": {
      url: open,
      act: async ({ page }) => { await page.route("**/api/missions/move", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })); await hold(page); },
      expect: "Could not change the status: The file is locked",
    },
    offline: { url: open, act: async ({ page, ctx }) => { await status(page).waitFor(); await ctx.setOffline(true); await hold(page); }, expect: /Could not change the status: The dashboard did not answer/ },
    gone: { once: true, url: "/missions?mission=style-guide", act: async ({ page, ws }) => { await status(page).waitFor(); removeMission(ws, "Style guide"); }, expect: "This mission is not there any more." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
