// P18, the tabs Tasks, Missions and Roadmaps of a project, with a task or a mission open beside them: the ATLAS of frame 0051.
import { writeProjectPage } from "../../fixtures/project-page.mjs";

const at = (tab, more = "", key = "ATLAS") => `/projects/${key}?tab=${tab}${more}`;
const MISSION = "2026-12-01-payout-rounding";
/** A task that names the mission, with an answer it waits for. */
const task = ({ put }) => {
  put("content/tasks/T-9997-rounding.md", `---\nid: T-9997\nkey: ATLAS-9997\ntitle: Round the last cent\nstatus: todo\nowner: me\nproject: ATLAS\nlinks: ["[[${MISSION}]]"]\ncreated: "2026-12-01T00:00:00Z"\nupdated: "2026-12-01T00:00:00Z"\n---\n\nWhich cent goes where.\n`);
  put(".dodd/decisions/Q-0000009997.json", JSON.stringify({ id: "Q-0000009997", question: "Round up or down?", options: ["Up", "Down"], allow_other: true, asked_by: { kind: "task", ref: "T-9997" }, task_id: "T-9997", created: "2026-12-22T09:00:00Z" }));
};
const missions = ({ put }) => { for (let i = 1; i <= 60; i++) put(`content/missions/2026-11-01-part-${i}/README.md`, `---\nstatus: active\nproject: ATLAS\n---\n\n# Part ${i} of the move\n`); };
const LONG = `${"A title that goes on and on ".repeat(6)}${"Everything-in-one-word-".repeat(5)}`;

export const P18 = {
  url: at("missions"),
  write: ({ root }) => { writeProjectPage(root); },
  states: {
    default: { expect: ["Payout rounding", "Open in Missions"], never: "Webhook order" },
    tasks: { url: at("tasks"), expect: ["Task", "Open in Tasks", "Create task"], never: "of ORBIT" },
    board: { url: at("tasks", "&view=board"), expect: ["In progress", "Open in Tasks"] },
    create: { url: at("tasks"), act: ({ page }) => page.locator(".dodd-toolbar").getByRole("button", { name: "Create task" }).press("Enter"), expect: "Linked to" },
    roadmaps: { url: at("roadmaps"), expect: ["Payments 2027", "2 of 4", "Open in Roadmaps"] },
    mission: { url: at("missions", `&mission=${MISSION}`), change: task, expect: ["Round the last cent", "Round up or down?", "Your answer goes to"] },
    task: { url: at("tasks", "&task=T-9997"), change: task, expect: ["Which cent goes where.", "Linked records", "Payout rounding"] },
    "task-end": { url: at("tasks", "&task=T-9997"), change: task, act: async ({ page }) => { const last = page.locator(".dodd-panel").getByRole("button", { name: "Delete" }).first(); await last.waitFor(); await last.evaluate((e) => e.scrollIntoView({ block: "end" })); }, expect: "Delete" },
    "overview-record": { url: at("overview", `&mission=${MISSION}`), change: task, expect: ["Round the last cent", "Round up or down?"] },
    "no-tasks": { url: at("tasks", "", "STILL"), expect: "No tasks yet" },
    "no-missions": { url: at("missions", "", "STILL"), expect: "No missions yet" },
    "no-roadmaps": { url: at("roadmaps", "", "STILL"), expect: "No roadmaps yet" },
    loading: "the rows of the lists while they are read are those of the pages of all of them (P05, P10, P12)",
    empty: "the same as no-tasks, no-missions and no-roadmaps",
    "no-match": { url: at("tasks", "&status=done&due=overdue"), expect: ["No tasks match these filters", "Clear filters"] },
    "only-over": { change: ({ put }) => put(`content/missions/${MISSION}/README.md`, "---\nstatus: complete\nproject: ATLAS\n---\n\n# Payout rounding\n"), expect: ["No missions match these filters", "Show all missions"] },
    "source-unreadable": { change: ({ put }) => put("content/missions/2026-12-03-damaged/README.md", "---\nproject: [\n---\n"), expect: ["Some of this page can't be read: 2026-12-03-damaged", "Payout rounding"] },
    unreadable: { change: ({ block }) => block("content/missions"), expect: "Missions can't be read" },
    // The mission that can't be read brings the Retry with which the list is read again.
    "old-data": { once: true, change: ({ put }) => put("content/missions/2026-12-03-damaged/README.md", "---\nproject: [\n---\n"), act: async ({ page, block }) => { const retry = page.locator(".dodd-page [data-part='list']").getByRole("button", { name: "Retry" }).first(); await retry.waitFor(); block("content/missions"); await retry.press("Enter"); }, expect: ["Missions can't be read now. These are the ones from before.", "Payout rounding"] },
    "unknown-record": { url: at("missions", "&mission=no-such-mission"), expect: "No mission called “no-such-mission”" },
    long: { change: ({ put }) => put(`content/missions/${MISSION}/README.md`, `---\nstatus: active\nproject: ATLAS\n---\n\n# ${LONG}\n`), expect: "Everything-in-one-word" },
    one: "the same as default: it has one mission and one roadmap",
    many: { change: missions, expect: ["Part 1 of the move", "Show 11 more"] },
    "change-fails": "not on this page: a record's own changes are in its rows (P06, P11)",
    offline: { change: task, act: async ({ page, ctx }) => { await page.getByRole("link", { name: "Payout rounding" }).first().waitFor(); await ctx.setOffline(true); await page.getByRole("link", { name: "Payout rounding" }).first().press("Enter"); }, expect: "This mission can't be read" },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
