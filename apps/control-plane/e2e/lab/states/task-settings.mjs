// P09, Task settings: the lists and the trash of frame 0063.
import { writeTask } from "../../fixtures/tasks.mjs";

const FILE = "content/tasks/settings.yaml";
export const SETTINGS = `projects:
  - {key: ATLAS, name: Payments platform}
  - {key: NOVA, name: Currency pricing}
defaultProject: ATLAS
statuses:
  - {id: backlog, label: Backlog, category: open, board: false}
  - {id: todo, label: To do, category: open}
  - {id: doing, label: Doing, category: active}
  - {id: waiting, label: Waiting, category: waiting}
  - {id: blocked, label: Blocked, category: blocked, board: false}
  - {id: done, label: Done, category: closed}
priorities:
  - {id: p1, label: Urgent, tone: danger}
  - {id: p2, label: Normal}
  - {id: p3, label: Later}
`;
const trashed = (id, key, title) => [`content/.trash/tasks/${id}-x.md`, `---\nid: ${id}\nkey: ${key}\ntitle: ${title}\nstatus: todo\nowner: me\n---\n`];
export function writeSettings({ ws, put }) {
  put(FILE, SETTINGS);
  for (let n = 1; n <= 14; n++) writeTask(ws, 100 + n, { title: `Blocked by a partner ${n}`, status: "blocked", project: "ATLAS" });
  put(...trashed("T-0091", "ATLAS-118", "Old refund export"));
  put(...trashed("T-0092", "NOVA-71", "Duplicate rate check"));
  put("content/.trash/inbox/2026-12-01-an-idea.md", "---\ntitle: An idea for the rate page\ncaptured: 2026-12-01T10:00:00Z\n---\nText\n");
}

const form = (page) => page.locator(".dodd-task-settings");
const button = (page, name) => form(page).getByRole("button", { name, exact: true });
/** With the key: the bar refuses a press in the moment it appears. */
const save = (page) => button(page, "Save changes").press("Enter");
const nameOf = (page, i) => form(page).getByRole("textbox", { name: "Status name", exact: true }).nth(i);
const rename = (page) => nameOf(page, 1).fill("Next up");
const removeBlocked = async (page) => {
  await button(page, "Remove Blocked").press("Enter");
  await form(page).getByRole("combobox", { name: "Replacement for Blocked" }).click();
  await page.getByRole("option", { name: "Waiting", exact: true }).click();
};

export const P09 = {
  url: "/tasks/settings",
  write: writeSettings,
  states: {
    default: { expect: ["On the board", "Used by Create task when no project filter is set", "ATLAS-118", "An idea for the rate page"] },
    "settings-ignored": { change: ({ put }) => put(FILE, "statuses: [\n"), expect: "Nothing can be saved until content/tasks/settings.yaml is repaired", never: "On the board" },
    "empty-trash": { write: ({ put }) => put(FILE, SETTINGS), expect: "Nothing in the trash", never: "ATLAS-118" },
    "status-in-use": { act: ({ page }) => removeBlocked(page), expect: ["Used by 14 tasks", "Unsaved: Blocked removed; its 14 tasks move to Waiting"] },
    "not-in-the-list": { change: ({ ws }) => writeTask(ws, 200, { title: "By hand", status: "parked" }), expect: "1 task has the status parked, which is not in this list" },
    leaving: {
      act: async ({ page }) => { await rename(page); await page.getByRole("link", { name: "Projects", exact: true }).first().press("Enter"); },
      expect: ["Leave without saving?", "Not saved: statuses."],
    },
    "wrong-input": { act: async ({ page }) => { await nameOf(page, 1).fill(""); await save(page); }, expect: ["A status needs a name", "Could not save: see the statuses"] },
    conflict: {
      once: true,
      act: async ({ page, put }) => { await rename(page); put(FILE, SETTINGS.replace("label: Doing", "label: In hand")); await save(page); },
      expect: "The statuses changed elsewhere since you began",
    },
    "save-fails": {
      act: async ({ page }) => {
        await page.route("**/api/tasks/settings", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, json: { error: "The disk is full" } }) : route.continue()));
        await rename(page);
        await save(page);
      },
      expect: "Could not save: The disk is full",
    },
    "restore-fails": {
      act: async ({ page }) => {
        await page.route("**/api/tasks/trash", (route) => route.fulfill({ status: 409, json: { error: "a task T-0091 already exists; remove or rename it first" } }));
        await button(page, "Restore ATLAS-118").click();
      },
      expect: "It was not restored: a task T-0091 already exists",
    },
    "change-fails": "the same as save-fails",
    offline: { act: async ({ page, ctx }) => { await rename(page); await ctx.setOffline(true); await save(page); }, expect: "The dashboard did not answer." },
    loading: { hold: "On the board", expect: "Loading the task settings", never: "On the board" },
    empty: "the same as empty-trash: there are always statuses",
    "no-match": "not on this page: nothing is searched here",
    "source-unreadable": { change: ({ block }) => block("content/.trash/inbox"), expect: ["Some of this page can't be read: The deleted notes", "ATLAS-118"] },
    unreadable: { change: ({ block }) => block(FILE), expect: "Nothing can be saved until content/tasks/settings.yaml is repaired", never: "On the board" },
    "old-data": {
      once: true,
      act: async ({ page, put }) => { await rename(page); put(FILE, "statuses: [\n"); await button(page, "Restore NOVA-71").click(); await page.getByText("Nothing can be saved until").first().waitFor(); },
      expect: ["Nothing can be saved until", "Unsaved: To do renamed to Next up"],
    },
    "unknown-record": "not on this page: it is one page without records",
    long: {
      change: ({ put }) => { put(FILE, SETTINGS.replace("label: Waiting,", "label: Waiting for somebody in another company,")); put(...trashed("T-0093", "LONGESTKEY-10452", `${"A title that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`)); },
      expect: "LONGESTKEY-10452",
    },
    one: "the same as default",
    many: { change: ({ put }) => { for (let n = 1; n <= 60; n++) put(...trashed(`T-1${String(n).padStart(3, "0")}`, `ATLAS-${900 + n}`, `Deleted task ${n}`)); }, expect: "Deleted task 60" },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
