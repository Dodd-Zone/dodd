// Case 4, tasks.from-today-roadmap: a task opened from Today or from a step of a roadmap is the panel of the Tasks page: a sheet over the
// page, on a phone the page itself, with one frame, an address, the focus, Escape and Back.
import assert from "node:assert/strict";
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { heading, panel } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".dodd-panel";
const surfacesOf = (page) => [
  { name: "Today", url: "/", open: () => page.getByText("Write the runbook section for rotating the deploy token").first().click() },
  { name: "a step of a roadmap", url: "/roadmaps/2026-q4-atlas-recovery", open: () => page.locator("button.rm-chip").first().click() },
];

flow("tasks.from-today-roadmap", { parallel: true }, async ({ page, phone, go }) => {
  for (const { name, url, open } of surfacesOf(page)) {
    await go(url);
    // On a phone the record is the page between the bars of the app, not a dialog that fills the screen.
    const checks = ["focus", "url", "escape", "escape-url", "back", ...(phone ? [] : ["viewport"])];
    await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail: DETAIL, phone, checks });
    await go(url);
    await open();
    await heading(page).waitFor();
    await expectSingleFrame(page, { scope: DETAIL });
    assert.equal(await panel(page).getAttribute("role"), phone ? "region" : "dialog", name);
    const beside = await page.locator(".dodd-over").evaluate((over) => [...over.parentElement.children].filter((el) => el !== over && el.checkVisibility()).length);
    if (phone) assert.equal(beside, 0, `${name}: the page is still shown around the task`);
    else assert.ok(beside > 0, `${name}: the page behind the sheet is gone`);
  }
});

// The panel is open, with the focus in it, before the task is read. When the task comes, or turns out to be gone, it is the same panel:
// the focus never leaves it, not even between two drawings, where a key or a screen reader would be back at the page behind it.
flow("tasks.focus-while-loading", { parallel: true }, async ({ page, go }) => {
  const isTask = (u) => u.pathname === "/api/tasks/record";
  for (const { name, url, open } of surfacesOf(page)) {
    for (const gone of [false, true]) {
      const what = `${name}, ${gone ? "a task that is gone" : "a task"}`;
      let answer;
      const held = new Promise((done) => { answer = done; });
      const late = async (route) => {
        await held;
        const at = new URL(route.request().url());
        if (gone) at.searchParams.set("id", "T-9999");
        await route.continue({ url: at.href });
      };
      await page.route(isTask, late);
      await go(url);
      await open();
      await page.locator(`${DETAIL}[data-state="loading"]`).waitFor();
      const focusIn = () => panel(page).evaluate((el) => el.contains(document.activeElement));
      await eventually(async () => assert.ok(await focusIn(), `${what}: no focus in the panel while the task is read`));
      // Asked after every change of the page, before anything else can run.
      await page.evaluate((detail) => {
        window.__outside = [];
        new MutationObserver(() => {
          const el = document.activeElement;
          if (!el?.closest(detail)) window.__outside.push(el?.tagName ?? "nothing");
        }).observe(document.body, { childList: true, subtree: true });
      }, DETAIL);
      answer();
      await (gone ? panel(page).getByText("This task does not exist any more.") : page.locator(`${DETAIL}[data-state="ready"]`)).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__outside), [], `${what}: the focus left the panel when the answer came`);
      assert.ok(await focusIn(), `${what}: no focus in the panel afterwards`);
      await page.unroute(isTask, late);
    }
  }
});

// B02, the same as in the list (task.focus in 39-task-panel): ten of ten on a phone, with the task read late, and Back every time.
flow("tasks.focus-ten-of-ten", { parallel: true, kinds: ["phone"] }, async ({ page, go }) => {
  await page.route((u) => u.pathname === "/api/tasks/record", async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.continue().catch(() => {});
  });
  for (const { name, url, open } of surfacesOf(page)) {
    await go(url);
    for (let i = 1; i <= 10; i++) {
      await open();
      await page.locator(`${DETAIL}[data-state="ready"]`).waitFor();
      assert.ok(await panel(page).evaluate((el) => el.contains(document.activeElement)), `${name}, ${i}: the focus is outside the task`);
      await page.goBack();
      await panel(page).waitFor({ state: "detached" });
    }
  }
});
