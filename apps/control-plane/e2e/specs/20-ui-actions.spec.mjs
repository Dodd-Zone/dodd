// The action components of @dodd/ui in a real browser: pointer, keyboard, focus, layout. No dashboard is involved:
// the page is built from the package's own examples (packages/ui/src/examples) and served from a fake origin.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";

const ORIGIN = "https://examples.test";
const VIEW = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  phone: { viewport: { width: 360, height: 780 }, hasTouch: true },
};

let browser;
let html;
before(async () => {
  html = await examplesPage();
  const pool = process.env.E2E_BROWSER_WS_POOL ? JSON.parse(process.env.E2E_BROWSER_WS_POOL) : [];
  const ws = pool.length ? pool[process.pid % pool.length] : process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(async () => { await browser?.close(); });

/** One test on the examples page. `ex(component, example)` finds an example; `events()` is what the examples reported. */
function check(name, body, { view = "desktop", ...context } = {}) {
  test(name, { timeout: 60_000 }, async () => {
    const ctx = await browser.newContext({ ...VIEW[view], colorScheme: "dark", ...context });
    try {
      await ctx.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: html }));
      const page = await ctx.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.goto(ORIGIN);
      await page.locator("main").waitFor();
      const ex = (component, example) => page.locator(`[data-component="${component}"] [data-example="${example}"]`);
      await body({ page, ex, events: () => page.evaluate(() => globalThis.doddEvents) });
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });
}

const rgb = (token) => { const hex = cssVariables[`--dodd-color-${token}`]; return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`; };
const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);
/** The computed style once its transition is over. */
const becomes = (locator, prop, value, what) => eventually(async () => assert.equal(await style(locator, prop), value, what), { timeout: 3000 });
const box = (locator) => locator.boundingBox();
const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const inWindow = async (page, locator) => {
  const b = await box(locator);
  const { width, height } = page.viewportSize();
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `outside the window: ${JSON.stringify(b)}`);
};

describe("Button", { concurrency: true }, () => {
  check("each variant has the sheet's idle, hover and disabled colours, and a ring on keyboard focus only", async ({ page, ex }) => {
    const none = "rgba(0, 0, 0, 0)";
    const expected = {
      primary: { idle: rgb("emerald"), hover: rgb("emerald-hover"), text: rgb("on-emerald"), off: rgb("surface") },
      secondary: { idle: rgb("raised"), hover: rgb("selected"), text: rgb("text"), off: rgb("surface") },
      quiet: { idle: none, hover: rgb("raised"), text: rgb("text"), off: none },
      destructive: { idle: none, hover: rgb("raised"), text: rgb("coral"), off: none },
    };
    for (const [variant, want] of Object.entries(expected)) {
      const idle = ex("button", `${variant}-idle`).getByRole("button");
      await becomes(idle, "backgroundColor", want.idle, variant);
      await idle.hover();
      await becomes(idle, "backgroundColor", want.hover, `${variant} hover`);
      await becomes(idle, "color", want.text, `${variant} hover text`);
      await idle.click();
      assert.equal(await style(idle, "outlineStyle"), "none", "a click draws no ring");
      const off = ex("button", `${variant}-disabled`).getByRole("button");
      await off.hover();
      assert.equal(await style(off, "backgroundColor"), want.off, `${variant} disabled`);
      assert.equal(await style(off, "color"), rgb("text-muted"), `${variant} disabled text`);
    }
    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth, s.outlineColor]; });
    assert.deepEqual(ring, ["solid", "2px", rgb("emerald")]);
  });

  check("busy keeps the width and the focus, and refuses a second press", async ({ page, ex, events }) => {
    const save = ex("button", "busy-when-pressed").locator("button");
    const before = await box(save);
    await save.focus();
    await page.keyboard.press("Enter");
    await ex("button", "busy-when-pressed").getByRole("button", { name: "Saving…", exact: true }).waitFor();
    assert.deepEqual(await box(save), before);
    assert.ok(await focused(save));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await save.click({ force: true });
    assert.deepEqual(await events(), ["save"]);
  });

  check("a disabled button shows its reason without hover, takes focus and refuses a press", async ({ page, ex, events }) => {
    const example = ex("button", "secondary-disabled");
    assert.ok(await example.getByText("Only your own tasks can be edited").isVisible());
    const off = example.getByRole("button", { name: "Reassign", exact: true });
    await off.focus();
    assert.ok(await focused(off));
    await page.keyboard.press("Enter");
    await off.click({ force: true });
    assert.deepEqual(await events(), []);
  });

  check("32px on a desktop, 44px when asked", async ({ ex }) => {
    assert.equal((await box(ex("button", "size-32px-44px-on-a-phone").getByRole("button"))).height, 32);
    assert.equal((await box(ex("button", "size-44px-everywhere").getByRole("button"))).height, 44);
    const icon = await box(ex("button", "icon-only").getByRole("button", { name: "Close", exact: true }));
    assert.deepEqual([icon.width, icon.height], [32, 32]);
  });

  check("reduced motion stops the spinner and the colour change", async ({ ex }) => {
    assert.equal(await style(ex("button", "primary-busy").locator(".dodd-spinner"), "animationDuration"), "0s");
    assert.match(await style(ex("button", "primary-idle").getByRole("button"), "transitionDuration"), /^0s(, 0s)*$/);
  }, { reducedMotion: "reduce" });

  check("forced colours keep an edge around every button, and mark a disabled one", async ({ ex }) => {
    const edge = async (name) => { const b = ex("button", name).getByRole("button"); return [await style(b, "borderTopWidth"), await style(b, "borderTopStyle"), await style(b, "borderTopColor")]; };
    const idle = await edge("quiet-idle");
    assert.deepEqual(idle.slice(0, 2), ["1px", "solid"]);
    assert.notEqual(idle[2], "rgba(0, 0, 0, 0)");
    assert.notEqual((await edge("quiet-disabled"))[2], idle[2]);
  }, { forcedColors: "active" });
});

describe("Tooltip", { concurrency: true }, () => {
  check("shows on hover, stays while the pointer is on it, and goes when it leaves", async ({ page, ex }) => {
    const example = ex("button", "icon-only");
    const tip = example.locator(".dodd-tip");
    assert.ok(!(await tip.isVisible()));
    await example.getByRole("button").hover();
    assert.ok(await tip.isVisible());
    assert.equal(await tip.textContent(), "Close");
    const b = await box(tip);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    assert.ok(await tip.isVisible(), "the pointer can cross onto the tip");
    await page.mouse.move(5, 5);
    await tip.waitFor({ state: "hidden" });
  });

  check("shows on keyboard focus; Escape hides it and leaves focus where it is", async ({ page, ex }) => {
    const example = ex("tooltip", "on-a-control");
    const tip = example.locator(".dodd-tip");
    await example.getByRole("button").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    assert.ok(await tip.isVisible());
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "hidden" });
    assert.ok(await focused(example.getByRole("button")));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await tip.isVisible(), "it comes back with the next focus");
    await page.keyboard.press("Enter");
    await tip.waitFor({ state: "hidden" });
  });

  for (const view of ["desktop", "phone"]) {
    check(`stays inside the window at its edges (${view})`, async ({ page, ex }) => {
      const example = ex("tooltip", "at-the-window-edge");
      const tip = example.locator(".dodd-tip");
      const button = example.getByRole("button");
      await page.addStyleTag({ content: "main { padding: 3000px 2px !important; }" });
      /** Scrolls until the button's bottom is `y` px below the top of the window. */
      const bottomAt = (y) => button.evaluate((el, to) => window.scrollBy(0, el.getBoundingClientRect().bottom - to), y);
      const gap = async () => { const [t, c] = [await box(tip), await box(button)]; return t.y > c.y ? t.y - c.y - c.height : -(c.y - t.y - t.height); };
      const height = page.viewportSize().height;
      await button.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await tip.waitFor();
      // It follows its control: under it, and over it where the window ends.
      for (const [y, want] of [[height / 2, 8], [height - 4, -8], [60, 8]]) {
        await bottomAt(y);
        await eventually(async () => assert.ok(Math.abs((await gap()) - want) < 1, `${await gap()}px at ${y}`), { timeout: 3000 });
        await inWindow(page, tip);
      }
    }, { view, hasTouch: false });
  }
});

describe("Text link", { concurrency: true }, () => {
  check("names, hover and press", async ({ page, ex, events }) => {
    await ex("text-link", "external").getByRole("link", { name: "Repository on GitHub, opens in a new tab", exact: true }).waitFor();
    await ex("text-link", "filter").getByRole("link", { name: "Unread reports · 6", exact: true }).waitFor();
    assert.equal(await ex("text-link", "refused-address").getByRole("link").count(), 0);
    const more = ex("text-link", "more").getByRole("link");
    assert.equal(await style(more, "color"), rgb("text-secondary"));
    await more.hover();
    await becomes(more, "color", rgb("text"));
    const inline = ex("text-link", "inline-in-a-sentence").getByRole("link");
    assert.match(await style(inline, "textDecorationLine"), /underline/);
    await inline.focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["activity"]);
    assert.equal(new URL(page.url()).hash, "#activity");
  });
});

describe("the whole page", { concurrency: true }, () => {
  check("phone, 360px: 44px targets, nothing cut, nothing wider than the screen", async ({ page }) => {
    await expectTargets(page, { min: 44 });
    await expectNotClipped(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }, { view: "phone" });
  check("desktop: nothing cut", async ({ page }) => { await expectNotClipped(page); });
});
