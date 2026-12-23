// Case 4, tasks.from-today-roadmap: a task opened from Today or from a roadmap chip is the same
// inspector as /tasks?task=: one frame, full screen on the phone, a URL, focus, Escape and Back.
// Today and Roadmaps still open private modals (B02).
import assert from "node:assert/strict";
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,[role=dialog],.td-dialog";

const surfacesOf = (page) => [
  { name: "Today", url: "/", open: () => page.getByText("Write the runbook section for rotating the deploy token").first().click() },
  { name: "a roadmap chip", url: "/roadmaps/2026-q4-atlas-recovery", open: () => page.locator(".dodd-roadmap .dodd-row a[data-part='title']").first().click() },
];

flow("tasks.from-today-roadmap", { parallel: true }, async ({ page, phone, go, bug }) => {
  for (const { name, url, open } of surfacesOf(page)) {
    await go(url);
    await bug("B02", `a task opened from ${name} follows the detail pattern`, async () => {
      await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail: DETAIL, phone });
    }, { reason: /detail pattern: / });
    await go(url);
    await bug("B02", `a task opened from ${name} is drawn in one frame`, async () => {
      await open();
      await page.locator(DETAIL).first().waitFor();
      await expectSingleFrame(page, { scope: DETAIL });
    }, { reason: /double frame/ });
  }
});

// The sheet is open, with the focus in it, before the task is read. When the task comes, or turns out to be gone, it is the same sheet:
// the focus never leaves it, not even between two drawings, where a key or a screen reader would be back at the page behind it.
flow("tasks.focus-while-loading", { parallel: true }, async ({ page, go }) => {
  for (const { name, url, open } of surfacesOf(page)) {
    for (const gone of [false, true]) {
      const what = `${name}, ${gone ? "a task that is gone" : "a task"}`;
      let answer;
      const held = new Promise((done) => { answer = done; });
      const isTask = (u) => /^\/api\/tasks\/T-\d+$/.test(u.pathname);
      await page.route(isTask, async (route) => {
        await held;
        await (gone ? route.fulfill({ status: 404, json: { error: "no such task" } }) : route.continue());
      });
      await go(url);
      await open();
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
  }
});
