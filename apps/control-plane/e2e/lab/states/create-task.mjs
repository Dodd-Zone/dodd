// P07, Create task over the list of frame 0035, with a mission and a roadmap step to link it to.
import path from "node:path";
import { writeAround, writeTasks } from "../../fixtures/tasks.mjs";

const dialog = (page) => page.getByRole("dialog", { name: "Create task" });
const text = (page, name) => dialog(page).getByRole("textbox", { name: new RegExp(`^${name}( \\(required\\))?$`) });
const submit = (page) => dialog(page).getByRole("button", { name: "Create task", exact: true }).press("Enter");
const TITLE = "Ask the bank for its retry window";
const filled = async (page) => {
  await dialog(page).waitFor();
  await text(page, "Title").fill(TITLE);
  await text(page, "Notes").fill("## Brief\n\nWhich hours does it answer in, and how often may we ask?");
};
const then = (more) => async ({ page }) => { await filled(page); await more(page); };
const typed = (page) => dialog(page).getByText("Which hours does it answer in");
const holds = (page) => dialog(page).getByRole("button", { name: "Discard", exact: true });
const answer = (status, json) => (page) => page.route((u) => u.pathname === "/api/tasks", (route) => route.fulfill({ status, json }));

export const P07 = {
  url: "/tasks?create=1",
  write: ({ ws, root }) => { writeTasks(ws); writeAround(ws, path.join(root, "home", "claude_config_dir")); },
  states: {
    default: { act: ({ page }) => dialog(page).waitFor(), expect: ["Linked to", "Steps that are still to do"] },
    filled: { act: then(async () => {}), expect: typed },
    "wrong-input": { act: async ({ page }) => { await dialog(page).waitFor(); await submit(page); }, expect: "Give the task a title." },
    "save-fails": { act: then(async (page) => { await answer(500, { error: "The task's file can't be written now, because Dodd isn't allowed to write there. Check that its folder can be written to, then try again." })(page); await submit(page); }), expect: "The task was not created" },
    "discard-asked": { act: then((page) => dialog(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter")), expect: [holds, "Keep editing"] },
    "draft-kept": {
      act: then(async (page) => {
        await page.reload();
        await page.locator(".dodd-toolbar").getByRole("button", { name: "Create task" }).click();
        await dialog(page).waitFor();
      }),
      expect: typed,
    },
    "source-unreadable": { change: ({ block }) => block("content/roadmaps"), act: then(async () => {}), expect: "Some missions or roadmaps can't be read" },
    long: { act: then((page) => text(page, "Title").fill(`${"A title that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(4)}`)), expect: (page) => dialog(page).locator("input[value*='without-a-place-to-break']") },
    loading: "not on this page: only the two lists wait, and say so when they are opened",
    empty: "the same as default",
    "no-match": "not on this page: a dialog has no filters",
    unreadable: "not on this page: it reads no file of its own",
    "old-data": "not on this page: it is read each time it opens",
    "unknown-record": "not on this page: it shows no record",
    one: "not on this page: it shows no record",
    many: "not on this page: it shows no record",
    "change-fails": "the same as save-fails",
    offline: "waits for a word on a lost connection in the page kit (RD-27)",
    "read-only": "not on this page: only the owner opens it",
  },
};
