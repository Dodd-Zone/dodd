// The chart components of @dodd/ui in a real browser: names, tab stops, the size of the drawings, phone and forced colours.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { systemColours } from "../lib/device.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("run-dots", "health-strip", "flow-chart", "stream-summary");

const boxes = (locator) => locator.evaluateAll((els) => els.map((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height, right: x + width, bottom: y + height }; }));
const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;

describe("Charts", { concurrency: true }, () => {
  check("run dots: a sentence, 10px and 6px, and many of them wrap", async ({ ex }) => {
    await ex("run-dots", "ten-runs").getByRole("img", { name: "Last 10 runs, oldest first: ok, ok, skipped, ok, degraded, ok, failed, ok, ok, running", exact: true }).waitFor();
    const dots = (name) => boxes(ex("run-dots", name).locator("[data-part=dot]"));
    assert.ok((await dots("ten-runs")).every((d) => d.width === 10 && d.height === 10));
    assert.ok((await dots("dense")).every((d) => d.width === 6 && d.height === 6));
    assert.equal(await style(ex("run-dots", "ten-runs").locator("[data-state=failed]"), "color"), rgb("coral"));
    const heights = await Promise.all(["ten-runs", "no-runs", "unavailable", "loading"].map(async (name) => (await boxes(ex("run-dots", name).locator(".dodd-run-dots")))[0].height));
    assert.deepEqual(heights, [16, 16, 16, 16]);
  });

  check("health strip: a list whose only tab stop is the link to the failed run", async ({ page, ex, events }) => {
    const strip = ex("health-strip", "one-failed");
    assert.equal(await strip.getByRole("list", { name: "Sources" }).getByRole("listitem").count(), 3);
    const link = strip.getByRole("link", { name: "maintenance-review · 03:00", exact: true });
    assert.equal(await strip.locator("a, button, [tabindex]").count(), 1);
    assert.deepEqual([await style(link, "color"), await style(link, "textDecorationLine")], [rgb("coral"), "underline"]);
    await link.focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["#job-failure"]);
  });

  check("health strip: a source that sent nothing keeps its line, and a line without a detail is its own link", async ({ ex }) => {
    const lines = ex("health-strip", "an-old-answer-a-newer-state-and-nothing").getByRole("listitem");
    assert.deepEqual(await lines.evaluateAll((els) => els.map((e) => e.dataset.state)), ["unavailable", "unavailable", "unavailable", "healthy"]);
    assert.equal(await style(lines.last().getByRole("link", { name: "healthy: Backups · nightly", exact: true }), "textDecorationLine"), "underline");
  });

  check("flow chart: bars stand to scale on the line, in pairs that do not touch", async ({ ex }) => {
    const chart = ex("flow-chart", "two-weeks");
    const [plot] = await boxes(chart.locator("svg"));
    const opened = await boxes(chart.locator("[data-part=bar][data-series=opened]"));
    const closed = await boxes(chart.locator("[data-part=bar][data-series=closed]"));
    assert.deepEqual([opened.length, closed.length], [14, 13], "a zero has no bar");
    // 9 closed is the top of the axis; 8 opened is 8/9 of it. The outline is drawn half inside its box.
    assert.ok(near(closed[9].y, plot.y), JSON.stringify([closed[9], plot]));
    assert.ok(near(opened[10].y, plot.y + plot.height / 9, 1.4), JSON.stringify([opened[10], plot]));
    assert.ok(opened.every((bar, i) => i === 0 || bar.x > opened[i - 1].right + 10));
    for (const [i, bar] of closed.slice(0, 5).entries()) assert.ok(bar.x - opened[i].right >= 3, `day ${i}`);
    assert.equal(await style(chart.locator("[data-part=bar][data-series=opened]").first(), "fill"), "none");
    assert.equal(await style(chart.locator("[data-part=bar][data-series=closed]").first(), "fill"), rgb("emerald"));
  });

  check("flow chart: the numbers of the axis stand on their lines", async ({ ex }) => {
    const chart = ex("flow-chart", "two-weeks");
    const labels = await boxes(chart.locator("[data-part=axis] > span"));
    const [plot] = await boxes(chart.locator("svg"));
    labels.forEach((label, i) => assert.ok(near(label.y + label.height / 2, plot.y + (plot.height * i) / 3, 1), `${i}`));
  });

  for (const view of ["desktop", "phone"]) {
    check(`flow chart: keeps its size without numbers and while loading (${view})`, async ({ ex }) => {
      const size = async (name) => { const [{ width, height }] = await boxes(ex("flow-chart", name).locator(".dodd-flow-chart")); return [width, height]; };
      const want = await size("two-weeks");
      // Whether a line wraps depends on the font, so the place of the legend is checked too.
      for (const name of ["two-weeks", "loading"]) {
        const [[totals], [legend]] = await Promise.all(["totals", "legend"].map((part) => boxes(ex("flow-chart", name).locator(`[data-part=${part}]`))));
        assert.equal(legend.y >= totals.bottom, view === "phone", name);
      }
      for (const name of ["all-zeros", "one-day", "no-history", "unavailable", "loading"]) assert.deepEqual(await size(name), want, name);
    }, { view });
  }

  check("flow chart: links to both lists, and every day for a screen reader", async ({ ex, plain }) => {
    for (const chart of [ex("flow-chart", "two-weeks"), plain("flow-chart", "two-weeks")]) {
      const group = chart.getByRole("group", { name: "Tasks opened and closed" });
      assert.deepEqual(await group.getByRole("link").allTextContents(), ["Opened 64", "Closed 71"]);
      // The dashboard's globals.css takes the underline off every link; the chart keeps its own.
      await chart.page().addStyleTag({ content: "a { color: inherit; text-decoration: none; }" });
      for (const link of await group.getByRole("link").all()) assert.equal(await style(link, "textDecorationLine"), "underline");
      assert.equal(await group.getByRole("listitem").count(), 14);
      assert.equal(await group.getByRole("listitem").first().textContent(), "7 Dec: opened 4, closed 5");
    }
  });

  check("every number is set in tabular figures", async ({ page }) => {
    const numbers = page.locator(".dodd-health-strip [data-part=text], .dodd-health-strip [data-part=detail], .dodd-flow-chart :is([data-part=total], [data-part=period], [data-part=axis] > span, [data-part=dates] > span)");
    const variants = await numbers.evaluateAll((els) => els.map((e) => getComputedStyle(e).fontVariantNumeric));
    assert.ok(variants.length > 60, String(variants.length));
    assert.deepEqual(new Set(variants), new Set(["tabular-nums"]));
  });

  check("phone: nothing is cut off, no bars overlap, and links are 44px targets", async ({ page, ex }) => {
    for (const component of ["run-dots", "health-strip", "flow-chart", "stream-summary"]) {
      const wide = await page.locator(`[data-component=${component}] .ex-node > *`).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().right > innerWidth || e.scrollWidth > e.clientWidth + 1).map((e) => e.outerHTML.slice(0, 90)));
      assert.deepEqual(wide, [], component);
    }
    const strip = ex("health-strip", "long-text");
    const [[words], [detail]] = await Promise.all(["text", "detail"].map((part) => boxes(strip.locator(`[data-part=${part}]`))));
    assert.ok(detail.y >= words.bottom && near(detail.x, words.x), "a detail that wraps starts under the words");
    const bars = (await boxes(ex("flow-chart", "two-weeks").locator("[data-part=bar]"))).sort((a, b) => a.x - b.x);
    assert.ok(bars.every((bar, i) => i === 0 || bar.x >= bars[i - 1].right));
    for (const link of [ex("health-strip", "one-failed").getByRole("link"), ex("flow-chart", "two-weeks").getByRole("link").first()]) assert.ok((await boxes(link))[0].height >= 44);
  }, { view: "phone" });

  check("forced colours: the two bars and the dots have the colour of the text and keep their shapes", async ({ page, ex }) => {
    const chart = ex("flow-chart", "two-weeks");
    assert.equal(await style(chart.locator("[data-part=bar][data-series=opened]").first(), "fill"), "none");
    assert.notEqual(await style(chart.locator("[data-part=bar][data-series=closed]").first(), "fill"), "none");
    // A drawing isn't recoloured by itself: in the palette's colours it is too pale on a light theme.
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      const text = (await systemColours(page)).CanvasText;
      for (const part of ["[data-part=bar][data-series=opened]", "[data-part=bar][data-series=closed]", "[data-part=swatch][data-series=opened]", "[data-part=swatch][data-series=closed]"]) assert.equal(await style(chart.locator(part).first(), "color"), text, `${part}, ${colorScheme}`);
      const dots = await ex("run-dots", "ten-runs").locator("[data-part=dot]").evaluateAll((all) => all.map((e) => ({ state: e.dataset.state, color: getComputedStyle(e).color, shape: e.innerHTML })));
      assert.ok(dots.every(({ color }) => color === text), colorScheme);
      assert.equal(new Set(dots.map(({ shape }) => shape)).size, new Set(dots.map(({ state }) => state)).size, "a shape for each state");
    }
  }, { forcedColors: "active" });
});
