// What stands around the rows of @dodd/ui in a real browser: toolbar, Show more, Empty state, loading skeleton.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { checkOn, rgb, style } from "../lib/examples.mjs";
import { eventually } from "../lib/page.mjs";

const check = checkOn("register-toolbar", "show-more", "row-preset", "loading-skeleton", "empty-state");

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height }; });
const focused = (page) => page.evaluate(() => { const e = document.activeElement; return e.getAttribute("aria-label") ?? e.textContent; });
/** The page's time and that of its presses stand still, so a slow machine can't change the gap between two presses. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(Date.now() + 60_000); };
const middle = async (locator) => { await locator.scrollIntoViewIfNeeded(); const b = await box(locator); return [b.x + b.width / 2, b.y + b.height / 2]; };
const under = (page, at, selector) => page.evaluate(([x, y, s]) => document.elementFromPoint(x, y).closest(s)?.textContent, [...at, selector]);
const again = async (page) => { await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 }); };
/** Chooses in a filter as somebody does. */
const choose = async (bar, filter, option) => { await bar.getByRole("combobox", { name: filter }).click(); await bar.getByRole("option", { name: option }).click(); };
const live = (bar) => bar.locator("[data-part=live]").textContent();

describe("Lists", { concurrency: true }, () => {
  for (const width of [1024, 1920]) {
    check(`toolbar at ${width}px: one line, every filter in it, nothing folded`, async ({ ex }) => {
      const bar = ex("register-toolbar", "flat").locator(".dodd-toolbar");
      assert.equal(await bar.getByRole("combobox").count(), 4);
      assert.equal(await bar.getByRole("button", { name: /^Filters/ }).count(), 0);
      const middles = await bar.locator("[data-part=tools]").evaluate((e) => [...e.querySelectorAll("input[type=search], [data-part=count], button[data-part=control]")].filter((c) => c.getClientRects().length).map((c) => { const r = c.getBoundingClientRect(); return r.y + r.height / 2; }));
      assert.ok(middles.length >= 7 && Math.max(...middles) - Math.min(...middles) <= 2, JSON.stringify(middles));
      const [outer, end] = [await box(bar), await box(bar.locator("[data-part=end]"))];
      assert.ok(Math.abs(end.x + end.width - outer.x - outer.width) < 1, "the end stands at the end");
    }, { viewport: { width, height: 1080 } });
  }

  check("toolbar: a filter changes the count, which is announced, and Clear gives its focus to the search", async ({ page, ex }) => {
    const bar = ex("register-toolbar", "in-use").locator(".dodd-toolbar");
    assert.equal(await live(bar), "3 of 3 shown");
    assert.equal(await bar.getByRole("button", { name: "Clear", exact: true }).count(), 0);
    await choose(bar, "Owner", "Agent");
    assert.equal(await live(bar), "2 of 3 shown");
    await bar.getByRole("button", { name: "Clear", exact: true }).focus();
    await page.keyboard.press("Enter");
    assert.deepEqual([await live(bar), await focused(page)], ["3 of 3 shown", "Search tasks"]);
  });

  check("toolbar on a phone: the filters fold behind one button with their number", async ({ page, ex }) => {
    const bar = ex("register-toolbar", "in-use").locator(".dodd-toolbar");
    const toggle = bar.getByRole("button", { name: /^Filters/ });
    assert.deepEqual([await toggle.textContent(), await toggle.getAttribute("aria-expanded"), await bar.getByRole("radio").count(), await bar.getByRole("combobox").count()], ["Filters", "false", 0, 0]);
    const [search, fold, create] = [await box(bar.locator("[data-part=search]")), await box(toggle), await box(bar.getByRole("button", { name: "Create task" }))];
    assert.ok(search.width >= 80 && Math.abs(search.y - fold.y) < 1 && Math.abs(create.y - fold.y) < 1, JSON.stringify([search, fold, create]));
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const owner = bar.getByRole("radiogroup", { name: "Owner" });
    await owner.getByRole("radio", { name: "Me" }).focus();
    await page.keyboard.press("ArrowRight");
    await bar.getByRole("radiogroup", { name: "Due" }).getByRole("radio", { name: "Today" }).click();
    assert.deepEqual([await toggle.textContent(), await live(bar)], ["Filters · 2", "1 of 3 shown"]);
    assert.equal(await bar.getByRole("combobox", { name: "Sort" }).count(), 1, "a filter without chips keeps its control");
    await bar.getByRole("button", { name: "Clear", exact: true }).click();
    assert.deepEqual([await toggle.textContent(), await focused(page)], ["Filters", "Filters"], "Clear is gone, so its focus is on the button of the fold");
    await toggle.click();
    assert.equal(await bar.getByRole("radio").count(), 0);
  }, { view: "phone" });

  check("a narrow toolbar on a wide screen folds too", async ({ ex }) => {
    const [wide, narrow] = await Promise.all(["in-use", "in-use-narrow"].map((name) => style(ex("register-toolbar", name).locator(".dodd-toolbar-toggle"), "display")));
    assert.deepEqual([wide, narrow], ["none", "flex"]);
  });

  check("choosing several works by keyboard, is announced, and gives focus back", async ({ page, ex, events }) => {
    const place = ex("register-toolbar", "with-choosing");
    const bar = place.locator(".dodd-toolbar");
    await bar.getByRole("searchbox").fill("a");
    await bar.getByRole("button", { name: "Select" }).focus();
    await page.keyboard.press("Enter");
    assert.deepEqual([await focused(page), await live(bar)], ["Selection", "0 selected"]);
    assert.equal(await bar.getByRole("searchbox").count(), 0);
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab"); // Reject, Cancel, the first checkbox
    await page.keyboard.press("Space");
    assert.equal(await live(bar), "1 selected");
    await place.getByRole("checkbox", { name: "Choose NOVA-7" }).focus();
    await page.keyboard.press("Space");
    assert.equal(await live(bar), "2 selected");
    assert.equal(await place.locator("[data-selected]").count(), 2);
    await bar.getByRole("button", { name: "Reject 2" }).focus();
    await page.keyboard.press("Enter");
    assert.deepEqual([await focused(page), await events()], ["Select", ["reject 2"]]);
    assert.equal(await bar.getByRole("searchbox").inputValue(), "a", "what was typed is still there");
  });

  check("a double click does not press what takes the place of its button", async ({ page, ex, events }) => {
    const bar = ex("register-toolbar", "with-choosing").locator(".dodd-toolbar");
    await bar.scrollIntoViewIfNeeded();
    const select = await box(bar.getByRole("button", { name: "Select" }));
    await page.mouse.dblclick(select.x + select.width / 2, select.y + select.height / 2);
    await bar.getByRole("button", { name: "Cancel" }).waitFor();
    await page.waitForTimeout(600); // longer than a double click takes
    const cancel = await box(bar.getByRole("button", { name: "Cancel" }));
    await page.mouse.dblclick(cancel.x + cancel.width / 2, cancel.y + cancel.height / 2);
    await bar.getByRole("button", { name: "Create task" }).waitFor();
    assert.deepEqual(await events(), ["cancelled"]);
    await page.waitForTimeout(600);
    await bar.getByRole("button", { name: "Create task" }).click();
    assert.deepEqual(await events(), ["cancelled", "create"]);
  });

  check("a double click on Clear does not press Select, which takes its place", async ({ page, ex }) => {
    const bar = ex("register-toolbar", "with-choosing").locator(".dodd-toolbar");
    await standStill(page);
    let at;
    for (const gap of [0, 150, 300, 480]) {
      await choose(bar, "Owner", "Agent");
      at = await middle(bar.getByRole("button", { name: "Clear", exact: true }));
      await page.mouse.click(...at);
      assert.equal(await under(page, at, "button"), "Select");
      await page.clock.runFor(gap);
      await again(page);
      assert.deepEqual([await bar.locator("[data-part=selection]").count(), await live(bar)], [0, "3 of 3 shown"], `${gap} ms`);
      await page.clock.runFor(600);
    }
    await page.mouse.click(...at);
    assert.equal(await live(bar), "0 selected", "a press of its own counts");
  });

  check("a double tap on Clear does not open what comes under the finger", async ({ page, ex }) => {
    const place = ex("register-toolbar", "in-use");
    const bar = place.locator(".dodd-toolbar");
    await standStill(page);
    // As in a list that says no number: with it, the line of the number keeps the rows below the finger.
    await page.addStyleTag({ content: ".dodd-toolbar [data-part='end'] > [data-part='count'] { display: none !important; }" });
    await bar.getByRole("button", { name: /^Filters/ }).click();
    const me = bar.getByRole("radiogroup", { name: "Owner" }).getByRole("radio", { name: "Me" });
    const clear = bar.getByRole("button", { name: "Clear", exact: true });
    const down = async (locator) => (await box(locator)).y - (await box(bar)).y;
    // Once without a second tap, to see how far the first row comes up into the place of the button.
    await me.click();
    const bottom = (await down(clear)) + (await box(clear)).height;
    await clear.click();
    const row = await down(place.locator(".dodd-row").first());
    assert.ok(bottom - row >= 8, `the row starts at ${row}px, the button ended at ${bottom}px`);
    await page.clock.runFor(600);
    await me.click();
    const [x] = await middle(clear);
    const at = [x, (await box(bar)).y + (row + bottom) / 2];
    await page.clock.runFor(600);
    await page.touchscreen.tap(...at);
    assert.equal(await live(bar), "3 of 3 shown");
    assert.ok(await under(page, at, ".dodd-row"), "a row is there now");
    await page.clock.runFor(150);
    await page.touchscreen.tap(...at);
    assert.equal(await page.evaluate(() => location.hash), "");
    await page.clock.runFor(600);
    await page.touchscreen.tap(...at);
    await eventually(async () => assert.match(await page.evaluate(() => location.hash), /^#/, "a tap of its own opens it"));
  }, { view: "phone" });

  check("a double click on Show more does not open the row that takes its place; a press on a new row does", async ({ page, ex, events }) => {
    const place = ex("show-more", "three-pages");
    const hash = () => page.evaluate(() => location.hash);
    await standStill(page);
    const at = await middle(place.locator(".dodd-show-more button"));
    await page.mouse.click(...at);
    await page.clock.runFor(220);
    await place.getByRole("link", { name: "Answer 4" }).waitFor();
    assert.equal(await under(page, at, ".dodd-row"), "Answer 3");
    await again(page);
    assert.deepEqual([await hash(), await events()], ["", ["more"]]);
    await place.getByRole("link", { name: "Answer 4" }).click();
    await eventually(async () => assert.equal(await hash(), "#answer-4", "at once, elsewhere"));
    await page.clock.runFor(300);
    await page.mouse.click(...at);
    await eventually(async () => assert.equal(await hash(), "#answer-3", "later, at the same place"));
  });

  check("the toolbar takes a press as soon as the page is there", async ({ page, ex }) => {
    await page.evaluate(() => Object.defineProperty(Event.prototype, "timeStamp", { get: () => 100 })); // ms after the page began
    const toggle = ex("register-toolbar", "in-use").getByRole("button", { name: /^Filters/ });
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  }, { view: "phone" });

  check("toolbar without a search: the focus of Clear goes to the first filter", async ({ page, ex }) => {
    const bar = ex("register-toolbar", "without-a-search").locator(".dodd-toolbar");
    await choose(bar, "Owner", "Agent");
    await bar.getByRole("button", { name: "Clear", exact: true }).focus();
    await page.keyboard.press("Enter");
    assert.deepEqual([await live(bar), await focused(page)], ["3 of 3 shown", "Owner"]);
  });

  check("show more: focus stays on the button while it loads and goes to the end with the last page", async ({ page, ex, events }) => {
    const place = ex("show-more", "three-pages");
    const button = place.locator(".dodd-show-more button");
    await standStill(page);
    await button.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter"); // refused while loading
    assert.deepEqual([await place.locator(".dodd-show-more").getAttribute("data-state"), await events()], ["loading", ["more"]]);
    await page.clock.runFor(200);
    await page.waitForFunction((e) => e.querySelectorAll(".dodd-row").length === 4, await place.elementHandle());
    assert.equal(await focused(page), await button.textContent());
    await page.keyboard.press("Enter");
    await page.clock.runFor(200);
    await place.getByText("That's everything").waitFor();
    assert.deepEqual([await focused(page), await events()], ["That's everything", ["more", "more"]]);
  });

  // A record of each preset with a title of one line and what most of them have.
  const USUAL = { task: 1, project: 0, agenda: 0, mission: 1, roadmap: 1 };
  for (const [width, context] of [[1920, {}], [832, { viewport: { width: 832, height: 1080 } }], [360, { view: "phone" }]]) {
    check(`skeleton at ${width}px: every preset is as high as its rows, also in a narrow place`, async ({ ex }) => {
      for (const [preset, nth] of Object.entries(USUAL)) {
        for (const name of width === 832 && preset === "task" ? [`${preset}-narrow`] : [preset, `${preset}-narrow`]) { // at 832px every title of the task rows has two lines
          const [soon, real] = [await box(ex("loading-skeleton", name).locator(".dodd-row").first()), await box(ex("row-preset", name).locator(".dodd-row").nth(nth))];
          assert.ok(soon.width === real.width && Math.abs(soon.height - real.height) <= 2, `${name}: ${soon.height}px for ${real.height}px`);
        }
      }
    }, context);
  }

  check("skeleton: in the same columns as the rows that come", async ({ ex }) => {
    const shape = (list, part) => list.locator(".dodd-row").first().evaluate((row, p) => { const r = (p ? row.querySelector(`[data-part=${p}]`) : row).getBoundingClientRect(); return [Math.round(r.x), Math.round(p ? r.width : r.height)]; }, part);
    const [soon, real] = [ex("loading-skeleton", "task"), ex("row-preset", "task")];
    assert.deepEqual(await shape(soon), await shape(real));
    assert.deepEqual(await shape(soon, "key"), await shape(real, "key"));
    assert.equal((await shape(soon, "main"))[0], (await shape(real, "main"))[0]);
    assert.equal(await style(soon.locator("[data-part=bar]").first(), "backgroundColor"), rgb("raised"));
  });

  check("empty state and plain forms look the same", async ({ ex, plain }) => {
    for (const [component, name] of [["empty-state", "filtered"], ["show-more", "loading"], ["loading-skeleton", "mission"]]) {
      const [a, b] = [await box(ex(component, name).locator(".ex-node")), await box(plain(component, name).locator(".ex-node"))];
      assert.deepEqual([a.width, a.height], [b.width, b.height], `${component} ${name}`);
    }
  });
});
