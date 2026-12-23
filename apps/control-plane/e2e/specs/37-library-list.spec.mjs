// The Library list on the page kit (what every list does is spec 27) and its open document, over a workspace of its own whose files
// change here. What the Library itself changes in the open document is spec 11.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { DOCUMENTS, fileOf, idOf, IN_VAULT, REPORTS, UNREAD, writeLibrary, writeNote } from "../fixtures/library.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectWholeScreen, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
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
const url = (query = "") => `${dashboard.base}/library${query}`;
const at = (id) => `?item=${encodeURIComponent(id)}`;
const query = (page) => decodeURIComponent(new URL(page.url()).search);
const item = (page) => new URL(page.url()).searchParams.get("item");
const row = (page, words) => rows(page).filter({ hasText: words });
const AUDIT = "Audit the ATLAS payout rounding";
/** The row of the mission, not that of its session, which has the same words in its title. */
const audit = (page) => page.locator(".dodd-page .dodd-row a[data-part='title']").filter({ hasText: new RegExp(`^${AUDIT}`) });
const panel = (page) => page.locator(".c-inspector");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
/** The part of a note that changed on the disk where the owner typed, too. */
const newer = (page) => page.getByRole("region", { name: "The newer text on the disk" }).getByRole("group");
const search = (page) => page.getByRole("searchbox", { name: "Search the library" });
const answer = (page, name) => page.getByRole("alertdialog").getByRole("button", { name, exact: true }).press("Enter");
const said = async (page, words) => (await row(page, words).innerText()).replace(/\s+/g, " ");
const GONE = "This document no longer exists. It was moved, renamed or deleted.";
const NOTE = "2026-12-20-reverse-charge";
const VAULT_ITEM = "vault/decisions/ledger-rounding/README.md";
/** A note of this test only: tests share the workspace. */
const own = (name, title, body) => {
  writeNote(ws, name, title, body);
  return () => fs.rmSync(fileOf(ws, idOf.note(name)), { force: true });
};

// The rule of this page: no text may be lost. What is typed in a note's editor stays while a newer file arrives, the filter changes, the
// window gets another width, the page is loaded again and the note itself changes or goes; opening another document asks first.
flow("library.typed", desktop, async ({ page, go }) => {
  const clean = [own("typed", "A note to type in", "The first text.")];
  const TEXT = "The first text.\n\nHalf a senten";
  const text = page.locator("textarea.ie-body");
  const kept = async (when) => eventually(async () => assert.equal(await text.inputValue({ timeout: 1000 }), TEXT, when));
  try {
    await go(url(at(idOf.note("typed"))));
    await button(page, "Edit").click();
    await text.fill(TEXT);
    clean.push(own("arrived", "Written by an agent meanwhile", "Text."));
    await row(page, "Written by an agent meanwhile").waitFor();
    assert.equal(await text.evaluate((e) => e === document.activeElement), true, "a newer document does not take the focus");
    await kept("after a newer document");

    await search(page).fill("payout");
    await row(page, "A note to type in").waitFor({ state: "detached" });
    await kept("after a search that hides its row");
    await page.getByRole("link", { name: /^Active missions/ }).click();
    await eventually(() => assert.match(query(page), /type=mission/));
    await kept("after a filter");
    for (const width of [1241, 1240, 1000, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await kept(`at ${width}px`);
    }

    // Another document, by the mouse and by the keys: it asks, and keeps this one.
    for (const open of [() => audit(page).click(), async () => { await links(page).first().focus(); await page.keyboard.press("j"); }]) {
      await open();
      await page.getByRole("alertdialog", { name: "Discard what you typed?" }).waitFor();
      await answer(page, "Keep editing");
      await eventually(() => assert.equal(item(page), idOf.note("typed"), "the address names the note again"));
      await kept("after Keep editing");
    }
    // Closing it asks, too, and so does Cancel.
    await button(page, "Back").click();
    await answer(page, "Keep editing");
    await eventually(() => assert.equal(item(page), idOf.note("typed")));
    await button(page, "Cancel").click();
    await answer(page, "Keep editing");
    await kept("after closing and Cancel, each with Keep editing");

    // The page is left and loaded again: the text is still there.
    await go(url("/lessons"));
    await go(url(at(idOf.note("typed"))));
    await kept("after another page");
    await page.reload();
    await settle(page);
    await kept("after a reload");

    // The note changed on the disk: Save says so and writes nothing; then the note goes away.
    writeNote(ws, "typed", "A note to type in", "Changed by an agent.");
    await afterWrite(page, dashboard.base, () => page.locator(".ie").getByRole("button", { name: "Save", exact: true }).click());
    await page.locator(".ie-error").getByText(/^Not saved: the note changed on the disk meanwhile\. Your text is kept\. To save it, replace the newer text below\.$/).waitFor();
    await kept("after a save that was refused");
    assert.equal(await newer(page).textContent(), "ContentChanged by an agent.");
    assert.match(fs.readFileSync(fileOf(ws, idOf.note("typed")), "utf8"), /Changed by an agent/);
    clean[0]();
    await panel(page).getByText(`${GONE} What you typed is still here.`).waitFor();
    await kept("after the note is gone");

    // Only Discard lets it go, and then the other one opens.
    await go(url());
    await go(url(at(idOf.note("typed"))));
    await kept("also under the address of a note that is gone");
    await audit(page).click();
    await answer(page, "Discard");
    await panel(page).getByRole("heading", { name: AUDIT }).waitFor();
    await go(url(at(idOf.note("typed"))));
    await panel(page).getByText(GONE).waitFor();
    assert.equal(await text.count(), 0);
  } finally {
    clean.forEach((rm) => rm());
  }
});

// The keys of a list put the focus on the row they went to, a moment later. The question about typed text can be open by then, and has to
// keep the focus: Enter behind it answers nothing. Here that moment comes only once the question is open.
flow("library.question-focus", desktop, async ({ page, go }) => {
  const clean = own("asked", "A note to be asked about", "The first text.");
  const TEXT = "The first text.\n\nHalf a senten";
  const text = page.locator("textarea.ie-body");
  const question = page.getByRole("alertdialog", { name: "Discard what you typed?" });
  await page.addInitScript(() => {
    const soon = window.setTimeout;
    window.setTimeout = (fn, ms, ...rest) => (!ms && globalThis.late ? void globalThis.late.push(() => fn(...rest)) : soon(fn, ms, ...rest));
  });
  /** From the first mission to the second one, with "j". */
  const step = async () => {
    await links(page).first().focus();
    await page.evaluate(() => { globalThis.late = []; });
    await page.keyboard.press("j");
    await question.waitFor();
    await eventually(async () => assert.equal(await focused(page), "Keep editing"));
    const late = await page.evaluate(() => { const all = globalThis.late; globalThis.late = null; all.forEach((fn) => fn()); return all.length; });
    assert.ok(late > 0, "the late focus was held");
    assert.equal(await focused(page), "Keep editing", "the focus stays in the question");
  };
  try {
    await go(url(`${at(idOf.note("asked"))}&type=mission`));
    await button(page, "Edit").click();
    await text.fill(TEXT);
    await step();
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "detached" });
    await eventually(() => assert.equal(item(page), idOf.note("asked"), "the address names the note again"));
    assert.equal(await text.inputValue(), TEXT);

    await step();
    await page.keyboard.press("Tab");
    assert.equal(await focused(page), "Discard");
    await page.keyboard.press("Enter");
    await text.waitFor({ state: "detached" });
    assert.notEqual(item(page), idOf.note("asked"));
    await eventually(async () => assert.equal(await links(page).nth(1).evaluate((e) => e === document.activeElement), true, "then the row that was stepped to has it"));
  } finally {
    clean();
  }
});

const saveKey = (page) => page.locator(".ie").getByRole("button", { name: "Save", exact: true }).press("Enter");
const onDisk = (name) => fs.readFileSync(fileOf(ws, idOf.note(name)), "utf8");
/** Saves, and types on at the end of the note while the answer is on its way. */
async function saveAndType(page, words) {
  let answered;
  const typed = new Promise((resolve) => { answered = resolve; });
  let sent;
  const asked = new Promise((resolve) => { sent = resolve; });
  await page.route("**/api/inbox/note", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const answer = await route.fetch();
    sent();
    await typed;
    await route.fulfill({ response: answer });
  });
  await saveKey(page);
  await asked;
  await page.locator("textarea.ie-body").focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(words);
  answered();
}

// The two ways in which a save could lose text, each by itself and with nothing but what the editor had before this page.
flow("library.save-late", desktop, async ({ page, go }) => {
  const clean = own("late", "A note to save late", "First.");
  const body = page.locator("textarea.ie-body");
  try {
    await go(url(at(idOf.note("late"))));
    await button(page, "Edit").click();
    await body.fill("Second.");
    await saveAndType(page, " Third.");
    await page.unroute("**/api/inbox/note");
    await settle(page);
    assert.match(onDisk("late"), /Second\.\n$/);
    assert.equal(await body.count() ? await body.inputValue() : onDisk("late"), "Second. Third.", "what was typed while the answer was on its way");
  } finally {
    clean();
  }
});
flow("library.save-property", desktop, async ({ page, go }) => {
  const clean = own("property", "A note with a property", "First.");
  try {
    await go(url(at(idOf.note("property"))));
    await button(page, "Edit").click();
    await page.locator("textarea.ie-body").fill("Second.");
    await page.getByLabel("New property name").fill("asked-by");
    await page.getByLabel("New property value").fill("me");
    await afterWrite(page, dashboard.base, () => saveKey(page));
    assert.match(onDisk("property"), /^asked-by: me$/m, "a property that was filled in and not added");
  } finally {
    clean();
  }
});

// Somebody else wrote where the owner typed: that text is written over only by a press that is meant to, whatever Save got twice.
flow("library.replace", desktop, async ({ page, go }) => {
  const clean = own("replace", "A note to replace", "First.");
  const save = page.locator(".ie").getByRole("button", { name: "Save", exact: true });
  const replace = page.getByRole("button", { name: "Replace it with mine", exact: true });
  const writes = [];
  page.on("request", (r) => r.url().includes("/api/inbox/note") && r.method() === "PATCH" && writes.push(r.url()));
  /** Presses once, and again as soon as the newer text is there. */
  const twice = async (name, words, first, again) => {
    writeNote(ws, "replace", "A note to replace", words);
    writes.length = 0;
    await first();
    await eventually(async () => assert.equal(await newer(page).textContent({ timeout: 1000 }), `Content${words}`));
    await again();
    await settle(page);
    assert.ok(onDisk("replace").endsWith(`${words}\n`), `${name}: the other text stays in the file`);
    assert.equal(await page.locator("textarea.ie-body").inputValue(), "Mine.", `${name}: and the typed one in the form`);
    assert.equal(writes.length, 1, `${name}: nothing more is sent`);
  };
  const edit = async () => {
    await go(url(at(idOf.note("replace"))));
    await button(page, "Edit").click();
    await page.locator("textarea.ie-body").fill("Mine.");
  };
  /** The next way begins with a form in which no newer text stands. */
  const fresh = async () => {
    await page.evaluate(() => localStorage.clear());
    await go("about:blank");
    await edit();
  };
  try {
    await edit();
    const { x, y, width, height } = await save.boundingBox();
    const mouse = [x + width / 2, y + height / 2];
    await twice("a double click", "Theirs, by a double click.", () => page.mouse.click(...mouse), () => page.mouse.click(...mouse, { clickCount: 2 }));
    await fresh();
    await twice("two quick presses", "Theirs, by two presses.", () => page.keyboard.press("Control+s"), async () => {
      await page.keyboard.press("Control+s");
      await save.press("Enter");
    });
    await fresh();
    await twice("Ctrl+S held down", "Theirs, by a held key.", async () => {
      await page.keyboard.down("Control");
      await page.keyboard.down("s");
    }, async () => {
      for (let i = 0; i < 5; i++) await page.keyboard.down("s");
      await page.keyboard.up("s");
      await page.keyboard.up("Control");
    });
    // After a reload it waits, too, and says why.
    await page.reload();
    await settle(page);
    await newer(page).waitFor();
    await page.locator(".ie-error").getByText(/To save it, replace the newer text below\.$/).waitFor();
    await save.press("Enter");
    await settle(page);
    assert.equal(writes.length, 1);
    // The button for it stands elsewhere. A held key gets one try, and what was written meanwhile is shown first.
    const at2 = await replace.boundingBox();
    const s = await save.boundingBox();
    assert.ok(at2.y > s.y + s.height + 24, "away from Save");
    await twice("Replace held down", "Theirs, once more.", async () => {
      await replace.focus();
      await page.keyboard.down("Enter");
    }, async () => {
      for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    });
    // Pressed again at once and held until that text has stood there for longer than a second: still the same press.
    await twice("Replace pressed too soon and held", "Theirs, at the end.", async () => {
      await page.waitForTimeout(1100);
      await page.keyboard.press("Enter");
    }, async () => {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(1100);
      for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    });
    await expectAccessible(page);
    await eventually(async () => {
      if (await replace.count()) await replace.click({ timeout: 1000 });
      assert.match(onDisk("replace"), /Mine\.\n$/);
    });
    await panel(page).locator(".markdown").getByText("Mine.").waitFor();
    await eventually(async () => assert.equal(await focused(page), "Edit"));
  } finally {
    clean();
  }
});

// Saving: what is typed until the answer comes and a property that was not added yet are part of the text, a new name takes the form along,
// and a note that changed on the disk can be saved in the next step.
flow("library.save", desktop, async ({ page, go }) => {
  const clean = ["save", "save-renamed", "both"].map((name) => own(name, `A note to ${name}`, "First."));
  clean[1]();
  const file = onDisk;
  const field = (name) => page.locator(`.ie [name="${name}"]`);
  const save = () => saveKey(page);
  const more = page.getByText("Saved. What you typed meanwhile is not saved yet.");
  try {
    await go(url("?type=note"));
    await row(page, "A note to save").click();
    await button(page, "Edit").click();
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.name), "title", "Edit goes to the title"));

    // A property without a name is refused, and nothing is sent.
    await field("body").fill("Second.");
    await field("new-value").fill("me");
    await save();
    await page.locator(".ie-error").getByText("Not saved. The new property has a value and no name.").waitFor();
    assert.match(file("save"), /First\./);
    await field("new-key").fill("asked-by");
    await saveAndType(page, " Third.");
    await more.waitFor();
    assert.equal(await field("body").inputValue(), "Second. Third.");
    assert.match(file("save"), /^asked-by: me$/m);
    assert.doesNotMatch(file("save"), /Third/);
    assert.equal(await field("property:asked-by").inputValue(), "me");
    await page.unroute("**/api/inbox/note");
    await page.reload();
    await settle(page);
    await eventually(async () => assert.equal(await field("body").inputValue(), "Second. Third.", "kept over a reload, too"));

    // Under a new name the form goes along, with the focus and the caret, which the row must not take.
    await row(page, "A note to save").click();
    await field("name").fill("save-renamed");
    await saveAndType(page, " Fourth.");
    await eventually(() => assert.equal(item(page), idOf.note("save-renamed")));
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.name), "body"));
    await more.waitFor();
    await page.keyboard.type(" Fifth.");
    await eventually(async () => assert.equal(await field("body").inputValue(), "Second. Third. Fourth. Fifth."));
    assert.match(file("save-renamed"), /Second\. Third\.\n$/);
    await page.unroute("**/api/inbox/note");
    await save();
    await panel(page).locator(".markdown").getByText("Second. Third. Fourth. Fifth.").waitFor();
    assert.match(file("save-renamed"), /Fifth\.\n$/);
    await eventually(async () => assert.equal(await focused(page), "Edit", "the focus is back on Edit"));

    // The note changed on the disk while its title was typed: the next Save keeps both.
    await go(url(at(idOf.note("both"))));
    await button(page, "Edit").click();
    await field("title").fill("Typed by the owner");
    writeNote(ws, "both", "A note to both", "Written by an agent.");
    await save();
    await page.locator(".ie-error").getByText(/Save again to keep both\.$/).waitFor();
    assert.deepEqual([await field("title").inputValue(), await field("body").inputValue()], ["Typed by the owner", "Written by an agent."]);
    await field("body").fill("Written by an agent. And by the owner.");
    writeNote(ws, "both", "A note to both", "Written by an agent again.");
    await save();
    await eventually(async () => assert.equal(await newer(page).textContent(), "ContentWritten by an agent again."));
    assert.match(file("both"), /by an agent again/, "nothing is written over without a word");
    await eventually(async () => {
      const replace = button(page, "Replace it with mine");
      if (await replace.count()) await replace.click({ timeout: 1000 });
      assert.match(file("both"), /And by the owner/);
    });
    await panel(page).locator(".markdown").getByText("Written by an agent. And by the owner.").waitFor();
    assert.match(file("both"), /Typed by the owner[^]*And by the owner\./);
    // Cancel gives the focus back, too.
    await button(page, "Edit").click();
    await button(page, "Cancel").press("Enter");
    await eventually(async () => assert.equal(await focused(page), "Edit"));
  } finally {
    clean.forEach((rm) => rm());
    fs.rmSync(fileOf(ws, idOf.note("save-renamed")), { force: true });
  }
});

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
    await expectWholeScreen(panel(page), "the document takes the whole screen");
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
      if (q) await panel(page).locator(".markdown h1").waitFor();
      await expectNotClipped(page);
      await expectTargets(page, { scope: q ? ".c-inspector" : "main", allow: ".dodd-row, .markdown a" });
      const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main, .c-inspector-body")].map((e) => e.scrollWidth - e.clientWidth)));
      assert.ok(wide < 1, `${q || "the list"} at ${width}px scrolls sideways by ${wide}px`);
    }
  }
  // The editor, too, with a property and with a link of its own.
  const clean = own("phone", "A note on the phone", "See [[ledger-rounding]].");
  try {
    fs.writeFileSync(fileOf(ws, idOf.note("phone")), fs.readFileSync(fileOf(ws, idOf.note("phone")), "utf8").replace("type:", "asked: by phone\ntype:"));
    await go(url(at(idOf.note("phone"))));
    await button(page, "Edit").tap();
    await page.locator('.ie [name="property:asked"]').waitFor();
    await expectNotClipped(page);
    await expectTargets(page, { scope: ".c-inspector" });
    assert.ok(await page.evaluate(() => { const e = document.querySelector(".c-inspector-body"); return e.scrollWidth - e.clientWidth; }) < 1, "the editor does not scroll sideways");
  } finally {
    clean();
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
    await panel(page).locator(".markdown").waitFor();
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
  await panel(page).locator(".markdown").waitFor();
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
    assert.equal(await page.getByText("That view no longer exists").count(), 0, old);
  }
  await go(`${dashboard.base}/library/item/${VAULT_ITEM}`);
  await eventually(() => assert.equal(query(page), `?item=${VAULT_ITEM}`));
  await panel(page).getByRole("heading", { name: "Round payouts at the invoice, not at the line" }).waitFor();
  await go(url(`?view=inbox&item=${idOf.note(NOTE)}`));
  await page.waitForURL("**/inbox?note=**");
  // One that no filter can say.
  await go(url("?view=stale"));
  await page.getByText("That view no longer exists; showing everything").waitFor();
  assert.deepEqual(await expectCount(page), [ALL, ALL]);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await eventually(() => assert.equal(page.url(), url()));
  await eventually(async () => assert.equal(await focused(page), "Documents", "the list has the focus"));
});

// What a document leads to: another one, by its link, and Back to the first; its status, its deletion, and one that is gone.
flow("library.document", desktop, async ({ page, go }) => {
  const clean = own("to-delete", "A note to delete", "Text.");
  const mission = idOf.mission("2026-12-01-payout-audit");
  try {
    await go(url("?type=mission"));
    await audit(page).click();
    await panel(page).locator("a.wiki-link").first().click();
    await panel(page).getByRole("heading", { name: "Round payouts at the invoice, not at the line" }).waitFor();
    assert.deepEqual([item(page), await rows(page).count()], [VAULT_ITEM, 4], "the filters stay");
    await page.goBack();
    await panel(page).getByRole("heading", { name: AUDIT }).waitFor();
    assert.equal(item(page), mission);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    assert.equal(query(page), "?type=mission");

    await go(url(at(idOf.note("to-delete"))));
    for (const name of ["Process", "Edit"]) assert.ok(await button(page, name).isVisible(), name);
    await panel(page).getByRole("button", { name: /^Delete note/ }).click();
    await afterWrite(page, dashboard.base, () => answer(page, "Delete"));
    await row(page, "A note to delete").waitFor({ state: "detached" });
    await panel(page).waitFor({ state: "detached" });
    assert.equal(page.url(), url(), "the deleted note leaves the address");
    await go(url(at("vault/never/README.md")));
    await panel(page).getByText(GONE).waitFor();
    await expectAccessible(page);
  } finally {
    clean();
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
    await page.getByText(/^The details at the top of 1 document can't be read: content\/missions\/2026-12-03-broken\/README\.md/).waitFor();
    assert.deepEqual(await expectCount(page), [ALL + 1, ALL + 1], "it is listed all the same");
    fs.rmSync(path.dirname(broken), { recursive: true });
    await page.getByText("The details at the top of 1 document").waitFor({ state: "detached" });

    fs.renameSync(vault, away);
    fs.writeFileSync(vault, "");
    // The dashboard hears of it a moment later.
    await eventually(async () => {
      await go(url());
      await page.getByText("Some of this page can't be read: content/vault").waitFor({ timeout: 1000 });
    }, { timeout: 45_000, every: 500 });
    assert.deepEqual(await expectCount(page), [ALL - IN_VAULT, ALL - IN_VAULT]);
    await page.getByText("Details").first().click();
    assert.ok(!(await page.locator("main").innerText()).includes(root), "no path of this computer");
    await expectAccessible(page);
    // A document in there is not gone: it can't be read now.
    await go(url(at(VAULT_ITEM)));
    await panel(page).getByText("This document can't be read now").waitFor();
    assert.equal(await panel(page).getByText(GONE).count(), 0);
    fs.rmSync(vault);
    fs.renameSync(away, vault);
    await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
    await panel(page).getByRole("heading", { name: "Round payouts at the invoice, not at the line" }).waitFor();
    await eventually(async () => assert.deepEqual(await expectCount(page), [ALL, ALL]));
    assert.ok(await panel(page).evaluate((e) => e.contains(document.activeElement)), "the focus stays in the panel");

    // The document itself can't be read: a line in the panel, and Retry.
    await page.route("**/api/items/render?*", (route) => route.fulfill({ status: 500, body: "{}" }));
    await go(url(at(idOf.report(14))));
    await panel(page).getByText("This document can't be read", { exact: true }).waitFor();
    await page.unroute("**/api/items/render?*");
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
  await panel(page).locator(".markdown").waitFor();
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
