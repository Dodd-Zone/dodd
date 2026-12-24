// S06, the Feedback dialog of frame 0067, opened over the tasks of frame 0035.
import { writeTasks } from "../../fixtures/tasks.mjs";
import { PNG } from "../picture.mjs";

const dialog = (page) => page.getByRole("dialog", { name: "Feedback" });
const field = (page, name) => dialog(page).getByRole("textbox", { name, exact: true });
const choose = (page, name, mimeType, buffer) => dialog(page).locator("input[type=file]").setInputFiles({ name, mimeType, buffer });

/** One request of the page fails, so the technical details have a line, then the dialog opens from the menu or from More. */
async function open(page) {
  await page.route("**/api/tasks/lab", (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.evaluate(() => fetch("/api/tasks/lab"));
  // The open task covers the way to Feedback on a phone and on a narrow window: it is closed first.
  if (page.viewportSize().width < 1000) await page.keyboard.press("Escape");
  if (page.viewportSize().width <= 760) {
    await page.locator('.dodd-phone-tabs [data-action="more"]').click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Feedback", exact: true }).click();
  } else await page.locator(".dodd-rail").getByRole("button", { name: "Feedback", exact: true }).click();
  await dialog(page).waitFor();
}
async function filled(page) {
  await open(page);
  await field(page, "What happened").fill("The due date in the panel shows 24 Dec but the row says 3 days overdue.");
  await field(page, "What you expected").fill("Both show the same date.");
}
const then = (more) => async ({ page }) => {
  await filled(page);
  await more(page);
};
const PROMISE = "This report stays in this workspace. Nothing is sent.";

export const S06 = {
  url: "/tasks?task=T-0004",
  write: ({ ws }) => { writeTasks(ws); },
  states: {
    default: { act: then(async () => {}), expect: [PROMISE, "Page and record"] },
    "each-kind": { act: then((page) => dialog(page).getByRole("radio", { name: "Missing" }).check()), expect: (page) => page.locator('dialog input[value="missing"]:checked') },
    "no-image": { act: async ({ page }) => { await open(page); await dialog(page).getByRole("button", { name: "Keep in workspace" }).click(); }, expect: ["Write what happened.", "Upload image"] },
    "image-chosen": { act: then((page) => choose(page, "row.png", "image/png", PNG)), expect: ["row.png", "Replace image"] },
    "image-removed": {
      act: then(async (page) => {
        await choose(page, "row.png", "image/png", PNG);
        await dialog(page).getByRole("button", { name: "Remove image" }).click();
        await dialog(page).getByRole("button", { name: "Remove page and record" }).click();
      }),
      expect: "Upload image", never: "Page and record",
    },
    "file-refused": { act: then((page) => choose(page, "note.txt", "text/plain", Buffer.from("x"))), expect: "note.txt is not a PNG, JPEG or WebP image." },
    "details-changed": { act: then((page) => field(page, "Technical details").fill("Only what I want to keep.")), expect: (page) => page.locator("dialog textarea").filter({ hasText: "Only what I want to keep." }) },
    "details-emptied": { act: then((page) => field(page, "Technical details").fill("")), expect: (page) => page.locator("dialog textarea[data-mono]:empty") },
    "discard-asked": { act: then((page) => dialog(page).getByRole("button", { name: "Cancel", exact: true }).click()), expect: ["Discard what you typed?", "Keep editing"] },
    "discard-image": {
      act: async ({ page }) => {
        await open(page);
        await choose(page, "row.png", "image/png", PNG);
        await dialog(page).getByText("row.png").waitFor();
        await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
      },
      expect: ["Discard the image?", "Keep editing"],
    },
    "save-fails": {
      act: then(async (page) => {
        await page.route((url) => url.pathname === "/api/feedback", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The report couldn't be saved: Dodd isn't allowed to write there. Nothing was changed." }) }));
        await dialog(page).getByRole("button", { name: "Keep in workspace" }).click();
      }),
      expect: "Your text is still here.",
    },
  },
};
