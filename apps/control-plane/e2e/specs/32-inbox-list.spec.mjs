// The Inbox list on the page kit (what every list does is spec 27) and its open note, over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { fileOf, writeBroken, writeNote, writeNotes } from "../fixtures/notes.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { expectRecord, heading, panel, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { expectNoQuestion, expectOldTitleBack, expectTitleKept, TITLE_LOSSES } from "../lib/title-kept.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbox-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeNotes(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/inbox${query}`;
const at = (name) => `?note=${encodeURIComponent(`inbox/${name}.md`)}`;
const query = (page) => new URL(page.url()).search;
const row = (page, words) => rows(page).filter({ hasText: words });
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const said = async (page, words) => (await row(page, words).innerText()).replace(/\s+/g, " ");
const field = (page, name) => panel(page).getByLabel(name, { exact: true });
const toast = (page, words) => page.locator(".dodd-toasts [data-part='toast']").filter({ hasText: words });
/** Takes back what the message says. A press right after it appeared is refused, as the second one of a double click. */
const undo = async (page, words) => {
  await toast(page, words).waitFor();
  await settled(page);
  await afterWrite(page, dashboard.base, () => toast(page, words).getByRole("button", { name: "Undo" }).click());
};
const fileIn = (folder, name) => fs.existsSync(path.join(ws, "content", ...folder.split("/"), `${name}.md`));
/** The month in which something is archived now, as the server names it. */
const archivedNow = (name) => fs.readdirSync(path.join(ws, "content", "inbox", "triaged")).some((month) => fileIn(`inbox/triaged/${month}`, name));
const NOVA = "Ask the NOVA accountant about reverse charge for services";
/** A note of this test only: tests share the workspace. */
const own = (page, name, title, more) => {
  writeNote(ws, name, title, more);
  return () => fs.rmSync(fileOf(ws, name), { force: true });
};

flow("inbox.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [18, 23]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual((await links(page).allTextContents()).slice(0, 3), [NOVA, "Payout retries: check what Bank B does on weekends", "Idea: weekly digest of failed webhooks for ORBIT"], "the newest first");
  assert.match(await said(page, NOVA), /2h ago Capture$/);
  assert.match(await said(page, "HELIX token refresh"), /8h ago Agent$/);
  assert.match(await said(page, "weekly digest"), /5h ago$/, "a note that names no source has no tag");
  assert.equal(await rows(page).locator("a, button").count(), 18, "one row is one link");
  assert.equal(await panel(page).count(), 0, "no note opens by itself");
  await expectAccessible(page);

  const first = await links(page).first().textContent();
  if (phone) await rows(page).first().tap();
  else {
    // With the keys only: from the search to the first row and into it.
    await page.getByRole("searchbox", { name: "Search notes" }).focus();
    for (let i = 0; i < 8 && (await focused(page)) !== first; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus is never lost on the way");
    }
    assert.equal(await focused(page), first, "Tab reaches the first row");
    await page.keyboard.press("Enter");
  }
  await panel(page).getByText("sold to business customers abroad").waitFor();
  assert.equal(query(page), at("reverse-charge"));
  await eventually(async () => assert.equal(await page.title(), "Ask the NOVA accountant about reverse c… · Work · Inbox · Dodd"));
  assert.match((await panel(page).innerText()).replace(/\s+/g, " "), /Captured 2h ago( \([^)]*\))? ?·? ?Capture/);
  await expectAccessible(page);
  if (phone) {
    assert.equal(await rows(page).first().isVisible(), false, "the note is the page");
    const box = async (name) => button(page, name).boundingBox();
    const [create, archive, remove] = [await box("Create"), await box("Archive"), await box("Delete")];
    assert.ok([create, archive, remove].every((b) => b.height >= 44), "each has the size of a finger");
    assert.ok(create.width > 350 && Math.abs(archive.y - remove.y) < 1 && archive.y >= create.y + create.height && archive.x < remove.x, `Create over the whole width, the others below it: ${JSON.stringify([create, archive, remove])}`);
    assert.equal(await panel(page).getByText("Delete", { exact: true }).isVisible(), true, "a bin with its word");
    await page.goBack();
  } else {
    assert.notEqual(await rows(page).first().getAttribute("data-selected"), null, "the open row is marked");
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), first, "focus is back on the row"));
});

// What every record does: ways to close, focus, a link, gone, can't be read, and that opening writes nothing.
flow("inbox.record", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url("?status=all"), param: "note", name: "Archive old VERGE checkout experiments", noun: "note", from: "/api/inbox/record", phone, missing: "This note is no longer in the Inbox. It may have been filed as something else or deleted." });
});

flow("inbox.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go(url("?status=all"));
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    assert.ok(Math.min(...await rows(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) >= 44);
    const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
    assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
  }
  await go(url());
  await page.getByRole("button", { name: "Filters · 1", exact: true }).click();
  await page.getByRole("radio", { name: "Archived", exact: true }).check();
  await eventually(() => assert.equal(query(page), "?status=archived"));
  assert.deepEqual(await expectCount(page), [2, 23]);
});

flow("inbox.stream", desktop, async ({ page, go }) => {
  await page.addInitScript(() => {
    globalThis.streams = [];
    globalThis.EventSource = class extends EventSource { constructor(...a) { super(...a); if (this.url.endsWith("/api/inbox/events")) globalThis.streams.push(this); } };
  });
  const states = () => page.evaluate(() => globalThis.streams.map((s) => s.readyState));
  await go(url());
  await eventually(async () => assert.deepEqual(await states(), [1], "one stream while the list is open"));
  await page.locator('nav a[href="/projects"]').first().click();
  await page.waitForURL("**/projects");
  await eventually(async () => assert.deepEqual(await states(), [2], "closed when the page is left"));
});

flow("inbox.address", desktop, async ({ page, go }) => {
  for (const [q, n] of [["?q=nova", 2], ["?q=vat+number", 1], ["?status=processed", 3], ["?status=archived", 2], ["?status=all", 23], ["?status=all&q=payout", 3], ["?status=nonsense", 0]]) {
    await go(url(q));
    assert.equal((await expectCount(page))[0], n, q);
  }
  await go("about:blank");
  await go(url());
  await page.getByRole("combobox", { name: "Status", exact: true }).click();
  await page.getByRole("option", { name: "Processed", exact: true }).click();
  await eventually(() => assert.equal(query(page), "?status=processed"));
  assert.match(await said(page, "Bank holidays"), /Agent Processed$/);
  await go(url("?status=all"));
  for (const [words, state] of [[NOVA, "Waiting"], ["Bank holidays", "Processed"], ["Coffee order", "Archived"]]) assert.ok((await said(page, words)).endsWith(state), `${words}: ${state}`);
  await go(url("?status=processed"));
  await page.getByRole("searchbox", { name: "Search notes" }).fill("helix");
  // Whichever was set first stands first: a page reads the names, not their order.
  await eventually(() => assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { q: "helix", status: "processed" }));
  await page.reload();
  await settle(page);
  assert.deepEqual(await links(page).allTextContents(), ["Renew the HELIX test certificate"], "a reload shows the same");
  // What became of a note: every task it became, one that is gone, and why it was archived. The old address of the note leads there.
  await go(url(at("bank-holidays")));
  await panel(page).getByText("Task created: Move the payout window on bank holidays").waitFor();
  assert.deepEqual(await panel(page).getByRole("link", { name: /^Open / }).evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href")])), [["Open T-0002", "/tasks?task=T-0002"], ["Open T-0003", "/tasks?task=T-0003"]]);
  for (const name of ["Create", "Archive", "Delete", "Edit"]) assert.equal(await button(page, name).count(), 0, `it is a record, without ${name}`);
  await go(url(at("old-logo")));
  await panel(page).getByText("It became the task T-0099, which has been deleted since.").waitFor();
  await go(url(at("duplicate")));
  await panel(page).getByText("The same as the note on Bank B").waitFor();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(page.url(), url()));
  // The address of the list in the Library, from before this page.
  await go(`${dashboard.base}/library?view=inbox&item=inbox/token-refresh.md`);
  await eventually(() => assert.equal(query(page), at("token-refresh")));
  await heading(page).filter({ hasText: "HELIX token refresh fails after 30 days" }).waitFor();
  await go("about:blank");
  await go(url("?status=all"));
  await page.getByRole("searchbox", { name: "Search notes" }).fill("helix");
  await eventually(() => assert.match(query(page), /q=helix/));
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));
});

// What is typed stays while a newer note arrives, the filter changes, the window gets another width and the page is loaded again; also when the note itself goes away.
flow("inbox.typed", desktop, async ({ page, go }) => {
  const clean = [own(page, "typed", "A note to type about", { hours: 1, text: "The first words." })];
  const title = field(page, "Title");
  const reason = field(page, "Reason");
  const text = field(page, "Text of the note");
  try {
    await go(url());
    await row(page, "A note to type about").click();
    await title.fill("Half a senten");
    clean.push(own(page, "arrived", "Written by an agent meanwhile", { source: "session 42" }));
    await row(page, "Written by an agent meanwhile").waitFor();
    assert.deepEqual([await title.inputValue(), await title.evaluate((e) => e === document.activeElement)], ["Half a senten", true], "a newer note takes neither the text nor the focus");
    await page.getByRole("searchbox", { name: "Search notes" }).fill("helix");
    await eventually(async () => assert.equal((await expectCount(page))[0], 2));
    assert.equal(await title.inputValue(), "Half a senten", "after a search that hides its row");
    for (const width of [1200, 1440, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await title.inputValue(), "Half a senten", `at ${width}px`);
    }
    // A change that gets no answer says so, and takes nothing away.
    await page.context().setOffline(true);
    await button(page, "Create").click();
    await panel(page).getByText("Could not create it: Dodd isn't answering.").waitFor();
    await page.context().setOffline(false);
    assert.equal(await title.inputValue(), "Half a senten", "after a change that failed");
    // Another note and back; a reload; and a failure that comes while another one is open names its note.
    await reason.fill("Not n");
    await page.getByRole("searchbox", { name: "Search notes" }).fill("");
    await row(page, "Written by an agent meanwhile").click();
    await heading(page).filter({ hasText: "Written by an agent meanwhile" }).waitFor();
    await eventually(async () => assert.deepEqual([await title.inputValue(), await reason.inputValue()], ["Written by an agent meanwhile", ""], "nothing of the other note"));
    await row(page, "A note to type about").click();
    await eventually(async () => assert.deepEqual([await title.inputValue(), await reason.inputValue()], ["Half a senten", "Not n"], "after another row and back"));
    await page.reload();
    await settle(page);
    await eventually(async () => assert.deepEqual([await title.inputValue(), await reason.inputValue()], ["Half a senten", "Not n"], "after a reload"));
    let fail;
    const later = new Promise((ok) => { fail = ok; });
    await page.route("**/api/inbox/triage", async (r) => { await later; await r.abort(); });
    await settled(page);
    await button(page, "Create").click();
    await row(page, "Written by an agent meanwhile").click();
    await heading(page).filter({ hasText: "Written by an agent meanwhile" }).waitFor();
    fail();
    await toast(page, "“A note to type about” was not processed").waitFor();
    await page.unroute("**/api/inbox/triage");
    await row(page, "A note to type about").click();
    await eventually(async () => assert.equal(await title.inputValue(), "Half a senten", "after a failure that came late"));

    // The text of the note: Create and Archive wait for it, and it is saved over nothing that nobody here has seen.
    await settled(page);
    await button(page, "Edit").click();
    await eventually(async () => assert.ok(await text.evaluate((e) => e === document.activeElement), "the focus is in the text"));
    await text.fill("The first words, and more.");
    assert.equal(await panel(page).getByText("Save or discard the text first").first().isVisible(), true);
    assert.equal(await button(page, "Delete").isVisible(), false, "Save and Discard stand in its place");
    writeNote(ws, "typed", "A note to type about", { text: "Words of an agent.", captured: /captured: "(.*)"/.exec(fs.readFileSync(fileOf(ws, "typed"), "utf8"))[1] });
    await panel(page).getByText("The text of the note is now “Words of an agent.”").waitFor();
    assert.equal(await text.inputValue(), "The first words, and more.");
    const theirs = panel(page).locator("pre").getByText("Words of an agent.");
    assert.deepEqual([await theirs.isVisible(), await panel(page).getByText("Choose a text first").first().isVisible(), await button(page, "Discard mine").isVisible()], [true, true, true]);
    await settled(page);
    await button(page, "Keep mine").click();
    await panel(page).getByText("Saving replaces the text of the note “Words of an agent.”").waitFor();
    assert.deepEqual([await theirs.isVisible(), await text.inputValue()], [true, "The first words, and more."], "both texts stay until one is saved");
    await settled(page);
    await afterWrite(page, dashboard.base, () => button(page, "Save").click());
    await panel(page).locator(".dodd-document").getByText("The first words, and more.").waitFor();
    assert.match(fs.readFileSync(fileOf(ws, "typed"), "utf8"), /The first words, and more\./);

    // The title, by pressing it.
    await panel(page).getByRole("heading").first().getByRole("button").click();
    await panel(page).locator("[data-part='edit'] > textarea").fill("A note with a better name");
    await afterWrite(page, dashboard.base, () => page.keyboard.press("Enter"));
    await row(page, "A note with a better name").waitFor();

    fs.rmSync(fileOf(ws, "typed"));
    await panel(page).getByText("This note is no longer in the Inbox. What you see is from before.").waitFor();
    await panel(page).getByRole("heading", { name: "Typed and not saved" }).waitFor();
    for (const words of ["Half a senten", "Not n"]) await panel(page).getByText(words, { exact: true }).waitFor();
    for (const name of ["Create", "Archive", "Delete", "Edit"]) assert.equal(await button(page, name).count(), 0, `${name} is not offered for a note that is gone`);
    await button(page, "Discard").click();
    await settled(page);
    await button(page, "Discard").click();
    await panel(page).getByRole("heading", { name: "Typed and not saved" }).waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("dodd.typed:"))), [], "nothing is left in the browser");
  } finally {
    clean.forEach((rm) => rm());
  }
});

// Process, Archive and Delete, one after the other: each says what happened, the list follows, and focus is never lost.
// A new title of a note whose save failed is asked about before it is lost.
const titled = () => ({
  url: url(), name: "A note to rename", other: "Slow search on LUMEN", writes: (u) => u.pathname === "/api/inbox/note", stored: () => fs.readFileSync(fileOf(ws, "rename-me"), "utf8"),
  restore: () => writeNote(ws, "rename-me", "A note to rename", { hours: 1, text: "Its text." }), theirs: () => writeNote(ws, "rename-me", "Theirs", { hours: 1, text: "Its text." }),
});
const withNote = async (body) => {
  titled().restore();
  try { await body(); } finally { fs.rmSync(fileOf(ws, "rename-me"), { force: true }); }
};
for (const loss of TITLE_LOSSES) flow(`inbox.title-failed: ${loss.join(", ")}`, desktop, ({ page, go }) => withNote(() => expectTitleKept(page, go, loss, titled())));
flow("inbox.title-failed: the old title again", desktop, ({ page, go }) => withNote(() => expectOldTitleBack(page, go, titled())));
flow("inbox.title-saved asks nothing", desktop, ({ page, go }) => withNote(() => expectNoQuestion(page, go, titled())));

flow("inbox.actions", desktop, async ({ page, go }) => {
  const names = ["to-process", "to-file", "to-archive", "to-delete", "slow"];
  const clean = names.map((name, i) => own(page, name, `Note ${name}`, { hours: i / 100, text: `Text of ${name}.` }));
  const held = () => page.evaluate(() => document.activeElement !== document.body);
  const openNote = async (name) => {
    await row(page, `Note ${name}`).click();
    await heading(page).filter({ hasText: `Note ${name}` }).waitFor();
    await settled(page);
  };
  try {
    await go(url());
    const [, all] = await expectCount(page);
    const badge = page.locator(".dodd-tabs a[data-page='inbox'] [data-part='count']");
    await eventually(async () => assert.equal(await badge.innerText(), "23", "the tab says how many wait"));
    await openNote("to-process");
    await field(page, "Title").fill("Task out of a note");
    await button(page, "Preview").click();
    await panel(page).getByText("It stays in the Inbox under Processed, with a link to the task.").waitFor();
    assert.ok(fileIn("inbox", "to-process"), "a preview writes nothing");
    await afterWrite(page, dashboard.base, () => button(page, "Create").click());
    const result = panel(page).getByRole("link", { name: /^Open T-\d+$/ });
    await result.waitFor();
    const made = (await result.innerText()).replace("Open ", "");
    await eventually(async () => assert.equal(await focused(page), `Open ${made}`, "the focus goes to what was made"));
    await panel(page).getByText("Task created: Task out of a note").waitFor();
    await row(page, "Note to-process").waitFor({ state: "detached" });
    await eventually(async () => assert.equal(await badge.innerText(), "22"));
    // The same words captured again on the same day take the same name: the result is not about that note.
    clean.push(own(page, "to-process", "Note to-process", { hours: 0.5 }));
    await button(page, "Create").waitFor();
    assert.deepEqual([await result.count(), await field(page, "Title").inputValue()], [0, "Note to-process"]);
    fs.rmSync(fileOf(ws, "to-process"));
    await row(page, "Note to-process").waitFor({ state: "detached" });
    await result.waitFor();
    await page.keyboard.press("Escape");
    await eventually(() => assert.equal(page.url(), url()));

    // Another kind: the panel says what it became, now and on every later day.
    await openNote("to-file");
    await panel(page).getByRole("combobox", { name: "Kind" }).click();
    await page.getByRole("option", { name: "Learning", exact: true }).click();
    await afterWrite(page, dashboard.base, () => button(page, "Create").press("Enter")); // by keyboard: the button goes, and the focus must not
    await panel(page).getByText("Filed as Learning").waitFor();
    await eventually(async () => assert.equal(await focused(page), "Open it"));
    assert.equal(fileIn("inbox", "to-file"), false);
    await page.reload();
    await panel(page).getByText("Filed as Learning").waitFor();
    assert.match(await panel(page).getByRole("link", { name: "Open it" }).getAttribute("href"), /^\/library\?item=vault%2F/);

    // Archive and Delete, each with Undo.
    await go(url());
    await openNote("to-archive");
    await field(page, "Reason").fill("Already done");
    await afterWrite(page, dashboard.base, () => button(page, "Archive").click());
    await panel(page).waitFor({ state: "detached" });
    await row(page, "Note to-archive").waitFor({ state: "detached" });
    await eventually(async () => assert.ok(await held(), "focus after Archive"));
    assert.ok(archivedNow("to-archive"));
    await undo(page, "“Note to-archive” is archived");
    await row(page, "Note to-archive").waitFor();
    assert.deepEqual([fileIn("inbox", "to-archive"), archivedNow("to-archive")], [true, false]);
    await openNote("to-delete");
    await button(page, "Delete").click();
    await panel(page).getByText("Move “Note to-delete” to trash? You can restore it in Task settings.").waitFor();
    await settled(page);
    await afterWrite(page, dashboard.base, () => button(page, "Move to trash").click());
    await panel(page).waitFor({ state: "detached" });
    await row(page, "Note to-delete").waitFor({ state: "detached" });
    await eventually(async () => assert.ok(await held(), "focus after Delete"));
    assert.ok(fileIn(".trash/inbox", "to-delete"));
    await undo(page, "“Note to-delete” is in the trash");
    await row(page, "Note to-delete").waitFor();

    // An archived note goes back on a later day, too; one that is in the trash is found by its address.
    await openNote("to-archive");
    await afterWrite(page, dashboard.base, () => button(page, "Archive").click());
    await panel(page).waitFor({ state: "detached" });
    await go(url("?status=archived"));
    await openNote("to-archive");
    await panel(page).getByText("Archived from the Inbox without creating a task").waitFor();
    await afterWrite(page, dashboard.base, () => button(page, "Move back to the Inbox").click());
    await button(page, "Create").waitFor();
    await eventually(async () => assert.ok(await held(), "focus after the way back"));
    assert.ok(fileIn("inbox", "to-archive"));
    await afterWrite(page, dashboard.base, () => button(page, "Archive").click());
    await panel(page).waitFor({ state: "detached" });
    await go(url(`${at("to-archive")}&status=archived`));
    await settled(page);
    await button(page, "Delete").click();
    await settled(page);
    await afterWrite(page, dashboard.base, () => button(page, "Move to trash").click());
    await panel(page).waitFor({ state: "detached" });
    await go(url(at("to-archive")));
    await panel(page).getByText("“Note to-archive” is in the trash.").waitFor();
    await settled(page);
    await afterWrite(page, dashboard.base, () => button(page, "Restore from trash").click());
    await button(page, "Move back to the Inbox").waitFor();
    assert.ok(archivedNow("to-archive"), "it was archived, and is again");

    // The answer comes after another note was opened: that one stays.
    await go(url());
    let answer;
    const later = new Promise((ok) => { answer = ok; });
    await page.route("**/api/inbox/archive", async (r) => { await later; await r.continue(); });
    await openNote("slow");
    await button(page, "Archive").click();
    await row(page, NOVA).click();
    await eventually(() => assert.equal(query(page), at("reverse-charge")));
    await afterWrite(page, dashboard.base, () => answer());
    await row(page, "Note slow").waitFor({ state: "detached" });
    assert.equal(query(page), at("reverse-charge"), "the note opened meanwhile stays open");
    await page.unroute("**/api/inbox/archive");
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    assert.deepEqual(await expectCount(page), [19, all], "every note is in a list, the filed one among the processed");
  } finally {
    clean.forEach((rm) => rm());
    const content = path.join(ws, "content");
    const triaged = path.join(content, "inbox", "triaged");
    for (const name of names) {
      for (const month of fs.readdirSync(triaged)) fs.rmSync(path.join(triaged, month, `${name}.md`), { force: true });
      fs.rmSync(path.join(content, ".trash", "inbox", `${name}.md`), { force: true });
    }
    for (const file of fs.readdirSync(path.join(content, "tasks"))) if (/out-of-a-note/.test(file)) fs.rmSync(path.join(content, "tasks", file));
  }
});

// What can't be read is named, the rest stays; an Inbox that can't be read at all is an error, and an empty one is empty.
flow("inbox.unreadable", desktop, async ({ page, go }) => {
  const [inbox, away] = [path.join(ws, "content", "inbox"), path.join(root, "away")];
  const clean = writeBroken(ws);
  const retry = () => page.getByRole("button", { name: "Retry" }).press("Enter");
  try {
    await go(url());
    await page.getByText("2 notes can't be read: quick-idea.md, untitled-3.md").waitFor();
    assert.deepEqual(await expectCount(page), [18, 23]);
    await page.getByText("Details").click();
    await page.getByText("content/inbox/quick-idea.md can't be read: a text with a colon needs quotes (line 2).").waitFor();
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
    await expectAccessible(page);
    for (const name of ["quick-idea", "untitled-3"]) {
      await go(url(at(name)));
      await panel(page).getByText("This note can't be read").first().waitFor();
      assert.equal(await panel(page).getByText("deleted").count(), 0, "it is there, so it was not deleted");
    }
    await page.keyboard.press("Escape");
    clean(); // the list follows by itself; Retry is pressed below
    await eventually(async () => assert.equal(await page.getByText("2 notes can't be read").count(), 0));

    fs.renameSync(inbox, away);
    fs.writeFileSync(inbox, "");
    await go(url());
    await page.getByText("Notes can't be read", { exact: true }).waitFor();
    assert.equal(await page.getByText("Inbox is empty").count(), 0);
    fs.rmSync(inbox);
    await retry();
    await page.getByText("Inbox is empty").waitFor();
    assert.equal(await page.getByRole("button", { name: "Show all notes" }).count(), 0);
    // Nothing waits, and there are others.
    fs.mkdirSync(inbox);
    fs.cpSync(path.join(away, "triaged"), path.join(inbox, "triaged"), { recursive: true });
    await go(url());
    await page.getByText("Inbox is empty").waitFor();
    await page.getByRole("button", { name: "Show all notes" }).press("Enter");
    assert.deepEqual(await expectCount(page), [5, 5]);
  } finally {
    clean();
    if (fs.existsSync(away)) {
      fs.rmSync(inbox, { recursive: true, force: true });
      fs.renameSync(away, inbox);
    }
  }
});

flow("inbox.widths", desktop, async ({ page, go }) => {
  const clean = writeBroken(ws);
  try {
    await go(url("?status=all"));
    await expectWidths(page);
    await go(url(at("reverse-charge")));
    for (const width of [1280, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 1080 });
      await expectNotClipped(page);
      const box = await page.evaluate(() => {
        const [list, side] = ["list", "panel"].map((part) => document.querySelector(`.dodd-page > [data-part='${part}']`).getBoundingClientRect());
        return { apart: side.left - list.right, end: innerWidth - side.right, top: side.top, bottom: innerHeight - side.bottom, over: document.documentElement.scrollWidth - innerWidth };
      });
      assert.ok(box.apart >= 0 && Math.abs(box.end) < 1 && Math.abs(box.top - 103) < 2 && Math.abs(box.bottom) < 2 && box.over < 1, `at ${width}px: ${JSON.stringify(box)}`);
    }
  } finally {
    clean();
  }
});

// Beside the panel the rows are higher. The pressed one stays under the mouse, also in a list that ends before the page could scroll that far.
flow("inbox.press", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  // Rows whose taller card still fits: one that would end below the window moves up until it is whole.
  await go(url());
  const top = async (e) => (await e.boundingBox()).y;
  const scroll = () => page.locator(".page-container").evaluate((e) => [e.scrollTop, e.scrollHeight]);
  const before = await scroll();
  for (const i of [4, 14]) {
    const at = rows(page).nth(i);
    const was = await top(at);
    await at.locator("a").click();
    await panel(page).waitFor();
    await eventually(async () => assert.ok(Math.abs((await top(at)) - was) < 2, `row ${i + 1} was pressed at ${was}px and stands at ${await top(at)}px`));
    await settled(page);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.deepEqual([await scroll(), Math.round(await top(at))], [before, Math.round(was)], "and everything is as before after closing"));
  }
});
