// Health (/library/health) on the page kit (what every list does is spec 27, what every record does spec 31), over a workspace of its
// own in which every check finds something. What each broken source does to the numbers is scripts/health-page.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { ATLAS, REPORT, WRONG, writeHealth, writeSound } from "../fixtures/health.mjs";
import { expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectAll, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { expectRecord, heading, openRow, panel, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-health-")));
const ws = path.join(root, "ws");
const at = (rel) => path.join(ws, rel);
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeHealth(ws, path.join(root, "outside"));
  const homes = Object.fromEntries(["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (problem) => `${dashboard.base}/library/health${problem ? `?problem=${problem}` : ""}`;
const GROUPS = ["Needs you", "Agents can fix", "For information"];
const headers = (page) => page.locator(".dodd-page [data-part='rows'] h2").allTextContents();
const group = (page, name) => page.locator(".dodd-page [data-part='rows'] > .dodd-disclosure").filter({ has: page.getByRole("heading", { name: new RegExp(`^${name}`) }) });
const isOpen = (page, name) => group(page, name).evaluate((e) => e.open);
const row = (page, title) => rows(page).filter({ has: page.getByRole("link", { name: title, exact: true }) });
const said = async (page, title) => (await row(page, title).locator("[data-part='cell'], [data-part='note'], .dodd-status > [data-part='label']").allTextContents()).join(" | ");
const sections = (page) => panel(page).locator(".dodd-section-header").evaluateAll((all) => all.map((h) => h.innerText.replace(/\s+/g, " ").trim()));
// Not the rows of the loading picture, which have the same class.
const affected = (page) => panel(page).locator("[data-part='sections'] .dodd-row");
const alert = (page) => page.locator(".dodd-page > [data-part='list'] .dodd-alert");

flow("health.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  await expectAll(page, WRONG.length);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);

  assert.deepEqual(await headers(page), GROUPS.map((name) => `${name} · ${WRONG.filter(([of]) => of === name).length}`));
  assert.deepEqual(await links(page).allTextContents(), WRONG.map(([, title]) => title));
  for (const [of, title, n] of WRONG) {
    assert.equal(await group(page, of).getByRole("link", { name: title, exact: true }).count(), 1, `${title} is under ${of}`);
    const word = { "Needs you": "Attention", "Agents can fix": "Warning", "For information": "Info" }[of];
    assert.equal((await said(page, title)).replace(" affected", ""), `${n} | ${word}`);
  }
  assert.equal(await rows(page).locator("a, button").count(), WRONG.length, "one row is one link");
  assert.equal(await rows(page).first().locator(".health-word").evaluate((e) => e.getBoundingClientRect().width > 10), phone, "a card says what its number counts");
  assert.equal(await page.title(), "Knowledge · Health · Dodd");
  assert.equal(await page.locator(".topbar [data-part='heading']").textContent(), "Knowledge");
  assert.equal(await page.locator(".canvas > .dodd-tabs a[aria-current='page']").textContent(), "Health");
  await expectAccessible(page);
  // A row is one target as a whole.
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  const heights = await rows(page).evaluateAll((all) => all.map((r) => r.getBoundingClientRect().height));
  assert.ok(Math.min(...heights) >= 44, `rows of ${heights}`);

  await openRow(page, "Unread reports older than 7 days");
  await affected(page).first().waitFor();
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });
});

flow("health.record", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url(), param: "problem", name: "Known issues not seen recently", noun: "check", from: "/api/health/problem", phone });
});

flow("health.affected", { server: "empty" }, async ({ page, go }) => {
  await go(url("reports-unread"));
  await heading(page).filter({ hasText: "Unread reports older than 7 days" }).waitFor();
  assert.equal(await page.title(), "Unread reports older than 7 days · Knowledge · Health · Dodd");
  for (const words of ["Reports from more than a week ago that are not marked read.", "You read them or mark them read in the Library."]) await panel(page).getByText(words).waitFor();
  assert.deepEqual(await sections(page), ["What it means", "Who fixes it", "Affected 3"]);
  assert.deepEqual(await affected(page).evaluateAll((all) => all.map((r) => [r.querySelector("a").textContent, r.querySelector("time").textContent])), [["Backup report", "12 days ago"], ["Daily brief for NOVA", "9 days ago"], ["Weekly review of ATLAS", "8 days ago"]], "the oldest first");
  assert.deepEqual(await affected(page).locator(".dodd-tag").allTextContents(), ["Report", "Report", "Report"]);
  assert.equal(await panel(page).getByRole("link", { name: "All unread reports" }).getAttribute("href"), "/library?type=report&status=unread");

  // Every item leads to a page that has it.
  for (const id of ["reports-unread", "wiki-links", "mission-status", "inbox-old", "roadmaps", "lessons", "known-issues", "project-files"]) {
    await go(url(id));
    const link = affected(page).first().locator("a[data-part='title']");
    const [name, href] = [await link.textContent(), await link.getAttribute("href")];
    const answer = await page.request.get(new URL(href, dashboard.base).href);
    assert.equal(answer.status(), 200, `${id}: ${href}`);
    assert.ok(name);
  }
  await go(url("reports-unread"));
  await affected(page).first().locator("a").press("Enter");
  await page.waitForURL("**/library?item=ops-runs*");
  await page.getByRole("button", { name: "Mark read" }).filter({ visible: true }).first().waitFor(); // the reader, where it can be repaired
  await page.goBack();
  await heading(page).filter({ hasText: "Unread reports older than 7 days" }).waitFor();

  // What Dodd can't lead to is no link.
  await go(url("activation"));
  await affected(page).getByText("It is a link that leads out of its folder").waitFor();
  assert.equal(await affected(page).locator("a").count(), 0);
});

flow("health.fold", desktop, async ({ page, go }) => {
  await go(url());
  await expectAll(page);
  await group(page, "Agents can fix").locator("summary").press("Enter");
  await eventually(async () => assert.deepEqual(await Promise.all(GROUPS.map((name) => isOpen(page, name))), [true, false, true]));
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "For information · 3", "the rows of a closed group are no stop");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "Known issues not seen recently", "each row is one stop");
  assert.ok(await page.evaluate(() => document.activeElement.matches(":focus-visible")));

  await go(url());
  await expectAll(page);
  await eventually(async () => assert.equal(await isOpen(page, "Agents can fix"), false, "it stays closed"));
  await go(url("lessons"));
  await heading(page).filter({ hasText: "Lesson problems" }).waitFor();
  await eventually(async () => assert.equal(await isOpen(page, "Agents can fix"), true, "the group of the open check is open"));
});

flow("health.widths", desktop, async ({ page, go }) => {
  await go(url());
  await expectWidths(page);
});

flow("health.broken", desktop, async ({ page, go }) => {
  const [missions, away] = [at("content/missions"), path.join(root, "missions")];
  const rights = process.platform !== "win32" && process.getuid?.() !== 0;
  // Not allowed, where that holds; elsewhere a file in its place.
  const lock = () => { if (rights) fs.chmodSync(missions, 0); else { fs.renameSync(missions, away); fs.writeFileSync(missions, ""); } };
  const open = () => { if (rights) fs.chmodSync(missions, 0o755); else { fs.rmSync(missions); fs.renameSync(away, missions); } };
  const stopped = ["Broken wiki-links", "Broken links between files", "Missions without a valid status", "Session logs missing or incomplete"];
  lock();
  try {
    await go(url());
    await alert(page).getByText("Some of this page can't be read: Missions").waitFor();
    await expectAll(page, WRONG.length);
    assert.deepEqual(await headers(page), ["Needs you · 2", "Agents can fix · 9", "For information · 3"], "all that stand under it, as in every list");
    await group(page, "Agents can fix").locator("summary").getByText("4 could not run").waitFor();
    for (const title of stopped) assert.equal(await said(page, title), "– | Could not run");
    assert.equal(await said(page, "Lesson problems"), "1 affected | Warning", "the others stay");
    await expectAccessible(page);
    await expectWidths(page, [360, 1024]);

    await openRow(page, stopped[0]);
    await panel(page).locator(".dodd-alert summary").press("Enter");
    await panel(page).getByText("The folder content/missions can't be read.").waitFor();
    await panel(page).getByText("This check could not run, so what is affected is not known.").waitFor();
    assert.ok(!(await page.content()).includes(root), "no full path");
    // The closed panel has the page read again. Read after the folder is back, it would take the alert away before Retry is pressed.
    let answered;
    const retried = new Promise((resolve) => { answered = resolve; });
    const isRead = (u) => u.searchParams.has("_rsc") && u.pathname === "/library/health";
    await page.route(isRead, async (route) => { await retried; await route.continue(); });
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });

    open();
    const looked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/library/events");
    await alert(page).getByRole("button", { name: "Retry" }).press("Enter");
    assert.equal((await looked).status(), 204, "Retry looks at every file again");
    answered();
    await alert(page).waitFor({ state: "detached" });
    assert.equal(await said(page, stopped[0]), "2 affected | Warning");
    await eventually(async () => assert.equal(await focused(page), "Checks", "focus goes on to the list"));
  } finally {
    if (rights || fs.existsSync(away)) open();
  }

  // Read in part: what was found stays, and there may be more.
  const [readme, was] = [at(ATLAS), fs.readFileSync(at(ATLAS), "utf8")];
  try {
    fs.writeFileSync(readme, was.replace("title:", "title: [") + Array.from({ length: 205 }, (_, i) => `[[gone-${i}]]\n`).join(""));
    await eventually(async () => {
      await go(url("mission-status"));
      assert.equal(await said(page, "Missions without a valid status"), "May be incomplete | at least 2 affected | Warning");
    });
    await affected(page).first().waitFor();
    assert.deepEqual(await sections(page), ["What it means", "Who fixes it", "Affected at least 2"]);
    await panel(page).locator(".dodd-alert summary").press("Enter");
    await panel(page).getByText("The front matter of this file is damaged.").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await expectAccessible(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await go(url("wiki-links"));
    await panel(page).getByText("The first 200 are shown, 7 more are not.").waitFor();
    assert.equal((await sections(page))[2], "Affected 207");
    assert.equal(await affected(page).count(), 200);
  } finally {
    fs.writeFileSync(readme, was);
  }
});

const affectedNumber = async (page) => (await sections(page))[2];
/** The number of a row and of its open check, together. */
const both = (page, title, id, row, open) => eventually(async () => {
  assert.equal(new URL(page.url()).searchParams.get("problem"), id);
  assert.deepEqual([await rowNumber(page, title), await affectedNumber(page)], [row, `Affected ${open}`]);
});
const rowNumber = (page, title) => row(page, title).evaluateAll(([found]) => found?.querySelector("[data-part='cell']").textContent.replace(" affected", "") ?? null);
/** Writes a file for as long as `run` takes. */
const withFile = async (rel, change, run) => {
  const was = fs.readFileSync(at(rel), "utf8");
  fs.writeFileSync(at(rel), change(was));
  try { await run(); } finally { fs.writeFileSync(at(rel), was); }
};
const markRead = (text) => text.replace("title:", "reviewed: true\ntitle:");
const NOVA = "content/missions/nova-search/README.md";
const [UNREAD, STATUS] = ["Unread reports older than 7 days", "Missions without a valid status"];

flow("health.follows", desktop, async ({ page, go }) => {
  await go(url());
  await expectAll(page);
  await group(page, "For information").locator("summary").press("Enter");
  await row(page, UNREAD).getByRole("link").focus();
  // The list alone.
  await withFile(REPORT, markRead, async () => {
    await eventually(async () => assert.equal(await rowNumber(page, UNREAD), "2"));
    assert.deepEqual([await focused(page), await isOpen(page, "For information")], [UNREAD, false], "the focus and the closed group stay");
  });
  await eventually(async () => assert.equal(await rowNumber(page, UNREAD), "3"));
  // A file that is no document.
  await withFile("content/projects/kite/project.yaml", () => "version: 1\nkey: KITE\nname: KITE\n", async () => {
    await eventually(async () => assert.equal(await rowNumber(page, "Project files that can't be read"), null));
  });
  await eventually(async () => assert.equal(await rowNumber(page, "Project files that can't be read"), "1"));

  // With the open check.
  await openRow(page, UNREAD);
  await both(page, UNREAD, "reports-unread", "3", "3");
  await affected(page).first().locator("a").focus();
  await withFile(REPORT, markRead, async () => {
    await both(page, UNREAD, "reports-unread", "2", "2");
    assert.equal(await focused(page), "Backup report", "the focus stays in the panel");
  });
  await both(page, UNREAD, "reports-unread", "3", "3");

  // The last thing is repaired: the row goes, the open check stays and says so.
  await go(url("mission-status"));
  await both(page, STATUS, "mission-status", "1", "1");
  await withFile(NOVA, (text) => text.replace("title:", "status: active\ntitle:"), async () => {
    await both(page, STATUS, "mission-status", null, "0");
    await panel(page).getByText("Nothing is wrong here.").waitFor();
    assert.equal(await heading(page).textContent(), STATUS);
  });
  await both(page, STATUS, "mission-status", "1", "1");
});

flow("health.back", desktop, async ({ page, go }) => {
  // Two missions without a status; one is opened from the panel and repaired there, then Back.
  await withFile(ATLAS, (text) => text.replace("status: active\n", "").replace("\nstatus: active", ""), async () => {
    await eventually(async () => {
      await go(url());
      assert.equal(await rowNumber(page, STATUS), "2");
    });
    await openRow(page, STATUS);
    await both(page, STATUS, "mission-status", "2", "2");
    await settled(page);
    await affected(page).getByRole("link", { name: "NOVA search" }).click();
    await page.waitForURL((u) => u.pathname.startsWith("/missions"));
    await page.getByRole("heading", { name: "NOVA search" }).first().waitFor();
    await withFile(NOVA, (text) => text.replace("title:", "status: active\ntitle:"), async () => {
      await page.goBack();
      await both(page, STATUS, "mission-status", "1", "1");
    });
  });
});

flow("health.panel-retry", desktop, async ({ page, go }) => {
  if (process.platform === "win32" || process.getuid?.() === 0) return; // no rights to take away
  const folder = path.dirname(at(ATLAS));
  fs.chmodSync(folder, 0);
  try {
    assert.equal((await page.request.post(`${dashboard.base}/api/library/events`)).status(), 204);
    await go(url("session-logs"));
    await alert(page).waitFor();
    await both(page, "Session logs missing or incomplete", "session-logs", "at least 1", "at least 1");
  } finally {
    fs.chmodSync(folder, 0o755);
  }
  await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
  await both(page, "Session logs missing or incomplete", "session-logs", "2", "2");
  await alert(page).waitFor({ state: "detached" });
  assert.equal(await panel(page).locator(".dodd-alert").count(), 0);
});

flow("health.never-the-same", desktop, async ({ page, go }) => {
  // An open check that always says another number than its row: the list is read once more for it, and then it rests.
  await page.route("**/api/health/problem?*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), count: 9 } });
  });
  let reads = 0;
  page.on("request", (r) => { const u = new URL(r.url()); if (u.searchParams.has("_rsc") && u.pathname === "/library/health") reads += 1; });
  await go(url("reports-unread"));
  await both(page, UNREAD, "reports-unread", "3", "9");
  await page.waitForTimeout(5000);
  assert.equal(reads, 1);
});

flow("health.nothing-wrong", { server: "empty" }, async ({ page, phone, go }) => {
  const parts = ["content", ".claude", "CLAUDE.md", ".dodd/lessons"];
  const away = path.join(root, "away");
  fs.mkdirSync(path.join(away, ".dodd"), { recursive: true });
  for (const part of parts) fs.renameSync(at(part), path.join(away, part));
  try {
    writeSound(ws);
    await go(url());
    await page.locator(".dodd-empty").getByText("Nothing is wrong", { exact: true }).waitFor();
    assert.deepEqual([await rows(page).count(), await headers(page), await alert(page).count()], [0, [], 0]);
    await expectAccessible(page);

    // A link to a check that finds nothing any more stays good.
    await go(url("wiki-links"));
    await heading(page).filter({ hasText: "Broken wiki-links" }).waitFor();
    await panel(page).getByText("Nothing is wrong here.").waitFor();
    await panel(page).getByText("Clean").waitFor();
    if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  } finally {
    for (const part of parts) {
      fs.rmSync(at(part), { recursive: true, force: true });
      fs.renameSync(path.join(away, part), at(part));
    }
  }
});

flow("health.first-load-fails", desktop, async ({ page, go }) => {
  await go(`${dashboard.base}/inbox`);
  const lost = async (route) => {
    const response = await route.fetch();
    const text = await response.text();
    await route.fulfill({ response, body: text.split("\n").filter((line) => !line.includes('"needs-you"')).join("\n") });
  };
  const isRead = (u) => u.searchParams.has("_rsc") && u.pathname === "/library/health";
  await page.route(isRead, lost);
  await page.locator(".rail, nav").getByRole("link", { name: "Knowledge" }).first().click();
  await page.locator(".dodd-tabs").getByRole("link", { name: "Health" }).click();
  await page.locator(".dodd-page").getByRole("alert").filter({ hasText: "Checks can't be read" }).waitFor();
  assert.deepEqual([await rows(page).count(), await page.locator(".dodd-empty").count()], [0, 0], "failed is not empty");
  await page.unroute(isRead, lost);
  await page.locator(".dodd-page").getByRole("button", { name: "Retry" }).press("Enter");
  await expectAll(page, WRONG.length);
});

flow("health.old-addresses", desktop, async ({ page }) => {
  for (const [old, now] of Object.entries({ "/library/next": "/tasks", "/library/knowledge": "/library/health#health-knowledge", "/library/health?tab=next": "/tasks", "/library/health?tab=knowledge": "/library/health#health-knowledge", "/library/health?tab=install": "/system?tab=versions" })) {
    await page.goto(`${dashboard.base}${old}`, { waitUntil: "commit" });
    await page.waitForURL((u) => u.pathname + u.search + u.hash === now, { timeout: 20_000 });
  }
  // The former part "Knowledge": its checks stand in several groups now, and the address leads to the first of them.
  await page.setViewportSize({ width: 1280, height: 320 });
  await page.goto(`${dashboard.base}/library/health#health-knowledge`);
  await row(page, "Lesson problems").waitFor();
  const inView = (title) => row(page, title).evaluate((e) => { const { top, bottom } = e.getBoundingClientRect(); return top >= 0 && bottom <= window.innerHeight; });
  await eventually(async () => assert.deepEqual([await inView("Lesson problems"), await focused(page)], [true, "Lesson problems"], "Tab goes on from there"));
  // Only on arrival: a panel that closes leads back to the same address, and the page stays where it is.
  await rows(page).first().scrollIntoViewIfNeeded();
  await openRow(page, "Unread reports older than 7 days");
  await affected(page).first().waitFor();
  await page.keyboard.press("Escape");
  await eventually(async () => assert.equal(await panel(page).count(), 0));
  assert.equal(new URL(page.url()).hash, "#health-knowledge");
  await page.waitForTimeout(500);
  assert.deepEqual([await inView("Unread reports older than 7 days"), await inView("Lesson problems")], [true, false], "the page has not moved");
  // Also where its group was closed: that is kept in the browser.
  await group(page, "Agents can fix").locator("summary").press("Enter");
  await eventually(async () => assert.equal(await isOpen(page, "Agents can fix"), false));
  await page.reload();
  await eventually(async () => assert.deepEqual([await isOpen(page, "Agents can fix"), await inView("Lesson problems")], [true, true]));
  // Back from another page: the focus is not taken there again.
  await page.locator("a[href='/tasks']:visible").first().click();
  await page.waitForURL("**/tasks*");
  await page.goBack();
  await row(page, "Lesson problems").waitFor();
  await page.waitForTimeout(500);
  assert.notEqual(await focused(page), "Lesson problems");
  // An open check keeps the focus.
  await page.goto(`${dashboard.base}/library/health?problem=wiki-links#health-knowledge`);
  await heading(page).filter({ hasText: "Broken wiki-links" }).waitFor();
  await page.waitForTimeout(500);
  assert.notEqual(await focused(page), "Lesson problems");
  // Entered in the open page.
  await page.goto(`${dashboard.base}/library/health`);
  await row(page, "Lesson problems").waitFor();
  await rows(page).first().getByRole("link").focus();
  await eventually(async () => assert.equal(await inView("Lesson problems"), false));
  await page.evaluate(() => { window.location.hash = "health-knowledge"; });
  await eventually(async () => assert.deepEqual([await inView("Lesson problems"), await focused(page)], [true, "Lesson problems"]));
});
