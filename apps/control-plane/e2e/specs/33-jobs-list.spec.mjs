// The Jobs list on the page kit (what every list does is spec 27) and the open job beside it (what every record does is spec 31), over a workspace of its own whose jobs and runs change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { configFile, definition, modulesOf, openRuns, writeJobs, writeLease, writeRuns, ZONE } from "../fixtures/jobs.mjs";
import { outsideEnv } from "../fixtures/outside.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, keepMine, settle } from "../lib/page.mjs";
import { expectRecord, heading, openRow, panel, settled, whileFailing } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-jobs-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
/**
 * The same workspace, in a zone where it is noon now, for the tests that move the clock of the page on. After midnight in the workspace a page
 * is read once more than these tests count on (page/use-page-refresh.ts, page-kit.midnight), so in the last minutes of the day they failed.
 */
let noon;
const noonZone = () => {
  const ahead = 12 - new Date().getUTCHours();
  return `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`; // written the other way round: Etc/GMT-4 is four hours ahead
};
let runs;
let config;
before(async () => {
  writeJobs(ws);
  writeRuns(ws);
  runs = openRuns(ws);
  config = fs.readFileSync(configFile(ws), "utf8");
  const homes = outsideEnv(path.join(root, "homes")); // no other tool has a schedule here: 33-jobs-outside.spec.mjs
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  const start = (TZ) => startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", TZ, ...homes } }) });
  dashboard = await start(ZONE);
  noon = await start(noonZone());
});
after(() => {
  runs?.close();
  dashboard?.stop();
  noon?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
/** What the owner has set in dodd.config.yaml is as before. */
const reset = () => fs.writeFileSync(configFile(ws), config);
const url = (query = "", { base } = dashboard) => `${base}/system${query}`;
const atNoon = (query) => url(query, noon);
const query = (page) => new URL(page.url()).search;
const row = (page, name) => rows(page).filter({ has: page.getByRole("link", { name, exact: true }) });
const said = async (page, name) => (await row(page, name).innerText()).replace(/\s+/g, " ").trim();
const note = (page) => panel(page).locator("textarea");
/** The part of the panel under this heading. */
const part = (page, name) => panel(page).getByRole("region", { name, exact: true });
/** The run that is shown, with its log. */
const shownRun = (page) => panel(page).locator(".dodd-job-run");
const text = async (at) => (await at.innerText()).replace(/\s+/g, " ").trim();
const runsOf = (name) => runs.raw.prepare("SELECT count(*) AS n FROM job_runs WHERE job_name = ?").get(name).n;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const alerts = (page) => page.locator(".dodd-page .dodd-alert");
/** A reading of the page itself, not of one that a link leads to. */
const readsPage = (page) => (r) => new URL(r.url()).pathname === new URL(page.url()).pathname && r.url().includes("_rsc=") && !r.headers()["next-router-prefetch"];
/**
 * The page is read again as its own clock does it: 61 s pass at once. Where a save has just read it, the minute begins anew with that. Only a
 * reading asked for after this call counts: one that a save asked for before can still be under way, with what was there before the change.
 */
const minute = async (page) => {
  let read = null;
  for (let turn = 1; turn <= 3 && !read; turn++) {
    const asked = page.waitForRequest(readsPage(page), { timeout: 5000 }).catch(() => null);
    await page.clock.fastForward(61_000);
    read = await asked;
  }
  assert.ok(read, "the page is read again");
  await (await read.response())?.finished();
};

flow("jobs.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  const was = fs.readFileSync(configFile(ws), "utf8");
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [18, 18]);
  assert.equal(fs.readFileSync(configFile(ws), "utf8"), was, "opening the page changes no file");
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.equal(await rows(page).locator("a, button").count(), 18, "one row is one link");
  assert.equal(await panel(page).count(), 0, "no job opens by itself");

  // By source, then by purpose, and each header counts the rows under it.
  const groups = await page.locator(".dodd-page [data-part='rows'] details").evaluateAll((all) => all.map((e) => {
    const [name, count] = e.querySelector("summary :is(h2, h3)").textContent.split(" · ");
    return [name, Number(count), e.querySelectorAll(".dodd-row").length];
  }));
  assert.deepEqual(groups.map(([name]) => name), ["Core", "CI & monitoring", "Learning loop", "Maintenance", "inbound-mail", "Reports", "Sources", "studio-tools", "Housekeeping", "Knowledge", "Reports"]);
  for (const [name, said, drawn] of groups) assert.equal(said, drawn, name);

  assert.match(await said(page, "content-review"), /Agent · claude.*Failed.*Daily at 03:00/);
  assert.match(await said(page, "session-index"), /On.*Every 15 min/);
  assert.match(await said(page, "weekly-review"), /On.*Mondays at 08:00/);
  assert.match(await said(page, "Release Check"), /On.*Daily at 12:05/, "at the time it is in this workspace");
  assert.match(await said(page, "Maintenance Review"), /Check result.*Monthly on the 1st at 13:30/);
  assert.match(await said(page, "Dodd Improve"), /Off.*Would run Mondays at 14:00/);
  if (!phone) {
    const fits = await row(page, "Dodd Improve").locator("[data-part='cell']:nth-child(2)").evaluate((cell) => {
      const pen = document.createElement("canvas").getContext("2d");
      pen.font = getComputedStyle(cell).font;
      return pen.measureText("Would run monthly on the 1st at 13:30").width <= cell.clientWidth;
    });
    assert.ok(fits, "the longest usual schedule of a job that is off stands in one line");
  }
  assert.match(await said(page, "cloud-digest"), /Runs elsewhere.*Runs not recorded here$/);
  assert.match(await row(page, "content-review").getByRole("img", { name: /last 10 runs/i }).getAttribute("aria-label"), /ok, failed$/);
  // No scheduler starts these jobs, and the page says what that means.
  await page.getByText("The scheduler is off: 14 jobs are on and will not start by themselves. This dashboard was started without its scheduler.").waitFor();
  assert.equal(await page.getByText("DODD_SCHEDULER").isVisible(), false, "the technical words are folded away");
  assert.match(await said(page, "daily-brief"), /not scheduled/);
  assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
  await expectAccessible(page);

  const first = "content-review";
  if (phone) await row(page, first).tap();
  else {
    // With the keys only: from the search to a row and into it.
    await page.getByRole("searchbox", { name: "Search jobs" }).focus();
    for (let i = 0; i < 40 && (await focused(page)) !== first; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus is never lost on the way");
    }
    assert.equal(await focused(page), first, "Tab reaches the row");
    await page.keyboard.press("Enter");
  }
  await panel(page).getByText("the lesson index is locked").first().waitFor();
  assert.equal(query(page), "?job=content-review");
  await eventually(async () => assert.equal(await page.title(), "content-review · System · Jobs · Dodd"));
  if (!phone && (await page.evaluate(() => innerWidth)) > 1240) await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.matches("[data-part='panel'] h2")), true, "Enter leads to the title of the job"));
  if (phone) {
    assert.equal(await links(page).first().isVisible(), false, "the job is the page");
    await page.goBack();
  } else {
    assert.notEqual(await row(page, first).getAttribute("data-selected"), null, "the open row is marked");
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), first, "focus is back on the row"));
});

flow("jobs.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go(url());
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    assert.ok(Math.min(...await rows(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) >= 44);
    const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
    assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
  }
  assert.deepEqual([await page.getByRole("heading", { name: "studio-tools" }).isVisible(), await page.getByRole("heading", { name: "Knowledge" }).isVisible()], [true, false], "only the sources have a header");
  // One that was folded away in a wide window has its header here, too, and keeps it: what was pressed is there to be pressed again.
  await page.setViewportSize({ width: 1440, height: 900 });
  const purpose = page.locator("summary").filter({ has: page.getByRole("heading", { name: /^Knowledge/ }) });
  await purpose.press("Enter");
  await row(page, "content-review").waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const shown of [true, false, true]) {
    await purpose.press("Enter");
    await row(page, "content-review").waitFor({ state: shown ? "visible" : "hidden" });
    assert.deepEqual([await purpose.isVisible(), await purpose.evaluate((e) => e === document.activeElement)], [true, true], "the header stays, and so does the focus");
  }
  await button(page, "Filters").click();
  await page.getByRole("radio", { name: "Failing", exact: true }).check();
  await eventually(() => assert.equal(query(page), "?status=failing"));
  assert.deepEqual(await expectCount(page), [1, 18]);
});

// From a run of one job to another job in the list: that one takes the place of the job and of its run, so one Back leads to the list.
flow("jobs.back-from-another", desktop, async ({ page, go }) => {
  await go(url());
  await openRow(page, "content-health");
  await part(page, "Runs").locator("[data-run]").nth(2).press("Enter");
  await eventually(() => assert.match(query(page), /^\?job=content-health&run=/));
  await settled(page);
  await openRow(page, "session-index");
  await eventually(() => assert.equal(query(page), "?job=session-index"));
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.deepEqual([query(page), await focused(page)], ["", "session-index"], "the list, with the focus on the row that was open"));
});

flow("jobs.address", desktop, async ({ page, go }) => {
  const shown = [
    ["?status=failing", 1], ["?status=on", 14], ["?status=off", 3], ["?status=nonsense", 0], ["?source=core", 7], ["?runner=agent", 5], ["?runner=script", 13], ["?q=digest", 2], ["?q=lesson+intake", 1], ["?q=knowledge&status=on", 4],
  ];
  for (const [q, n] of shown) {
    await go(url(q));
    assert.deepEqual(await expectCount(page), [n, 18], q);
  }
  // Addresses from before this page: the same place, in one step.
  const old = [
    ["/pulse", ""], ["/pulse?job=content-review", "?job=content-review"], ["/system?tab=jobs", ""], ["/system?jstate=attention", "?status=failing"], ["/system?jstate=off&jrunner=claude", "?status=off&runner=agent"],
    ["/system?jq=digest&jcat=Knowledge&jgroup=source", "?q=digest+Knowledge"], ["/system?jstate=elsewhere", "?status=elsewhere"],
    // A filter of a pack's list that is no longer under Jobs.
    ["/system?filter=failing&status=on", "?status=on"], ["/pulse?filter=failing&jq=digest", "?q=digest"],
  ];
  for (const [from, to] of old) {
    await go(dashboard.base + from);
    await eventually(() => assert.equal(page.url(), url(to), from));
  }
  await go(`${dashboard.base}/system?tab=activity&days=30`);
  await page.waitForURL("**/activity?since=30d"); // the feed's own word for it

  await go("about:blank");
  await go(url());
  await page.getByRole("combobox", { name: "Status", exact: true }).click();
  await page.getByRole("option", { name: "On", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search jobs" }).fill("mail");
  await eventually(() => assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { q: "mail", status: "on" }));
  await page.reload();
  await settle(page);
  assert.deepEqual(await links(page).allTextContents(), ["billing-alerts-read", "github-issues-read", "support-mail-read"], "a reload shows the same; the source is searched, too");
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));
  await go(url("?job=never-there"));
  await panel(page).getByText("There is no job never-there in this workspace").waitFor();
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(page.url(), url()));
});

// Every way to open and close it, a link, one that is gone and one that can't be read. With a filter, and a row far down.
flow("jobs.panel", { server: "empty", timeout: 120_000 }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url("?status=on"), param: "job", name: "weekly-review", noun: "job", from: "/api/jobs/record", phone, missing: "There is no job gone-for-good in this workspace." });
  // What the frame shows, in its order, with what is wrong first.
  await go(url("?job=content-review"));
  await part(page, "Runs").getByRole("list").waitFor();
  assert.deepEqual(await panel(page).getByRole("heading", { level: 3 }).allInnerTexts(), ["Needs attention", "What it does", "Runs by itself", "Schedule", "Note", "Runs", "Details", "Linked records"]);
  assert.match(await text(panel(page).locator(".dodd-record-header")), /Failed studio-tools Agent · claude spends tokens content-review/);
  assert.match(await text(part(page, "Schedule")), /Daily at 03:00.*23:00 UTC · 03:00 your time/);
  assert.match(await text(part(page, "Runs")), /Failed .*4\.2s Success/, "the newest first");
  assert.equal(await part(page, "Runs").getByRole("listitem").count(), 12);
  const colour = (at) => at.evaluate((e) => getComputedStyle(e).backgroundColor);
  const [shown, other] = [0, 1].map((n) => part(page, "Runs").getByRole("listitem").nth(n));
  assert.notEqual(await colour(shown), await colour(other), "the run that is shown is marked");
  await settled(page);
  await panel(page).getByText("Details", { exact: true }).click();
  await panel(page).getByText(/^12 runs: 11 completed, 1 failed/).waitFor();
  await expectNotClipped(page);
  if (phone) await expectTargets(page, { scope: ".dodd-panel", allow: ".dodd-row" });
  await expectAccessible(page);
  // Both links lead to a page that knows the filter.
  await panel(page).getByRole("link", { name: "Reports from this job" }).click();
  await eventually(() => assert.match(page.url(), /\/library\?type=report&job=content-review$/));
  await page.goBack();
  await panel(page).getByRole("link", { name: "In the feed" }).waitFor();
  await settled(page);
  await panel(page).getByRole("link", { name: "In the feed" }).click();
  await eventually(() => assert.match(page.url(), /\/activity\?type=job&q=content-review$/));
  await page.getByText(/content-review (ran|failed)/).first().waitFor();
});

// Every minute the page is read again. What is typed stays, and so do the focus and the place on the page; also when the filter
// changes, the window gets another width, and the job itself goes away.
flow("jobs.typed", desktop, async ({ page, go }) => {
  await page.clock.install();
  const file = path.dirname(definition(ws, "lessons-digest"));
  const away = path.join(root, "lessons-digest");
  try {
    await go(atNoon("?job=lessons-digest"));
    await note(page).fill("Half a senten");
    const top = () => page.locator(".page-container").evaluate((e) => e.scrollTop);
    const at = await top();
    runs.run("lessons-digest", 0, "failed");
    await minute(page);
    await row(page, "lessons-digest").getByText("Failed", { exact: true }).waitFor();
    await part(page, "Needs attention").getByText("The last run failed: exit 1: the lesson index is locked").waitFor();
    assert.deepEqual([await note(page).inputValue(), await note(page).evaluate((e) => e === document.activeElement), await top()], ["Half a senten", true, at], "a newer run takes neither the text nor the focus, and moves nothing");
    for (const width of [1200, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await note(page).inputValue(), "Half a senten", `at ${width}px`);
    }
    await page.getByRole("searchbox", { name: "Search jobs" }).fill("backup");
    await eventually(async () => assert.equal((await expectCount(page))[0], 1));
    assert.equal(await note(page).inputValue(), "Half a senten", "after a search that hides its row");

    fs.renameSync(file, away);
    await minute(page);
    await panel(page).getByText("This job is no longer in the workspace. What you see is from before.").waitFor();
    assert.equal(await note(page).inputValue(), "Half a senten");
    await panel(page).getByText("Its state can't be read now.").first().waitFor();
    fs.renameSync(away, file);
    await minute(page);
    await eventually(async () => assert.equal(await panel(page).getByText("no longer in the workspace").count(), 0));
    assert.equal(await note(page).inputValue(), "Half a senten");
    await page.reload();
    await eventually(async () => assert.equal(await note(page).inputValue(), "Half a senten", "after a reload"));
    await afterWrite(page, noon.base, () => button(page, "Save").press("Enter"));
    assert.match(fs.readFileSync(configFile(ws), "utf8"), /note: "?Half a senten/);
  } finally {
    if (fs.existsSync(away)) fs.renameSync(away, file);
    runs.run("lessons-digest", 0);
    reset();
  }
});

// What is typed belongs to its job: a note stays in this browser, while another job is open, while the state can't be read and when it can't be
// saved; a schedule asks before it is lost. With keys: the clock of the page runs ahead of the presses of a mouse here.
flow("jobs.drafts", desktop, async ({ page, go }) => {
  await page.clock.install();
  let blind = false;
  const see = () => { if (blind) runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state"); blind = false; };
  const kept = async (why) => eventually(async () => assert.equal(await note(page).inputValue(), "After the holidays", why));
  try {
    await go(atNoon("?job=weekly-review"));
    await note(page).fill("After the holidays");
    await row(page, "session-index").click();
    await heading(page).filter({ hasText: "session-index" }).waitFor();
    assert.equal(await note(page).inputValue(), "", "the other job has none");
    await openRow(page, "weekly-review"); // with a key: a second press of the mouse can land at the same place and count as a double click
    await kept("after another job was open");

    runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away");
    blind = true;
    await minute(page);
    await panel(page).getByText("Some of this job can't be read").waitFor();
    await kept("while the state can't be read");
    assert.match(await text(part(page, "Schedule")), /Mondays at 08:00/, "what was read before stays");
    assert.equal(await panel(page).getByRole("switch").getAttribute("aria-disabled"), "true", "and nothing is decided from it");
    see();
    await minute(page);
    await panel(page).getByText("Some of this job can't be read").waitFor({ state: "detached" });

    await page.context().setOffline(true);
    await button(page, "Save").press("Enter");
    await panel(page).getByText(/Could not save.*Dodd isn't answering/).waitFor();
    await page.context().setOffline(false);
    await kept("after a save that failed");
    // Somebody else wrote one meanwhile: it is not replaced unseen.
    fs.writeFileSync(configFile(ws), `${config}jobs:\n  weekly-review: { note: From the other window }\n`);
    await minute(page);
    await panel(page).getByText("The note is now “From the other window”").waitFor();
    const theirs = panel(page).locator("pre").getByText("From the other window");
    assert.deepEqual([await theirs.isVisible(), await button(page, "Discard mine").isVisible()], [true, true]);
    await keepMine(panel(page).getByRole("group", { name: "Save changes" }));
    await panel(page).getByText("Saving replaces the note “From the other window”").waitFor();
    assert.equal(await theirs.isVisible(), true, "it stays in view until one is saved");
    await kept("after the choice");
    await afterWrite(page, noon.base, () => button(page, "Save").press("Enter"));
    await eventually(() => assert.match(fs.readFileSync(configFile(ws), "utf8"), /note: "?After the holidays/));

    // The file that holds the switch, the schedule and the note is damaged for a while: what was read before stays, and so does what is typed.
    const settings = fs.readFileSync(configFile(ws), "utf8");
    await row(page, "Release Check").click();
    await heading(page).filter({ hasText: "Release Check" }).waitFor();
    await note(page).fill("After the holidays");
    fs.writeFileSync(configFile(ws), "jobs: [\n  broken: {");
    await minute(page);
    await panel(page).getByText("Some of this job can't be read").waitFor();
    await kept("while the settings can't be used");
    assert.deepEqual([await panel(page).getByText("The note is now").count(), await panel(page).getByRole("switch").getAttribute("aria-disabled")], [0, "true"]);
    fs.writeFileSync(configFile(ws), settings);
    await minute(page);
    await panel(page).getByText("Some of this job can't be read").waitFor({ state: "detached" });
    await kept("when they can be read again");
    await button(page, "Discard").press("Enter");

    // A schedule.
    const cron = panel(page).getByRole("textbox", { name: "Cron expression" });
    const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
    await openRow(page, "session-index");
    await panel(page).getByRole("button", { name: "Edit the schedule of session-index" }).press("Enter");
    await row(page, "weekly-review").click();
    await heading(page).filter({ hasText: "weekly-review" }).waitFor();
    assert.equal(await asks.count(), 0, "open and not changed: nothing would be lost");
    await settled(page); // a second press at the same place would count as a double click
    await openRow(page, "session-index");
    await panel(page).getByRole("button", { name: "Edit the schedule of session-index" }).press("Enter");
    await cron.fill("*/20 * * * *");
    await row(page, "weekly-review").click();
    await asks.getByRole("button", { name: "Discard changes" }).waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual([query(page), await cron.inputValue()], ["?job=session-index", "*/20 * * * *"]);
    // Also before the page itself is left: by a link of the rail, and by closing or reloading the window.
    await page.getByRole("link", { name: "Projects", exact: true }).first().click();
    await asks.getByText("Not saved: schedule of “session-index”.").waitFor();
    await page.keyboard.press("Escape");
    await asks.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))), false, "the browser asks");
    assert.deepEqual([new URL(page.url()).pathname, query(page), await cron.inputValue()], ["/system", "?job=session-index", "*/20 * * * *"]);
    await page.context().setOffline(true);
    await part(page, "Schedule").getByRole("button", { name: "Save", exact: true }).press("Enter");
    await part(page, "Schedule").getByText("Dodd isn't answering.").waitFor();
    await page.context().setOffline(false);
    assert.equal(await cron.inputValue(), "*/20 * * * *", "after a save that failed");
    await part(page, "Schedule").getByRole("button", { name: "Cancel" }).press("Enter");
    assert.match(await text(part(page, "Schedule")), /Every 15 min/);
  } finally {
    see();
    reset();
  }
});

// "Discard changes", and then the schedule is changed once more while Dodd isn't answering: no page comes over it.
flow("jobs.schedule-after-discard", desktop, async ({ page, go }) => {
  reset();
  await go(url());
  await openRow(page, "weekly-review");
  const schedule = part(page, "Schedule");
  await schedule.getByRole("button", { name: "Edit the schedule of weekly-review" }).press("Enter");
  await settled(page); // the press right after it is refused
  await schedule.getByRole("button", { name: "Tuesday" }).click();
  assert.equal(await schedule.getByRole("button", { name: "Tuesday" }).getAttribute("aria-pressed"), "true");
  await page.waitForLoadState("networkidle");
  await page.context().setOffline(true);
  await page.getByRole("link", { name: "Providers", exact: true }).first().click();
  await page.getByRole("alertdialog", { name: "Leave without saving?" }).getByRole("button", { name: "Discard changes" }).click();
  const message = page.locator(".dodd-toasts").getByText("Dodd isn't answering.");
  await message.waitFor();
  await schedule.getByRole("button", { name: "Wednesday" }).click();
  await page.context().setOffline(false);
  await message.waitFor({ state: "detached" });
  await page.waitForTimeout(1000); // the other page would have come by then
  assert.deepEqual([new URL(page.url()).pathname, query(page)], ["/system", "?job=weekly-review"]);
  assert.equal(await schedule.getByRole("button", { name: "Wednesday" }).getAttribute("aria-pressed"), "true");
});

// Next answers a refresh that fails, or that another build answers, by loading the whole page anew. The one of every minute must not cause that.
flow("jobs.lost", desktop, async ({ page, go }) => {
  await page.clock.install();
  const at = atNoon("?job=weekly-review");
  await go(at);
  await note(page).fill("Half a senten");
  await page.evaluate(() => { globalThis.same = true; });
  let refreshed = 0;
  page.on("request", (r) => { refreshed += r.url().includes("_rsc="); });
  const line = page.locator(".topbar");
  /** A minute passes, and what comes of it has had time to come. */
  const passes = async (event, is) => {
    const seen = page.waitForEvent(event, is);
    await page.clock.fastForward(61_000);
    await seen;
    await page.waitForTimeout(500);
  };
  const kept = async (why) => {
    assert.deepEqual([page.url(), await page.evaluate(() => globalThis.same), await note(page).inputValue(), await note(page).evaluate((e) => e === document.activeElement), refreshed], [at, true, "Half a senten", true, 0], why);
    assert.match(await line.innerText(), /Updated\s*\d+ min ago/, `${why}: the line grows old`);
  };
  const health = (r) => r.url().includes("/api/health");

  await page.context().setOffline(true);
  await passes("requestfailed", health);
  await kept("the connection is lost");
  await page.context().setOffline(false);

  await page.route(/api\/health|_rsc=/, (r) => r.fulfill({ status: 502, body: "Bad gateway" }), { times: 1 });
  await passes("response", (r) => r.status() === 502);
  await kept("one 502");

  await page.route(/api\/health/, (r) => r.fulfill({ json: { buildId: "a-newer-one", roles: { web: { dev: false } } } }), { times: 1 });
  await passes("response", health);
  await kept("a new build");

  runs.run("weekly-review", 0, "failed");
  await minute(page);
  await row(page, "weekly-review").getByText("Failed", { exact: true }).waitFor();
  runs.run("weekly-review", 0);
  assert.deepEqual([await page.evaluate(() => globalThis.same), await note(page).inputValue()], [true, "Half a senten"], "and then it is read again");
});

// What the scheduler does now, in words, and what that does to the rows. Before the actions: a run, and what Resume skips, make a job no longer late.
flow("jobs.scheduler", desktop, async ({ page, go }) => {
  const stop = writeLease(ws);
  try {
    runs.due("daily-brief", -300);
    runs.due("content-health", 30);
    runs.due("weekly-review", -300);
    await go(url());
    await links(page).first().waitFor();
    assert.equal(await alerts(page).count(), 0, "where all is well there is nothing to say");
    assert.match(await said(page, "daily-brief"), /Late/);
    assert.match(await said(page, "content-health"), /On.*Hourly.*in \d+ min/, "when it starts next");
    assert.match(await said(page, "Dodd Improve"), /Would run Mondays at 14:00$/, "one that is off has no next run");
    fs.writeFileSync(configFile(ws), `${config}jobs:\n  weekly-review: { timezone: Mars/Base }\n`);
    await go(url());
    await page.getByText("1 job is on, but the schedule can't be used: weekly-review").waitFor();
    assert.match(await said(page, "weekly-review"), /Not scheduled.*not scheduled/, "not only that it is late");
    await alerts(page).filter({ hasText: "the schedule can't be used" }).getByText("Details").click();
    await alerts(page).getByText(/Mars\/Base/).first().waitFor();
    reset();
    await go(url());
    await afterWrite(page, dashboard.base, async () => {
      await button(page, "Pause all jobs").press("Enter");
      await button(page, "Pause all").press("Enter");
    });
    await eventually(async () => assert.match(await said(page, "daily-brief"), /On.*paused/, "while all are paused, nothing was due to start it"));
    // The toolbar and the line beside the title wait for the same read as the rows, whoever gets it first.
    for (let i = 0; i < 5; i++) {
      await page.reload();
      await button(page, "Resume all jobs").waitFor();
      await page.locator(".topbar").getByText(/^Updated/).waitFor();
    }
    await afterWrite(page, dashboard.base, () => button(page, "Resume all jobs").press("Enter"));
    await eventually(async () => assert.match(await said(page, "content-health"), /On.*Hourly/));
    const missed = Number(/up: (\d+) jobs?/.exec(await alerts(page).filter({ hasText: "Resumed. Missed runs that will not be made up:" }).innerText())[1]);
    await page.getByText("Jobs with a missed run").click();
    assert.equal((await page.locator(".dodd-jobs-missed").innerText()).split(", ").length, missed);
  } finally {
    stop();
    runs.due("daily-brief", 600);
    runs.due("weekly-review", 600);
    reset();
  }
});

flow("jobs.actions", desktop, async ({ page, go }) => {
  const write = (press) => afterWrite(page, dashboard.base, press);
  try {
    await go(url("?job=backup-nightly"));
    await panel(page).getByRole("switch").waitFor();
    await settled(page);
    await write(() => panel(page).getByRole("switch").click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /Off.*Would run daily at 02:00/));
    await write(() => panel(page).getByRole("switch").click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /On.*Daily at 02:00/));

    await part(page, "Runs by itself").getByText(/On since \d+ \w+/).waitFor();

    // Another time of the day, and the default again. What came of it is said, too.
    const told = (name) => part(page, name).getByRole("status").last();
    const schedule = part(page, "Schedule");
    const edit = async () => { await schedule.getByRole("button", { name: "Edit the schedule of backup-nightly" }).click(); await settled(page); };
    await edit();
    assert.equal(await schedule.getByRole("button", { name: "Back to default" }).count(), 0, "it is the default");
    await schedule.getByRole("combobox", { name: "How often" }).click();
    await page.getByRole("option", { name: "Hourly" }).click();
    await write(() => schedule.getByRole("button", { name: "Save", exact: true }).click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /Hourly/));
    await schedule.getByText("Changed in this workspace. The default is “Daily at 02:00” (Asia/Yerevan).").waitFor();
    await told("Schedule").filter({ hasText: /^Saved\./ }).waitFor();
    await edit();
    await write(() => schedule.getByRole("button", { name: "Back to default" }).click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /Daily at 02:00/));
    await schedule.getByText("Changed in this workspace").waitFor({ state: "detached" });

    // A script runs at once, and two quick presses are one run, which is then shown.
    const had = runsOf("backup-nightly");
    await write(() => panel(page).getByRole("button", { name: "Run now" }).dblclick());
    await eventually(async () => assert.match(await text(shownRun(page)), /^Run of .*Started by hand · .*exit code 0.*done/), { timeout: 30_000 });
    assert.equal(runsOf("backup-nightly"), had + 1);
    await told("Runs by itself").filter({ hasText: "The run has ended well." }).waitFor();
    assert.match(query(page), /^\?job=backup-nightly&run=\d+$/, "its address is the run's");
    await eventually(async () => assert.equal(await part(page, "Runs").getByRole("listitem").count(), had + 1));

    // An agent spends tokens, so it asks first. The question goes with its job, and never answers for another one.
    const asked = [];
    await page.route("**/api/jobs/*/trigger", (route) => { asked.push(new URL(route.request().url()).pathname); return route.fulfill({ json: { job: "daily-brief", ran: false, run: null, result: null } }); });
    await openRow(page, "daily-brief");
    const run = part(page, "Runs by itself");
    await settled(page);
    await run.getByRole("button", { name: "Run now" }).click();
    await run.getByText("Run “daily-brief” now? Each run spends tokens.").waitFor();
    await eventually(async () => assert.equal(await focused(page), "Cancel"));
    await openRow(page, "weekly-review");
    assert.equal(await run.getByText("Run “daily-brief” now?").count(), 0);
    await openRow(page, "daily-brief");
    assert.deepEqual([await run.getByText("Run “daily-brief” now?").count(), asked], [0, []]);
    await settled(page);
    await run.getByRole("button", { name: "Run now" }).click();
    await settled(page);
    await run.getByRole("button", { name: "Run", exact: true }).click();
    await run.getByText("The job was not run. Another run is going, so nothing was started.").waitFor();
    assert.deepEqual(asked, ["/api/jobs/daily-brief/trigger"]);
    // The connection breaks, or something on the way gives up waiting: nobody knows whether it runs.
    for (const broken of [(route) => route.abort(), (route) => route.fulfill({ status: 524, contentType: "text/html", body: "<p>A timeout occurred</p>" })]) {
      await page.unroute("**/api/jobs/*/trigger");
      await page.route("**/api/jobs/*/trigger", broken);
      await settled(page);
      await run.getByRole("button", { name: "Run now" }).click();
      await settled(page);
      await run.getByRole("button", { name: "Run", exact: true }).click();
      await run.getByText("No answer came, so the job may be running.").waitFor();
      assert.equal(await run.getByText("was not run").count(), 0);
    }
    // Off asks nothing, on asks.
    await write(() => run.getByRole("switch").click());
    await eventually(async () => assert.match(await said(page, "daily-brief"), /Off/));
    await settled(page);
    await run.getByRole("switch").click();
    await run.getByText("Turn on “daily-brief”? Each run spends tokens.").waitFor();
    assert.equal(await run.getByRole("switch").isChecked(), false, "not before the answer");
    await settled(page);
    await write(() => run.getByRole("button", { name: "Turn on" }).click());
    await eventually(async () => assert.match(await said(page, "daily-brief"), /On.*Daily/));
    await settled(page);
    await whileFailing(page, "/api/jobs/daily-brief/enabled", async () => {
      await run.getByRole("switch").click();
      await run.getByText("Could not switch it. The file is locked").waitFor();
      assert.equal(await run.getByRole("switch").isChecked(), true, "it stays as it is");
    }, { writes: true });
    // One that another scheduler runs.
    await openRow(page, "cloud-digest");
    await run.getByText("Claude Cowork runs this job. Switch it and run it there.").waitFor();
    assert.deepEqual([await panel(page).getByRole("switch").count(), await panel(page).getByRole("button", { name: "Run now" }).count()], [0, 0]);
    await panel(page).getByText("Its runs are not recorded here.").waitFor();
    // Closing reads the page again. That reading ends before the connection does, further down: one that is cut off loads the page anew.
    const closed = page.waitForRequest(readsPage(page));
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await (await (await closed).response()).finished();

    // Pause all jobs asks first, Resume does not; a change without an answer says so and can be made again.
    await button(page, "Pause all jobs").press("Enter");
    await page.getByText("Pause all jobs? 14 jobs will not start until you resume them. Runs that fall due until then are not made up for. 1 job that runs elsewhere goes on.").waitFor();
    await eventually(async () => assert.equal(await focused(page), "Cancel"));
    await page.keyboard.press("Escape");
    await eventually(async () => assert.match(await focused(page), /^Pause all jobs/, "back to the button"));
    // Only the write gets no answer. With the whole page offline, a reading of the page in that time loads the browser's offline page instead.
    const unanswered = (route) => (route.request().method() === "POST" ? route.abort() : route.fallback());
    await page.route("**/api/jobs/pause", unanswered);
    await button(page, "Pause all jobs").press("Enter");
    await button(page, "Pause all").press("Enter");
    await page.getByText("The jobs could not be paused. Dodd isn't answering.").waitFor();
    await page.unroute("**/api/jobs/pause", unanswered);
    await button(page, "Pause all jobs").press("Enter");
    await write(() => button(page, "Pause all").press("Enter"));
    await page.getByText("All jobs are paused. What falls due is skipped").waitFor();
    await eventually(async () => assert.match(await focused(page), /^Resume all jobs/, "the focus stays on the button, which has another name now"));
    await expectAccessible(page);
    await write(() => button(page, "Resume all jobs").press("Enter"));
    await eventually(async () => assert.equal(await page.getByText("All jobs are paused.").count(), 0));
    await eventually(async () => assert.match(await focused(page), /^Pause all jobs/));
  } finally {
    reset();
  }
});

// The question before a pause ends with its button. It does not come back by itself when the file that took the button away is correct again.
flow("jobs.question", desktop, async ({ page, go }) => {
  await page.clock.install();
  const settings = fs.readFileSync(configFile(ws), "utf8");
  const question = page.getByText("Pause all jobs? ");
  try {
    await go(atNoon());
    await button(page, "Pause all jobs").press("Enter");
    await question.waitFor();
    await minute(page);
    await settled(page);
    assert.equal(await question.count(), 1, "a new reading alone leaves it open");
    fs.writeFileSync(configFile(ws), "jobs: [\n  broken: {");
    await minute(page);
    await alerts(page).filter({ hasText: "the jobs can't be paused or run by hand. Correct the file." }).waitFor();
    assert.equal(await question.count(), 0);
    fs.writeFileSync(configFile(ws), settings);
    await minute(page);
    await button(page, "Pause all jobs").waitFor();
    await settled(page);
    assert.equal(await question.count(), 0, "nobody pressed again");
    await button(page, "Pause all jobs").press("Enter");
    await question.waitFor();
  } finally {
    fs.writeFileSync(configFile(ws), settings);
  }
});

// What can't be read is named and the rest stays. A definition, the history of runs, then the folder of the jobs itself.
flow("jobs.unreadable", desktop, async ({ page, go }) => {
  const file = definition(ws, "lessons-digest");
  const good = fs.readFileSync(file, "utf8");
  const retry = () => button(page, "Retry").press("Enter");
  let blind = false;
  runs.run("content-review", 0, "failed"); // Resume, in the tests before, records what it skipped as the latest run
  try {
    fs.writeFileSync(file, good.replace("runner: node", "runner: nobody"));
    await go(url());
    await page.getByText("1 job can't be read: lessons-digest").waitFor();
    assert.deepEqual(await expectCount(page), [18, 18]);
    assert.match(await said(page, "lessons-digest"), /Can't be read/);
    await alerts(page).filter({ hasText: "1 job can't be read" }).getByText("Details").click();
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
    await expectAccessible(page);
    // Its panel says why, and still has its runs.
    await openRow(page, "lessons-digest");
    await part(page, "Needs attention").getByText("The definition of this job can't be used. Correct its file, then start Dodd again. Until its file is correct it does not start by itself.").waitFor();
    await part(page, "Schedule").getByText("Next run: not scheduled").waitFor();
    await part(page, "Runs by itself").getByText("while its definition can't be used").waitFor();
    assert.equal(await panel(page).getByRole("switch").count(), 0);
    await shownRun(page).getByText("This run kept no log.").waitFor();
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    // A closed panel lets the page read itself again: with a repaired file the notice could go before Retry is pressed. A page just opened doesn't.
    await go(url());
    await page.getByText("1 job can't be read: lessons-digest").waitFor();
    fs.writeFileSync(file, good);
    await retry();
    await eventually(async () => assert.equal(await page.getByText("can't be read").count(), 0));

    runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away");
    blind = true;
    await go(url());
    await page.getByText("Some of this page can't be read: Job states and runs").waitFor();
    assert.deepEqual(await expectCount(page), [18, 18], "the jobs stay");
    assert.match(await said(page, "content-review"), /Agent · claude spends tokens Checks lessons, links and stale content State unknown Schedule unknown Runs unavailable/, "what its definition says stays");
    assert.equal(await page.getByRole("heading", { name: /^Knowledge/ }).count(), 1, "and so do the groups");
    await page.getByText("The scheduler is off: no job starts by itself.").waitFor();
    assert.equal(await page.getByRole("button", { name: /(Pause|Resume) all jobs/ }).count(), 0, "nobody knows which of them it would be");
    runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state");
    blind = false;
    await retry();
    await eventually(async () => assert.match(await said(page, "content-review"), /Failed/));

    // Its switch, schedule and note stand in dodd.config.yaml. While that can't be used, no default takes their place, also on a phone, where the list with its alert is not in sight.
    const settings = fs.readFileSync(configFile(ws), "utf8");
    fs.writeFileSync(configFile(ws), "jobs: [\n  broken: {");
    await page.setViewportSize({ width: 390, height: 844 });
    await go(url("?job=release-check"));
    await panel(page).getByText("Some of this job can't be read").waitFor();
    await settled(page);
    await panel(page).locator(".dodd-alert").getByText("Details").click();
    await panel(page).getByText("the switch, the schedule and the note of this job are not known").waitFor();
    await part(page, "Runs by itself").getByText("Whether it is on is not known now.").waitFor();
    assert.deepEqual([await panel(page).getByRole("switch").count(), await note(page).count(), await part(page, "Schedule").count()], [0, 0, 0]);
    assert.equal(await panel(page).getByRole("button", { name: "Run now" }).getAttribute("aria-disabled"), "true");
    await expectAccessible(page);
    fs.writeFileSync(configFile(ws), settings);
    await retry();
    await panel(page).getByRole("switch").waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    // The list says the same as the job: nothing can be paused or run by hand.
    fs.writeFileSync(configFile(ws), "jobs: [\n  broken: {");
    await go(url());
    await alerts(page).filter({ hasText: "no switch can be changed, and the jobs can't be paused or run by hand. Correct the file." }).waitFor();
    assert.deepEqual([await page.getByRole("button", { name: /(Pause|Resume) all jobs/ }).count(), await page.getByText("Run now still works").count()], [0, 0]);
    fs.writeFileSync(configFile(ws), settings);
    await go(url());
    await button(page, "Pause all jobs").waitFor();

    // A definition that was edited while Dodd runs: the row and the panel say what holds now, and what to do.
    fs.writeFileSync(file, good.replace('cron: "30 6 * * *"', 'cron: "0 5 * * *"'));
    await go(url("?job=lessons-digest"));
    assert.match(await said(page, "lessons-digest"), /Restart needed.*Daily at 06:30/);
    await part(page, "Needs attention").getByText("Restart needed. The definition of this job was changed, and that takes effect only after Dodd is started again.").waitFor();
    assert.match(await text(part(page, "Schedule")), /Daily at 06:30/);
  } finally {
    reset();
    fs.writeFileSync(file, good);
    if (blind) runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state");
  }
});

// "Retry" with a finger, ten times (P27): it fails, says so and is there for the next press; then it works, and the list has the focus.
flow("jobs.retry", { server: "empty", kinds: ["phone"], timeout: 180_000 }, async ({ page, go }) => {
  const modules = modulesOf(ws, "studio-tools");
  const away = path.join(root, "modules");
  const breakIt = () => { fs.renameSync(modules, away); fs.writeFileSync(modules, ""); };
  const mend = () => { fs.rmSync(modules); fs.renameSync(away, modules); };
  /** One press and the read it asks for. A press within half a second after the button is back counts as the second one of a double tap. */
  const again = async () => {
    await page.waitForTimeout(550);
    const read = page.waitForResponse((r) => r.url().includes("_rsc="));
    await button(page, "Retry").tap();
    await (await read).finished();
  };
  try {
    for (let round = 1; round <= 10; round++) {
      breakIt();
      await go(url());
      const alert = alerts(page).filter({ hasText: "Jobs can't be read" });
      await alert.waitFor();
      assert.deepEqual([await count(page), await page.locator(".dodd-empty").count()], ["Count unavailable", 0], "a failed read is no empty list");
      await again();
      await button(page, "Retry").waitFor();
      assert.equal(await alert.count(), 1, `round ${round}: it failed again and says so`);
      mend();
      await again();
      await links(page).first().waitFor();
      assert.deepEqual([await expectCount(page), await alert.count()], [[18, 18], 0], `round ${round}`);
      await eventually(async () => assert.equal(await focused(page), "Jobs", "focus goes on to the list"));
    }
  } finally {
    if (fs.existsSync(away)) mend();
  }
});

flow("jobs.widths", desktop, async ({ page, go }) => {
  await go(url());
  await expectWidths(page);
  // One that is off has no next run. Its runs stand under those of the others all the same.
  await page.setViewportSize({ width: 1024, height: 900 });
  const starts = await page.locator(".dodd-job .dodd-run-dots").evaluateAll((all) => [...new Set(all.map((e) => Math.round(e.closest("[data-part='cell']").getBoundingClientRect().left)))]);
  assert.equal(starts.length, 1, `the runs begin at ${starts.join(", ")} px`);
  await go(url("?job=content-review"));
  for (const width of [1280, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    await expectNotClipped(page);
    const box = await page.evaluate(() => {
      const [list, side] = ["list", "panel"].map((part) => document.querySelector(`.dodd-page > [data-part='${part}']`).getBoundingClientRect());
      return { apart: side.left - list.right, end: innerWidth - side.right, over: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(box.apart >= 0 && Math.abs(box.end) < 1 && box.over < 1, `at ${width}px: ${JSON.stringify(box)}`);
  }
});

// The Feed links to one run of a job. It opens with its log, also when newer runs have pushed it out of the history.
flow("jobs.run", { server: "empty", timeout: 120_000 }, async ({ page, phone, go }) => {
  await page.clock.install();
  const logs = path.join(ws, ".dodd", "jobs");
  const logged = (words, status = "success") => { const logPath = path.join(logs, `made-up-${Math.random().toString(36).slice(2)}.log`); fs.writeFileSync(logPath, words); return { id: runs.run("content-health", 0, status, { logPath }), logPath }; };
  // Longer than its box, and with a line that is wider than a phone: it scrolls, and the page around it stays.
  const { id: old, logPath } = logged(`${Array.from({ length: 40 }, (_, i) => `Reading document ${i + 1}`).join("\n")}\n${"path/without/a/space/".repeat(40)}\nThe index is locked by another process\n`, "failed");
  for (let i = 0; i < 21; i++) runs.run("content-health", 0);
  const run = shownRun(page);
  const lines = run.locator("[data-part='lines']");
  await go(atNoon(`?job=content-health&run=${old}`));
  await lines.getByText("The index is locked by another process").waitFor();
  assert.match(await text(run), /^Run of .*Started by its schedule · 4\.2s · exit code 1.*exit 1: the lesson index is locked.*Failed.*Copy whole log/);
  assert.equal(await panel(page).locator(`[data-run="${old}"]`).count(), 0, "the last 20 no longer have it");
  await eventually(async () => assert.deepEqual(await lines.evaluate((e) => [e.tabIndex, e.scrollHeight > e.clientHeight, e.clientHeight < innerHeight]), [0, true, true], "the keyboard can scroll it"));
  await expectNotClipped(page);
  const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main, .dodd-panel")].map((e) => e.scrollWidth - e.clientWidth)));
  assert.ok(wide < 1, `a long line moves the page by ${wide}px`);
  await expectAccessible(page);

  // From run to run, and with Back to the job, then to the list.
  await go(atNoon());
  await openRow(page, "content-health");
  const newest = (await part(page, "Runs").locator("[data-run]").first().getAttribute("data-run"));
  await run.getByText("This run kept no log.").waitFor();
  assert.equal(query(page), "?job=content-health", "the newest one needs no address");
  const others = part(page, "Runs").locator("[data-run]");
  await others.nth(3).press("Enter");
  const third = await others.nth(3).getAttribute("data-run");
  await eventually(async () => assert.deepEqual([query(page), await page.evaluate(() => document.activeElement.getAttribute("data-part"))], [`?job=content-health&run=${third}`, "run"], "the focus is on the run"));
  await others.nth(5).press("Enter");
  await eventually(async () => assert.notEqual(query(page), `?job=content-health&run=${third}`));
  const fifth = await others.nth(5).getAttribute("data-run");
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.getAttribute("data-part")), "run"));
  await page.goBack();
  await eventually(async () => assert.deepEqual([query(page), await page.evaluate(() => document.activeElement.getAttribute("data-run"))], ["?job=content-health", fifth], "Back leads to the job, and to the row of the run"));
  assert.notEqual(newest, fifth);
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  await eventually(() => assert.equal(query(page), ""));
  // Closing leads to the list in one step, also from a run.
  await openRow(page, "content-health");
  await others.nth(2).press("Enter");
  await eventually(() => assert.match(query(page), /&run=/));
  await settled(page);
  if (phone) await page.locator(".topbar [data-part='back']").tap();
  else await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.deepEqual([query(page), await focused(page)], ["", "content-health"]));

  // The run belongs to this job: another one takes it out of the address.
  if (!phone) {
    await go(atNoon(`?job=content-health&run=${old}`));
    await openRow(page, "session-index");
    await eventually(() => assert.equal(query(page), "?job=session-index"));
  }
  for (const [job, id] of [["content-health", 999999], ["content-health", "1e1"], ["session-index", old]]) {
    await go(atNoon(`?job=${job}&run=${id}`));
    await run.getByText(`There is no run ${id} of ${job}.`).waitFor();
    assert.equal(await run.getByRole("button", { name: "Retry" }).count(), 0, "it will not be there the next time");
  }

  // No answer: Retry stands beside the words, and the focus goes to the run once it is there, or once nothing is left to try.
  const reading = /\/api\/jobs\/content-health\/log/;
  const focus = () => eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.getAttribute("data-part")), "run"));
  await page.route(reading, (route) => route.abort());
  await go(atNoon(`?job=content-health&run=${old}`));
  await run.getByText("The run can't be read. Dodd isn't answering.").waitFor();
  await page.unroute(reading);
  await run.getByRole("button", { name: "Retry" }).press("Enter");
  await run.getByText("The index is locked by another process").waitFor();
  await focus();
  await page.route(reading, (route) => route.abort());
  await go(atNoon(`?job=content-health&run=${old}`));
  await run.getByRole("button", { name: "Retry" }).waitFor();
  await page.unroute(reading);
  await page.route(reading, (route) => route.fulfill({ status: 404, json: { error: `There is no run ${old} of content-health.` } }));
  await run.getByRole("button", { name: "Retry" }).press("Enter");
  await run.getByText(`There is no run ${old} of content-health.`).waitFor();
  await focus();
  await page.unroute(reading);

  // The file of a log that is gone, one that can't be read, and one too long to be shown as a whole.
  fs.rmSync(logPath);
  await go(atNoon(`?job=content-health&run=${old}`));
  await run.getByText("The file of this log is not there any more.").waitFor();
  fs.mkdirSync(logPath);
  await go(atNoon(`?job=content-health&run=${old}`));
  await run.getByText("The file of this log can't be read.").waitFor();
  await run.getByRole("button", { name: "Retry" }).waitFor();
  const long = logged(`${"A line of the log that says nothing much, many times.\n".repeat(170_000)}The last line\n`);
  await go(atNoon(`?job=content-health&run=${long.id}`));
  await lines.getByText("The last line", { exact: true }).waitFor();
  await run.getByText("This log is longer than 8 MB, so only its end is shown.").waitFor();
  assert.deepEqual([await run.getByRole("button", { name: "Copy whole log" }).count(), await run.getByRole("button", { name: /Copy path/ }).count()], [0, 1]);
  fs.rmSync(long.logPath);
  const oneLine = logged(`${"No break in all of this. ".repeat(360_000)}\n`);
  await go(atNoon(`?job=content-health&run=${oneLine.id}`));
  await run.getByText("This log is longer than 8 MB, so only its end is shown.").waitFor();
  assert.match(await text(lines), /No break in all of this/, "a last line longer than the end that is read");
  fs.rmSync(oneLine.logPath);

  // One that is still going has no log yet, and is read again when it has ended. What is there stays when a later reading fails.
  const going = logged("It is done\n");
  runs.raw.prepare("UPDATE job_runs SET status = 'running', ended_at = NULL WHERE id = ?").run(going.id);
  await go(atNoon(`?job=content-health&run=${going.id}`));
  await run.getByText("The log comes when the run has ended.").waitFor();
  runs.raw.prepare("UPDATE job_runs SET status = 'success', ended_at = started_at WHERE id = ?").run(going.id);
  await page.route(reading, (route) => route.abort());
  await minute(page);
  await run.getByText("The log can't be read. Dodd isn't answering.").waitFor();
  assert.match(await text(run), /^Run of /, "the run stays");
  await page.unroute(reading);
  await run.getByRole("button", { name: "Retry" }).press("Enter");
  await lines.getByText("It is done").waitFor();
});
