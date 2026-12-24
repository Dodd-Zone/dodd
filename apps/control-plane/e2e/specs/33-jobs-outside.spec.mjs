// The schedules that Claude Code, Codex and T3 keep themselves, at the end of the Jobs list and in the panel beside it. Their stores are made up and
// change here, so this has a server of its own. Dodd's own jobs are 33-jobs-list.spec.mjs; how a store is read, scripts/outside-schedules.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { writeJobs, writeRuns, ZONE } from "../fixtures/jobs.mjs";
import { damage, forget, mend, outsideEnv, writeOutside } from "../fixtures/outside.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, expectCount, expectWidths, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { expectRecord, heading, openRow, panel, watchWrites } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-jobs-outside-")));
const ws = path.join(root, "ws");
const tools = path.join(root, "tools");
const OWN = 18;
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeJobs(ws);
  writeRuns(ws);
  writeOutside(tools);
  const env = outsideEnv(tools);
  for (const dir of Object.values(env)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", TZ: ZONE, ...env } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const url = (query = "") => `${dashboard.base}/system${query}`;
/** A tool's group: its header and what is under it. */
const group = (page, tool) => page.locator(".dodd-page [data-part='rows'] > details").filter({ has: page.getByRole("heading", { name: `Scheduled in ${tool}` }) });
const said = async (at) => (await at.innerText()).replace(/\s+/g, " ").trim();
const row = (page, name) => rows(page).filter({ has: page.getByRole("link", { name, exact: true }) });
const alertIn = (page, tool) => group(page, tool).locator(".dodd-alert");
/** The words of the count, also where it is not drawn. */
const counted = (page, words) => eventually(async () => assert.equal(await count(page), words));

flow("jobs.outside", { server: "empty" }, async ({ page, phone, go }) => {
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [OWN + 6, OWN + 6]);
  const heads = await page.locator(".dodd-page [data-part='rows'] > details > summary h2").allTextContents();
  assert.deepEqual(heads.slice(-3), ["Scheduled in Claude Code · 2", "Scheduled in Codex · 2", "Scheduled in T3 Code · 2"]);
  assert.match(await said(row(page, "Morning brief")), /On.*Daily at 07:00.*Edit in Claude Code/);
  assert.match(await said(row(page, "Weekly tidy")), /Off.*Would run weekdays at 09:30.*Edit in Claude Code/i);
  assert.match(await said(row(page, "Nightly triage")), /On.*Mondays at 09:05.*Edit in Codex/);
  assert.match(await said(row(page, "Dependency check")), /On.*Mondays at 02:00.*Edit in T3 Code/);
  for (const [name, tool] of [["Morning brief", "Claude Code"], ["Nightly triage", "Codex"], ["Dependency check", "T3 Code"]]) assert.equal(await row(page, name).getByText(tool, { exact: true }).isVisible(), true, `the tool of ${name}`);
  for (const tool of ["Claude Code", "Codex", "T3 Code"]) {
    assert.equal(await group(page, tool).locator(".dodd-row :is(button, input, [role=switch])").count(), 0, "no switch and no Run now: a row is one link");
    assert.equal(await alertIn(page, tool).count(), 0);
  }
  assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
  await expectAccessible(page);

  await openRow(page, "Nightly triage");
  await panel(page).getByText("Sort the new issues.").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("job"), "codex:nightly");
  const words = await said(panel(page));
  for (const what of [/What it runs/i, /Mondays at 09:05/, /Next run: /, /Edit in Codex/, /Dodd only shows it\./]) assert.match(words, what);
  assert.equal(await panel(page).getByRole("switch").count(), 0);
  assert.equal(await panel(page).getByRole("button", { name: /Run now|Edit|Save/ }).count(), 0, "it only shows");
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: ".dodd-panel", allow: ".dodd-row, .dodd-time" });
});

flow("jobs.outside.panel", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url("?source=codex"), param: "job", name: "Nightly triage", noun: "job", from: "/api/jobs/record", phone, missing: "There is no job gone-for-good in this workspace." });
  const writes = watchWrites(page);
  await go(url("?job=t3:long-gone"));
  await panel(page).getByText("There is no job t3:long-gone in this workspace. It may have been renamed or deleted in T3 Code.").waitFor();
  // Where the tool can't be read, nobody knows whether it is gone.
  damage.t3(tools);
  try {
    await go(url("?job=t3:dependency-check"));
    await panel(page).getByRole("alert").filter({ hasText: "This job can't be read" }).waitFor();
    assert.equal(await panel(page).getByText("There is no job").count(), 0);
  } finally { mend.t3(tools); }
  await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
  await heading(page).filter({ hasText: "Dependency check" }).waitFor();
  if (phone) {
    // The state is not alone on its line: what runs the job, or where it comes from, stands beside it.
    const line = await panel(page).locator(".dodd-record-header [data-part='line']").evaluate((e) => {
      const state = e.querySelector(".dodd-status").getBoundingClientRect();
      return [...e.querySelectorAll("[data-part='facts'] > *")].map((f) => f.getBoundingClientRect()).filter((f) => f.width && f.top < state.bottom && f.bottom > state.top && f.left >= state.right).length;
    });
    assert.ok(line > 0, "something stands beside the state");
  }
  assert.deepEqual(writes(), []);
});

flow("jobs.outside.unreadable", desktop, async ({ page, go }) => {
  try {
    damage.codex(tools);
    damage.t3(tools);
    await go(url());
    await alertIn(page, "Codex").getByText("More may be scheduled in Codex than is shown here.").waitFor();
    await alertIn(page, "T3 Code").getByText("More may be scheduled in T3 Code than is shown here.").waitFor();
    assert.deepEqual([await group(page, "Codex").locator("h2").textContent(), await group(page, "T3 Code").locator("h2").textContent()], ["Scheduled in Codex · 2+", "Scheduled in T3 Code · –"], "not known is not 0");
    assert.deepEqual([await group(page, "Codex").locator(".dodd-row").count(), await group(page, "T3 Code").locator(".dodd-row").count(), await alertIn(page, "Claude Code").count()], [2, 0, 0]);
    await counted(page, `${OWN + 4} of at least ${OWN + 4}`);
    await expectAccessible(page);
    // The others stay usable, and so do the jobs of Dodd.
    await openRow(page, "Morning brief");
    await openRow(page, "content-review");
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });

    // The filters ask for other jobs: its alert is not among them. Asked for the tool itself, it is.
    await go(url("?runner=script"));
    await counted(page, `13 of at least ${OWN + 4}`);
    assert.equal(await group(page, "T3 Code").count(), 0);
    await go(url("?source=t3"));
    await alertIn(page, "T3 Code").waitFor();
    await counted(page, "Count unavailable");
    await page.getByText("None of the jobs that could be read match these filters").waitFor();

    mend.codex(tools);
    mend.t3(tools);
    await go(url());
    damage.t3(tools);
    await page.reload();
    await alertIn(page, "T3 Code").waitFor();
    mend.t3(tools);
    await alertIn(page, "T3 Code").getByRole("button", { name: "Retry" }).press("Enter");
    await alertIn(page, "T3 Code").waitFor({ state: "detached" });
    await counted(page, `${OWN + 6} of ${OWN + 6}`);
    assert.notEqual(await page.evaluate(() => document.activeElement.tagName), "BODY", "the focus is not lost with the alert");
  } finally {
    mend.codex(tools);
    mend.t3(tools);
  }
});

flow("jobs.outside.none", desktop, async ({ page, go }) => {
  try {
    forget["claude-code"](tools);
    await go(url());
    await counted(page, `${OWN + 4} of ${OWN + 4}`);
    assert.deepEqual([await group(page, "Claude Code").count(), await group(page, "Codex").count()], [0, 1]);
    for (const tool of ["codex", "t3"]) forget[tool](tools);
    await go(url());
    assert.deepEqual(await expectCount(page), [OWN, OWN]);
    assert.equal(await page.getByRole("heading", { name: /^Scheduled in/ }).count(), 0);
  } finally { writeOutside(tools); }
});

flow("jobs.outside.filters", desktop, async ({ page, go }) => {
  const all = OWN + 6;
  for (const [query, n] of [["?source=claude-code", 2], ["?source=codex,t3", 4], ["?q=triage", 1], ["?q=issues+codex", 1], ["?status=off", 3 + 3], ["?status=on&source=t3", 1], ["?runner=agent", 5 + 6], ["?runner=script", 13], ["?status=failing", 1]]) {
    await go(url(query));
    assert.deepEqual(await expectCount(page), [n, all], query);
  }
  await go(url());
  await page.getByRole("combobox", { name: "Source", exact: true }).click();
  for (const name of ["Claude Code", "Codex", "T3 Code"]) await page.getByRole("option", { name, exact: true }).waitFor();
  await page.getByRole("option", { name: "Codex", exact: true }).click();
  await eventually(() => assert.equal(new URL(page.url()).searchParams.get("source"), "codex"));
  assert.deepEqual(await expectCount(page), [2, all]);
  await page.keyboard.press("Escape");
});

flow("jobs.outside.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  damage.codex(tools);
  try {
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await go(url("?source=claude-code,codex,t3"));
      await alertIn(page, "Codex").waitFor();
      await expectNotClipped(page);
      await expectTargets(page, { scope: "main", allow: ".dodd-row" });
      assert.equal(await rows(page).count(), 6);
      assert.ok(Math.min(...await rows(page).evaluateAll((every) => every.map((e) => e.getBoundingClientRect().height))) >= 44);
      const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
      assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
      assert.equal(await row(page, "Morning brief").getByText("Edit in Claude Code").isVisible(), true);
    }
  } finally { mend.codex(tools); }
});

flow("jobs.outside.widths", desktop, async ({ page, go }) => {
  damage.t3(tools);
  try {
    await go(url());
    await alertIn(page, "T3 Code").waitFor();
    await expectWidths(page);
  } finally { mend.t3(tools); }
});
