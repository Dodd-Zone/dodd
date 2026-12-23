// Case 4, tasks.from-today-roadmap: a task opened from Today or from a roadmap chip is the same
// inspector as /tasks?task=: one frame, full screen on the phone, a URL, focus, Escape and Back.
// Today and Roadmaps still open private modals (B02).
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,[role=dialog],.td-dialog";

flow("tasks.from-today-roadmap", { parallel: true }, async ({ page, phone, go, bug }) => {
  const surfaces = [
    { name: "Today", url: "/", open: () => page.getByText("Write the runbook section for rotating the deploy token").first().click() },
    { name: "a roadmap chip", url: "/roadmaps/2026-q4-atlas-recovery", open: () => page.locator(".dodd-roadmap .dodd-row a[data-part='title']").first().click() },
  ];
  for (const { name, url, open } of surfaces) {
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
