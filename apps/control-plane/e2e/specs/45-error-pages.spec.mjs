// What stands there when a page breaks, when the whole app does, and at an address that nothing answers: what happened, what to do, Retry, a
// way out, the details to hand on, and the title in the browser's tab. The rules for the details: scripts/error-pages.selftest.ts.
import assert from "node:assert/strict";
import { broken, IN_FRAME, IN_PAGE, repair } from "../fixtures/broken.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const alert = (page) => page.locator(".dodd-error-page .dodd-alert");
const details = (page) => page.locator(".dodd-error-page .dodd-disclosure");
const retry = (page) => alert(page).getByRole("button", { name: "Retry", exact: true });
const says = (page, title) => eventually(async () => assert.equal(await page.title(), title));
const facts = (page) => details(page).locator("dl > div").evaluateAll((all) => Object.fromEntries(all.map((d) => [d.children[0].textContent, d.children[1].textContent])));
const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing is wider than the window");
/** Notes what is copied: a test has no clipboard. */
const watchClipboard = (page) => page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } } }));

flow("error-pages.one-page", {}, async ({ page, go }) => {
  await watchClipboard(page);
  await broken("TasksList", `${IN_PAGE}, open 'C:\\made-up\\folder\\list one.md'`)(page);
  await go("/tasks?q=made-up-search");
  await alert(page).waitFor();
  assert.match(await alert(page).textContent(), /Dodd could not show this page\. Nothing that was saved has changed\. Retry first\./);
  await says(page, "This page could not be shown · Dodd");
  await eventually(async () => assert.equal(await alert(page).evaluate((e) => e === document.activeElement), true, "whoever hears the page is told first"));
  assert.equal(await page.locator("h1").count(), 1);
  await fits(page);

  // The details are folded away until somebody asks for them.
  assert.equal(await details(page).getAttribute("open"), null);
  await details(page).locator("summary").click();
  await eventually(async () => assert.match((await facts(page)).Version, /^\d+\.\d+\.\d+/));
  const said = await facts(page);
  assert.deepEqual(Object.keys(said), ["Message", "Page", "Version", "Time"]);
  assert.equal(said.Message, `${IN_PAGE}, open (path)`);
  assert.equal(said.Page, "/tasks", "without what was searched for");
  assert.match(said.Time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  await expectAccessible(page, ".dodd-error-page");
  await fits(page);
  await details(page).getByRole("button", { name: "Copy details" }).click();
  await eventually(async () => assert.equal(await page.evaluate(() => window.copied), ["Dodd could not show this page.", ...Object.entries(said).map(([name, value]) => `${name}: ${value}`)].join("\n")));

  // Still broken: the page says so again, and can be tried again.
  await retry(page).click();
  await retry(page).waitFor();
  await alert(page).waitFor();

  // Repaired: the page is there, and so is its title.
  await repair(page);
  await eventually(async () => {
    if (await retry(page).count()) await retry(page).click();
    await page.locator("[data-list='tasks'], .dodd-toolbar").first().waitFor({ timeout: 2_000 });
  });
  assert.equal(await alert(page).count(), 0);
  await says(page, "Work · Tasks · Dodd");
});

flow("error-pages.way-out", {}, async ({ page, go }) => {
  // The version isn't known when the answer doesn't come; the page needs nothing else from the server.
  await page.route("**/api/feedback/context", (route) => route.fulfill({ status: 500, json: { error: "made up" } }));
  await broken("TasksList", IN_PAGE)(page);
  await go("/tasks");
  await details(page).locator("summary").click();
  assert.equal((await facts(page)).Version, "Not known");
  await alert(page).getByRole("link", { name: "Go to Overview" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await says(page, "Overview · Dodd");
  assert.equal(await page.locator(".dodd-error-page").count(), 0);
});

flow("error-pages.whole-app", {}, async ({ page, go }) => {
  await watchClipboard(page);
  await broken("Shell", IN_FRAME)(page);
  await go("/tasks");
  await alert(page).waitFor();
  await says(page, "Something went wrong · Dodd");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  assert.equal(await page.locator("h1").textContent(), "Dōdd");
  assert.match(await alert(page).textContent(), /restart Dodd on its computer/);
  assert.equal(await alert(page).getByRole("link", { name: "Go to Overview" }).getAttribute("href"), "/");
  await details(page).locator("summary").click();
  assert.equal((await facts(page)).Message, IN_FRAME);
  await expectAccessible(page, "main");
  await fits(page);
  await details(page).getByRole("button", { name: "Copy details" }).click();
  await eventually(async () => assert.match(await page.evaluate(() => window.copied), /\nPage: \/tasks\n/));

  await repair(page);
  await retry(page).click();
  await page.locator(".topbar h1").waitFor();
  assert.equal(await alert(page).count(), 0);
});

flow("error-pages.without-styles", {}, async ({ page, go }) => {
  await page.route(/\.css(\?|$)/, (route) => route.abort());
  await broken("Shell", IN_FRAME)(page);
  await go("/tasks");
  await alert(page).waitFor();
  assert.equal(await page.evaluate(() => [...document.styleSheets].some((s) => s.href && s.cssRules.length)), false, "none of the app's styles came");
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "normal", "dark all the same");
  for (const control of [retry(page), alert(page).getByRole("link", { name: "Go to Overview" }), details(page).locator("summary")]) assert.equal(await control.isVisible(), true);
  await details(page).locator("summary").click();
  assert.equal(await details(page).getByRole("button", { name: "Copy details" }).isVisible(), true);
  await fits(page);
  await repair(page);
  await retry(page).click();
  await page.locator(".topbar h1").waitFor({ state: "attached" });
});

flow("error-pages.unknown-address", {}, async ({ page, go }) => {
  const answer = await page.request.get("/taks");
  assert.equal(answer.status(), 404);
  await go("/taks?q=made-up-search");
  const main = page.locator("main");
  await main.getByText("There is no page at “/taks”: it may have moved, or the address has a typing error.", { exact: true }).waitFor();
  await says(page, "Page not found · Dodd");
  assert.deepEqual(await main.getByRole("link").allTextContents(), ["Go to Overview"], "one way out and no second menu");
  await expectAccessible(page);
  await fits(page);

  // An address as somebody else may have written it: shown as text, and not longer than it has to be.
  await go(`/${"long-".repeat(40)}%3Cb%3E`);
  await main.getByText(/^There is no page at “\/long-.{40,60}…”/).waitFor();
  await fits(page);

  await go("/projects/GONE");
  await main.getByText("No project called “GONE”. It may have been renamed or removed.", { exact: true }).waitFor();
});

flow("error-pages.menu-names", { kinds: ["desktop"] }, async ({ page, go }) => {
  for (const [address, opens] of [["/work", "/tasks"], ["/work?q=made-up", "/tasks?q=made-up"], ["/knowledge", "/library"], ["/overview", "/"]]) {
    await go(address);
    await eventually(async () => { const at = new URL(page.url()); assert.equal(at.pathname + at.search, opens, address); });
    await page.locator(".topbar h1").waitFor();
  }
});
