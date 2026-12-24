// What every record of the kit (components/page/RecordPanel.tsx) must do, for the spec of any page whose rows open beside their list.
import assert from "node:assert/strict";
import { focused, links } from "./list-page.mjs";
import { eventually } from "./page.mjs";

export const panel = (page) => page.locator(".dodd-panel");
export const heading = (page) => panel(page).getByRole("heading").first();
/** What scrolls the list: the page, on a phone the app. */
export const scrolled = (page) => page.evaluate(() => [".page-container", ".app"].map((s) => document.querySelector(s).scrollTop));
export const query = (page) => new URL(page.url()).searchParams;
/** The panel refuses a press in the half second after it appeared, which would be the second one of a double click. */
const SETTLED_MS = 550;
export const settled = (page) => page.waitForTimeout(SETTLED_MS);

/** Counts what the page writes from now on: `const writes = watchWrites(page)`, then `writes()`. */
export function watchWrites(page) {
  const seen = [];
  page.on("request", (r) => { if (!["GET", "HEAD"].includes(r.method())) seen.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  return () => seen;
}

/** Every answer of `from` fails while `body` runs. `writes`: only those that change something. */
export async function whileFailing(page, from, body, { writes = false, error = "The file is locked" } = {}) {
  const at = (url) => url.pathname === from;
  const answer = (route) => (writes === (route.request().method() !== "GET") ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error }) }) : route.fallback());
  await page.route(at, answer);
  try {
    await body();
  } finally {
    await page.unroute(at, answer);
  }
}

/** Opens the record of a row with a key, so that nothing has to wait for a double click. */
export async function openRow(page, name) {
  const row = links(page).filter({ hasText: name }).first();
  await row.press("Enter");
  await heading(page).filter({ hasText: name }).waitFor();
  return row;
}

/**
 * The common part: every way to close leads to the same row, at the same place, with the same filters; a record that is gone and one that can't be
 * read say so; a link opens the record; and opening writes nothing. `missing`: the words for one that was never there, where the page has its own. `url`: the list, with a filter. `name`: the title of a row far
 * down. `from`: the route that reads a record.
 */
export async function expectRecord(page, go, { url, param, name, noun, from, phone, missing = `No ${noun} called “gone-for-good”` }) {
  const writes = watchWrites(page);
  await go(url);
  const list = page.url();
  const row = links(page).filter({ hasText: name }).first();
  await row.scrollIntoViewIfNeeded();
  const top = await scrolled(page);

  const close = () => panel(page).getByRole("button", { name: "Close panel" }).click();
  // The cross has just been pressed: its tip shows as long as the mouse rests there, and would take the key.
  const escape = async () => {
    await page.mouse.move(0, 0);
    await page.keyboard.press("Escape");
  };
  const ways = phone
    ? { "Back in the top bar": () => page.locator(".topbar [data-part='back']").click(), Back: () => page.goBack() }
    : { "the cross": close, Escape: escape, Back: () => page.goBack() };
  let id;
  for (const [way, leave] of Object.entries(ways)) {
    await openRow(page, name);
    id = query(page).get(param);
    assert.ok(id, `the record is ?${param}= in the address`);
    await eventually(async () => assert.equal(await heading(page).evaluate((h) => h === document.activeElement), true, "the record has the focus"));
    if (phone) assert.equal(await row.isVisible(), false, "the record is the page");
    else assert.equal(await row.evaluate((a) => Boolean(a.closest(".dodd-row[data-selected]"))), true, "its row is marked");
    await settled(page);
    await leave();
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.deepEqual([page.url(), await focused(page), await scrolled(page)], [list, await row.textContent(), top], `${way} leads to the same place`));
  }

  // From a link, in a window where nothing came before: closing stays on the page, and Back leaves it.
  const link = new URL(list);
  link.searchParams.set(param, id);
  for (const [way, leave] of Object.entries({
    "the cross": (tab) => (phone ? tab.locator(".topbar [data-part='back']") : panel(tab).getByRole("button", { name: "Close panel" })).click(),
    Back: (tab) => tab.goBack(),
  })) {
    const tab = await page.context().newPage();
    await tab.goto("about:blank");
    await tab.goto(link.href, { waitUntil: "load" });
    await heading(tab).filter({ hasText: name }).waitFor();
    await settled(tab);
    assert.equal(await heading(tab).evaluate((h) => h === document.activeElement), false, "nobody has asked for the focus");
    await leave(tab);
    await eventually(async () => assert.equal(tab.url(), way === "Back" ? "about:blank" : list, `${way}, from a link`));
    if (way !== "Back") await panel(tab).waitFor({ state: "detached" });
    await tab.close();
  }

  link.searchParams.set(param, "gone-for-good");
  await go(link.href);
  await panel(page).getByText(missing).waitFor();
  // The browser's tab says it too, not the address. The page kit's example page keeps no titles.
  if (!url.includes("/page-kit-")) await eventually(async () => assert.match(await page.title(), new RegExp(`^${noun[0].toUpperCase()}${noun.slice(1)} not found · `)));
  assert.equal(await panel(page).getByRole("link", { name: "Open full page" }).count(), 0, "there is no page of it either");

  link.searchParams.set(param, id);
  await whileFailing(page, from, async () => {
    await go(link.href);
    await panel(page).getByRole("alert").filter({ hasText: `This ${noun} can't be read` }).waitFor();
  });
  await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
  await heading(page).filter({ hasText: name }).waitFor();
  await panel(page).getByRole("alert").waitFor({ state: "detached" });
  assert.deepEqual(writes(), [], "opening a record writes nothing");
}
