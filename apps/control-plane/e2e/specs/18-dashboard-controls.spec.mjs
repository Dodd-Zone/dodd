import assert from "node:assert/strict";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { eventually } from "../lib/page.mjs";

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
