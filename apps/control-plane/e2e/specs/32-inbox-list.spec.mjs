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
import { flow } from "../lib/spec.mjs";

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
const panel = (page) => page.locator(".c-inspector");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const said = async (page, words) => (await row(page, words).innerText()).replace(/\s+/g, " ");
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
  if (!phone && (await page.evaluate(() => innerWidth)) > 1240) await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.matches("[data-part='panel'] h2")), true, "Enter leads to the title of the note"));
  if (phone) {
    const box = await panel(page).boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 844], "the note takes the whole screen");
    const back = await button(page, "Back").boundingBox();
    const title = await panel(page).getByRole("heading", { level: 2 }).first().boundingBox();
    assert.ok(back.x < 24 && back.height >= 44 && back.y + back.height <= title.y + 1, `Back stands first, at the top left: ${JSON.stringify([back, title])}`);
    for (const name of ["Process note", "Archive note", `Delete note ${NOVA}`]) assert.ok((await button(page, name).boundingBox()).height >= 44, `${name} has the size of a finger`);
    await page.goBack();
  } else {
    await expectAccessible(page);
    assert.notEqual(await rows(page).first().getAttribute("data-selected"), null, "the open row is marked");
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), first, "focus is back on the row"));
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
  await page.getByRole("searchbox", { name: "Search notes" }).fill("helix");
  // Whichever was set first stands first: a page reads the names, not their order.
  await eventually(() => assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { q: "helix", status: "processed" }));
  await page.reload();
  await settle(page);
  assert.deepEqual(await links(page).allTextContents(), ["Renew the HELIX test certificate"], "a reload shows the same");
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));

  // What became of a note: every task it became, one that is gone, and why it was archived. The old address of the note leads there.
  await go(url(at("bank-holidays")));
  await panel(page).getByRole("link", { name: "T-0002 Move the payout window on bank holidays" }).waitFor();
  await panel(page).getByRole("link", { name: "T-0003 Tell partners about shifted payouts" }).waitFor();
  assert.equal(await button(page, "Process note").count(), 0, "it is a record: nothing can be done to it");
  await go(url(at("old-logo")));
  await panel(page).getByText("T-0099, a task that has since been deleted").waitFor();
  await go(url(at("duplicate")));
  await panel(page).getByText("The same as the note on Bank B").waitFor();
  await go(url(at("never-there")));
  await panel(page).getByText("This note is no longer in the Inbox").waitFor();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(page.url(), url()));
  // The address of the list in the Library, from before this page.
  await go(`${dashboard.base}/library?view=inbox&item=inbox/token-refresh.md`);
  await eventually(() => assert.equal(query(page), at("token-refresh")));
  await panel(page).getByRole("heading", { name: "HELIX token refresh fails after 30 days" }).waitFor();
});

// What is typed stays while a newer note arrives, the filter changes and the window gets another width; also when the note itself goes away.
flow("inbox.typed", desktop, async ({ page, go }) => {
  const clean = [own(page, "typed", "A note to type about", { hours: 1 })];
  try {
    await go(url());
    await row(page, "A note to type about").click();
    await button(page, "Process note").click();
    const title = page.getByLabel("Resulting task title");
    await eventually(async () => assert.ok(await title.evaluate((e) => e === document.activeElement), "the focus is in the title"));
    await button(page, "Cancel").press("Enter");
    await eventually(async () => assert.ok(await button(page, "Process note").evaluate((e) => e === document.activeElement), "and back on the button"));
    await page.keyboard.press("Enter");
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
    await button(page, "Create task").click();
    await page.getByText("The dashboard did not answer.").waitFor();
    await page.keyboard.press("Enter");
    await page.context().setOffline(false);
    assert.equal(await title.inputValue(), "Half a senten", "after a change that failed");
    // Another note and back, with a press and with the keys; and a failure that comes while another one is open names its note.
    await page.getByRole("searchbox", { name: "Search notes" }).fill("");
    await row(page, "Written by an agent meanwhile").click();
    await panel(page).getByRole("heading", { name: "Written by an agent meanwhile" }).waitFor();
    assert.equal(await title.count(), 0, "the other note has no preview");
    await row(page, "A note to type about").click();
    await eventually(async () => assert.equal(await title.inputValue(), "Half a senten", "after another row and back"));
    await button(page, "Cancel").focus();
    await page.keyboard.press("j");
    await title.waitFor({ state: "detached" });
    await page.keyboard.press("k");
    await eventually(async () => assert.equal(await title.inputValue(), "Half a senten", "after j and k"));
    let fail;
    const later = new Promise((ok) => { fail = ok; });
    await page.route("**/api/inbox/triage", async (r) => { await later; await r.abort(); });
    await button(page, "Create task").click();
    await row(page, "Written by an agent meanwhile").click();
    await title.waitFor({ state: "detached" });
    fail();
    await page.getByText('The note: "A note to type about"').waitFor();
    await page.keyboard.press("Enter");
    await page.unroute("**/api/inbox/triage");
    await row(page, "A note to type about").click();
    await eventually(async () => assert.equal(await title.inputValue(), "Half a senten", "after a failure that came late"));
    fs.rmSync(fileOf(ws, "typed"));
    await panel(page).getByText("This note is no longer in the Inbox. What you typed is still here.").waitFor();
    assert.equal(await title.inputValue(), "Half a senten");
    assert.deepEqual([await button(page, "Create task").count(), await panel(page).getByText("Creates one task").count()], [0, 0], "nothing is offered for a note that is gone");
    await button(page, "Cancel").click();
    await title.waitFor({ state: "detached" });
  } finally {
    clean.forEach((rm) => rm());
  }
});

// Process, Archive and Delete, one after the other: each says what happened, the list follows, and focus is never lost.
flow("inbox.actions", desktop, async ({ page, go }) => {
  const names = ["to-process", "to-archive", "to-delete", "slow"];
  const clean = names.map((name, i) => own(page, name, `Note ${name}`, { hours: i / 100 }));
  const held = () => page.evaluate(() => document.activeElement !== document.body);
  try {
    await go(url());
    const [, all] = await expectCount(page);
    await row(page, "Note to-process").click();
    await button(page, "Process note").click();
    await page.getByLabel("Resulting task title").fill("Task out of a note");
    await afterWrite(page, dashboard.base, () => button(page, "Create task").click());
    assert.match(await page.getByTestId("process-counts").innerText(), /^Inbox \d+ · Open tasks 3$/);
    const made = (await panel(page).getByRole("link", { name: /^Open T-\d+$/ }).innerText()).replace("Open ", "");
    await row(page, "Note to-process").waitFor({ state: "detached" });
    // The same words captured again on the same day take the same name: the result is not about that note.
    clean.push(own(page, "to-process", "Note to-process", { hours: 0.5 }));
    await button(page, "Process note").waitFor();
    assert.equal(await page.getByTestId("process-counts").count(), 0);
    fs.rmSync(fileOf(ws, "to-process"));
    await row(page, "Note to-process").waitFor({ state: "detached" });
    await button(page, "Close").click();
    await eventually(() => assert.equal(page.url(), url()));
    await eventually(async () => assert.ok(await held(), "focus after the note is gone"));
    // The same address says what it became, after a reload too.
    await go(url(`${at("to-process")}&status=processed`));
    await panel(page).getByRole("link", { name: `${made} Task out of a note` }).waitFor();
    assert.equal(await row(page, "Note to-process").getAttribute("data-selected") !== null, true);

    await go(url());
    for (const [name, press, confirm] of [["to-archive", "Archive note", "Archive"], ["to-delete", "Delete note Note to-delete", "Delete"]]) {
      await row(page, `Note ${name}`).click();
      await button(page, press).click();
      await afterWrite(page, dashboard.base, () => page.getByRole("alertdialog").getByRole("button", { name: confirm, exact: true }).press("Enter"));
      await row(page, `Note ${name}`).waitFor({ state: "detached" });
      await eventually(() => assert.equal(page.url(), url()));
      await eventually(async () => assert.ok(await held(), `focus after ${confirm}`));
    }
    // The answer comes after another note was opened: that one stays.
    let answer;
    const later = new Promise((ok) => { answer = ok; });
    await page.route("**/api/inbox/archive", async (r) => { await later; await r.continue(); });
    await row(page, "Note slow").click();
    await button(page, "Archive note").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive", exact: true }).press("Enter");
    await row(page, NOVA).click();
    await eventually(() => assert.equal(query(page), at("reverse-charge")));
    await afterWrite(page, dashboard.base, () => answer());
    await row(page, "Note slow").waitFor({ state: "detached" });
    assert.equal(query(page), at("reverse-charge"), "the note opened meanwhile stays open");
    await page.unroute("**/api/inbox/archive");
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    assert.deepEqual(await expectCount(page), [18, all - 1], "the deleted one is in no list");
    await go(url("?status=archived"));
    await row(page, "Note to-archive").click();
    await panel(page).getByText("Archived from the Inbox without creating a task").waitFor();
    await go(url(at("reverse-charge")));
    await panel(page).getByRole("link", { name: "Edit the note in the Library" }).click();
    await page.waitForURL("**/library?item=**reverse-charge.md");
  } finally {
    clean.forEach((rm) => rm());
    const triaged = path.join(ws, "content", "inbox", "triaged");
    for (const month of fs.readdirSync(triaged)) for (const name of names) fs.rmSync(path.join(triaged, month, `${name}.md`), { force: true });
    for (const file of fs.readdirSync(path.join(ws, "content", "tasks"))) if (/out-of-a-note/.test(file)) fs.rmSync(path.join(ws, "content", "tasks", file));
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
      await panel(page).getByText("This note can't be read. See the message above the list.").waitFor();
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
