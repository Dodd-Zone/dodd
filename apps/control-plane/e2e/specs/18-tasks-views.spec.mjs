// Case 18, tasks.views: the Tasks views keep their layout. V60-48: two control rows above the first task, open task or
// not. V60-76: the board shows every column or says it scrolls. V60-50: Week's dated grid has at most seven columns and
// its "Not on a day" section sits under it. V60-77: the comment button is in view in the open task's panel.
import assert from "node:assert/strict";
import { flow } from "../lib/spec.mjs";

const SIZES = [[1280, 720], [1366, 768], [1536, 864]];

/** The control rows above the first task: the toolbar and the filter row, as bands of overlapping boxes. */
const controlRows = () => {
  const boxes = [...document.querySelectorAll(".tk-toolbar > *, .tk-filters > *")]
    .filter((el) => getComputedStyle(el).display !== "none")
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .sort((a, b) => a.top - b.top);
  const rows = [];
  for (const r of boxes) {
    const last = rows[rows.length - 1];
    if (last && r.top < last.bottom - 1) last.bottom = Math.max(last.bottom, r.bottom);
    else rows.push({ top: r.top, bottom: r.bottom });
  }
  // The controls block ends where its last row does: no space is reserved under it.
  const block = document.querySelector(".tk-controls").getBoundingClientRect().bottom;
  // Where the page's first item starts (Today's first group, Week's first column, the board, the List's first row).
  const first = document.querySelector(".tk-group, .wk-col, .tk-board, tr.rg-row")?.getBoundingClientRect().top ?? -1;
  return { rows: rows.length, bottom: Math.round(rows.at(-1)?.bottom ?? 0), slack: Math.round(block - (rows.at(-1)?.bottom ?? 0)), first: Math.round(first) };
};

flow("tasks.views", { kinds: ["desktop"], timeout: 180_000 }, async ({ page, go }) => {
  // V60-48 and V60-76: at laptop sizes, two control rows with or without a task open, and the board fits or says it scrolls.
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await go("/tasks?view=list");
    const id = await page.locator("tr.rg-row[data-register-row]").nth(1).getAttribute("data-register-row");
    for (const view of ["today", "week", "board", "list"]) {
      const at = (task) => `/tasks?view=${view}${task ? `&task=${id}` : ""}`;
      await go(at(false));
      const closed = await page.evaluate(controlRows);
      await go(at(true));
      const opened = await page.evaluate(controlRows);
      assert.ok(closed.rows === 2 && opened.rows === 2, `${view} at ${width}: ${closed.rows} control rows, ${opened.rows} with a task open`);
      assert.ok(closed.slack <= 2 && opened.slack <= 2, `${view} at ${width}: ${Math.max(closed.slack, opened.slack)}px of empty space under the control rows`);
      assert.ok(closed.first > 0, `${view} at ${width}: no first item found`);
      assert.equal(opened.first, closed.first, `${view} at ${width}: the first item moved from ${closed.first} to ${opened.first} when a task opened`);
      assert.equal(opened.bottom, closed.bottom, `${view} at ${width}: opening a task moved the first task`);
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

  // V60-50: a dated grid of at most seven columns, and Later, Waiting or blocked and No dates under it.
  {
    await page.setViewportSize({ width: 2560, height: 1200 });
    await go("/tasks?view=week");
    const week = await page.evaluate(() => {
      const grid = document.querySelector(".wk-grid:not(.wk-grid--apart)");
      const apart = document.querySelector(".wk-apart");
      return { columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length, apartBelow: apart.getBoundingClientRect().top >= grid.getBoundingClientRect().bottom };
    });
    assert.ok(week.columns <= 7, `the dated grid has ${week.columns} columns`);
    assert.ok(week.apartBelow, "the exception groups are not under the dated grid");
  }

  // V60-77: at 125% (a narrower viewport) Comment is in view in the panel without scrolling it, in every view.
  {
    await page.setViewportSize({ width: 1229, height: 691 });
    await go("/tasks?view=list");
    const id = await page.locator("tr.rg-row[data-register-row]").first().getAttribute("data-register-row");
    for (const view of ["today", "list"]) {
      await go(`/tasks?view=${view}&task=${id}`);
      const button = page.getByRole("button", { name: /^Comment$/ });
      await button.waitFor();
      const inside = await button.evaluate((el) => {
        const scroller = el.closest(".c-inspector-body, .rg-ins-body");
        const body = scroller.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        // In view, and (when the panel scrolls) the composer sits on the panel's foot with no note text showing under it.
        const foot = el.closest(".tc-composer").getBoundingClientRect().bottom;
        return r.top >= body.top - 1 && r.bottom <= body.bottom + 1 && (scroller.scrollHeight <= scroller.clientHeight || Math.abs(foot - body.bottom) <= 2);
      });
      assert.ok(inside, `${view}: the Comment button is cut off by the panel`);
    }
  }
});
