// The Library list on the page kit (what every list does is spec 27) and its open document, over a workspace of its own whose files
// change here. What the Library itself changes in the open document is spec 11.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { DOCUMENTS, fileOf, idOf, IN_VAULT, REPORTS, UNREAD, writeDocument, writeLibrary, writeNote } from "../fixtures/library.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-library-list-")));
const ws = path.join(root, "ws");
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The core's own job prompts are documents, too, and as new as the checkout: anywhere in the list. */
const CORE = fs.globSync("modules/*/jobs/*/prompt.md", { cwd: path.resolve(app, "..", "..") }).length;
const ALL = DOCUMENTS + CORE;
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeLibrary(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
/** A day of 2026 as a list shows it: with its year once that is over. */
const in2026 = (day) => (new Date().getFullYear() === 2026 ? day : `${day} 2026`);
const url = (query = "") => `${dashboard.base}/library${query}`;
const at = (id) => `?item=${encodeURIComponent(id)}`;
const query = (page) => decodeURIComponent(new URL(page.url()).search);
const item = (page) => new URL(page.url()).searchParams.get("item");
const row = (page, words) => rows(page).filter({ hasText: words });
const AUDIT = "Audit the ATLAS payout rounding";
/** The row of the mission, not that of its session, which has the same words in its title. */
const audit = (page) => page.locator(".dodd-page .dodd-row a[data-part='title']").filter({ hasText: new RegExp(`^${AUDIT}`) });
const panel = (page) => page.locator(".dodd-panel");
const text = (page) => page.locator(".dodd-document > [data-part='text']");
const search = (page) => page.getByRole("searchbox", { name: "Search the library" });
const said = async (page, words) => (await row(page, words).innerText()).replace(/\s+/g, " ");
const GONE = "This document is not there any more. It may have been moved, renamed or deleted.";
const NOTE = "2026-12-20-reverse-charge";
const VAULT_ITEM = "vault/decisions/ledger-rounding/README.md";
/** A note of this test only: tests share the workspace. */
const own = (name, title, body) => {
  writeNote(ws, name, title, body);
  return () => fs.rmSync(fileOf(ws, idOf.note(name)), { force: true });
};

flow("library.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [ALL, ALL]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual((await links(page).allTextContents()).filter((title) => /^(Content|Check|Ask)/.test(title)).slice(0, 7), ["Content health 14", "Content health 13", "Content health 12", "Content health 11", "Content health 10", "Check payout retries on weekends", "Ask about reverse charge"], "what changed last stands first");
  assert.match(await said(page, "Content health 14"), /^Report Content health 14 2h ago$/);
  assert.match(await said(page, "Content health 13"), /ATLAS 7h ago$/);
  assert.match(await said(page, "Check payout retries"), /^Note /);
  assert.match(await said(page, "First session on Replay failed ORBIT webhooks"), /ORBIT 4 days ago$/, "a session has the project of its mission");
  assert.equal(await rows(page).locator("a, button").count(), 50, "one row is one link");
  assert.equal(await rows(page).getByRole("img", { name: "Unread" }).count(), UNREAD);
  assert.equal(await panel(page).count(), 0, "no document opens by itself");
  await expectAccessible(page);
  await page.getByRole("button", { name: /^Show \d+ more/ }).click();
  assert.deepEqual(await expectCount(page), [ALL, ALL]);

  await go(url());
  const first = "Content health 14";
  if (phone) await row(page, first).tap();
  else {
    // With the keys only: from the search to a row and into it.
    await search(page).focus();
    for (let i = 0; i < 16 && (await focused(page)) !== first; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus is never lost on the way");
    }
    assert.equal(await focused(page), first, "Tab reaches the row");
    await page.keyboard.press("Enter");
  }
  await panel(page).getByText("The quarterly zanzibar check found nothing.").waitFor();
  assert.equal(item(page), idOf.report(14));
  await eventually(async () => assert.equal(await page.title(), "Content health 14 · Knowledge · Library · Dodd"));
  assert.ok(await panel(page).getByRole("button", { name: "Mark read" }).isVisible(), "opening does not mark it read");
  if (!phone && (await page.evaluate(() => innerWidth)) > 1240) await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.matches("[data-part='panel'] h2")), true, "Enter leads to the title of the document"));
  if (phone) {
    assert.equal(await row(page, first).isVisible(), false, "the document is the page");
    assert.equal((await panel(page).boundingBox()).width, 390);
  } else {
    await expectAccessible(page);
    assert.notEqual(await row(page, first).getAttribute("data-selected"), null, "the open row is marked");
    // Beside the list the document moves along with the keys, there and back.
    await go(url("?type=report"));
    await row(page, first).click();
    for (const [key, title] of [["j", "Content health 13"], ["j", "Content health 12"], ["k", "Content health 13"], ["k", first]]) {
      await page.keyboard.press(key);
      await panel(page).getByRole("heading", { name: title, exact: true }).waitFor();
      await eventually(async () => assert.equal(await focused(page), title, "focus goes along"));
    }
  }
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url(phone ? "" : "?type=report"));
  await eventually(async () => assert.equal(await focused(page), first, "Back returns to the row"));
});

flow("library.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const q of ["", at(idOf.mission("2026-12-01-payout-audit")), at(idOf.note(NOTE))]) {
      await go(url(q));
      if (q) await text(page).waitFor();
      await expectNotClipped(page);
      await expectTargets(page, { scope: q ? ".dodd-panel" : "main", allow: ".dodd-row, .dodd-document a" });
      const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main, .dodd-panel")].map((e) => e.scrollWidth - e.clientWidth)));
      assert.ok(wide < 1, `${q || "the list"} at ${width}px scrolls sideways by ${wide}px`);
    }
  }
  // An answer that brings the first unread report brings "Mark all read", too: no row moves for it while the search has the focus.
  const quarter = own("quarter", "The quarterly numbers", "Text.");
  try {
    let find;
    const asked = new Promise((resolve) => { find = resolve; });
    await page.route("**/api/search?*", async (route) => { await asked; await route.continue(); });
    await go(url());
    await row(page, "The quarterly numbers").waitFor();
    await page.getByRole("searchbox").fill("quarterly");
    await row(page, "Content health 14").waitFor({ state: "detached" });
    const mark = page.getByRole("button", { name: "Mark all read" });
    await mark.waitFor({ state: "detached" });
    const y = async () => (await row(page, "The quarterly numbers").boundingBox()).y;
    const before = await y();
    find();
    await row(page, "Content health 14").waitFor();
    await mark.waitFor();
    assert.equal(await y(), before, "the rows stay where they were");
    await page.unroute("**/api/search?*");
  } finally {
    quarter();
  }
  await go(url());
  assert.ok(Math.min(...await rows(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) >= 44);
  await page.getByRole("link", { name: /^Unread reports/ }).tap();
  await eventually(async () => assert.equal((await expectCount(page))[0], UNREAD));
});

flow("library.address", desktop, async ({ page, go }) => {
  for (const [q, n] of [["?type=mission", 4], ["?type=mission,session", 8], ["?type=note", 2], ["?type=report&status=unread", UNREAD], ["?type=mission&status=active", 2], ["?project=ATLAS", 9], ["?updated=7d&type=report,mission,session,note", 24], ["?job=content-health", REPORTS], ["?tag=ledger", 1], ["?q=orbit+webhooks", 2], ["?type=project", 0], ["?project=GONE", 0], ["?status=gone", 0], ["?job=gone", 0], ["?tag=gone", 0]]) {
    await go(url(q));
    await eventually(async () => assert.equal((await expectCount(page))[0], n, q));
  }
  // The button that takes a filter away stands under the ready-made links: they stay where they are.
  await go(url("?type=mission"));
  const link = page.getByRole("link", { name: /^Unread reports/ });
  const { y } = await link.boundingBox();
  await link.click();
  await page.getByRole("button", { name: "Status: Unread, remove this filter" }).waitFor();
  assert.equal((await link.boundingBox()).y, y);
  await go(url("?tag=gone"));
  await page.getByRole("button", { name: "Tag: gone, remove this filter" }).press("Enter");
  await eventually(async () => assert.deepEqual(await expectCount(page), [ALL, ALL]));
  // A word that stands only in the text of a document. Until the answer is there the page doesn't say that there is none.
  let look;
  const looked = new Promise((resolve) => { look = resolve; });
  await page.route("**/api/search?*", async (route) => { await looked; await route.continue(); });
  await go(url());
  await search(page).fill("zanzibar");
  await page.getByText("Searching the text of the documents…").waitFor();
  assert.equal(await page.getByText("No documents match").count(), 0);
  look();
  await eventually(async () => assert.deepEqual(await links(page).allTextContents(), ["Content health 14"]));
  await page.unroute("**/api/search?*");
  await go(url("?q=zanzibar"));
  await eventually(async () => assert.deepEqual(await links(page).allTextContents(), ["Content health 14"]));

  // What stands in the title comes first. The texts are searched a moment later: their rows come under it, and no row moves under the mouse.
  const clean = own("mentions", "Written last", "It only mentions a payout, and an older one.");
  try {
    let find;
    const asked = new Promise((resolve) => { find = resolve; });
    await page.route("**/api/search?*", async (route) => { await asked; await route.continue(); });
    await go(url());
    await row(page, "Written last").waitFor();
    await search(page).fill("payout");
    const first = "Check payout retries on weekends";
    await eventually(async () => assert.equal((await links(page).allTextContents())[0], first));
    const titled = await links(page).allTextContents();
    assert.ok(!titled.includes("Written last"));
    const place = async () => (await row(page, first).boundingBox()).y;
    const before = await place();
    find();
    await row(page, "Written last").waitFor();
    assert.deepEqual((await links(page).allTextContents()).slice(0, titled.length), titled, "the rows that were there stay where they were");
    assert.equal(await place(), before);
    await row(page, first).click();
    await eventually(async () => assert.notEqual(await row(page, first).getAttribute("data-selected"), null, "the row that was pressed is marked"));
    assert.equal(item(page), idOf.note("2026-12-21-payout-retries"));
    await page.unroute("**/api/search?*");

    // Also when the open document is one of those, under more rows than the window has room for: its row comes back, and nothing moves to it.
    let answered;
    const held = new Promise((resolve) => { answered = resolve; });
    await page.route("**/api/search?*", async (route) => { await held; await route.continue(); });
    await go(url(at(idOf.note("mentions"))));
    await text(page).waitFor();
    await row(page, "Written last").waitFor();
    await search(page).fill("older learning");
    await row(page, "Written last").waitFor({ state: "detached" });
    const oldest = row(page, "An older learning").first();
    const stands = async () => [(await oldest.boundingBox()).y, await page.locator("main.page-container").evaluate((e) => e.scrollTop)];
    await settle(page);
    const stood = await stands();
    await search(page).fill("older");
    await settle(page);
    assert.deepEqual(await stands(), stood);
    answered();
    await row(page, "Written last").waitFor();
    await settle(page);
    assert.ok((await row(page, "Written last").boundingBox()).y > page.viewportSize().height, "the open row is below the window");
    assert.deepEqual(await stands(), stood, "the list stays where it was");
    await page.unroute("**/api/search?*");
  } finally {
    clean();
  }

  // A ready-made filter that is set is marked, and a second press takes it away, and nothing else.
  await go(url("?updated=30d"));
  const unread = page.getByRole("link", { name: /^Unread reports/ });
  assert.equal(await unread.getAttribute("aria-current"), null);
  await unread.click();
  await eventually(async () => assert.equal(await unread.getAttribute("aria-current"), "true"));
  await search(page).fill("health 1");
  await eventually(() => assert.match(query(page), /q=health/));
  await expectAccessible(page);
  await unread.press("Enter");
  await eventually(async () => assert.equal(await unread.getAttribute("aria-current"), null));
  assert.deepEqual([...new URL(page.url()).searchParams], [["q", "health 1"]]);
  assert.equal(await focused(page), await unread.evaluate((e) => e.textContent.trim()), "the focus stays on it");

  // The ready-made filters say how many there are, and what they show is that many. Filters are no steps of Back, and one read is enough.
  await go("about:blank");
  await go(url(at(idOf.report(14))));
  await text(page).waitFor();
  const reads = [];
  page.on("request", (r) => r.url().includes("/library?") && reads.push(r.url()));
  for (const [name, says, q] of [["Unread reports", UNREAD, "type=report&status=unread"], ["Active missions", 2, "type=mission&status=active"]]) {
    const link = page.getByRole("link", { name: new RegExp(`^${name}`) });
    assert.match(await link.innerText(), new RegExp(`\\b${says}$`));
    await link.click();
    await eventually(async () => assert.equal((await expectCount(page))[0], says, name));
    assert.deepEqual(Object.fromEntries(new URLSearchParams(q)), Object.fromEntries([...new URL(page.url()).searchParams].filter(([k]) => k !== "item")));
    assert.equal(item(page), idOf.report(14), "the open document stays");
  }
  assert.deepEqual(reads, [], "a filter asks the server for nothing");
  await page.reload();
  await settle(page);
  assert.deepEqual(await expectCount(page), [2, ALL], "a reload shows the same");
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));

  // The addresses from before this page, each with what it is now.
  for (const [old, now] of [
    ["?view=all", ""], ["?view=activity&layout=feed", ""], ["?view=missions-all", "?type=mission"], ["?view=missions-active", "?type=mission&status=active"],
    ["?view=reading", "?type=report&status=unread"], ["?view=vault", "?type=decision,learning"], ["?kind=mission", "?type=mission"], ["?view=all&kind=inbox-item", "?type=note"], ["?job=content-health&layout=feed", "?job=content-health"],
    [`?view=vault&item=${VAULT_ITEM}`, `?item=${VAULT_ITEM}&type=decision,learning`],
  ]) {
    await go(url(old));
    await eventually(() => assert.equal(query(page), now, old));
    assert.equal(await page.getByText("no such view any more").count(), 0, old);
  }
  await go(url(`?view=inbox&item=${idOf.note(NOTE)}`));
  await page.waitForURL("**/inbox?note=**");
  // One that no filter can say.
  await go(url("?view=stale"));
  await page.getByText("The Library has no such view any more; showing everything").waitFor();
  assert.deepEqual(await expectCount(page), [ALL, ALL]);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await eventually(() => assert.equal(page.url(), url()));
  await eventually(async () => assert.equal(await focused(page), "Documents", "the list has the focus"));
});

// What a document leads to: another one, by its link, and Back to the first; the page where it is worked with, and one that is gone.
flow("library.document", desktop, async ({ page, go }) => {
  const mission = idOf.mission("2026-12-01-payout-audit");
  await go(url("?type=mission"));
  await audit(page).click();
  const link = panel(page).locator("a.wiki-link").first();
  await link.waitFor();
  await settled(page);
  // With the focus, as under the mouse, the link says what it leads to.
  await link.focus();
  const card = page.locator(".dodd-link-card");
  await card.getByText("Why it is so.").waitFor();
  assert.deepEqual([await card.locator("[data-part='facts'] > *").allInnerTexts(), await card.locator("[data-part='title']").innerText()], [["Decision", in2026("1 Oct")], "Round payouts at the invoice, not at the line"]);
  assert.equal(await link.getAttribute("aria-describedby"), await card.getAttribute("id"));
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await link.click();
  await panel(page).getByRole("heading", { name: "Round payouts at the invoice, not at the line" }).waitFor();
  assert.deepEqual([item(page), await rows(page).count()], [VAULT_ITEM, 4], "the filters stay");
  await page.goBack();
  await panel(page).getByRole("heading", { name: AUDIT }).waitFor();
  assert.equal(item(page), mission);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  assert.equal(query(page), "?type=mission");

  // A note is only read here. What can be done with it is in the Inbox.
  await go(url(at(idOf.note(NOTE))));
  await panel(page).getByRole("link", { name: "Open in Inbox" }).waitFor();
  for (const name of ["Process", "Edit", /^Delete note/]) assert.equal(await panel(page).getByRole("button", { name }).count(), 0, String(name));
  await panel(page).getByRole("link", { name: "Open in Inbox" }).press("Enter");
  await page.waitForURL((u) => u.pathname === "/inbox" && u.searchParams.get("note") === idOf.note(NOTE));
  await panel(page).getByRole("button", { name: "Edit", exact: true }).waitFor();
  await go(url(at("vault/never/README.md")));
  await panel(page).getByText(GONE).waitFor();
  await expectAccessible(page);
});

// The card of a link stays inside the window wherever the link stands, also when its text comes after it and with a long title.
flow("library.link-card", { server: "empty" }, async ({ page, go }) => {
  const FROM = "vault/decisions/card-from/README.md", OLD = "vault/decisions/card-old/README.md", NEW = "vault/decisions/card-new/README.md";
  const long = (words, letters) => `${words} `.repeat(20).slice(0, letters).trim();
  try {
    writeDocument(ws, FROM, { title: "Where the link stands", date: "2026-10-01" }, `${"It rounds at the line.\n\n".repeat(40)}See [the one before](../card-old/README.md).\n\n${"It rounds at the invoice.\n\n".repeat(40)}`);
    writeDocument(ws, NEW, { title: long("Round at the invoice", 90), date: "2026-11-01", supersedes: "[[card-old]]" }, "Why it changed.");
    writeDocument(ws, OLD, { title: long("Round payouts at the line", 240), date: "2026-10-02 14:30" }, long("The bank rounds each line on its own.", 700));
    await eventually(async () => {
      await go(url(at(OLD)));
      await panel(page).getByText("Replaced by “Round at the invoice").waitFor({ timeout: 2000 });
    }, { timeout: 45_000, every: 500 });
    await go(url(at(FROM)));
    const link = text(page).getByRole("link", { name: "the one before" });
    await link.waitFor();
    await settled(page);
    const card = page.locator(".dodd-link-card");
    const { width, height } = page.viewportSize();
    for (const under of [60, 160, 215, 260, 350, 480]) {
      await page.setViewportSize({ width, height });
      await link.evaluate((e, room) => {
        let box = e.parentElement;
        while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
        (box ?? document.scrollingElement).scrollTop += e.getBoundingClientRect().bottom - (window.innerHeight - room);
      }, under);
      await page.waitForTimeout(100);
      await link.evaluate((e) => e.focus({ preventScroll: true }));
      await card.locator("[data-part='replaced']").waitFor();
      const [at_, seen] = await Promise.all([card.evaluate((e) => e.getBoundingClientRect().toJSON()), link.evaluate((e) => ({ bottom: e.getBoundingClientRect().bottom, window: window.innerHeight }))]);
      assert.ok(Math.abs(seen.window - seen.bottom - under) < 2, `the link stands ${seen.window - seen.bottom}px over the edge, not ${under}`);
      assert.ok(at_.height > 300 && at_.top >= 0 && at_.bottom <= seen.window && at_.left >= 0 && at_.right <= width, `${under}px: ${JSON.stringify(at_)}`);
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "detached" });
      await link.evaluate((e) => e.blur());
    }
    await link.focus();
    assert.equal(await card.locator(".dodd-time").innerText(), in2026("2 Oct"), "a time of day in the file doesn't take the day away");
  } finally {
    for (const id of [FROM, OLD, NEW]) fs.rmSync(path.dirname(fileOf(ws, id)), { recursive: true, force: true });
  }
});

// Everything that one document can have: what replaced it, a table and a picture, its fields, its sessions, and what links it.
flow("library.parts", { server: "empty" }, async ({ page, phone, go, shot }) => {
  const OLD = "vault/decisions/parts-old/README.md", NEW = "vault/decisions/parts-new/README.md", MISSION = "missions/2026-12-20-parts/README.md";
  const words = ["Counterparty", "Reconciliation", "Acknowledgement", "Representative", "Authorisation", "Classification", "Responsibility", "Correspondence"];
  const log = (day, name = "summary.md") => `missions/2026-12-20-parts/sessions/2026-12-${day}-look/${name}`;
  try {
    writeDocument(ws, OLD, { title: "Round at the line", date: "2026-10-01", sources: [idOf.report(14), "https://example.com/rules"] }, [
      "See [the newer one](../parts-new/README.md), [a log](run.log) and [[never-written]].", "![The new button](shot.png)", "![The old one](gone.png)",
      `| ${words.join(" | ")} |\n|${"---|".repeat(8)}\n| ${words.map((w) => w.toLowerCase()).join(" | ")} |`,
    ].join("\n\n"));
    fs.writeFileSync(path.join(path.dirname(fileOf(ws, OLD)), "shot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    writeDocument(ws, NEW, { title: "Round at the invoice", date: "2026-11-01", supersedes: "[[parts-old]]" }, "Why it changed.");
    writeDocument(ws, MISSION, { type: "mission", title: "Mission with parts", status: "active", project: "ATLAS", created: "2026-12-20" }, "It follows [[parts-old]].");
    for (const day of ["20", "21", "22"]) writeDocument(ws, log(day), { title: `Look of the ${day}th`, date: `2026-12-${day}` }, "What was done.");
    writeDocument(ws, log("21", "learnings.md"), { title: "What was learned" }, "It rounds twice.");
    await eventually(async () => {
      await go(url(at(OLD)));
      await panel(page).getByText("Replaced by “Round at the invoice”.").waitFor({ timeout: 2000 });
    }, { timeout: 45_000, every: 500 });

    // Links and pictures beside it lead there, or say that they don't.
    for (const said of ["a log (not in the Library)", "never-written (no document has this name)", "The old one (this picture is not there, or can't be shown)"]) await text(page).getByText(said).waitFor();
    await eventually(async () => assert.ok(await page.getByRole("img", { name: "The new button" }).evaluate((e) => e.complete && e.naturalWidth > 0), "the picture is drawn"));
    // No column of a table is narrower than its longest word; what is too wide scrolls in its own box.
    const table = await text(page).locator("[data-part='table']").evaluate((box) => ({
      broken: [...box.querySelectorAll("th, td")].filter((c) => { const r = document.createRange(); r.selectNodeContents(c); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1; }).map((c) => c.textContent),
      scrolls: box.scrollWidth > box.clientWidth, page: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.deepEqual([table.broken, table.page < 1, !phone || table.scrolls], [[], true, true]);
    await expectNotClipped(page);
    await shot("old");
    await panel(page).locator("summary", { hasText: "Sources" }).press("Enter");
    assert.deepEqual(await panel(page).getByRole("link", { name: /example\.com|content-health/ }).count(), 2);
    await panel(page).locator("summary", { hasText: "Linked from" }).press("Enter");
    await panel(page).getByRole("link", { name: "Mission with parts" }).waitFor();
    await expectAccessible(page);

    // The one that replaced it opens in the same place, and Back returns.
    await panel(page).getByRole("link", { name: "Open the newer one" }).press("Enter");
    await panel(page).getByRole("heading", { name: "Round at the invoice", exact: true }).waitFor();
    assert.equal(item(page), NEW);
    await page.goBack();
    await panel(page).getByRole("heading", { name: "Round at the line", exact: true }).waitFor();

    // A mission lists its sessions, the newest first; each knows the ones around it, and its other file is as whole as the rest.
    await go(url(at(MISSION)));
    const sessions = panel(page).locator(".dodd-panel-section", { has: page.getByRole("heading", { name: /^Sessions/ }) });
    await eventually(async () => assert.deepEqual(await sessions.locator(".dodd-row a[data-part='title']").allTextContents(), ["Look of the 22th", "Look of the 21th", "Look of the 20th"]));
    await panel(page).getByRole("link", { name: "Open mission", exact: true }).waitFor();
    assert.deepEqual(await sessions.locator(".dodd-row time").allTextContents(), ["22 Dec", "21 Dec", "20 Dec"].map(in2026));
    await shot("mission");
    if (!phone) {
      // On a large screen the button stands in the line of the panel's own, and the search has its width beside the open document.
      const size = page.viewportSize();
      await page.setViewportSize({ width: 1920, height: 1080 });
      const box = (at) => at.evaluate((e) => { const { top, height, width } = e.getBoundingClientRect(); return { middle: top + height / 2, width }; });
      await eventually(async () => {
        const [button, full] = [await box(panel(page).getByRole("link", { name: "Open mission", exact: true })), await box(panel(page).getByRole("link", { name: "Open full page" }))];
        assert.ok(Math.abs(button.middle - full.middle) <= 1, `${button.middle} and ${full.middle}`);
        assert.ok((await box(page.locator(".dodd-toolbar .dodd-search"))).width >= 200, "the search is not cut");
      });
      await shot("mission-wide");
      await page.setViewportSize(size);
    }
    await sessions.getByRole("link", { name: "Look of the 21th" }).press("Enter");
    await panel(page).getByRole("link", { name: "Look of the 20th" }).waitFor();
    await panel(page).getByRole("link", { name: "Look of the 22th" }).waitFor();
    await panel(page).getByRole("link", { name: "learnings.md" }).press("Enter");
    await panel(page).getByRole("heading", { name: "What was learned", exact: true }).waitFor();
    await panel(page).getByText("It rounds twice.").waitFor();

    // The whole page: the same document, whose links lead to other whole pages.
    await go(`${dashboard.base}/library/item/${OLD}`);
    await page.getByRole("heading", { name: "Round at the line", exact: true }).first().waitFor();
    await expectNotClipped(page);
    await expectAccessible(page);
    await shot("page");
    await page.getByRole("link", { name: "Open the newer one" }).press("Enter");
    await page.waitForURL(`**/library/item/${NEW}`);
    await page.getByText("Why it changed.").waitFor();
    await go(`${dashboard.base}/library/item/vault/never/README.md`);
    await page.getByText(GONE).waitFor();
  } finally {
    for (const id of [OLD, NEW, MISSION]) fs.rmSync(path.dirname(fileOf(ws, id)), { recursive: true, force: true });
  }
});

// Mark all read asks first, with the number, and marks only what the list shows.
flow("library.mark-all-read", desktop, async ({ page, go }) => {
  const header = (i) => /^reviewed: (\w+)$/m.exec(fs.readFileSync(fileOf(ws, idOf.report(i)), "utf8"))[1];
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const before = Array.from({ length: REPORTS }, (_, i) => header(i + 1));
  try {
    await go(url("?q=2026-12-1&type=report&project=ATLAS"));
    await eventually(async () => assert.deepEqual(await links(page).allTextContents(), ["Content health 13", "Content health 11"]));
    const line = async () => (await page.locator(".dodd-toolbar").boundingBox()).height;
    const high = await line();
    await press("Mark all read");
    await page.getByText("Mark 2 reports read?", { exact: true }).waitFor();
    await press("Cancel");
    assert.deepEqual(before, Array.from({ length: REPORTS }, (_, i) => header(i + 1)), "nothing is written before the answer");
    await press("Mark all read");
    await afterWrite(page, dashboard.base, () => page.getByRole("button", { name: "Mark read", exact: true }).press("Enter"));
    await eventually(async () => assert.equal(await rows(page).getByRole("img", { name: "Unread" }).count(), 0));
    await page.getByRole("button", { name: "Mark all read" }).waitFor({ state: "detached" });
    assert.equal(await line(), high, "the button goes, and nothing moves");
    await eventually(async () => assert.equal(await focused(page), "Search the library", "and the focus stays in the toolbar"));
    assert.deepEqual(before.map((was, i) => [i + 1, was, header(i + 1)]).filter(([, was, now]) => was !== now).map(([i]) => i), [11, 13], "only the two that were shown");
    await page.getByRole("link", { name: `Unread reports · ${UNREAD - 2}` }).waitFor();
    assert.match(await said(page, "Content health 13"), /7h ago$/, "a report keeps its age and its place");
  } finally {
    writeLibrary(ws);
  }
});

// What can't be read is named without a path of this computer, and the rest stays.
flow("library.unreadable", desktop, async ({ page, go }) => {
  const vault = path.join(ws, "content", "vault");
  const away = path.join(root, "away");
  const broken = fileOf(ws, "missions/2026-12-03-broken/README.md");
  try {
    fs.mkdirSync(path.dirname(broken), { recursive: true });
    fs.writeFileSync(broken, "---\ntitle: Ledger: with a colon\n---\n\nText.\n");
    await go(url());
    await page.getByText(/^The details at the top of 1 document can't be read: 2026-12-03-broken/).waitFor();
    assert.deepEqual(await expectCount(page), [ALL + 1, ALL + 1], "it is listed all the same");
    fs.rmSync(path.dirname(broken), { recursive: true });
    await page.getByText("The details at the top of 1 document").waitFor({ state: "detached" });

    fs.renameSync(vault, away);
    fs.writeFileSync(vault, "");
    // The dashboard hears of it a moment later.
    await eventually(async () => {
      await go(url());
      await page.getByText("Some of this page can't be read: Vault").waitFor({ timeout: 1000 });
    }, { timeout: 45_000, every: 500 });
    assert.deepEqual(await expectCount(page), [ALL - IN_VAULT, ALL - IN_VAULT]);
    await page.getByText("Details").first().click();
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
    await expectAccessible(page);
    // A document in there is not gone: it can't be read now.
    await go(url(at(VAULT_ITEM)));
    await panel(page).getByText("This document can't be read", { exact: true }).waitFor();
    assert.equal(await panel(page).getByText(GONE).count(), 0);
    fs.rmSync(vault);
    fs.renameSync(away, vault);
    await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
    await panel(page).getByRole("heading", { name: "Round payouts at the invoice, not at the line" }).waitFor();
    assert.ok(await panel(page).evaluate((e) => e.contains(document.activeElement)), "the focus stays in the panel");
    // The list has its own Retry, which looks at the whole folder again.
    await page.getByRole("button", { name: "Retry" }).press("Enter");
    await eventually(async () => assert.deepEqual(await expectCount(page), [ALL, ALL]));

    // The document itself can't be read: a line in the panel, and Retry.
    await page.route("**/api/library/record?*", (route) => route.fulfill({ status: 500, body: "{}" }));
    await go(url(at(idOf.report(14))));
    await panel(page).getByText("This document can't be read", { exact: true }).waitFor();
    await page.unroute("**/api/library/record?*");
    await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
    await panel(page).getByText("The quarterly zanzibar check found nothing.").waitFor();
    // The search in the texts fails: titles are still searched, and the page says so.
    await page.route("**/api/search?*", (route) => route.fulfill({ status: 500, body: "{}" }));
    await search(page).fill("zanzibar");
    await page.getByText("The text of documents can't be searched now. Titles, types, projects and tags still are.").waitFor();
    assert.equal(await rows(page).count(), 0);
    await page.unroute("**/api/search?*");
    await page.getByRole("button", { name: "Retry" }).press("Enter");
    await eventually(async () => assert.deepEqual(await links(page).allTextContents(), ["Content health 14"]));
    await eventually(async () => assert.equal(await focused(page), "Documents"));
  } finally {
    fs.rmSync(path.dirname(broken), { recursive: true, force: true });
    if (fs.existsSync(away)) {
      fs.rmSync(vault, { recursive: true, force: true });
      fs.renameSync(away, vault);
    }
  }
});

flow("library.widths", desktop, async ({ page, go }) => {
  await go(url());
  await expectWidths(page);
  await go(url(at(idOf.mission("2026-12-01-payout-audit"))));
  await text(page).waitFor();
  for (const width of [1280, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    await expectNotClipped(page);
    const box = await page.evaluate(() => {
      const [list, side] = ["list", "panel"].map((part) => document.querySelector(`.dodd-page > [data-part='${part}']`).getBoundingClientRect());
      return { apart: side.left - list.right, wide: side.width, end: innerWidth - side.right, bottom: innerHeight - side.bottom, over: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(box.apart >= 0 && Math.abs(box.end) < 1 && Math.abs(box.bottom) < 2 && box.over < 1 && box.wide > 519 && box.wide < 841, `at ${width}px: ${JSON.stringify(box)}`);
  }
});
