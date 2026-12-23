// Case 3, tasks.crud: quick add with tokens, edit, status change, comment, reload; the list and the board
// render; the task inspector keeps the detail pattern (URL, focus, Escape, Back).
import assert from "node:assert/strict";
import { expectDetailPattern, expectNotClipped, expectPersisted, expectTargets } from "../lib/assertions.mjs";
import { rows } from "../lib/list-page.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,[role=dialog]";

flow("tasks.crud", { server: "rw", parallel: true }, async ({ page, kind, phone, go }) => {
  const title = `E2E quick add ${kind} ${Date.now() % 100000}`;
  await go("/tasks");

  // Create task shows the add line; with tokens it creates the task and opens it.
  await page.getByRole("button", { name: "Create task" }).click();
  const add = page.getByPlaceholder(/Add a task/i);
  await add.fill(`${title} #e2e @ATLAS !p1 due:fri`);
  await add.press("Enter");
  const inspector = page.locator(DETAIL).last();
  await inspector.getByText(title).first().waitFor();
  const text = (await inspector.innerText()).replace(/\s+/g, " ");
  assert.ok(text.includes(title) && /P1/.test(text) && /ATLAS/.test(text) && /e2e/.test(text), `the tokens were not applied: ${text.slice(0, 200)}`);

  // Edit the title, change the status, comment: all three survive a reload.
  await page.getByRole("button", { name: /^Edit$/ }).click();
  // The editor's controls are 44px targets on a phone (B19, fixed for the task editor in v0.53).
  if (phone) await expectTargets(page, { scope: DETAIL });
  await page.getByLabel("Title").fill(`${title} edited`);
  await inspector.getByRole("button", { name: /^Status:/ }).click();
  await page.getByRole("option", { name: /Doing/ }).click();
  await page.getByRole("button", { name: /^Done$/ }).click();
  await page.getByPlaceholder(/Add a comment/i).fill(`E2E comment from ${kind}`);
  await page.getByRole("button", { name: /^Comment$/ }).click();
  await inspector.getByText(`E2E comment from ${kind}`).waitFor();
  await expectPersisted(page, async () => {}, async () => {
    const back = (await page.locator(DETAIL).last().innerText()).replace(/\s+/g, " ");
    assert.ok(back.includes(`${title} edited`), "the edited title did not persist");
    assert.ok(/Status Doing/.test(back), "the status change did not persist");
    assert.ok(back.includes(`E2E comment from ${kind}`), "the comment did not persist");
  });

  // The views render, and the new task is in the list and on the board.
  for (const view of ["list", "board"]) {
    await go(`/tasks?view=${view}&q=${encodeURIComponent(title)}`);
    await page.locator("h1").first().waitFor({ state: "visible" });
    await expectNotClipped(page, { scope: "main" });
    await page.getByText(`${title} edited`).first().waitFor({ timeout: 10_000 }).catch(() => assert.fail(`the ${view} view does not show the new task`));
  }

  // The task inspector keeps the detail pattern.
  const open = () => rows(page).filter({ hasText: "Write the runbook section" }).first().click();
  const reset = () => go("/tasks");
  await reset();
  await expectDetailPattern(page, { open, reset, param: "task", detail: DETAIL, phone });
});
