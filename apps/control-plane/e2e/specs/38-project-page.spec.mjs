// The page of a project: its header, its tabs and what stands around every tab, over a workspace of its own whose files change here.
// What the page reads, with each source missing, damaged and not allowed, is scripts/project-page.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { manifest, writeProjects, yaml } from "../fixtures/projects.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { LARGE } from "../lib/device.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-page-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const mission = (slug, project, title) => put(`content/missions/${slug}/README.md`, `---\nstatus: active\nproject: ${project}\n---\n\n# ${title}\n`);
const repos = (...ids) => `repos:\n${ids.map((id) => `  - {id: ${id}, remote: example/${id}}\n`).join("")}`;
const desktop = { server: "empty", kinds: ["desktop"] };
const LONG = "The payments platform and all of its connectors for banks, cards and wallets, EU";
const LONGER = "A".repeat(60) + " " + "with a word that has no end ".repeat(3).slice(0, 59);
const nine = Array.from({ length: 9 }, (_, i) => `Report number ${i + 1}`);
let dashboard;
before(async () => {
  writeProjects(ws);
  const here = path.join(root, "repos", "core");
  fs.mkdirSync(here, { recursive: true });
  put("content/projects/atlas/project.yaml", `${yaml("ATLAS")}${repos("core", "tools")}ui:\n  nav:\n    - {id: weekly, label: Weekly report, path: reports/weekly.html}\n    - {id: gone, label: Gone report, path: reports/gone.html}\n`);
  put("content/projects/atlas/reports/weekly.html", "<p>All is well this week.</p>");
  put("content/projects/many/project.yaml", `version: 1\nkey: MANY\nname: ${JSON.stringify(LONG)}\n${repos(...Array.from({ length: 12 }, (_, i) => `repository-${i + 1}`))}ui:\n  nav:\n${nine.map((label, i) => `    - {id: report-${i + 1}, label: ${label}, path: r${i + 1}.html}\n`).join("")}`);
  nine.forEach((label, i) => put(`content/projects/many/r${i + 1}.html`, `<p>${label}</p>`));
  put("content/projects/quiet/project.yaml", "version: 1\nkey: STILL\nname: Nothing yet\n");
  put("content/projects/broken/project.yaml", "version: 1\nkey: CRACK\nname: [\n");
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
/** The files change while `body` runs; what was there is back afterwards. */
const changed = async (rel, content, run) => {
  const file = path.join(ws, rel), kept = fs.existsSync(file) ? fs.readFileSync(file) : null;
  put(rel, content);
  try { await run(); } finally {
    if (kept) fs.writeFileSync(file, kept);
    else fs.rmSync(file);
  }
};

flow("project.header", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await eventually(async () => assert.match(await text(header(page)), /Payments platform.*Needs attention.*Last activity \d+[mh] ago/));
  assert.equal(await page.locator(".topbar").getByRole("link", { name: "Projects", exact: true }).first().getAttribute("href"), "/projects");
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
  await eventually(async () => assert.match(await text(body(page)), /1 task · Due: Overdue/));
});

flow("project.tabs", { server: "empty" }, async ({ page, phone, go }) => {
  await go(`${dashboard.base}/projects`);
  await page.getByRole("link", { name: /Payments platform/ }).first().click();
  await tabs(page).waitFor();
  assert.deepEqual(await tabs(page).locator("[aria-current='page']").allInnerTexts(), ["Overview"]);
  for (const [name, id, said] of [["Tasks", "tasks", /Open in Tasks/], ["Missions", "missions", /Payout rounding/], ["Roadmaps", "roadmaps", /road ?map/i], ["Context", "context", /Sources/], ["Settings", "settings", /Display name/], ["Weekly report", "weekly", /reports\/weekly\.html/], ["Gone report (unavailable)", "gone", /can't be read/]]) {
    await tab(page, name).click();
    await opened(page, name, id);
    await eventually(async () => assert.match(await text(body(page)), said, name));
    const strip = await tabs(page).evaluate((nav) => { const [n, a] = [nav, nav.querySelector("[aria-current]")].map((e) => e.getBoundingClientRect()); return a.left >= n.left - 1 && a.right <= n.right + 1; });
    assert.ok(strip, `${name}: the open tab is in view`);
    assert.doesNotMatch(await text(body(page)), /Webhook/, `${name}: nothing of another project`);
    await expectNotClipped(page, { scope: "main" });
  }
  // The tabs took each other's place: one step back is the list.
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

  await go(url("CRACK"));
  assert.match(await text(page.locator("main")), /This project can't be read.*content\/projects\/broken\/project\.yaml/);

  for (const [from, to] of [
    ["/projects/ATLAS?tab=configuration", "/projects/ATLAS?tab=settings"],
    ["/projects/ATLAS?tab=access", "/projects/ATLAS?tab=settings#access"],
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

flow("project.failures", desktop, async ({ page, go }) => {
  // One task that can't be read: the numbers say that they miss something, the rest of the page stands.
  await changed("content/tasks/T-9998-broken.md", "---\nid: [\n---\n", async () => {
    await go(url("ATLAS", "?tab=missions"));
    await eventually(async () => assert.match(await text(alerts(page).first()), /Some of what stands above can't be read: Tasks/));
    assert.match(await text(header(page).locator(".dodd-metric").filter({ hasText: "Open" })), /9\+/);
    assert.match(await text(body(page)), /Payout rounding/);
  });
  // A mission that can't be read is named by the page and by the tab, and the others stay.
  await changed("content/missions/2026-12-03-damaged/README.md", "---\nproject: [\n---\n", async () => {
    await go(url("ATLAS", "?tab=missions"));
    await eventually(async () => assert.match(await text(alerts(page).last()), /Some of Missions can't be read: 2026-12-03-damaged/));
    assert.match(await text(body(page)), /Payout rounding/);
  });
  await changed(".dodd/machine.yaml", "projects: [\n", async () => {
    await go(url());
    await eventually(async () => assert.match(await text(header(page)), /core folder can't be read/));
    // Repaired: Retry brings it back.
    put(".dodd/machine.yaml", "version: 1\n");
    await alerts(page).first().getByRole("button", { name: "Retry" }).press("Enter");
    await eventually(async () => assert.match(await text(header(page)), /core no folder set/));
    assert.equal(await alerts(page).count(), 0);
  });
});

flow("project.quiet", desktop, async ({ page, go }) => {
  await go(url("STILL"));
  await eventually(async () => assert.match(await text(header(page)), /Nothing yet.*Quiet.*No activity yet|Nothing yet.*Quiet/));
  assert.match(await text(header(page).locator(".dodd-metric").filter({ hasText: "Open" })), /0/);
  for (const id of ["overview", "tasks", "missions", "roadmaps", "context", "settings"]) {
    await go(url("STILL", `?tab=${id}`));
    await eventually(async () => assert.ok((await text(body(page))).length > 20, `${id} says something`));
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

flow("project.typed", desktop, async ({ page, go }) => {
  await go(url("ATLAS", "?tab=settings"));
  const purpose = page.getByLabel("Purpose");
  await purpose.fill("Half a senten");
  // Another file changes and the page reads again: what was typed stays.
  await changed("content/roadmaps/made-meanwhile/roadmap.json", JSON.stringify({ title: "Made meanwhile", phases: [] }), async () => {
    const read = page.waitForResponse((r) => r.url().includes("/projects/ATLAS") && r.request().method() === "GET");
    await read;
    await settle(page);
    assert.equal(await purpose.inputValue(), "Half a senten");
  });
  await tab(page, "Tasks").click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("tab"), "settings");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await purpose.inputValue(), "Half a senten");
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
  assert.equal(manifest(ws, "ORBIT").endsWith("project.yaml"), true);
});
