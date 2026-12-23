import assert from "node:assert/strict";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { eventually, settle } from "../lib/page.mjs";

flow("Add project validation and color selection", {}, async ({ page, go }) => {
  await go("/tasks/settings");
  await page.getByRole("button", { name: "Add project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const name = dialog.getByPlaceholder("e.g. Customer support automation");
  const key = dialog.getByPlaceholder("CSA", { exact: true });
  await dialog.getByRole("button", { name: "Add project" }).click();
  assert.ok(await name.evaluate((el) => el === document.activeElement));
  assert.equal(await dialog.locator("[aria-invalid=true]").count(), 2);
  await name.fill("Sample");
  assert.equal(await dialog.locator("[aria-invalid=true]").count(), 0, "the suggested key also clears its required error");
  await name.clear();
  await key.fill("ATLAS");
  await name.fill("Sample");
  assert.equal(await name.getAttribute("aria-invalid"), null);
  assert.equal(await key.getAttribute("aria-invalid"), "true");
  assert.match(await dialog.innerText(), /another project has this key/);
  await dialog.getByRole("button", { name: "Add project" }).click();
  assert.ok(await key.evaluate((el) => el === document.activeElement));
  await key.fill("TEST");
  assert.equal(await dialog.locator("[aria-invalid=true]").count(), 0);
  assert.doesNotMatch(await dialog.innerText(), /a project needs|another project has/);

  const colors = dialog.getByRole("radiogroup", { name: "Color" });
  const selected = colors.getByRole("radio", { checked: true });
  const first = await selected.getAttribute("aria-label");
  await selected.focus();
  await page.keyboard.press("ArrowRight");
  assert.notEqual(await selected.getAttribute("aria-label"), first);
  assert.ok(await selected.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("ArrowLeft");
  assert.equal(await selected.getAttribute("aria-label"), first);
  await page.keyboard.press("Tab");
  assert.ok(await colors.evaluate((el) => !el.contains(document.activeElement)));
  const submit = await dialog.getByRole("button", { name: "Add project" }).boundingBox();
  assert.ok(submit.y + submit.height <= page.viewportSize().height);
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
