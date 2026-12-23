import assert from "node:assert/strict";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { eventually, settle } from "../lib/page.mjs";

// The dialog itself is spec 29. Here: both other places that open it.
flow("Add project from Task settings and from a task", {}, async ({ page, go }) => {
  await go("/tasks/settings");
  await page.getByRole("button", { name: "Add project" }).click();
  const dialog = page.getByRole("dialog", { name: "Add project" });
  const field = (name) => dialog.getByRole("textbox", { name: new RegExp(`^${name}`) });
  await field("Name").fill("Sample");
  await field("Key").fill("ATLAS");
  await dialog.getByText("Another project has this key.").waitFor();
  await dialog.getByRole("button", { name: "Cancel" }).press("Enter");
  await dialog.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await dialog.waitFor({ state: "detached" });

  await go("/tasks?task=T-0008");
  const project = page.locator(".dodd-panel").getByRole("combobox", { name: "Project" });
  await project.waitFor();
  await settled(page);
  await project.fill("Sample ledger");
  await page.getByRole("option", { name: /^Add project/ }).click();
  await field("Name").waitFor();
  assert.deepEqual([await field("Name").inputValue(), await field("Key").inputValue()], ["Sample ledger", "SL"], "the name that was typed in the task");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await page.locator(".dodd-panel").count(), 1, "Escape closes the dialog, and not the task under it");
});

flow("Owner options use their visible names", {}, async ({ page, go }) => {
  await go("/tasks?task=T-0008");
  const owner = page.locator(".dodd-panel").getByRole("combobox", { name: "Owner", exact: true });
  await owner.waitFor();
  await settled(page);
  await owner.click();
  assert.deepEqual(await page.getByRole("option").allInnerTexts(), ["Me", "Agent"]);
});

flow("Search announces settled results outside the listbox", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/tasks");
  await page.keyboard.press("Control+k");
  const input = page.locator("#palette-input");
  await input.waitFor();
  const status = page.locator("#palette").getByRole("status");
  assert.equal(await status.count(), 1);
  assert.equal(await status.textContent(), "");
  await input.fill("zzzzzznothingmatches");
  await eventually(async () => assert.match(await status.textContent(), /No matches/));
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
  assert.ok(await status.evaluate((el) => !el.closest("[role=listbox]")));
  await input.fill(">");
  await eventually(async () => assert.match(await status.textContent(), /4 matches/));
  await page.keyboard.press("ArrowDown");
  assert.equal(await input.getAttribute("aria-activedescendant"), "palette-option-1");
  assert.ok(await input.evaluate((el) => el === document.activeElement));
});

flow("The agenda changes only the owner's tasks and keeps the waiting queue reachable", { kinds: ["desktop"] }, async ({ page, go }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await go("/");
  const now = page.locator(".td-now");
  // The first one is an agent's: it can be opened here, not changed.
  assert.match(await now.innerText(), /cold start/);
  assert.equal(await now.getByRole("button", { name: /^(Mark as|Done|Reschedule)/ }).count(), 0);
  const mine = page.getByRole("group", { name: /Write the runbook section/ });
  // They show under the mouse.
  await mine.hover();
  assert.equal(await mine.getByRole("button", { name: /^(Mark as Doing|Done)$/ }).count(), 2);
  const agents = page.getByRole("group", { name: /Draft the migration notes/ });
  await agents.hover();
  assert.deepEqual(await agents.getByRole("button").allInnerTexts(), ["Open"]);
  const needs = page.locator(".td-needs");
  const total = await needs.locator(".td-need").count();
  assert.equal(await needs.locator(".td-need:visible").count(), 2);
  await needs.getByText(`Show all ${total}`).click();
  assert.equal(await needs.locator(".td-need:visible").count(), total);
  // The cut is CSS, so the server's first paint already has two rows: nothing shifts when the script loads.
  // Next's inline streaming scripts still run; the app's chunks never load, so this is the paint before hydration.
  const bare = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 }, colorScheme: "dark" });
  try {
    await bare.route("**/_next/static/chunks/**", (r) => r.abort());
    const first = await bare.newPage();
    await first.goto(page.url());
    await first.locator(".td-needs").waitFor();
    assert.equal(await first.locator(".td-needs .td-need:visible").count(), 2);
  } finally {
    await bare.close();
  }
});

flow("Whole words filters project context and keeps the query", {}, async ({ page, go }) => {
  await go("/projects/ATLAS?tab=context&q=Atla");
  const inspector = page.getByRole("region", { name: "Project context inspector", exact: true });
  const toggle = inspector.getByRole("checkbox", { name: "Whole words", exact: true });
  const excerpts = inspector.getByText("An excerpt around the match.").filter({ visible: true });
  assert.equal(await toggle.count(), 1);
  await excerpts.first().waitFor();
  await toggle.check();
  // Navigation can leave a hidden copy. Still require exactly one visible empty state.
  await inspector.getByText(/No matching evidence/).filter({ visible: true }).waitFor();
  await settle(page);
  assert.equal(await inspector.getByLabel("Focus on a question").inputValue(), "Atla");
  assert.ok(await toggle.isChecked());
  await toggle.uncheck();
  await excerpts.first().waitFor();
});
