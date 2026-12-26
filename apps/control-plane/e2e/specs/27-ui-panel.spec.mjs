// The side panel, record header, local tabs and section header of @dodd/ui in a real browser: three forms, focus, Escape, second presses, narrow places, large text.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { LARGE } from "../lib/device.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("side-panel", "record-header", "local-tabs", "section-header", "inline-confirm");

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
/** Focus moves with the drawing, not with the press. */
const hasFocus = async (locator, what) => {
  const page = locator.page();
  await page.waitForFunction((e) => e === document.activeElement, await locator.elementHandle(), { timeout: 5_000 }).catch(async () => {
    assert.fail(`focus is not on ${what}, but on ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 120))}`);
  });
};
/** The time of the page stands still, so no press is late or early because the machine is slow. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(new Date(Date.now() + 60_000)); };
/** Longer than a press is ignored after things have moved. */
const settled = (page) => page.clock.runFor(600);
/** All rows of the live list, for a press at a place instead of on an element. */
const inView = (live) => live.locator(".ex-list-of").evaluate((e) => e.scrollIntoView({ block: "center" }));
const set = (page, next) => page.evaluate((n) => globalThis.doddPanel(n), next);
const WINDOW = { page: { width: 700, height: 900 }, sheet: { width: 1024, height: 900 }, panel: { width: 1920, height: 1080 } };

const parts = (ex) => {
  const live = ex("side-panel", "beside-a-list-live");
  const panel = live.locator(".dodd-panel");
  return { live, panel, title: panel.getByRole("heading", { level: 2 }), row: (n) => live.locator(`.dodd-rows a[href="#ATLAS-14${n}"]`), close: panel.getByRole("button", { name: "Close panel" }) };
};

describe("Side panel", { concurrency: true }, () => {
  check("opening focuses the heading; every way to close gives focus back to the row, and never touches the address", async ({ page, ex, events }) => {
    await standStill(page);
    const { panel, title, row, close } = parts(ex);
    const address = await page.evaluate(() => [location.href, history.length]);
    for (const [way, act] of [["the button", () => close.click()], ["Escape", () => page.keyboard.press("Escape")], ["Escape from the row", async () => { await row(2).focus(); await page.keyboard.press("Escape"); }]]) {
      await row(2).click();
      await hasFocus(title, "the heading of the record");
      assert.equal(await panel.getAttribute("role"), "complementary");
      await settled(page);
      await act();
      await panel.waitFor({ state: "detached" });
      await hasFocus(row(2), `the row, after ${way}`);
      await settled(page);
    }
    assert.deepEqual(await events(), Array(3).fill(["open ATLAS-142", "close"]).flat());
    assert.deepEqual(await page.evaluate(() => [location.href, history.length]), address);
  });

  check("a panel that nobody pressed for or went into leaves the focus alone when it goes", async ({ page, ex }) => {
    await page.setViewportSize(WINDOW.panel);
    const { panel } = parts(ex);
    await set(page, { loaded: true });
    await panel.waitFor();
    await set(page, { loaded: false });
    await panel.waitFor({ state: "detached" });
    // Giving back would be done by now: a frame has been drawn since.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, "the focus stays where the page has it");
  });

  check("when the row is gone, focus goes to the one in its place, to the last one, and at the end to the list", async ({ page, ex, events }) => {
    await standStill(page);
    const { live, panel, row } = parts(ex);
    const remove = async (n) => {
      await row(n).click();
      await panel.waitFor();
      await settled(page);
      await panel.getByRole("button", { name: "Delete" }).click();
      await settled(page);
      await panel.getByRole("button", { name: "Move" }).click();
      await panel.waitFor({ state: "detached" });
      await settled(page);
    };
    await remove(2);
    await hasFocus(row(3), "the row that took its place");
    await remove(4);
    await hasFocus(row(3), "the last row");
    for (const n of [3, 1, 0]) await remove(n);
    await hasFocus(live.locator(".ex-list-of"), "the empty list");
    assert.equal((await events()).filter((e) => e.startsWith("delete")).length, 5);
  });

  check("Escape closes only the topmost thing: a question, a field, then the panel", async ({ page, ex, events }) => {
    await standStill(page);
    const { panel, title, row } = parts(ex);
    const closes = async () => (await events()).filter((e) => e === "close").length;
    await row(1).click();
    await settled(page);
    await panel.getByRole("button", { name: "Delete" }).click();
    await hasFocus(panel.getByRole("button", { name: "Cancel" }), "the question");
    await page.keyboard.press("Escape");
    await hasFocus(panel.getByRole("button", { name: "Delete" }), "the button that asked");
    const field = panel.getByRole("textbox", { name: "Comment", exact: true });
    await field.fill("Half a thought");
    await page.keyboard.press("Escape");
    await hasFocus(title, "the heading, out of the field");
    assert.equal(await field.inputValue(), "Half a thought");
    await panel.getByRole("button", { name: "Rotate the staging tokens" }).click();
    await panel.getByRole("textbox", { name: "Title" }).waitFor();
    await page.keyboard.press("Escape");
    await hasFocus(panel.getByRole("button", { name: "Rotate the staging tokens" }), "the title");
    // Another dialog, and a control elsewhere on the page, keep the key.
    await page.evaluate(() => { const d = document.createElement("dialog"); d.innerHTML = "<button>In a dialog</button>"; document.body.append(d); d.showModal(); });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    assert.equal(await closes(), 0);
    await ex("section-header", "with-a-link").getByRole("link").focus();
    await page.keyboard.press("Escape");
    assert.equal(await closes(), 0, "not from somewhere else on the page");
    await title.focus();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(await closes(), 1);
  });

  check("column, sheet and page are the same elements: a resize keeps focus and typed text", async ({ page, ex }) => {
    await standStill(page);
    const { panel, row } = parts(ex);
    await row(0).click();
    const field = panel.getByRole("textbox", { name: "Comment", exact: true });
    await field.fill("Half a thought");
    const marked = await panel.locator("*").evaluateAll((all) => { all.forEach((e, i) => { e.dataset.seen = String(i); }); return all.length; });
    for (const [form, role] of [["sheet", "dialog"], ["page", "region"], ["panel", "complementary"], ["sheet", "dialog"], ["panel", "complementary"]]) {
      await page.setViewportSize(WINDOW[form]);
      await page.waitForFunction((r) => document.querySelector('[data-example="beside-a-list-live"] .dodd-panel').getAttribute("role") === r, role);
      assert.equal(await panel.locator("[data-seen]").count(), marked, `${form}: no element is new`);
      assert.deepEqual([await field.inputValue(), await focused(field), await panel.getAttribute("aria-modal")], ["Half a thought", true, form === "sheet" ? "true" : null], form);
      const [{ x, width, height, right }, view] = [await box(panel), page.viewportSize()];
      if (form === "sheet") assert.ok(near(width, 520) && near(right, view.width, 16) && near(height, view.height), JSON.stringify([x, width, height, right]));
      if (form === "panel") assert.ok(near(width, 520) && height === 640 && (await box(ex("side-panel", "beside-a-list-live").locator(".dodd-rows"))).right < x, "beside the list");
      if (form === "page") assert.ok(width > 600 && !(await panel.getByRole("button", { name: "Close panel" }).count()), "as wide as the page, whose own bar has the way back");
      // Beside a sheet and a column the page scrolls no part of it away.
      assert.equal(await style(panel, "overflowY"), form === "page" ? "visible" : "auto", form);
    }
  });

  check("a window that turns or changes its size keeps the place in the record", async ({ page, ex }) => {
    const { panel, row } = parts(ex);
    await row(0).click(); // in the wide window: in a narrow one the open lists of other examples are sheets over the page
    await panel.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('[data-example="beside-a-list-live"] .dodd-panel').getAttribute("role") === "region");
    /** How far a heading in the middle of the record is from the upper edge of what is seen of it. */
    const off = () => panel.evaluate((root) => {
      const heading = [...root.querySelectorAll("[data-part=body] h3")].find((h) => h.textContent === "Checklist");
      const head = root.querySelector(":scope > [data-part=header]");
      const scrolls = getComputedStyle(root).overflowY === "auto";
      const edge = scrolls ? root.getBoundingClientRect().top + (getComputedStyle(head).position === "sticky" ? head.offsetHeight : 0) : 0;
      return { off: Math.round(heading.getBoundingClientRect().top - edge), scrolls };
    });
    await page.evaluate((by) => scrollBy(0, by), (await off()).off);
    assert.ok(Math.abs((await off()).off) <= 1);
    // Drawn twice, so that the scrolling was heard before the window changes again.
    const drawn = () => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
    for (const [width, height, scrolls] of [[844, 390, true], [390, 844, false], [1024, 600, true], [700, 900, false], [1920, 1080, true], [390, 844, false]]) {
      await drawn();
      await page.setViewportSize({ width, height });
      const role = width <= 760 ? "region" : width <= 1240 ? "dialog" : "complementary";
      await page.waitForFunction((r) => document.querySelector('[data-example="beside-a-list-live"] .dodd-panel').getAttribute("role") === r, role);
      await drawn();
      const now = await off();
      assert.ok(now.scrolls === scrolls && Math.abs(now.off) <= 12, `${width}x${height}: ${JSON.stringify(now)}`);
    }
  });

  check("another record starts empty, at its top", async ({ page, ex }) => {
    await standStill(page);
    const { panel, title, row } = parts(ex);
    const field = panel.getByRole("textbox", { name: "Comment", exact: true });
    await row(1).click();
    await field.fill("Only for this one");
    await settled(page);
    await row(2).click();
    await hasFocus(title, "the heading of the other record");
    assert.equal(await field.inputValue(), "");
  });

  const QUESTIONS = { footer: ["Delete", "Move", "delete"], body: ["Stop", "Stop it", "stop"] };
  /**
   * Asks about one record, opens another one, and answers there. The host holds whether the question is open, and does nothing about it by itself.
   * `slow`: the next record is read first. `late`: the host closes a question a second after it has heard of it.
   */
  const askThenMove = async ({ page, ex, events }, where, { slow = false, late = false } = {}) => {
    const { panel, title, row, close } = parts(ex);
    const [ask, answer, done] = QUESTIONS[where];
    const button = (name) => panel.getByRole("button", { name, exact: true });
    await set(page, { slow, late });
    const open = async (n) => {
      await row(n).click();
      if (slow) {
        await panel.and(page.locator('[data-state="loading"]')).waitFor();
        await set(page, { state: "ready" });
      }
      await button(ask).waitFor();
      await hasFocus(title, "the heading of the record");
      assert.equal(await button(answer).count(), 0, "a question that nobody asked about this record");
      await settled(page);
    };
    const asks = async () => { await button(ask).click(); await hasFocus(button("Cancel"), "the question"); await settled(page); };
    await open(1);
    await asks();
    await page.evaluate(() => { globalThis.focused = []; addEventListener("focusin", (e) => globalThis.focused.push(e.target.textContent)); });
    await open(2);
    assert.deepEqual((await page.evaluate(() => globalThis.focused)).filter((text) => ["Cancel", answer].includes(text)), [], "the question took the focus");
    await open(1);
    await asks();
    await close.click();
    await panel.waitFor({ state: "detached" });
    await page.clock.runFor(2000); // a late host has heard of it
    await open(2);
    const answers = async () => (await events()).filter((e) => e.startsWith(done));
    assert.deepEqual(await answers(), []);
    await asks();
    await button(answer).click();
    assert.deepEqual(await answers(), [`${done} ATLAS-142`]);
  };
  for (const where of Object.keys(QUESTIONS)) {
    for (const [when, how] of [["", {}], [", also when that one is read first", { slow: true }], [", also when the host closes it late", { late: true }], [", also when both are slow", { slow: true, late: true }]]) {
      check(`a question in the ${where} closes when another record opens${when}: the answer reaches no other record`, async (on) => {
        await standStill(on.page);
        await askThenMove(on, where, how);
      });
    }
  }
  check("strict mode: a question that stays on the page stays open, one that goes away closes", async (on) => {
    const { page, ex, events } = on;
    const body = await examplesPage({ strict: true });
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body }));
    // The development build has two things to say about one other example, "Opened early", which takes over changed HTML on purpose. Everything else fails.
    await page.addInitScript(() => {
      const say = console.error;
      console.error = (...words) => {
        const text = words.join(" ");
        const known = text.startsWith("You are calling ReactDOMClient.createRoot() on a container that has already been passed") || (text.startsWith("A tree hydrated but some attributes") && text.includes("Opened early"));
        if (!known) say(...words);
      };
    });
    await standStill(page);
    await page.reload();
    await ex("inline-confirm", "cost").getByRole("button", { name: "Cancel" }).waitFor();
    assert.deepEqual(await events(), []);
    await askThenMove(on, "body");
  });

  check("typed text stays while its record is read again, also when that fails, and the reading is shown another way", async ({ page, ex }) => {
    await standStill(page);
    const { panel, row } = parts(ex);
    const [comment, answer, title] = ["Comment", "Answer", "Title"].map((name) => panel.getByRole("textbox", { name, exact: true }));
    const [skeleton, reading, alert] = [panel.locator(".dodd-skeleton"), panel.locator("[data-part=reading]"), panel.getByRole("alert")];
    await set(page, { answer: true });
    await row(1).click();
    await answer.fill("Next business day");
    await comment.fill("Half a thought");
    const still = async (what, busy) => {
      await panel.locator(`> [data-part=body]${busy ? "[aria-busy=true]" : ":not([aria-busy])"}`).waitFor();
      assert.deepEqual([await comment.inputValue(), await focused(comment), await answer.inputValue(), await skeleton.count(), await reading.count()], ["Half a thought", true, "Next business day", 0, busy ? 1 : 0], what);
    };
    await set(page, { state: "loading" });
    await panel.locator("[data-part=spoken]").filter({ hasText: "Reading" }).waitFor({ state: "attached" });
    await still("read again", true);
    await set(page, { state: "error" });
    await alert.waitFor();
    await still("could not be read again", false);
    assert.ok((await box(alert)).bottom <= (await box(panel.locator(".dodd-panel-section").first())).y, "the notice stands above the content");
    await set(page, { state: "loading" });
    await still("the next try", true);
    await set(page, { state: "ready" });
    await still("read", false);
    // A title that is being typed is no less than a comment.
    await settled(page);
    await panel.getByRole("button", { name: "Rotate the staging tokens" }).click();
    await title.fill("Rotate the tokens");
    for (const state of ["loading", "error", "ready"]) {
      await set(page, { state });
      await panel.and(page.locator(`[data-state="${state}"]`)).waitFor();
      assert.deepEqual([await title.inputValue(), await focused(title)], ["Rotate the tokens", true], state);
    }
    // Another record that is not there yet has its skeleton, and nothing of this one.
    await set(page, { slow: true });
    await row(2).click();
    await skeleton.waitFor();
    assert.deepEqual([await comment.count(), await answer.count(), await reading.count()], [0, 0, 0]);
    await set(page, { state: "ready" });
    await comment.waitFor();
    assert.deepEqual([await comment.inputValue(), await answer.inputValue()], ["", ""]);
  });

  check("Back while a record is read again closes it at once, and what comes next is empty", async ({ page, ex }) => {
    await standStill(page);
    const { panel, row, title } = parts(ex);
    const [comment, answer] = ["Comment", "Answer"].map((name) => panel.getByRole("textbox", { name, exact: true }));
    await set(page, { answer: true, back: true });
    await row(1).click();
    await answer.fill("Next business day");
    await comment.fill("Half a thought");
    await set(page, { state: "loading" });
    await panel.locator("> [data-part=body][aria-busy=true]").waitFor();
    assert.equal(await comment.inputValue(), "Half a thought");
    await page.goBack();
    await panel.waitFor({ state: "detached" });
    await hasFocus(row(1), "the row");
    assert.equal(await page.evaluate(() => location.hash), "", "one press, and the page is still there");
    await row(2).click();
    await hasFocus(title, "the heading of the other record");
    assert.deepEqual([await comment.inputValue(), await answer.inputValue()], ["", ""]);
  });

  /** The ways to leave a title that is being typed. Only a press takes the focus out of the field first. */
  const LEAVES = {
    "a press on another row": (page, row) => row(2).click(),
    "another record that comes by itself": (page, row) => row(2).evaluate((e) => e.click()),
    Back: (page) => page.goBack(),
  };
  for (const [way, leave] of Object.entries(LEAVES)) {
    check(`a title that is half typed goes to its own record once: ${way}`, async ({ page, ex, events }) => {
      await standStill(page);
      const { panel, row, title } = parts(ex);
      const [field, other] = [panel.getByRole("textbox", { name: "Title" }), "Check dead-letter alerts"];
      await set(page, { back: true });
      const renames = async () => (await events()).filter((e) => e.startsWith("rename"));
      const begin = async (name, text) => {
        await row(1).click();
        await settled(page);
        await panel.getByRole("button", { name, exact: true }).click();
        await field.fill(text);
      };
      // What was dropped on purpose is not sent.
      await begin("Rotate the staging tokens", "Dropped");
      await page.keyboard.press("Escape");
      await leave(page, row);
      await field.waitFor({ state: "detached" });
      assert.deepEqual(await renames(), []);
      await settled(page);
      await begin("Rotate the staging tokens", "Rotate the tokens");
      await leave(page, row);
      await row(1).filter({ hasText: "Rotate the tokens" }).waitFor();
      if (way === "Back") {
        await panel.waitFor({ state: "detached" });
        await row(2).click();
      }
      await title.filter({ hasText: other }).waitFor();
      assert.deepEqual([await renames(), await field.count(), await row(2).textContent()], [["rename ATLAS-141 Rotate the tokens"], 0, other]);
    });
  }

  check("a title field in which nobody typed sends nothing, also when the record got another title meanwhile", async ({ page, ex, events }) => {
    await standStill(page);
    const { panel, row, title } = parts(ex);
    const [field, comment] = ["Title", "Comment"].map((name) => panel.getByRole("textbox", { name, exact: true }));
    await row(1).click();
    for (const [before, after, leave] of [["Rotate the staging tokens", "Renamed  elsewhere", () => page.keyboard.press("Enter")], ["Renamed elsewhere", "And once more", () => row(2).click()]]) {
      await settled(page);
      await panel.getByRole("button", { name: before, exact: true }).click();
      await field.waitFor();
      // The comment comes or goes with the new title, which the open field does not show.
      const there = await comment.count() === 1;
      await set(page, { title: after, field: !there });
      await comment.waitFor({ state: there ? "detached" : "attached" });
      await leave();
      await field.waitFor({ state: "detached" });
    }
    await title.filter({ hasText: "Check dead-letter alerts" }).waitFor();
    assert.deepEqual((await events()).filter((e) => e.startsWith("rename")), []);
  });

  check("a phone, far down a record: that it is read again, and that this failed, stays in view", async ({ page, ex }) => {
    await standStill(page);
    const { panel, row } = parts(ex);
    await row(1).tap();
    const stop = panel.getByRole("button", { name: "Stop", exact: true });
    await stop.evaluate((e) => e.scrollIntoView({ block: "center" }));
    assert.ok((await box(panel)).y < -100, "far down");
    await set(page, { state: "loading" });
    const reading = panel.locator("[data-part=reading]");
    await reading.waitFor({ state: "attached" });
    assert.ok(near((await box(reading)).y, 0), "the line stands at the upper edge");
    await set(page, { state: "error" });
    const alert = panel.getByRole("alert");
    await alert.waitFor();
    const { y, bottom } = await box(alert);
    assert.ok(y >= 0 && bottom <= 400, `the notice stands from ${y} to ${bottom}`);
    const notice = panel.locator("> [data-part=body] > [data-part=notice]");
    const covered = await panel.evaluate((root) => {
      const out = [];
      for (const e of [...root.querySelectorAll(".dodd-panel-section :is(a, button, input, textarea)")].reverse()) {
        e.focus();
        const [at, over, under] = [e, root.querySelector("[data-part=notice]"), root.querySelector(":scope > [data-part=footer]")].map((el) => el.getBoundingClientRect());
        if (document.activeElement === e && (at.y < over.bottom - 1 || at.bottom > under.y + 1)) out.push(e.outerHTML.slice(0, 80));
      }
      return out;
    });
    assert.deepEqual(covered, [], "a focused control stands under the notice or the footer");
    // The same with the keyboard, from the field below; and a button of the notice moves nothing.
    const field = panel.getByRole("textbox", { name: "Comment", exact: true });
    await panel.getByRole("button", { name: "Send", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await hasFocus(field, "the comment");
    assert.ok((await box(field)).y >= (await box(notice)).bottom, "the comment stands below the notice");
    await stop.evaluate((e) => e.scrollIntoView({ block: "center" }));
    const { y: stood } = await box(panel);
    await panel.getByRole("button", { name: "Retry", exact: true }).focus();
    assert.ok(near((await box(panel)).y, stood), "Retry is in view already");
    // Retry takes the notice away: the focus stays in the record, and so does the place.
    await stop.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await set(page, { state: "loading" });
    await notice.waitFor({ state: "detached" });
    assert.ok((await box(panel)).y < -100, "still far down");
  }, { view: "phone" });

  check("a menu that is drawn at the end of the page never counts as what opened a sheet", async ({ page, ex }) => {
    await standStill(page);
    const over = ex("side-panel", "over-the-page-live");
    const sheet = page.getByRole("dialog", { name: "Verify webhook retry backoff limits" });
    const item = (name) => page.getByRole("menuitem", { name });
    // The item goes away with the press that opens the sheet: the focus goes back to the button of the menu.
    const more = over.getByRole("button", { name: "More of ATLAS-142" });
    await more.click();
    await item("Open it").click();
    await hasFocus(sheet.getByRole("heading", { level: 2 }), "the heading");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await hasFocus(more, "the button of the menu");
    // The host reads first and opens the sheet later: nobody can tell what was pressed, and there is no list.
    await settled(page);
    await more.click();
    await item("Read it first").click();
    await item("Read it first").waitFor({ state: "detached" });
    await settled(page);
    await hasFocus(sheet.getByRole("heading", { level: 2 }), "the heading, later");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await hasFocus(page.locator("main"), "the content of the page");
    // A menu of the record itself, whose last item closes the sheet too.
    const open = over.getByRole("button", { name: "Open ATLAS-142" });
    await settled(page);
    await open.click();
    await settled(page);
    await sheet.getByRole("button", { name: "Actions, 0 seen" }).click();
    await item("Seen").click();
    await sheet.getByRole("button", { name: "Actions, 1 seen" }).waitFor();
    await item("Archive").click();
    await sheet.waitFor({ state: "detached" });
    await hasFocus(open, "what opened the sheet");
  });

  check("a held Escape leaves the field and goes no further", async ({ page, ex, events }) => {
    await standStill(page);
    const { panel, title, row } = parts(ex);
    await row(1).click();
    const field = panel.getByRole("textbox", { name: "Comment", exact: true });
    await field.fill("Half a thought");
    for (let i = 0; i < 5; i += 1) await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await hasFocus(title, "the heading");
    assert.deepEqual([await field.inputValue(), await events()], ["Half a thought", ["open ATLAS-141"]]);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
  });

  check("sheet: what comes into the page later is out of reach too; a message and what is drawn at its end are not; closing lets go of all of it", async ({ page, ex, events }) => {
    await page.setViewportSize(WINDOW.sheet);
    await standStill(page);
    const { panel, title, row } = parts(ex);
    await row(1).click();
    await hasFocus(title, "the heading");
    const late = await page.evaluate(async () => {
      const add = (to, html) => { const e = document.createElement("div"); e.innerHTML = html; to.append(e); return e; };
      const split = document.querySelector('[data-example="beside-a-list-live"] .ex-split');
      const list = split.querySelector(".ex-list-of");
      const [beside, atEnd] = [add(split, '<a href="#late">Late row</a>'), add(document.body, "<button>In a menu</button>")];
      const inside = add(list, '<a href="#late">Late row in the list</a><p aria-live="polite">Late message</p>');
      atEnd.style.cssText = "position: fixed; inset: 0 auto auto 0; z-index: 9999;"; // as the menus of a host do, over the sheet
      await null;
      const held = (e) => Boolean(e.closest("[inert]"));
      return [beside.firstChild, atEnd.firstChild, inside.firstChild, list.querySelector(".dodd-rows a"), inside.lastChild].map(held);
    });
    assert.deepEqual(late, [true, false, true, true, false]);
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => /^Late/.test(document.activeElement.textContent)), false);
    }
    await settled(page);
    const item = page.getByRole("button", { name: "In a menu" });
    await item.evaluate((e) => e.addEventListener("click", () => globalThis.doddEvents.push("item")));
    await item.click();
    await hasFocus(item, "what a control of the record drew at the end of the page");
    assert.deepEqual(await events(), ["open ATLAS-141", "item"]);
    await title.focus();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(await page.locator("[inert]").count(), 0);
  });

  check("sheet: the page behind is out of reach, messages are not; a press beside it closes it once", async ({ page, ex, events }) => {
    await page.setViewportSize(WINDOW.sheet);
    await standStill(page);
    const { live, panel, title, row } = parts(ex);
    await live.getByRole("button", { name: "Show a message" }).click();
    await inView(live);
    await row(1).click();
    await hasFocus(title, "the heading");
    const reach = () => page.evaluate(() => ({ list: document.querySelector('[data-example="beside-a-list-live"] .ex-list-of').matches("[inert]"), heading: Boolean(document.querySelector("main > h1").closest("[inert]")), toast: Boolean(document.querySelector('[aria-label="Messages of the panel"]').closest("[inert]")) }));
    assert.deepEqual(await reach(), { list: true, heading: true, toast: false });
    const seen = new Set();
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      seen.add(await page.evaluate(() => { const a = document.activeElement; return a === document.body ? "window" : a.closest(".dodd-panel, .dodd-toasts") ? "sheet" : a.outerHTML.slice(0, 80); }));
    }
    seen.delete("window");
    assert.deepEqual([...seen], ["sheet"]);
    await settled(page);
    // Beside the sheet, on a row: the second press of the double click must not open it.
    await inView(live);
    const at = await box(row(3));
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [at.x + 5, at.y + 5]);
    assert.equal(under, "dodd-panel-scrim", `under the pointer at ${JSON.stringify(at)}`);
    await page.mouse.dblclick(at.x + 5, at.y + 5);
    await panel.waitFor({ state: "detached", timeout: 5_000 }).catch(async () => assert.fail(`still open after ${JSON.stringify(await events())}`));
    assert.deepEqual(await events(), ["open ATLAS-141", "close"]);
    await hasFocus(row(1), "the row");
    assert.deepEqual(await reach(), { list: false, heading: false, toast: false });
    assert.equal(await page.locator("[inert]").count(), 0);
  });

  check("sheet over a wide window, for a page without a list: focus goes back to what opened it", async ({ page, ex, events }) => {
    await standStill(page);
    const open = ex("side-panel", "over-the-page-live").getByRole("button", { name: "Open ATLAS-142" });
    await open.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Verify webhook retry backoff limits" });
    await hasFocus(sheet.getByRole("heading", { level: 2 }), "the heading");
    const { right, height } = await box(sheet);
    assert.ok(near(right, 1920, 16) && near(height, 1080));
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await hasFocus(open, "the button");
    assert.deepEqual(await events(), ["close sheet"]);
  });

  check("two sheets: Escape closes the one on top, also with the focus in the one under it, then the other", async ({ page, ex, events }) => {
    await standStill(page);
    const over = ex("side-panel", "over-the-page-live");
    await over.getByRole("button", { name: "Open ATLAS-142" }).click();
    const lower = page.getByRole("dialog", { name: "Verify webhook retry backoff limits" });
    const upper = page.getByRole("dialog", { name: "Rotate the staging tokens" });
    const link = lower.getByRole("button", { name: "Open ATLAS-143" });
    const opens = async () => {
      await settled(page);
      await link.click();
      await hasFocus(upper.getByRole("heading", { level: 2 }), "the heading of the upper sheet");
    };
    await opens();
    await page.keyboard.press("Escape");
    await upper.waitFor({ state: "detached" });
    await hasFocus(link, "what opened the upper sheet");
    await opens();
    await lower.getByRole("heading", { level: 2 }).focus();
    await page.keyboard.press("Escape");
    await upper.waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["close linked", "close linked"]);
    await page.keyboard.press("Escape");
    await lower.waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["close linked", "close linked", "close sheet"]);
    assert.equal(await page.locator("[inert]").count(), 0);
  });

  check("a double click opens, closes and decides once, whatever stands under the second press", async ({ page, ex, events }) => {
    await page.setViewportSize(WINDOW.sheet);
    await standStill(page);
    const { live, panel, row, close } = parts(ex);
    await inView(live);
    // Where the row is, the sheet will have its own controls and its scrim.
    const at = await box(row(1));
    await page.mouse.dblclick(at.x + 20, at.y + 20);
    await panel.waitFor();
    assert.deepEqual(await events(), ["open ATLAS-141"], "the scrim that came under the pointer is not pressed");
    await page.clock.runFor(100);
    await close.dispatchEvent("click", { detail: 2 });
    await panel.locator('a[href="#full"]').dispatchEvent("click", { detail: 2 });
    assert.deepEqual([await events(), await page.evaluate(() => location.hash)], [["open ATLAS-141"], ""], "nor a control that is new");
    await settled(page);
    await close.dblclick();
    await panel.waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["open ATLAS-141", "close"]);
    await settled(page);
    await row(0).click();
    await panel.waitFor();
    assert.equal((await events()).length, 3, "a later press works");
  });

  check("Enter on a link, as Firefox reports it, is never the second press of a double click", async ({ page, ex, events }) => {
    const { live, row, panel } = parts(ex);
    await inView(live);
    const links = [await row(1).elementHandle(), await row(2).elementHandle()];
    await page.evaluate(async (links) => {
      const enter = async (link) => {
        link.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerType: "" }));
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      };
      for (const link of links) await enter(link);
      await enter(document.querySelector('[data-example="beside-a-list-live"] .dodd-panel a[href="#full"]'));
    }, links);
    await panel.waitFor();
    assert.deepEqual([await events(), await page.evaluate(() => location.hash)], [["open ATLAS-141", "open ATLAS-142"], "#full"]);
  });

  check("loading, missing, failed and loaded share one frame: the panel stays, focus and scroll with it", async ({ page, ex, events }) => {
    await standStill(page);
    const { panel, title, row } = parts(ex);
    await set(page, { slow: true });
    await row(2).click();
    await panel.evaluate((e) => { e.dataset.seen = "yes"; e.querySelector("h2").dataset.seen = "yes"; });
    const frame = await box(panel);
    const same = async (what) => {
      assert.deepEqual([await panel.getAttribute("data-seen"), await title.getAttribute("data-seen")], ["yes", "yes"], what);
      const now = await box(panel);
      assert.deepEqual([now.x, now.width, now.height], [frame.x, frame.width, frame.height], what);
      // Nobody decides on, or writes into, a record that could not be read.
      const drawn = what === "loaded" ? 1 : 0;
      assert.deepEqual([await panel.locator("> [data-part=footer]").count(), Math.min(1, await panel.locator(".dodd-panel-section").count())], [drawn, drawn], what);
    };
    await panel.getByRole("status").filter({ hasText: "Loading" }).waitFor();
    assert.equal(await panel.locator(".dodd-panel-section").count(), 0);
    await same("loading");
    await hasFocus(title, "still the heading");
    await set(page, { state: "error" });
    const retry = panel.getByRole("button", { name: "Retry", exact: true });
    await retry.focus();
    await settled(page);
    await page.keyboard.press("Enter");
    await panel.getByRole("button", { name: "Retrying…" }).waitFor();
    await same("failed");
    await set(page, { state: "ready", retrying: false });
    await panel.getByText("Loaded").waitFor({ state: "attached" });
    await hasFocus(title, "the retry worked and its button is gone");
    await set(page, { state: "missing" });
    await panel.getByText("not there any more").waitFor();
    await same("missing");
    await set(page, { state: "ready" });
    await panel.evaluate((e) => { e.scrollTop = 200; });
    await set(page, { title: "Read again" });
    await panel.getByRole("heading", { name: "Read again" }).waitFor();
    assert.equal(await panel.evaluate((e) => e.scrollTop), 200, "a new reading of the same record leaves the scroll");
    await same("loaded");
    assert.deepEqual(await events(), ["open ATLAS-142", "retry"]);
    // Another record starts at its top.
    await row(0).click();
    await hasFocus(title, "the heading of the other record");
    assert.equal(await panel.evaluate((e) => e.scrollTop), 0);
  });

  check("a control that goes away with focus in it leaves focus in the panel; nobody else loses it", async ({ page, ex }) => {
    await standStill(page);
    const { panel, title, row } = parts(ex);
    await row(2).click();
    await panel.getByRole("textbox", { name: "Comment", exact: true }).focus();
    await set(page, { field: false });
    await hasFocus(title, "the field is gone");
    const hint = panel.getByRole("button", { name: "Hide this hint" });
    await hint.focus();
    await page.keyboard.press("Enter");
    await hint.waitFor({ state: "detached" });
    await hasFocus(title, "a part has taken its own button away");
    await row(4).focus();
    await set(page, { state: "loading" });
    await panel.locator("[data-part=reading]").waitFor({ state: "attached" });
    assert.equal(await focused(row(4)), true, "focus in the list is left alone");
    // Panels that stand on the page from the start took no focus.
    await page.reload();
    await page.locator("main").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
  });

  check("the footer stays in view, toasts stand above it, and a focused control is never under it", async ({ page, ex }) => {
    await page.setViewportSize(WINDOW.sheet);
    await standStill(page);
    const { live, panel, row } = parts(ex);
    await live.getByRole("button", { name: "Show a message" }).click();
    await row(0).click();
    const footer = panel.locator("> [data-part=footer]");
    const toast = live.locator("[data-part=toast]");
    // The room is measured once the page has been drawn.
    const above = async (what, keys = 0) => page.waitForFunction(([f, t, keys]) => {
      const [bar, message] = [f, t].map((e) => e.getBoundingClientRect());
      return Math.abs(bar.bottom - (innerHeight - keys)) <= 1 && message.bottom <= bar.y - 15 && message.bottom > bar.y - 40;
    }, [await footer.elementHandle(), await toast.elementHandle(), keys], { timeout: 5_000 }).catch(async () => assert.fail(`${what} ${JSON.stringify([await box(footer), await box(toast)])}`));
    await above("closed question");
    const low = (await box(footer)).height;
    await settled(page);
    await panel.getByRole("button", { name: "Delete" }).click();
    await page.waitForFunction((h) => document.querySelector('[data-example="beside-a-list-live"] [data-part=footer]').offsetHeight > h + 10, low);
    await above("open question");
    await page.keyboard.press("Escape");
    const covered = await panel.evaluate((root) => {
      const out = [];
      const [head, foot] = ["header", "footer"].map((part) => root.querySelector(`:scope > [data-part=${part}]`).getBoundingClientRect());
      for (const way of [1, -1]) for (const e of [...root.querySelectorAll("[data-part=body] :is(a, button, input, textarea, summary)")].sort(() => way)) {
        e.focus();
        const b = e.getBoundingClientRect();
        if (document.activeElement === e && (b.bottom > foot.y + 1 || b.y < head.bottom - 1)) out.push(e.outerHTML.slice(0, 80));
      }
      return out;
    });
    assert.deepEqual(covered, []);
    // The keyboard of a tablet lifts both by its own height, once.
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { configurable: true, get: () => innerHeight - 300 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await above("open keyboard", 300);
    await page.evaluate(() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await above("closed keyboard");
    await set(page, { footer: false });
    await footer.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-bottom")), "", "and goes back without it");
  });

  check("a phone: the record is a page between the app's bars, and its footer stands above the tab bar and the keyboard", async ({ page, ex }) => {
    for (const name of ["page-on-a-phone", "phone-long-record", "phone-title-in-the-top-bar"]) {
      const app = ex("side-panel", name).locator(".ex-app");
      const [frame, bar, footer] = [await box(app), await box(app.locator(".ex-tabbar")), app.locator("> .dodd-panel > [data-part=footer]")];
      assert.ok((await box(app.locator(".dodd-panel"))).right <= frame.right, name);
      if (name !== "phone-title-in-the-top-bar") assert.ok(near((await box(footer)).bottom, bar.y), `${name}: right above the tab bar`);
    }
    const alone = ex("side-panel", "phone-title-in-the-top-bar").locator(".dodd-panel");
    assert.deepEqual([await alone.getByRole("heading", { level: 2 }).count(), await alone.getAttribute("aria-label")], [0, "Verify webhook retry backoff limits"], "one title, and the panel still has its name");
    // A keyboard of 300px: the browser makes only the visible part of the window smaller.
    const lift = () => ex("side-panel", "page-on-a-phone").locator(".dodd-panel > [data-part=footer]").evaluate((e) => getComputedStyle(e).bottom);
    assert.equal(await lift(), "56px");
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { configurable: true, get: () => innerHeight - 300 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    assert.equal(await lift(), "300px");
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "scale", { configurable: true, get: () => 2 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    assert.equal(await lift(), "56px", "a page that is zoomed in is not a keyboard");
  }, { view: "phone" });

  check("a phone, live: the list makes room for the record and comes back with focus on its row", async ({ page, ex }) => {
    await standStill(page);
    const { panel, title, row } = parts(ex);
    await row(3).tap();
    await hasFocus(title, "the heading");
    assert.deepEqual([await panel.getAttribute("role"), await row(3).isVisible()], ["region", false]);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    await hasFocus(row(3), "the row, which was hidden while the record was open");
  }, { view: "phone" });

  for (const hideTitle of [false, true]) {
    check(`a phone, far down a long list: a record opens at its top, ${hideTitle ? "with its title in the top bar" : "with its own title"}`, async ({ page, ex }) => {
      await standStill(page);
      const { panel, title, row } = parts(ex);
      await page.addStyleTag({ content: ".ex-list-of { padding-top: 2400px; }" });
      await set(page, { hideTitle });
      await row(3).tap();
      await hasFocus(hideTitle ? panel : title, "the record");
      const { y } = await box(panel);
      assert.ok(y >= -1 && y < 390, `the record begins at ${y}`);
    }, { view: "phone" });
  }

  check("header: one under the other in a panel, in a row on a page; tabs close it below", async ({ ex }) => {
    const at = async (root, part) => box(root.locator(`[data-part=${part}]`).first());
    const narrow = ex("side-panel", "task").locator(".dodd-record-header");
    const [key, tools, title] = [await at(narrow, "key"), await at(narrow, "tools"), await at(narrow, "title")];
    assert.ok(key.x < tools.x && near(key.y + key.height / 2, tools.y + tools.height / 2) && title.y >= tools.bottom && near(title.x, key.x), JSON.stringify([key, tools, title]));
    const wide = ex("record-header", "project").locator(".dodd-record-header");
    const [k, t, s, f, a, frame, tabs] = [await at(wide, "key"), await at(wide, "title"), await at(wide, "status"), await at(wide, "facts"), await at(wide, "aside"), await box(wide), await at(wide, "tabs")];
    assert.ok(k.right < t.x && t.right < s.x && s.right < a.x && f.y >= t.bottom && near(a.right, frame.right - 32) && near(tabs.bottom, frame.bottom, 2), JSON.stringify([k, t, s, f, a, tabs, frame]));
    assert.deepEqual([await style(narrow.locator("[data-part=title]"), "fontSize"), await style(wide.locator("[data-part=title]").first(), "fontSize")], ["15px", "20px"]);
    const review = ex("side-panel", "review-760px");
    const [list, head] = [await box(review.locator(".dodd-tab-list")), await box(review.locator(".dodd-record-header"))];
    assert.ok(near(list.bottom, head.bottom, 2), "the tabs stand on the line of the header");
  });

  check("status: a control of the host stands in its place, and its press starts nothing of the panel or the title", async ({ page, ex, events }) => {
    await standStill(page);
    const place = ex("side-panel", "status-as-a-control");
    for (const root of [place.locator(".dodd-panel"), place.locator(".ex-stack > .dodd-record-header")]) {
      const button = root.locator("[data-part=status]").getByRole("button", { name: "Active" });
      const [key, status, title] = await Promise.all([root.locator("[data-part=key]"), button, root.getByRole("heading", { level: 2 })].map(box));
      assert.ok(status.x >= key.right && near(status.y + status.height / 2, key.y + key.height / 2, 2) && (status.x >= title.right || status.bottom <= title.y), JSON.stringify([key, status, title]));
      await button.click();
      await hasFocus(button, "the control, after a press");
      await page.keyboard.press("Enter");
      await hasFocus(button, "the control, after a key");
      assert.equal(await root.getByRole("textbox").count(), 0);
    }
    assert.deepEqual(await events(), Array(4).fill("change status"));
    assert.equal(await place.locator(".dodd-panel").count(), 1);
  });

  check("title: Enter saves, a failure keeps what was typed, Escape drops it, leaving the field saves", async ({ page, ex, events }) => {
    await standStill(page);
    const live = ex("record-header", "title-live");
    const end = (value) => page.evaluate((v) => globalThis.doddTitle(v), value);
    const button = (name) => live.getByRole("button", { name, exact: true });
    const field = live.getByRole("textbox", { name: "Title" });
    const first = "Verify webhook retry backoff limits";
    await button(first).focus();
    assert.equal(await live.getByRole("heading", { name: first }).count(), 1);
    await page.keyboard.press("Enter");
    await hasFocus(field, "the field");
    await page.keyboard.type("Retry  once\tmore ");
    await page.keyboard.press("Enter");
    assert.equal(await field.getAttribute("aria-busy"), "true");
    await page.keyboard.press("Escape");
    assert.equal(await field.count(), 1, "not while it is being saved");
    await end("Could not save the title: the file is locked");
    await live.getByRole("alert").filter({ hasText: "the file is locked" }).waitFor();
    assert.deepEqual([await focused(field), await field.getAttribute("aria-invalid")], [true, "true"]);
    await ex("section-header", "with-a-link").getByRole("link").focus();
    assert.equal((await events()).length, 1, "leaving the field does not send the same again");
    await field.focus();
    await page.keyboard.press("Enter");
    await end("saved");
    await hasFocus(button("Retry once more"), "the new title");
    assert.deepEqual(await events(), ["rename Retry once more", "rename Retry once more"]);
    await page.keyboard.press("Enter");
    await field.fill("Something else");
    await page.keyboard.press("Escape");
    await hasFocus(button("Retry once more"), "the old title is back");
    await page.keyboard.press("Enter");
    await field.fill(" ");
    await page.keyboard.press("Enter");
    await button("Retry once more").waitFor();
    assert.equal((await events()).length, 2, "a blank title is not sent");
    // Another mission of the same project: the same key, but not the same record.
    await page.keyboard.press("Enter");
    await field.fill("For the first mission");
    await page.evaluate(() => globalThis.doddMission("two"));
    await hasFocus(button("Retry once more"), "the title of the other mission");
    assert.deepEqual((await events()).slice(2), ["rename For the first mission"], "sent for the mission that it was typed for");
    await end("saved");
    assert.equal(await button("Retry once more").count(), 1, "the other mission keeps its own");
    // A save that fails too late says so in a message, not under the title of the other mission.
    await page.evaluate(() => globalThis.doddMission("one"));
    await button("For the first mission").click();
    await field.fill("Too late");
    await page.evaluate(() => globalThis.doddMission("two"));
    await button("Retry once more").waitFor();
    await end("Could not save the title: the file is locked");
    await page.locator("[data-part=toast]").filter({ hasText: "the file is locked" }).waitFor();
    assert.deepEqual([await button("Retry once more").count(), await page.locator('[data-example="title-live"] .dodd-record-header [role=alert]').count()], [1, 0]);
    await button("Retry once more").focus();
    await page.keyboard.press("Enter");
    await field.fill("From the next field");
    await ex("section-header", "with-a-link").getByRole("link").focus();
    await end("saved");
    await button("From the next field").waitFor();
    assert.equal(await focused(ex("section-header", "with-a-link").getByRole("link")), true, "focus stays where it went");
  });

  check("title: its field is as high as its text, also when the window gets narrower", async ({ page, ex }) => {
    const live = ex("record-header", "title-live");
    await live.getByRole("button", { name: "Verify webhook retry backoff limits" }).click();
    const field = live.getByRole("textbox", { name: "Title" });
    await field.fill("Preserve the idempotency key of every payout across retries, also when the bank answers after the cut-off time and the worker has been restarted");
    const [before, whole] = [(await box(field)).height, await field.evaluate((e) => e.scrollHeight <= e.clientHeight)];
    assert.ok(whole && before < 80, `a wide window has room for it in one or two lines: ${before}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(([e, h]) => e.offsetHeight > h + 20 && e.scrollHeight <= e.clientHeight, [await field.elementHandle(), before], { timeout: 5_000 }).catch(async () => assert.fail(JSON.stringify([before, await box(field)])));
    // However long or short the title is, the field stays inside its header and can be typed into.
    for (const [width, text] of [[360, "Preserve the key of every payout ".repeat(12)], [360, "x".repeat(300)], [1920, "x".repeat(300)], [1920, "Preserve the key of every payout ".repeat(12)], [1920, ""], [360, ""]]) {
      await page.setViewportSize({ width, height: 844 });
      await field.fill(text);
      const [inner, outer] = [await box(field), await box(live.locator(".dodd-record-header"))];
      assert.ok(inner.x >= outer.x && inner.right <= outer.right + 0.5 && inner.width >= 150, `${width}px, ${text.length} letters: ${JSON.stringify([inner, outer])}`);
    }
  });

  check("tabs: the arrow keys show another one, what was typed stays, and without a script the first look is right", async ({ page, ex, plain, events }) => {
    const live = ex("local-tabs", "live");
    const tab = (name) => live.getByRole("tab", { name });
    await live.getByRole("textbox", { name: "Note" }).fill("Kept");
    await tab("Summary").focus();
    await page.keyboard.press("ArrowRight");
    await hasFocus(tab("Compare files"), "the next tab");
    assert.deepEqual([await tab("Compare files").getAttribute("aria-selected"), await live.getByRole("textbox").count()], ["true", 0]);
    await page.keyboard.press("Tab");
    await hasFocus(live.getByRole("tabpanel", { name: "Compare files" }), "its panel");
    await tab("Compare files").focus();
    for (const [key, name] of [["ArrowRight", "Summary"], ["ArrowLeft", "Compare files"], ["Home", "Summary"], ["End", "Compare files"]]) {
      await page.keyboard.press(key);
      await hasFocus(tab(name), key);
    }
    await tab("Summary").click();
    assert.equal(await live.getByRole("textbox", { name: "Note" }).inputValue(), "Kept");
    assert.equal((await events()).length, 6);
    assert.equal(await style(tab("Summary"), "borderBottomColor"), rgb("emerald"));
    const still = plain("local-tabs", "two-views");
    assert.deepEqual([await still.getByText("3 files").isVisible(), await still.getByText("The summary").isVisible()], [true, false]);
  });

  for (const [what, options, css] of [["360px", { view: "phone" }, ""], ["360px and text of twice the size", { view: "phone" }, LARGE], ["text of twice the size", {}, LARGE]]) {
    check(`${what}: long titles, 40 references, 200 comments and an empty record stay inside, nothing covers anything`, async ({ page }) => {
      if (css) await page.addStyleTag({ content: css });
      // All in one go: each button goes away with its press.
      await page.getByRole("button", { name: "Show all of them" }).evaluateAll((all) => { for (const button of all) button.click(); });
      await page.waitForFunction(() => document.querySelectorAll('[data-component="side-panel"] .ex-comments > li').length > 400);
      const wrong = await page.evaluate((phone) => {
        const out = [];
        const shown = (e) => e.getClientRects().length && !e.closest("[popover], [data-part=spoken], svg, .dodd-tip");
        for (const root of document.querySelectorAll('[data-component="side-panel"] .dodd-panel, [data-component="record-header"] .dodd-record-header, [data-component="local-tabs"] .dodd-tab-list, [data-component="section-header"] .dodd-section-header')) {
          const r = root.getBoundingClientRect();
          const name = `${root.closest("[data-example]").dataset.example}: `;
          if (r.right > innerWidth + 0.5 || r.x < -0.5) out.push(`${name}wider than the window`);
          if (root.scrollWidth > root.clientWidth + 1) out.push(`${name}scrolls sideways`);
          for (const e of [...root.querySelectorAll("*")].filter(shown)) {
            const b = e.getBoundingClientRect();
            if (b.right > r.right + 0.5 || b.x < r.x - 0.5) out.push(`${name}${e.outerHTML.slice(0, 80)} sticks out sideways`);
            // A checkbox is pressed on its label, and a link in a line of text keeps the height of the line.
            if (phone && e.matches("button, a[href], textarea") && !e.matches("[data-kind=inline]") && (b.height < 43.5 || b.width < 43.5)) out.push(`${name}${e.outerHTML.slice(0, 80)} is ${b.width}x${b.height}`);
          }
          for (const parent of root.querySelectorAll("[data-part=head], [data-part=line], [data-part=facts], [data-part=metrics], [data-part=tools], .dodd-section-header, .dodd-tab-list, .dodd-panel-section")) {
            const boxes = [...parent.children].filter(shown).map((e) => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width && b.height);
            boxes.forEach(([e, a], i) => boxes.slice(i + 1).forEach(([, b]) => {
              if (Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1) out.push(`${name}${e.outerHTML.slice(0, 80)} lies on what follows`);
            }));
          }
        }
        return [...new Set(out)];
      }, options.view === "phone");
      assert.deepEqual(wrong, []);
      // With little height, or very large text, the header and the footer scroll with the rest: something of the record is always in view.
      const room = await page.locator('[data-component="side-panel"] .dodd-panel').evaluateAll((all) => all.flatMap((panel) => {
        const kept = ["header", "footer"].map((part) => panel.querySelector(`:scope > [data-part=${part}]`)).filter((e) => e && getComputedStyle(e).position === "sticky").reduce((sum, e) => sum + e.offsetHeight, 0);
        return getComputedStyle(panel).overflowY === "auto" && kept > panel.clientHeight * 0.61 ? [`${panel.closest("[data-example]").dataset.example}: ${kept} of ${panel.clientHeight}`] : [];
      }));
      assert.deepEqual(room, []);
    }, options);
  }
});
