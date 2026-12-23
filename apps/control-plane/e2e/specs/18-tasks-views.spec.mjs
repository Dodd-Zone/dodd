// Case 18, tasks.views: the list and the board of Tasks keep their layout. V60-48: one control row above the first task, and
// opening a task moves nothing. V60-76: the board shows every column or says it scrolls. V60-77: the comment button is in
// view in the open task's panel.
import assert from "node:assert/strict";
import { rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

/** The overdue task of ORBIT: by due date its project, and in it this task, stand first. */
const FIRST = "T-0007";
const SIZES = [[1024, 768], [1280, 720], [1366, 768], [1536, 864], [1700, 900], [1920, 1080]];

/** The height of the toolbar, and where the page's first item starts (the board, or the first group of the list). */
const above = () => ({
  toolbar: Math.round(document.querySelector(".dodd-toolbar").getBoundingClientRect().height),
  /** How far the toolbar's line ends from where the first item ends. */
  short: Math.round(Math.abs(document.querySelector(".tk-board, .dodd-page [data-part='rows'] > *").getBoundingClientRect().right - document.querySelector(".dodd-toolbar > [data-part='tools']").getBoundingClientRect().right)),
  first: Math.round(document.querySelector(".tk-board, .dodd-page [data-part='rows'] > *").getBoundingClientRect().top),
});

flow("tasks.views", { kinds: ["desktop"], timeout: 180_000 }, async ({ page, go }) => {
  // V60-48 and V60-76: at laptop sizes, one control row with or without a task open, and the board fits or says it scrolls.
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const view of ["list", "board"]) {
      // The list's own address: ?view=list is an old one, and the page would go on to this one while it is measured.
      // The task is the first of the list. One further down is scrolled into view when it opens, and that is no jump of the page.
      const at = (task) => go(`/tasks?${new URLSearchParams({ ...(view === "board" ? { view } : {}), ...(task ? { task: FIRST } : {}) })}`);
      await at(false);
      const closed = await page.evaluate(above);
      if (view === "list") assert.equal(await rows(page).first().locator("a[data-part='title']").getAttribute("href").then((href) => new URL(href, "http://x").searchParams.get("task")), FIRST, "the task that opens is the first row");
      await at(true);
      const opened = await page.evaluate(above);
      assert.ok(closed.toolbar <= 60 && opened.toolbar <= 60, `${view} at ${width}: a toolbar of ${closed.toolbar}px, ${opened.toolbar}px with a task open`);
      assert.ok(closed.short <= 1 && opened.short <= 1, `${view} at ${width}: the toolbar ends ${closed.short}px and ${opened.short}px from the rows`);
      assert.equal(opened.first, closed.first, `${view} at ${width}: the first item moved from ${closed.first} to ${opened.first} when a task opened`);
      if (view === "board") {
        const cue = await page.evaluate(() => {
          const grid = document.querySelector(".tk-board");
          const wrap = document.querySelector(".tk-board-scroll");
          return { fits: grid.scrollWidth <= grid.clientWidth + 1, cue: wrap?.hasAttribute("data-more-right") ?? false };
        });
        assert.ok(cue.fits || cue.cue, `board at ${width}: columns are cut with no scroll cue`);
      }
    }
  }

  // V60-77: Comment is in view in the panel without scrolling it, beside the list and (at 125%, a narrower viewport) over it.
  for (const [width, height] of [[1440, 900], [1229, 691]]) {
    await page.setViewportSize({ width, height });
    await go("/tasks");
    await rows(page).first().click();
    const button = page.getByRole("button", { name: /^Comment$/ });
    await button.waitFor();
    // Once the notes are there. Where the panel is too low for them, the composer sits on its foot with no note text showing under it;
    // in a high one it stands where it belongs, and the file's facts come after it.
    await eventually(async () => {
      const at = await button.evaluate((el) => {
        const body = el.closest(".c-inspector-body").getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return { above: Math.round(r.top - body.top), below: Math.round(Math.min(body.bottom, innerHeight) - r.bottom), foot: Math.round(body.bottom - el.closest(".tc-composer").getBoundingClientRect().bottom) };
      });
      assert.ok(at.above >= -1 && at.below >= -1 && at.foot >= -2 && (height > 700 || at.foot <= 2), `at ${width}: the Comment button is cut off by the panel: ${JSON.stringify(at)}`);
    });
  }
});
