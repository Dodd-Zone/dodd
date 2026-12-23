// Case 4, tasks.from-today-roadmap: a task opened from Today or from a step of a roadmap has one frame, an address, the focus, Escape
// and Back. From a roadmap it is the panel of the Tasks page: a sheet over the page, on a phone the page itself. Today still opens the
// private modal (B02).
import assert from "node:assert/strict";
import { expectDetailPattern, expectSingleFrame } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

// What each surface opens, and how a spec knows that it is being read, is read, or is gone.
const surfacesOf = (page) => [
  {
    name: "Today", url: "/", open: () => page.getByText("Write the runbook section for rotating the deploy token").first().click(),
    detail: ".c-inspector,[role=dialog],.td-dialog",
    isTask: (u) => /^\/api\/tasks\/T-\d+$/.test(u.pathname),
    answer: (route, gone) => (gone ? route.fulfill({ status: 404, json: { error: "no such task" } }) : route.continue()),
    loading: (sheet) => sheet.getByText(/^Loading T-/),
    read: (sheet, gone) => (gone ? sheet.getByText("This task is no longer here") : sheet.getByRole("button", { name: "Edit", exact: true })),
  },
  {
    name: "a step of a roadmap", url: "/roadmaps/2026-q4-atlas-recovery", open: () => page.locator(".dodd-roadmap .dodd-row a[data-part='title']").first().click(),
    detail: ".dodd-panel", panel: true,
    isTask: (u) => u.pathname === "/api/tasks/record",
    answer: (route, gone) => {
      const at = new URL(route.request().url());
      if (gone) at.searchParams.set("id", "T-9999");
      return route.continue({ url: at.href });
    },
    loading: () => page.locator('.dodd-panel[data-state="loading"]'),
    read: (sheet, gone) => (gone ? sheet.getByText("This task does not exist any more.") : page.locator('.dodd-panel[data-state="ready"]')),
  },
];

flow("tasks.from-today-roadmap", { parallel: true }, async ({ page, phone, go, bug }) => {
  for (const { name, url, open, detail, panel } of surfacesOf(page)) {
    await go(url);
    if (panel) {
      // On a phone the record is the page between the bars of the app, not a dialog that fills the screen.
      const checks = ["focus", "url", "escape", "escape-url", "back", ...(phone ? [] : ["viewport"])];
      await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail, phone, checks });
      await go(url);
      await open();
      await page.locator(`${detail}[data-state="ready"]`).waitFor();
      await expectSingleFrame(page, { scope: detail });
      assert.equal(await page.locator(detail).getAttribute("role"), phone ? "region" : "dialog", name);
      const beside = await page.locator(".dodd-over").evaluate((over) => [...over.parentElement.children].filter((el) => el !== over && el.checkVisibility()).length);
      if (phone) assert.equal(beside, 0, `${name}: the page is still shown around the task`);
      else assert.ok(beside > 0, `${name}: the page behind the sheet is gone`);
      continue;
    }
    await bug("B02", `a task opened from ${name} follows the detail pattern`, async () => {
      await expectDetailPattern(page, { open, reset: () => go(url), param: "task", detail, phone });
    }, { reason: /detail pattern: / });
    await go(url);
    await bug("B02", `a task opened from ${name} is drawn in one frame`, async () => {
      await open();
      await page.locator(detail).first().waitFor();
      await expectSingleFrame(page, { scope: detail });
    }, { reason: /double frame/ });
  }
});

// The sheet is open, with the focus in it, before the task is read. When the task comes, or turns out to be gone, it is the same sheet:
// the focus never leaves it, not even between two drawings, where a key or a screen reader would be back at the page behind it.
flow("tasks.focus-while-loading", { parallel: true }, async ({ page, go }) => {
  for (const { name, url, open, detail, isTask, answer: reply, loading, read } of surfacesOf(page)) {
    for (const gone of [false, true]) {
      const what = `${name}, ${gone ? "a task that is gone" : "a task"}`;
      let answer;
      const held = new Promise((done) => { answer = done; });
      const late = async (route) => {
        await held;
        await reply(route, gone);
      };
      await page.route(isTask, late);
      await go(url);
      await open();
      const sheet = page.locator(detail).last();
      await loading(sheet).waitFor();
      const focusIn = () => sheet.evaluate((el) => el.contains(document.activeElement));
      await eventually(async () => assert.ok(await focusIn(), `${what}: no focus in the sheet while the task is read`));
      // Asked after every change of the page, before anything else can run.
      await page.evaluate((detail) => {
        window.__outside = [];
        new MutationObserver(() => {
          const el = document.activeElement;
          if (!el?.closest(detail)) window.__outside.push(el?.tagName ?? "nothing");
        }).observe(document.body, { childList: true, subtree: true });
      }, detail);
      answer();
      await read(sheet, gone).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__outside), [], `${what}: the focus left the sheet when the answer came`);
      assert.ok(await focusIn(), `${what}: no focus in the sheet afterwards`);
      await page.unroute(isTask, late);
    }
  }
});
