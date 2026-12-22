// A browser test on the examples page of @dodd/ui (packages/ui/src/examples), served from a fake origin. No dashboard is involved.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";

const ORIGIN = "https://examples.test";
const VIEW = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  phone: { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true },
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

/** `ex(component, example)` finds an example, `plain(component, example)` its plain HTML form; `events()` is what the examples reported. */
export function check(name, body, { view = "desktop", ...context } = {}) {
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
      await body({ page, ex, plain: (component, example) => ex("plain", `${component}-${example}`), events: () => page.evaluate(() => globalThis.doddEvents) });
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });
}

/** A colour token as the browser reports it. */
export const rgb = (token) => { const hex = cssVariables[`--dodd-color-${token}`]; return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`; };
export const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);
