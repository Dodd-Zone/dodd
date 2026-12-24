// Case 1, shell.nav: every rail (desktop) or tab bar and More (phone) link reaches its page, Back and Forward
// work, deep links open their detail, unknown ids say so, and unknown routes answer 404.
import assert from "node:assert/strict";
import { expectReachable } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const path = (page) => new URL(page.url()).pathname + new URL(page.url()).search;
const DETAIL = ".c-inspector,.rg-split:not([data-implicit]) > .rg-inspector,.dodd-panel,.dodd-page .rg-inspector,[role=dialog]";
const NOT_FOUND = /not found|nothing found|no longer|doesn.t exist|does not exist|couldn.t find|could not find|unknown|has no transcript|there is no job/i;

flow("shell.nav", { parallel: true }, async ({ page, phone, go, bug }) => {
  await go("/tasks");

  // The links the shell offers: the rail on desktop, the tab bar and the More sheet on the phone.
  let hrefs;
  if (phone) {
    await page.locator(".dodd-phone-tabs").getByRole("button", { name: /more/i }).click();
    const sheet = page.getByRole("dialog", { name: "More" });
    await sheet.waitFor();
    hrefs = await page.locator(".dodd-phone-tabs a[href^='/'], #more a[href^='/']").evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute("href")))]);
    await expectReachable(page, { scope: "#more" }); // the last item clears the sheet's edge after scrolling
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  } else {
    hrefs = await page.locator("nav a[href^='/']").evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute("href")))]);
  }
  // On a phone the other pages of a destination are its tabs: they join the walk as their page is reached.
  const pages = new Set(hrefs);
  for (const href of pages) {
    const res = await go(href);
    assert.ok(res.status() < 400, `${href} answers ${res.status()}`);
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 10_000 }).catch(() => assert.fail(`${href} has no visible h1`));
    if (phone) for (const tab of await page.locator(".canvas > .dodd-tabs a[href^='/']").evaluateAll((a) => a.map((x) => x.getAttribute("href")))) pages.add(tab);
  }
  assert.ok(pages.size >= 10, `the shell offers at least 10 pages, found ${pages.size}: ${[...pages]}`);

  // Back and Forward walk the pages the links opened.
  await go("/tasks");
  await go("/missions");
  await page.goBack();
  await page.waitForURL("**/tasks");
  await page.goForward();
  await page.waitForURL("**/missions");

  // Deep links open their detail.
  const inboxRow = await (async () => {
    await go("/inbox");
    await page.locator(".dodd-page .dodd-row a").first().click();
    await page.waitForURL(/note=/);
    return path(page);
  })();
  for (const url of [
    "/tasks?task=T-0003", inboxRow, "/library?item=vault/learnings/export-checksums/README.md", "/missions?mission=2026-12-03-orbit-release-train",
    "/system?job=lessons-intake", "/sessions?id=c1a0de00-0000-4000-8000-000000000004",
  ]) {
    await go(url);
    await page.locator(DETAIL).first().waitFor({ state: "visible", timeout: 10_000 }).catch(() => assert.fail(`${url} opens no detail`));
  }

  // Unknown routes and the address of a page that is gone: 404.
  for (const url of ["/does-not-exist", "/library/proposals", "/library/proposals?idea=p1", "/projects/NOPE", "/packs/nope/notes"]) assert.equal((await go(url)).status(), 404, `${url} answers 404`);
  await bug("B14", "an unknown roadmap answers 404", async () => assert.equal((await go("/roadmaps/nope")).status(), 404, "/roadmaps/nope does not answer 404"), { reason: /does not answer 404/ });

  // Unknown ids: a message that says so, not a spinner or an empty page.
  await bug("B12", "an unknown task does not spin on Loading", async () => {
    await go("/tasks?task=NOPE-99");
    await eventually(async () => {
      const text = await page.locator("body").innerText();
      assert.ok(NOT_FOUND.test(text) && !/Loading NOPE-99/.test(text), `shows: ${text.match(/Loading[^\n]*/)?.[0] ?? "no message"}`);
    }, { timeout: 3000 });
  }, { reason: /shows: / });
  await bug("B13", "unknown ids on Library, System, Activation and Sessions say so", async () => {
    const silent = [];
    for (const url of ["/library?item=nope/x.md", "/system?job=nope", "/review/activation?group=nope", "/sessions?id=nope"]) {
      await go(url);
      const said = await eventually(async () => assert.ok(NOT_FOUND.test((await page.locator("body").innerText()).replace(/Select an item to read/, ""))), { timeout: 3000 }).then(() => true, () => false);
      if (!said) silent.push(url);
    }
    assert.deepEqual(silent, [], "no not-found message on these");
  }, { reason: /no not-found message on these/ });
});
