import assert from "node:assert/strict";
import { escapeIsBack } from "../lib/device.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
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
  await checkCurrent(".dodd-project .dodd-tabs");
});

flow("phone.filters", phone, async ({ page, go }) => {
  const filters = page.getByRole("button", { name: /^Filters/ });
  await go("/activity");
  await filters.click();
  await page.getByRole("combobox", { name: /^Type/ }).click();
  await page.getByRole("option", { name: "Review", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get("type") === "review");
  await page.reload();
  await filters.waitFor();
  assert.match(await filters.innerText(), /1/);

  await go("/sessions");
  await filters.click();
  await page.getByRole("combobox", { name: /^Where/ }).click();
  await page.getByRole("option", { name: "Codex", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get("where") === "codex");
  await settle(page);
  assert.match(await filters.innerText(), /2/, "with Started by, which begins at Me");
  // At 320px the search keeps its room beside the button.
  await page.setViewportSize({ width: 320, height: 640 });
  await eventually(async () => {
    const box = await page.getByRole("searchbox", { name: "Search sessions" }).boundingBox();
    assert.ok(box.width >= 112, `Sessions search is ${box.width}px wide at 320px`);
  });
});

// The device's Back closes what lies over the page, one thing for each press, and the page stays.
flow("phone.back", phone, async ({ page, go }) => {
  await go("/activity");
  await page.getByRole("button", { name: /^Filters/ }).click();
  await escapeIsBack(page);
  const at = await page.evaluate(() => [location.href, history.length]);
  const stays = async (words) => assert.deepEqual(await page.evaluate(() => [location.href, history.length]), at, words);
  const back = async (locator, words) => {
    await locator.waitFor();
    await page.keyboard.press("Escape");
    await locator.waitFor({ state: "detached" });
    await stays(words);
  };
  const tab = (name) => page.locator(".dodd-phone-tabs").getByRole("button", { name });

  // A filter with several values takes each one at once, so its sheet has nothing to be done with.
  const type = page.getByRole("dialog", { name: "Type" });
  await page.getByRole("combobox", { name: /^Type/ }).click();
  await type.getByRole("button", { name: "Close", exact: true }).waitFor();
  await back(type, "the choices of a filter");

  await settled(page); // the second press of a double one is refused
  await tab("Capture").click();
  const capture = page.getByRole("dialog", { name: "Quick capture" });
  await capture.getByRole("textbox").fill("Half a thought");
  await back(capture, "Capture");
  await settled(page);
  await tab("Capture").click();
  assert.equal(await capture.getByRole("textbox").inputValue(), "Half a thought", "Back keeps what is typed");
  // A question over it goes first.
  await capture.getByRole("button", { name: "Cancel" }).click();
  await back(page.getByRole("alertdialog"), "the question");
  assert.equal(await capture.isVisible(), true, "one press closes one thing");
  await capture.getByRole("button", { name: "More options" }).click();
  const full = page.getByRole("dialog", { name: "Capture new item" });
  await full.getByRole("button", { name: /^Kind/ }).click();
  await back(page.getByRole("listbox", { name: "Kind" }), "the list of kinds");
  assert.equal(await full.isVisible(), true, "the form around the list stays");
  await back(full, "the full form");

  await settled(page);
  await tab("More").click();
  await back(page.getByRole("dialog", { name: "More" }), "More");
  assert.equal(await tab("More").evaluate((e) => e === document.activeElement), true, "the focus is back on its button");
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
  // A record of the page kit is no sheet on a phone but the page itself (spec 31). The set of an activation group is one.
  const sheet = page.locator('[role="dialog"][aria-modal="true"]').last();
  const details = page.locator("main [data-register-row] a").first();
  await go("/review/activation");
  await details.click();
  await sheet.waitFor();
  await eventually(async () => {
    const behind = await page.evaluate(() => {
      const top = [...document.querySelectorAll('[aria-modal="true"]')].pop();
      const focusable = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
      return [...document.querySelectorAll(focusable)]
        .filter((el) => !top.contains(el) && !el.closest("[inert]") && el.getClientRects().length > 0)
        .map((el) => el.outerHTML.slice(0, 80));
    });
    assert.deepEqual(behind, [], "controls behind the sheet can take focus");
  });
  for (const [key, times] of [["Tab", 30], ["Shift+Tab", 5]]) {
    for (let i = 0; i < times; i++) {
      await page.keyboard.press(key);
      assert.ok(await inSheet(), `${key} ${i + 1} left the sheet`);
    }
  }
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await page.locator("[inert]").count(), 0, "closing the sheet left the page inert"));
  // Widening the window with the sheet open puts the record beside the list: nothing stays inert.
  await details.click();
  await sheet.waitFor();
  assert.ok((await page.locator("[inert]").count()) > 0, "the open sheet marks the page behind it inert");
  await page.setViewportSize({ width: 1440, height: 900 });
  await eventually(async () => assert.equal(await page.locator("[inert]").count(), 0, "a record beside the list left the page inert"));
  assert.equal(await page.locator('[aria-modal="true"]').count(), 0, "the record is still a modal at 1440");
});
