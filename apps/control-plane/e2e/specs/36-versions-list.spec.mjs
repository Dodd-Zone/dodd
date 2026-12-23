// System > Versions and updates on the page kit (what every list does is spec 27), over a workspace of its own with made-up packs.
// Nothing here may update, restart, check or switch for real: every address that could is answered by the test, and any other write fails it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { ago, writeCheck, writeOff, writeUpdate, writeVersions } from "../fixtures/versions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack } from "../lib/device.mjs";
import { expectAccessible, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-versions-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeVersions(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/system?tab=versions${query}`;
const row = (page, name) => rows(page).filter({ has: page.getByRole("link", { name, exact: true }) });
const said = async (page, name) => (await row(page, name).innerText()).replace(/\s+/g, " ").trim();
const panel = (page) => page.locator(".rg-inspector");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const updateNow = (page) => page.getByRole("button", { name: /^Update now/ });
const alert = (page, text) => page.locator(".dodd-page .dodd-alert").filter({ hasText: text });
const dialog = (page) => page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ has: page.getByRole("button") }).last();
/** Presses a button whose place may just have changed: with the key, a click there is taken for the second half of a double click. */
const press = async (at) => { await at.waitFor(); await at.press("Enter"); };

/** Answers what could act, and notes every call: `on` holds the answers, by "METHOD path". Whatever is not named there fails. */
async function stop(page, on = {}) {
  const calls = [];
  await page.route((u) => u.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const name = `${request.method()} ${new URL(request.url()).pathname}`;
    const guarded = request.method() !== "GET" || name === "GET /api/install/update";
    if (!guarded && !(name in on)) return route.fallback();
    calls.push(request.postData() ? `${name} ${request.postData()}` : name);
    const answer = on[name];
    if (answer === undefined) return route.abort();
    const body = typeof answer === "function" ? await answer(request) : answer;
    return route.fulfill({ status: body.http ?? 200, json: body.json ?? body });
  });
  return calls;
}
const PLAN = { plan: { core: { current: "0.64.0", target: null }, packs: [{ name: "backups", current: "1.4.2", target: "1.5.0" }, { name: "disk-space", current: "0.3.0", target: "0.4.0" }] }, blockers: [] };
/** Gone when the page is loaded again. */
const mark = (page) => page.evaluate(() => { globalThis.marked = true; });
const loadedAgain = (page) => eventually(async () => assert.equal(await page.evaluate(() => globalThis.marked).catch(() => true), undefined, "the page loads again"), { timeout: 20_000 });

flow("versions.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  const calls = await stop(page);
  await openList(page, go, url());
  assert.deepEqual(calls, [], "opening asks for no plan and starts nothing");
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual(await links(page).allTextContents(), ["Dodd core", "backups", "Disk space", "maps", "notes", "worktrees"], "the core, then every pack");
  assert.match(await page.title(), /^System · Versions and updates/);

  assert.match(await said(page, "backups"), /1\.4\.2 .*1\.5\.0 .*Update ready/);
  assert.match(await said(page, "worktrees"), /2\.1\.0 .*2\.1\.0 .*Up to date.*1 page · 1 of 2 jobs on/);
  assert.match(await said(page, "notes"), /1\.0\.0 .*Off/);
  assert.match(await said(page, "maps"), /3\.0\.0 .*Not compatible/);
  await alert(page, "are ready. The dashboard restarts after the update.").waitFor();
  assert.match(await updateNow(page).getAttribute("aria-label"), /^Update now: .*backups 1\.5\.0, Disk space 0\.4\.0$/, "it says what it takes");
  assert.equal(await rows(page).getByRole("button").count(), 0, "one update, one button: none on a row");
  assert.doesNotMatch(await said(page, "backups"), /\bOn\b/, "the knob alone says on or off");
  const on = async (name) => page.getByRole("switch", { name: `Pack ${name}` }).isChecked();
  assert.deepEqual([await on("backups"), await on("notes")], [true, false]);
  for (const heading of ["Migrations waiting", "Waiting for a release", "Update history", "Keyboard"]) await page.getByRole("heading", { name: heading }).waitFor();
  await page.locator(".dodd-versions summary").filter({ hasText: "Dodd core: 1 change waits for a release" }).waitFor();
  assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer in the list");
  await expectAccessible(page);

  // Into a row and back, with the keys only on a desktop and with a finger on a phone.
  if (phone) await links(page).nth(1).tap();
  else {
    await button(page, "Restart").focus();
    for (let i = 0; i < 12 && (await focused(page)) !== "Dodd core"; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await focused(page), "focus is never lost on the way");
    }
    await page.keyboard.press("j");
    assert.equal(await focused(page), "backups");
    await page.keyboard.press("Enter");
  }
  await panel(page).waitFor();
  await page.waitForURL((u) => u.search === "?tab=versions&pack=backups");
  assert.match(await panel(page).innerText(), /backups/);
  assert.match(await page.title(), /^backups · /);
  if (!phone && (await page.evaluate(() => innerWidth)) > 1240) await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.matches("[data-part='panel'] h2")), true, "Enter leads to the title of the pack"));
  if (phone) {
    const box = await panel(page).boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 844], "the pack takes the whole screen");
    await page.goBack();
  } else {
    assert.notEqual(await row(page, "backups").getAttribute("data-selected"), null, "the open row is marked");
    await expectAccessible(page);
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), "backups", "focus is back on the row"));
  assert.deepEqual(calls, []);
});

flow("versions.addresses", desktop, async ({ page, go }) => {
  await stop(page);
  const moved = [["/status", ""], ["/packs", ""], ["/packs/worktrees", "&pack=worktrees"], ["/packs?pack=worktrees", "&pack=worktrees"], ["/status?pack=core", "&pack=core"]];
  for (const [from, to] of moved) {
    await go(dashboard.base + from);
    const at = new URL(page.url());
    assert.deepEqual([at.pathname, Object.fromEntries(at.searchParams)], ["/system", Object.fromEntries(new URL(url(to)).searchParams)], from);
  }
  await go(url("&pack=core"));
  await panel(page).getByRole("heading", { name: "Full check" }).waitFor();
  await go(url("&pack=maps"));
  await panel(page).getByText(/outside the tested range/).first().waitFor();
  await go(url("&pack=never-there"));
  await panel(page).getByText("Not installed").first().waitFor();
  await panel(page).getByText('There is no pack "never-there" in this workspace.').waitFor();
  // What a pack has, with its links.
  await go(url("&pack=worktrees"));
  assert.equal(await panel(page).getByRole("link", { name: "Open page" }).getAttribute("href"), "/packs/worktrees/trees");
  assert.equal(await panel(page).getByRole("link", { name: "Open in Jobs" }).first().getAttribute("href"), "/system?job=tree-cleanup");
  // Typed over by hand, and the history: Back closes, Forward opens.
  await go(url());
  await links(page).nth(5).click();
  await panel(page).waitFor();
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  await page.goForward();
  await panel(page).waitFor();
  assert.match(page.url(), /pack=worktrees$/);
});

flow("versions.widths", desktop, async ({ page, go }) => {
  await stop(page);
  await go(url());
  await expectWidths(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  // What is open stays open over a change of the width and a page that is read again.
  await links(page).nth(1).click();
  await panel(page).waitFor();
  const fold = page.locator(".dodd-versions details").filter({ hasText: "Last release check" });
  await fold.locator("summary").click();
  for (const width of [1920, 1024, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNotClipped(page);
    assert.equal(await panel(page).isVisible(), true, `the pack stays open at ${width}px`);
  }
  assert.equal(await fold.evaluate((d) => d.open), true, "the fold stays open");
});

flow("versions.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  await stop(page);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go(url());
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  }
});

flow("versions.states", desktop, async ({ page, go }) => {
  await stop(page);
  const again = async (status) => { writeUpdate(ws, status); await go(url()); };
  try {
    await again({ state: "rolled-back", error: "The build of the dashboard failed" });
    await alert(page, "The last update failed: The build of the dashboard failed. The version from before is back. The log is under Update history.").waitFor();
    await button(page, "Clear message").waitFor();
    assert.match(await said(page, "Dodd core"), /Update failed/);
    await expectAccessible(page);
    const fold = page.locator(".dodd-versions details").filter({ hasText: "Last one-click update" });
    assert.match(await fold.innerText(), /Failed, rolled back/);
    await fold.locator("summary").click();
    assert.match(await fold.innerText(), /core 0\.63\.0 to 0\.64\.0/);

    await again({ state: "blocked", error: "Two programs use the folders.", blockers: ["editor (412)", "terminal (97)"] });
    await alert(page, "The last update was blocked, so nothing was stopped or changed.").waitFor();
    await again({ state: "failed", phase: "prepare", error: "No space left on the disk" });
    await alert(page, "The last update failed: No space left on the disk. Nothing was stopped or changed. Correct this, then update again.").waitFor();
    assert.equal(await button(page, "Retry restart").count(), 0, "a restart does not help where nothing was stopped");
    await again({ state: "failed", upgradeState: "rolled-back", error: "The dashboard did not start" });
    await button(page, "Retry restart").waitFor();
    await again({ state: "updated" });
    assert.equal(await button(page, "Clear message").count(), 0, "an update that worked says nothing above the rows");
    await again({ state: "failed", what: [], error: "The dashboard did not start" });
    await alert(page, "The last restart failed: The dashboard did not start").waitFor();
    assert.equal(await page.getByText("Update failed").count(), 0, "a restart that failed marks no row");
    await again({ state: "rollback-incomplete", error: "1 file changed since" });
    await alert(page, "files that changed since the update began were left alone").waitFor();
    assert.equal(await page.getByText(/upgrade\.mjs --recover/).filter({ visible: true }).count(), 0, "a command is not in the sentence");
    await alert(page, "were left alone").getByText("Details", { exact: true }).click();
    await alert(page, "were left alone").getByText(/upgrade\.mjs --recover --ws <workspace> --yes --keep-changes/).waitFor();
    assert.match(await said(page, "backups"), /Update failed/);
    writeUpdate(ws, null);

    writeCheck(ws, { worktrees: { fetchError: "the network is down", latest: null } });
    await go(url());
    await alert(page, "The last release check could not reach every release.").waitFor();
    assert.match(await said(page, "worktrees"), /Check failed/);
    fs.rmSync(path.join(ws, ".dodd", "cache", "updates", "release-check.json"));
    await go(url());
    assert.match(await said(page, "worktrees"), /Not checked yet/);
    await page.locator(".topbar").getByText("Releases not checked yet").waitFor();
  } finally {
    writeUpdate(ws, null);
    writeCheck(ws);
  }
});

flow("versions.unreadable", desktop, async ({ page, go }) => {
  await stop(page);
  const file = path.join(ws, "dodd.config.yaml");
  const good = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, "moduleRoots: 5\n");
  const off = path.join(ws, "packs", "notes");
  const away = path.join(root, "notes-away");
  try {
    await go(url());
    const said = alert(page, "Some of this page can't be read: dodd.config.yaml");
    await said.waitFor();
    assert.equal(await page.getByText("No pack is installed").count(), 0, "packs that are not known are not said to be none");
    assert.equal(await page.getByRole("heading", { name: "Notes on packs" }).count(), 0, "and nobody is told to delete the \"off\" of a pack that is installed");
    assert.equal(await page.getByText("packOverrides").count(), 0);
    await said.getByText("Details").click();
    await said.getByText("The settings of this workspace are not valid, so its packs are not loaded.").waitFor();
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
    fs.writeFileSync(file, good);
    await said.getByRole("button", { name: "Retry" }).press("Enter");
    await row(page, "worktrees").waitFor();
    await said.waitFor({ state: "detached" });

    // The folder of a pack that is off is gone: it is named, and its "off" is not said to be a leftover.
    fs.renameSync(off, away);
    await go(url());
    await alert(page, "Some of this page can't be read: the folder of notes").waitFor();
    assert.equal(await page.getByText("packOverrides").count(), 0);
    await row(page, "worktrees").waitFor();
  } finally {
    if (fs.existsSync(away)) fs.renameSync(away, off);
    fs.writeFileSync(file, good);
  }
});

flow("versions.update", desktop, async ({ page, go }) => {
  let plan = PLAN;
  let status = null;
  const calls = await stop(page, { "GET /api/install/update": () => ({ ...plan, status }), "POST /api/install/update": () => { status = { state: "upgrading", at: new Date().toISOString() }; return { ok: true }; } });
  await go(url());
  const all = updateNow(page);

  // What blocks it is said, and nothing starts.
  plan = { ...PLAN, blockers: ["editor (412)"] };
  await press(all);
  await page.getByText("editor (412)").waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });

  // The question names everything, and "no" starts nothing.
  plan = PLAN;
  await press(all);
  await dialog(page).getByText("This updates backups from 1.4.2 to 1.5.0, Disk space from 0.3.0 to 0.4.0.").waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  assert.deepEqual(calls.filter((c) => !c.startsWith("GET")), []);

  await press(all);
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await alert(page, "An update is running").waitFor();
  assert.deepEqual(calls.filter((c) => !c.startsWith("GET")), ['POST /api/install/update {"stopMcp":false}'], "one update, not one for each pack");
  await eventually(async () => assert.match(await focused(page), /An update is running/, "the button is gone, so the focus is on what came of it"));
  assert.equal(await button(page, "Clear message").count(), 0);
  await mark(page);
  status = null; // it ended, and another window cleared its message already
  await loadedAgain(page);
});

flow("versions.running", desktop, async ({ page, go }) => {
  // An update that another window started: the page follows it.
  let status = { state: "upgrading", at: new Date().toISOString() };
  await stop(page, { "GET /api/install/update": () => ({ status }) });
  writeUpdate(ws, { state: "upgrading", at: ago(0) });
  try {
    await go(url());
    await alert(page, "An update is running: Dodd core 0.63.0 to 0.64.0, backups 1.4.0 to 1.4.2.").waitFor();
    await mark(page);
    writeUpdate(ws, null);
    status = { state: "updated", at: new Date().toISOString() };
    await loadedAgain(page);
  } finally {
    writeUpdate(ws, null);
  }
});

flow("versions.elsewhere", desktop, async ({ page, go }) => {
  // This page was open before another window started something: a press follows that, and starts nothing.
  let status = null;
  const calls = await stop(page, { "GET /api/install/update": () => ({ ...PLAN, status }) });
  await go(url());
  status = { state: "upgrading", at: new Date().toISOString(), what: ["disk-space 0.3.0 -> 0.4.0"] };
  await press(updateNow(page));
  await alert(page, "An update is running: Disk space 0.3.0 to 0.4.0.").waitFor();
  await eventually(async () => assert.match(await focused(page), /An update is running/));
  assert.equal(await dialog(page).count(), 0, "no question");
  status = null;
  await page.waitForLoadState("load");
  await eventually(async () => assert.equal(await updateNow(page).count(), 1, "the page loads again"), { timeout: 20_000 });
  status = { state: "stopping", at: new Date().toISOString(), what: [] };
  await press(updateNow(page));
  await alert(page, "The dashboard is restarting.").waitFor();
  assert.equal(await page.getByText("An update is running").count(), 0, "a restart is not called an update");
  status = null;
  await page.waitForLoadState("load");
  await eventually(async () => assert.equal(await updateNow(page).count(), 1, "the page loads again"), { timeout: 20_000 });
  // The other window starts it while the question is open here: "Update" follows it too.
  await press(updateNow(page));
  await dialog(page).getByText("This updates backups").waitFor();
  status = { state: "upgrading", at: new Date().toISOString(), what: ["disk-space 0.3.0 -> 0.4.0"] };
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await alert(page, "An update is running: Disk space 0.3.0 to 0.4.0.").waitFor();
  assert.deepEqual(calls.filter((c) => c.startsWith("POST")), []);
});

flow("versions.question", { server: "empty" }, async ({ page, phone, go }) => {
  // Back leaves the page, or on a phone only the question: in both cases nothing starts.
  const calls = await stop(page, { "GET /api/install/update": () => ({ ...PLAN, status: null }) });
  const asked = () => dialog(page).getByText("This updates backups").waitFor();
  if (phone) {
    await go(url());
    await escapeIsBack(page);
    await press(updateNow(page));
    await asked();
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    assert.equal(page.url(), url(), "the page stays");
  } else {
    for (const [from, name] of [["/packs/worktrees/trees", "another page"], ["/system", "another tab of the same page"]]) {
      await go(dashboard.base + from);
      await page.evaluate(() => { globalThis.marked = true; });
      await page.locator('a[href="/system?tab=versions"]').first().click();
      await press(updateNow(page));
      await asked();
      await page.goBack();
      await dialog(page).waitFor({ state: "detached" });
      await page.waitForURL((u) => u.pathname === from && u.search === "");
      assert.equal(await page.evaluate(() => globalThis.marked), true, `${name}, without a load`);
    }
  }
  assert.deepEqual(calls.filter((c) => c.startsWith("POST")), []);
});

flow("versions.leave", desktop, async ({ page, go }) => {
  // "Update" was pressed, and the page is left before the look at what is at work has its answer: the update still starts, once.
  let asked = 0;
  let answer;
  const held = new Promise((r) => { answer = r; });
  const calls = await stop(page, { "GET /api/install/update": async () => { if (++asked === 2) await held; return { ...PLAN, status: null }; }, "POST /api/install/update": { http: 409, json: { error: "A job is running." } } });
  await go(`${dashboard.base}/packs/worktrees/trees`);
  await mark(page);
  await page.locator('a[href="/system?tab=versions"]').first().click();
  await press(updateNow(page));
  await dialog(page).getByText("This updates backups").waitFor();
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await eventually(async () => assert.equal(asked, 2));
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/packs/worktrees/trees");
  assert.equal(await page.evaluate(() => globalThis.marked), true, "without a load");
  answer();
  await dialog(page).getByText("A job is running.").waitFor();
  assert.deepEqual(calls.filter((c) => c.startsWith("POST")), ['POST /api/install/update {"stopMcp":false}'], "and what came of it is said on the page that is open now");
});

flow("versions.restart", desktop, async ({ page, go }) => {
  let answer = { http: 409, json: { error: "A job is running.", blockers: ["nightly-backup"] } };
  const calls = await stop(page, { "GET /api/install/update": { status: { state: "restarted", at: new Date(Date.now() + 60_000).toISOString() } }, "POST /api/install/update": () => answer });
  await go(url());
  const yes = async () => {
    await press(button(page, "Restart"));
    await dialog(page).getByText("Restart the dashboard now?").waitFor();
    await dialog(page).getByRole("button", { name: "Restart", exact: true }).click();
  };
  await yes();
  await page.getByText("nightly-backup").waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  answer = { ok: true };
  await yes();
  await alert(page, "The dashboard is restarting.").waitFor();
  assert.deepEqual(calls.filter((c) => c.startsWith("POST")), Array(2).fill('POST /api/install/update {"restartOnly":true}'));
  await mark(page);
  await loadedAgain(page);
});

flow("versions.switch", desktop, async ({ page, go }) => {
  let answer = { ok: true, services: [{ id: "worktree-watch", outcome: "restarted" }], skippedFires: [] };
  // The answer and what it would have written; the made-up workspace only.
  const calls = await stop(page, { "POST /api/packs/worktrees/enabled": () => { if (answer.ok) writeOff(ws, "notes", "worktrees"); return answer; } });
  await go(url());
  const it = page.getByRole("switch", { name: "Pack worktrees" });
  await it.press("Space");
  await eventually(async () => assert.match(await said(page, "worktrees"), /Off/));
  assert.equal(await it.isChecked(), false);
  await page.getByRole("status").filter({ hasText: "Turned off; its settings and history are kept. Stopped worktree-watch." }).first().waitFor({ state: "attached" });
  assert.equal(new URL(page.url()).searchParams.get("pack"), null, "the switch does not open the row");
  await links(page).nth(5).click();
  await panel(page).getByText("Turned off; its settings and history are kept.").waitFor();
  await page.setViewportSize({ width: 1920, height: 1080 });
  assert.match(await panel(page).innerText(), /Turned off; its settings/, "what was said stays when the width changes");

  answer = { http: 409, json: { error: "The registry of this PC is locked." } };
  await page.setViewportSize({ width: 1440, height: 900 });
  await it.press("Space");
  await page.getByText("The registry of this PC is locked.").first().waitFor();
  assert.equal(await it.isChecked(), false, "a switch that failed stays where it was");
  await row(page, "worktrees").getByText("Not changed", { exact: true }).waitFor();
  // Something broke on the way: nobody knows if it was written, and the page is read again.
  answer = { http: 500, json: { error: "The dashboard stopped." } };
  writeOff(ws, "notes");
  await it.press("Space");
  await page.getByText("The dashboard stopped. It is not known if the pack was turned on.").first().waitFor();
  await row(page, "worktrees").getByText("Not known", { exact: true }).waitFor();
  await eventually(async () => assert.equal(await it.isChecked(), true, "the switch shows what was read after that"));
  assert.deepEqual(calls, ['POST /api/packs/worktrees/enabled {"enabled":false}', 'POST /api/packs/worktrees/enabled {"enabled":true}', 'POST /api/packs/worktrees/enabled {"enabled":true}']);
});

flow("versions.switch-elsewhere", desktop, async ({ page, go }) => {
  // What this page switched is not held against a newer read: another window turned the pack on again.
  await stop(page, {
    "POST /api/packs/worktrees/enabled": () => { writeOff(ws, "notes", "worktrees"); return { ok: true }; },
    "GET /api/jobs/release-check": () => ({ config: { timeoutMin: 3 }, recent: [{ id: 9, status: "success", startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), error: null }] }),
    "GET /api/jobs/pause": { paused: false },
    "POST /api/jobs/release-check/trigger": { ran: true },
  });
  try {
    await go(url());
    const it = page.getByRole("switch", { name: "Pack worktrees" });
    await it.press("Space");
    await eventually(async () => assert.match(await said(page, "worktrees"), /Turned off;/));
    await mark(page);
    writeOff(ws, "notes");
    await page.waitForTimeout(1100); // the clock of an answer counts whole seconds
    await press(button(page, "Check for releases")); // reads the page again
    await eventually(async () => assert.equal(await it.isChecked(), true), { timeout: 20_000 });
    assert.doesNotMatch(await said(page, "worktrees"), /Turned off|Off/);
    assert.equal(await page.evaluate(() => globalThis.marked), true, "without a load");
  } finally {
    writeOff(ws, "notes");
  }
});

flow("versions.check", desktop, async ({ page, go }) => {
  let recent = [];
  let answer = { ran: false };
  const calls = await stop(page, {
    "GET /api/jobs/release-check": () => ({ config: { timeoutMin: 3 }, recent }),
    "GET /api/jobs/pause": { paused: true },
    "POST /api/jobs/release-check/trigger": () => answer,
  });
  await go(url());
  await alert(page, "Scheduled jobs are paused").waitFor();
  const it = button(page, "Check for releases");
  await press(it);
  await page.getByText("The release check did not start, because another job is running").waitFor();

  const run = { id: 7, startedAt: new Date().toISOString(), endedAt: null, error: null };
  answer = { ran: true };
  recent = [{ ...run, status: "running" }];
  await page.getByText("Checking…").first().waitFor({ state: "attached" });
  // The check found a release: the rows say so without a reload.
  await mark(page);
  writeCheck(ws, { worktrees: { latest: "2.2.0", newer: ["2.2.0"] } }, new Date().toISOString());
  recent = [{ ...run, status: "success", endedAt: new Date().toISOString() }];
  try {
    await eventually(async () => assert.match(await said(page, "worktrees"), /2\.2\.0/), { timeout: 20_000 });
    assert.equal(await page.evaluate(() => globalThis.marked), true, "without a reload");
    recent = [{ ...run, id: 8, status: "failed", endedAt: new Date().toISOString(), error: "git is not there" }];
    await go(url());
    await alert(page, "The last run of the release check failed.").waitFor();
    assert.deepEqual([...new Set(calls.filter((c) => c.startsWith("POST")))], ["POST /api/jobs/release-check/trigger {}"]);
  } finally {
    writeCheck(ws);
  }
});
