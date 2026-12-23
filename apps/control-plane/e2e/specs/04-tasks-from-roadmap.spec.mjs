// Case 4, tasks.from-roadmap: a task opened from a roadmap chip is the same inspector as /tasks?task=: one frame, full screen on the
// phone, a URL, focus, Escape and Back. A task opened from Overview is on the Tasks page itself (36-overview.spec.mjs).
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,[role=dialog],.rm-modal";

flow("tasks.from-roadmap", { parallel: true }, async ({ page, phone, go, bug }) => {
  const url = "/roadmaps/2026-q4-atlas-recovery";
  const open = () => page.locator("button.rm-chip").first().click();
  await go(url);
  await bug("B02", "a task opened from a roadmap chip follows the detail pattern", async () => {
    await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail: DETAIL, phone });
  }, { reason: /detail pattern: / });
  await go(url);
  await bug("B02", "a task opened from a roadmap chip is drawn in one frame", async () => {
    await open();
    await page.locator(DETAIL).first().waitFor();
    await expectSingleFrame(page, { scope: DETAIL });
  }, { reason: /double frame/ });
});
