// Case 4, tasks.from-roadmap: a task opened from a step of a roadmap has one frame, an address, the focus, Escape and Back. It is the
// panel of the Tasks page: a sheet over the page, on a phone the page itself. A task opened from Overview is on the Tasks page
// (36-overview.spec.mjs).
import assert from "node:assert/strict";
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const PANEL = ".dodd-panel";
const url = "/roadmaps/2026-q4-atlas-recovery";
const openIn = (page) => () => page.locator(".dodd-roadmap .dodd-row a[data-part='title']").first().click();

flow("tasks.from-roadmap", { parallel: true }, async ({ page, phone, go }) => {
  const open = openIn(page);
  await go(url);
  // On a phone the record is the page between the bars of the app, not a dialog that fills the screen.
  const checks = ["focus", "url", "escape", "escape-url", "back", ...(phone ? [] : ["viewport"])];
  await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail: PANEL, phone, checks });
  await go(url);
  await open();
  await page.locator(`${PANEL}[data-state="ready"]`).waitFor();
  await expectSingleFrame(page, { scope: PANEL });
  assert.equal(await page.locator(PANEL).getAttribute("role"), phone ? "region" : "dialog");
  const beside = await page.locator(".dodd-over").evaluate((over) => [...over.parentElement.children].filter((el) => el !== over && el.checkVisibility()).length);
  if (phone) assert.equal(beside, 0, "the page is still shown around the task");
  else assert.ok(beside > 0, "the page behind the sheet is gone");
});

// The sheet is open, with the focus in it, before the task is read. When the task comes, or turns out to be gone, it is the same sheet:
// the focus never leaves it, not even between two drawings, where a key or a screen reader would be back at the page behind it.
flow("tasks.focus-while-loading", { parallel: true }, async ({ page, go }) => {
  for (const gone of [false, true]) {
    const what = gone ? "a task that is gone" : "a task";
    let answer;
    const held = new Promise((done) => { answer = done; });
    const isTask = (u) => u.pathname === "/api/tasks/record";
    const late = async (route) => {
      await held;
      const at = new URL(route.request().url());
      if (gone) at.searchParams.set("id", "T-9999");
      await route.continue({ url: at.href });
    };
    await page.route(isTask, late);
    await go(url);
    await openIn(page)();
    const sheet = page.locator(PANEL).last();
    await page.locator(`${PANEL}[data-state="loading"]`).waitFor();
    const focusIn = () => sheet.evaluate((el) => el.contains(document.activeElement));
    await eventually(async () => assert.ok(await focusIn(), `${what}: no focus in the sheet while the task is read`));
    // Asked after every change of the page, before anything else can run.
    await page.evaluate((detail) => {
      window.__outside = [];
      new MutationObserver(() => {
        const el = document.activeElement;
        if (!el?.closest(detail)) window.__outside.push(el?.tagName ?? "nothing");
      }).observe(document.body, { childList: true, subtree: true });
    }, PANEL);
    answer();
    await (gone ? sheet.getByText("This task does not exist any more.") : page.locator(`${PANEL}[data-state="ready"]`)).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__outside), [], `${what}: the focus left the sheet when the answer came`);
    assert.ok(await focusIn(), `${what}: no focus in the sheet afterwards`);
    await page.unroute(isTask, late);
  }
});
