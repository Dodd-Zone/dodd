// The number components of @dodd/ui in a real browser: names, tab stops, the size of the drawings, phone and forced colours.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("metric", "sparkline", "value-widget", "progress-bar", "steps", "numbers");

const size = async (locator) => { const { width, height } = await locator.boundingBox(); return [width, height]; };

describe("Numbers", { concurrency: true }, () => {
  check("a metric is one link that says the number, the change and whether it is good", async ({ page, ex, events }) => {
    const link = ex("metric", "emerald-lower-is-better").getByRole("link");
    await ex("metric", "emerald-lower-is-better").getByRole("link", {
      name: "Overdue tasks 21 down 3 since yesterday, better Last 14 days: lowest 21, highest 28, latest 21 lower is better · 7d avg 24", exact: true,
    }).waitFor();
    assert.equal(await link.count(), 1);
    await ex("metric", "four-in-a-row-two-on-a-phone").getByRole("link").first().focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["Decisions waiting"]);
  });

  check("a change is emerald only when it is for the better, whatever the tone of its metric", async ({ ex }) => {
    for (const [name, colour] of [["amber", "text-secondary"], ["coral", "text-secondary"], ["emerald-lower-is-better", "emerald"], ["blue", "emerald"], ["a-change-with-its-unit", "emerald"]]) {
      assert.equal(await style(ex("metric", name).locator("[data-part=trend]").first(), "color"), rgb(colour), name);
    }
  });

  check("in a list, only the row's own link takes keyboard focus", async ({ page, ex }) => {
    const rows = ex("numbers", "in-a-list");
    await rows.getByRole("link").first().focus();
    const stops = [];
    for (let i = 0; i < 3; i++) {
      stops.push(await page.evaluate(() => document.activeElement.textContent));
      await page.keyboard.press("Tab");
    }
    assert.deepEqual(stops, ["Payout retries", "Refund ledger", "Audit export"]);
    assert.ok(!(await rows.evaluate((el) => el.contains(document.activeElement))));
  });

  check("a sparkline keeps its size without data and while loading, and its end dot stays round", async ({ ex }) => {
    const box = (name) => size(ex("sparkline", name).locator(".dodd-sparkline"));
    for (const name of ["emerald", "one-point", "all-zeros", "no-data", "loading"]) assert.deepEqual(await box(name), [208, 36], name);
    const end = ex("sparkline", "emerald").locator("[data-part=end]");
    assert.deepEqual([await style(end, "vectorEffect"), await style(end, "strokeWidth"), await style(end, "strokeLinecap")], ["non-scaling-stroke", "5px", "round"]);
    assert.equal(await style(end, "stroke"), rgb("emerald"));
  });

  check("a metric card and a value keep their height while loading", async ({ ex }) => {
    const height = async (component, name, css) => (await size(ex(component, name).locator(css)))[1];
    for (const name of ["loading", "unavailable", "history-loading"]) assert.equal(await height("metric", name, ".dodd-metric"), await height("metric", "stale", ".dodd-metric"), name);
    // Also as narrow as a card on the Overview of a project can be.
    for (const width of ["", "200px"]) {
      for (const name of ["default", "unit-and-time", "loading", "none-yet", "with-a-status", "invalid", "revoked"]) {
        await ex("value-widget", name).locator(".dodd-value-widget").evaluate((e, to) => { e.style.width = to; }, width);
        assert.equal(await height("value-widget", name, ".dodd-value-widget"), await height("value-widget", "default", ".dodd-value-widget"), `${name} ${width}`);
      }
    }
  });

  check("a bar is 4px, drawn to scale, and one of two hundred still shows", async ({ ex }) => {
    const widths = (name) => ex("progress-bar", name).locator("[data-part=segment]").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    assert.equal((await size(ex("progress-bar", "checkpoints").locator("[data-part=bar]")))[1], 4);
    const [done, running, waiting, todo] = await widths("checkpoints");
    const near = (a, b) => Math.abs(a - b) < 1;
    assert.ok(near(done, 5 * running) && near(running, waiting) && near(waiting, todo), `${[done, running, waiting, todo]}`);
    assert.ok((await widths("one-of-two-hundred")).every((w) => w > 3.5));
  });

  for (const view of ["desktop", "phone"]) {
    check(`a card without a history has its number under the label (${view})`, async ({ ex }) => {
      const card = ex("metric", "no-history-as-a-card").locator(".dodd-metric");
      const [label, figure] = await Promise.all(["label", "figure"].map((part) => card.locator(`[data-part=${part}]`).boundingBox()));
      assert.ok(figure.y >= label.y + label.height && Math.abs(figure.x - label.x) < 1, JSON.stringify({ label, figure }));
    }, { view });
  }

  check("in a line, the change stands on the same line as the words after it", async ({ ex }) => {
    const [since, note] = await Promise.all(["since", "note"].map((part) => ex("metric", "a-change-as-a-line").locator(`[data-part=${part}]`).boundingBox()));
    assert.ok(Math.abs(since.y - note.y) < 1, JSON.stringify({ since, note }));
  });

  check("hover: a card gets a lighter ground, a line and a bar an underline", async ({ page, ex }) => {
    const card = ex("metric", "blue").locator(".dodd-metric");
    assert.equal(await style(card, "backgroundColor"), rgb("surface"));
    await card.hover();
    await page.waitForFunction(([el, want]) => getComputedStyle(el).backgroundColor === want, [await card.elementHandle(), rgb("raised")]);
    assert.equal(await style(card.locator("[data-part=value]"), "color"), rgb("blue"));
    for (const root of [ex("metric", "no-history").locator(".dodd-metric"), ex("progress-bar", "stream-as-a-link").locator(".dodd-progress")]) {
      const label = root.locator("[data-part=label]");
      const look = async () => [await style(label, "color"), await style(label, "textDecorationLine")];
      assert.deepEqual(await look(), [rgb("text"), "none"]);
      await root.hover();
      assert.deepEqual(await look(), [rgb("text"), "underline"]);
    }
    assert.equal(await style(ex("progress-bar", "stream-as-a-link").locator("[data-part=figure]"), "color"), rgb("text"));
  });

  check("every number is set in tabular figures", async ({ page }) => {
    const numbers = page.locator(".dodd-metric [data-part=value], .dodd-metric [data-part=trend], .dodd-value-widget [data-part=value], .dodd-progress [data-part=figure], .dodd-progress [data-part=entry]");
    const variants = await numbers.evaluateAll((els) => els.map((e) => getComputedStyle(e).fontVariantNumeric));
    assert.ok(variants.length > 30, String(variants.length));
    assert.deepEqual(new Set(variants), new Set(["tabular-nums"]));
  }, { whole: true }); // other components draw these numbers too

  check("steps: a list with the current one marked", async ({ ex }) => {
    const list = ex("steps", "the-third-of-five").getByRole("list", { name: "Release" });
    assert.equal(await list.getByRole("listitem").count(), 5);
    assert.equal((await list.locator("[aria-current=step]").textContent()).trim(), "Review");
  });

  check("phone: two cards side by side, the line under the number, and the full words kept for a screen reader", async ({ ex }) => {
    const cards = ex("metric", "four-in-a-row-two-on-a-phone").locator(".dodd-metric");
    const [a, b, c] = await Promise.all([0, 1, 2].map((i) => cards.nth(i).boundingBox()));
    assert.ok(a.y === b.y && c.y > a.y && b.x > a.x);
    const [figure, line] = [await cards.first().locator("[data-part=figure]").boundingBox(), await cards.first().locator(".dodd-sparkline").boundingBox()];
    assert.ok(line.y >= figure.y + figure.height);
    assert.ok(!(await cards.first().locator("[data-part=since]").isVisible()));
    assert.match(await cards.first().locator("[data-part=spoken]").textContent(), /up 2 since yesterday, worse/);
    const [stale, loading] = await Promise.all(["stale", "loading"].map((name) => size(ex("metric", name).locator(".dodd-metric"))));
    assert.equal(loading[1], stale[1]);
  }, { view: "phone" });

  check("forced colours: the done part of a bar stays solid and the rest is an outline", async ({ ex }) => {
    const [done, todo] = [0, 3].map((i) => ex("progress-bar", "checkpoints").locator("[data-part=segment]").nth(i));
    assert.notEqual(await style(done, "backgroundColor"), await style(todo, "backgroundColor"));
    assert.equal(await style(todo, "borderTopWidth"), "1px");
  }, { forcedColors: "active" });
});
