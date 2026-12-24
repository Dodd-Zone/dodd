// The page of a project: its header, its tabs and what stands around every tab, over a workspace of its own whose files change here.
// What the page reads, with each source missing, damaged and not allowed, is scripts/project-page.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { writeProjects, yaml } from "../fixtures/projects.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { LARGE } from "../lib/device.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-page-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const mission = (slug, project, title) => put(`content/missions/${slug}/README.md`, `---\nstatus: active\nproject: ${project}\nupdated: "${new Date().toLocaleDateString("sv")}"\n---\n\n# ${title}\n`);
const repos = (...ids) => `repos:\n${ids.map((id) => `  - {id: ${id}, remote: example/${id}}\n`).join("")}`;
const desktop = { server: "empty", kinds: ["desktop"] };
const LONG = "The payments platform and all of its connectors for banks, cards and wallets, EU";
/** As long as a name may be (80), half of it in one word. */
const LONGER = `${"A".repeat(52)} with a word without an end`;
const nine = Array.from({ length: 9 }, (_, i) => `Report number ${i + 1}`);
const TREES = `
const fs = require("node:fs"), path = require("node:path");
exports.version = 1;
exports.createDashboardProvider = ({ workspace }) => {
  const result = () => JSON.parse(fs.readFileSync(path.join(workspace, "scan.json"), "utf8"));
  return { readSource: async () => result(), cachedSource: () => result() };
};
`;
const hoursAgo = (n) => new Date(Date.now() - n * 3600_000).toISOString();
const tree = (branch, more) => ({ key: branch, type: "worktree", worktree: { repo: "core", project: "ATLAS", branch, path: `/made-up/wt/${branch}`, changed: 0, unpushed: 0, merged: false, removable: false, missing: false, task: null, session: null, changedAt: hoursAgo(20), ...more } });
let dashboard, worked;
before(async () => {
  writeProjects(ws);
  put("dodd.config.yaml", "moduleRoots:\n  - ./pack/modules\n");
  put("pack/package.json", JSON.stringify({ name: "made-up-pack", version: "1.0.0" }));
  put("pack/provider.cjs", TREES);
  put("pack/modules/trees/dodd.module.yaml", "name: trees\ndescription: A made-up register.\ndashboardProvider: { version: 1, entry: ../../provider.cjs }\ncontributes:\n  inbound:\n    - { id: worktrees, label: Made-up scan, reader: provider, renderer: provider }\n  pages:\n    - { id: trees, label: Register, sources: [worktrees] }\n");
  put("scan.json", JSON.stringify({ cached: true, fetchedAt: hoursAgo(1), stale: false, worktreeFacts: { unread: [] }, rows: [tree("fix/payout-retry", { changed: 2, session: "agent-0001", changedAt: hoursAgo(0.2) }), tree("feat/refund-screen", {}), tree("chore/bump-deps", { merged: true, removable: true, changedAt: hoursAgo(80) }), tree("feat/elsewhere", { project: "ORBIT", repo: "hooks" })] }));
  const file = fs.readdirSync(path.join(ws, "content", "tasks")).find((name) => fs.readFileSync(path.join(ws, "content", "tasks", name), "utf8").includes("status: todo\nowner: me\nproject: ATLAS"));
  worked = file.slice(0, 6);
  put(".dodd/presence/agent-0001.json", JSON.stringify({ session: "agent-0001", harness: "claude-code", lastSeen: new Date().toISOString(), lastEvent: "tool", branch: "fix/payout-retry", task: worked, startedAt: hoursAgo(0.2) }));
  put(`.dodd/activity/${new Date().toISOString().slice(0, 7)}.jsonl`, `${JSON.stringify({ at: new Date().toISOString(), actor: "codex", via: "mcp", kind: "task.created", ref: worked, title: `${worked} Task of ATLAS` })}\n`);
  put("content/roadmaps/payments-2027/roadmap.json", JSON.stringify({ title: "Payments 2027", project: "ATLAS", status: "active", phases: [{ id: "1", title: "One", items: ["done", "done", "doing", "todo"].map((status, i) => ({ id: `s${i}`, title: `Step ${i}`, status })) }] }));
  put("content/projects/atlas/_local/widgets/lag.json", JSON.stringify({ value: 1.8, unit: "days", label: "Settlement lag", updatedAt: hoursAgo(1) }));
  const here = path.join(root, "repos", "core");
  fs.mkdirSync(here, { recursive: true });
  put("content/projects/atlas/project.yaml", `${yaml("ATLAS")}${repos("core", "tools")}ui:\n  widgets:\n    - {id: lag, label: Lag, source: {file: lag.json}}\n  nav:\n    - {id: weekly, label: Weekly report, path: reports/weekly.html}\n    - {id: gone, label: Gone report, path: reports/gone.html}\n`);
  put("content/projects/atlas/reports/weekly.html", "<p>All is well this week.</p>");
  put("content/projects/many/project.yaml", `version: 1\nkey: MANY\nname: ${JSON.stringify(LONG)}\n${repos(...Array.from({ length: 12 }, (_, i) => `repository-${i + 1}`))}ui:\n  nav:\n${nine.map((label, i) => `    - {id: report-${i + 1}, label: ${label}, path: r${i + 1}.html}\n`).join("")}`);
  nine.forEach((label, i) => put(`content/projects/many/r${i + 1}.html`, `<p>${label}</p>`));
  for (const name of ["guide", "rules"]) put(`content/projects/atlas/${name}.md`, `# The ${name}\n\nWhat stands there.\n`);
  put("project-context.yaml", JSON.stringify({ version: 1, sources: ["guide", "rules"].map((name) => ({ id: name, path: `projects/atlas/${name}.md`, owner: "ATLAS" })) }));
  put("content/projects/quiet/project.yaml", "version: 1\nkey: STILL\nname: Nothing yet\n");
  put("content/tasks/settings.yaml", `projects:\n  - {key: WORDY, name: ${JSON.stringify(LONGER)}}\n`);
  put(".dodd/machine.yaml", `version: 1\nprojects:\n  ATLAS:\n    repos:\n      core: {base: ${JSON.stringify(here)}}\n      tools: {base: ${JSON.stringify(path.join(root, "repos", "gone"))}}\n`);
  mission("2026-12-01-payout-rounding", "ATLAS", "Payout rounding");
  mission("2026-12-02-webhook-order", "ORBIT", "Webhook order");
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
  await eventually(async () => assert.match(await text(header(page)), /ATLAS Needs attention Last activity (just now|\d+( min|h) ago).* Payments platform/));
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

  // A number leads to what it counts.
  await header(page).locator(".dodd-metric").filter({ hasText: "Overdue" }).click();
  await opened(page, "Tasks", "tasks");
  await eventually(async () => assert.match(await text(body(page)), /1 task · Due: overdue/));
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

  // While a project's file can't be used nobody can say that there is no such project.
  await changed("content/projects/broken/project.yaml", "version: 1\nkey: CRACK\nname: [\n", async () => {
    await go(url("CRACK"));
    await page.getByText("This project can't be read").waitFor();
    await page.locator("main").getByText("Details").click();
    assert.match(await text(page.locator("main")), /This project can't be read.*content\/projects\/broken\/project\.yaml/);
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
  const follows = page.waitForResponse((r) => r.url().endsWith("/api/projects/events"));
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
    await eventually(async () => assert.match(await text(alerts(page).last()), /Some of this page can't be read: 2026-12-03-damaged/));
    assert.equal(await alerts(page).count(), 1, "said once");
    assert.match(await text(body(page)), /Payout rounding/);
  });
  await changed(".dodd/machine.yaml", "projects: [\n", async () => {
    await go(url());
    await eventually(async () => assert.match(await text(header(page)), /core folder can't be read/));
    // Repaired: Retry brings it back.
    put(".dodd/machine.yaml", "version: 1\n");
    await alerts(page).first().getByRole("button", { name: "Retry" }).press("Enter");
    await eventually(async () => assert.match(await text(header(page)), /core no folder set/));
    assert.deepEqual(await alerts(page).allInnerTexts(), []);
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
  } else {
    const now = places.filter((p) => ["Agents working now", "Worktrees", "Recent activity"].includes(p.name));
    assert.ok(now.every((p) => p.x > places[1].x + places[1].width), "what happens now stands on the right");
  }
  await expectNotClipped(page, { scope: "main" });
  await expectAccessible(page);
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
  const arrow = await body(page).locator(".dodd-row").filter({ hasText: "Payments 2027" }).locator("[data-part='actions'] > svg").boundingBox();
  await page.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
  await page.waitForURL((u) => u.pathname === "/roadmaps/payments-2027");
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
    await expectNotClipped(page, { scope: "main" });
    // Beside its tasks, which open here, a question says that it leads to Review.
    const asked = { id: "Q-0000009997", question: "Round up or down?", options: ["Up", "Down"], allow_other: true, asked_by: { kind: "task", ref: "T-9997" }, task_id: "T-9997", created: hoursAgo(1) };
    await changed(".dodd/decisions/Q-0000009997.json", JSON.stringify(asked), async () => {
      await go(url("ATLAS", `?tab=missions&mission=${slug}`));
      const question = panel.locator(".dodd-row").filter({ hasText: "Round up or down?" });
      await question.locator("[data-part='cell'] > svg").waitFor();
      assert.equal(await panel.locator(".dodd-row").filter({ hasText: "Round the last cent" }).first().locator("[data-part='cell'] > svg").count(), 0);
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
  await eventually(async () => assert.match(await text(header(page)), /STILL Quiet No activity yet Nothing yet/));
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
  await tab(page, "Tasks").click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("tab"), "settings");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await about.inputValue(), "Half a senten");
  // Back leaves the project, so it asks, too.
  await page.evaluate(() => history.back());
  await dialog.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("tab"), "settings");
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await page.waitForURL((u) => u.pathname === "/projects");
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
