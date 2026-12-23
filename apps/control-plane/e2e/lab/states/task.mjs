// P06, one task in its panel: the task of frame 0035, and an agent's. Its own page is in the state "page".
import fs from "node:fs";
import path from "node:path";
import { AGENTS, commentsFile, fileOf, MINE, writeAround, writeTask, writeTasks } from "../../fixtures/tasks.mjs";

const TITLE = "Retry failed payouts after bank timeout";
const at = (id) => `/tasks?task=${id}`;
const panel = (page) => page.locator(".dodd-panel");
/** With the keys: the clock stands still here, so a click looks like the second one of a double click. */
const edit = async (page) => {
  await panel(page).getByRole("button", { name: "Edit", exact: true }).press("Enter");
  await panel(page).getByRole("textbox", { name: "Notes" }).fill("Somebody is typing here.");
};
/** The panel over a page that is no list of tasks. */
const over = (page) => page.locator(".dodd-over").getByText("Payouts reliability").first();
/** Another priority, with the keys. */
const lower = async (page) => {
  await panel(page).getByRole("combobox", { name: "Priority" }).press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
};
const trash = ({ ws }) => {
  const file = fileOf(ws, 4), to = path.join(ws, "content", ".trash", "tasks", path.basename(file));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(file, to);
};

export const P06 = {
  url: at(MINE),
  write: ({ ws, root }) => { writeTasks(ws); writeAround(ws, path.join(root, "home", "claude_config_dir")); },
  states: {
    default: { expect: ["Confirm exponential backoff", "2 of 5", "Payouts reliability", "Fix payout queue timeout backoff", "Verified the 15m backoff limit", "Missing"] },
    mine: "the same as default",
    agents: { url: at(AGENTS), expect: ["Agent task · read-only", "Working now", (page) => panel(page).getByRole("textbox", { name: "Add a comment" })], never: "Notes and brief Edit" },
    page: { url: `/tasks/${MINE}`, expect: [(page) => page.getByRole("heading", { level: 1, name: TITLE }), "2 of 5", "Verified the 15m backoff limit"] },
    "over-today": { url: `/?task=${MINE}`, expect: [over, "2 of 5", "Verified the 15m backoff limit", "Test the dead-letter retries"] },
    "over-roadmap": { url: `/roadmaps/payments-2027?task=${MINE}`, expect: [over, "2 of 5", "Verified the 15m backoff limit", "Test the dead-letter retries"] },
    "in-trash": { change: trash, expect: ["is in the trash", "Restore from trash"] },
    unsaved: { act: ({ page }) => edit(page), expect: ["1 unsaved change: text of the notes", "Discard"] },
    "save-conflict": {
      once: true,
      act: async ({ page, ws, atNow }) => {
        await edit(page);
        atNow(() => writeTask(ws, 4, { key: "ATLAS-142", title: TITLE, status: "doing", project: "ATLAS", priority: "p1", body: "Written by somebody else meanwhile.\n" }));
        // A minute later than the version that is open: the clock of the fixtures stands still.
        const file = fileOf(ws, 4);
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^updated: "(.+)"$/m, (_, time) => `updated: "${new Date(Date.parse(time) + 60_000).toISOString()}"`));
        await panel(page).getByRole("button", { name: "Save", exact: true }).press("Enter");
      },
      expect: ["The notes as they are saved now", "Written by somebody else meanwhile."],
    },
    "phone-focus": "the same as default: its title has the focus on every width, ten of ten in 39-task-panel.spec.mjs",
    loading: { hold: "Verified the 15m", url: `/tasks/${MINE}`, expect: (page) => panel(page).locator("[data-part='notice']"), never: "2 of 5" },
    unreadable: { change: ({ block }) => block("content/tasks/T-0004-task.md"), expect: ["Some of this task can't be read"] },
    "source-unreadable": { change: ({ ws }) => { fs.rmSync(commentsFile(ws, MINE)); fs.mkdirSync(commentsFile(ws, MINE)); }, expect: ["Some of this task can't be read", "2 of 5"] },
    "unknown-record": { url: at("T-9999"), expect: "This task does not exist any more." },
    empty: { change: ({ ws }) => { fs.rmSync(commentsFile(ws, MINE)); writeTask(ws, 4, { title: "Only a title" }); }, expect: ["No notes.", "None yet."] },
    long: {
      change: ({ ws }) => writeTask(ws, 4, { key: "LONGESTKEY-10452", title: `${"A title that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(4)}`, project: "ATLAS", priority: "p1", due: -29, body: `${"A long note. ".repeat(60)}\n\n- [ ] ${"an-item-without-a-break-".repeat(6)}\n`, refs: [`content/${"a-very-long-folder-name/".repeat(6)}file.md`] }),
      expect: "LONGESTKEY-10452",
    },
    "change-fails": {
      act: async ({ page }) => {
        await page.route("**/api/tasks/T-0004", (route) => route.abort());
        await lower(page);
      },
      expect: ["Could not save: The dashboard did not answer", "Retry"],
    },
    "no-match": "not on this page: a panel has no filters",
    "old-data": {
      once: true,
      act: async ({ page, ws, block }) => {
        await panel(page).getByText("Fix payout queue timeout backoff").waitFor(); // the last that comes
        // In one step: file by file, the page would read the task when its comments are gone already and its own file isn't.
        fs.renameSync(path.join(ws, "content", "tasks"), path.join(ws, "content", ".tasks-away"));
        block("content/tasks");
        await lower(page);
      },
      expect: ["This task can't be read now. What you see is from before.", "2 of 5", "Verified the 15m backoff limit", "Could not save: the system says ENOTDIR"],
    },
    one: "not on this page: a panel shows one record",
    many: "not on this page: a panel shows one record",
    offline: "waits for a word on a lost connection in the page kit (RD-27)",
    "read-only": "the same as agents",
  },
};
