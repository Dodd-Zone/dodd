// Case 12, inbound.sessions: an inbound source's Details open an inspector, and a session opens in
// one with ?id=. Back leaving the Sessions page instead of closing the detail is B03.
import assert from "node:assert/strict";
import { expectDetailPattern, expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

flow("inbound.sessions", { parallel: true }, async ({ page, phone, go, bug }) => {
  await go("/inbound");
  await expectNotClipped(page, { scope: "main" });
  const details = page.getByRole("button", { name: /details/i }).first();
  await expectDetailPattern(page, { open: () => details.click(), reset: () => go("/inbound"), phone, checks: ["viewport", "focus", "escape"] });

  const open = () => page.locator("main a, main button", { hasText: "Why does the Atlas export take twice as long" }).first().click();
  const reset = () => go("/sessions");
  // A session opens in the register inspector (R4) beside the list (not the first-row default a desktop
  // shows), or as a dialog (sheet, phone page).
  const SESSION = ".rg-split:not([data-implicit]) > .rg-inspector,[role=dialog]";
  await reset();
  await expectNotClipped(page, { scope: "main" });
  await expectDetailPattern(page, { open, reset, param: "id", detail: SESSION, phone, checks: ["viewport", "focus", "url", "escape"] });
  await bug("B03", "Escape and Back close the session and drop ?id=, instead of leaving the page", async () => {
    await expectDetailPattern(page, { open, reset, param: "id", detail: SESSION, phone, checks: ["escape-url", "back"] });
  }, { reason: /Back left the page|the URL still has|Back did not close/ });
  assert.ok((await go("/sessions/codex")).status() < 400, "/sessions/codex answers");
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

// Transcript search shows only the newest query: a slow earlier answer must not replace it (V60-30).
flow("sessions.search-race", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/sessions");
  const box = page.getByRole("searchbox");
  let release;
  const held = new Promise((r) => (release = r));
  await page.route(/\/api\/sessions\?.*filter=rollback/, async (route) => {
    await held;
    await route.continue();
  });
  await box.fill("rollback");
  await box.press("Enter");
  await box.fill("atlas export");
  await box.press("Enter");
  const foot = page.locator(".ss-foot");
  await foot.getByText(/mention "atlas export"/).waitFor({ state: "visible" });
  // The older answer lands now (or its request is dropped); wait for it, then for the page to render what it does with it.
  const isOld = (r) => /filter=rollback/.test(r.url());
  const landed = Promise.race([page.waitForEvent("requestfinished", isOld), page.waitForEvent("requestfailed", isOld)]);
  release();
  await landed;
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
  assert.match(await foot.innerText(), /"atlas export"/, "the older query's answer did not replace the newer one");
  assert.equal(await box.inputValue(), "atlas export");
});

// The session views are a WAI-ARIA tablist: one Tab stop, arrows move, each tab names its panel (V60-69).
flow("sessions.tabs", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/sessions");
  await page.locator(".ss-row").first().click();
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
