// What every list page of the kit (components/page/ListPage.tsx) must do, for the spec of any page built with it.
import assert from "node:assert/strict";
import axe from "axe-core";
import { expectNotClipped } from "./assertions.mjs";
import { eventually } from "./page.mjs";

/** The widths a page must work at (RD-26, check 5). */
export const WIDTHS = [360, 390, 768, 1024, 1440, 1920, 2560];
/** Not those of a record beside it, nor the last decisions under what waits. */
const ROWS = ".dodd-page > [data-part='list'] .dodd-row:not(.rq-recent *)";
const LINKS = `${ROWS} a[data-part='title']`;
export const rows = (page) => page.locator(ROWS);
export const links = (page) => page.locator(LINKS);
/** "12 of 14", also where the count is not drawn (a phone). */
export const count = async (page) => (await page.locator(".dodd-page .dodd-toolbar [data-part='live']").textContent()).replace(/ shown$/, "");
export const focused = (page) => page.evaluate(() => { const e = document.activeElement; return e === document.body ? "" : e.getAttribute("aria-label") || e.textContent; });

/** Opens the page; opening may only read. */
export async function openList(page, go, url) {
  const writes = [];
  const note = (r) => { if (!["GET", "HEAD"].includes(r.method())) writes.push(`${r.method()} ${r.url()}`); };
  page.on("request", note);
  await go(url);
  page.off("request", note);
  assert.deepEqual(writes, [], "opening the page sends no write");
}

/** "N of M": N are found, and all of them are rows, or the button for more of them is there. Returns [N, M]. */
export async function expectCount(page) {
  return eventually(async () => {
    const [n, m] = (await count(page)).split(" of ").map(Number);
    const [drawn, more] = [await rows(page).count(), await page.getByRole("button", { name: /^Show \d+ more/ }).count()];
    assert.ok(more ? drawn < n : drawn === n, `the toolbar says ${n} of ${m}, with ${drawn} rows`);
    return [n, m];
  });
}

/** A list that nothing narrows: all its rows are there, `n` of them where it is given, and its toolbar has no number. */
export const expectAll = (page, n) => eventually(async () => {
  const drawn = await rows(page).count();
  assert.ok(n === undefined ? drawn > 0 : drawn === n, `${drawn} rows, and not ${n ?? "some"}`);
  assert.equal(await count(page), "", "no number in the toolbar");
});

/** Nothing scrolls sideways or is cut off, and above the phone the list stands in line with the top bar. */
export async function expectWidths(page, widths = WIDTHS) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1080 });
    await expectNotClipped(page);
    const at = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const bar = document.querySelector(".topbar");
      const room = parseFloat(getComputedStyle(bar).paddingInlineEnd);
      const [b, list] = [bar.getBoundingClientRect(), box(".dodd-page > [data-part='list']")];
      return { start: list.left - b.left - room, end: b.right - room - list.right, over: Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container")].map((e) => e.scrollWidth - e.clientWidth)) };
    });
    assert.ok(Math.abs(at.start) < 1 && Math.abs(at.end) < 1 && at.over < 1, `at ${width}px: ${JSON.stringify(at)}`);
  }
}

/** The record is on the screen in place of the list. Its address comes earlier, and Back during that time is another case.
 *  `list`: this list only, where a record's page is a list page, too. */
export const openedRow = (page, list = ".dodd-page") => page.locator(list).first().waitFor({ state: "detached" });

/** With the keys only: from the search through the filters to a row, into it, and Back to the same row. Then the single keys: two rows at least. */
export async function expectKeyboard(page, own) {
  await page.locator(".dodd-page input[type='search']").focus();
  const first = page.locator(LINKS).first();
  const name = await first.textContent();
  for (let i = 0; i < 12 && (await focused(page)) !== name; i++) {
    await page.keyboard.press("Tab");
    assert.ok(await focused(page), "focus is never lost on the way");
  }
  assert.equal(await focused(page), name, "Tab reaches the first row");
  assert.equal(await first.evaluate((e) => e.matches(":focus-visible")), true);
  const list = page.url();
  await page.keyboard.press("Enter");
  await openedRow(page, own);
  await page.goBack();
  await eventually(async () => assert.equal(await focused(page), name, "Back returns to the row"));
  assert.equal(page.url(), list, "and to the same list");
  // The single keys: j and k go from row to row, / to the search.
  await page.keyboard.press("j");
  const next = await focused(page);
  assert.ok(next !== name && (await page.locator(LINKS).allTextContents()).includes(next), `j goes to the next row, not to "${next}"`);
  await page.keyboard.press("k");
  assert.equal(await focused(page), name, "k goes back");
  await page.keyboard.press("/");
  assert.equal(await page.evaluate(() => document.activeElement.matches(".dodd-page input[type=search]")), true, "/ goes to the search");
  assert.equal(page.url(), list, "and types nothing into it");
}

/** The page's own part: the menu and the top bar have specs of their own. A dialog is asked about by its `scope`. `more`: rules that axe leaves out by itself. */
export async function expectAccessible(page, scope = "main", more = []) {
  await page.evaluate(axe.source);
  const { violations } = await page.evaluate(([part, rules]) => globalThis.axe.run(part, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"], rules }), [scope, Object.fromEntries(more.map((id) => [id, { enabled: true }]))]);
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`), []);
}

/** The whole window: it has a first heading that a screen reader can reach, and no level is left out on the way down. */
export async function expectHeadings(page) {
  await page.evaluate(axe.source);
  const { violations } = await page.evaluate(() => globalThis.axe.run(document, { runOnly: { type: "rule", values: ["page-has-heading-one", "heading-order"] } }));
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`), []);
}

/** On a phone the open record covers the window. It is there a moment before it does, so this waits for it. */
export async function expectWholeScreen(panel, words) {
  await eventually(async () => {
    const box = await panel.boundingBox();
    assert.deepEqual([box?.x, box?.y, box?.width, box?.height], [0, 0, 390, 844], words);
  });
}
