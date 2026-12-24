// The board of Tasks (/tasks?view=board), over a workspace of its own whose files change here. What the Board itself does with keys, pointer
// and finger is spec 34-ui-board; which task stands in which column is scripts/task-board.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { fileOf, writeMany, writeTasks } from "../fixtures/tasks.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused, links } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-tasks-board-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
let numbers;
before(async () => {
  numbers = writeTasks(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/tasks${query}`;
const BOARD = "?view=board";
const file = (key) => fileOf(ws, numbers[key]);
const statusOf = (key) => /^status: "?(\w+)/m.exec(fs.readFileSync(file(key), "utf8"))[1];
const id = (key) => `T-${String(numbers[key]).padStart(4, "0")}`;
const card = (page, key) => page.locator(`[data-part=card][data-card="${id(key)}"]`);
const handle = (page, key) => page.getByRole("button", { name: `Move ${key}`, exact: true });
const columnOf = (page, key) => card(page, key).evaluate((el) => el.closest("[data-part=column]").dataset.column);
const heads = (page) => page.locator(".dodd-board [data-part=head]").evaluateAll((all) => all.map((el) => [...el.children].map((e) => e.textContent).join(" · ")));
/** `steps` columns to the right, or to the left when negative, with the keys. */
async function moveBy(page, key, steps) {
  await handle(page, key).focus();
  await page.keyboard.press("Space");
  for (let i = 0; i < Math.abs(steps); i += 1) await page.keyboard.press(steps > 0 ? "ArrowRight" : "ArrowLeft");
  await page.keyboard.press("Space");
}
const said = (page) => page.locator(".dodd-board > [data-part=spoken]").textContent();
/** Holds every change of a task back until `go()`; `sent` counts them. */
async function holdChanges(page) {
  const waiting = [];
  const state = { sent: 0, go: () => { for (const free of waiting.splice(0)) free(); } };
  await page.route("**/api/tasks/T-*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    state.sent += 1;
    await new Promise((free) => waiting.push(free));
    return route.continue();
  });
  return state;
}

flow("board.look", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url(BOARD));
  assert.deepEqual(await heads(page), ["To do · 17", "Doing · 4", "Blocked · 1", "Waiting · 2", "Done · last 14 days · 15"]);
  // An agent's task has its mark and no handle. (textContent: a card outside of the window isn't drawn yet, and has no innerText.)
  assert.deepEqual([await handle(page, "ATLAS-143").count(), await card(page, "ATLAS-143").getByRole("img", { name: "Read-only" }).count(), /Agent/.test(await card(page, "ATLAS-143").textContent())], [0, 1, true]);
  assert.match((await card(page, "ATLAS-142").textContent()).replace(/\s+/g, " "), /ATLAS-142.*Retry failed payouts after bank timeout.*Me.*P1/);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: ".dodd-board", allow: "a" }); // a card's link is drawn over all of it
  for (const width of phone ? [360, 390] : [768, 1024, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1000 });
    // On a phone one line over the board: what is set in it comes with "Filters".
    if (phone) assert.ok((await page.locator(".dodd-toolbar").boundingBox()).height < 70, `one line at ${width}px`);
    await expectNotClipped(page);
    const over = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
    assert.ok(over < 1, `at ${width}px the page scrolls sideways by ${over}px`);
  }
  if (phone) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    const views = page.getByRole("navigation", { name: "View" });
    for (const name of ["List", "Board"]) await views.getByRole("link", { name, exact: true }).waitFor();
    await page.getByRole("button", { name: /^Filters/ }).press("Enter");
    await views.waitFor({ state: "hidden" });
  }
  // What is not on the board is said, and one press away in the list.
  await page.getByRole("link", { name: "all finished tasks" }).click();
  await eventually(async () => assert.ok((await links(page).count()) > 0));
  assert.equal(new URL(page.url()).search, "?status=done");
});

flow("board.keys", desktop, async ({ page, go }) => {
  // Over to the board and back: Back returns to the list, not to the page before it.
  await go(url("?owner=me"));
  await page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "Board" }).click();
  await page.locator(".dodd-board").waitFor();
  assert.equal(new URL(page.url()).search, "?owner=me&view=board");
  await page.goBack();
  await eventually(async () => assert.deepEqual([new URL(page.url()).search, (await links(page).count()) > 0], ["?owner=me", true]));

  await go(url(BOARD));
  await moveBy(page, "ATLAS-148", 1);
  assert.equal(await said(page), "ATLAS-148 is in Doing, column 2 of 5");
  assert.equal(await columnOf(page, "ATLAS-148"), "doing");
  await eventually(() => assert.equal(statusOf("ATLAS-148"), "doing"));
  assert.equal(await focused(page), "Move ATLAS-148");
  // To Done, and still there after the page was read again and loaded anew.
  await moveBy(page, "ATLAS-148", 3);
  await eventually(() => assert.equal(statusOf("ATLAS-148"), "done"));
  await page.waitForTimeout(1500);
  assert.deepEqual([await columnOf(page, "ATLAS-148"), await focused(page)], ["done", "Move ATLAS-148"]);
  await page.reload();
  assert.equal(await columnOf(page, "ATLAS-148"), "done");

  // Enter on a card opens its task and leads into it, and Escape leads back to the card.
  await card(page, "ATLAS-154").getByRole("link").focus();
  await page.keyboard.press("Enter");
  await page.locator(".dodd-panel").getByText("Notes of ATLAS-154").waitFor();
  assert.equal(await card(page, "ATLAS-154").getAttribute("data-selected"), "true");
  await page.keyboard.press("Escape");
  await page.locator(".dodd-panel").waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), "Add 429 Retry-After header unit tests"));

  // With a task open beside the board, j and k open the card after and before it, as in the list.
  await page.setViewportSize({ width: 1440, height: 1000 });
  const ids = await page.locator("[data-column=todo] [data-part=card]").evaluateAll((all) => all.map((el) => el.dataset.card));
  await go(url(`${BOARD}&task=${ids[1]}`));
  await page.locator(".dodd-panel h2").waitFor();
  for (const [key, at] of [["j", 2], ["j", 3], ["k", 2]]) {
    await page.keyboard.press(key);
    await eventually(() => assert.equal(new URL(page.url()).searchParams.get("task"), ids[at], key));
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.closest("[data-card]")?.dataset.card), ids[at], `the focus after ${key}`));
  }
});

flow("board.quick", desktop, async ({ page, go }) => {
  // Two quick moves of one card: it stands where it was dropped the whole time, and the second one is no change from elsewhere.
  await go(url(BOARD));
  const held = await holdChanges(page);
  const seen = await page.evaluateHandle((which) => {
    const places = [];
    const look = () => { const now = document.querySelector(`[data-card="${which}"]`)?.closest("[data-part=column]").dataset.column; if (now !== places.at(-1)) places.push(now); };
    new MutationObserver(look).observe(document.querySelector(".dodd-board"), { childList: true, subtree: true });
    look();
    return places;
  }, id("NOVA-92"));
  await moveBy(page, "NOVA-92", 1);
  await moveBy(page, "NOVA-92", 1);
  assert.equal(await columnOf(page, "NOVA-92"), "blocked");
  await eventually(() => assert.equal(held.sent, 1, "the second one waits for the first"));
  held.go();
  await eventually(() => assert.deepEqual([held.sent, statusOf("NOVA-92")], [2, "doing"]));
  held.go();
  await eventually(() => assert.equal(statusOf("NOVA-92"), "blocked"));
  await page.waitForTimeout(1500);
  assert.deepEqual(await seen.jsonValue(), ["todo", "doing", "blocked"], "it never jumped back");
  assert.equal(await page.getByText(/was not moved|Changed elsewhere/).count(), 0);
});

flow("board.three", desktop, async ({ page, go }) => {
  // Three quick moves, and the second is not saved: the third still goes in, over the first.
  await go(url(BOARD));
  const answers = [];
  await page.route("**/api/tasks/T-*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const nr = answers.push(route.request().postDataJSON().status);
    if (nr === 1) await new Promise((done) => setTimeout(done, 1500));
    return nr === 2 ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The disk is full" }) }) : route.continue();
  });
  const columns = await page.locator(".dodd-board [data-part=column]").evaluateAll((all) => all.map((el) => el.dataset.column));
  const from = columns.indexOf(statusOf("NOVA-98"));
  for (let i = 0; i < 3; i += 1) await moveBy(page, "NOVA-98", 1);
  await eventually(() => assert.equal(statusOf("NOVA-98"), columns[from + 3]));
  assert.equal(answers.length, 3);
  assert.equal(await page.getByText("it was changed elsewhere").count(), 0);
  await page.unroute("**/api/tasks/T-*");
  await page.waitForTimeout(500);
  await moveBy(page, "NOVA-98", -3);
  await eventually(() => assert.equal(statusOf("NOVA-98"), columns[from]));
});

flow("board.fails", desktop, async ({ page, go }) => {
  await go(url(BOARD));
  // Not saved: it goes back, and both the card and a message say so. The next try takes that away.
  await page.route("**/api/tasks/T-*", (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The disk is full" }) }) : route.continue()));
  await moveBy(page, "NOVA-98", 1);
  await page.getByText("“Archive Q3 tax exemption certificates” was not moved: The disk is full").waitFor();
  assert.deepEqual([await columnOf(page, "NOVA-98"), await card(page, "NOVA-98").getByText("Not moved").count(), statusOf("NOVA-98")], ["todo", 1, "todo"]);
  await page.unroute("**/api/tasks/T-*");
  await moveBy(page, "NOVA-98", 1);
  await eventually(() => assert.equal(statusOf("NOVA-98"), "doing"));
  assert.equal(await card(page, "NOVA-98").getByText("Not moved").count(), 0);

  // Changed elsewhere before the page has read it: the other change stays, and the card stands where it is now.
  const held = await holdChanges(page);
  await moveBy(page, "NOVA-104", 1);
  await eventually(() => assert.equal(held.sent, 1));
  const text = fs.readFileSync(file("NOVA-104"), "utf8");
  fs.writeFileSync(file("NOVA-104"), text.replace(/^status: .*$/m, 'status: "blocked"').replace(/^updated: .*$/m, `updated: ${JSON.stringify(new Date().toISOString())}`));
  held.go();
  await page.getByText("“Validate SEPA batch settlement totals” was not moved: it was changed elsewhere. See where it stands now, then move it again if it should go").waitFor();
  await eventually(async () => assert.equal(await columnOf(page, "NOVA-104"), "blocked"));
  assert.deepEqual([statusOf("NOVA-104"), await card(page, "NOVA-104").getByText("Changed elsewhere").count()], ["blocked", 1]);
});

flow("board.many", desktop, async ({ page, go }) => {
  const away = writeMany(ws, 1200);
  try {
    await go(url(BOARD));
    await eventually(async () => assert.ok((await page.locator(".dodd-board [data-part=card]").count()) > 430));
    // The page itself stays as high as the window: the cards scroll in their columns.
    const over = await page.locator("main").evaluate((e) => e.scrollHeight - e.clientHeight);
    assert.ok(over < 60, `the page scrolls by ${over}px`);
    // From the drop to the card in its new place, without the save.
    const took = await page.evaluate(async () => {
      const grip = document.querySelector("[data-column=todo] [data-part=handle]");
      const card = grip.closest("[data-part=card]").dataset.card;
      grip.focus();
      grip.click();
      await new Promise((done) => requestAnimationFrame(done));
      const start = performance.now();
      grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await new Promise((done) => requestAnimationFrame(done));
      grip.click();
      while (document.querySelector(`[data-card="${card}"]`).closest("[data-part=column]").dataset.column !== "doing") await new Promise((done) => requestAnimationFrame(done));
      return performance.now() - start;
    });
    assert.ok(took < 1000, `a move took ${Math.round(took)} ms`);
  } finally {
    away();
  }
});

flow("board.dates", desktop, async ({ page, go }) => {
  // In the list: groups by due date, whatever the project. By project is one choice away, and so is the way back.
  await go(url());
  const by = async (what) => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: `Group by ${what}` }).click();
  };
  await by("project");
  await eventually(() => assert.equal(new URL(page.url()).search, "?group=project"));
  await by("due date");
  const headers = page.locator(".dodd-page details > summary h2");
  await eventually(async () => assert.deepEqual((await headers.allInnerTexts()).map((h) => h.split(" · ")[0]), ["Overdue", "This week", "Later", "No date"]));
  assert.equal(new URL(page.url()).search, "");
  // Chosen in another order, the projects stay when the order changes back.
  await go(url("?sort=title&group=owner"));
  await by("project");
  await eventually(() => assert.equal(new URL(page.url()).searchParams.get("group"), "project"));
});
