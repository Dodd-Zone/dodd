// The number components of @dodd/ui in a real browser: names, tab stops, the size of the drawings, phone and forced colours.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { check, rgb, style } from "../lib/examples.mjs";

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
    for (const name of ["loading", "unavailable"]) assert.equal(await height("metric", name, ".dodd-metric"), await height("metric", "stale", ".dodd-metric"), name);
    for (const name of ["loading", "invalid", "revoked"]) assert.equal(await height("value-widget", name, ".dodd-value-widget"), await height("value-widget", "default", ".dodd-value-widget"), name);
  });

  check("a bar is 4px, drawn to scale, and one of two hundred still shows", async ({ ex }) => {
    const widths = (name) => ex("progress-bar", name).locator("[data-part=segment]").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    assert.equal((await size(ex("progress-bar", "checkpoints").locator("[data-part=bar]")))[1], 4);
    const [done, running, waiting, todo] = await widths("checkpoints");
    assert.ok(Math.abs(done - 5 * running) < 1 && running === waiting && waiting === todo, `${[done, running, waiting, todo]}`);
    assert.ok((await widths("one-of-two-hundred")).every((w) => w >= 4));
  });

  check("every number is set in tabular figures", async ({ page }) => {
    const numbers = page.locator(".dodd-metric [data-part=value], .dodd-metric [data-part=trend], .dodd-value-widget [data-part=value], .dodd-progress [data-part=figure], .dodd-progress [data-part=entry]");
    const variants = await numbers.evaluateAll((els) => els.map((e) => getComputedStyle(e).fontVariantNumeric));
    assert.ok(variants.length > 30, String(variants.length));
    assert.deepEqual(new Set(variants), new Set(["tabular-nums"]));
  });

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
