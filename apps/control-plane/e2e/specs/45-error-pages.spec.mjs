// What stands there when a page breaks, when the whole app does, and at an address that nothing answers: what happened, what to do, Retry, a
// way out, the details to hand on, and the title in the browser's tab. The rules for the details: scripts/error-pages.selftest.ts.
import assert from "node:assert/strict";
import { broken, IN_FRAME, IN_PAGE, repair } from "../fixtures/broken.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const alert = (page) => page.locator(".dodd-error-page .dodd-alert");
const details = (page) => page.locator(".dodd-error-page .dodd-disclosure");
const retry = (page) => alert(page).getByRole("button", { name: "Retry", exact: true });
/** What has just come refuses a press: it could be the second one of a double click. */
const pressRetry = async (page) => {
  await retry(page).waitFor();
  await settled(page);
  await retry(page).click();
};
const says = (page, title) => eventually(async () => assert.equal(await page.title(), title));
const facts = (page) => details(page).locator("dl > div").evaluateAll((all) => Object.fromEntries(all.map((d) => [d.children[0].textContent, d.children[1].textContent])));
const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing is wider than the window");
/** On a wide screen as well: 1920 is the size that the frames are drawn at. */
const picture = async (page, phone, shot, name) => {
  const size = page.viewportSize();
  if (!phone) await page.setViewportSize({ width: 1920, height: 1080 });
  await shot(name);
  await page.setViewportSize(size);
};
/** Notes what is copied: a test has no clipboard. */
const watchClipboard = (page) => page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } } }));

flow("error-pages.one-page", {}, async ({ page, go, phone, shot }) => {
  await watchClipboard(page);
  await broken("TasksList", `${IN_PAGE}, open 'C:\\made-up\\folder\\list one.md'`)(page);
  await go("/tasks?q=made-up-search");
  await alert(page).waitFor();
  assert.match(await alert(page).textContent(), /Dodd could not show this page\. Nothing that was saved has changed\. Retry first\. If that does not help, copy the details below and add them to a Feedback report\./);
  await says(page, "This page could not be shown · Dodd");
  await eventually(async () => assert.equal(await alert(page).evaluate((e) => e === document.activeElement), true, "whoever hears the page is told first"));
  assert.equal(await page.locator("h1").count(), 1);
  await fits(page);

  await picture(page, phone, shot, "folded");
  // The details are folded away until somebody asks for them.
  assert.equal(await details(page).getAttribute("open"), null);
  await details(page).locator("summary").click();
  await eventually(async () => assert.match((await facts(page)).Version, /^\d+\.\d+\.\d+/));
  assert.equal(await details(page).getByText("Read them before you hand them on.", { exact: true }).isVisible(), true);
  const said = await facts(page);
  assert.deepEqual(Object.keys(said), ["Message", "Page", "Version", "Time"]);
  assert.equal(said.Message, `${IN_PAGE}, open (the rest is left out)`);
  assert.equal(said.Page, "/tasks", "without what was searched for");
  assert.match(said.Time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  await expectAccessible(page, ".dodd-error-page");
  await picture(page, phone, shot, "details");
  await fits(page);
  await details(page).getByRole("button", { name: "Copy details" }).click();
  await eventually(async () => assert.equal(await page.evaluate(() => window.copied), ["Dodd could not show this page.", ...Object.entries(said).map(([name, value]) => `${name}: ${value}`)].join("\n")));

  // Still broken: the page says so again, and can be tried again.
  const before = (await facts(page)).Time;
  await settled(page);
  await pressRetry(page);
  await eventually(async () => assert.notEqual((await facts(page)).Time, before, "it was tried again"));
  assert.equal(await alert(page).count(), 1);

  // Repaired: the page is there, and so is its title.
  await repair(page);
  await pressRetry(page);
  await page.locator(".dodd-page .dodd-toolbar").first().waitFor();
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

flow("error-pages.whole-app", {}, async ({ page, go, phone, shot }) => {
  await watchClipboard(page);
  await broken("Shell", IN_FRAME)(page);
  await go("/tasks");
  await alert(page).waitFor();
  await says(page, "Something went wrong · Dodd");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  assert.equal(await page.locator("h1").textContent(), "Dōdd");
  assert.match(await alert(page).textContent(), /restart Dodd on its computer\. Copy the details below before you restart Dodd\./);
  assert.equal(await alert(page).getByRole("link", { name: "Go to Overview" }).getAttribute("href"), "/");
  await details(page).locator("summary").click();
  assert.equal((await facts(page)).Message, IN_FRAME);
  await expectAccessible(page, "main");
  await picture(page, phone, shot, "details");
  await fits(page);
  await details(page).getByRole("button", { name: "Copy details" }).click();
  await eventually(async () => assert.match(await page.evaluate(() => window.copied), /\nPage: \/tasks\n/));

  await repair(page);
  await pressRetry(page);
  await page.locator(".topbar h1").waitFor();
  assert.equal(await alert(page).count(), 0);
});

flow("error-pages.without-styles", {}, async ({ page, go, phone, shot }) => {
  await page.route(/\.css(\?|$)/, (route) => route.abort());
  await broken("Shell", IN_FRAME)(page);
  await go("/tasks");
  await alert(page).waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--dodd-color-canvas")), "", "none of the app's styles came");
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "normal", "dark all the same");
  for (const control of [retry(page), alert(page).getByRole("link", { name: "Go to Overview" }), details(page).locator("summary")]) assert.equal(await control.isVisible(), true);
  await details(page).locator("summary").click();
  assert.equal(await details(page).getByRole("button", { name: "Copy details" }).isVisible(), true);
  await picture(page, phone, shot, "details");
  await fits(page);
  await repair(page);
  await pressRetry(page);
  await page.locator(".topbar h1").waitFor({ state: "attached" });
});

flow("error-pages.unknown-address", {}, async ({ page, go, phone, shot }) => {
  const answer = await page.request.get("/taks");
  assert.equal(answer.status(), 404);
  await go("/taks?q=made-up-search");
  const main = page.locator("main");
  await main.getByText("There is no page at “/taks”: it may have moved, or the address has a typing error.", { exact: true }).waitFor();
  await says(page, "Page not found · Dodd");
  assert.deepEqual(await main.getByRole("link").allTextContents(), ["Go to Overview"], "one way out and no second menu");
  await expectAccessible(page);
  await picture(page, phone, shot, "address");
  await fits(page);

  // An address as somebody else may have written it: shown as text, and not longer than it has to be.
  await go(`/${"long-".repeat(40)}%3Cb%3E`);
  await main.getByText(/^There is no page at “\/long-.{40,60}…”/).waitFor();
  await fits(page);

  await go("/projects/GONE");
  await main.getByText("No project called “GONE”. It may have been renamed or removed.", { exact: true }).waitFor();

  // The one link of each of these pages is a target of its own on a phone.
  if (phone) for (const [address, name] of [["/taks", "Go to Overview"], ["/projects/GONE", "All projects"], ["/roadmaps/gone", "All roadmaps"], ["/packs/gone/page", "Look in Versions and updates"], ["/tasks/T-9999", "All tasks"]]) {
    await go(address);
    const link = main.getByRole("link", { name, exact: true });
    await link.waitFor();
    const { width, height } = await link.boundingBox();
    assert.ok(width >= 44 && height >= 44, `${address}: "${name}" is ${width} by ${height}`);
  }
  await go("/tasks/T-9999");
  await main.getByRole("link", { name: "All tasks", exact: true }).waitFor();
  await says(page, "Task not found · Dodd");
  // That is the server's title. The page in the browser, which knows only the number, must not write over it.
  await page.waitForTimeout(1500);
  assert.equal(await page.title(), "Task not found · Dodd", "and still does a moment later");
});

flow("error-pages.menu-names", { kinds: ["desktop"] }, async ({ page, go }) => {
  for (const [address, opens] of [["/work", "/tasks"], ["/work?q=made-up", "/tasks?q=made-up"], ["/knowledge", "/library"], ["/overview", "/"]]) {
    await go(address);
    await eventually(async () => { const at = new URL(page.url()); assert.equal(at.pathname + at.search, opens, address); });
    await page.locator(".topbar h1").waitFor();
  }
});
