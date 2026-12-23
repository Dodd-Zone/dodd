// The editor of a note that waits, in the Inbox's open note, over a workspace of its own whose files change here. The list and the rest of the
// open note are in 32-inbox-list.spec.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import * as notes from "../fixtures/notes.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused, links, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbox-editor-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  notes.writeNotes(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/inbox${query}`;
const idOf = (name) => `inbox/${name}.md`;
const at = (name) => `?note=${encodeURIComponent(idOf(name))}`;
const query = (page) => new URL(page.url()).search;
const opened = (page) => new URL(page.url()).searchParams.get("note");
const row = (page, words) => rows(page).filter({ hasText: words });
const panel = (page) => page.locator(".c-inspector");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
/** The part of a note that changed on the disk where the owner typed, too. */
const newer = (page) => page.getByRole("region", { name: "The newer text on the disk" }).getByRole("group");
const search = (page) => page.getByRole("searchbox", { name: "Search notes" });
const answer = (page, name) => page.getByRole("alertdialog").getByRole("button", { name, exact: true }).press("Enter");
const GONE = "This note is no longer in the Inbox";
const NOVA = "Ask the NOVA accountant about reverse charge for services";
/** One of the two archived notes. */
const COFFEE = "Coffee order for the office";
const writeNote = (name, title, text) => notes.writeNote(ws, name, title, { text });
/** A note of this test only: tests share the workspace. */
const own = (name, title, text) => {
  writeNote(name, title, text);
  return () => fs.rmSync(notes.fileOf(ws, name), { force: true });
};

// No text may be lost. What is typed stays while a newer note arrives, the filter changes, the window gets another width, the page is loaded
// again and the note itself changes or goes; opening another note asks first.
flow("inbox.edit-typed", desktop, async ({ page, go }) => {
  const clean = [own("typed", "A note to type in", "The first text.")];
  const TEXT = "The first text.\n\nHalf a senten";
  const text = page.locator("textarea.ie-body");
  const kept = async (when) => eventually(async () => assert.equal(await text.inputValue({ timeout: 1000 }), TEXT, when));
  try {
    await go(url(at("typed")));
    await button(page, "Edit note").click();
    await text.fill(TEXT);
    clean.push(own("arrived", "Written by an agent meanwhile", "Text."));
    await row(page, "Written by an agent meanwhile").waitFor();
    assert.equal(await text.evaluate((e) => e === document.activeElement), true, "a newer note does not take the focus");
    await kept("after a newer note");

    await search(page).fill("payout");
    await row(page, "A note to type in").waitFor({ state: "detached" });
    await kept("after a search that hides its row");
    await search(page).fill("");
    await page.getByRole("button", { name: /^Filters/ }).click(); // beside an open note the filters are folded
    await page.getByRole("combobox", { name: "Status", exact: true }).click();
    await page.getByRole("option", { name: "Archived", exact: true }).click();
    await eventually(() => assert.match(query(page), /status=archived/));
    await kept("after a filter");
    for (const width of [1241, 1240, 1000, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await kept(`at ${width}px`);
    }

    // Another note, by the mouse and by the keys: it asks, and keeps this one.
    for (const open of [() => row(page, COFFEE).click(), async () => { await links(page).first().focus(); await page.keyboard.press("j"); }]) {
      await open();
      await page.getByRole("alertdialog", { name: "Discard what you typed?" }).waitFor();
      await answer(page, "Keep editing");
      await eventually(() => assert.equal(opened(page), idOf("typed"), "the address names the note again"));
      await kept("after Keep editing");
    }
    // Closing it asks, too, and so does Cancel.
    await button(page, "Back").click();
    await answer(page, "Keep editing");
    await eventually(() => assert.equal(opened(page), idOf("typed")));
    await button(page, "Cancel").click();
    await answer(page, "Keep editing");
    await kept("after closing and Cancel, each with Keep editing");

    // The page is left and loaded again: the text is still there.
    await go(`${dashboard.base}/tasks`);
    await go(url(at("typed")));
    await kept("after another page");
    await page.reload();
    await settle(page);
    await kept("after a reload");

    // The note changed on the disk: Save says so and writes nothing; then the note goes away.
    writeNote("typed", "A note to type in", "Changed by an agent.");
    await afterWrite(page, dashboard.base, () => page.locator(".ie").getByRole("button", { name: "Save", exact: true }).click());
    await page.locator(".ie-error").getByText(/^Not saved: the note changed on the disk meanwhile\. Your text is kept\. To save it, replace the newer text below\.$/).waitFor();
    await kept("after a save that was refused");
    assert.equal(await newer(page).textContent(), "ContentChanged by an agent.");
    assert.match(fs.readFileSync(notes.fileOf(ws, "typed"), "utf8"), /Changed by an agent/);
    clean[0]();
    await panel(page).getByText(`${GONE}. What you typed is still here.`).waitFor();
    await kept("after the note is gone");

    // Only Discard lets it go, and then the other one opens.
    await go(url());
    await go(url(at("typed")));
    await kept("also under the address of a note that is gone");
    await row(page, NOVA).click();
    await answer(page, "Discard");
    await panel(page).getByRole("heading", { name: NOVA }).waitFor();
    await go(url(at("typed")));
    await panel(page).getByText(GONE).waitFor();
    assert.equal(await text.count(), 0);
  } finally {
    clean.forEach((rm) => rm());
  }
});

// The keys of a list put the focus on the row they went to, a moment later. The question about typed text can be open by then, and has to
// keep the focus: Enter behind it answers nothing. Here that moment comes only once the question is open.
flow("inbox.edit-question", desktop, async ({ page, go }) => {
  const clean = own("asked", "A note to be asked about", "The first text.");
  const TEXT = "The first text.\n\nHalf a senten";
  const text = page.locator("textarea.ie-body");
  const question = page.getByRole("alertdialog", { name: "Discard what you typed?" });
  await page.addInitScript(() => {
    const soon = window.setTimeout;
    window.setTimeout = (fn, ms, ...rest) => (!ms && globalThis.late ? void globalThis.late.push(() => fn(...rest)) : soon(fn, ms, ...rest));
  });
  /** From the first archived note to the second one, with "j". */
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
    await go(url(`${at("asked")}&status=archived`));
    await button(page, "Edit note").click();
    await text.fill(TEXT);
    await step();
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "detached" });
    await eventually(() => assert.equal(opened(page), idOf("asked"), "the address names the note again"));
    assert.equal(await text.inputValue(), TEXT);

    await step();
    await page.keyboard.press("Tab");
    assert.equal(await focused(page), "Discard");
    await page.keyboard.press("Enter");
    await text.waitFor({ state: "detached" });
    assert.notEqual(opened(page), idOf("asked"));
    await eventually(async () => assert.equal(await links(page).nth(1).evaluate((e) => e === document.activeElement), true, "then the row that was stepped to has it"));
  } finally {
    clean();
  }
});

const saveKey = (page) => page.locator(".ie").getByRole("button", { name: "Save", exact: true }).press("Enter");
const onDisk = (name) => fs.readFileSync(notes.fileOf(ws, name), "utf8");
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
flow("inbox.edit-save-late", desktop, async ({ page, go }) => {
  const clean = own("late", "A note to save late", "First.");
  const body = page.locator("textarea.ie-body");
  try {
    await go(url(at("late")));
    await button(page, "Edit note").click();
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
flow("inbox.edit-save-property", desktop, async ({ page, go }) => {
  const clean = own("property", "A note with a property", "First.");
  try {
    await go(url(at("property")));
    await button(page, "Edit note").click();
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
flow("inbox.edit-replace", desktop, async ({ page, go }) => {
  const clean = own("replace", "A note to replace", "First.");
  const save = page.locator(".ie").getByRole("button", { name: "Save", exact: true });
  const replace = page.getByRole("button", { name: "Replace it with mine", exact: true });
  const writes = [];
  page.on("request", (r) => r.url().includes("/api/inbox/note") && r.method() === "PATCH" && writes.push(r.url()));
  /** Presses once, and again as soon as the newer text is there. */
  const twice = async (name, words, first, again) => {
    writeNote("replace", "A note to replace", words);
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
    await go(url(at("replace")));
    await button(page, "Edit note").click();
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
    await panel(page).locator(".ib-text").getByText("Mine.").waitFor();
    await eventually(async () => assert.equal(await focused(page), "Edit note"));
  } finally {
    clean();
  }
});

// Saving: what is typed until the answer comes and a property that was not added yet are part of the text, a new name takes the form along,
// and a note that changed on the disk can be saved in the next step.
flow("inbox.edit-save", desktop, async ({ page, go }) => {
  const clean = ["save", "save-renamed", "both"].map((name) => own(name, `A note to ${name}`, "First."));
  clean[1]();
  const file = onDisk;
  const field = (name) => page.locator(`.ie [name="${name}"]`);
  const save = () => saveKey(page);
  const more = page.getByText("Saved. What you typed meanwhile is not saved yet.");
  try {
    await go(url());
    await row(page, "A note to save").click();
    await button(page, "Edit note").click();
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
    await eventually(() => assert.equal(opened(page), idOf("save-renamed")));
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.name), "body"));
    await more.waitFor();
    await page.keyboard.type(" Fifth.");
    await eventually(async () => assert.equal(await field("body").inputValue(), "Second. Third. Fourth. Fifth."));
    assert.match(file("save-renamed"), /Second\. Third\.\n$/);
    await page.unroute("**/api/inbox/note");
    await save();
    await panel(page).locator(".ib-text").getByText("Second. Third. Fourth. Fifth.").waitFor();
    assert.match(file("save-renamed"), /Fifth\.\n$/);
    await eventually(async () => assert.equal(await focused(page), "Edit note", "the focus is back on Edit"));

    // The note changed on the disk while its title was typed: the next Save keeps both.
    await go(url(at("both")));
    await button(page, "Edit note").click();
    await field("title").fill("Typed by the owner");
    writeNote("both", "A note to both", "Written by an agent.");
    await save();
    await page.locator(".ie-error").getByText(/Save again to keep both\.$/).waitFor();
    assert.deepEqual([await field("title").inputValue(), await field("body").inputValue()], ["Typed by the owner", "Written by an agent."]);
    await field("body").fill("Written by an agent. And by the owner.");
    writeNote("both", "A note to both", "Written by an agent again.");
    await save();
    await eventually(async () => assert.equal(await newer(page).textContent(), "ContentWritten by an agent again."));
    assert.match(file("both"), /by an agent again/, "nothing is written over without a word");
    await eventually(async () => {
      const replace = button(page, "Replace it with mine");
      if (await replace.count()) await replace.click({ timeout: 1000 });
      assert.match(file("both"), /And by the owner/);
    });
    await panel(page).locator(".ib-text").getByText("Written by an agent. And by the owner.").waitFor();
    assert.match(file("both"), /Typed by the owner[^]*And by the owner\./);
    // Cancel gives the focus back, too.
    await button(page, "Edit note").click();
    await button(page, "Cancel").press("Enter");
    await eventually(async () => assert.equal(await focused(page), "Edit note"));
  } finally {
    clean.forEach((rm) => rm());
    fs.rmSync(notes.fileOf(ws, "save-renamed"), { force: true });
  }
});

// The editor and the preview of Process don't get into each other's way, and a new name doesn't look like a note that is gone.
flow("inbox.edit-beside", desktop, async ({ page, go }) => {
  const clean = [own("previewed", "A note to preview", "First."), own("edited", "A note to edit", "First.")];
  const title = page.getByLabel("Resulting task title");
  const body = page.locator("textarea.ie-body");
  try {
    await go(url());
    await row(page, "A note to preview").click();
    await button(page, "Process note").click();
    await title.fill("Half a title");
    await row(page, "A note to edit").click();
    await button(page, "Edit note").click();
    await body.fill("Second.");
    await row(page, "A note to preview").click();
    await answer(page, "Discard");
    await eventually(async () => assert.equal(await title.inputValue(), "Half a title", "the preview is still there"));

    await row(page, "A note to edit").click();
    await button(page, "Edit note").click();
    assert.equal(await body.inputValue(), "First.", "what was discarded is gone");
    await page.locator('.ie [name="name"]').fill("edited-renamed");
    await body.fill("Third.");
    await page.evaluate((gone) => {
      globalThis.gone = 0;
      new MutationObserver(() => { if (document.querySelector(".c-inspector")?.textContent.includes(gone)) globalThis.gone++; }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }, GONE);
    await saveKey(page);
    await eventually(() => assert.equal(opened(page), idOf("edited-renamed")));
    await panel(page).locator(".ib-text").getByText("Third.").waitFor();
    assert.equal(await page.evaluate(() => globalThis.gone), 0, "the note never looks gone");
    assert.ok(await page.evaluate(() => document.activeElement !== document.body), "the focus is not lost");
    await expectAccessible(page);
    // One that has left the Inbox is a record.
    for (const name of ["bank-holidays", "duplicate"]) {
      await go(url(at(name)));
      await panel(page).getByText("Original captured text").waitFor();
      assert.equal(await button(page, "Edit note").count(), 0, name);
    }
  } finally {
    clean.forEach((rm) => rm());
    fs.rmSync(notes.fileOf(ws, "edited-renamed"), { force: true });
  }
});

flow("inbox.edit-phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  const clean = own("phone", "A note on the phone", "See [[ledger-rounding]].");
  try {
    fs.writeFileSync(notes.fileOf(ws, "phone"), fs.readFileSync(notes.fileOf(ws, "phone"), "utf8").replace("type:", "asked: by phone\ntype:"));
    await go(url(at("phone")));
    await button(page, "Edit note").tap();
    await page.locator('.ie [name="property:asked"]').waitFor();
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNotClipped(page);
      await expectTargets(page, { scope: ".c-inspector" });
      assert.ok(await page.evaluate(() => { const e = document.querySelector(".c-inspector-body"); return e.scrollWidth - e.clientWidth; }) < 1, `the editor scrolls sideways at ${width}px`);
    }
  } finally {
    clean();
  }
});
