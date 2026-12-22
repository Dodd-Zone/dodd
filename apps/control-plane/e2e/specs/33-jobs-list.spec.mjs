// The Jobs list on the page kit (what every list does is spec 27), over a workspace of its own whose jobs and runs change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { configFile, definition, modulesOf, openRuns, writeJobs, writeLease, writeRuns, ZONE } from "../fixtures/jobs.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-jobs-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
let runs;
let config;
before(async () => {
  writeJobs(ws);
  writeRuns(ws);
  runs = openRuns(ws);
  config = fs.readFileSync(configFile(ws), "utf8");
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", TZ: ZONE, ...homes } }) });
});
after(() => {
  runs?.close();
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
/** What the owner has set in dodd.config.yaml is as before. */
const reset = () => fs.writeFileSync(configFile(ws), config);
const url = (query = "") => `${dashboard.base}/system${query}`;
const query = (page) => new URL(page.url()).search;
const row = (page, name) => rows(page).filter({ has: page.getByRole("link", { name, exact: true }) });
const said = async (page, name) => (await row(page, name).innerText()).replace(/\s+/g, " ").trim();
const panel = (page) => page.locator(".rg-inspector");
const note = (page) => panel(page).getByRole("textbox");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const alerts = (page) => page.locator(".dodd-page .dodd-alert");
/** The page is read again as its own clock does it: 61 s pass at once. */
const minute = async (page) => {
  const read = page.waitForResponse((r) => r.url().includes("_rsc="));
  await page.clock.fastForward(61_000);
  await (await read).finished();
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
  assert.match(await said(page, "Maintenance Review"), /Degraded.*Monthly on the 1st at 13:30/);
  assert.match(await said(page, "Dodd Improve"), /Off.*Would run Mondays at 14:00/);
  assert.match(await said(page, "cloud-digest"), /Runs elsewhere/);
  assert.match(await row(page, "content-review").getByRole("img", { name: /last 10 runs/i }).getAttribute("aria-label"), /ok, failed$/);
  // No scheduler starts these jobs, and the page says what that means.
  await page.getByText("The scheduler is off: 14 jobs are on and will not start by themselves.").waitFor();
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
  if (phone) {
    const box = await panel(page).boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 844], "the job takes the whole screen");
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
  await button(page, "Filters").click();
  await page.getByRole("radio", { name: "Failing", exact: true }).check();
  await eventually(() => assert.equal(query(page), "?status=failing"));
  assert.deepEqual(await expectCount(page), [1, 18]);
});

flow("jobs.address", desktop, async ({ page, go }) => {
  const shown = [
    ["?status=failing", 1], ["?status=on", 14], ["?status=off", 3], ["?status=nonsense", 18], ["?source=core", 7], ["?runner=agent", 5], ["?runner=script", 13], ["?q=digest", 2], ["?q=lesson+intake", 1], ["?q=knowledge&status=on", 4],
  ];
  for (const [q, n] of shown) {
    await go(url(q));
    assert.deepEqual(await expectCount(page), [n, 18], q);
  }
  // Addresses from before this page: the same place, in one step.
  const old = [
    ["/pulse", ""], ["/pulse?job=content-review", "?job=content-review"], ["/system?tab=jobs", ""], ["/system?jstate=attention", "?status=failing"], ["/system?jstate=off&jrunner=claude", "?status=off&runner=agent"],
    ["/system?jq=digest&jcat=Knowledge&jgroup=source", "?q=digest"],
  ];
  for (const [from, to] of old) {
    await go(dashboard.base + from);
    await eventually(() => assert.equal(page.url(), url(to), from));
  }
  await go(`${dashboard.base}/system?tab=activity&days=30`);
  await page.waitForURL("**/activity?days=30");

  await go("about:blank");
  await go(url());
  await page.getByRole("button", { name: /^Status/ }).click();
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

// Every minute the page is read again. What is typed stays, and so do the focus and the place on the page; also when the filter
// changes, the window gets another width, and the job itself goes away.
flow("jobs.typed", desktop, async ({ page, go }) => {
  await page.clock.install();
  const file = path.dirname(definition(ws, "lessons-digest"));
  const away = path.join(root, "lessons-digest");
  try {
    await go(url("?job=lessons-digest"));
    await note(page).fill("Half a senten");
    const top = () => page.locator(".page-container").evaluate((e) => e.scrollTop);
    const at = await top();
    runs.run("lessons-digest", 0, "failed");
    await minute(page);
    await row(page, "lessons-digest").getByText("Failed", { exact: true }).waitFor();
    assert.deepEqual([await note(page).inputValue(), await note(page).evaluate((e) => e === document.activeElement), await top()], ["Half a senten", true, at], "a newer run takes neither the text nor the focus, and moves nothing");
    for (const width of [1200, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await note(page).inputValue(), "Half a senten", `at ${width}px`);
    }
    await page.getByRole("searchbox", { name: "Search jobs" }).fill("backup");
    await eventually(async () => assert.equal((await expectCount(page))[0], 1));
    assert.equal(await note(page).inputValue(), "Half a senten", "after a search that hides its row");
    await eventually(() => assert.match(fs.readFileSync(configFile(ws), "utf8"), /note: "?Half a senten/, "leaving the field has kept it"));

    await note(page).fill("Half a sentence more");
    fs.renameSync(file, away);
    await minute(page);
    await panel(page).getByText("This job is no longer in the workspace. What you typed is still here.").waitFor();
    assert.equal(await note(page).inputValue(), "Half a sentence more");
    fs.renameSync(away, file);
    await minute(page);
    await eventually(async () => assert.equal(await panel(page).getByText("no longer in the workspace").count(), 0));
    assert.equal(await note(page).inputValue(), "Half a sentence more");
  } finally {
    if (fs.existsSync(away)) fs.renameSync(away, file);
    runs.run("lessons-digest", 0);
    reset();
  }
});

// What the scheduler does now, in words, and what that does to the rows. Before the actions: a run, and what Resume skips, make a job no longer late.
flow("jobs.scheduler", desktop, async ({ page, go }) => {
  const stop = writeLease(ws);
  try {
    runs.due("daily-brief", -300);
    runs.due("content-health", 30);
    await go(url());
    await page.getByText("Another process of Dodd starts the jobs").waitFor();
    assert.equal(await page.getByText("The scheduler is off").count(), 0);
    assert.match(await said(page, "daily-brief"), /Late/);
    assert.match(await said(page, "content-health"), /On.*Hourly.*in \d+ min/, "when it starts next");
    assert.match(await said(page, "Dodd Improve"), /Would run Mondays at 14:00$/, "one that is off has no next run");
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
  } finally {
    stop();
    runs.due("daily-brief", 600);
    reset();
  }
});

flow("jobs.actions", desktop, async ({ page, go }) => {
  const write = (press) => afterWrite(page, dashboard.base, press);
  try {
    await go(url("?job=backup-nightly"));
    await write(() => panel(page).getByRole("switch").click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /Off.*Would run daily at 02:00/));
    await write(() => panel(page).getByRole("switch").click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /On.*Daily at 02:00/));

    // Another time of the day, and the default again.
    await panel(page).getByRole("button", { name: "Change schedule" }).click();
    await panel(page).getByRole("button", { name: /^How often/ }).click();
    await page.getByRole("option", { name: "Every hour" }).click();
    await write(() => panel(page).getByRole("button", { name: "Save schedule" }).click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /Hourly/));
    await panel(page).getByRole("button", { name: "Change schedule" }).click();
    await write(() => panel(page).getByRole("button", { name: "Use the default" }).click());
    await eventually(async () => assert.match(await said(page, "backup-nightly"), /Daily at 02:00/));

    // A script runs at once; an agent spends tokens, so it asks first.
    await write(() => panel(page).getByRole("button", { name: "Run now" }).click());
    await eventually(async () => assert.match((await panel(page).innerText()).replace(/\s+/g, " "), /LAST RUN success[^·]*· manual/i), { timeout: 30_000 });
    await row(page, "daily-brief").click();
    await panel(page).getByRole("button", { name: "Run now" }).click();
    await page.getByRole("alertdialog", { name: "Confirm Run now" }).getByText("Run now spends tokens.").waitFor();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });

    // Pause all jobs asks first, Resume does not; a change without an answer says so and can be made again.
    await button(page, "Pause all jobs").press("Enter");
    await page.getByText("Pause all jobs? 14 jobs will not start until you resume them.").waitFor();
    await eventually(async () => assert.equal(await focused(page), "Cancel"));
    await page.keyboard.press("Escape");
    await eventually(async () => assert.equal(await focused(page), "Pause all jobs", "back to the button"));
    await page.context().setOffline(true);
    await button(page, "Pause all jobs").press("Enter");
    await button(page, "Pause all").press("Enter");
    await page.getByText("The jobs could not be paused. The dashboard did not answer.").waitFor();
    await page.context().setOffline(false);
    await button(page, "Pause all jobs").press("Enter");
    await write(() => button(page, "Pause all").press("Enter"));
    await page.getByText("All jobs are paused. What falls due is skipped").waitFor();
    await expectAccessible(page);
    await write(() => button(page, "Resume all jobs").press("Enter"));
    await eventually(async () => assert.equal(await page.getByText("All jobs are paused.").count(), 0));
    await button(page, "Pause all jobs").waitFor();
  } finally {
    reset();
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
    await page.getByText("1 job could not be read: lessons-digest").waitFor();
    assert.deepEqual(await expectCount(page), [18, 18]);
    assert.match(await said(page, "lessons-digest"), /Can't be read/);
    await page.getByText("Details").click();
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
    await expectAccessible(page);
    fs.writeFileSync(file, good);
    await retry();
    await eventually(async () => assert.equal(await page.getByText("could not be read").count(), 0));

    runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away");
    blind = true;
    await go(url());
    await page.getByText("Some of this page could not be read: Run state").waitFor();
    assert.deepEqual(await expectCount(page), [18, 18], "the jobs stay");
    assert.match(await said(page, "content-review"), /State unknown Schedule unknown Runs unavailable/);
    await page.getByText("The scheduler is off: no job starts by itself.").waitFor();
    assert.equal(await page.getByRole("button", { name: /(Pause|Resume) all jobs/ }).count(), 0, "nobody knows which of them it would be");
    runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state");
    blind = false;
    await retry();
    await eventually(async () => assert.match(await said(page, "content-review"), /Failed/));
  } finally {
    fs.writeFileSync(file, good);
    if (blind) runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state");
  }
});

// "Try again" with a finger, ten times (P27): it fails, says so and is there for the next press; then it works, and the list has the focus.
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
      const alert = alerts(page).filter({ hasText: "Jobs could not be read" });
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
