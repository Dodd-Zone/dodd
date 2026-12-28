// The dashboard's process is really gone while a page of it is open, and comes back: a link, a filter, a save, Retry and the error pages. The page
// stays and says so in one sentence, and what was asked for comes by itself. A dashboard of this file only, which every test stops and starts.
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, freePort, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { broken, IN_FRAME, IN_PAGE, repair } from "../fixtures/broken.mjs";
import { readme, writeMissions } from "../fixtures/missions.mjs";
import { expectAccessible, rows } from "../lib/list-page.mjs";
import { eventually, visit } from "../lib/page.mjs";
import { openRow, panel, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const AWAY = "Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.";
const TYPED = AWAY.replace(". If", ". What you typed is still here. If");

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-server-away-")));
const ws = path.join(root, "ws");
const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
let port, dashboard;
const start = async () => {
  dashboard ??= await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), port, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
};
const stop = async () => {
  const { server } = dashboard;
  dashboard.stop();
  dashboard = null;
  // Asked to end, it still answers on the connections that the browser holds open.
  if (server.exitCode === null && server.signalCode === null) {
    const gone = once(server, "exit");
    server.kill("SIGKILL");
    await gone;
  }
};
before(async () => {
  writeMissions(ws);
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  port = await freePort();
  await start();
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const url = (at) => `http://127.0.0.1:${port}${at}`;
const messages = (page) => page.locator(".dodd-toasts [data-part='toast']");
/** The text of the one message, without what only a screen reader says. */
const says = (page, words) => eventually(async () => assert.deepEqual(await messages(page).locator("[data-part='text'] > [dir]").allTextContents(), words ? [words] : []), { timeout: 15_000 });
const retry = (at) => at.getByRole("button", { name: "Retry", exact: true });
const press = async (page, button) => { await button.waitFor(); await settled(page); await button.click(); };
/** Marks the page, and gives back a check that it is still the same one: neither the browser's error page nor a new load. */
const same = async (page) => {
  await page.evaluate(() => { globalThis.same = true; });
  return async (words) => {
    await page.waitForTimeout(1000); // Next would have left the page by then
    assert.equal(await page.evaluate(() => globalThis.same).catch(() => false), true, words);
  };
};
/**
 * The scripts of the page that a link leads to are here before the dashboard ends: a second tab has loaded them, so the browser has them in its
 * cache. A quiet network doesn't say so: "networkidle" comes once for each load, on a slow machine before Next fetches what the links lead to. The
 * page would then break as in server-away.script, which has the script that is still on its way.
 */
const scriptsHere = async (page, at) => {
  const tab = await page.context().newPage();
  await visit(tab, url(at));
  await tab.close();
};
/** What answers from now on is another build of Dodd: its health and every page say so, as after an update. */
const otherBuild = async (page) => {
  const { buildId } = await page.evaluate(() => fetch("/api/health?scope=web").then((r) => r.json()));
  assert.ok(buildId, "the build has a name");
  await page.route((at) => at.pathname === "/api/health" || at.searchParams.has("_rsc"), async (r) => {
    const answer = await r.fetch().catch(() => null);
    const body = await answer?.text().catch(() => null);
    if (body == null) return r.abort().catch(() => {}); // the server is away, or the page is gone
    await r.fulfill({ response: answer, body: body.replaceAll(buildId, "another-build") }).catch(() => {});
  });
};
/** The pages that the browser itself has loaded since. */
const loads = (page) => {
  const seen = [];
  page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) seen.push(new URL(r.url()).pathname); });
  return seen;
};
/**
 * The browser loads that page. Its address and its search box say nothing about it: they are there with the loading screen, while the dashboard
 * is still away. The page looks for the dashboard every 3 seconds (LOOK_MS in page-asks.ts) and then asks for the page once more, so the load can
 * come more than 3 seconds after start().
 */
const comes = (loaded, at) => eventually(() => assert.ok(loaded.includes(at), `${at} is loaded, not only ${JSON.stringify(loaded)}`), { timeout: 15_000 });
const away = (name, options, body) => flow(name, { server: "empty", ...options }, async (given) => {
  await start();
  await body({ ...given, go: (at) => given.go(url(at)) });
});

away("server-away.link", {}, async ({ page, go, shot }) => {
  await go("/missions");
  await rows(page).first().waitFor();
  await scriptsHere(page, "/tasks");
  const stays = await same(page);
  await stop();
  await page.locator('.dodd-tabs [data-page="tasks"]').click();
  await says(page, AWAY);
  await stays("a link was pressed");
  await expectAccessible(page, ".dodd-toasts");
  await shot("link");
  // Still away: it says so again, once.
  await messages(page).evaluate((first) => { first.dataset.first = ""; });
  await press(page, retry(messages(page)));
  await messages(page).and(page.locator(":not([data-first])")).waitFor();
  await says(page, AWAY);
  await start();
  await page.waitForURL((at) => at.pathname === "/tasks");
  await page.getByRole("searchbox", { name: "Search tasks" }).waitFor();
  await says(page, null);
  await stays("the page that was asked for came by itself");
});

away("server-away.script", { kinds: ["desktop"] }, async ({ page, go }) => {
  const scripts = /_next\/static\/chunks\/app\/tasks\/[^/]+\.js/;
  let missed = 0;
  await page.route(scripts, (r) => { missed++; return r.abort(); });
  await go("/missions");
  await rows(page).first().waitFor();
  await page.locator('.dodd-tabs [data-page="tasks"]').click();
  const alert = page.locator(".dodd-error-page .dodd-alert");
  await alert.getByText("Dodd could not show this page.").waitFor();
  assert.ok(missed > 0);
  await page.unroute(scripts);
  await press(page, retry(alert));
  await page.getByRole("searchbox", { name: "Search tasks" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/tasks");
});

away("server-away.typed", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.waitFor(); // the title is there before the record is read
  const stays = await same(page);
  await stop();
  // A page without a loading screen of its own: this one stands until the other is there, and somebody writes meanwhile.
  await page.evaluate(() => window.next.router.push("/missions/payouts-reliability"));
  await says(page, AWAY);
  await note.fill("written while nobody answered");
  // What reads by itself after a change waits, and a change says what became of it.
  await panel(page).getByRole("group", { name: "Save changes" }).getByRole("button", { name: "Save", exact: true }).press("Enter");
  await panel(page).getByText(`Could not save: ${TYPED}`).waitFor();
  await start();
  await says(page, null);
  await stays("it is not left with a text that is not saved");
  assert.deepEqual([new URL(page.url()).pathname, await note.inputValue()], ["/page-kit-record", "written while nobody answered"]);
  // Nothing waits for the other page any more: this one can be read, saved and left.
  await panel(page).getByRole("group", { name: "Save changes" }).getByRole("button", { name: /Save|Retry/ }).press("Enter");
  await panel(page).getByRole("group", { name: "Save changes" }).waitFor({ state: "hidden" });
  const read = page.waitForResponse((r) => r.url().includes("_rsc=") && r.ok());
  await page.evaluate(() => window.next.router.refresh());
  await read;
  await page.evaluate(() => window.next.router.push("/missions/payouts-reliability"));
  await page.waitForURL((at) => at.pathname === "/missions/payouts-reliability");
  await stays("and the link works");
});

// Pressed before Next has the loading screen of that page: the page of before stands, so it is the one that is marked, and nothing runs.
away("server-away.marked", {}, async ({ page, go }) => {
  let ended;
  const end = new Promise((done) => { ended = done; });
  let held = true;
  await page.route((at) => at.searchParams.has("_rsc"), async (r) => {
    if (!held || !r.request().headers()["next-router-prefetch"]) return r.continue();
    await end;
    await r.abort();
  });
  await go("/missions");
  await rows(page).first().waitFor();
  const marked = () => page.locator('.dodd-tabs [aria-current="page"]').getAttribute("data-page");
  await stop();
  await page.locator('.dodd-tabs [data-page="tasks"]').click();
  assert.equal(await marked(), "tasks", "a press shows at once");
  held = false;
  ended();
  await says(page, AWAY);
  assert.deepEqual([new URL(page.url()).pathname, await marked(), await page.locator(".nav-progress").count()], ["/missions", "missions", 0]);
  await start();
  await page.getByRole("searchbox", { name: "Search tasks" }).waitFor();
  assert.equal(await marked(), "tasks");
});

// A yes to "Discard changes" holds as long as the page is waited for.
away("server-away.discard", { kinds: ["desktop"] }, async ({ page, go }) => {
  await scriptsHere(page, "/page-kit-record/T-0017");
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  await panel(page).getByRole("textbox", { name: "Note" }).fill("written before the link");
  await page.waitForLoadState("networkidle");
  const stays = await same(page);
  await stop();
  // A page without a loading screen: this one stands until the other is there.
  await panel(page).getByRole("link", { name: "Open full page" }).click();
  await page.getByRole("alertdialog", { name: "Leave without saving?" }).getByRole("button", { name: "Discard changes" }).click();
  await says(page, AWAY);
  await page.waitForTimeout(3500);
  await start();
  await page.waitForURL((at) => at.pathname.startsWith("/page-kit-record/"));
  await stays("the link opened by itself");
});

// The yes is for what stood there then: who writes on in the same field keeps the page and the new text.
away("server-away.discard-and-on", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.fill("written before the link");
  await page.waitForLoadState("networkidle");
  const stays = await same(page), at = page.url();
  await stop();
  await panel(page).getByRole("link", { name: "Open full page" }).click();
  await page.getByRole("alertdialog", { name: "Leave without saving?" }).getByRole("button", { name: "Discard changes" }).click();
  await says(page, AWAY);
  await note.fill("written after the yes");
  await start();
  await says(page, null);
  await stays("nothing is loaded");
  assert.deepEqual([page.url(), await note.inputValue()], [at, "written after the yes"]);
});

// The last answer counts: "Keep editing" for a second link takes the yes to the first one back.
away("server-away.discard-and-keep", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  const note = panel(page).getByRole("textbox", { name: "Note" }), asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await note.fill("written before the link");
  await page.waitForLoadState("networkidle");
  const stays = await same(page), at = page.url();
  await stop();
  await panel(page).getByRole("link", { name: "Open full page" }).click();
  await asks.getByRole("button", { name: "Discard changes" }).click();
  await says(page, AWAY);
  await page.waitForTimeout(3500);
  await page.getByRole("link", { name: "Projects", exact: true }).first().click();
  await asks.getByRole("button", { name: "Keep editing" }).click();
  await start();
  await says(page, null);
  await stays("nothing is loaded");
  assert.deepEqual([page.url(), await note.inputValue()], [at, "written before the link"]);
});

// Another build answers after a while: the browser loads the page that was asked for, and doesn't ask again about what was given up.
away("server-away.discard-new-build", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  await panel(page).getByRole("textbox", { name: "Note" }).fill("written before the link");
  await page.waitForLoadState("networkidle");
  const questions = [];
  page.on("dialog", (asked) => { questions.push(asked.type()); void asked.accept(); });
  await otherBuild(page);
  const loaded = loads(page);
  await stop();
  await panel(page).getByRole("link", { name: "Open full page" }).click();
  await page.getByRole("alertdialog", { name: "Leave without saving?" }).getByRole("button", { name: "Discard changes" }).click();
  await says(page, AWAY);
  await page.waitForTimeout(3500);
  await start();
  await eventually(async () => assert.deepEqual(loaded.map((one) => one.replace(/T-.*/, "")), ["/page-kit-record/"]), { timeout: 15_000 });
  await page.waitForURL((to) => to.pathname.startsWith("/page-kit-record/"));
  assert.deepEqual(questions, []);
});

// Two links, and then another build answers: only the page that was asked for last is loaded.
away("server-away.two-links", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/missions");
  await rows(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  await otherBuild(page);
  await stop();
  await page.locator('.dodd-tabs [data-page="tasks"]').click();
  await says(page, AWAY);
  await page.locator('a[href="/projects"]').first().click();
  await page.waitForTimeout(1000);
  const loaded = loads(page);
  await start();
  await comes(loaded, "/projects");
  await page.getByRole("searchbox", { name: "Search projects" }).waitFor();
  await page.waitForTimeout(3000); // a second load would have come by now
  assert.deepEqual([new URL(page.url()).pathname, loaded], ["/projects", ["/projects"]]);
});

// A record that was opened meanwhile is read by itself, in a list that hears of no change.
away("server-away.record", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await rows(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  const stays = await same(page);
  await stop();
  await rows(page).filter({ hasText: "Check the backup of the ledger, part 3" }).getByRole("link").first().press("Enter");
  await panel(page).getByText(AWAY).waitFor();
  assert.equal(await messages(page).count(), 0, "it is said once");
  await start();
  await panel(page).getByRole("textbox", { name: "Note" }).waitFor();
  assert.equal(await panel(page).getByText(AWAY).count(), 0);
  await stays("the record came by itself");
});

// Retry, and another build answers: the page is loaded once what was typed is saved or given up, and says that.
away("server-away.new-build", { kinds: ["desktop"] }, async ({ page, go }) => {
  const project = path.join(ws, "content/projects/broken-kite");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, "project.yaml"), "version: [\n");
  try {
    await go("/tasks/settings");
    const name = page.getByRole("textbox", { name: "Status name", exact: true }).first();
    const was = await name.inputValue();
    await name.fill("Written before Retry");
    await page.waitForLoadState("networkidle");
    await otherBuild(page);
    const stays = await same(page);
    await stop();
    await press(page, retry(page.locator(".dodd-alert").filter({ hasText: "Nothing can be saved until each project file can be used" })));
    await says(page, TYPED);
    await start();
    await says(page, "Dodd is back. This page loads again once what you typed is saved or closed.");
    await stays("the text is not given up");
    assert.equal(await name.inputValue(), "Written before Retry");
    const loaded = loads(page);
    await name.fill(was);
    await eventually(async () => assert.deepEqual(loaded, ["/tasks/settings"]), { timeout: 15_000 });
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

// The dashboard is back, and the page that was asked for is still on its way: who begins to write now stays, too.
away("server-away.late", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.waitFor(); // the title is there before the record is read
  const stays = await same(page);
  await stop();
  await page.evaluate(() => window.next.router.push("/missions/payouts-reliability"));
  await says(page, AWAY);
  let send;
  const sent = new Promise((done) => { send = done; });
  const asked = page.waitForRequest((r) => r.url().includes("/missions/payouts-reliability?_rsc="), { timeout: 20_000 });
  await page.route(/payouts-reliability\?_rsc=/, async (r) => { await sent; await r.continue(); });
  await start();
  await says(page, null);
  await asked;
  await note.fill("written while the other page was on its way");
  send();
  await stays("it is not left with a text that is not saved");
  assert.deepEqual([new URL(page.url()).pathname, await note.inputValue()], ["/page-kit-record", "written while the other page was on its way"]);
});

/** A refresh, as after every change: with it Next drops what it held of the other pages. */
const refreshed = async (page) => {
  const read = page.waitForResponse((r) => r.url().includes("_rsc=") && r.ok());
  await page.evaluate(() => window.next.router.refresh());
  await read;
  await page.waitForLoadState("networkidle");
  await settled(page);
};

// Back to a page that Next no longer holds: the address changes at once, and the page that is still there takes nothing until the other one has come.
away("server-away.back", {}, async ({ page, go, shot }) => {
  await go("/missions");
  await rows(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  // Not by the tab: that one takes the place of Missions in the history.
  await page.evaluate(() => window.next.router.push("/tasks"));
  await page.getByRole("searchbox", { name: "Search tasks" }).waitFor();
  await page.reload();
  await page.getByRole("searchbox", { name: "Search tasks" }).waitFor();
  await page.waitForLoadState("networkidle");
  await refreshed(page);
  const stays = await same(page);
  await stop();
  await page.evaluate(() => window.history.back());
  await says(page, AWAY);
  await stays("Back was pressed");
  await shot("back");
  await press(page, retry(messages(page)));
  await says(page, AWAY);
  await start();
  await page.getByRole("searchbox", { name: "Search missions" }).waitFor();
  await rows(page).first().waitFor();
  assert.equal(new URL(page.url()).pathname, "/missions");
  await says(page, null);
  assert.equal(await page.locator(".dodd-toasts").count(), 1);
  await stays("the page of before came by itself");
});

// Back, and then somewhere else before the dashboard is there again: the answer to the Back belongs to a page that nobody waits for any more.
const leftAgain = async (page, go, move, { other = false } = {}) => {
  const box = (name) => page.getByRole("searchbox", { name: `Search ${name}` });
  const isAt = async (name) => {
    await box(name).waitFor();
    await says(page, null);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500); // the answer to the page that was left would have come by now
    assert.deepEqual([new URL(page.url()).pathname, await page.getByRole("searchbox", { name: /^Search (missions|tasks|projects)$/ }).evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")))], [`/${name}`, [`Search ${name}`]]);
    await box(name).fill("a");
    assert.equal(await box(name).inputValue(), "a", "the page takes keys");
    await box(name).fill("");
  };
  await go("/missions");
  await box("missions").waitFor(); // the page before has rows as well
  await rows(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => window.next.router.push("/tasks"));
  await box("tasks").waitFor();
  await page.reload();
  await box("tasks").waitFor();
  await page.waitForLoadState("networkidle");
  await refreshed(page);
  if (other) await otherBuild(page);
  const stays = await same(page);
  await stop();
  await page.evaluate(() => window.history.back());
  await says(page, AWAY);
  await move();
  await stays("the second move");
  await start();
  return { isAt, stays };
};

away("server-away.back-link", { kinds: ["desktop"] }, async ({ page, go }) => {
  await scriptsHere(page, "/projects");
  const { isAt, stays } = await leftAgain(page, go, () => page.locator('a[href="/projects"]').first().click());
  await isAt("projects");
  // The page that was left is read anew, and doesn't wait for good.
  await page.evaluate(() => window.history.back());
  await isAt("missions");
  await stays("all of it on one page");
});

away("server-away.back-forward", {}, async ({ page, go }) => {
  const { isAt, stays } = await leftAgain(page, go, () => page.evaluate(() => window.history.forward()));
  await isAt("tasks");
  await page.evaluate(() => window.history.back());
  await isAt("missions");
  await stays("all of it on one page");
});

// The same with another build: the page that was left is not loaded any more, and the next one is.
away("server-away.back-new-build", { kinds: ["desktop"] }, async ({ page, go }) => {
  let loaded;
  await leftAgain(page, go, async () => {
    await page.locator('a[href="/projects"]').first().click();
    loaded = loads(page);
  }, { other: true });
  await comes(loaded, "/projects");
  await page.getByRole("searchbox", { name: "Search projects" }).waitFor();
  await page.waitForTimeout(3000); // the load of the page that was left would have come by now
  assert.deepEqual([new URL(page.url()).pathname, loaded.filter((at) => at !== "/projects")], ["/projects", []]);
});

away("server-away.back-twice", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/projects");
  await page.getByRole("searchbox", { name: "Search projects" }).waitFor();
  const { isAt, stays } = await leftAgain(page, (at) => page.evaluate((to) => window.next.router.push(to), at), () => page.evaluate(() => window.history.back()));
  await isAt("projects");
  await page.evaluate(() => window.history.forward());
  await isAt("missions");
  await stays("all of it on one page");
});

away("server-away.back-typed", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/missions");
  await rows(page).first().waitFor();
  await page.evaluate(() => window.next.router.push("/page-kit-record"));
  await openRow(page, "Check the backup of the ledger, part 3");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.waitFor(); // the title is there before the record is read
  await note.click();
  await refreshed(page);
  await note.fill("written before Back");
  const stays = await same(page);
  await stop();
  // It asks before anything moves, and a no keeps the text and the page.
  const question = page.getByRole("alertdialog", { name: "Leave without saving?" });
  const back = () => page.evaluate(() => { const nav = window.navigation; const to = nav.entries().findLast((e) => e.url.endsWith("/missions")); nav.traverseTo(to.key).finished.catch(() => {}); });
  await back();
  await question.waitFor();
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
  assert.deepEqual([new URL(page.url()).pathname, await note.inputValue()], ["/page-kit-record", "written before Back"]);
  // After a yes the text is given up, so the message doesn't promise it, however long it takes.
  await settled(page);
  await back();
  await question.getByRole("button", { name: "Discard changes" }).click();
  await says(page, AWAY);
  await page.waitForTimeout(3500);
  await press(page, retry(messages(page)));
  await page.waitForTimeout(500);
  await says(page, AWAY);
  await start();
  await page.getByRole("searchbox", { name: "Search missions" }).waitFor();
  await says(page, null);
  await stays("the page of before came by itself");
});

// One read is lost while the dashboard answers: nothing is said, and the second try asks the same before it opens the page.
away("server-away.once", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/page-kit-record");
  await openRow(page, "Check the backup of the ledger, part 3");
  const note = panel(page).getByRole("textbox", { name: "Note" });
  await note.waitFor(); // the title is there before the record is read
  const stays = await same(page);
  let send, tries = 0;
  const sent = new Promise((done) => { send = done; });
  await page.route(/payouts-reliability\?_rsc=/, async (r) => { if (++tries === 1) return r.abort(); await sent; await r.continue(); });
  await page.evaluate(() => window.next.router.push("/missions/payouts-reliability"));
  await eventually(async () => assert.equal(tries, 2));
  await note.fill("written during the second try");
  send();
  await stays("it is not left with a text that is not saved");
  assert.deepEqual([new URL(page.url()).pathname, await note.inputValue()], ["/page-kit-record", "written during the second try"]);
  assert.equal(await messages(page).count(), 0);
});

away("server-away.retry", {}, async ({ page, go, shot }) => {
  const file = readme(ws, "Payouts reliability");
  const good = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, "---\ntitle: [\n---\n");
  try {
    await go("/missions");
    const partial = page.locator(".dodd-page .dodd-alert").filter({ hasText: "can't be read" });
    await partial.waitFor();
    const stays = await same(page);
    await stop();
    // What the browser has already goes on: the search in the rows that are there.
    await page.getByRole("searchbox", { name: "Search missions" }).fill("export");
    await rows(page).filter({ hasText: "Partner exports" }).waitFor();
    await press(page, retry(partial));
    await says(page, AWAY);
    await stays("Retry was pressed");
    await shot("retry");
    fs.writeFileSync(file, good);
    await start();
    await partial.waitFor({ state: "detached", timeout: 20_000 });
    await says(page, null);
    await stays("the page was read again by itself");
    assert.equal(await page.getByRole("searchbox", { name: "Search missions" }).inputValue(), "export");
  } finally {
    fs.writeFileSync(file, good);
  }
});

// A page that is broken already keeps its details: without an answer a new load would end on the browser's own page.
for (const [name, part, words] of [["one-page", "TasksList", IN_PAGE], ["whole-app", "Shell", IN_FRAME]]) {
  away(`server-away.${name}`, {}, async ({ page, go, shot }) => {
    await broken(part, words)(page);
    await go("/tasks");
    const alert = page.locator(".dodd-error-page .dodd-alert");
    await alert.waitFor();
    const stays = await same(page);
    await stop();
    await press(page, retry(alert));
    await alert.getByText(`Dodd could not show this page. Nothing that was saved has changed. ${AWAY}`).waitFor();
    await stays("Retry was pressed");
    await page.locator(".dodd-error-page summary").click();
    await page.locator(".dodd-error-page dd").getByText(words).waitFor();
    await shot(name);
    // The way out waits, too: on a page that is broken whole it is a load of its own.
    if (part === "Shell") {
      await alert.getByRole("link", { name: "Go to Overview" }).click();
      await stays("the way out was pressed");
    }
    await start();
    await repair(page);
    await press(page, retry(alert));
    await page.getByRole("searchbox", { name: "Search tasks" }).waitFor();
    assert.equal(await alert.count(), 0);
  });
}
