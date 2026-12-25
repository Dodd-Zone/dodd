// A mission's own page (/missions/<slug>): its header and three numbers, what waits, its checkpoints, its tasks and its README, a task
// that opens over it, and its status, over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { readme, RETRIES, taskFile, works, writeMissions } from "../fixtures/missions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { scrolled, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-mission-page-")));
const ws = path.join(root, "ws");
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
const url = (search = "", slug = "payouts-reliability") => `${dashboard.base}/missions/${slug}${search}`;
const section = (page, name) => page.getByRole("region", { name, exact: true });
const head = (page) => page.locator(".dodd-record-header").first();
const metric = (page, name) => head(page).locator(".dodd-metric").filter({ hasText: name });
const said = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
const sheet = (page) => page.locator(".dodd-over > .dodd-panel");

flow("mission.page", { server: "empty", kinds: ["phone", "desktop", "tablet", "low"] }, async ({ page, phone, go }) => {
  await go(url());
  await section(page, "Checkpoints").waitFor();
  await eventually(async () => assert.equal(await page.title(), `${PAYOUTS} · Work · Missions · Dodd`));
  await eventually(async () => assert.match(await said(head(page)), /Started \d.*last activity 12 min ago.*Agent working now/));
  assert.match(await said(head(page)), /ATLAS .*Active/);

  // The three numbers lead to what they count.
  assert.match(await said(metric(page, "Checkpoints")), /4 of 9 .*Retries and backoff/);
  assert.match(await said(metric(page, "Open tasks")), /9 .*5 assigned to Me · 4 Agent/);
  await eventually(async () => assert.match(await said(metric(page, "Waiting on me")), /1 .*1 decision in Review/));
  assert.deepEqual(await head(page).locator("a.dodd-metric").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), ["#checkpoints", "#tasks", "#waiting"]);

  assert.match(await said(section(page, "Waiting on me")), /Should failed payouts retry at once or on the next business day\? Your answer goes to ATLAS-142 .*waited 5h/);

  const checkpoints = section(page, "Checkpoints");
  assert.equal(await checkpoints.getByRole("listitem").count(), 9);
  assert.equal(await checkpoints.getByRole("link", { name: "Payments 2027" }).getAttribute("href"), "/roadmaps/payments-2027#stream-retries");
  assert.equal(await checkpoints.getByRole("link", { name: "Classify bank timeouts" }).getAttribute("href"), "/missions/payouts-reliability?task=T-0131");
  assert.equal(await checkpoints.getByRole("link", { name: "Decide in Review" }).getAttribute("href"), "/review?item=question%3AQ-0000000001");

  const tasks = section(page, "Tasks");
  assert.equal(await tasks.getByRole("listitem").count(), 9);
  const done = tasks.locator("summary", { hasText: "Done · 2" });
  await settled(page);
  await done.click();
  await eventually(async () => assert.equal(await tasks.getByRole("listitem").count(), 11));

  const text = section(page, "README");
  await text.getByRole("heading", { name: "Goal" }).waitFor();
  assert.equal(await text.getByRole("heading", { name: PAYOUTS }).count(), 0, "the title stands over the page already");
  assert.match(await said(text), /content\/missions\/payouts-reliability\/README\.md/);
  await text.locator("summary", { hasText: "Details" }).click();
  await text.getByText("project", { exact: true }).waitFor();

  await expectNotClipped(page);
  await expectAccessible(page);
  if (!phone) {
    for (const width of [800, 1280, 1920, 2560]) {
      await page.setViewportSize({ width, height: 1080 });
      await expectNotClipped(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth < 1), `no sideways scroll at ${width}px`);
      // The link to the roadmap is no wider than the room kept for it: wider, it would lie over the bar.
      const room = await checkpoints.locator(".mp-road-room").boundingBox();
      const link = await checkpoints.getByRole("link", { name: "Payments 2027" }).boundingBox();
      assert.ok(link.x >= room.x - 1, `the link fits its room at ${width}px: ${JSON.stringify({ room, link })}`);
    }
    // A long name of a stream and a long title of its roadmap: the two don't lie on each other.
    await checkpoints.locator(".mp-stream").first().evaluate((stream) => {
      stream.querySelector("summary [data-part='label']").textContent = "Retries, backoff and everything that a bank may answer when it is asked again · 2 of 5";
      for (const at of stream.querySelectorAll(".mp-road-room, .mp-road [data-part='label']")) at.textContent = "Payments of the whole company, 2027 and after";
    });
    for (const width of [800, 1280, 1920]) {
      await page.setViewportSize({ width, height: 1080 });
      const name = await checkpoints.locator(".mp-stream summary [data-part='label']").first().boundingBox();
      const road = await checkpoints.locator(".mp-stream .mp-road > a").first().boundingBox();
      assert.ok(name.x + name.width <= road.x + 1 || name.y + name.height <= road.y + 1 || road.y + road.height <= name.y + 1, `apart at ${width}px: ${JSON.stringify({ name, road })}`);
      assert.ok(name.width >= 120, `the name of the stream has a column of its own at ${width}px: ${name.width}`);
      const gap = await checkpoints.locator(".mp-stream .mp-open").first().evaluate((el) => el.closest(".dodd-row").getBoundingClientRect().right - el.getBoundingClientRect().right);
      assert.ok(gap < 40, `the arrow of a step stands at the card's right edge at ${width}px: ${gap}px`);
      await expectNotClipped(page);
    }
    return;
  }
  await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  // The smallest phone: the link to the roadmap does not lie over the name of its stream.
  await page.setViewportSize({ width: 360, height: 800 });
  const name = await checkpoints.locator("summary [data-part='label']").first().boundingBox();
  const road = await checkpoints.getByRole("link", { name: "Payments 2027" }).boundingBox();
  assert.ok(name.x + name.width <= road.x + 1 || name.y + name.height <= road.y + 1 || road.y + road.height <= name.y + 1, `apart: ${JSON.stringify({ name, road })}`);
});

flow("mission.page-task", { server: "empty" }, async ({ page, go }) => {
  await go(url());
  const tasks = section(page, "Tasks");
  const row = tasks.getByRole("link", { name: "Verify dead-letter queue alert threshold" });
  await row.waitFor();
  await settled(page);
  // From the address a number at the top leads to: that entry must take Back too.
  await metric(page, "Open tasks").click();
  await eventually(async () => assert.equal(new URL(page.url()).hash, "#tasks"));
  await settled(page);
  const wide = () => tasks.locator(".dodd-rows").first().evaluate((e) => e.getBoundingClientRect().width);
  const before = await wide();
  for (const close of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
    await row.click();
    await sheet(page).and(page.locator('[data-state="ready"]')).waitFor();
    if (await tasks.isVisible()) assert.equal(await wide(), before, "the page under the task stays as it is");
    await eventually(async () => assert.equal(new URL(page.url()).searchParams.get("task"), "T-0148"));
    await settled(page);
    await close();
    await sheet(page).waitFor({ state: "detached" });
    await eventually(async () => assert.equal(await focused(page), "Verify dead-letter queue alert threshold"));
    assert.equal(new URL(page.url()).pathname, "/missions/payouts-reliability");
  }

  // A step opens its task beside the mission too, and the address says it after a new load.
  await section(page, "Checkpoints").getByRole("link", { name: "Classify bank timeouts" }).click();
  await sheet(page).and(page.locator('[data-state="ready"]')).waitFor();
  await page.reload();
  await settle(page); // until then the server's copy of the panel is still in the document, hidden
  await sheet(page).and(page.locator('[data-state="ready"]')).waitFor();
  assert.match(await said(sheet(page)), /Classify bank timeouts/);
});

flow("mission.page-status", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  const file = readme(ws, "Style guide");
  const was = fs.readFileSync(file, "utf8");
  try {
    await go(url("", "style-guide"));
    const button = head(page).getByRole("combobox", { name: "Status", exact: true });
    await button.waitFor();
    // A control that has just come, or just closed a layer, refuses a press: each choice waits first.
    const choose = async () => {
      await settled(page);
      await button.press("Enter");
      await page.getByRole("option", { name: "On hold", exact: true }).click();
    };
    const onHold = async () => {
      await choose();
      await page.getByRole("button", { name: "Make it On hold" }).press("Enter");
    };

    // A refused change says why under the header's row: the button stays beside the title, on neither it nor the words.
    await page.route("**/api/missions/move", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
    await onHold();
    const why = head(page).getByRole("alert");
    await why.waitFor();
    const [title, control, reason] = await Promise.all([head(page).getByRole("heading", { level: 1 }), button, why].map((part) => part.boundingBox()));
    assert.ok(control.x >= title.x + title.width, "the status button lies on the title");
    assert.ok(reason.y >= control.y + control.height, "the reason does not stand under the button");
    await page.unroute("**/api/missions/move");

    // Somebody else was faster: nothing is replaced, and the button says what it is now.
    await choose();
    fs.writeFileSync(file, was.replace(/^status: .*$/m, "status: complete"));
    await page.getByRole("button", { name: "Make it On hold" }).press("Enter");
    await head(page).getByRole("alert").filter({ hasText: "The status is now “Complete”: it was changed elsewhere" }).waitFor();
    assert.equal(await button.innerText(), "Complete");
    assert.match(fs.readFileSync(file, "utf8"), /^status: complete$/m);
    fs.writeFileSync(file, was);
    await eventually(async () => assert.equal(await button.innerText(), "Active"));

    await onHold();
    await eventually(async () => assert.equal(await button.innerText(), "On hold"));
    assert.match(fs.readFileSync(file, "utf8"), /^status: on-hold$/m);

    // A change on disk comes into the page by itself.
    fs.writeFileSync(file, was.replace("What this mission is about.", "Written while the page is open."));
    await section(page, "README").getByText("Written while the page is open.").waitFor();
    await eventually(async () => assert.equal(await button.innerText(), "Active"));
  } finally {
    fs.writeFileSync(file, was);
  }
});

flow("mission.page-unread", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  // A roadmap and a task file that can't be read are named, and the rest of the page stands.
  const stream = RETRIES(ws);
  const was = fs.readFileSync(stream, "utf8");
  const broken = path.join(ws, "content", "tasks", "T-0999-broken.md");
  try {
    fs.writeFileSync(stream, "phases: [");
    fs.writeFileSync(broken, "---\nid: [\n---\n");
    await go(url());
    await page.getByText("Some of this mission can't be read").waitFor();
    await page.getByText("2 sources").waitFor();
    await section(page, "Checkpoints").getByText("None that can be read.").waitFor();
    assert.match(await said(metric(page, "Checkpoints")), /unavailable/i);
    assert.equal(await section(page, "Tasks").getByRole("listitem").count(), 9);
    await section(page, "README").getByRole("heading", { name: "Goal" }).waitFor();
  } finally {
    fs.writeFileSync(stream, was);
    fs.rmSync(broken, { force: true });
  }

  // What waits: a source of it that wasn't read makes no 0, and without an answer the page says so.
  const nothing = { projects: {}, missions: {}, steps: {} };
  await page.route("**/api/ties", (route) => route.fulfill({ json: { ...nothing, partial: true, unread: [{ source: "question", reason: "The file is locked" }] } }));
  await go(url());
  await page.getByText("Some of this page can't be read: Questions").waitFor();
  assert.match(await said(metric(page, "Waiting on me")), /unavailable.*Can't be read in full/i);
  // Without the missions nothing is placed at one: that is no 0 either.
  await page.unroute("**/api/ties");
  await page.route("**/api/ties", (route) => route.fulfill({ json: { ...nothing, partial: true, unread: [{ source: "mission", reason: "The missions can't be read." }] } }));
  await go(url());
  await eventually(async () => assert.match(await said(metric(page, "Waiting on me")), /unavailable.*Can't be read in full/i));
  await page.unroute("**/api/ties");
  await page.route("**/api/ties", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
  await go(url());
  await page.getByText("Some of this page can't be read: what waits for you and which agents work").waitFor();
  await section(page, "Tasks").getByRole("link", { name: "Verify dead-letter queue alert threshold" }).waitFor();
});

flow("mission.page-stays", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  const file = readme(ws, "Payouts reliability");
  const was = fs.readFileSync(file, "utf8");
  const change = async (words) => {
    fs.writeFileSync(file, was.replace("## Goal", `${words}\n\n## Goal`));
    await page.locator("#readme").getByText(words).waitFor();
  };
  try {
    await page.setViewportSize({ width: 1280, height: 600 });
    await go(url());
    const tasks = section(page, "Tasks");
    await section(page, "Waiting on me").waitFor();
    await settled(page);
    await tasks.locator("summary", { hasText: "Done · 2" }).click();
    await eventually(async () => assert.equal(await tasks.getByRole("listitem").count(), 11));
    const row = tasks.getByRole("link", { name: "Tell partners about the new limits" });
    await row.focus();
    const at = await scrolled(page);
    assert.ok(at.some((px) => px > 0), "the page is scrolled");

    await change("Written under the reader.");
    assert.match(await focused(page), /Tell partners about the new limits/);
    assert.deepEqual(await scrolled(page), at);
    assert.equal(await tasks.getByRole("listitem").count(), 11);

    await row.press("Enter");
    await sheet(page).and(page.locator('[data-state="ready"]')).waitFor();
    await change("Written while a task is open.");
    assert.equal(await sheet(page).count(), 1);
    assert.equal(await page.evaluate(() => !!document.activeElement.closest(".dodd-over")), true, "the focus stays in the task");
    assert.match(page.url(), /\?task=/);
  } finally {
    fs.writeFileSync(file, was);
  }
});

// A step says at its mission what it says on its roadmap, and on a phone the title stands before what is said about it.
flow("mission.late-step", { server: "empty", kinds: ["phone", "desktop"] }, async ({ page, phone, go }) => {
  const file = taskFile(ws, 171), was = fs.readFileSync(file, "utf8"), plan = fs.readFileSync(RETRIES(ws), "utf8");
  try {
    fs.writeFileSync(file, was.replace(/^due: .*$/m, `due: "${new Date(Date.now() - 5 * 24 * 3600_000).toLocaleDateString("sv")}"`));
    await go("about:blank");
    await go(url());
    await eventually(async () => assert.match(await said(section(page, "Checkpoints").getByRole("listitem").filter({ hasText: "Retry report for finance" })), /Late.*5 days overdue/));
    await go(`${dashboard.base}/missions?mission=payouts-reliability`);
    await eventually(async () => assert.match(await said(page.locator(".dodd-panel").getByRole("listitem").filter({ hasText: "Retry report for finance" }).first()), /Late/));
    // A question holds this step: it is waiting there, too, whatever its task says.
    await eventually(async () => assert.match(await said(page.locator(".dodd-panel").getByRole("listitem").filter({ hasText: "Retry failed payouts after bank timeout" }).first()), /^Waiting/));
    await go(`${dashboard.base}/roadmaps/payments-2027`);
    await page.locator(".dodd-row").filter({ hasText: "Retry report for finance" }).getByText("Late", { exact: true }).waitFor();
    // One that waits says so, and still by when it was due. That it waits is said in the plan: an open task doesn't change its step.
    const waits = plan.replace("title: Retry report for finance,", "title: Retry report for finance, status: waiting,");
    assert.notEqual(waits, plan);
    fs.writeFileSync(RETRIES(ws), waits);
    await go(url());
    await eventually(async () => assert.match(await said(section(page, "Checkpoints").getByRole("listitem").filter({ hasText: "Retry report for finance" })), /Waiting.*5 days overdue/));
    if (!phone) return;
    for (const [address, fact] of [["/roadmaps/payments-2027", /% done$/], ["/missions/payouts-reliability", /^Started/]]) {
      await go(dashboard.base + address);
      const top = async (part) => (await part.boundingBox()).y;
      assert.ok(await top(head(page).getByRole("heading", { level: 1 })) < await top(head(page).getByText(fact)), `${address}: the title stands before "${fact}"`);
    }
  } finally {
    fs.writeFileSync(file, was);
    fs.writeFileSync(RETRIES(ws), plan);
  }
});

flow("mission.page-late", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  const at = () => page.evaluate(() => document.activeElement.id);
  const blur = () => page.evaluate(() => document.activeElement.blur());
  const nothing = { projects: {}, missions: {}, steps: {}, partial: false, unread: [] };

  // Nothing waits when the page comes: a question that comes later moves neither the page nor the focus.
  let waits = false;
  await page.route("**/api/ties", (route) => (waits ? route.continue() : route.fulfill({ json: nothing })));
  await go(url("#waiting"));
  await eventually(async () => assert.match(await said(metric(page, "Waiting on me")), /Waiting on me 0/));
  await blur();
  waits = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await section(page, "Waiting on me").waitFor();
  await settled(page);
  assert.notEqual(await at(), "waiting");

  // A reader who has gone on before what waits is read is not taken back.
  await page.unroute("**/api/ties");
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/ties", async (route) => { await held; await route.continue(); });
  await page.reload();
  await section(page, "Tasks").getByRole("link", { name: "Verify dead-letter queue alert threshold" }).waitFor();
  await settled(page);
  await page.keyboard.press("Shift");
  await blur();
  release();
  await section(page, "Waiting on me").waitFor();
  await settled(page);
  assert.notEqual(await at(), "waiting");
});

flow("mission.page-address", { server: "empty" }, async ({ page, go }) => {
  // A link to a section leads there, also to what waits, which is read after the page.
  for (const id of ["tasks", "waiting", "readme"]) {
    await go(url(`#${id}`));
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.id), id));
  }

  await go(url("", "never-there"));
  await page.getByText("No mission called “never-there”.").waitFor();
  assert.equal(await page.getByRole("link", { name: "All missions" }).getAttribute("href"), "/missions");

  // One without a project, a checkpoint or a task.
  await go(url("", "office-move"));
  await section(page, "Checkpoints").getByText("None yet.", { exact: false }).waitFor();
  await section(page, "Tasks").getByText("No task names this mission.").waitFor();
  assert.equal(await section(page, "Waiting on me").count(), 0);
  // None is a number: only what can't be read is unavailable.
  assert.doesNotMatch(await head(page).innerText(), /unavailable/i);
  await expectNotClipped(page);
});
