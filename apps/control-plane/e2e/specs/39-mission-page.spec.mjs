// A mission's own page (/missions/<slug>): its header and three numbers, what waits, its checkpoints, its tasks and its README, a task
// that opens over it, and its status, over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { readme, works, writeMissions } from "../fixtures/missions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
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
  await eventually(async () => assert.equal(await page.title(), "payouts-reliability · Work · Missions · Dodd"));
  await eventually(async () => assert.match(await said(head(page)), /Started \d.*last activity 12 min ago.*Agent working now/));
  assert.match(await said(head(page)), /ATLAS .*Active/);

  // The three numbers lead to what they count.
  assert.match(await said(metric(page, "Checkpoints")), /4 of 9 .*Retries and backoff/);
  assert.match(await said(metric(page, "Open tasks")), /9 .*5 assigned to Me · 4 Agent/);
  await eventually(async () => assert.match(await said(metric(page, "Waiting on me")), /1 .*1 question in Review/));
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
  for (const close of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
    await row.click();
    await sheet(page).and(page.locator('[data-state="ready"]')).waitFor();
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
    await settled(page);
    const onHold = async () => {
      await button.press("Enter");
      await page.getByRole("option", { name: "On hold", exact: true }).click();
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
