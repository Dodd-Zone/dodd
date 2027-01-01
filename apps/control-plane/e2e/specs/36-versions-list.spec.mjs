// System > Versions and updates on the page kit (what every list does is spec 27), over a workspace of its own with made-up packs.
// Nothing here may update, restart, check or switch for real: every address that could is answered by the test, and any other write fails it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { ago, writeCheck, writeHistory, writeOff, writeUpdate, writeVersions } from "../fixtures/versions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack } from "../lib/device.mjs";
import { count, expectAccessible, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { expectRecord, heading, panel, settled } from "../lib/record.mjs";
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
const section = (page, name) => panel(page).getByRole("region", { name, exact: true });
const fold = (page, name) => panel(page).locator("details").filter({ has: page.locator("summary").filter({ hasText: name }) });
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** A line of the update history, by a part of its title. */
const attempt = (page, title) => page.locator(".dodd-versions .dodd-row").filter({ hasText: title });
const search = async (page) => {
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search and commands" }).getByRole("option", { name: /Versions and updates/ }).first().click();
};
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
    if (body === null) return route.abort(); // the dashboard is away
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
  assert.equal(await count(page), "", "no number in the toolbar");
  const checked = page.locator(".topbar p").filter({ hasText: /^Releases checked 2h ago$/ });
  await checked.waitFor();
  assert.equal(...(await checked.evaluate((p) => [p.querySelector("time"), p].map((el) => { const s = getComputedStyle(el); return `${s.fontFamily} ${s.fontSize} ${s.color}`; }))), "the time looks as the words before it");
  assert.match(await page.title(), /^System · Versions and updates/);

  assert.match(await said(page, "backups"), /1\.4\.2 .*1\.5\.0 .*Update ready/);
  assert.match(await said(page, "worktrees"), /2\.1\.0 .*2\.1\.0 .*Up to date.*1 page · 1 of 2 jobs on/);
  assert.match(await said(page, "notes"), /1\.0\.0 .*Off/);
  assert.match(await said(page, "maps"), /3\.0\.0 .*Not compatible/);
  // A switch that can't be used stands beside the state on a card, with no line of its own. None is printed.
  if (phone) {
    const maps = rows(page).filter({ hasText: "maps" });
    const [meta, knob] = await Promise.all([maps.locator("[data-part='meta']").boundingBox(), maps.getByRole("switch").boundingBox()]);
    assert.ok(knob.x > meta.x && knob.y < meta.y + meta.height && knob.y + knob.height > meta.y, `the switch at ${knob.y}, the versions and the state from ${meta.y} to ${meta.y + meta.height}`);
    // "Newest release not checked yet": a note goes on from the word before it.
    assert.deepEqual(await page.locator(".dodd-version-note").evaluateAll((all) => [...new Set(all.map((note) => getComputedStyle(note).textTransform))]).then((found) => found.filter((how) => how !== "lowercase")), []);
  }
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".dodd-versions-switch").filter({ visible: true }).count(), 0, "no switch on paper");
  await page.emulateMedia({ media: "screen" });
  await alert(page, "are ready. The dashboard restarts after the update.").waitFor();
  assert.match(await updateNow(page).getAttribute("aria-label"), /^Update now: .*backups 1\.5\.0, Disk space 0\.4\.0$/, "it says what it takes");
  assert.deepEqual(await rows(page).getByRole("button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label"))), ["Update only backups", "Update only Disk space"], "a row with a newer release has a button of its own, and no other row");
  assert.doesNotMatch(await said(page, "backups"), /\bOn\b/, "the knob alone says on or off");
  const on = async (name) => page.getByRole("switch", { name: `Pack ${name}` }).isChecked();
  assert.deepEqual([await on("backups"), await on("notes")], [true, false]);
  for (const heading of ["Migrations waiting", "Waiting for a release", "Update history"]) await page.getByRole("heading", { name: heading }).waitFor();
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
  await heading(page).filter({ hasText: "backups" }).waitFor();
  await page.waitForURL((u) => u.search === "?tab=versions&pack=backups");
  await eventually(async () => assert.match(await page.title(), /^backups · /));
  if (!phone && (await page.evaluate(() => innerWidth)) > 1240) await eventually(async () => assert.equal(await heading(page).evaluate((h) => h === document.activeElement), true, "Enter leads to the title of the pack"));
  if (phone) await page.goBack();
  else {
    assert.notEqual(await row(page, "backups").getAttribute("data-selected"), null, "the open row is marked");
    await expectAccessible(page);
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), "backups", "focus is back on the row"));
  assert.deepEqual(calls, []);
});

// The longest name a tab has, where the bar is narrowest: the heading is read whole, and the line beside it makes room.
flow("versions.heading", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await openList(page, go, url());
  await page.locator(".topbar p").filter({ hasText: /^Releases / }).waitFor();
  const heading = page.locator(".topbar h1");
  assert.equal(await heading.textContent(), "Versions and updates");
  assert.deepEqual(await heading.evaluate((h) => [h.scrollWidth - h.clientWidth]), [0], "the heading is cut");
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
  await panel(page).getByText(/It is made for core/).waitFor();
  await go(url("&pack=never-there"));
  await panel(page).getByText('There is no pack "never-there" in this workspace.').waitFor();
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

flow("versions.record", { server: "empty" }, async ({ page, phone, go }) => {
  await stop(page);
  await expectRecord(page, go, { url: url(), param: "pack", name: "worktrees", noun: "pack", from: "/api/versions/record", phone, missing: 'There is no pack "gone-for-good" in this workspace.' });
});

flow("versions.open", { server: "empty" }, async ({ page, phone, go }) => {
  const calls = await stop(page);
  await go(url("&pack=worktrees"));
  const words = async (at) => (await at.innerText()).replace(/\s+/g, " ").trim();
  await section(page, "Pages").waitFor();
  assert.match(await words(panel(page).locator(".dodd-record-header")), /Up to date.*Version 2\.1\.0/);
  assert.equal(await panel(page).locator("code", { hasText: /^Stale$/ }).count(), 1, "a mark for code is drawn as code");
  assert.doesNotMatch(await panel(page).innerText(), /`/);
  assert.equal(await section(page, "Pages").getByRole("link", { name: "Trees" }).getAttribute("href"), "/packs/worktrees/trees");
  assert.equal(await section(page, "Jobs").getByRole("link", { name: "1 of 2 on" }).getAttribute("href"), "/system?source=worktrees");
  await fold(page, "Each job").locator("summary").press("Enter");
  assert.deepEqual(await fold(page, "Each job").getByRole("link").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), ["/system?job=tree-cleanup", "/system?job=tree-scan"]);
  // 09:00 UTC in the job's file, said in the zone of this run (run.mjs), which the server and the browser have too.
  const nine = new Date(new Date().setUTCHours(9, 0, 0, 0)).toTimeString().slice(0, 5);
  assert.match(await words(fold(page, "Each job").getByRole("listitem").filter({ hasText: "tree-scan" })), new RegExp(`${nine}.*Never run.*On$`));
  assert.match(await words(section(page, "Release")), /Installed 2\.1\.0 Newest release 2\.1\.0 Code At v2\.1\.0, no local changes Updates Alone, or with the core and every other pack/);
  const details = fold(page, "Folder, settings and secrets");
  assert.equal(await details.evaluate((d) => d.open), false, "the folder and the settings come last, and folded");
  await details.locator("summary").press("Enter");
  assert.match(await words(details), /keepDays 14 .*FX_TREES_TOKEN/);
  const left = (at) => at.evaluate((e) => Math.round(e.getBoundingClientRect().left));
  assert.equal(await left(details.locator(".dodd-path [data-part='text']")), await left(details.locator("dd > code").first()), "the folder stands under the other values");
  for (const name of ["Pages", "Jobs"]) {
    const at = await section(page, name).getByRole("listitem").first().evaluate((li) => {
      const [r, t, i] = [li, li.querySelector("a"), li.querySelector("svg")].map((e) => e.getBoundingClientRect());
      return { fromRight: r.right - i.right, offLine: Math.abs((t.top + t.bottom - i.top - i.bottom) / 2) };
    });
    assert.ok(at.fromRight < 24 && at.offLine < 6, `the arrow of ${name} ends the line of its title: ${JSON.stringify(at)}`);
  }
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: ".dodd-panel", allow: ".dodd-row" });

  // Why a pack does not run, and what stays of it.
  await go(url("&pack=notes"));
  await panel(page).getByText("This pack is turned off. It keeps its settings, caches and history").waitFor();
  assert.equal(await panel(page).getByRole("link", { name: "Open Versions and updates" }).count(), 0, "nothing beside the list leads back to it");
  await go(url("&pack=maps"));
  await panel(page).getByText(/This pack is installed, and it does not run\. It is made for core 9\.0\.0 or newer, and this is /).waitFor();
  await press(panel(page).locator(".dodd-alert summary"));
  await panel(page).locator(".dodd-alert").getByText(/outside the tested range/).waitFor();
  await expectAccessible(page);

  // The commands of the core can be scrolled and copied with the keys.
  await go(url("&pack=core"));
  await section(page, "Full check").getByText("node ops/scripts/doctor.mjs --ws <workspace>").waitFor();
  await section(page, "Full check").getByRole("button", { name: /Copy/ }).waitFor();
  await fold(page, "Branch and commits").locator("summary").press("Enter");
  assert.match(await words(fold(page, "Branch and commits")), /Branch .*Commits /, "a development copy says its branch");
  assert.ok(await fold(page, "Branch and commits").evaluate((el) => el.querySelector("dt").getBoundingClientRect().left - el.getBoundingClientRect().left) >= 12, "its rows keep off the frame");
  await expectNotClipped(page);
  await expectAccessible(page);
  assert.deepEqual(calls, [], "reading starts nothing");
});

flow("versions.long", { server: "empty" }, async ({ page, phone, go }) => {
  await stop(page);
  const file = path.join(ws, "dodd.config.yaml");
  const good = fs.readFileSync(file, "utf8");
  const long = `${"A pack whose name goes on for as long as anybody could type it ".repeat(2)}${"without-a-place-to-break-".repeat(4)}`;
  let dir = path.join(ws, "packs", "deep");
  while (dir.length < 200) dir = path.join(dir, "a-folder-of-a-made-up-pack");
  fs.mkdirSync(path.join(dir, "modules", "fx-deep"), { recursive: true });
  fs.writeFileSync(path.join(dir, "dodd.pack.yaml"), `schema: dodd.pack/1\nid: fx-deep\nlabel: ${long}\nversion: 1.0.0\npackApi: 1\nhost:\n  core: ">=0.41.0 <1.0.0"\n`);
  fs.writeFileSync(path.join(dir, "modules", "fx-deep", "dodd.module.yaml"), `name: fx-deep\nconfig:\n  aSettingWithAVeryLongName: { default: "${"no-place-to-break".repeat(8)}" }\n`);
  fs.writeFileSync(file, good.replace("moduleRoots:\n", `moduleRoots:\n  - ${dir.replaceAll("\\", "/")}/modules\n`));
  try {
    for (const width of phone ? [390, 360] : [1920, 1440, 1024, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await go(url("&pack=fx-deep"));
      await fold(page, "Folder, settings and secrets").locator("summary").press("Enter");
      await fold(page, "Folder, settings and secrets").getByText("aSettingWithAVeryLongName").waitFor();
      await expectNotClipped(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing scrolls sideways at ${width}px`);
      if (!phone) continue;
      await go(url());
      await rows(page).filter({ hasText: "A pack whose name goes on" }).waitFor();
      await expectNotClipped(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nor the list at ${width}px`);
    }
  } finally {
    fs.writeFileSync(file, good);
    fs.rmSync(path.join(ws, "packs", "deep"), { recursive: true, force: true });
  }
});

flow("versions.stopped", { server: "empty" }, async ({ page, phone, go }) => {
  // A page of a pack that does not run: the same words, with the way to its switch.
  await stop(page);
  const answer = await go(`${dashboard.base}/packs/notes/anything`);
  assert.equal(answer.status(), 200);
  await page.getByText("This pack is turned off. It keeps its settings, caches and history").waitFor();
  assert.equal(await page.locator("main").getByRole("heading", { name: "notes" }).count(), 1, "its name once");
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  await settled(page); // this record refuses early presses on a page of its own too
  await page.getByRole("link", { name: "Open Versions and updates" }).click();
  await page.waitForURL((u) => u.search === "?tab=versions&pack=notes");
  await heading(page).filter({ hasText: "notes" }).waitFor();
  await go(`${dashboard.base}/packs/maps/anything`);
  await page.getByText(/it does not run\. It is made for core 9\.0\.0 or newer/).waitFor();
});

flow("versions.widths", desktop, async ({ page, go }) => {
  await stop(page);
  await go(url());
  await expectWidths(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  // What is open stays open over a change of the width and a page that is read again.
  await links(page).nth(1).click();
  await panel(page).waitFor();
  const check = page.locator(".dodd-versions details").filter({ hasText: "What the check found" });
  await check.locator("summary").click();
  for (const width of [1920, 1024, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNotClipped(page);
    assert.equal(await panel(page).isVisible(), true, `the pack stays open at ${width}px`);
  }
  assert.equal(await check.evaluate((d) => d.open), true, "the fold stays open");
});

flow("versions.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  await stop(page);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go(url());
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    // The switch stands beside what the card says, and not on a line below it.
    const [meta, knob] = await Promise.all([row(page, "backups").locator("[data-part='meta']"), row(page, "backups").locator(".dodd-versions-switch")].map((part) => part.evaluate((e) => e.getBoundingClientRect().toJSON())));
    assert.ok(knob.left >= meta.right - 1 && knob.top < meta.bottom, `at ${width}px the switch is beside the state`);
    // One that can't be switched says so, in full and inside the card.
    const [card, blocked] = await Promise.all([row(page, "maps"), row(page, "maps").getByText("Can't be switched")].map((part) => part.evaluate((e) => e.getBoundingClientRect().toJSON())));
    assert.ok(blocked.width > 60 && blocked.left >= card.left && blocked.right <= card.right && blocked.bottom <= card.bottom, `at ${width}px "Can't be switched" is inside its card`);
    // Two numbers on a card say which is which.
    for (const word of ["Installed", "Newest release"]) assert.equal(await row(page, "backups").getByText(word, { exact: true }).evaluate((e) => e.getBoundingClientRect().width > 20), true, `${word} at ${width}px`);
    assert.match(await said(page, "backups"), /Installed 1\.4\.2 Newest release 1\.5\.0/);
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
    assert.match(await attempt(page, "Dodd core 0.63.0 to 0.64.0, backups 1.4.0 to 1.4.2").innerText(), /From the dashboard[\s\S]*Failed, rolled back/);
    const last = page.locator(".dodd-versions details").filter({ hasText: "Details of this attempt from the dashboard" });
    await last.locator("summary").press("Enter");
    assert.match(await last.innerText(), /The build of the dashboard failed[\s\S]*updates\/fixture-1\.log/, "the updater's own words, and its log");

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
    assert.doesNotMatch(await alert(page, "were left alone").innerText(), /upgrade\.mjs/, "a command is not in the sentence");
    for (const [name, code] of [["After you restored them", "--yes"], ["To keep them as they are", "--yes --keep-changes"]]) {
      await page.locator(".dodd-code").filter({ hasText: name }).getByText(`node ops/scripts/upgrade.mjs --recover --ws <workspace> ${code}`, { exact: true }).waitFor();
    }
    const gaps = await page.locator(".dodd-code").evaluateAll((all) => all.map((el) => el.nextElementSibling.getBoundingClientRect().top - el.getBoundingClientRect().bottom));
    assert.ok(gaps.length === 2 && gaps.every((gap) => gap >= 8), `the commands stand apart from each other and from the rows: ${gaps}`);
    await expectAccessible(page);
    assert.match(await said(page, "backups"), /Update failed/);
    writeUpdate(ws, null);

    writeCheck(ws, { worktrees: { fetchError: "the network is down", latest: null } });
    await go(url());
    await alert(page, "The last release check could not reach every release.").waitFor();
    assert.match(await said(page, "worktrees"), /Check failed.*Not known/);
    await alert(page, "could not reach every release").getByRole("button", { name: "Check now" }).waitFor();
    fs.rmSync(path.join(ws, ".dodd", "cache", "updates", "release-check.json"));
    await go(url());
    await page.locator(".topbar").getByText("Releases not checked yet").waitFor();
    assert.match(await said(page, "worktrees"), /2\.1\.0.*newest release not known.*Not known/, "installed, and nothing to compare it with");
    await alert(page, "Releases have not been checked yet").getByRole("button", { name: "Check now" }).waitFor();
    assert.equal(await page.locator("main").getByText("Not checked yet").count(), 0, "said once, under the title of the page");
    assert.equal(await page.getByRole("heading", { name: "Waiting for a release" }).count(), 0);
    await attempt(page, "No release check yet").waitFor();
    await expectAccessible(page);
  } finally {
    writeUpdate(ws, null);
    writeCheck(ws);
  }
});

flow("versions.history", { server: "empty" }, async ({ page, phone, go }) => {
  let fails = false;
  await stop(page);
  await page.route("**/api/install/history?*", (route) => (fails ? route.fulfill({ status: 500, json: { error: "made up" } }) : route.fallback()));
  const shown = () => page.locator(".dodd-versions .dodd-row").count();
  const more = page.getByRole("button", { name: /^Show \d+ more$/ });
  try {
    await go(url());
    await page.getByText("No update has run here yet.").waitFor();
    assert.equal(await attempt(page, "Last release check").getByRole("link", { name: "View job" }).getAttribute("href"), "/system?job=release-check");

    writeHistory(ws, 23);
    await go(url());
    assert.equal(await shown(), 21, "the check, and the newest twenty");
    assert.match(await attempt(page, "Dodd core 0.1.16 to 0.1.17").innerText(), /Failed/);
    fails = true;
    await press(more);
    await page.getByText("Older updates can't be read now.").waitFor();
    assert.equal(await shown(), 21, "what is there stays");
    fails = false;
    await press(page.locator(".dodd-versions").getByRole("button", { name: "Retry" }));
    await eventually(async () => assert.equal(await shown(), 24));
    await attempt(page, "Dodd core 0.1.0 to 0.1.1").waitFor();
    assert.equal(await more.count(), 0);
    await expectNotClipped(page);
    await expectAccessible(page);
    if (phone) await expectTargets(page, { scope: ".dodd-versions", allow: ".dodd-row" });

    writeHistory(ws, 103);
    await go(url());
    for (let i = 0; i < 4; i++) { await eventually(async () => assert.equal(await shown(), 21 + 20 * i)); await press(more); }
    await page.getByText("3 older ones are in the state folder, under updates/history and upgrades.").waitFor();
    await eventually(async () => assert.match(await focused(page), /^3 older ones/, "the button is gone, and the focus is on what stands there"));
  } finally {
    writeHistory(ws, null);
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
    // An open pack can't be told from one that is gone, so that is not said.
    await go(url("&pack=worktrees"));
    await panel(page).getByText("This pack can't be read").waitFor();
    await press(panel(page).locator(".dodd-alert summary"));
    await panel(page).getByText('Whether "worktrees" is installed is not known: dodd.config.yaml.').waitFor();
    assert.equal(await panel(page).getByText("There is no pack").count(), 0);
    await go(url());
    await said.waitFor();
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

flow("versions.one", { server: "empty" }, async ({ page, phone, go }) => {
  // One pack alone, from its row: the question, a refusal with its reason, then the running state.
  const ONE = { plan: { only: "backups", core: { current: "0.64.0", target: null }, packs: [{ name: "backups", current: "1.4.2", target: "1.5.0" }, { name: "disk-space", current: "0.3.0", target: null }] }, blockers: [] };
  let plan = ONE;
  let status = null;
  let refuse = true;
  const asked = [];
  const calls = await stop(page, {
    "GET /api/install/update": (request) => { asked.push(new URL(request.url()).search); return { ...plan, status }; },
    "POST /api/install/update": () => {
      if (refuse) return { http: 409, json: { error: "The update can't start yet.", blockers: ["pack 'backups' was not updated: v1.5.0 supports core >=9.0.0, which excludes v0.64.0."] } };
      status = { state: "upgrading", at: new Date().toISOString(), what: ["backups 1.4.2 -> 1.5.0"] };
      return { ok: true };
    },
  });
  await go(url());
  await settled(page);
  const own = button(page, "Update only backups");
  const yes = () => dialog(page).getByRole("button", { name: "Update", exact: true });
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) {
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    const [card, mine, knob] = await Promise.all([row(page, "backups"), own, row(page, "backups").locator(".dodd-versions-switch")].map((part) => part.evaluate((e) => e.getBoundingClientRect().toJSON())));
    assert.ok([mine, knob].every((r) => r.left >= card.left && r.right <= card.right && r.bottom <= card.bottom), "the button and the switch stay inside their card");
    assert.ok(mine.right <= knob.left + 1 || mine.bottom <= knob.top + 1, "and apart from each other");
  }

  // A plan that says why the pack stays: nothing is asked and nothing starts.
  plan = { plan: { ...ONE.plan, upToDate: false, blockers: ["pack 'backups' was not updated: its new release needs a newer core."] }, blockers: [] };
  await press(own);
  await dialog(page).getByText("its new release needs a newer core").waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  assert.deepEqual(calls.filter((c) => c.startsWith("POST")), []);
  assert.equal(asked.at(-1), "?only=backups", "the plan is asked for that pack alone");

  // The question names that pack only, and a start that the server refuses is said, with its reason.
  plan = ONE;
  await press(own);
  await dialog(page).getByText("This updates backups from 1.4.2 to 1.5.0. The core and the other packs stay as they are.").waitFor();
  await yes().click();
  await dialog(page).getByText("which excludes v0.64.0").waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await own.waitFor();

  refuse = false;
  await press(own);
  await yes().click();
  await alert(page, "An update is running: backups 1.4.2 to 1.5.0.").waitFor();
  assert.equal(calls.filter((c) => c.startsWith("POST")).at(-1), 'POST /api/install/update {"stopMcp":false,"only":"backups"}');
  assert.equal(await rows(page).getByRole("button").count(), 0, "nothing offers a second update");
  await mark(page);
  status = null;
  await loadedAgain(page);
});

flow("versions.long-update", desktop, async ({ page, go }) => {
  // One step that takes 25 minutes, and then a dashboard that is away for 11.
  await page.clock.install();
  let answer = { status: { state: "upgrading", at: new Date().toISOString() } };
  await stop(page, { "GET /api/install/update": () => answer });
  writeUpdate(ws, { state: "upgrading", at: ago(0) });
  const pass = async (minutes) => {
    for (let i = 0; i < minutes * 2; i++) {
      await page.clock.fastForward(30_000);
      await new Promise((done) => setTimeout(done, 40)); // the question and its answer take real time
    }
  };
  try {
    await go(url());
    await alert(page, "An update is running").waitFor();
    await pass(25);
    await alert(page, "An update is running").waitFor();
    assert.deepEqual([await updateNow(page).count(), await dialog(page).count()], [0, 0], "nothing offers a second update");
    answer = null;
    await pass(11);
    await dialog(page).getByText("The dashboard has not answered for ten minutes. This page goes on asking.").waitFor();
    await page.keyboard.press("Escape");
    await alert(page, "An update is running").waitFor();
    assert.equal(await updateNow(page).count(), 0);
    await mark(page);
    writeUpdate(ws, null);
    answer = { status: null };
    await pass(1);
    await loadedAgain(page);
  } finally {
    writeUpdate(ws, null);
  }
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
  // A link that is pressed while the dashboard is away for it says the same: nobody has to start Dodd.
  await page.route(/_rsc=|api\/health/, (r) => r.abort());
  await page.locator('.dodd-tabs a:not([aria-current="page"])').first().click();
  const said = page.locator(".dodd-toasts [data-part='toast'] [data-part='text'] > [dir]");
  await said.waitFor();
  assert.deepEqual(await said.allTextContents(), ["An update is running: Disk space 0.3.0 to 0.4.0."]);
  // It answers for a moment, so the link leads on, and is away again: the update is still the reason, also where nothing follows it.
  const from = page.url();
  await page.unroute(/_rsc=|api\/health/);
  await page.waitForURL((at) => at.href !== from);
  await said.waitFor({ state: "detached" });
  await page.waitForLoadState("networkidle");
  await page.route(/_rsc=|api\/health/, (r) => r.abort());
  await page.locator('.dodd-tabs a:not([aria-current="page"])').last().click();
  await said.waitFor();
  assert.deepEqual(await said.allTextContents(), ["An update is running: Disk space 0.3.0 to 0.4.0."]);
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
    // The tabs of System replace their entry. From one to the other with Back is still possible where Search opened the second one.
    for (const [from, name] of [["/packs/worktrees/trees", "another page"], ["/system", "another tab of the same page"]]) {
      await go(dashboard.base + from);
      await page.evaluate(() => { globalThis.marked = true; });
      await search(page);
      await page.waitForURL(url());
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
  const calls = await stop(page, { "GET /api/install/update": async () => { if (++asked === 2) await held; return { ...PLAN, status: null }; }, "POST /api/install/update": { http: 409, json: { error: "Up to date: nothing to install." } } });
  await go(`${dashboard.base}/packs/worktrees/trees`);
  await mark(page);
  await search(page);
  await press(updateNow(page));
  await dialog(page).getByText("This updates backups").waitFor();
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await eventually(async () => assert.equal(asked, 2));
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/packs/worktrees/trees");
  assert.equal(await page.evaluate(() => globalThis.marked), true, "without a load");
  answer();
  await dialog(page).getByText("Up to date: nothing to install.").waitFor();
  assert.deepEqual(calls.filter((c) => c.startsWith("POST")), ['POST /api/install/update {"stopMcp":false}'], "and what came of it is said on the page that is open now");
});

flow("versions.restart", desktop, async ({ page, go }) => {
  const done = { state: "restarted", at: new Date(Date.now() + 60_000).toISOString() };
  let running = null;
  let answer = { http: 500, json: {} };
  const calls = await stop(page, { "GET /api/install/update": () => ({ status: done, running }), "POST /api/install/update": () => answer });
  const posts = () => calls.filter((c) => c.startsWith("POST")).map((c) => JSON.parse(c.slice(c.indexOf("{"))));
  const gone = () => dialog(page).waitFor({ state: "detached" });
  const yes = (name) => dialog(page).getByRole("button", { name, exact: true });
  await go(url());

  // Nothing runs: the question as before, and what goes wrong is said. Nothing restarts before the yes, and no button says so.
  await press(button(page, "Restart"));
  await dialog(page).getByText("Restart the dashboard now? Scheduled jobs pause while it restarts.", { exact: true }).waitFor();
  assert.equal(await page.getByText("Restarting…").count(), 0);
  await yes("Restart").click();
  await dialog(page).getByText("The dashboard answered with an error (500). Try again.", { exact: true }).waitFor();
  // The cross that every dialog has, and one button under the text. Both have a name.
  assert.equal(await dialog(page).getByRole("button", { name: "Close", exact: true }).count(), 2);
  const foot = dialog(page).locator("[data-part=foot]").getByRole("button");
  assert.deepEqual(await foot.allTextContents(), ["Close"], "nothing to say yes to");
  await foot.click();
  await gone();
  assert.deepEqual(posts(), [{ restartOnly: true }]);

  // A job runs: the question names it, a stray Enter means no, and nothing is sent.
  running = { job: "nightly-backup" };
  await press(button(page, "Restart"));
  await dialog(page).getByText("nightly-backup is still running. Restarting stops it.", { exact: true }).waitFor();
  await dialog(page).getByText("Restart Dodd now?", { exact: true }).waitFor();
  await eventually(async () => assert.equal(await focused(page), "Cancel"));
  await page.keyboard.press("Enter");
  await gone();
  assert.equal(posts().length, 1);

  // Another one has started by the time of the yes, and then nobody can tell: it asks each time, and each yes is for what the question said.
  answer = { http: 409, json: { error: "x", running: { job: "weekly-review" } } };
  await press(button(page, "Restart"));
  await yes("Restart now").click();
  await dialog(page).getByText("weekly-review is still running. Restarting stops it.", { exact: true }).waitFor();
  assert.equal(await page.getByText("Restarting…").count(), 0, "nor before the next yes");
  answer = { http: 409, json: { error: "x", running: { job: null } } };
  await yes("Restart now").click();
  await dialog(page).getByText("Dodd can't read whether a job is running. Restarting stops one that is.", { exact: true }).waitFor();
  answer = { ok: true };
  await yes("Restart now").click();
  await alert(page, "The dashboard is restarting.").waitFor();
  assert.deepEqual(posts().slice(1), [{ job: "nightly-backup" }, { job: "weekly-review" }, { job: null }].map((stopping) => ({ restartOnly: true, stopping })));
  await mark(page);
  await loadedAgain(page);
});

flow("versions.update-stops-a-job", desktop, async ({ page, go }) => {
  let status = null;
  let answer = { http: 409, json: { error: "x", running: { job: "nightly-backup" } } };
  const calls = await stop(page, { "GET /api/install/update": () => ({ ...PLAN, status }), "POST /api/install/update": () => answer });
  await go(url());
  await press(updateNow(page));
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await dialog(page).getByText("nightly-backup is still running. The update stops it if it has not finished by then.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await press(updateNow(page));
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Update now", exact: true }).waitFor();
  answer = { ok: true };
  await dialog(page).getByRole("button", { name: "Update now", exact: true }).click();
  await alert(page, "An update is running").waitFor();
  const posts = () => calls.filter((c) => c.startsWith("POST")).map((c) => c.replace("POST /api/install/update ", ""));
  assert.deepEqual(posts(), ['{"stopMcp":false}', '{"stopMcp":false}', '{"stopMcp":false,"stopping":{"job":"nightly-backup"}}']);

  // Another window started an update while the question was open: the yes follows that one and starts nothing.
  await go(url());
  answer = { http: 409, json: { error: "x", running: { job: "nightly-backup" } } };
  await press(updateNow(page));
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Update now", exact: true }).waitFor();
  status = { state: "upgrading", at: new Date().toISOString(), what: ["disk-space 0.3.0 -> 0.4.0"] };
  await dialog(page).getByRole("button", { name: "Update now", exact: true }).click();
  await alert(page, "An update is running").waitFor();
  assert.equal(posts().length, 4, "asked once more, and no yes was sent");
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
    // Reads the page again, and that before the check is started. The start must have its answer from here before this window closes: one
    // that is still held then can reach the dashboard, and a real check writes over the file of the next test.
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/jobs/release-check/trigger")), press(button(page, "Check for releases"))]);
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
