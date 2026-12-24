// Case 20, address.close: closing a record goes back to the page of the dashboard it was opened from, and
// never leaves the dashboard (D17, lib/use-detail-param.ts), in a real browser with its own history.
import assert from "node:assert/strict";
import { focused, links, rows } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const MISSION = "2026-12-03-orbit-release-train";
/** The panel's cross, on a phone the Back of the top bar, and today's inspector of the Inbox. */
const cross = (page) => page.locator(".dodd-panel button[aria-label='Close panel'], .topbar [data-part='back'], button.c-inspector-close").filter({ visible: true }).first();
/** Deletes the open task. */
async function deleteOpen(page) {
  await settled(page); // the panel that loading.tsx draws comes first, and its question would go away with it
  await page.locator(".dodd-panel").getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Move to trash", exact: true }).press("Enter");
}
const FROM_MISSION = `/missions?mission=${MISSION}`;

flow("address.close", { server: "rw" }, async ({ page, ctx, phone, base, go }) => {
  const title = `Close rule, ${phone ? "phone" : "desktop"} ${Date.now()}`;
  const made = await page.request.post(`${base}/api/tasks`, { data: { title, links: [`[[${MISSION}]]`] } });
  assert.equal(made.status(), 201, "the seed task was created");
  const { id } = await made.json();
  const TASK = `/tasks?task=${id}`;
  // A task of a mission opens on the mission's own page, over it.
  const ON_MISSION = `/missions/${MISSION}?task=${id}`;

  const opened = async (p = page) => {
    await p.locator(".dodd-panel").filter({ hasText: `${id}-` }).first().waitFor({ state: "visible" }); // its file
    await settle(p);
  };
  const at = (path, p = page) => eventually(() => assert.equal(p.url(), `${base}${path}`));
  const openFromMission = async (p = page) => {
    await p.getByRole("link", { name: title, exact: true }).waitFor();
    await settled(p);
    await p.getByRole("link", { name: title, exact: true }).click();
    await at(ON_MISSION, p);
    await opened(p);
  };

  // Opened from a mission, it closes back onto the mission.
  await go(FROM_MISSION);
  await openFromMission();
  await page.keyboard.press("Escape");
  await at(FROM_MISSION);

  // Two presses before the first lands go back one page, not two.
  await go("/inbox");
  await go(FROM_MISSION);
  await openFromMission();
  await cross(page).evaluate((b) => (b.click(), b.click()));
  await at(FROM_MISSION);
  await page.waitForTimeout(500);
  await at(FROM_MISSION);

  // A deep link in a new tab: the tab stays on the list.
  const tab = await ctx.newPage();
  await tab.goto(`${base}${TASK}`);
  await opened(tab);
  await tab.keyboard.press("Escape");
  await at("/tasks", tab);
  await tab.close();

  // From another site (localhost is another origin than 127.0.0.1): close does not go back to it.
  const elsewhere = base.replace("127.0.0.1", "localhost");
  assert.notEqual(elsewhere, base);
  await page.goto(`${elsewhere}/inbox`);
  await go(TASK);
  await opened();
  await page.keyboard.press("Escape");
  await at("/tasks");

  // A browser without the Navigation API: replaced with the page it lies on, still in the dashboard.
  const old = await ctx.newPage();
  await old.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
  await old.goto(`${base}${FROM_MISSION}`);
  await settle(old);
  await openFromMission(old);
  await old.keyboard.press("Escape");
  await at(`/missions/${MISSION}`, old);
  await old.close();

  if (phone) return; // the record covers the list, so there is no moving between records

  // A filter changed while the record is open stays when it closes: the list's old entry is not gone back to.
  await go("/tasks?sort=created&group=none");
  await rows(page).filter({ hasText: title }).click();
  await opened();
  await settled(page);
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.fill(title);
  await eventually(() => assert.equal(new URL(page.url()).searchParams.get("q"), title));
  await cross(page).click();
  const searchKept = async () => {
    const url = new URL(page.url());
    assert.deepEqual([url.pathname, url.searchParams.get("task"), url.searchParams.get("q")], ["/tasks", null, title]);
    assert.equal(await search.inputValue(), title);
  };
  await eventually(searchKept);
  await page.waitForTimeout(500); // a navigation back would have landed by now
  await searchKept();

  // Moving between records replaces the entry: one close (and one Back) returns to the list.
  for (const [list, row] of [["/tasks", ".dodd-page .dodd-row a[data-part='title']"], ["/inbox", ".dodd-page .dodd-row a[data-part='title']"]]) {
    await go("/missions");
    await go(list);
    const length = await page.evaluate(() => window.navigation.currentEntry.index);
    for (const nth of [0, 1, 2]) {
      await page.locator(row).nth(nth).click();
      await page.waitForURL(/[?&](task|note)=/);
      await settle(page);
    }
    assert.equal(await page.evaluate(() => window.navigation.currentEntry.index), length + 1, `${list}: one entry for three records`);
    await settled(page);
    await cross(page).click();
    await at(list);
  }
});

const eventuallyLong = (fn) => eventually(fn, { timeout: 12_000 });

/** The page's read after a save: waiting for it means a close that follows lands while it is in flight. */
const reread = (page, url) => page.waitForRequest((r) => url.test(r.url()) && r.headers().rsc && !r.headers()["next-router-prefetch"]);

/** A task of the mission, made through the API, so each flow has its own. */
async function seed(page, base, title, extra = {}) {
  const made = await page.request.post(`${base}/api/tasks`, { data: { title, links: [`[[${MISSION}]]`], ...extra } });
  assert.equal(made.status(), 201, "the seed task was created");
  return (await made.json()).id;
}

// On the Tasks list the arrows move only the focus until a task is open; then the open task moves along, in one history entry.
flow("address.keys.tasks", { kinds: ["desktop"] }, async ({ page, base, go }) => {
  await go("/");
  await go("/tasks");
  const names = await links(page).allTextContents();
  await links(page).first().focus();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual([await focused(page), page.url()], [names[1], `${base}/tasks`]);
  const task = () => new URL(page.url()).searchParams.get("task");
  await page.keyboard.press("Enter");
  await eventually(() => assert.ok(task(), "Enter opens the task"));
  const second = task();
  await page.keyboard.press("ArrowDown");
  await eventually(() => assert.notEqual(task(), second, "the arrow key names the next task"));
  await eventually(async () => assert.equal(await focused(page), names[2]));
  await settle(page);
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(page.url(), `${base}/tasks`));
  await page.waitForTimeout(500); // a navigation back would have landed by now
  assert.equal(page.url(), `${base}/tasks`);
});

// The board opens a task without asking the server for the page again, and it stays open while the search is typed.
flow("address.board-click", { server: "rw", kinds: ["desktop"] }, async ({ page, base, go }) => {
  const title = `Clicked twice ${Date.now()}`;
  const id = await seed(page, base, title);
  await go("/tasks?view=board");
  const asked = [];
  page.on("request", (r) => { if (r.headers().rsc && /[?&]task=/.test(r.url())) asked.push(r.url()); });
  await page.locator(".dodd-board").getByRole("link", { name: title }).click();
  await page.locator(".dodd-panel", { hasText: `${id}-` }).waitFor({ state: "visible" });
  assert.deepEqual(asked, [], "opening a card reads nothing again");
  await page.getByRole("searchbox", { name: "Search tasks" }).fill(title);
  await eventually(() => assert.equal(new URL(page.url()).searchParams.get("q"), title));
  assert.equal(new URL(page.url()).searchParams.get("task"), id, "the card stays open");
});

// Going back restores what was rendered before and drops a refresh still in flight, so close reads the page again.
flow("address.stale-delete", { server: "rw" }, async ({ page, phone, base, go }) => {
  const title = `Deleted on close, ${phone ? "phone" : "desktop"} ${Date.now()}`;
  await seed(page, base, title);
  const link = () => page.getByRole("link", { name: title, exact: true });
  await go(FROM_MISSION);
  await link().waitFor();
  await settled(page);
  await link().click();
  await deleteOpen(page);
  await eventually(() => assert.equal(page.url(), `${base}${FROM_MISSION}`));
  await eventuallyLong(async () => assert.equal(await link().count(), 0, "the mission still lists the deleted task"));
});

// The same for a shallow page, where close only rewrites the address (the Tasks list after a deep link).
flow("address.stale-shallow", { server: "rw" }, async ({ page, phone, base, go }) => {
  const title = `Deleted on the list, ${phone ? "phone" : "desktop"} ${Date.now()}`;
  const id = await seed(page, base, title);
  // From outside the dashboard, so close rewrites the address instead of going back.
  await page.goto("about:blank");
  await go(`/tasks?task=${id}`);
  await deleteOpen(page);
  await eventually(() => assert.equal(page.url(), `${base}/tasks`));
  await eventuallyLong(async () => assert.equal(await page.locator("main").getByText(title, { exact: true }).count(), 0, "the list still shows the deleted task"));
});

flow("address.stale-status", { server: "rw" }, async ({ page, phone, base, go }) => {
  const title = `Started on close, ${phone ? "phone" : "desktop"} ${Date.now()}`;
  await seed(page, base, title);
  await go(FROM_MISSION);
  await page.getByRole("link", { name: title, exact: true }).waitFor();
  await settled(page);
  await page.getByRole("link", { name: title, exact: true }).click();
  // The task's panel: the mission's page under it has a status of its own.
  const status = page.locator(".dodd-over > .dodd-panel").getByRole("combobox", { name: "Status" });
  await status.waitFor({ state: "visible" });
  await settle(page);
  await settled(page);
  // Hold the page's own re-reads, so the close always lands while the one after the save is in flight.
  const under = new RegExp(`/missions/${MISSION}\\?`);
  await page.route(under, async (route) => {
    if (route.request().headers().rsc) await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  await status.click();
  const read = reread(page, under);
  await page.getByRole("option", { name: "Doing" }).click();
  await read;
  await cross(page).click();
  await eventually(() => assert.equal(page.url(), `${base}${FROM_MISSION}`));
  await eventuallyLong(async () => assert.match(await page.locator(".dodd-panel .dodd-row", { hasText: title }).innerText(), /doing/i, "the mission still shows the old status"));
});
