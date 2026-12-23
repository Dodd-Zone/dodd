import assert from "node:assert/strict";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { eventually, settle } from "../lib/page.mjs";

// The dialog itself is spec 29. Here: the other place that opens it.
flow("Add project from Task settings", {}, async ({ page, go }) => {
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
