// The Projects list on the page kit (what every list does is spec 27), over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { manifest, writeLabels, writeProjects, yaml } from "../fixtures/projects.mjs";
import { expectAccessible, expectCount, expectKeyboard, expectWidths, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-projects-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeProjects(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/projects${query}`;
/** With the key: a click right after the button appeared is taken for the second half of a double click. */
const retry = (page) => page.getByRole("button", { name: "Retry" }).press("Enter");
/** The list behind a number has as many tasks as the number says. */
const expectTasks = (page, n) => eventually(async () => assert.equal(await page.locator("tr.rg-row[data-register-row]").count(), n));
const line = (page) => page.locator(".topbar p");

flow("projects.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [10, 12]);
  await eventually(async () => assert.equal(await line(page).innerText(), phone ? "6 tasks without a project" : "12 projects · 3 need attention · 6 tasks without a project"));
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual((await links(page).allTextContents()).slice(0, 5), ["Payments platform", "Invoice tax engine", "Webhook delivery", "Identity service", "Metrics pipeline"]);
  const first = await rows(page).first().innerText();
  let from = 0;
  for (const words of ["ATLAS", "Payments platform", "9 open", "1 overdue", "2 decisions", "min ago", "Needs attention"]) {
    const at = first.indexOf(words, phone ? from : 0);
    assert.ok(at >= 0, `"${words}" in its place in "${first}"`);
    from = at;
  }
  const states = await rows(page).evaluateAll((all) => all.map((row) => /Needs attention|On track|Quiet/.exec(row.textContent)?.[0]));
  assert.deepEqual(states, [...Array(3).fill("Needs attention"), ...Array(3).fill("On track"), ...Array(4).fill("Quiet")]);
  assert.equal(await rows(page).locator("a, button").count(), 10, "one row is one link");
  assert.equal(await page.locator(".dodd-page .dodd-alert").count(), 0);
  await expectAccessible(page);
  if (!phone) await expectKeyboard(page);

  if (phone) {
    const clean = writeLabels(ws, ["OLD"]);
    try {
      await go(url());
      const label = page.getByRole("link", { name: "Open OLD" });
      await label.waitFor();
      assert.ok((await label.boundingBox()).height >= 44, "the link of a label has the size of a finger");
    } finally {
      clean();
    }
  }
  await go(url("?status=all&sort=name"));
  assert.deepEqual(await expectCount(page), [12, 12]);
  assert.equal((await links(page).allTextContents())[0], "Billing exports");
  await go(url("?q=ledger&status=paused"));
  assert.deepEqual([await expectCount(page), await links(page).allTextContents()], [[1, 12], ["Ledger archive"]]);
  const loose = line(page).getByRole("link", { name: "6 tasks without a project" });
  if (phone) {
    // The whole of a finger's size opens it, not only the words.
    const box = await loose.boundingBox();
    assert.ok(box.height >= 44, `the link is ${box.height}px high`);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + 4);
  } else await loose.click();
  await page.waitForURL("**/tasks?**unfiled=1");
  await expectTasks(page, 6);
  // More of them than the first view of Tasks shows.
  const clean = writeLabels(ws, Array(12).fill("OLD"));
  try {
    await go(url());
    await page.getByText("12 tasks use a project label that is not a project: OLD").waitFor();
    await page.getByRole("link", { name: "Open OLD" }).click();
    await page.waitForURL("**/tasks?**project=OLD");
    await expectTasks(page, 12);
  } finally {
    clean();
  }
});

flow("projects.widths", desktop, async ({ page, go }) => {
  const clean = writeLabels(ws, ["OLD", "OLD", "MISC", "a-label-that-somebody-typed-in-full-a-long-time-ago", "2026-01-01-notes"]);
  await go(url("?status=all"));
  await page.getByText("5 tasks use project labels that are not projects").waitFor();
  await expectWidths(page);
  clean();
});

flow("projects.unreadable", desktop, async ({ page, go }) => {
  const clean = writeLabels(ws, ["OLD", "MISC", "kite"]);
  fs.writeFileSync(manifest(ws, "KITE"), "version: 1\nkey: KITE\nname: [\n");
  const decisions = path.join(ws, ".dodd", "decisions");
  try {
    await go(url());
    assert.deepEqual(await expectCount(page), [9, 11]);
    // A project whose file is broken is one that can't be read, and not an unknown label too.
    await page.getByText("1 project could not be read: KITE").waitFor();
    await page.getByText("2 tasks use project labels that are not projects: MISC, OLD").waitFor();
    await expectAccessible(page);
    await page.getByText("Details").click();
    await page.getByText("content/projects/kite/project.yaml is not a valid project file. 3 open tasks of this project are not in the list.").waitFor();

    fs.writeFileSync(manifest(ws, "KITE"), yaml("KITE"));
    clean();
    fs.renameSync(decisions, `${decisions}-away`);
    fs.writeFileSync(decisions, "");
    await retry(page);
    await page.getByText("Some of this page could not be read: Decisions").waitFor();
    assert.deepEqual(await expectCount(page), [10, 12]);
    const first = await rows(page).first().innerText();
    for (const words of ["– decisions", "1 overdue", "Needs attention"]) assert.ok(first.includes(words), `"${words}" in "${first}"`);
    assert.equal(await rows(page).filter({ hasText: "Quiet" }).count(), 0, "nothing is called quiet while the decisions are not known");
    assert.equal(await line(page).innerText(), "12 projects · 6 tasks without a project");
  } finally {
    if (fs.existsSync(`${decisions}-away`)) {
      fs.rmSync(decisions);
      fs.renameSync(`${decisions}-away`, decisions);
    }
  }
  // Two files with one key: none of them can be trusted, so the page says so and keeps what it has.
  const twin = path.join(ws, "content", "projects", "twin", "project.yaml");
  fs.mkdirSync(path.dirname(twin), { recursive: true });
  fs.writeFileSync(twin, yaml("ATLAS"));
  await go(url());
  await page.getByText("Projects could not be read").waitFor();
  assert.equal(await page.getByText("No projects yet").count(), 0);
  fs.rmSync(path.dirname(twin), { recursive: true });
  await retry(page);
  assert.deepEqual(await expectCount(page), [10, 12]);
});
