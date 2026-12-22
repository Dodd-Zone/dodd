// What stands around the rows of @dodd/ui in a real browser: toolbar, Show more, Empty state, loading skeleton.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { check, rgb, style } from "../lib/examples.mjs";

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height }; });
const focused = (page) => page.evaluate(() => { const e = document.activeElement; return e.getAttribute("aria-label") ?? e.textContent; });
const live = (bar) => bar.locator("[data-part=live]").textContent();

describe("Lists", { concurrency: true }, () => {
  for (const width of [1024, 1920]) {
    check(`toolbar at ${width}px: one line, every filter in it, nothing folded`, async ({ ex }) => {
      const bar = ex("register-toolbar", "flat").locator(".dodd-toolbar");
      assert.equal(await bar.getByRole("combobox").count(), 4);
      assert.equal(await bar.getByRole("button", { name: /^Filters/ }).count(), 0);
      const middles = await bar.locator("[data-part=tools]").evaluate((e) => [...e.querySelectorAll("input[type=search], select, [data-part=count], button[data-part=control]")].filter((c) => c.getClientRects().length).map((c) => { const r = c.getBoundingClientRect(); return r.y + r.height / 2; }));
      assert.ok(middles.length >= 7 && Math.max(...middles) - Math.min(...middles) <= 2, JSON.stringify(middles));
      const [outer, end] = [await box(bar), await box(bar.locator("[data-part=end]"))];
      assert.ok(Math.abs(end.x + end.width - outer.x - outer.width) < 1, "the end stands at the end");
    }, { viewport: { width, height: 1080 } });
  }

  check("toolbar: a filter changes the count, which is announced, and Clear gives its focus to the search", async ({ page, ex }) => {
    const bar = ex("register-toolbar", "in-use").locator(".dodd-toolbar");
    assert.equal(await live(bar), "3 of 3 shown");
    assert.equal(await bar.getByRole("button", { name: "Clear", exact: true }).count(), 0);
    await bar.getByRole("combobox", { name: "Owner" }).selectOption("agent");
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
    assert.deepEqual([await focused(page), await live(bar)], ["0 selected", "0 selected"]);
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

  check("show more: focus stays on the button while it loads and goes to the end with the last page", async ({ page, ex, events }) => {
    const place = ex("show-more", "three-pages");
    const button = place.locator(".dodd-show-more button");
    await page.clock.install(); // the page stands still, so a slow machine can't end the loading between two presses
    await page.clock.pauseAt(Date.now() + 60_000);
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

  check("skeleton: as high and in the same columns as the rows that come, wide and narrow", async ({ ex }) => {
    const shape = (list, part) => list.locator(".dodd-row").first().evaluate((row, p) => { const r = (p ? row.querySelector(`[data-part=${p}]`) : row).getBoundingClientRect(); return [Math.round(r.x), Math.round(p ? r.width : r.height)]; }, part);
    const [soon, real] = [ex("loading-skeleton", "task"), ex("row-preset", "task")];
    assert.deepEqual(await shape(soon), await shape(real));
    assert.deepEqual(await shape(soon, "key"), await shape(real, "key"));
    assert.equal((await shape(soon, "main"))[0], (await shape(real, "main"))[0]);
    const [card, realCard] = [await box(ex("loading-skeleton", "task-narrow").locator(".dodd-row").first()), await box(ex("row-preset", "task-narrow").locator(".dodd-row").nth(1))];
    assert.ok(card.width === realCard.width && Math.abs(card.height - realCard.height) <= 12, JSON.stringify([card, realCard]));
    assert.equal(await style(soon.locator("[data-part=bar]").first(), "backgroundColor"), rgb("raised"));
  });

  check("empty state and plain forms look the same", async ({ ex, plain }) => {
    for (const [component, name] of [["empty-state", "filtered"], ["show-more", "loading"], ["loading-skeleton", "mission"]]) {
      const [a, b] = [await box(ex(component, name).locator(".ex-node")), await box(plain(component, name).locator(".ex-node"))];
      assert.deepEqual([a.width, a.height], [b.width, b.height], `${component} ${name}`);
    }
  });
});
