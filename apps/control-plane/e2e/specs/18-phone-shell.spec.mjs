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
  const capture = page.getByRole("dialog", { name: "Capture" });
  await capture.getByRole("textbox").fill("Half a thought");
  await back(capture, "Capture");
  await settled(page);
  await tab("Capture").click();
  assert.equal(await capture.getByRole("textbox").inputValue(), "Half a thought", "Back keeps what is typed");
  await back(capture, "Capture once more");

  await settled(page);
  await tab("More").click();
  await back(page.getByRole("dialog", { name: "More" }), "More");
  // The focus goes back a moment after the sheet has left the page.
  await eventually(async () => assert.equal(await tab("More").evaluate((e) => e === document.activeElement), true, "the focus is back on its button"));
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
