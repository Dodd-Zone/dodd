// Case 20, address.close: closing a record goes back to the page of the dashboard it was opened from, and
// never leaves the dashboard (D17, lib/use-detail-param.ts), in a real browser with its own history.
import assert from "node:assert/strict";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const MISSION = "2026-12-03-orbit-release-train";
const FROM_MISSION = `/missions?mission=${MISSION}`;

flow("address.close", { server: "rw" }, async ({ page, ctx, phone, base, go }) => {
  const title = `Close rule, ${phone ? "phone" : "desktop"} ${Date.now()}`;
  const made = await page.request.post(`${base}/api/tasks`, { data: { title, links: [`[[${MISSION}]]`] } });
  assert.equal(made.status(), 201, "the seed task was created");
  const { id } = await made.json();
  const TASK = `/tasks?task=${id}`;

  const opened = async (p = page) => {
    await p.locator(".c-inspector, .rg-inspector").filter({ hasText: id }).first().waitFor({ state: "visible" });
    await settle(p);
  };
  const at = (path, p = page) => eventually(() => assert.equal(p.url(), `${base}${path}`));
  const openFromMission = async (p = page) => {
    await p.getByRole("link", { name: title, exact: true }).click();
    await at(TASK, p);
    await opened(p);
  };

  // Opened from a mission, it closes back onto the mission.
  await go(FROM_MISSION);
  await openFromMission();
  await page.keyboard.press("Escape");
  await at(FROM_MISSION);

  // Two presses before the first lands go back one page, not two.
  await go("/inbox");
  await go(FROM_MISSION);
  await openFromMission();
  await page.locator("button.c-inspector-close").filter({ visible: true }).first().evaluate((b) => (b.click(), b.click()));
  await at(FROM_MISSION);
  await page.waitForTimeout(500);
  await at(FROM_MISSION);

  // A deep link in a new tab: the tab stays on the list.
  const tab = await ctx.newPage();
  await tab.goto(`${base}${TASK}`);
  await opened(tab);
  await tab.keyboard.press("Escape");
  await at("/tasks", tab);
  await tab.close();

  // From another site (localhost is another origin than 127.0.0.1): close does not go back to it.
  const elsewhere = base.replace("127.0.0.1", "localhost");
  assert.notEqual(elsewhere, base);
  await page.goto(`${elsewhere}/inbox`);
  await go(TASK);
  await opened();
  await page.keyboard.press("Escape");
  await at("/tasks");

  // A browser without the Navigation API: replaced with the list, still in the dashboard.
  const old = await ctx.newPage();
  await old.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
  await old.goto(`${base}${FROM_MISSION}`);
  await settle(old);
  await openFromMission(old);
  await old.keyboard.press("Escape");
  await at("/tasks", old);
  await old.close();

  if (phone) return; // the record covers the list, so there is no moving between records

  // A filter changed while the record is open stays when it closes: the list's old entry is not gone back to.
  await go("/tasks?view=list");
  await page.locator(`[data-register-row="${id}"] a.rg-row-link`).click();
  await opened();
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.fill(title);
  await eventually(() => assert.equal(new URL(page.url()).searchParams.get("q"), title));
  await page.locator("button.rg-ins-close").filter({ visible: true }).first().click();
  const searchKept = async () => {
    const url = new URL(page.url());
    assert.deepEqual([url.pathname, url.searchParams.get("task"), url.searchParams.get("q")], ["/tasks", null, title]);
    assert.equal(await search.inputValue(), title);
  };
  await eventually(searchKept);
  await page.waitForTimeout(500); // a navigation back would have landed by now
  await searchKept();

  // Moving between records replaces the entry: one close (and one Back) returns to the list.
  for (const [list, row, close] of [
    ["/tasks?view=list", "[data-register-row] a.rg-row-link", "button.rg-ins-close"],
    ["/inbox", "a.ib-row-title", "button.c-inspector-close"],
  ]) {
    await go("/missions");
    await go(list);
    const length = await page.evaluate(() => window.navigation.currentEntry.index);
    for (const nth of [0, 1, 2]) {
      await page.locator(row).nth(nth).click();
      await page.waitForURL(/[?&](task|note)=/);
      await settle(page);
    }
    assert.equal(await page.evaluate(() => window.navigation.currentEntry.index), length + 1, `${list}: one entry for three records`);
    await page.locator(close).filter({ visible: true }).first().click();
    await at(list);
  }
});
