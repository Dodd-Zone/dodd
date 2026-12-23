// Case 13, palette: "Ask or jump". Ctrl K on desktop, the More sheet's Search on the phone; a query
// and Enter reach the target; Escape closes it and focus returns.
import assert from "node:assert/strict";
import { flow } from "../lib/spec.mjs";

flow("palette", { parallel: true }, async ({ page, phone, go }) => {
  await go("/tasks");
  if (phone) {
    await page.locator(".dodd-phone-tabs").getByRole("button", { name: /more/i }).click();
    await page.getByRole("dialog").last().getByRole("button", { name: /search|ask or jump|jump/i }).first().click();
  } else {
    await page.keyboard.press("Control+k");
  }
  const dialog = page.getByRole("dialog").last();
  await dialog.waitFor();
  assert.ok(await dialog.evaluate((d) => d.contains(document.activeElement)), "focus is not in the palette");
  await page.keyboard.type("runbook");
  await dialog.getByRole("option").first().waitFor();
  await page.keyboard.press("Enter");
  // The first hit for "runbook" is the task or its file in the Library: either way the URL names it.
  await page.waitForURL((u) => decodeURIComponent(u.href).includes("T-0003"));
  await page.locator(".c-inspector,.dodd-panel,[role=dialog]").last().waitFor();

  // Escape closes a freshly opened palette.
  await go("/tasks");
  if (phone) {
    await page.locator(".dodd-phone-tabs").getByRole("button", { name: /more/i }).click();
    await page.getByRole("dialog").last().getByRole("button", { name: /search|ask or jump|jump/i }).first().click();
  } else {
    await page.keyboard.press("Control+k");
  }
  await page.getByRole("dialog").last().waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
});
