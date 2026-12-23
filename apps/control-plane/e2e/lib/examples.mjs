// A browser test on the examples page of @dodd/ui (packages/ui/src/examples), served from a fake origin. No dashboard is involved.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";
import { openExamples, ORIGIN, reports } from "./open-examples.mjs";

const VIEW = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  phone: { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true },
};

// The tests of a file all start at once, and each opens an examples page. Without a limit that is over a hundred pages on a small
// machine, and tests run out of time while they only wait for the browser. The time of a test includes its wait for a place.
const AT_ONCE = 4;
let open = 0;
const waiting = [];
const place = async () => { if (open < AT_ONCE) open += 1; else await new Promise((resolve) => waiting.push(resolve)); };
const leave = () => { const next = waiting.shift(); if (next) next(); else open -= 1; };

let browser;
let html;
before(async () => {
  html = await examplesPage();
  const pool = process.env.E2E_BROWSER_WS_POOL ? JSON.parse(process.env.E2E_BROWSER_WS_POOL) : [];
  const ws = pool.length ? pool[process.pid % pool.length] : process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(async () => { await browser?.close(); });

/** `ex(component, example)` finds an example, `plain(component, example)` its plain HTML form; `events()` is what the examples reported, once the page is at rest.
 *  The page is the whole one, unless `sections` names the components it holds: use `checkOn` for that. */
export function check(name, body, { view = "desktop", sections, ...context } = {}) {
  test(name, { timeout: 240_000 }, async () => {
    await place();
    let ctx;
    try {
      ctx = await browser.newContext({ ...VIEW[view], colorScheme: "dark", ...context });
      await ctx.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: html }));
      const page = await ctx.newPage();
      page.setDefaultTimeout(10_000);
      page.setDefaultNavigationTimeout(45_000); // a slow machine may need longer to load a page
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      const ex = await openExamples(page, { sections });
      await body({ page, ex, plain: (component, example) => ex("plain", `${component}-${example}`), events: () => reports(page) });
      assert.deepEqual(errors, []);
    } finally {
      try { await ctx?.close(); } finally { leave(); }
    }
  });
}

/** `const check = checkOn("toast", "save-bar")` at the top of a spec: its tests load only these components. A test about the whole page says `whole: true`. */
export const checkOn = (...sections) => (name, body, { whole = false, ...options } = {}) => check(name, body, { ...options, sections: whole ? undefined : sections });

/** A colour token as the browser reports it. */
export const rgb = (token) => { const hex = cssVariables[`--dodd-color-${token}`]; return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`; };
export const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);
