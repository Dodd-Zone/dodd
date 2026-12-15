// Case 3, tasks.crud: quick add with tokens, edit, status change, comment, reload; the four views
// render; the task inspector keeps the detail pattern (URL, focus, Escape, Back).
import assert from "node:assert/strict";
import { expectDetailPattern, expectNotClipped, expectPersisted, expectTargets } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

// The task opens in the List view's register split (R4) or the v1 inspector; the first-row default is not an opened task.
const DETAIL = ".c-inspector,.rg-split:not([data-implicit]) > .rg-inspector,[role=dialog]";

flow("tasks.crud", { server: "rw", parallel: true }, async ({ page, kind, phone, go, bug }) => {
  const title = `E2E quick add ${kind} ${Date.now() % 100000}`;
  await go("/tasks?view=list");

  // Quick add with tokens creates the task and opens it.
  // On a phone quick add sits behind "Add & filter" (one control row before the first task).
  if (phone) await page.getByRole("button", { name: /^Add & filter/ }).click();
  const add = page.getByPlaceholder(/Add a task/i);
  await add.fill(`${title} #e2e @ATLAS !p1 due:fri`);
  await add.press("Enter");
  const inspector = page.locator(DETAIL).last();
  await inspector.waitFor();
  const text = (await inspector.innerText()).replace(/\s+/g, " ");
  assert.ok(text.includes(title) && /P1/.test(text) && /ATLAS/.test(text) && /e2e/.test(text), `the tokens were not applied: ${text.slice(0, 200)}`);

  // Edit the title, change the status, comment: all three survive a reload.
  await page.getByRole("button", { name: /^Edit$/ }).click();
  // The editor's controls are 44px targets on a phone (B19, fixed for the task editor in v0.53).
  if (phone) await expectTargets(page, { scope: DETAIL });
  await page.getByLabel("Title").fill(`${title} edited`);
  await page.getByRole("button", { name: /^Status:/ }).click();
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
  for (const view of ["today", "week", "board", "list"]) {
    await go(`/tasks?view=${view}`);
    await page.locator("h1").first().waitFor({ state: "visible" });
    await expectNotClipped(page, { scope: "main" });
    if (view === "board" || view === "list") await page.getByText(`${title} edited`).first().waitFor({ timeout: 10_000 }).catch(() => assert.fail(`the ${view} view does not show the new task`));
  }

  // The task inspector keeps the detail pattern.
  const open = () => page.locator(".tk-row", { hasText: "Write the runbook section" }).first().click();
  const reset = () => go("/tasks?view=list");
  await reset();
  await expectDetailPattern(page, { open, reset, param: "task", detail: DETAIL, phone });
});
