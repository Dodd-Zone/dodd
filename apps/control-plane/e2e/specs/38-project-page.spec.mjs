// The page of a project: its header, its tabs and what stands around every tab, over a workspace of its own whose files change here.
// What the page reads, with each source missing, damaged and not allowed, is scripts/project-page.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { atlas, hoursAgo, tree, writeProjectPage } from "../fixtures/project-page.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { LARGE } from "../lib/device.mjs";
import { count, expectAccessible, expectHeadings, focused, links } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-page-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard, worked;
before(async () => {
  worked = writeProjectPage(root);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (key = "ATLAS", query = "") => `${dashboard.base}/projects/${key}${query}`;
const header = (page) => page.locator(".dodd-project > .dodd-record-header");
const tabs = (page) => header(page).getByRole("navigation", { name: /: tabs$/ });
const tab = (page, name) => tabs(page).getByRole("link", { name, exact: true });
const body = (page) => page.locator(".dodd-project > [data-part='tab']");
const alerts = (page) => body(page).locator(".dodd-alert");
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
const search = (page) => new URL(page.url()).search;
/** The tab is open, in the address and in the strip. */
const opened = (page, name, id) => eventually(async () => {
  assert.equal(new URL(page.url()).searchParams.get("tab"), id);
  assert.deepEqual(await tabs(page).locator("[aria-current='page']").allInnerTexts(), [name]);
});
/** The panel of the record is there, with what it is called: a green row alone is nothing that opened. */
const openRecord = (page, title) => page.locator(":is(.dodd-panel, .c-inspector)").filter({ hasText: title }).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
/** The files change while `body` runs; what was there is back afterwards. */
const changed = async (rel, content, run) => {
  const file = path.join(ws, rel), kept = fs.existsSync(file) ? fs.readFileSync(file) : null;
  put(rel, content);
  try { await run(); } finally {
    if (kept) fs.writeFileSync(file, kept);
    // A folder made for it goes with it: an empty one is damage, too.
    else fs.rmSync(/^content\/(missions|projects|roadmaps)\/[^/]+\/[^/]+$/.test(rel) ? path.dirname(file) : file, { recursive: true });
  }
};

flow("project.header", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await eventually(async () => assert.match(await text(header(page)), /ATLAS Needs attention Payments platform.* Last activity (just now|\d+( min|h) ago)/));
  if (!phone) assert.equal(await page.locator(".topbar").getByRole("link", { name: "Projects", exact: true }).first().getAttribute("href"), "/projects");
  const metric = async (label) => text(header(page).locator(".dodd-metric").filter({ hasText: label }));
  await eventually(async () => {
    assert.match(await metric("Open"), /9.*1 active mission/);
    assert.match(await metric("Overdue"), /1/);
    assert.match(await metric("Waiting on me"), /2.*2 questions/);
    assert.match(await metric("Done this week"), /1/);
  });
  const links = await header(page).locator("[data-part='metrics'] a").evaluateAll((a) => a.map((x) => x.getAttribute("href")));
  assert.deepEqual(links, ["/projects/ATLAS?tab=tasks", "/projects/ATLAS?tab=tasks&due=overdue", "/review?project=ATLAS", "/projects/ATLAS?tab=tasks&status=done&closed=7d"]);
  const repositories = header(page).getByRole("group", { name: "Repositories" });
  assert.match(await text(repositories), /core.*tools folder missing/);
  assert.equal(await repositories.getByRole("button", { name: "Copy path of core" }).count(), 1);
  assert.equal(await repositories.getByRole("button", { name: "Copy path of tools" }).count(), 0);
  assert.deepEqual(await tabs(page).getByRole("link").allInnerTexts(), ["Overview", "Tasks", "Missions", "Roadmaps", "Context", "Settings", "Weekly report", "Gone report (unavailable)"]);
  await expectNotClipped(page, { scope: "main" });
  if (phone) {
    await expectTargets(page, { scope: ".dodd-record-header" });
    const at = await header(page).locator(".dodd-metric").evaluateAll((all) => all.map((m) => { const r = m.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
    assert.equal(new Set(at.map(([x]) => x)).size, 2, "two numbers beside each other");
    assert.equal(new Set(at.map(([, y]) => y)).size, 2, "in two rows");
  }
  await expectAccessible(page);

  // Beside the Overview the four stand in one line, so the tab starts higher, and they lead where they led.
  if (phone) {
    const height = () => header(page).evaluate((e) => Math.round(e.getBoundingClientRect().height));
    const whole = await height();
    await tab(page, "Context").click();
    await opened(page, "Context", "context");
    const line = await header(page).locator(".dodd-metric").evaluateAll((all) => all.map((m) => Math.round(m.getBoundingClientRect().top)));
    assert.deepEqual([line.length, new Set(line).size], [4, 1], "four numbers in one row");
    assert.deepEqual(await header(page).locator("[data-part='metrics'] a").evaluateAll((a) => a.map((x) => x.getAttribute("href"))), links);
    assert.equal(await header(page).locator(".dodd-metric [data-part='note']").filter({ visible: true }).count(), 0);
    assert.ok(whole - (await height()) >= 100, `the header is ${whole} px on the Overview and ${await height()} px beside it`);
    await expectTargets(page, { scope: ".dodd-record-header" });
    await expectNotClipped(page, { scope: "main" });
    // Why a number is short stands under the four, which stay readable and in one line.
    await changed("content/tasks/T-9998-broken.md", "---\nid: [\n---\n", async () => {
      await body(page).getByText("Not all is counted: 1 task file can't be read").waitFor();
      const tiles = await header(page).locator(".dodd-metric").evaluateAll((all) => all.map((m) => {
        const box = (part) => m.querySelector(`[data-part='${part}']`).getBoundingClientRect();
        return { tile: m.getBoundingClientRect().width, label: box("label").width, figure: Math.round(box("figure").top) };
      }));
      assert.ok(tiles.every((t) => t.label >= t.tile / 2 && t.figure === tiles[0].figure), JSON.stringify(tiles));
      await expectNotClipped(page, { scope: "main" });
    });
  }

  // A number leads to what it counts.
  await header(page).locator(".dodd-metric").filter({ hasText: "Overdue" }).click();
  await opened(page, "Tasks", "tasks");
  await eventually(async () => assert.match(await text(body(page)), /1 of \d+.*Due: overdue/));
});

flow("project.tabs", { server: "empty" }, async ({ page, phone, go }) => {
  await go(`${dashboard.base}/projects`);
  await page.getByRole("link", { name: /Payments platform/ }).first().click();
  await tabs(page).waitFor();
  assert.deepEqual(await tabs(page).locator("[aria-current='page']").allInnerTexts(), ["Overview"]);
  for (const [name, id, said] of [["Tasks", "tasks", /Open in Tasks/], ["Missions", "missions", /Payout rounding/], ["Roadmaps", "roadmaps", /Payments 2027/], ["Context", "context", /Sources/], ["Settings", "settings", /Lifecycle/], ["Weekly report", "weekly", /report from the project folder/], ["Gone report (unavailable)", "gone", /This report file is missing: reports\/gone\.html/]]) {
    await tab(page, name).click();
    await opened(page, name, id);
    await eventually(async () => assert.match(await text(body(page)), said, name));
    const strip = await tabs(page).evaluate((nav) => { const [n, a] = [nav, nav.querySelector("[aria-current]")].map((e) => e.getBoundingClientRect()); return a.left >= n.left - 1 && a.right <= n.right + 1; });
    assert.ok(strip, `${name}: the open tab is in view`);
    assert.doesNotMatch(await text(body(page)), /Webhook/, `${name}: nothing of another project`);
    await expectNotClipped(page, { scope: "main" });
  }

  // The tabs share one entry of the history: Back leads from any of them to the list where the project was opened, Forward to the last one.
  await go(`${dashboard.base}/projects`);
  await page.getByRole("link", { name: /Payments platform/ }).first().click();
  await tabs(page).waitFor();
  await tab(page, "Tasks").click();
  await opened(page, "Tasks", "tasks");
  await tab(page, "Tasks").click();
  await tab(page, "Missions").click();
  await opened(page, "Missions", "missions");
  await tab(page, "Context").click();
  await opened(page, "Context", "context");
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/projects");
  await page.goForward();
  await opened(page, "Context", "context");
  // So do the number cards that lead to a tab and the "All …" links of the Overview. A card that leads to another page adds an entry.
  await header(page).locator(".dodd-metric").filter({ hasText: "Overdue" }).click();
  await opened(page, "Tasks", "tasks");
  await tab(page, "Overview").click();
  await opened(page, "Overview", "overview");
  await body(page).getByRole("link", { name: "All missions" }).click();
  await opened(page, "Missions", "missions");
  await header(page).locator(".dodd-metric").filter({ hasText: "Waiting on me" }).click();
  await page.waitForURL((u) => u.pathname === "/review");
  await page.goBack();
  await opened(page, "Missions", "missions");
  await eventually(async () => assert.match(await text(body(page)), /Payout rounding/));
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/projects");

  if (phone) return;
  await go(url());
  await tab(page, "Overview").focus();
  for (const [key, name] of [["ArrowRight", "Tasks"], ["End", "Gone report (unavailable)"], ["ArrowRight", "Overview"], ["ArrowLeft", "Gone report (unavailable)"], ["Home", "Overview"], ["ArrowRight", "Tasks"], ["ArrowRight", "Missions"]]) {
    await page.keyboard.press(key);
    assert.equal(await focused(page), name, key);
  }
  assert.equal(search(page), "", "the arrows only move the focus");
  await page.keyboard.press("Enter");
  await opened(page, "Missions", "missions");
  await eventually(async () => assert.match(await text(body(page)), /Payout rounding/));
  assert.equal(await focused(page), "Missions", "the focus stays on the tab");
});

flow("project.addresses", desktop, async ({ page, go }) => {
  assert.equal((await go(url("NOPE"))).status(), 404);
  await page.getByText("No project called “NOPE”").waitFor();
  assert.equal(await page.locator(".dodd-page").getByRole("link", { name: "All projects" }).getAttribute("href"), "/projects");

  await go(url("ATLAS", "?tab=burndown"));
  assert.match(await text(alerts(page).first()), /This project has no tab “burndown”, so the overview is shown/);
  assert.deepEqual(await tabs(page).locator("[aria-current='page']").allInnerTexts(), ["Overview"]);

  // A project whose file is in the older form can have no tabs of its own: the notice says so as Settings does.
  await changed("content/tasks/settings.yaml", "projects:\n  - {key: SIDE, name: Side project}\n", () => changed("content/projects/side/project.yaml", "project: SIDE\nname: Side\n", async () => {
    const older = "This project's file is in an older form: content/projects/side/project.yaml. For a logo, repositories and tabs of its own here, ask an agent to bring the file up to date.";
    await go(url("SIDE", "?tab=weekly"));
    await eventually(async () => assert.equal(await text(alerts(page).first()), `Warning: This project has no tab “weekly”, so the overview is shown. ${older}`));
    await go(url("SIDE", "?tab=settings"));
    await eventually(async () => assert.ok((await text(page.locator("main"))).includes(older)));
  }));

  // While a project's file can't be used nobody can say that there is no such project.
  await changed("content/projects/broken/project.yaml", "version: 1\nkey: CRACK\nname: [\n", async () => {
    await go(url("CRACK"));
    await page.getByText("This project can't be read").waitFor();
    assert.match(await text(page.locator("main")), /This project can't be read: something is wrong with content\/projects\/broken\/project\.yaml\. Correct it, then retry\./);
  });

  // A name that every object has is no tab either.
  for (const name of ["constructor", "__proto__"]) {
    assert.equal((await go(url("ATLAS", `?tab=${name}`))).status(), 200, name);
    await eventually(async () => assert.match(await text(alerts(page).first()), new RegExp(`This project has no tab “${name}”`)));
  }
  // An own page under the name of another tab is not lost without a word, and Settings opens only when somebody asks for it.
  await changed("content/projects/shadow/project.yaml", "version: 1\nkey: SHADOW\nname: Shadow\nui:\n  defaultTab: settings\n  nav:\n    - {id: missions, label: Plan, path: reports/plan.html}\n", async () => {
    await go(url("SHADOW"));
    await eventually(async () => assert.match(await text(alerts(page).first()), /“missions” is now one of Dodd's own tabs, so the page reports\/plan\.html has the id “missions-page”/));
    assert.deepEqual(await tabs(page).locator("[aria-current='page']").allInnerTexts(), ["Overview"]);
    assert.equal((await tabs(page).getByRole("link").allInnerTexts()).at(-1), "Plan (unavailable)");
  });
  // A link to one task opens it, also a finished one that the filters leave out.
  await changed("content/tasks/T-9996-finished.md", "---\nid: T-9996\ntitle: Finished long ago\nstatus: done\nowner: me\nproject: ATLAS\ncreated: \"2026-12-01T00:00:00Z\"\nupdated: \"2026-12-01T00:00:00Z\"\n---\n", async () => {
    await go(url("ATLAS", "?tab=tasks&task=T-9996"));
    await openRecord(page, "Finished long ago");
  });

  for (const [from, to] of [
    ["/projects/ATLAS?tab=configuration", "/projects/ATLAS?tab=settings"],
    ["/projects/ATLAS?tab=access", "/projects/ATLAS?tab=settings#pj-access"],
    ["/library/project-context", "/projects"],
    ["/library/project-context?project=ATLAS", "/projects/ATLAS?tab=context"],
    ["/library/project-context?project=ATLAS&q=pay&sourceId=s1&view=raw", "/projects/ATLAS?item=s1&q=pay&tab=context&view=raw"],
  ]) {
    await page.goto(dashboard.base + from, { waitUntil: "load" });
    await settle(page);
    const at = new URL(page.url());
    at.searchParams.sort();
    assert.equal(at.pathname + at.search + at.hash, to, from);
  }
});

flow("project.mission-changes", desktop, async ({ page, go }) => {
  const follows = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/projects/events");
  await go(url("ATLAS", "?tab=missions"));
  await follows;
  // A mission is changed elsewhere while the page is open: its tab and the header follow by themselves.
  const active = async () => Number(/(\d+) active mission/.exec(await text(header(page)))?.[1]);
  await eventually(async () => assert.ok(await active()));
  const before = await active();
  await changed("content/missions/2026-12-04-made-meanwhile/README.md", "---\nstatus: active\nproject: ATLAS\ncreated: \"2026-12-04\"\n---\n\n# Made meanwhile\n", async () => {
    await body(page).getByText("Made meanwhile").waitFor();
    await eventually(async () => assert.equal(await active(), before + 1));
  });
  await body(page).getByText("Made meanwhile").waitFor({ state: "detached" });
});

flow("project.failures", desktop, async ({ page, go }) => {
  // One task that can't be read: the numbers say that they miss something, and why. No alert pushes the page down for it.
  await changed("content/tasks/T-9998-broken.md", "---\nid: [\n---\n", async () => {
    await go(url("ATLAS", "?tab=missions"));
    await eventually(async () => assert.match(await text(header(page).locator(".dodd-metric").filter({ hasText: "Open" })), /9\+.*1 task file can't be read/));
    assert.equal(await alerts(page).count(), 0);
    assert.match(await text(header(page).locator(".dodd-metric").filter({ hasText: "Done this week" })), /\d\+(?!.*last week)/);
    assert.match(await text(body(page)), /Payout rounding/);
  });
  // A mission that can't be read is named by the page and by the tab, and the others stay.
  await changed("content/missions/2026-12-03-damaged/README.md", "---\nproject: [\n---\n", async () => {
    await go(url("ATLAS", "?tab=missions"));
    await eventually(async () => assert.match(await text(alerts(page).last()), /1 mission can't be read: 2026-12-03-damaged/));
    assert.equal(await alerts(page).count(), 1, "said once");
    assert.match(await text(body(page)), /Payout rounding/);
  });
  // The folder can't be read: the tab says it once, with Retry. When that happens later the rows of before stay.
  const missions = path.join(ws, "content/missions");
  await go(url("ATLAS", "?tab=missions&sort=title"));
  await links(page).first().waitFor();
  fs.renameSync(missions, `${missions}-kept`);
  fs.writeFileSync(missions, "");
  try {
    put("content/tasks/T-9998-other.md", "---\nid: T-9998\ntitle: Another one\nstatus: todo\nowner: me\n---\n");
    await alerts(page).filter({ hasText: "Missions can't be read now. These are the ones from before." }).waitFor();
    assert.match(await text(body(page)), /Payout rounding/);
    await go(url("ATLAS", "?tab=missions&sort=title"));
    await eventually(async () => assert.deepEqual((await alerts(page).allInnerTexts()).map((t) => /Missions can't be read(?! now)/.test(t)), [true], "said once"));
    assert.doesNotMatch(await text(body(page)), /No missions/);
  } finally {
    fs.rmSync(missions);
    fs.renameSync(`${missions}-kept`, missions);
    fs.rmSync(path.join(ws, "content/tasks/T-9998-other.md"));
  }
  // The same for the tasks, which the header reads, too: one alert, in the words of the tab. A damaged file is named, and isn't "none".
  const tasks = path.join(ws, "content/tasks");
  fs.renameSync(tasks, `${tasks}-kept`);
  fs.writeFileSync(tasks, "");
  try {
    await go(url("ATLAS", "?tab=tasks&owner=me"));
    await eventually(async () => assert.deepEqual((await alerts(page).allInnerTexts()).map((t) => /Tasks can't be read(?! now)/.test(t)), [true], "said once"));
    assert.doesNotMatch(await text(body(page)), /No tasks/);
  } finally {
    fs.rmSync(tasks);
    fs.renameSync(`${tasks}-kept`, tasks);
  }
  await changed("content/tasks/T-9998-broken.md", "---\nkey: ATLAS-9998\nid: [\n---\n", async () => {
    await go(url("ATLAS", "?tab=tasks"));
    await eventually(async () => assert.match(await text(alerts(page)), /1 task can't be read: (ATLAS|T)-9998/));
  });
  await changed(".dodd/machine.yaml", "projects: [\n", async () => {
    await go(url());
    await eventually(async () => assert.match(await text(header(page)), /core folder not known/));
    // The further folders of sessions stand in this file, too, so the events may miss some.
    await eventually(async () => assert.match(await text(part(page, "Recent activity")), /Not all of it can be read: Sessions/));
    // Repaired: Retry brings it back. The header and the parts arrive one after the other.
    put(".dodd/machine.yaml", "version: 1\n");
    await alerts(page).first().getByRole("button", { name: "Retry" }).press("Enter");
    await eventually(async () => assert.match(await text(header(page)), /core no folder set/));
    await eventually(async () => assert.deepEqual(await alerts(page).allInnerTexts(), []));
  });
});

const part = (page, name) => body(page).getByRole("region", { name, exact: true });
const PARTS = ["Project facts", "Active missions", "Roadmap progress", "Agents working now", "Worktrees", "Recent tasks", "Recent activity"];

flow("project.overview", { server: "empty" }, async ({ page, phone, go }) => {
  const writes = [];
  page.on("request", (r) => { if (r.method() !== "GET") writes.push(`${r.method()} ${r.url()}`); });
  await go(url("ATLAS", "?tab=overview"));
  const says = (name, words) => eventually(async () => assert.match(await text(part(page, name)), words, name));
  await says("Project facts", /Settlement lag 1\.8 days ?· as of/);
  await says("Active missions", /Payout rounding.*On track/);
  await says("Roadmap progress", /Payments 2027.*2 of 4/);
  await says("Agents working now", /1 active.*Agent working now · 1[1-9] min/);
  await says("Worktrees", /3.*fix\/payout-retry.*Agent working now.*2 changed files.*feat\/refund-screen.*clean.*chore\/bump-deps.*merged, can be removed/);
  await says("Recent tasks", /Done|To do/);
  await says("Recent activity", /Task.*“?"?.*created/);
  assert.doesNotMatch(await text(body(page)), /elsewhere|Webhook/, "nothing of another project");
  assert.deepEqual(writes, [], "opening the Overview writes nothing");
  const href = (name, link) => part(page, name).getByRole("link", { name: link }).first().getAttribute("href");
  assert.equal(await href("Active missions", /Payout rounding/), "/projects/ATLAS?tab=overview&mission=2026-12-01-payout-rounding");
  assert.equal(await href("Active missions", "All missions"), "/projects/ATLAS?tab=missions");
  assert.equal(await href("Roadmap progress", /Payments 2027/), "/roadmaps/payments-2027");
  assert.equal(await href("Agents working now", new RegExp(`^${worked}|^Task`)), `/projects/ATLAS?tab=overview&task=${worked}`);
  assert.match(await href("Agents working now", /Agent working now/), /^\/sessions\?session=claude-code/);
  assert.equal(await href("Recent activity", "All activity"), "/activity?project=ATLAS");
  assert.equal(await part(page, "Worktrees").getByRole("button", { name: /^Copy path of core, / }).count(), 3);

  const places = await Promise.all(PARTS.map(async (name) => ({ name, ...(await part(page, name).boundingBox()) })));
  if (phone) {
    assert.deepEqual([...places].sort((a, b) => a.y - b.y).map((p) => p.name), PARTS, "one column, in this order");
    await expectTargets(page, { scope: ".dodd-project-overview", allow: ".dodd-row" });
    // An agent's link in a row is as tall as a finger, and the link of the row's title keeps as much beside it: also at a mission without a bar
    // between them, and with nothing that waits, whose link would make the line higher.
    const plain = "2026-12-06-no-bar", record = ".dodd/presence/agent-0001.json", agent = JSON.parse(fs.readFileSync(path.join(ws, record), "utf8"));
    const task = `---\nid: T-9996\ntitle: Nothing waits\nstatus: doing\nowner: me\nproject: ATLAS\nlinks: ["[[${plain}]]"]\ncreated: "2026-12-01T00:00:00Z"\nupdated: "2026-12-01T00:00:00Z"\n---\n`;
    await changed(`content/missions/${plain}/README.md`, "---\nstatus: active\nproject: ATLAS\n---\n\n# No bar\n", () => changed("content/tasks/T-9996-plain.md", task, () => changed(record, JSON.stringify({ ...agent, task: "T-9996" }), async () => {
      await go(url("ATLAS", "?tab=overview"));
      const row = part(page, "Active missions").locator(".dodd-row").filter({ hasText: "No bar" });
      await row.getByRole("link", { name: /Agent working now/ }).waitFor();
      assert.doesNotMatch(await text(row), /waiting/);
      const [title, link] = [await row.locator("[data-part='title']").first().boundingBox(), await row.getByRole("link", { name: /Agent working now/ }).boundingBox()];
      assert.ok(link.y >= title.y + title.height, `the title ends at ${title.y + title.height}, the agent's link begins at ${link.y}`);
      for (const name of ["Active missions", "Agents working now", "Worktrees"]) {
        const { height } = await part(page, name).getByRole("link", { name: /Agent working now/ }).first().boundingBox();
        assert.ok(height >= 44, `${name}: ${height} px`);
      }
      await expectAccessible(page, ".dodd-project-overview", ["target-size"]);
    })));
  } else {
    const now = places.filter((p) => ["Agents working now", "Worktrees", "Recent activity"].includes(p.name));
    assert.ok(now.every((p) => p.x > places[1].x + places[1].width), "what happens now stands on the right");
  }
  await expectNotClipped(page, { scope: "main" });
  await expectAccessible(page);
});

flow("project.overview-room", desktop, async ({ page, go, shot }) => {
  // Long titles of missions stand in one line and have the 400 px of the frame at least, whatever else their rows say.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const rows = part(page, "Active missions").locator(".dodd-row");
  const expectRoom = (oneLine) => eventually(async () => {
    const titles = await rows.evaluateAll((all) => all.map((row) => {
      const main = row.querySelector("[data-part='main']").getBoundingClientRect(), title = row.querySelector("[data-part='title']"), time = row.querySelector("time").getBoundingClientRect();
      return { room: Math.round(main.width), lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)), cut: title.scrollHeight > title.clientHeight + 1, oneLine: time.top < main.bottom };
    }));
    assert.ok(titles.length === 2 && titles.every((t) => t.room >= 400 && t.lines === 1 && !t.cut && t.oneLine === oneLine), JSON.stringify(titles));
  });
  const long = "The payouts of the three banks are booked once, also after a timeout", mission = (title) => `---\nstatus: active\nproject: ATLAS\ncreated: "2026-12-04"\n---\n\n# ${title}\n`;
  await changed("content/missions/2026-12-04-long-title/README.md", mission(long), () => changed("content/missions/2026-12-01-payout-rounding/README.md", mission(long), async () => {
    await go(url("ATLAS", "?tab=overview"));
    await eventually(async () => assert.equal(await rows.filter({ hasText: long }).count(), 2));
    await expectRoom(true);
    await expectNotClipped(page, { scope: "main" });
    await shot("overview-long-titles");

    // One of them with all that a row can say: a bar, an agent and something that waits.
    const file = `content/tasks/${fs.readdirSync(path.join(ws, "content", "tasks")).find((name) => name.startsWith(worked))}`, roadmap = "content/roadmaps/bank-payouts";
    put(`${roadmap}/README.md`, "---\ntype: roadmap\ntitle: Bank payouts\n---\n");
    put(`${roadmap}/streams/once.yaml`, 'stream: once\ntitle: Booked once\nmission: missions/2026-12-04-long-title\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { id: a, title: Find them, status: done }\n      - { id: b, title: Book them, status: todo }\n');
    try {
      await changed(file, fs.readFileSync(path.join(ws, file), "utf8").replace("\nproject: ATLAS\n", '\nproject: ATLAS\nlinks: ["[[2026-12-04-long-title]]"]\n'), async () => {
        await go(url("ATLAS", "?tab=overview"));
        const full = rows.filter({ hasText: "waiting" });
        await eventually(async () => assert.match(await text(full), /1 of 2.*Agent working now · \d+ min.*\d waiting/));
        await expectRoom(false);
        await shot("overview-full-row");
        for (const width of [1960, 2060]) {
          await page.setViewportSize({ width, height: 1080 });
          await expectRoom(false);
        }
        await page.setViewportSize({ width: 2100, height: 1080 });
        await expectRoom(true);
        await shot("overview-full-row-2100");
        // Also beside the longest key there is, and in one column beside an open record.
        const roomy = () => eventually(async () => {
          const room = await rows.evaluateAll((all) => {
            const keys = all.map((row) => [...row.querySelectorAll("[data-part='key'] *, [data-part='key']")].findLast((e) => e.textContent === "ATLAS"));
            for (const key of keys) key.textContent = "LONGESTKEY";
            const rooms = all.map((row) => Math.round(row.querySelector("[data-part='main']").getBoundingClientRect().width));
            for (const key of keys) key.textContent = "ATLAS";
            return rooms;
          });
          assert.ok(room.length === 2 && room.every((px) => px >= 400), room.join());
        });
        for (const width of [2100, 2060, 1960, 1920]) {
          await page.setViewportSize({ width, height: 1080 });
          await roomy();
        }
        await go(url("ATLAS", "?tab=overview&mission=2026-12-01-payout-rounding"));
        await page.locator(".dodd-panel").waitFor();
        for (const width of [1780, 1800, 1920]) {
          await page.setViewportSize({ width, height: 1080 });
          await roomy();
        }
        await shot("overview-full-row-record");
      });
    } finally { fs.rmSync(path.join(ws, roadmap), { recursive: true }); }
  }));
});

flow("project.worktrees", desktop, async ({ page, go }) => {
  // More than five: the rest opens here, so only those of this project are there.
  const scan = JSON.parse(fs.readFileSync(path.join(ws, "scan.json"), "utf8"));
  await changed("scan.json", JSON.stringify({ ...scan, rows: [...scan.rows, ...[1, 2, 3, 4].map((n) => tree(`feat/more-${n}`, {}))] }), async () => {
    await go(url());
    const rows = part(page, "Worktrees").getByRole("button", { name: /^Copy path of core, / });
    await eventually(async () => assert.equal(await rows.count(), 5));
    await part(page, "Worktrees").getByRole("button", { name: "Show all 7" }).press("Enter");
    await eventually(async () => assert.equal(await rows.count(), 7));
    await part(page, "Worktrees").getByRole("button", { name: "Show fewer" }).press("Enter");
    await eventually(async () => assert.equal(await rows.count(), 5));
  });
});

flow("project.rows", { server: "empty" }, async ({ page, phone, go }) => {
  if (!phone) await page.setViewportSize({ width: 1920, height: 1080 });
  const TASK = /Task \d+ of ATLAS/;
  const lists = body(page).locator(".dodd-page > [data-part='list']");
  // A press on each kind of row opens what the row names beside the tab, or on a page of its own, and Back returns to the row.
  for (const [name, row, param] of [["Active missions", /Payout rounding/, "mission"], ["Recent tasks", TASK, "task"], ["Agents working now", TASK, "task"], ["Recent activity", TASK, "task"], ["Roadmap progress", /Payments 2027/, null]]) {
    await go(url("ATLAS", "?tab=overview"));
    const link = part(page, name).getByRole("link").filter({ hasText: row }).first();
    const title = row.exec(await text(link))[0];
    await link.scrollIntoViewIfNeeded();
    const words = (await link.textContent()).trim();
    await link.click();
    if (param) {
      await openRecord(page, title);
      const at = new URL(page.url());
      assert.deepEqual([at.pathname, at.searchParams.get("tab"), at.searchParams.has(param)], ["/projects/ATLAS", "overview", true], name);
      if (phone) assert.equal(await header(page).isVisible(), false, "the record is the page");
      else await eventually(async () => assert.ok((await body(page).locator(".dodd-panel").boundingBox()).x >= (await lists.boundingBox()).x + (await lists.boundingBox()).width, "beside the tab"));
    } else await page.waitForURL((u) => u.pathname === "/roadmaps/payments-2027");
    await page.goBack();
    await opened(page, "Overview", "overview");
    assert.equal(new URL(page.url()).search, "?tab=overview");
    if (param) await eventually(async () => assert.equal((await focused(page)).trim(), words, `${name}: the focus is on the row again`));
  }
  // What leads to another page says so, and a press on the arrow is one on the row.
  assert.equal(await part(page, "Roadmap progress").locator("li > svg").count(), 1);
  assert.equal(await part(page, "Recent activity").locator(".dodd-row").filter({ hasText: TASK }).first().locator("[data-part='cell'] > svg").count(), 0);
  await go(url("ATLAS", "?tab=roadmaps"));
  const away = body(page).locator(".dodd-row").filter({ hasText: "Payments 2027" }).locator("[data-part='actions'] > svg");
  await away.evaluate((e) => e.scrollIntoView({ block: "center" }));
  const arrow = await away.boundingBox();
  await page.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
  await page.waitForURL((u) => u.pathname === "/roadmaps/payments-2027");
});

// Its rows are narrow beside another column: a long title gives way there, not what happened.
flow("project.long-activity", { server: "empty" }, async ({ page, phone, go }) => {
  const now = new Date().toISOString(), log = `.dodd/activity/${now.slice(0, 7)}.jsonl`;
  const title = "A title that goes on for as long as anybody could type it and a bit further still, until nobody reads it";
  const kept = fs.existsSync(path.join(ws, log)) ? fs.readFileSync(path.join(ws, log), "utf8") : "";
  const line = JSON.stringify({ at: now, kind: "task.edited", ref: "T-0191", title: "T-0191", detail: "due", due: { from: null, to: `${now.slice(0, 4)}-12-24` }, actor: "claude", via: "mcp" });
  const task = `---\nid: T-0191\nkey: ATLAS-191\ntitle: "${title}"\nstatus: todo\nowner: me\nproject: ATLAS\ncreated: "${now}"\nupdated: "${now}"\n---\n\nMade up.\n`;
  await changed("content/tasks/T-0191-long.md", task, () => changed(log, `${kept}${line}\n`, async () => {
    for (const width of phone ? [390, 360] : [1920, 1680, 1440, 1280, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      await go(url("ATLAS", "?tab=overview"));
      const name = part(page, "Recent activity").locator(".dodd-row").filter({ hasText: "ATLAS-191" }).locator("[data-part='title']").first();
      await name.waitFor();
      assert.equal(await name.textContent(), `ATLAS-191 "${title}" due date set to 24 Dec`, "all of it is there");
      assert.equal(await name.evaluate((e) => e.scrollHeight > e.clientHeight + 1), false, `${width}: what happened can be seen`);
    }
  }));
});

flow("project.panel", { server: "empty" }, async ({ page, phone, go }) => {
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  const slug = "2026-12-01-payout-rounding", panel = page.locator(".dodd-panel"), searchOf = () => new URL(page.url()).search;
  await changed("content/tasks/T-9997-rounding.md", `---\nid: T-9997\ntitle: Round the last cent\nstatus: todo\nowner: me\nproject: ATLAS\nlinks: ["[[${slug}]]"]\ncreated: "2026-12-01T00:00:00Z"\nupdated: "2026-12-01T00:00:00Z"\n---\n`, async () => {
    await go(url("ATLAS", "?tab=missions"));
    await body(page).getByRole("link", { name: /Payout rounding/ }).click();
    await openRecord(page, "Payout rounding");
    assert.equal(searchOf(), `?tab=missions&mission=${slug}`);
    await expectAccessible(page);
    await expectHeadings(page);
    await expectNotClipped(page, { scope: "main" });
    // Beside its tasks, which open here, a question says that it leads to Review.
    const asked = { id: "Q-0000009997", question: "Round up or down?", options: ["Up", "Down"], allow_other: true, asked_by: { kind: "task", ref: "T-9997" }, task_id: "T-9997", created: hoursAgo(1) };
    await changed(".dodd/decisions/Q-0000009997.json", JSON.stringify(asked), async () => {
      await go(url("ATLAS", `?tab=missions&mission=${slug}`));
      const question = panel.locator(".dodd-row").filter({ hasText: "Round up or down?" });
      await question.locator("[data-part='actions'] > svg").waitFor();
      assert.equal(await panel.locator(".dodd-row").filter({ hasText: "Round the last cent" }).first().locator("[data-part='actions']").count(), 0);
    });
    await go(url("ATLAS", "?tab=missions"));
    await body(page).getByRole("link", { name: /Payout rounding/ }).click();
    await openRecord(page, "Payout rounding");

    // Its task takes the mission's place, and from there the mission the task's. What has just appeared takes a press for the second one of a
    // double click, so each waits as long as a hand does.
    await settled(page);
    await panel.getByRole("link", { name: /Round the last cent/ }).first().click();
    await panel.filter({ has: page.getByRole("heading", { name: /Round the last cent/ }) }).waitFor();
    assert.equal(searchOf(), "?tab=missions&task=T-9997");
    await settled(page);
    await panel.getByRole("link", { name: "Payout rounding" }).click();
    await panel.filter({ has: page.getByRole("heading", { name: /Payout rounding/ }) }).waitFor();
    assert.equal(searchOf(), `?tab=missions&mission=${slug}`);
    // One Back leads to the tab, to the row that was pressed first.
    await page.goBack();
    await panel.waitFor({ state: "detached" });
    assert.equal(searchOf(), "?tab=missions");
    await eventually(async () => assert.match(await focused(page), /Payout rounding/));

    // Escape closes, too, and what was filtered stays.
    await go(url("ATLAS", "?tab=tasks&status=todo"));
    await body(page).getByRole("link", { name: /Round the last cent/ }).click();
    await openRecord(page, "Round the last cent");
    assert.equal(searchOf(), "?tab=tasks&status=todo&task=T-9997");
    // The file of the project is damaged meanwhile: the page of before stays, and the record with it.
    await changed("content/projects/atlas/project.yaml", "version: 1\nkey: [\n", async () => {
      put("content/tasks/T-9998-other.md", "---\nid: T-9998\ntitle: Another one\nstatus: todo\nowner: me\n---\n");
      await alerts(page).filter({ hasText: "can't be read now. This is from before." }).waitFor({ state: "attached" });
      assert.equal(await panel.count(), 1);
    });
    fs.rmSync(path.join(ws, "content/tasks/T-9998-other.md"));
    if (!phone) assert.equal(await body(page).getByRole("link", { name: "Open in Tasks" }).getAttribute("href"), "/tasks?status=todo&project=ATLAS");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(searchOf(), "?tab=tasks&status=todo");
    await eventually(async () => assert.match(await focused(page), /Round the last cent/));

    // An address names it, also one from before the panel stood here.
    await go(url("ATLAS", `?tab=missions&mission=${slug}`));
    await openRecord(page, "Payout rounding");
    assert.equal(new URL(page.url()).pathname, "/projects/ATLAS");
    // Another tab takes the record's place.
    if (!phone) {
      await tab(page, "Tasks").click();
      await opened(page, "Tasks", "tasks");
      assert.equal(await panel.count(), 0);
    }
  });
});

const titles = async (page) => (await links(page).allTextContents()).sort();
const box = (page, name) => body(page).locator(".dodd-toolbar").getByRole("combobox", { name, exact: true });
/** On a phone the filters stand behind a button. */
const filters = async (page, phone) => { if (phone) await body(page).locator(".dodd-toolbar").getByRole("button", { name: /^Filters/ }).click(); };

flow("project.lists", { server: "empty" }, async ({ page, phone, go }) => {
  if (!phone) await page.setViewportSize({ width: 1920, height: 1080 });
  await changed("content/missions/2026-12-05-over/README.md", "---\nstatus: complete\nproject: ATLAS\n---\n\n# Long over\n", async () => {
    // The same filters give the same rows as the page of all of them, where the link leads with them. No control and no number is about another project.
    for (const [id, all, names, queries] of [
      ["tasks", "Tasks", ["Owner", "Status", "Sort"], ["", "&status=all", "&due=overdue", "&status=done&closed=7d", "&q=task+1&sort=title"]],
      ["missions", "Missions", ["Status", "Sort"], ["", "&status=all", "&q=over&status=complete"]],
      ["roadmaps", "Roadmaps", ["Status"], ["", "&q=payments"]],
    ]) {
      for (const query of queries) {
        await go(url("ATLAS", `?tab=${id}${query}`));
        await links(page).first().waitFor();
        const [here, said] = [await titles(page), await count(page)], [found, of] = said.split(" of ").map(Number);
        if (said) assert.ok(found === here.length && of >= found, `${id}${query}: ${said}, ${here.length} rows`);
        const link = body(page).getByRole("link", { name: `Open in ${all}` });
        assert.equal(new URL(await link.getAttribute("href"), dashboard.base).search, `?${query.slice(1)}${query && "&"}project=ATLAS`, `${id}${query}`);
        await link.click();
        await page.waitForURL((u) => u.pathname === `/${id}`);
        await eventually(async () => assert.deepEqual(await titles(page), here, `${id}${query}`));
        await page.goBack();
        await opened(page, all, id);
        assert.equal(search(page), `?tab=${id}${query}`, "Back returns to the filters");
      }
      await go(url("ATLAS", `?tab=${id}`));
      await links(page).first().waitFor();
      await filters(page, phone);
      const said = async (name) => (phone ? (await text(body(page).locator(".dodd-toolbar"))).includes(name) : (await box(page, name).count()) === 1);
      for (const name of names) assert.ok(await said(name), `${id}: ${name}`);
      assert.equal(await said("Project"), false, `${id}: its project is fixed`);
      await expectNotClipped(page, { scope: "main" });
      await expectAccessible(page);
      if (phone) await expectTargets(page, { scope: ".dodd-project > [data-part='tab']", allow: ".dodd-row" });
    }
  });

  // A search stays in the address, and nothing that matches says so with the way back.
  await go(url("ATLAS", "?tab=tasks"));
  await links(page).first().waitFor();
  const before = await titles(page);
  await page.getByRole("searchbox", { name: "Search tasks" }).fill("nothing like it");
  await body(page).getByText("No tasks match these filters").waitFor();
  await eventually(async () => assert.equal(new URL(page.url()).searchParams.get("q"), "nothing like it"));
  await body(page).locator(".dodd-empty").getByRole("button", { name: "Clear filters" }).press("Enter");
  await eventually(async () => assert.deepEqual([await titles(page), search(page)], [before, "?tab=tasks"]));
  // The board, and back to the list.
  if (phone) return;
  await body(page).getByRole("link", { name: "Board" }).click();
  await eventually(async () => assert.equal(search(page), "?tab=tasks&view=board"));
  const cards = body(page).locator(".dodd-board [data-part='card']");
  await cards.first().waitFor();
  const words = await cards.allInnerTexts();
  assert.ok(words.length >= before.length && words.every((w) => w.includes("of ATLAS")), "only cards of this project");
  assert.match(await text(header(page)), /Payments platform/);
  await cards.first().getByRole("link").click();
  await page.locator(".dodd-panel").waitFor();
  assert.deepEqual([new URL(page.url()).pathname, new URL(page.url()).searchParams.get("view")], ["/projects/ATLAS", "board"]);
  await page.goBack();
  await body(page).getByRole("link", { name: "List" }).click();
  await eventually(async () => assert.deepEqual(await titles(page), before));
});

/** Where the focus is among the rows of the tab. */
const focusedRow = (page) => body(page).locator("[data-part='rows'] .dodd-row").evaluateAll((all) => all.findIndex((row) => row.contains(document.activeElement)));
flow("project.keys", desktop, async ({ page, go }) => {
  await changed("content/missions/2026-12-05-second/README.md", "---\nstatus: active\nproject: ATLAS\n---\n\n# Second mission\n", async () => {
    for (const [id, param] of [["tasks", "task"], ["missions", "mission"]]) {
      await go(url("ATLAS", `?tab=${id}`));
      await body(page).locator(".dodd-row").nth(1).waitFor();
      for (const [key, row] of [["j", 0], ["j", 1], ["k", 0]]) {
        await page.keyboard.press(key);
        await eventually(async () => assert.equal(await focusedRow(page), row, `${id}: ${key}`));
      }
      // With a record open they open the next one, beside the same tab.
      await page.keyboard.press("Enter");
      await page.locator(".dodd-panel").waitFor();
      await settled(page);
      const open = () => new URL(page.url()).searchParams.get(param), first = open();
      await page.keyboard.press("j");
      await eventually(async () => assert.ok(open() && open() !== first, `${id}: the next one is open`));
      assert.equal(new URL(page.url()).searchParams.get("tab"), id);
    }
  });
});

flow("project.mission-waits", { server: "empty" }, async ({ page, phone, go }) => {
  // An idea from a session of the mission: it has no project, so Review with this project as the filter wouldn't show it.
  const slug = "2026-12-01-payout-rounding", source = `missions/${slug}/sessions/2026-12-02-rounding/interaction-log.md`;
  const idea = (n, title) => ({ cid: `p-wait-${n}`, status: "pending", source: { kind: "log", path: source, session: "2026-12-02-rounding", date: "2026-12-02" }, draft: { title, summary: `${title}.`, layer: "core", evidence: [] }, mentions: [], created: hoursAgo(n) });
  const waits = () => part(page, "Active missions").getByRole("link", { name: /^\d waiting: Payout rounding$/ });
  const queue = (...items) => JSON.stringify({ version: 1, seen: {}, items });
  await changed(".dodd/proposals/queue.json", queue(idea(1, "Round half to even")), async () => {
    await go(url("ATLAS", "?tab=overview"));
    await eventually(async () => assert.equal(await waits().textContent(), "1 waiting"));
    await waits().click();
    await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("item") === "proposal:p-wait-1");
    await openRecord(page, "Round half to even");
  });
  // Several: the mission opens, which names each of them.
  await changed(".dodd/proposals/queue.json", queue(idea(1, "Round half to even"), idea(2, "Keep the sixth digit")), async () => {
    await go(url("ATLAS", "?tab=overview"));
    await eventually(async () => assert.equal(await waits().textContent(), "2 waiting"));
    await waits().click();
    await openRecord(page, "Keep the sixth digit");
    await openRecord(page, "Round half to even");
    assert.equal(new URL(page.url()).searchParams.get("mission"), slug);
    if (phone) return; // there the open record covers the rows
    // It takes the place of a record that is open already, as the title of the row does: one Back leads to the tab.
    await go(url("ATLAS", "?tab=overview"));
    await part(page, "Recent tasks").locator(".dodd-row a").first().click();
    await page.waitForURL((u) => u.searchParams.has("task"));
    await settled(page);
    await waits().click();
    await openRecord(page, "Keep the sixth digit");
    await page.goBack();
    await eventually(() => assert.equal(search(page), "?tab=overview"));
  });
});

flow("project.create", desktop, async ({ page, go }) => {
  const dialog = page.getByRole("dialog", { name: "Create task" }), title = dialog.getByRole("textbox", { name: /^Title/ }), project = dialog.getByRole("combobox", { name: "Project", exact: true });
  const open = async () => {
    await links(page).first().waitFor();
    await body(page).locator(".dodd-toolbar").getByRole("button", { name: "Create task" }).click();
    await dialog.waitFor();
    await settled(page);
  };
  const drop = () => { for (const name of fs.readdirSync(path.join(ws, "content/tasks"))) if (fs.readFileSync(path.join(ws, "content/tasks", name), "utf8").includes("title: Made in the tab")) fs.rmSync(path.join(ws, "content/tasks", name)); };
  // Begun in ORBIT: in ATLAS the form still says so.
  await go(url("ORBIT", "?tab=tasks"));
  await open();
  assert.match(await project.inputValue(), /Webhook/);
  await title.fill("Meant for ORBIT");
  await title.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await go(url("ATLAS", "?tab=tasks&sort=title"));
  await open();
  assert.deepEqual([await title.inputValue(), /Webhook/.test(await project.inputValue())], ["Meant for ORBIT", true]);
  await dialog.getByRole("button", { name: "Cancel" }).press("Enter");
  await dialog.getByRole("button", { name: "Discard" }).press("Enter");
  await dialog.waitFor({ state: "detached" });
  // A new one has this project. What the server refuses is said, and what was typed stays.
  await open();
  assert.match(await project.inputValue(), /Payments platform/);
  await title.fill("Made in the tab");
  const refuse = (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The file is locked" }) }) : route.fallback());
  await page.route("**/api/tasks", refuse);
  await dialog.getByRole("button", { name: "Create task", exact: true }).press("Enter");
  await dialog.getByText("The task was not created: The file is locked").waitFor();
  assert.equal(await title.inputValue(), "Made in the tab");
  await page.unroute("**/api/tasks", refuse);
  try {
    await dialog.getByRole("button", { name: "Create task", exact: true }).press("Enter");
    await openRecord(page, "Made in the tab");
    const at = new URL(page.url());
    assert.deepEqual([at.pathname, at.searchParams.get("tab"), at.searchParams.get("sort")], ["/projects/ATLAS", "tasks", "title"], "beside this tab, with its filters");
    await eventually(async () => assert.ok((await titles(page)).some((t) => t.includes("Made in the tab"))));
    // It goes to another project while it is open: it leaves the list, and the record stays.
    const file = fs.readdirSync(path.join(ws, "content/tasks")).map((name) => path.join(ws, "content/tasks", name)).find((f) => fs.readFileSync(f, "utf8").includes("title: Made in the tab"));
    // In one step, as Dodd writes it: a reading in the middle of a write in place finds half a file, and the record says it can't be read.
    fs.writeFileSync(`${file}.new`, fs.readFileSync(file, "utf8").replace("project: ATLAS", "project: ORBIT"));
    fs.renameSync(`${file}.new`, file);
    await eventually(async () => assert.ok(!(await titles(page)).some((t) => t.includes("Made in the tab"))));
    assert.match(await text(page.locator(".dodd-panel")), /Made in the tab/);
  } finally {
    drop();
  }
});

flow("project.record-room", { server: "empty" }, async ({ page, phone, go }) => {
  const panel = page.locator(".dodd-panel");
  const task = links(page).filter({ hasText: /Task \d+ of ATLAS/ });
  if (phone) {
    // From far down the Overview: the record starts at its top, with Back in view.
    for (const at of ["?tab=overview", "?tab=tasks"]) {
      await go(url("ATLAS", at));
      const row = at === "?tab=overview" ? part(page, "Recent tasks").getByRole("link").filter({ hasText: /Task \d+ of ATLAS/ }).last() : task.last();
      await row.scrollIntoViewIfNeeded();
      await row.click();
      await panel.waitFor();
      await settled(page);
      const seen = await page.evaluate(() => ({ app: document.querySelector(".app").scrollTop, bar: document.querySelector(".topbar").getBoundingClientRect().top, panel: document.querySelector(".dodd-panel").getBoundingClientRect().top }));
      assert.ok(seen.bar >= -1 && seen.panel >= 0, `${at}: ${JSON.stringify(seen)}`);
      await expectTargets(page, { scope: ".dodd-panel" });
    }
    return;
  }
  for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    for (const at of ["?tab=tasks", "?tab=overview"]) {
      await go(url("ATLAS", at));
      await (at === "?tab=tasks" ? task.first() : part(page, "Recent tasks").getByRole("link").filter({ hasText: /Task \d+ of ATLAS/ }).first()).click();
      await panel.waitFor();
      const room = () => page.evaluate(() => { const [p, m] = [".dodd-panel", "main"].map((s) => document.querySelector(s).getBoundingClientRect()); return { top: Math.round(p.top - m.top), end: Math.round(p.bottom - m.bottom) }; });
      const say = (r) => `${at} at ${width}: ${JSON.stringify(r)}`;
      // The record ends where the window does, before and after the page is scrolled, and its own end can be reached without that.
      await eventually(async () => { const r = await room(); assert.ok(r.top >= 0 && Math.abs(r.end) <= 1, say(r)); });
      await panel.evaluate((e) => { e.scrollTop = e.scrollHeight; });
      const last = await panel.getByRole("button", { name: "Delete" }).first().evaluate((e) => document.querySelector("main").getBoundingClientRect().bottom - e.getBoundingClientRect().bottom);
      assert.ok(last >= 0, `${at} at ${width}: Delete is ${-last}px below the window`);
      const far = await page.locator("main").evaluate((e) => { e.scrollTop = 200; return e.scrollTop; });
      if (far) await eventually(async () => { const r = await room(); assert.ok(Math.abs(r.end) <= 1, say(r)); });
    }
    if (width === 1440) { await expectAccessible(page); await expectNotClipped(page, { scope: "main" }); }
  }
});

flow("project.record-page", desktop, async ({ page, go }) => {
  // A mission's own page, from the tab: its trail names the project and leads to it, and Back returns to the record in the tab.
  await go(url("ATLAS", "?tab=missions&sort=title"));
  await body(page).getByRole("link", { name: /Payout rounding/ }).click();
  await openRecord(page, "Payout rounding");
  await settled(page);
  const at = search(page);
  await page.locator(".dodd-panel").getByRole("link", { name: "Open full page" }).click();
  await page.waitForURL((u) => u.pathname === "/missions/2026-12-01-payout-rounding");
  const trail = page.getByRole("navigation", { name: "Location" });
  await eventually(async () => assert.deepEqual(await trail.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href")])), [["Projects", "/projects"], ["ATLAS", "/projects/ATLAS"]]));
  await page.goBack();
  await openRecord(page, "Payout rounding");
  assert.equal(search(page), at);
  await go(url("ATLAS", "?tab=roadmaps&q=payments"));
  await body(page).getByRole("link", { name: /Payments 2027/ }).click();
  await page.waitForURL((u) => u.pathname === "/roadmaps/payments-2027");
  await eventually(async () => assert.deepEqual(await trail.getByRole("link").allTextContents(), ["Projects", "ATLAS"]));
  await page.goBack();
  await opened(page, "Roadmaps", "roadmaps");
  assert.equal(search(page), "?tab=roadmaps&q=payments");
});

const UNREAD = /can't be read|Not all of it can be read/;
flow("project.parts", desktop, async ({ page, go }) => {
  // Each source damaged by itself: its part says so, and no other part does but the one that needs it, too: checkpoints are steps of a
  // roadmap, the project of an event and of an agent is its task's, and who uses a worktree is an agent.
  for (const [rel, name, ...also] of [
    ["content/projects/atlas/_local/widgets/lag.json", "Project facts"], ["content/missions/2026-12-03-damaged/README.md", "Active missions"], ["content/roadmaps/broken/roadmap.json", "Roadmap progress", "Active missions"],
    ["content/tasks/T-9998-broken.md", "Recent tasks", "Agents working now", "Recent activity"], [".dodd/presence/agent-0001.json", "Agents working now", "Worktrees"], ["scan.json", "Worktrees"],
  ]) {
    await changed(rel, rel.endsWith(".md") ? "---\nproject: [\n---\n" : "{", async () => {
      await go(url("ATLAS", "?tab=overview"));
      await eventually(async () => assert.match(await text(part(page, name)), UNREAD, `${rel}: ${name}`));
      await eventually(async () => assert.equal(await body(page).locator(".dodd-skeleton").count(), 0));
      const others = [];
      for (const other of PARTS) if (other !== name && await part(page, other).count() && UNREAD.test(await text(part(page, other)))) others.push(other);
      assert.deepEqual(others, also, `${rel}: who says so beside ${name}`);
    });
  }
});

// What the project says of a value stands at it; one that isn't there yet is not told as one that can't be read.
flow("project.values", { server: "empty" }, async ({ page, go }) => {
  const file = (id) => `content/projects/atlas/_local/widgets/${id}.json`;
  const said = (id, value, status) => put(file(id), JSON.stringify({ value, unit: "h", status, updatedAt: hoursAgo(1) }));
  const ids = ["backup", "queue", "later", "broken"];
  await changed("content/projects/atlas/project.yaml", atlas(Object.fromEntries(ids.map((id) => [id, `{file: ${id}.json}`]))), async () => {
    try {
      said("backup", 41, "warn");
      said("queue", 9, "danger");
      put(file("broken"), "{");
      await go(url("ATLAS", "?tab=overview"));
      const value = async (label) => text(part(page, "Project facts").locator(".dodd-value-widget").filter({ hasText: label }));
      await eventually(async () => assert.match(await value("Backup"), /^Backup Warning 41 h ?· as of /));
      assert.match(await value("Queue"), /^Queue Problem 9 h ?· as of /);
      assert.deepEqual([await value("Later"), await value("Broken")], ["Later No value yet", "Broken Value unavailable"]);
      assert.match(await text(part(page, "Project facts")), /Not all of it can be read: Broken(?!, Later)/);
      await expectNotClipped(page, ".dodd-value-widget");
      await expectAccessible(page);
    } finally {
      for (const id of ids) fs.rmSync(path.join(ws, file(id)), { force: true });
    }
  });
});

flow("project.without-worktrees", desktop, async ({ page, go }) => {
  // Without a pack that says whose a worktree is, the Overview has no such part and no word about it. An older pack gives rows without the facts.
  const older = JSON.stringify({ cached: true, fetchedAt: hoursAgo(1), stale: false, rows: [{ key: "fix/payout-retry", type: "worktree", title: "fix/payout-retry" }] });
  for (const [rel, content] of [["scan.json", older], ["dodd.config.yaml", "moduleRoots: []\n"]]) {
    await changed(rel, content, () => eventually(async () => {
      await go(url("ATLAS", "?tab=overview"));
      await part(page, "Recent activity").getByRole("link").first().waitFor();
      assert.equal(await body(page).locator(".dodd-skeleton").count(), 0);
      assert.equal(await part(page, "Worktrees").count(), 0, rel);
      assert.doesNotMatch(await text(body(page)), /worktree/i, rel);
      assert.deepEqual(await alerts(page).allInnerTexts(), [], rel);
    }));
  }
  // The dashboard looks for a change of the packs every two seconds, so the page is opened until it has seen this one.
  await eventually(async () => { await go(url("ATLAS", "?tab=overview")); await part(page, "Worktrees").getByText("fix/payout-retry").first().waitFor({ timeout: 2_000 }); });
});

flow("project.quiet", desktop, async ({ page, go }) => {
  await go(url("STILL"));
  await eventually(async () => assert.match(await text(header(page)), /STILL Quiet Nothing yet No activity yet/));
  assert.match(await text(header(page).locator(".dodd-metric").filter({ hasText: "Open" })), /0/);
  await go(url("STILL", "?tab=overview"));
  for (const [name, words] of [["Active missions", "No missions yet"], ["Roadmap progress", "No roadmaps yet"], ["Recent tasks", "No tasks yet"], ["Agents working now", "No agent works on it now"], ["Recent activity", "Nothing happened yet"]]) await part(page, name).getByText(words).waitFor();
  assert.equal(await part(page, "Project facts").count(), 0, "without widgets there are no facts");
  for (const id of ["overview", "tasks", "missions", "roadmaps", "context", "settings"]) {
    await go(url("STILL", `?tab=${id}`));
    await eventually(async () => assert.ok((await text(body(page))).length > 10, `${id} says something`));
    assert.equal(await alerts(page).filter({ hasText: "can't be read" }).count(), 0, id);
  }
});

flow("project.long", desktop, async ({ page, go }) => {
  for (const css of ["", LARGE]) {
    for (const key of ["MANY", "WORDY"]) {
      for (const width of [1920, 1280, 390]) {
        await page.setViewportSize({ width, height: 1080 });
        await go(url(key));
        if (css) await page.addStyleTag({ content: css });
        await tabs(page).waitFor();
        const over = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, .dodd-project")].map((e) => e.scrollWidth - e.clientWidth)));
        assert.ok(over < 1, `${key} at ${width}${css && ", large text"}: ${over}px too wide`);
        await expectNotClipped(page, { scope: "main" });
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(url("MANY"));
  const more = header(page).getByRole("button", { name: "10 more" });
  await more.click();
  await header(page).getByText("repository-12").waitFor();
  assert.equal(await header(page).getByRole("button", { name: "Show fewer" }).getAttribute("aria-expanded"), "true");
});

/** Another task is written, as an agent would do it: the open page reads again. */
const meanwhile = (run) => changed("content/tasks/T-9997-meanwhile.md", "---\nid: T-9997\ntitle: Made meanwhile\nstatus: todo\nowner: me\nproject: ATLAS\ncreated: \"2026-12-01T00:00:00Z\"\nupdated: \"2026-12-01T00:00:00Z\"\n---\n", run);

flow("project.typed", desktop, async ({ page, go }) => {
  await go(`${dashboard.base}/projects`);
  await page.getByRole("link", { name: /Payments platform/ }).first().click();
  await tab(page, "Missions").click();
  await opened(page, "Missions", "missions");
  await tab(page, "Settings").click();
  await opened(page, "Settings", "settings");
  const about = page.getByLabel("Description");
  await about.fill("Half a senten");
  // Another file changes and the page reads again: what was typed stays.
  const read = page.waitForResponse((r) => r.url().includes("/projects/ATLAS") && r.request().method() === "GET");
  await meanwhile(async () => {
    await read;
    await eventually(async () => assert.match(await text(header(page).locator(".dodd-metric").filter({ hasText: "Open" })), /10/));
    assert.equal(await about.inputValue(), "Half a senten");
  });
  // It also stays on another tab and after Back, so nothing asks.
  for (const leave of [async () => { await tab(page, "Tasks").click(); await opened(page, "Tasks", "tasks"); }, () => page.goBack()]) {
    await leave();
    assert.equal(await page.getByRole("alertdialog").count(), 0);
    await go(url("ATLAS", "?tab=missions"));
    await tab(page, "Settings").click();
    await opened(page, "Settings", "settings");
    await eventually(async () => assert.equal(await about.inputValue(), "Half a senten"));
  }
});

flow("project.unread", desktop, async ({ page, go }) => {
  await go(url("ATLAS", "?tab=settings"));
  const about = page.getByLabel("Description");
  await about.fill("Half a senten");
  // Its file can't be read for a moment: the page stays, says so, and keeps what was typed.
  await changed("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: [\n", () => meanwhile(async () => {
    await alerts(page).filter({ hasText: "Payments platform can't be read now. This is from before." }).waitFor();
    assert.equal(await about.inputValue(), "Half a senten");
  }));
  await alerts(page).first().getByRole("button", { name: "Retry" }).press("Enter");
  await eventually(async () => assert.deepEqual(await alerts(page).filter({ hasText: "from before" }).allInnerTexts(), []));
  assert.equal(await about.inputValue(), "Half a senten");
  // A list that was filtered since the last read is the same page: its rows stay, too.
  await go(url("ATLAS", "?tab=tasks"));
  await links(page).first().waitFor();
  await body(page).getByRole("searchbox").first().fill("Task 1");
  await page.waitForURL((u) => u.searchParams.get("q") === "Task 1");
  const rows = await links(page).allInnerTexts();
  assert.ok(rows.length);
  await changed("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: [\n", () => meanwhile(async () => {
    await alerts(page).filter({ hasText: "Payments platform can't be read now. This is from before." }).waitFor();
    assert.deepEqual(await links(page).allInnerTexts(), rows);
  }));
});

flow("project.other", desktop, async ({ page, go }) => {
  await go(url("ATLAS", "?tab=missions"));
  await eventually(async () => assert.match(await text(body(page)), /Payout rounding/));
  await page.locator(".topbar").getByRole("link", { name: "Projects", exact: true }).first().click();
  await page.getByRole("link", { name: /Webhook delivery/ }).first().click();
  // From the first moment on the page of the other project shows nothing of this one.
  const seen = await page.waitForFunction(() => {
    const at = document.querySelector(".dodd-project[data-project='ORBIT']");
    return at ? at.innerText : null;
  });
  assert.doesNotMatch(await seen.jsonValue(), /Payments platform|Payout rounding/);
  await tab(page, "Missions").click();
  await eventually(async () => assert.match(await text(body(page)), /Webhook order/));
  assert.doesNotMatch(await text(page.locator("main")), /Payments platform|Payout rounding/);
});
