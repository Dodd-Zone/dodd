import assert from "node:assert/strict";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { eventually } from "../lib/page.mjs";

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
  // The palette's own line: the field and an alert have roles of their own.
  const status = page.locator("#palette [role=status][aria-live]");
  assert.equal(await status.count(), 1);
  assert.equal(await status.textContent(), "");
  await input.fill("zzzzzznothingmatches");
  // The made-up workspace has a damaged job, so not all of it was searched.
  await eventually(async () => assert.match(await status.textContent(), /Nothing found in what can be searched\./));
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
  assert.ok(await status.evaluate((el) => !el.closest("[role=listbox]")));
  await input.fill(">");
  await eventually(async () => assert.match(await status.textContent(), /4 matches/));
  await page.keyboard.press("ArrowDown");
  assert.equal(await input.getAttribute("aria-activedescendant"), "palette-option-1");
  assert.ok(await input.evaluate((el) => el === document.activeElement));
});
