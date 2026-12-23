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
