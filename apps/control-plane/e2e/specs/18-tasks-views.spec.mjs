// Case 18, tasks.views: the list and the board of Tasks keep their layout. V60-48: one control row above the first task, and
// opening a task moves nothing. V60-76: the board shows every column or says it scrolls. V60-77: the comment button is in
// view in the open task's panel.
import assert from "node:assert/strict";
import { rows } from "../lib/list-page.mjs";
import { flow } from "../lib/spec.mjs";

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
      const at = (task) => go(`/tasks?view=${view}${task ? "&task=T-0003" : ""}`);
      await at(false);
      const closed = await page.evaluate(above);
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
    const inside = await button.evaluate((el) => {
      const scroller = el.closest(".c-inspector-body");
      const body = scroller.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      // In view, and (when the panel scrolls) the composer sits on the panel's foot with no note text showing under it.
      const foot = el.closest(".tc-composer").getBoundingClientRect().bottom;
      return r.top >= body.top - 1 && r.bottom <= Math.min(body.bottom, innerHeight) + 1 && (scroller.scrollHeight <= scroller.clientHeight || Math.abs(foot - body.bottom) <= 2);
    });
    assert.ok(inside, `at ${width}: the Comment button is cut off by the panel`);
  }
});
