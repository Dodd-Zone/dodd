// Case 3, tasks.crud: create, edit, status change, comment, reload; the list and the board render. What an open task does is spec 39,
// what Create task does spec 30.
import assert from "node:assert/strict";
import { expectNotClipped, expectPersisted, expectTargets } from "../lib/assertions.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".dodd-panel";

flow("tasks.crud", { server: "rw", parallel: true }, async ({ page, kind, phone, go }) => {
  const title = `E2E new task ${kind} ${Date.now() % 100000}`;
  await go("/tasks");

  // Create task makes the task with what was chosen and opens it.
  await page.getByRole("button", { name: "Create task" }).click();
  const dialog = page.getByRole("dialog", { name: "Create task" });
  await dialog.getByRole("textbox", { name: "Title" }).fill(title);
  await settled(page);
  await dialog.getByRole("combobox", { name: "Priority" }).click();
  await page.getByRole("option", { name: /P1/ }).click();
  await dialog.getByRole("combobox", { name: "Labels" }).fill("e2e");
  await dialog.getByRole("combobox", { name: "Labels" }).last().press("Enter"); // a phone types it in a sheet
  if (phone) await page.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await dialog.getByRole("textbox", { name: "Notes" }).press("Control+Enter");
  const inspector = page.locator(DETAIL).last();
  await inspector.getByText(title).first().waitFor();
  const text = (await inspector.innerText()).replace(/\s+/g, " ");
  assert.ok(text.includes(title) && /P1/.test(text) && /e2e/.test(text), `what was chosen is not there: ${text.slice(0, 200)}`);

  // Edit the title, change the status, comment: all three survive a reload.
  if (phone) await expectTargets(page, { scope: DETAIL });
  await settled(page);
  await inspector.getByRole("button", { name: title, exact: true }).click();
  await inspector.locator("[data-part='edit'] > textarea").fill(`${title} edited`);
  await page.keyboard.press("Enter");
  await inspector.getByRole("button", { name: `${title} edited`, exact: true }).waitFor();
  await inspector.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: /Doing/ }).click();
  await inspector.getByRole("textbox", { name: "Add a comment" }).fill(`E2E comment from ${kind}`);
  await page.getByRole("button", { name: /^Comment$/ }).click();
  await inspector.getByText(`E2E comment from ${kind}`).waitFor();
  await expectPersisted(page, async () => {}, async () => {
    const back = (await page.locator(DETAIL).last().innerText()).replace(/\s+/g, " ");
    assert.ok(back.includes(`${title} edited`), "the edited title did not persist");
    assert.match(await inspector.getByRole("combobox", { name: "Status" }).innerText(), /Doing/, "the status change did not persist");
    assert.ok(back.includes(`E2E comment from ${kind}`), "the comment did not persist");
  });

  // The views render, and the new task is in the list and on the board.
  for (const view of ["list", "board"]) {
    await go(`/tasks?view=${view}&q=${encodeURIComponent(title)}`);
    await page.locator("h1").first().waitFor({ state: "visible" });
    await expectNotClipped(page, { scope: "main" });
    await page.getByText(`${title} edited`).first().waitFor({ timeout: 10_000 }).catch(() => assert.fail(`the ${view} view does not show the new task`));
  }
});
