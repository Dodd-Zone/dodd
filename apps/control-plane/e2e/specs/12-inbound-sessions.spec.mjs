// Case 12, inbound.details: an inbound source's Details open an inspector.
import assert from "node:assert/strict";
import { expectDetailPattern, expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

flow("inbound.details", { parallel: true }, async ({ page, phone, go }) => {
  await go("/inbound");
  await expectNotClipped(page, { scope: "main" });
  const details = page.getByRole("button", { name: /details/i }).first();
  await expectDetailPattern(page, { open: () => details.click(), reset: () => go("/inbound"), phone, checks: ["viewport", "focus", "escape"] });
});

// Returned records (frame 0109): "Show them" lists only the returned ones, and once the last is done the register is the
// source's again, not an empty list. Each viewport uses its own record: the rw server is shared.
flow("inbound.returned", { server: "rw" }, async ({ page, phone, base, go }) => {
  const [source, key, title, other] = phone
    ? ["fx-alerts", "al-1", "Staging deploy of Atlas 3.14", "Orbit 2.8.1 release candidate"]
    : ["fx-reviews", "pr-409", "Add BTC and ETH price tiles", "Rotate the deploy token"];
  const res = await page.request.post(`${base}/api/inbound/archive`, { data: { source, key, archived: true, activityAt: "2020-01-01T00:00:00.000Z" } });
  assert.ok(res.ok(), "seeding an archived record whose source shows newer activity");
  await go(`/inbound?tab=${source}`);
  const banner = page.getByRole("status").filter({ hasText: "returned after new activity" });
  await banner.waitFor({ state: "visible" });
  await banner.getByRole("button", { name: "Show them" }).click();
  await page.getByRole("button", { name: "Show all" }).waitFor({ state: "visible" });
  assert.equal(await page.locator("main tr[data-row-key]").count(), 1, "Show them lists only the returned record");
  await page.getByRole("button", { name: new RegExp(`^Archive in Dodd: ${title}`) }).click();
  await banner.waitFor({ state: "detached" });
  await page.getByText(other).first().waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Show all" }).count(), 0, "the filter is gone with the banner");
});

// The session views are a WAI-ARIA tablist: one Tab stop, arrows move, each tab names its panel (V60-69).
flow("sessions.tabs", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/sessions?session=claude-code:c1a0de00-0000-4000-8000-000000000001");
  const tabs = page.getByRole("tab");
  await tabs.first().waitFor({ state: "visible" });
  assert.deepEqual(await tabs.evaluateAll((els) => els.map((e) => e.tabIndex)), [0, -1], "only the selected tab is a Tab stop");
  await tabs.first().focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await tabs.nth(1).getAttribute("aria-selected"), "true", "ArrowRight selects the next tab");
  assert.ok(await tabs.nth(1).evaluate((e) => e === document.activeElement), "and moves focus to it");
  await page.keyboard.press("Home");
  assert.equal(await tabs.first().getAttribute("aria-selected"), "true", "Home selects the first tab");
  const panel = page.getByRole("tabpanel");
  assert.equal(await tabs.first().getAttribute("aria-controls"), await panel.getAttribute("id"), "the tab controls its panel");
  assert.equal(await panel.getAttribute("tabindex"), "0", "the panel takes focus, so its content is reachable by keyboard");
  // The token breakdown opens from the keyboard, cache writes included.
  const tokens = page.locator("button.sd-stat", { hasText: "tokens" });
  await tokens.focus();
  await page.keyboard.press("Enter");
  assert.equal(await tokens.getAttribute("aria-expanded"), "true");
  assert.match(await page.locator(".sd-token-breakdown").innerText(), /cache read .*, cache write /);
});
