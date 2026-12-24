// The Missions list on the page kit (what every list does is spec 27, and what every record does lib/record.mjs), a mission beside it and its
// status, over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { ask, readme, removeMission, RETRIES, slugOf, taskFile, withdraw, works, writeMission, writeMissions } from "../fixtures/missions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack } from "../lib/device.mjs";
import { expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { expectRecord, heading, openRow, panel, query, settled, watchWrites, whileFailing } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-missions-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard, alive;
before(async () => {
  writeMissions(ws);
  // A record that nobody writes again counts as working for 10 minutes.
  alive = setInterval(() => works(ws, "agent-0001", 142, 12 * 60_000), 60_000);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  clearInterval(alive);
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const PAYOUTS = "Payouts reliability";
const url = (search = "") => `${dashboard.base}/missions${search}`;
const row = (page, name) => rows(page).filter({ hasText: name });
const said = async (page, name) => (await row(page, name).innerText()).replace(/\s+/g, " ");
const section = (page, name) => panel(page).getByRole("region", { name });
const statusOf = (title) => /^status: (.*)$/m.exec(fs.readFileSync(readme(ws, title), "utf8"))[1];
const setStatus = (title, status) => fs.writeFileSync(readme(ws, title), fs.readFileSync(readme(ws, title), "utf8").replace(/^status: .*$/m, `status: ${status}`));
const button = (page) => panel(page).getByRole("combobox", { name: "Status", exact: true });
/** A mission of this test only: the tests share the workspace. */
const own = (title, more) => {
  writeMission(ws, title, { project: "KITE", done: 1, total: 2, ...more });
  return () => removeMission(ws, title);
};
/** Chooses a status, up to the question. A list refuses the press that could be the second one of a double click. */
async function choose(page, word) {
  await settled(page);
  await button(page).press("Enter");
  await page.getByRole("option", { name: word, exact: true }).click();
  return page.getByRole("alertdialog", { name: `Change the status to ${word}?` });
}
async function move(page, word) {
  await (await choose(page, word)).getByRole("button", { name: `Make it ${word}` }).press("Enter");
}

flow("missions.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shifts = [];
    const name = ({ node, previousRect: from, currentRect: to }) => `${node?.nodeName}.${node?.className ?? ""} ${from.y}+${from.height} to ${to.y}+${to.height}`;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shifts.push({ value: e.value, what: e.sources.map(name) }); }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  await eventually(async () => assert.match(await said(page, PAYOUTS), /Agent working now.* 1 waiting/, "what waits and who works comes a moment after the rows"));
  const shifts = await page.evaluate(() => globalThis.shifts);
  assert.ok(shifts.reduce((sum, s) => sum + s.value, 0) < 0.05, `layout shift ${JSON.stringify(shifts)}`);
  assert.deepEqual(await expectCount(page), [24, 34]);
  assert.deepEqual((await links(page).allTextContents()).slice(0, 4), [PAYOUTS, "EU tax rates 2027", "Webhook replay", "Bank connectors"], "the latest first");
  assert.match(await said(page, PAYOUTS), /^ATLAS Payouts reliability .*4 of 9 .*12 min ago .*Active$/);
  assert.match(await said(page, "EU tax rates"), /^NOVA EU tax rates 2027 .*6 of 8 .*1h ago .*Active$/);
  assert.doesNotMatch(await said(page, "EU tax rates"), /waiting|working/);
  assert.doesNotMatch(await said(page, "Office move"), / of /, "one without checkpoints has no bar");
  assert.equal(await panel(page).count(), 0, "no mission opens by itself");
  await expectAccessible(page);
  if (phone) {
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  } else await expectWidths(page);
});

flow("missions.address", desktop, async ({ page, go }) => {
  for (const [q, n] of [["?q=ledger", 1], ["?q=atlas+payouts", 1], ["?project=ATLAS", 3], ["?project=none", 1], ["?status=on-hold", 2], ["?status=complete", 5], ["?status=all", 34], ["?status=all&project=ATLAS,NOVA", 9], ["?view=map", 24], ["?status=nonsense", 0]]) {
    await go(url(q));
    assert.equal((await expectCount(page))[0], n, q);
  }
  await go(url("?sort=title"));
  assert.equal(await links(page).first().textContent(), "Alert threshold tuning");
  await go(url("?sort=progress"));
  assert.equal(await links(page).first().textContent(), "Certificate inventory");
  await page.getByRole("combobox", { name: "Status", exact: true }).click();
  assert.deepEqual(await page.getByRole("option").allTextContents(), ["All", "Draft", "Active", "On hold", "Complete"]);
  await page.getByRole("option", { name: "Draft", exact: true }).click();
  await eventually(() => assert.deepEqual(Object.fromEntries(query(page)), { sort: "progress", status: "draft" }));
  assert.deepEqual(await expectCount(page), [3, 34]);
});

flow("missions.record", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url("?status=all"), param: "mission", name: "Style guide", noun: "mission", from: "/api/missions/record", phone });
});

flow("missions.panel", { server: "empty", kinds: ["phone", "desktop", "tablet", "low"] }, async ({ page, phone, go }) => {
  await go(url());
  await openRow(page, PAYOUTS);
  await section(page, "Checkpoints by stream").waitFor();
  await eventually(() => assert.equal(query(page).get("mission"), slugOf(PAYOUTS)));
  await eventually(async () => assert.equal(await page.title(), "Payouts reliability · Work · Missions · Dodd"));
  const text = async (name) => (await section(page, name).innerText()).replace(/\s+/g, " ");
  const head = (await panel(page).locator(".dodd-record-header").innerText()).replace(/\s+/g, " ");
  assert.match(head, /^ATLAS Active /);
  assert.match(head, /4 of 9 checkpoints/);
  const agent = panel(page).getByRole("link", { name: /^Agent working now · 1\d min$/ });
  await agent.waitFor();
  assert.match(await agent.getAttribute("href"), /^\/sessions\?session=claude-code%3Aagent-0001$/);

  assert.match(await text("Waiting on me"), /Should failed payouts retry at once or on the next business day\? Your answer goes to ATLAS-142 waited 5h/);
  assert.equal(await section(page, "Waiting on me").getByRole("link").getAttribute("href"), "/review?item=question%3AQ-0000000001");
  const checkpoints = section(page, "Checkpoints by stream");
  assert.equal(await checkpoints.locator("summary").innerText(), "Retries and backoff · 4 of 9");
  assert.equal(await checkpoints.getByRole("listitem").count(), 9);
  assert.match(await checkpoints.getByRole("listitem").filter({ hasText: "Backoff limits" }).innerText(), /Waits on Choose the retry window/);
  assert.equal(await checkpoints.getByRole("link", { name: "Classify bank timeouts" }).getAttribute("href"), "/missions/payouts-reliability?task=T-0131");
  // On a phone the panel is the page already.
  if (!phone) assert.equal(await panel(page).getByRole("link", { name: "Open full page" }).getAttribute("href"), "/missions/payouts-reliability");
  assert.equal(await checkpoints.getByRole("link", { name: "Choose the retry window" }).count(), 0, "a step without a task leads nowhere");
  assert.equal(await checkpoints.getByRole("link", { name: "Open in Payments 2027" }).getAttribute("href"), "/roadmaps/payments-2027#stream-retries");

  const tasks = section(page, "Open tasks");
  assert.equal(await tasks.getByRole("listitem").count(), 8);
  assert.match((await tasks.getByRole("listitem").first().innerText()).replace(/\s+/g, " "), /^ATLAS-143 Audit idempotency key TTL in webhook worker Agent 3 days overdue Waiting$/);
  assert.equal(await tasks.getByRole("link", { name: "All 9 on the mission page" }).getAttribute("href"), "/missions/payouts-reliability#tasks");
  assert.deepEqual(await section(page, "Linked records").getByRole("link").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), ["/projects/ATLAS", "/roadmaps/payments-2027", "/missions/payouts-reliability#readme"]);
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: ".dodd-panel", allow: ".dodd-row" });

  // A task leads back to the mission it was opened from.
  await settled(page);
  await tasks.getByRole("link", { name: "Verify dead-letter queue alert threshold" }).click();
  await page.waitForURL("**/missions/payouts-reliability?task=T-0148");
  await page.goBack();
  await heading(page).filter({ hasText: PAYOUTS }).waitFor();
});

// D60, page-specs 7.4a.
flow("missions.status", { server: "empty", kinds: ["phone", "desktop", "tablet"] }, async ({ page, kind, phone, go }) => {
  const title = `Own status ${kind}`;
  const done = own(title);
  try {
    await go(url("?project=KITE"));
    const [shown, all] = await expectCount(page);
    await openRow(page, title);
    await settled(page);
    const writes = watchWrites(page);
    assert.equal(await button(page).innerText(), "Active");
    await button(page).press("Enter");
    assert.deepEqual(await page.getByRole("option").allTextContents(), ["Draft", "Active", "On hold", "Complete"]);
    assert.equal(await page.getByRole("option", { selected: true }).textContent(), "Active");
    if (phone) await expectNotClipped(page);
    await page.keyboard.press("Escape");
    assert.ok(await button(page).isVisible(), "Escape closed the list, not the mission");

    const question = await choose(page, "On hold");
    await question.getByText(`“${title}” goes from Active to On hold.`).waitFor();
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    assert.deepEqual([writes(), statusOf(title), await button(page).innerText()], [[], "active", "Active"], "nothing is written before the answer");
    await eventually(async () => assert.equal(await focused(page), "Status", "the focus is back on the button"));

    // While it saves it is busy and keeps the focus; then the new status is everywhere, and the mission stays open without its row.
    let go2;
    const held = new Promise((r) => { go2 = r; });
    await page.route("**/api/missions/move", async (route) => { await held; await route.continue(); });
    await move(page, "On hold");
    await eventually(async () => assert.deepEqual([await button(page).getAttribute("aria-busy"), await button(page).innerText()], ["true", "Active"]));
    go2();
    await eventually(async () => assert.deepEqual([await button(page).innerText(), await button(page).getAttribute("aria-busy")], ["On hold", null]));
    assert.equal(statusOf(title), "on-hold");
    await heading(page).filter({ hasText: title }).waitFor();
    if (!phone) {
      await eventually(async () => assert.deepEqual(await expectCount(page), [shown - 1, all], "its row and the count follow the filter"));
      assert.equal(await row(page, title).count(), 0);
      assert.equal(await focused(page), "Status");
    }
    await page.unroute("**/api/missions/move");
    assert.deepEqual(writes(), ["POST /api/missions/move"]);

    // One that fails says why beside the button, and the old one stays.
    await whileFailing(page, "/api/missions/move", async () => {
      await move(page, "Draft");
      await panel(page).getByRole("alert").filter({ hasText: "Could not change the status: The file is locked" }).waitFor();
    }, { writes: true });
    await page.route("**/api/missions/move", (route) => route.abort());
    await move(page, "Draft");
    await panel(page).getByRole("alert").filter({ hasText: "Could not change the status: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again." }).waitFor();
    await page.unroute("**/api/missions/move");
    assert.deepEqual([await button(page).innerText(), statusOf(title)], ["On hold", "on-hold"]);
    await expectNotClipped(page);
    await expectAccessible(page);

    // Somebody else was faster: nothing is replaced, and the button says what it is now.
    const late = await choose(page, "Draft");
    setStatus(title, "complete");
    await late.getByRole("button", { name: "Make it Draft" }).press("Enter");
    await eventually(async () => assert.equal(await button(page).innerText(), "Complete"));
    assert.equal(statusOf(title), "complete");
    await panel(page).getByRole("alert").filter({ hasText: "The status is now “Complete”: it was changed elsewhere" }).waitFor();
    await move(page, "Active");
    await eventually(async () => assert.deepEqual([await button(page).innerText(), statusOf(title), await panel(page).getByRole("alert").count()], ["Active", "active", 0]));
  } finally {
    done();
  }
});

// Back on a phone closes what lies over the mission, one thing for each press, and the mission stays.
flow("missions.back", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  await go(url(`?mission=${slugOf(PAYOUTS)}`));
  await button(page).waitFor();
  const at = page.url();
  const writes = watchWrites(page);
  await escapeIsBack(page);
  await settled(page);
  await button(page).press("Enter");
  await page.getByRole("listbox", { name: "Status" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("listbox", { name: "Status" }).waitFor({ state: "detached" });
  const question = await choose(page, "On hold");
  await question.waitFor();
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
  await heading(page).filter({ hasText: PAYOUTS }).waitFor();
  assert.deepEqual([page.url(), writes(), await button(page).innerText()], [at, [], "Active"]);
});

flow("missions.live", desktop, async ({ page, go }) => {
  const title = "Own live";
  await go(url());
  const [, all] = await expectCount(page);
  const done = own(title);
  try {
    // A new one, a changed one and a question come in by themselves.
    await row(page, title).waitFor();
    assert.deepEqual((await expectCount(page))[1], all + 1);
    assert.match(await said(page, title), /1 of 2/);
    await openRow(page, title);
    await panel(page).getByText("No open task names this mission.").waitFor();
    setStatus(title, "parked");
    await eventually(async () => assert.equal(await button(page).innerText(), "parked", "a word of its own stands as it is"));
    ask(ws, "Q-0000000002", "Do we keep the old window?", 148, 60_000);
    await eventually(async () => assert.match(await said(page, PAYOUTS), /2 waiting/));
  } finally {
    withdraw(ws, "Q-0000000002");
    done();
  }
  await panel(page).getByText("This mission is not there any more").waitFor();
  await eventually(async () => assert.match(await said(page, PAYOUTS), /1 waiting/));
});

flow("missions.unread", desktop, async ({ page, go }) => {
  const title = "Own damaged";
  const done = own(title);
  const whole = fs.readFileSync(RETRIES(ws), "utf8");
  const task = fs.readFileSync(taskFile(ws, 173), "utf8");
  try {
    // A mission's own file: named above the list, and its panel shows what is known without it.
    fs.writeFileSync(readme(ws, title), "---\ntitle: [\n---\n");
    await go(url(`?mission=${slugOf(title)}`));
    await page.locator(".dodd-page > [data-part='list']").getByText("1 mission can't be read: own-damaged").waitFor();
    assert.equal(await row(page, title).count(), 0);
    await panel(page).getByText("Some of this mission can't be read").waitFor();
    assert.equal(await button(page).count(), 0, "a status that isn't known can't be changed");
    assert.equal(await section(page, "Open tasks").locator("[data-part='count']").count(), 0, "what can't be read is not a zero");
    await panel(page).locator(".dodd-status", { hasText: "Unknown" }).first().waitFor();
    writeMission(ws, title, { project: "KITE" });
    await row(page, title).waitFor();
    await eventually(async () => assert.equal(await button(page).innerText(), "Active", "and it is right again by itself"));

    // A stream and a task: the rest stays, and the page doesn't say "none".
    fs.writeFileSync(RETRIES(ws), "phases: [");
    fs.writeFileSync(taskFile(ws, 173), "---\ntitle: [\n---\n");
    await go(url(`?mission=${slugOf(PAYOUTS)}`));
    const alert = page.locator(".dodd-page > [data-part='list'] .dodd-alert");
    await alert.filter({ hasText: "Some of this page can't be read" }).waitFor();
    for (const name of ["content/roadmaps/payments-2027", "content/tasks/T-0173-task.md"]) assert.match(await alert.first().textContent(), new RegExp(name));
    await section(page, "Checkpoints by stream").getByText("None that can be read.").waitFor();
    await panel(page).locator(".dodd-record-header").getByText("No checkpoints that can be read").waitFor();
    assert.equal(await section(page, "Open tasks").locator("[data-part='count']").textContent(), "8");
    fs.writeFileSync(RETRIES(ws), whole);
    fs.writeFileSync(taskFile(ws, 173), task);
    await alert.first().waitFor({ state: "detached" });
    await section(page, "Checkpoints by stream").getByText("Retries and backoff · 4 of 9").waitFor();
  } finally {
    fs.writeFileSync(RETRIES(ws), whole);
    fs.writeFileSync(taskFile(ws, 173), task);
    done();
  }

  // What waits and who works can't be read: said once above the list, and the rows stay.
  await whileFailing(page, "/api/ties", async () => {
    await go(url());
    await page.getByRole("alert").filter({ hasText: "Some of this page can't be read: what waits for you and which agents work" }).waitFor();
    assert.deepEqual(await expectCount(page), [24, 34]);
  });
  await page.getByRole("button", { name: "Retry" }).press("Enter");
  await eventually(async () => assert.match(await said(page, PAYOUTS), /1 waiting/));
  await eventually(async () => assert.deepEqual(await page.locator(".dodd-page .dodd-alert").allInnerTexts(), []));

  // A part of it can't be read: named when it can belong to a mission, and nothing is said of the others.
  const ties = await (await fetch(`${dashboard.base}/api/ties`)).json();
  let unread = [];
  await page.route("**/api/ties", (r) => r.fulfill({ json: { ...ties, partial: true, unread } }));
  const readAgain = async (sources) => {
    unread = sources.map((source) => ({ source, reason: `The ${source} can't be read.` }));
    const answered = page.waitForResponse("**/api/ties");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await answered;
  };
  await readAgain(["update", "activation", "lesson", "inbound", "jobs", "question", "candidate", "proposal"]);
  await page.getByText("Some of this page can't be read: Questions, Lesson candidates, Ideas", { exact: true }).waitFor(); // as on Review
  await readAgain(["review", "presence"]);
  await page.getByText("Some of this page can't be read: Waiting on me, Agents", { exact: true }).waitFor(); // as on a project's page
  await readAgain(["update", "activation", "lesson", "inbound", "jobs"]);
  await eventually(async () => assert.deepEqual(await page.locator(".dodd-page .dodd-alert").allInnerTexts(), [], "nothing of a mission is missing"));
  assert.match(await said(page, PAYOUTS), /1 waiting/);
  await page.unroute("**/api/ties");

  const asked = page.waitForRequest("**/api/ties", { timeout: 5000 });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await asked; // a tab that is looked at again doesn't wait for the next minute
});

// Closing a mission reads the page again, and Next answers a refresh that fails, or that another build answers, by loading the whole page anew.
flow("missions.lost", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  const list = page.url();
  await page.evaluate(() => { globalThis.same = true; });
  let refreshed = 0;
  page.on("request", (r) => { refreshed += r.url().includes("_rsc="); });
  const ways = phone
    ? [() => page.locator(".topbar [data-part='back']").click()]
    : [() => panel(page).getByRole("button", { name: "Close panel" }).click(), async () => { await page.mouse.move(0, 0); await page.keyboard.press("Escape"); }];
  const away = {
    "a 502": (r) => r.fulfill({ status: 502, body: "Bad gateway" }),
    "a new build": (r) => (r.request().url().includes("api/health") ? r.fulfill({ json: { buildId: "a-newer-one", roles: { web: { dev: false } } } }) : r.abort()),
    "no connection": (r) => r.abort(),
  };
  for (const [why, answer] of Object.entries(away)) {
    for (const leave of ways) {
      await openRow(page, PAYOUTS);
      await section(page, "Checkpoints by stream").waitFor();
      await settled(page);
      refreshed = 0;
      await page.route(/api\/health|_rsc=/, answer);
      const asked = page.waitForRequest(/api\/health/);
      await leave();
      await asked;
      await panel(page).waitFor({ state: "detached" });
      await page.waitForTimeout(500);
      await eventually(async () => assert.deepEqual([page.url(), await page.evaluate(() => globalThis.same), refreshed], [list, true, 0], why));
      await page.unroute(/api\/health|_rsc=/);
    }
  }
  await openRow(page, PAYOUTS);
  await settled(page);
  await ways[0]();
  await eventually(async () => assert.deepEqual([page.url(), await page.evaluate(() => globalThis.same), refreshed > 0], [list, true, true], "once it is back, the page is read again"));
});

// The whole dashboard goes away around a change of one's own: the page stays, says what it knows, and catches up without a press.
flow("missions.away", desktop, async ({ page, go }) => {
  const title = "Own away";
  const done = own(title, { status: "active" });
  try {
    await go(url(`?mission=${slugOf(title)}`));
    await button(page).waitFor();
    await settled(page);
    await page.evaluate(() => { globalThis.same = true; });
    const stays = async (words) => {
      await page.waitForTimeout(1000); // Next would have left the page by then
      assert.equal(await page.evaluate(() => globalThis.same).catch(() => false), true, words);
    };
    // Before the change arrives.
    await page.route("**/*", (r) => r.abort());
    await move(page, "On hold");
    await panel(page).getByRole("alert").filter({ hasText: "Could not change the status: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again." }).waitFor();
    await stays("the change did not arrive");
    assert.equal(statusOf(title), "active");
    await page.unroute("**/*");
    // Right after it has arrived.
    await page.route("**/*", (r) => (r.request().url().includes("/api/missions/move") ? r.continue() : r.abort()));
    await move(page, "On hold");
    await eventually(() => assert.equal(statusOf(title), "on-hold"));
    await stays("the change arrived, and nothing after it");
    await page.unroute("**/*");
    await eventually(async () => assert.equal(await button(page).innerText(), "On hold", "it catches up by itself"), { timeout: 15_000 });
    assert.equal(await page.evaluate(() => globalThis.same), true);
    // Another build answers, or a sign-in in front of the dashboard: after a change the page is asked for all the same, so that Next loads it anew.
    for (const [to, answer] of [["Active", { json: { buildId: "a-newer-one", roles: { web: { dev: false } } } }], ["On hold", { status: 302, headers: { location: "https://sign-in.invalid/" } }]]) {
      await settled(page);
      await page.route(/api\/health/, (r) => r.fulfill(answer));
      const asked = page.waitForRequest((r) => r.url().includes("_rsc="));
      await move(page, to);
      await asked;
      await page.unroute(/api\/health/);
      await eventually(async () => assert.equal(await button(page).innerText(), to));
    }
  } finally {
    done();
  }
});

// Text in the search stays while the window becomes narrower than the panel's column and wide again.
flow("missions.resize", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(url());
  await page.getByRole("searchbox", { name: "Search missions" }).fill("pay");
  await openRow(page, PAYOUTS);
  for (const width of [1200, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await heading(page).filter({ hasText: PAYOUTS }).waitFor();
    await expectNotClipped(page);
  }
  assert.equal(await page.getByRole("searchbox", { name: "Search missions" }).inputValue(), "pay");
  assert.equal(query(page).get("q"), "pay");
});
