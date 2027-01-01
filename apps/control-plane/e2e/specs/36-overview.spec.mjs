// Overview, the start page: its numbers and where they lead, its states, what it follows by itself, and its size at every width. It has
// workspaces and servers of its own: `full` with work of every kind, `quiet` with nothing to look at.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, focused, WIDTHS } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-overview-")));
const homes = Object.fromEntries(["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
const desktop = { server: "empty", kinds: ["desktop"] };
const at = (name, ...rel) => path.join(root, name, ...rel);
const base = {};
const servers = [];
before(async () => {
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  for (const name of ["full", "quiet"]) {
    const made = spawnSync(process.execPath, ["--import", "tsx", "e2e/fixtures/overview-workspace.ts", at(name), name], { cwd: APP, env: { ...process.env, ...homes }, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const server = await startDashboard({ app: APP, env: dashboardEnv({ home: at(name), dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
    servers.push(server);
    base[name] = server.base;
  }
});
after(() => {
  for (const server of servers) server.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const part = (page, name) => page.locator(`.dodd-overview [data-part='${name}']`).first();
const number = (page, label) => page.locator(".dodd-overview .dodd-metric").filter({ hasText: label });
const value = (page, label) => number(page, label).locator("[data-part='value']").innerText();
const rowsOf = (page, name) => part(page, name).locator(".dodd-row");
const late = (page) => page.locator(".topbar .dodd-overview-late");
const open = async (page, go, name = "full") => {
  await go(`${base[name]}/`);
  await part(page, "done").locator(".dodd-row, .dodd-empty").first().waitFor();
};
let made = 0;
/** A task written by another program. */
const addTask = (title, due = new Date().toLocaleDateString("sv")) => {
  const id = `T-9${String(++made).padStart(3, "0")}`, now = new Date().toISOString();
  const file = at("full", "content", "tasks", `${id}-made.md`);
  fs.writeFileSync(file, `---\nid: ${id}\nkey: KITE-9${made}\ntitle: "${title}"\nstatus: todo\nowner: me\nproject: KITE\ndue: ${due}\ncreated: ${now}\nupdated: ${now}\n---\n`);
  return () => fs.rmSync(file, { force: true });
};
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
  const file = path.join(f.parentPath, f.name), { size, mtimeMs } = fs.statSync(file);
  return `${path.relative(dir, file)} ${size} ${mtimeMs}`;
}).sort();

flow("overview.page", { server: "empty" }, async ({ page, phone, go, shot }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  // The first page of a server may prepare its own state; after that opening it writes nothing and asks for nothing but reads.
  await open(page, go);
  const content = files(at("full", "content")), writes = [];
  page.on("request", (r) => { if (!["GET", "HEAD"].includes(r.method())) writes.push(`${r.method()} ${r.url()}`); });
  await open(page, go);
  await shot("full");
  assert.deepEqual([writes, files(at("full", "content"))], [[], content], "opening the page writes nothing");
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);

  assert.equal(await page.locator(".topbar h1").innerText(), "Overview");
  assert.match(await page.locator(".topbar").innerText(), /Updated/);
  for (const [label, n, note, href] of [
    ["Decisions waiting", "4", /4 questions/, "/review"], ["Overdue tasks", "3", /oldest 6 days/, "/tasks?due=overdue"],
    ["Due today", "5", /of which 2 agent · 2 tomorrow/, "/tasks?due=today"], ["Failing jobs", "1", /Nightly review failed/, "/system?status=failing"],
  ]) {
    assert.equal(await value(page, label), n, label);
    assert.match(await number(page, label).innerText(), note);
    assert.equal(await number(page, label).getAttribute("href"), href);
  }
  assert.equal(await rowsOf(page, "projects").count(), 6);
  assert.match(await rowsOf(page, "projects").first().innerText(), /ATLAS[\s\S]*Payments platform/);
  assert.equal(await part(page, "projects").getByRole("link", { name: "and 4 quieter projects" }).getAttribute("href"), "/projects");
  assert.ok((await rowsOf(page, "coming").allInnerTexts()).some((t) => t.includes("Roadmap step: Multi-currency settlement cutover")));
  assert.match(await part(page, "health").innerText(), /45 of 48 ok in 24h[\s\S]*Nightly review[\s\S]*Usage report · a tool was refused, check the result[\s\S]*Link check · failed (yesterday )?\d\d:\d\d, ok since[\s\S]*3 current/);
  assert.equal(await part(page, "health").locator(".dodd-run-dots").getAttribute("aria-label"), "The last run of each job, 4 runs: 2 ok, 1 failed, 1 degraded");
  assert.match(await part(page, "health").getByRole("link", { name: /^Nightly review/ }).getAttribute("href"), /^\/system\?job=nightly-review&run=\d+$/, "the failure leads to its run");
  assert.doesNotMatch(await part(page, "health").innerText(), /degraded/i);
  for (const [name, href] of [["Tasks due this week", "/tasks?due=week"], ["All activity", "/activity?since=24h"]]) assert.equal(await page.getByRole("link", { name }).getAttribute("href"), href);
  const shown = await rowsOf(page, "done").evaluateAll((all) => all.filter((e) => e.checkVisibility()).length);
  assert.ok(phone ? shown === 4 : shown > 4, `${shown} entries of what was finished`);
  await expectAccessible(page);
  if (phone) {
    const tops = await page.locator(".dodd-overview section").evaluateAll((all) => all.map((e) => [e.getAttribute("data-part"), e.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map(([name]) => name));
    assert.deepEqual(tops, ["projects", "health", "done", "coming", "flow"]);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  }

  // A number leads to exactly what it counts.
  for (const [label, n] of [["Overdue tasks", 3], ["Due today", 5]]) {
    await open(page, go);
    await number(page, label).click();
    await page.waitForURL("**/tasks?due=*");
    await eventually(async () => assert.match(await count(page), new RegExp(`^${n} of `), label));
  }
  await open(page, go);
  const total = part(page, "flow").getByRole("link", { name: /Closed/ });
  const closed = /\d+/.exec(await total.innerText())[0];
  await total.click();
  await page.waitForURL("**/tasks?**closed=14d");
  await page.getByRole("button", { name: /^Show \d+ more/ }).press("Enter"); // the list starts with 50
  await eventually(async () => assert.match(await count(page), new RegExp(`^${closed} of `), "tasks closed in 14 days"));
});

flow("overview.quiet", { server: "empty" }, async ({ page, go, shot }) => {
  await open(page, go, "quiet");
  await shot("quiet");
  for (const label of ["Decisions waiting", "Overdue tasks", "Due today", "Failing jobs"]) {
    assert.equal(await value(page, label), "0", label);
    assert.equal(await number(page, label).getAttribute("data-tone") ?? "neutral", "neutral", `${label}: 0 has no colour`);
  }
  for (const words of ["No project needs attention", "All 10 projects", "Nothing is due in the next 7 days", "All healthy", "No release, mission, roadmap step or agent task was finished since yesterday"]) await page.getByText(words).waitFor();
  assert.equal(await page.locator(".dodd-overview .dodd-alert").count(), 0);
  await expectAccessible(page);
});

flow("overview.widths", desktop, async ({ page, go }) => {
  for (const name of ["full", "quiet"]) {
    await open(page, go, name);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1080 });
      await expectNotClipped(page);
      const over = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
      assert.ok(over < 1, `${name} at ${width}px scrolls sideways by ${over}px`);
      const edges = await page.evaluate(() => {
        const bar = document.querySelector(".topbar"), room = parseFloat(getComputedStyle(bar).paddingInlineEnd);
        const [b, top] = [bar, document.querySelector(".dodd-overview > [data-part='top']")].map((e) => e.getBoundingClientRect());
        return [top.left - b.left - room, b.right - room - top.right];
      });
      assert.ok(edges.every((e) => Math.abs(e) < 1), `${name} at ${width}px begins and ends with the top bar: ${edges}`);
      // Also the entry without a project, an installed release.
      const begins = await rowsOf(page, "done").locator("[data-part='title']").evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => Math.round(e.getBoundingClientRect().left)));
      assert.ok(name === "quiet" || begins.length > 3, `${name} at ${width}px has entries since yesterday`);
      assert.ok(new Set(begins).size < 2, `${name} at ${width}px: their titles begin on one line: ${begins}`);
      const ends = await rowsOf(page, "done").locator("time").evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => Math.round(e.getBoundingClientRect().right)));
      assert.equal(ends.length, begins.length, `${name} at ${width}px: a time for each entry`);
      assert.ok(new Set(ends).size < 2, `${name} at ${width}px: their times end on one line: ${ends}`);
    }
    // Side by side, the names, numbers and lines stand on one line, whatever is written under a number.
    for (const width of [800, 1280, 1920]) {
      await page.setViewportSize({ width, height: 1080 });
      const tops = await page.locator(".dodd-overview .dodd-metric").evaluateAll((all) => all.map((e) => ["[data-part='label']", "[data-part='value']", ".dodd-sparkline"].map((s) => Math.round(e.querySelector(s).getBoundingClientRect().top))));
      assert.deepEqual(width < 1280 ? [tops[1], tops[3]] : tops.slice(1), width < 1280 ? [tops[0], tops[2]] : [tops[0], tops[0], tops[0]], `${name} at ${width}px`);
    }
    // The names of the numbers stay on one line, also just above and below where they change from two by two to four in a row.
    for (const width of [1025, 1100, 1240, 1241, 1279, 1280, 1500, 1501]) {
      await page.setViewportSize({ width, height: 1080 });
      const labels = await page.locator(".dodd-overview .dodd-metric [data-part='label']").evaluateAll((all) => all.map((e) => {
        const text = document.createRange();
        text.selectNodeContents(e);
        return new Set([...text.getClientRects()].map((b) => Math.round(b.top))).size;
      }));
      assert.deepEqual(labels, [1, 1, 1, 1], `${name} at ${width}px`);
    }
    // One window: the lists scroll, the page doesn't.
    await page.setViewportSize({ width: 1920, height: 1080 });
    assert.equal(await page.evaluate(() => { const m = document.querySelector("main"); return m.scrollHeight - m.clientHeight; }), 0, `${name}: the page fills the window`);
  }
  await open(page, go);
  const boxes = await Promise.all(["wide", "narrow", "coming", "done"].map((name) => part(page, name).boundingBox()));
  assert.ok(Math.abs(boxes[0].width / boxes[1].width - 2) < 0.1, "two thirds and one third");
  for (const box of boxes) assert.ok(box.y + box.height <= 1080, "both columns end in the window");
  assert.ok(await part(page, "coming").locator("[data-part='scroll']").evaluate((e) => e.scrollHeight >= e.clientHeight));
});

/** The visible titles of "Since yesterday": where each begins, how wide it is, and how much of it is cut off. */
const titlesOfDone = (page) => rowsOf(page, "done").locator("[data-part='title']").evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => ({ text: e.textContent, left: Math.round(e.getBoundingClientRect().left), room: e.parentElement.getBoundingClientRect().width, cut: e.scrollHeight - e.clientHeight })));

// The entries share their columns, so a project label of any length has to leave the titles of all of them their room.
flow("overview.long-label", desktop, async ({ page, go }) => {
  await open(page, go);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 1080 });
    assert.deepEqual((await titlesOfDone(page)).filter((t) => t.cut > 1).map((t) => t.text), [], `at ${width}px no title is cut off`);
  }
  const now = new Date().toISOString(), slug = "2026-12-04-customer-import", title = "Customer import";
  const mission = at("full", "content", "missions", slug), log = at("full", ".dodd", "activity", `${now.slice(0, 7)}.jsonl`), before = fs.existsSync(log) ? fs.readFileSync(log) : null;
  try {
    fs.mkdirSync(mission, { recursive: true });
    fs.writeFileSync(path.join(mission, "README.md"), `---\ntype: mission\ntitle: ${title}\nstatus: complete\nproject: customer-onboarding-and-billing-renewal\n---\n\n# ${title}\n`);
    fs.appendFileSync(log, `${JSON.stringify({ at: now, actor: "claude", via: "mcp", kind: "mission.status", ref: slug, title, detail: "active -> complete" })}\n`);
    await open(page, go);
    const row = rowsOf(page, "done").filter({ hasText: title });
    await row.getByText("customer-onboarding-and-billing-renewal").waitFor();
    // The longest key that a registered project can have.
    fs.writeFileSync(path.join(mission, "README.md"), `---\ntype: mission\ntitle: ${title}\nstatus: complete\nproject: WAREHOUSES\n---\n\n# ${title}\n`);
    await open(page, go);
    const key = row.locator("[data-part='key']").getByText("WAREHOUSES");
    await key.waitFor();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1080 });
      const lines = await key.evaluate((e) => { const text = document.createRange(); text.selectNodeContents(e); return new Set([...text.getClientRects()].map((b) => Math.round(b.top))).size; });
      assert.equal(lines, 1, `a key of ten characters stays on one line at ${width}px`);
    }
    fs.writeFileSync(path.join(mission, "README.md"), `---\ntype: mission\ntitle: ${title}\nstatus: complete\nproject: customer-onboarding-and-billing-renewal\n---\n\n# ${title}\n`);
    await open(page, go);
    await row.getByText("customer-onboarding-and-billing-renewal").waitFor();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1080 });
      await expectNotClipped(page);
      const titles = await titlesOfDone(page);
      assert.ok(titles.length > 3 && titles.every((t) => t.room >= 120 && t.left === titles[0].left), `at ${width}px: ${JSON.stringify(titles)}`);
    }
  } finally {
    fs.rmSync(mission, { recursive: true, force: true });
    if (before) fs.writeFileSync(log, before);
    else fs.rmSync(log, { force: true });
  }
});

// A change shows without a reload, however often, and what the reader holds stays. Also after the page is reached by a link: Next once
// lost such a refresh on this page (see lib/use-detail-param.ts).
flow("overview.follows", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const follows = page.waitForResponse((r) => r.url().endsWith("/api/overview/events"));
  await open(page, go);
  await follows;
  const list = part(page, "coming").locator("[data-part='scroll']");
  const row = rowsOf(page, "coming").last().locator("a[data-part='title']");
  await row.focus();
  await list.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  const held = async () => [await focused(page), await list.evaluate((e) => e.scrollTop)];
  const was = await held();
  assert.ok(was[0], "a row has the focus");
  const undo = [];
  try {
    for (let i = 1; i <= 5; i++) {
      undo.push(addTask(`Made elsewhere ${i}`));
      await eventually(async () => assert.equal(await value(page, "Due today"), String(5 + i)));
      assert.deepEqual(await held(), was, "focus and scroll stay");
    }
    for (let i = 6; i <= 8; i++) {
      await page.locator(".dodd-rail").getByRole("link", { name: "Projects" }).click();
      await page.waitForURL("**/projects");
      await settle(page);
      undo.push(addTask(`Made elsewhere ${i}`));
      const again = page.waitForResponse((r) => r.url().endsWith("/api/overview/events"));
      await page.locator(".dodd-rail a[data-page='today']").click();
      await again;
      await eventually(async () => assert.equal(await value(page, "Due today"), String(5 + i)));
    }
  } finally {
    for (const back of undo) back();
  }
  await eventually(async () => assert.equal(await value(page, "Due today"), "5"));
});

// Back returns to the row that was opened. The task opened from here has the focus inside it: on a phone ten times of ten.
flow("overview.opens", { server: "empty" }, async ({ page, phone, go }) => {
  await open(page, go);
  const row = rowsOf(page, "coming").filter({ hasText: "Update the invoice footer" }).locator("a[data-part='title']");
  for (let i = 1; i <= (phone ? 10 : 1); i++) {
    await (phone ? row.tap() : row.press("Enter"));
    await page.waitForURL("**/tasks?task=T-*");
    const panel = page.locator(".dodd-panel");
    await panel.getByRole("heading").filter({ hasText: "Update the invoice footer" }).waitFor();
    await eventually(async () => assert.ok(await panel.evaluate((e) => e.contains(document.activeElement)), `time ${i}: the focus is in the task`));
    await page.goBack();
    await page.waitForURL(`${base.full}/`);
    await eventually(async () => assert.equal(await focused(page), "Update the invoice footer"));
    assert.ok(await row.evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), "and it is in view");
  }
});

// So does every other link of the page: a number, the line of the jobs, the links beside a heading. Also after a row was opened before.
flow("overview.links-back", { server: "empty" }, async ({ page, go }) => {
  await open(page, go);
  const back = async (link, words) => {
    await link.press("Enter");
    await page.waitForURL((url) => url.pathname !== "/");
    await settle(page);
    await page.goBack();
    await page.waitForURL(`${base.full}/`);
    await eventually(async () => assert.ok(await link.evaluate((e) => e === document.activeElement), `the focus is on ${words} again, and not on ${await focused(page)}`));
    assert.ok(await link.evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), `${words} is in view`);
  };
  await back(rowsOf(page, "coming").first().locator("a[data-part='title']"), "the row");
  await back(number(page, "Overdue tasks"), "Overdue tasks");
  await back(number(page, "Decisions waiting"), "Decisions waiting");
  await back(part(page, "health").getByRole("link", { name: /Nightly review/ }), "the failing job");
  await back(part(page, "done").getByRole("link", { name: "All activity" }), "All activity");
  await back(rowsOf(page, "coming").first().locator("a[data-part='title']"), "the row, opened after a link");
  await back(part(page, "coming").getByRole("link", { name: "Tasks due this week" }), "the link beside the heading");
});

// "Decisions waiting", the menu and the list behind the link are one number, before and after an answer that is given there.
flow("overview.decide", { server: "empty" }, async ({ page, phone, go }) => {
  const store = at("full", ".dodd", "decisions"), id = "Q-overview9", was = new Set(fs.readdirSync(store));
  fs.writeFileSync(path.join(store, `${id}.json`), JSON.stringify({ id, question: "Keep the sandbox for a week?", options: ["Yes", "No"], allow_other: true, asked_by: { kind: "job", ref: "nightly-review" }, created: new Date(Date.now() - 3_600_000).toISOString() }));
  const menu = () => page.locator(`${phone ? '.dodd-phone-tabs a[href="/review"]' : '.dodd-rail a[data-page="review"]'} .dodd-count-badge [data-part="value"]`).textContent();
  const all = async (n) => {
    await open(page, go);
    assert.deepEqual([await value(page, "Decisions waiting"), await menu()], [String(n), String(n)]);
    await number(page, "Decisions waiting").click();
    await page.waitForURL("**/review");
    await eventually(async () => assert.equal(await count(page), `${n} of ${n}`));
  };
  try {
    await all(5);
    await go(`${base.full}/?question=${id}`);
    await page.waitForURL("**/review?item=*");
    const bar = page.locator(".dodd-panel").getByRole("group", { name: "Decision" });
    await bar.getByRole("button", { name: "Yes", exact: true }).waitFor();
    await settled(page);
    await bar.getByRole("button", { name: "Yes", exact: true }).click();
    await bar.getByText('Answers "Yes"').waitFor();
    const stored = async () => (await fetch(`${base.full}/api/review/item?${new URLSearchParams({ id: `question:${id}` })}`)).json();
    await eventually(async () => assert.equal((await stored()).status, "decided"));
    await all(4);
  } finally {
    for (const name of fs.readdirSync(store)) if (!was.has(name)) fs.rmSync(path.join(store, name), { recursive: true, force: true });
  }
});

// The steps of a stream all lead to its place on the roadmap's page, so their address alone doesn't say which was opened.
flow("overview.same-address", { server: "empty" }, async ({ page, go }) => {
  const stream = at("full", "content", "roadmaps", "payments", "streams", "core.yaml"), was = fs.readFileSync(stream, "utf8");
  const due = (n) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv");
  fs.writeFileSync(stream, `${was.trimEnd()}\n${["Second", "Third", "Fourth"].map((title, i) => `      - { step: "1.${i + 7}", title: ${title} step, status: todo, due: "${due(i + 3)}" }`).join("\n")}\n`);
  try {
    for (const [name, title] of [["coming", "Roadmap step: Third step"], ["done", 'Completed "Ledger sync"']]) {
      await open(page, go);
      const row = rowsOf(page, name).filter({ hasText: title }).locator("a[data-part='title']");
      await row.press("Enter");
      await page.waitForURL("**/roadmaps/payments#stream-core");
      await page.goBack();
      await page.waitForURL(`${base.full}/`);
      await eventually(async () => assert.equal(await focused(page), title));
      assert.ok(await row.evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), "and it is in view");
    }
  } finally {
    fs.writeFileSync(stream, was);
  }
});

// In one column the list doesn't scroll by itself, so it begins with 20 rows. A button brings the rest, which stands on no other list where it is
// a step of a roadmap, and Back from one of those rows finds it again.
flow("overview.many", { server: "empty" }, async ({ page, phone, go }) => {
  const undo = Array.from({ length: 30 }, (_, i) => addTask(`Many ${i + 1}`, new Date(Date.now() + 86_400_000 * 2).toLocaleDateString("sv")));
  try {
    await open(page, go);
    const rows = rowsOf(page, "coming"), visible = () => rows.evaluateAll((all) => all.filter((e) => e.checkVisibility()).length);
    const all = await rows.count(), rest = part(page, "coming").getByRole("button", { name: /^Show \d+ more/ });
    assert.ok(all > 30);
    if (!phone) {
      await page.setViewportSize({ width: 1920, height: 1080 });
      assert.deepEqual([await visible(), await rest.isVisible()], [all, false]);
      await page.setViewportSize({ width: 1200, height: 1080 });
    }
    assert.deepEqual([await visible(), await rest.innerText()], [20, `Show ${all - 20} more`]);
    if (phone) await expectTargets(page, { scope: "[data-part='coming']", allow: ".dodd-row" });
    await rest.press("Enter");
    const next = rows.nth(20).locator("a[data-part='title']"), hasFocus = () => eventually(async () => assert.ok(await next.evaluate((e) => e === document.activeElement), await focused(page)));
    await hasFocus();
    assert.deepEqual([await visible(), await rest.count()], [all, 0]);
    await next.press("Enter");
    await page.waitForURL((url) => url.pathname !== "/");
    await settle(page);
    await page.goBack();
    await page.waitForURL(`${base.full}/`);
    await hasFocus();
    assert.equal(await visible(), all);
  } finally {
    for (const back of undo) back();
  }
});

flow("overview.keyboard", desktop, async ({ page, go }) => {
  await open(page, go);
  const [stops, links] = [[], await page.locator(".dodd-overview a").count()];
  await number(page, "Decisions waiting").focus();
  for (let i = 0; i < links; i++) {
    const stop = await page.evaluate(() => {
      const e = document.activeElement, css = getComputedStyle(e), row = e.closest(".dodd-row");
      return { inside: Boolean(e.closest(".dodd-overview")), row: row && [...document.querySelectorAll(".dodd-row")].indexOf(row), ring: css.outlineStyle !== "none" || (row && getComputedStyle(row).outlineStyle !== "none") || css.boxShadow !== "none" };
    });
    if (!stop.inside) break;
    if (i) assert.ok(stop.ring, `stop ${i} shows its focus`);
    if (stop.row !== null) stops.push(stop.row);
    await page.keyboard.press("Tab");
  }
  assert.equal(new Set(stops).size, stops.length, "each row is one stop");
  assert.equal(stops.length, await page.locator(".dodd-overview .dodd-row").count(), "and every row is reached");
});

flow("overview.unread", { server: "empty" }, async ({ page, go, shot }) => {
  const backup = at("full", ".dodd", "state-backup.json"), good = fs.readFileSync(backup);
  fs.writeFileSync(backup, "{");
  try {
    await open(page, go);
    await part(page, "top").getByText("Some of this page can't be read: Backups").waitFor();
    await shot("unread");
    assert.equal(await page.locator(".dodd-overview .dodd-alert").count(), 1, "the other parts stay");
    assert.match(await page.locator(".dodd-overview .dodd-alert").innerText(), /\b1 source\b/);
    assert.match(await part(page, "health").innerText(), /45 of 48 ok/);
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no full path");
    await expectAccessible(page);
    fs.writeFileSync(backup, good);
    await part(page, "top").getByRole("button", { name: "Retry" }).press("Enter");
    await part(page, "top").locator(".dodd-alert").waitFor({ state: "detached" });
    await eventually(async () => assert.ok(await page.evaluate(() => document.activeElement !== document.body), "the focus is kept"));
    assert.match(await part(page, "health").innerText(), /Backups/);
  } finally {
    fs.writeFileSync(backup, good);
  }
});

flow("overview.late", { server: "empty" }, async ({ page, go, shot }) => {
  // The page as it was sent over five minutes ago, by a server that no longer answers; a minute later it looks at the clock.
  await page.clock.install();
  await page.route((url) => url.origin === base.full && url.pathname === "/", async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replace(/(asOf\\*":\\*")([^"\\]+)/g, (_, name, when) => name + new Date(Date.parse(when) - 5 * 60_000 - 10_000).toISOString()) });
  });
  const health = (url) => url.pathname === "/api/health";
  await page.route(health, (route) => route.abort());
  await open(page, go);
  assert.equal(await late(page).count(), 0);
  await page.clock.fastForward(61_000);
  await late(page).getByText("Not updated for 6 min").waitFor();
  await shot("late");
  const retry = late(page).getByRole("button", { name: "Retry" });
  if (page.viewportSize().width < 700) {
    const end = (l) => l.evaluate((e) => { const words = document.createRange(); words.selectNodeContents(e); return words.getBoundingClientRect().right; });
    const [title, word, target, said] = [await end(page.locator(".topbar h1")), await end(retry.locator("[data-part='label']")), await retry.boundingBox(), await late(page).getByText("Not updated for 6 min").boundingBox()];
    assert.ok(Math.abs(title - word) <= 8, `Retry ends where the title ends: ${title}, ${word}`);
    assert.ok(target.width >= 44 && target.height >= 44, "as large as a finger");
    assert.ok(target.x - said.x - said.width <= 16, "and it stands beside its line");
  }
  await retry.press("Enter");
  await eventually(async () => assert.equal(await retry.isEnabled(), true));
  assert.equal(await value(page, "Due today"), "5", "without an answer the page keeps what it has");
  await page.unroute(health);
  await retry.press("Enter");
  await late(page).waitFor({ state: "detached" });
  assert.match(await page.locator(".topbar").innerText(), /Updated/);
  const onPage = () => page.evaluate(() => document.activeElement?.matches(".dodd-overview"));
  await eventually(async () => assert.ok(await onPage(), "Retry is gone, and the focus goes on to the page"));

  // The same when a read that starts by itself takes Retry away.
  await page.route(health, (route) => route.abort());
  await open(page, go);
  await page.clock.fastForward(61_000);
  await late(page).waitFor();
  await retry.focus();
  await page.unroute(health);
  await page.clock.fastForward(2 * 60_000 + 1_000);
  await late(page).waitFor({ state: "detached" });
  await eventually(async () => assert.ok(await onPage(), "also after a read that nobody asked for"));

  // Hours and days are said as such.
  await page.route(health, (route) => route.abort());
  await page.clock.fastForward(3 * 3_600_000 + 60_000);
  await late(page).getByText("Not updated for 3h").waitFor();
  await page.clock.fastForward(3 * 86_400_000);
  await late(page).getByText("Not updated for 3 days").waitFor();
  await page.unroute(health);
});

flow("overview.new", desktop, async ({ page, go, shot }) => {
  await open(page, go);
  const marked = page.locator(".dodd-overview-new");
  assert.equal(await marked.count(), 0, "on the first visit nothing is new");
  await eventually(async () => assert.ok(await page.evaluate(() => localStorage.getItem("dodd.overview.seen"))));
  const when = new Date(), log = at("full", ".dodd", "activity", `${when.toISOString().slice(0, 7)}.jsonl`), before = fs.existsSync(log) ? fs.readFileSync(log) : null;
  fs.appendFileSync(log, `${JSON.stringify({ at: when.toISOString(), actor: "claude", via: "mcp", kind: "roadmap.step", ref: "payments#core", title: "Fresh step", detail: "doing -> done", href: "/roadmaps/payments#stream-core" })}\n`);
  try {
    await marked.filter({ hasText: "Fresh step" }).waitFor();
    await shot("new");
    assert.equal(await marked.count(), 1);
    await open(page, go);
    await marked.filter({ hasText: "Fresh step" }).waitFor(); // a reload doesn't end it
    await page.evaluate(() => {
      const seen = JSON.parse(localStorage.getItem("dodd.overview.seen"));
      for (const id of Object.keys(seen.until)) seen.until[id] -= 10 * 60_000;
      localStorage.setItem("dodd.overview.seen", JSON.stringify(seen));
    });
    await open(page, go);
    await rowsOf(page, "done").filter({ hasText: "Fresh step" }).waitFor();
    await settle(page);
    assert.equal(await marked.count(), 0, "after 10 minutes it is no longer new");
  } finally {
    if (before) fs.writeFileSync(log, before);
    else fs.rmSync(log, { force: true });
  }
});

flow("overview.old-addresses", desktop, async ({ page, go }) => {
  for (const [from, to] of [["/today", "/"], ["/?task=T-0070", "/tasks?task=T-0070"], ["/today?task=T-0070", "/tasks?task=T-0070"], ["/?question=Q-overview0", "/review?item=question:Q-overview0"]]) {
    await go(`${base.full}${from}`);
    await eventually(async () => { const url = new URL(page.url()); assert.equal(decodeURIComponent(url.pathname + url.search), to, from); });
  }
});

// A new workspace: three steps, each marked done by itself, and none of them any more with the first content.
flow("overview.first-steps", { server: "empty" }, async ({ page, phone, go }) => {
  const name = `new-${phone ? "phone" : "desktop"}`, home = path.join(root, `${name}-homes`), agents = path.join(home, "claude", ".claude.json");
  const own = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, "claude"), CODEX_HOME: path.join(home, "codex"), AGY_HOME: path.join(home, "agy"), ANTIGRAVITY_HOME: path.join(home, "agy") };
  for (const dir of Object.values(own)) fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(at(name, "content", "missions", "general"), { recursive: true });
  fs.mkdirSync(at(name, ".dodd"));
  fs.writeFileSync(at(name, "content", "missions", "general", "README.md"), "# General\n");
  fs.writeFileSync(at(name, "dodd.config.yaml"), "moduleRoots: []\n");
  // The harness sets DODD_MCP_HTTP=0. Named here it counts as set by the supervisor, so First steps give the command.
  const server = await startDashboard({ app: APP, env: dashboardEnv({ home: at(name), dist: ".next-e2e", extra: { DODD_WIDGET: "0", DODD_OFF_FOR_WEB: "DODD_MCP_HTTP", ...own } }) });
  const start = page.getByRole("region", { name: "First steps" });
  const states = () => start.getByRole("listitem").evaluateAll((all) => all.map((li) => li.querySelector(".dodd-status").textContent));
  const picture = (what) => process.env.DODD_E2E_PICTURE && page.screenshot({ path: path.join(process.env.DODD_E2E_PICTURE, `${what}-${phone ? 390 : 1440}.png`) });
  try {
    await go(`${server.base}/`);
    await start.waitFor();
    assert.deepEqual(await states(), ["To do", "To do", "To do"]);
    assert.match(await start.innerText(), /sync claude-code[\s\S]*Add my project at <folder> to Dodd/);
    await expectAccessible(page);
    await expectNotClipped(page, { scope: ".dodd-overview" });
    if (phone) await expectTargets(page, { scope: ".dodd-overview [data-part='start']" });
    else {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `nothing runs out at ${width}px`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await picture("empty");

    // With the keyboard: the command, its button, the next step.
    await start.getByRole("button", { name: "Copy Command" }).focus();
    const focusedText = () => page.evaluate(() => document.activeElement.textContent.trim());
    await page.keyboard.press("Tab");
    if (await focusedText() !== "Add project") await page.keyboard.press("Tab"); // code that scrolls is a stop of its own
    assert.equal(await focusedText(), "Add project");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Add project" });
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("Sample ledger");
    await dialog.getByRole("button", { name: "Add project", exact: true }).press("Enter");
    await dialog.waitFor({ state: "detached" });
    await eventually(async () => assert.deepEqual(await states(), ["To do", "Done", "To do"]));
    assert.match(await start.innerText(), /Make a task in Dodd for what I want to do next in Sample ledger\./);
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "First steps", "the focus is not lost with the button"));
    await picture("half");

    const { port } = new URL(server.base);
    fs.writeFileSync(agents, JSON.stringify({ mcpServers: { dodd: { type: "http", url: `http://127.0.0.1:${Number(port) + 2}/mcp/claude-code` } } }));
    await go(`${server.base}/`);
    await eventually(async () => assert.deepEqual(await states(), ["Done", "Done", "To do"]));
    await expectAccessible(page);

    // The first task, written by the agent: the open page follows by itself.
    fs.writeFileSync(at(name, "content", "tasks", "T-0001-first.md"), "---\nid: T-0001\nkey: SL-1\ntitle: The first one\nstatus: todo\nproject: SL\n---\n");
    await start.waitFor({ state: "detached" });
    // Never in a workspace with content.
    await open(page, go);
    assert.equal(await start.count(), 0);
  } finally {
    server.stop();
  }
});
