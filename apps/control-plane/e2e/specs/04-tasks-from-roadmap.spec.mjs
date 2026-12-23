// Case 4, tasks.from-roadmap: a task opened from a roadmap is the same inspector as /tasks?task=: one frame, full screen on the
// phone, a URL, focus, Escape and Back. A task opened from Overview is on the Tasks page itself (36-overview.spec.mjs).
import assert from "node:assert/strict";
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,[role=dialog]";
const url = "/roadmaps/2026-q4-atlas-recovery";
const openIn = (page) => () => page.locator(".dodd-roadmap .dodd-row a[data-part='title']").first().click();

flow("tasks.from-roadmap", { parallel: true }, async ({ page, phone, go, bug }) => {
  const open = openIn(page);
  await go(url);
  await bug("B02", "a task opened from a roadmap follows the detail pattern", async () => {
    await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail: DETAIL, phone });
  }, { reason: /detail pattern: / });
  await go(url);
  await bug("B02", "a task opened from a roadmap is drawn in one frame", async () => {
    await open();
    await page.locator(DETAIL).first().waitFor();
    await expectSingleFrame(page, { scope: DETAIL });
  }, { reason: /double frame/ });
});

// The sheet is open, with the focus in it, before the task is read. When the task comes, or turns out to be gone, it is the same sheet:
// the focus never leaves it, not even between two drawings, where a key or a screen reader would be back at the page behind it.
flow("tasks.focus-while-loading", { parallel: true }, async ({ page, go }) => {
  for (const gone of [false, true]) {
    const what = gone ? "a task that is gone" : "a task";
    let answer;
    const held = new Promise((done) => { answer = done; });
    const isTask = (u) => /^\/api\/tasks\/T-\d+$/.test(u.pathname);
    await page.route(isTask, async (route) => {
      await held;
      await (gone ? route.fulfill({ status: 404, json: { error: "no such task" } }) : route.continue());
    });
    await go(url);
    await openIn(page)();
    const sheet = page.locator(DETAIL).last();
    await sheet.getByText(/^Loading T-/).waitFor();
    const focusIn = () => sheet.evaluate((el) => el.contains(document.activeElement));
    await eventually(async () => assert.ok(await focusIn(), `${what}: no focus in the sheet while the task is read`));
    // Asked after every change of the page, before anything else can run.
    await page.evaluate((detail) => {
      window.__outside = [];
      new MutationObserver(() => {
        const el = document.activeElement;
        if (!el?.closest(detail)) window.__outside.push(el?.tagName ?? "nothing");
      }).observe(document.body, { childList: true, subtree: true });
    }, DETAIL);
    answer();
    await (gone ? sheet.getByText("This task is no longer here") : sheet.getByRole("button", { name: "Edit", exact: true })).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__outside), [], `${what}: the focus left the sheet when the answer came`);
    assert.ok(await focusIn(), `${what}: no focus in the sheet afterwards`);
    await page.unroute(isTask);
  }
});
