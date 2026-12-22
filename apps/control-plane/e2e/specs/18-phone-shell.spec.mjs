import assert from "node:assert/strict";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const phone = { kinds: ["phone"] };

flow("phone.current-link", phone, async ({ page, go }) => {
  const checkCurrent = async (selector) => {
    const link = page.locator(`${selector} [aria-current="page"]`);
    await eventually(async () => {
      const visible = await link.evaluate((el) => {
        const bounds = el.parentElement.getBoundingClientRect();
        const tab = el.getBoundingClientRect();
        return tab.width > 0 && tab.left >= bounds.left - 1 && tab.right <= bounds.right + 1;
      });
      assert.ok(visible, `selected link in ${selector} fits on ${page.url()}`);
    });
  };
  await go("/inbound");
  await checkCurrent(".canvas > .dodd-tabs");
  await page.locator('.canvas > .dodd-tabs [data-page="inbox"]').click();
  await page.waitForURL("**/inbox");
  await checkCurrent(".canvas > .dodd-tabs");
  await go("/library/health");
  await checkCurrent(".canvas > .dodd-tabs");
  await go("/projects/ATLAS?tab=settings");
  await checkCurrent(".pf-tabs");
});

flow("phone.filters", phone, async ({ page, go }) => {
  const filters = page.getByRole("button", { name: /^Filters/ });
  await go("/activity");
  await filters.click();
  const area = page.getByRole("group", { name: "Area" });
  await area.getByRole("link", { name: /^Decision/ }).click();
  await page.waitForURL((url) => url.searchParams.get("area") === "decision");
  await page.reload();
  await filters.waitFor();
  assert.match(await filters.innerText(), /Decision/);

  await go("/missions");
  const status = page.getByRole("group", { name: "Status" });
  assert.equal(await status.count(), 0);
  await filters.click();
  await status.getByRole("button", { name: /^Draft/ }).click();
  await filters.click();
  await filters.click();
  assert.match(await status.locator('[aria-pressed="true"]').innerText(), /^Draft/);

  await go("/sessions");
  await filters.waitFor();
  assert.equal(await page.getByRole("group", { name: "Which sessions" }).count(), 0);
  await filters.click();
  await page.getByRole("button", { name: /^Scheduled/ }).click();
  await filters.click();
  const scope = page.getByRole("button", { name: /^Agent: Claude Code/ });
  assert.equal(await scope.locator(".sel-hint").innerText(), String(await page.locator(".ss-row").count()));
  // At 320px the agent label gives way to the search field; its count stays in view.
  await page.setViewportSize({ width: 320, height: 640 });
  await eventually(async () => {
    const search = await page.locator(".sessions-toolbar input[type=search]").boundingBox();
    const box = await scope.boundingBox();
    const hint = await scope.locator(".sel-hint").boundingBox();
    assert.ok(search.width >= 112, `Sessions search is ${search.width}px wide at 320px`);
    assert.ok(hint && hint.width > 0 && hint.x + hint.width <= Math.min(box.x + box.width, 304), "the agent count is clipped at 320px");
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await scope.click();
  await page.getByRole("option", { name: /Codex/ }).click();
  await page.waitForURL("**/sessions/codex");
  await settle(page);
  const codex = page.getByRole("button", { name: /^Agent: Codex/ });
  await codex.waitFor();
  assert.equal(await codex.locator(".sel-hint").innerText(), String(await page.locator(".ss-row").count()));
});

flow("phone.table-headers", phone, async ({ page, go }) => {
  for (const [path, table, expected] of [
    ["/tasks?view=list", "Tasks", ["Task", "Status"]],
    ["/packs", "Installed packs", ["Pack", "Version", "State"]],
    ["/library", "Library documents", ["Document", "Type", "Status", "Updated", "Actions"]],
    ["/activity", "Activity, newest first", ["Time", "Area", "Event", "Record"]],
  ]) {
    await go(path);
    const grid = page.getByRole("table", { name: table, exact: true });
    await grid.waitFor();
    assert.deepEqual(await grid.getByRole("columnheader").allTextContents(), expected, path);
    const firstRow = grid.getByRole("row").filter({ has: page.getByRole("cell").nth(1) }).first();
    assert.equal(await firstRow.getByRole("cell").count(), expected.length, path);
  }
});

flow("phone.keyboard-clearance", phone, async ({ page, go }) => {
  await go("/");
  let controls = 0;
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press("Tab");
    const clearance = await page.evaluate(() => {
      const focused = document.activeElement;
      if (!focused.closest("main")) return null;
      return document.querySelector(".dodd-phone-tabs").getBoundingClientRect().top - focused.getBoundingClientRect().bottom;
    });
    if (clearance == null) continue;
    controls++;
    assert.ok(clearance >= 3, `focus ring clears the phone bar at step ${i + 1}`);
  }
  assert.ok(controls > 0, "Tab reached the page controls");
});

// A phone detail sheet covers the page, so nothing behind it may take focus (DS19, DS39; design review S9): the page
// behind is inert while the sheet is open, Tab stays in the sheet, and closing the sheet gives the page back.
flow("phone.sheet-inert", phone, async ({ page, go }) => {
  const inSheet = () => page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"]')].pop()?.contains(document.activeElement) ?? false);
  for (const url of [
    "/?task=T-0003",
    "/tasks?task=T-0003",
    "/tasks?view=list&task=T-0003",
    "/missions?mission=2026-12-03-orbit-release-train",
    "/sessions?id=c1a0de00-0000-4000-8000-000000000004",
  ]) {
    await go(url);
    await page.locator('[role="dialog"][aria-modal="true"]').last().waitFor();
    await eventually(async () => {
      const behind = await page.evaluate(() => {
        const sheet = [...document.querySelectorAll('[aria-modal="true"]')].pop();
        const focusable = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
        return [...document.querySelectorAll(focusable)]
          .filter((el) => !sheet.contains(el) && !el.closest("[inert]") && el.getClientRects().length > 0)
          .map((el) => el.outerHTML.slice(0, 80));
      });
      assert.deepEqual(behind, [], `${url}: controls behind the sheet can take focus`);
    });
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await inSheet(), `${url}: Tab ${i + 1} left the sheet`);
    }
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Shift+Tab");
      assert.ok(await inSheet(), `${url}: Shift+Tab ${i + 1} left the sheet`);
    }
  }
  // Close goes back to the page before (D17), so make that the record's own list, not the last sheet above.
  await go("/sessions");
  await go("/sessions?id=c1a0de00-0000-4000-8000-000000000004");
  await page.locator('[role="dialog"][aria-modal="true"]').last().waitFor();
  await page.keyboard.press("Escape");
  await eventually(async () => {
    assert.equal(new URL(page.url()).search, "", "closing the sheet did not return to the list");
    assert.equal(await page.locator("[inert]").count(), 0, "closing the sheet left the page inert");
  });
  // Widening the window with the sheet open puts the record beside the list: nothing stays inert.
  await go("/tasks?view=list&task=T-0003");
  await page.locator('[role="dialog"][aria-modal="true"]').last().waitFor();
  assert.ok((await page.locator("[inert]").count()) > 0, "the open sheet marks the page behind it inert");
  await page.setViewportSize({ width: 1440, height: 900 });
  await eventually(async () => assert.equal(await page.locator("[inert]").count(), 0, "a record beside the list left the page inert"));
  assert.equal(await page.locator('[aria-modal="true"]').count(), 0, "the record is still a modal at 1440");
});
