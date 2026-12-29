// A record of the page kit in a real browser, on its example (app/page-kit-record): beside its list, as a sheet, as a page of the phone and at
// an address of its own; changes, typed text and leaving. Every test has records of its own, because the server keeps what is changed.
import assert from "node:assert/strict";
import { count, expectAccessible, focused, links, rows } from "../lib/list-page.mjs";
import { eventually, keepMine } from "../lib/page.mjs";
import { expectRecord, heading, openRow, panel, query, scrolled, settled, watchWrites, whileFailing } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const URL_ = "/page-kit-record";
const FROM = "/page-kit-record/read";
const show = (ctx, base, state) => ctx.addCookies([{ name: "dodd-example", value: state, url: base }]);
const note = (page) => panel(page).getByRole("textbox", { name: "Note" });
const bar = (page) => panel(page).getByRole("group", { name: "Save changes" });
const asks = (page) => page.getByRole("alertdialog", { name: "Leave without saving?" });
/** Back as somebody presses it. page.goBack() waits for a page that does not come where the way is held. */
const back = (page) => page.evaluate(() => history.back());
const row = (page, id) => rows(page).filter({ hasText: id });

flow("record.open", {}, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: `${URL_}?status=open`, param: "task", name: "Retry failed payouts, part 5", noun: "task", from: FROM, phone });
  await go(`${URL_}?task=T-0004`);
  await panel(page).getByText("Some of this task can't be read").waitFor();
  await panel(page).getByText("Step 30").waitFor();
  const [alert, text] = await panel(page).evaluate((e) => [".dodd-alert", "h2, h3"].map((s) => Math.round(e.querySelector(s).getBoundingClientRect().left)));
  assert.equal(alert, text, "the warning stands in line with the title");
  await expectAccessible(page);
});

flow("record.sheet", { kinds: ["laptop"] }, async ({ page, go }) => {
  await go(URL_);
  const list = page.url();
  const name = "Answer the audit's questions, part 3";
  const opened = await openRow(page, name);
  const at = await panel(page).evaluate((e) => { const b = e.getBoundingClientRect(); return [b.top, innerWidth - b.right, innerHeight - b.bottom]; });
  assert.deepEqual(at, [0, 0, 0], "the sheet stands at the edge of the window, not inside the page");
  assert.equal(await page.locator(".dodd-panel-scrim").evaluate((e) => e.getBoundingClientRect().left), 0, "and what is behind it is all covered");
  await settled(page);
  await page.mouse.click(120, 400);
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.deepEqual([page.url(), await focused(page)], [list, await opened.textContent()], "a press beside it closes it"));
});

flow("record.over", { kinds: ["desktop", "phone"] }, async ({ page, phone, go }) => {
  await go(`${URL_}/over`);
  const before = page.url();
  const open = page.getByRole("button", { name: "Open T-0003" });
  const ways = phone
    ? { "Back in the top bar": () => page.locator(".topbar [data-part='back']").click(), Back: () => page.goBack() }
    : { "the cross": () => panel(page).getByRole("button", { name: "Close panel" }).click(), Escape: () => page.keyboard.press("Escape"), "a press beside it": () => page.mouse.click(300, 500), Back: () => page.goBack() };
  for (const [way, leave] of Object.entries(ways)) {
    await open.press("Enter");
    await heading(page).filter({ hasText: "Check the backup of the ledger" }).waitFor();
    await eventually(async () => assert.equal(await heading(page).evaluate((h) => h === document.activeElement), true, "the record has the focus"));
    assert.equal(query(page).get("task"), "T-0003", "it is in the address");
    assert.equal(await panel(page).getAttribute("role"), phone ? "region" : "dialog", "also in a wide window it lies over the page");
    assert.equal(await open.isVisible(), !phone, "on a phone the record is the page");
    await settled(page);
    await page.mouse.move(0, 0); // the tip of the cross would take the key
    await leave();
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.deepEqual([page.url(), await focused(page)], [before, "Open T-0003"], `${way} leads to the same place`));
  }
});

flow("record.keys", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/projects");
  await go(URL_);
  await openRow(page, "Write the release notes");
  const length = await page.evaluate(() => history.length);
  await links(page).nth(1).focus();
  for (const id of ["T-0003", "T-0004"]) {
    await page.keyboard.press("ArrowDown");
    await eventually(async () => assert.deepEqual([query(page).get("task"), await row(page, id).locator("a").first().evaluate((a) => a === document.activeElement)], [id, true], "the focus stays in the list"));
  }
  await page.keyboard.press("ArrowUp");
  await heading(page).filter({ hasText: "Check the backup of the ledger" }).waitFor();
  assert.equal(await page.evaluate(() => history.length), length, "moving through the records adds nothing to the history");
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  await page.goBack();
  await page.waitForURL("**/projects");
});

// Opened by its address, and the search leaves its row out: nothing was pressed and there is no row, yet Escape must not drop the focus.
flow("record.escape", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go(`${URL_}?q=nothing-says-this&task=T-0009`);
  await note(page).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true, "the focus stays where the browser has it");
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement !== document.body), true, "and goes to the page"));
});

flow("record.window", { kinds: ["desktop"] }, async ({ page, go }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await go(`${URL_}?task=T-0009`);
  await note(page).fill("Half a thought");
  await panel(page).getByText("Step 12", { exact: true }).evaluate((e) => e.scrollIntoView({ block: "center" }));
  for (const width of [1100, 390, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await eventually(async () => {
      assert.equal(await panel(page).getByText("Step 12", { exact: true }).evaluate((e) => { const y = e.getBoundingClientRect().top; return y > 0 && y < innerHeight; }), true, `the place in the record stays at ${width}px`);
      assert.equal(await note(page).inputValue(), "Half a thought");
      assert.equal(await panel(page).evaluate((e) => e.contains(document.activeElement)), true, `the focus stays at ${width}px`);
    });
  }
});

flow("record.room", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go(`${URL_}?task=T-0009`);
  const ends = () => page.evaluate(() => [".dodd-panel", "main"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().bottom)).concat(innerHeight));
  assert.equal(new Set(await ends()).size, 1, "the panel ends with the window");
  await page.locator("main").evaluate((main) => {
    const warning = document.createElement("div");
    warning.style.cssText = "flex: none; height: 90px";
    main.before(warning);
  });
  const [record, main, windowEnd] = await ends();
  assert.deepEqual([record, main], [windowEnd, windowEnd], "also below something that nobody has counted");
});

flow("record.scrolled", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go(URL_);
  const name = "Retry failed payouts, part 5";
  const row = links(page).filter({ hasText: name }).first();
  const y = () => row.evaluate((a) => a.closest(".dodd-row").getBoundingClientRect().top);
  await row.scrollIntoViewIfNeeded();
  const before = await y();
  await openRow(page, name);
  assert.ok(Math.abs((await y()) - before) <= 1, "the open row stays where it was pressed");
  // Whoever scrolls the list meanwhile stays where they went.
  await page.locator(".page-container").evaluate((e) => { e.scrollTop -= 200; });
  const moved = await y();
  await page.mouse.move(0, 0);
  await settled(page);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.ok(Math.abs((await y()) - moved) <= 1, "and the list does not jump back"));
});

flow("record.forward", {}, async ({ page, phone, go }) => {
  await go(URL_);
  const name = "Retry failed payouts, part 5";
  await links(page).filter({ hasText: name }).first().scrollIntoViewIfNeeded();
  const before = await scrolled(page);
  await openRow(page, name);
  for (const way of ["goBack", "goForward", "goBack"]) {
    await page[way]();
    await panel(page).waitFor({ state: way === "goBack" ? "detached" : "visible" });
  }
  await eventually(async () => assert.deepEqual([await focused(page), await scrolled(page)], [name, before], "Back, Forward, Back finds the row where it was"));
  if (phone) return; // the record is the page there, without a link to another
  // By way of the record's own page.
  await openRow(page, name);
  await settled(page);
  const beside = await scrolled(page);
  await panel(page).getByRole("link", { name: "Open full page" }).press("Enter");
  await page.waitForURL(`**${URL_}/T-0029`);
  await page.locator(".dodd-record").waitFor();
  await page.goBack();
  await panel(page).waitFor();
  await eventually(async () => assert.deepEqual(await scrolled(page), beside, "the list beside the record stands where it was"));
});

flow("record.clock-ahead", { kinds: ["desktop"] }, async ({ page, go }) => {
  // The browser's clock is ten minutes ahead of the server's.
  await page.clock.install({ time: Date.now() + 600_000 });
  await go(URL_);
  await openRow(page, "Move the reports to the new layout, part 5");
  let asked = 0;
  page.on("request", (r) => { const url = new URL(r.url()); if (url.pathname === URL_ && url.searchParams.has("_rsc")) asked++; });
  await panel(page).getByRole("button", { name: "Mark as done" }).press("Enter");
  await row(page, "T-0032").filter({ hasText: "Done" }).waitFor();
  await page.getByRole("searchbox", { name: "Search tasks" }).pressSequentially("move the", { delay: 60 });
  await page.waitForTimeout(500);
  assert.equal(asked, 1, "one change is read once, not again with every letter");
});

flow("record.change", {}, async ({ page, phone, go }) => {
  const id = phone ? "T-0010" : "T-0011";
  await go(`${URL_}?status=open&task=${id}`);
  const before = await panel(page).getByRole("button", { name: "Mark as done" }).waitFor().then(() => count(page));
  const total = Number(before.split(" of ")[0]);
  await whileFailing(page, FROM, async () => {
    await panel(page).getByRole("button", { name: "Mark as done" }).press("Enter");
    await panel(page).getByRole("alert").filter({ hasText: "The file is locked" }).waitFor();
    assert.equal(await panel(page).getByRole("button", { name: "Mark as done" }).count(), 1, "a failed change keeps the old status");
  }, { writes: true });
  await panel(page).getByRole("button", { name: "Mark as done" }).press("Enter");
  await panel(page).getByRole("button", { name: "Open again" }).waitFor();
  await eventually(async () => assert.deepEqual([await row(page, id).count(), await count(page)], [0, `${total - 1} of 40`], "the row and the count agree without a reload"));
  assert.match(await panel(page).locator("[data-part=status]").first().textContent(), /Done/);

  // The same record at its own address, and back.
  if (!phone) {
    await settled(page);
    await panel(page).getByRole("link", { name: "Open full page" }).click();
  } else await go(`${URL_}/${id}`);
  await page.waitForURL(`**${URL_}/${id}`);
  await panel(page).getByRole("button", { name: "Open again" }).press("Enter");
  await panel(page).getByRole("button", { name: "Mark as done" }).waitFor();
  assert.match(await panel(page).locator("[data-part=status]").first().textContent(), /To do/);
  if (phone) return;
  await page.goBack();
  await panel(page).getByRole("button", { name: "Mark as done" }).waitFor();
  await eventually(async () => assert.deepEqual([await row(page, id).count(), await count(page)], [1, before], "the list knows it, too"));
});

flow("record.after-change", { kinds: ["desktop"] }, async ({ page, go }) => {
  // The page itself answers late. Next drops such an answer when the address changes, and the record's own is there long before.
  await page.route((url) => url.pathname === URL_ && url.searchParams.has("_rsc"), async (route) => {
    await new Promise((done) => setTimeout(done, 800));
    await route.continue().catch(() => {}); // dropped
  });
  const next = async (row) => { await row.focus(); await page.keyboard.press("ArrowDown"); };
  for (const [name, id, move] of [["Write the release notes, part 4", "T-0023", next], ["Move the reports to the new layout, part 4", "T-0025", () => back(page)]]) {
    await go(`${URL_}?status=open`);
    const total = Number((await count(page)).split(" of ")[0]);
    const opened = await openRow(page, name);
    await panel(page).getByRole("button", { name: "Mark as done" }).press("Enter");
    await panel(page).getByRole("button", { name: "Open again" }).waitFor();
    await move(opened);
    await page.waitForURL((url) => url.searchParams.get("task") !== id);
    await eventually(async () => assert.deepEqual([await row(page, id).count(), await count(page)], [0, `${total - 1} of 40`], `${id}: the row and the count are new also for somebody who moved on`));
  }
});

flow("record.two-changes", { kinds: ["desktop"] }, async ({ page, ctx, base, go }) => {
  const [id, name] = ["T-0024", "Check the backup of the ledger, part 4"];
  const reading = () => page.locator("[data-reading]").getAttribute("data-reading");
  const held = async () => (await (await page.request.get(`${base}${FROM}?held`)).json()).held;
  const letGo = () => page.request.delete(`${base}${FROM}`);
  await go(URL_);
  const opened = await openRow(page, name);
  // The rows of the first reading come after the second change, which they don't know. The second reading never comes: Next drops it when
  // the address changes. Each step waits for the one before it. Were the second change faster than the first reading, "Done" would never show:
  // the rows would know both changes, or Next would go on to the second reading without drawing the first.
  await show(ctx, base, "held-list");
  const before = await reading();
  let asked = 0;
  let isAsked;
  const second = new Promise((done) => { isAsked = done; });
  let end;
  const never = new Promise((done) => { end = done; });
  await page.route((url) => url.pathname === URL_ && url.searchParams.has("_rsc"), async (route) => {
    if (++asked === 2) {
      isAsked();
      await never;
    }
    await route.continue().catch(() => {}); // dropped
  });
  try {
    await panel(page).getByRole("button", { name: "Mark as done" }).press("Enter");
    await eventually(async () => {
      assert.notEqual(await reading(), before, "the page of the first reading is drawn");
      assert.equal(await held(), 1, "and its rows are read, before the second change");
    });
    await panel(page).getByRole("button", { name: "Open again" }).press("Enter");
    await panel(page).getByRole("button", { name: "Mark as done" }).waitFor();
    await second;
    await ctx.clearCookies();
    await letGo();
    await row(page, id).filter({ hasText: "Done" }).waitFor();
    await opened.focus();
    await page.keyboard.press("ArrowDown");
    await row(page, id).filter({ hasText: "To do" }).waitFor();
  } finally {
    end();
    await letGo();
  }
});

flow("record.elsewhere", { kinds: ["desktop"] }, async ({ page, base, go }) => {
  const id = "T-0027";
  const elsewhere = (change) => page.request.post(`${base}${FROM}`, { data: { id, ...change } });
  const save = bar(page).getByRole("button", { name: /Save|Retry/ });
  await go(`${URL_}?task=${id}`);
  // The list is read again after a refused save, and the record with it: that could find the task again before Retry is pressed. So the list waits.
  let listMayCome;
  const pressed = new Promise((done) => { listMayCome = done; });
  await page.route((url) => url.pathname === URL_ && url.searchParams.has("_rsc"), async (route) => {
    await pressed;
    await route.continue().catch(() => {}); // dropped
  });
  await note(page).fill("Mine");
  await elsewhere({ note: "From another window" });
  // Nothing has read the record since: only the save itself can find out.
  await save.press("Enter");
  await bar(page).getByText("The note is now “From another window”").waitFor();
  assert.equal(await panel(page).evaluate((e) => e.scrollTop), 0, "the field is still in view");
  assert.equal((await (await page.request.get(`${base}${FROM}?id=${id}`)).json()).note, "From another window", "nothing was replaced unseen");
  assert.equal(await note(page).inputValue(), "Mine");
  assert.equal(await save.count(), 0, "it can't be saved before it was looked at");
  assert.deepEqual(await bar(page).getByRole("button").allTextContents(), ["Discard mine", "Keep mine"]);
  await keepMine(bar(page));
  await bar(page).getByText("Saving replaces the note “From another window”").waitFor();

  // Gone meanwhile: what was typed is still there, and the panel says what happened.
  await elsewhere({ gone: true });
  const refused = page.waitForResponse((r) => r.request().method() !== "GET" && new URL(r.url()).pathname === FROM);
  await save.press("Enter");
  assert.equal((await refused).ok(), false); // reading alone can also find out: the task comes back only after the save had its answer
  const lost = panel(page).locator(".dodd-alert").filter({ hasText: "This task is not there any more" }); // its role is on the words alone, without the button
  await lost.waitFor();
  assert.equal(await note(page).inputValue(), "Mine");
  await elsewhere({ gone: false });
  await lost.getByRole("button", { name: "Retry", exact: true }).press("Enter"); // the one of the Save bar would save
  await lost.waitFor({ state: "detached" });
  listMayCome();
  await bar(page).getByText("Could not save: The task is gone").waitFor(); // it is no longer busy with the save before
  await save.press("Enter");
  await bar(page).getByText("Saved", { exact: true }).waitFor();
});

flow("record.late", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go(URL_);
  const late = async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    await new Promise((done) => setTimeout(done, 500));
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"The file is locked"}' });
  };
  await page.route((url) => url.pathname === FROM, late);
  const onward = async (row) => { await row.focus(); await page.keyboard.press("ArrowDown"); };
  const said = (text) => page.locator(".dodd-toasts").getByText(text).waitFor();
  const first = "Move the reports to the new layout, part 3";
  const one = await openRow(page, first);
  await panel(page).getByRole("button", { name: "Mark as done" }).press("Enter");
  await onward(one);
  await said(`“${first}” was not changed: The file is locked`);
  const second = "Answer the audit's questions, part 3";
  await heading(page).getByRole("button", { name: second }).press("Enter");
  await panel(page).getByRole("textbox", { name: "Title" }).fill("Another title");
  await page.keyboard.press("Enter");
  await onward(links(page).filter({ hasText: second }));
  await said(`Could not save the title of “${second}”: The file is locked`);
});

flow("record.look", { kinds: ["desktop"] }, async ({ page, go }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await go(`${URL_}/T-0009`);
  await panel(page).getByText("Step 1", { exact: true }).waitFor();
  const at = await page.evaluate(() => {
    const [main, header, frame, first] = ["main", ".dodd-panel > [data-part=header]", ".dodd-record-header > [data-part=frame]", ".dodd-panel-section"].map((s) => document.querySelector(s));
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.background = "var(--dodd-color-sidebar)";
    const side = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const [a, b] = [main, header].map((e) => e.getBoundingClientRect());
    return {
      ground: getComputedStyle(frame).backgroundColor === side, wide: [b.left - a.left, a.left + main.clientWidth - b.right], line: getComputedStyle(frame).borderBottomWidth,
      second: getComputedStyle(first).borderTopWidth, field: Math.max(...[...document.querySelectorAll(".dodd-record .dodd-field")].map((e) => e.offsetWidth)),
    };
  });
  assert.deepEqual(at, { ground: true, wide: [0, 0], line: "1px", second: "0px", field: 760 }, "the header is a band over the whole page (frame 0054), and the fields are no wider than 760px");
});

flow("record.draft", {}, async ({ page, base, phone, go }) => {
  const [id, name] = phone ? ["T-0016", "Write the release notes, part 3"] : ["T-0017", "Check the backup of the ledger, part 3"];
  await go(URL_);
  const list = page.url();
  await openRow(page, name);
  await note(page).fill("please refuse this");
  await bar(page).getByText("1 unsaved change: note").waitFor();
  const save = bar(page).getByRole("button", { name: /Save|Retry/ });
  if (phone) {
    const gap = await page.evaluate(() => document.querySelector(".dodd-phone-tabs").getBoundingClientRect().top - document.querySelector(".dodd-panel > [data-part=footer]").getBoundingClientRect().bottom);
    assert.ok(Math.abs(gap) <= 1, `the bar stands on the tab bar, not ${gap}px from it`);
    const middles = await page.evaluate(() => [".topbar [data-part=back]", ".topbar h1"].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.top + b.height / 2; }));
    assert.ok(Math.abs(middles[0] - middles[1]) <= 1, `Back and the title stand at one height: ${middles}`);
  }
  await save.press("Enter");
  await bar(page).getByText("Could not save: The file is locked").waitFor();
  assert.equal(await note(page).inputValue(), "please refuse this", "what was typed stays");

  // Leaving asks: Back, a link and another record.
  await save.focus();
  await back(page);
  await asks(page).getByText(`Not saved: note of “${name}”.`).waitFor();
  assert.equal(await focused(page), "Keep editing", "a stray Enter throws nothing away");
  const drawn = await asks(page).evaluate((d) => [d.matches("dialog:modal"), getComputedStyle(d.querySelector("[data-part=title]")).fontFamily === getComputedStyle(document.querySelector("h1")).fontFamily]);
  assert.deepEqual(drawn, [true, true], "over everything, its title in the font of the headings");
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await asks(page).waitFor({ state: "detached" });
  assert.deepEqual([query(page).get("task"), await note(page).inputValue()], [id, "please refuse this"]);
  assert.ok(await save.evaluate((b) => b === document.activeElement), "the focus is back on what had it");
  await page.locator(phone ? ".dodd-phone-tabs a" : ".app nav a[href='/projects']").first().click();
  await asks(page).getByRole("button", { name: "Keep editing" }).click();
  await asks(page).waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).pathname, URL_);

  if (!phone) {
    await row(page, id).locator("a").first().click();
    assert.equal(await asks(page).count(), 0, "a press on the open row changes nothing");
    await links(page).nth(1).click();
    await asks(page).getByRole("button", { name: "Keep editing" }).click();
    await links(page).nth(1).focus();
    await page.keyboard.press("ArrowDown");
    await asks(page).getByRole("button", { name: "Keep editing" }).click();
    // A way out that comes with a toast: "Open" of the captured note.
    await page.route("**/api/inbox", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"id":"x","title":"A thought"}' }));
    await page.getByRole("button", { name: "Capture" }).click();
    await page.locator("#capture-text").fill("A thought");
    await page.locator("#capture-text").press("Control+Enter");
    await page.locator("[data-part=toast]").getByRole("button", { name: "Open", exact: true }).press("Enter");
    await asks(page).getByRole("button", { name: "Keep editing" }).click();
    await asks(page).waitFor({ state: "detached" });
    const [closing] = await Promise.all([page.waitForEvent("dialog"), page.close({ runBeforeUnload: true })]);
    assert.equal(closing.type(), "beforeunload", "closing the window asks, too");
    await closing.dismiss();
    assert.deepEqual([new URL(page.url()).pathname, query(page).get("task"), await note(page).inputValue()], [URL_, id, "please refuse this"]);
  }

  // Changed elsewhere meanwhile: named, and only replaced on purpose.
  // The other window writes only once the save is sent. A reading of the page, such as the one after Capture, would else say it before the press.
  let sent = false;
  await page.route((url) => url.pathname === FROM, async (route) => {
    if (!sent && route.request().method() === "POST") {
      sent = true;
      await page.request.post(`${base}${FROM}`, { data: { id, note: "From another window" } });
    }
    await route.continue().catch(() => {}); // dropped
  });
  await save.press("Enter");
  await bar(page).getByText("The note is now “From another window”").waitFor();
  await keepMine(bar(page));
  await note(page).fill("Mine after all");
  await bar(page).getByText("Saving replaces the note “From another window”").waitFor();
  await bar(page).getByRole("button", { name: "Save" }).press("Enter");
  await bar(page).getByText("Saved", { exact: true }).waitFor();
  assert.equal(await note(page).inputValue(), "Mine after all");

  // Nothing is left to ask about.
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  await openRow(page, name);
  await eventually(async () => assert.equal(await note(page).inputValue(), "Mine after all"));
  await note(page).fill("Dropped");
  await back(page);
  await asks(page).getByRole("button", { name: "Discard changes" }).click();
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), list, "one step back, not two");
});

flow("record.rename", { kinds: ["desktop"] }, async ({ page, base, go }) => {
  await go(URL_);
  await openRow(page, "Remove the old importer, part 3");
  const field = panel(page).getByRole("textbox", { name: "Title" });
  const edit = async (from, to) => {
    await heading(page).getByRole("button", { name: from }).press("Enter");
    await field.fill(to);
  };
  // An emptied title is not sent: the old one is back.
  const writes = watchWrites(page);
  await edit("Remove the old importer, part 3", "   ");
  await field.press("Enter");
  await heading(page).getByRole("button", { name: "Remove the old importer, part 3" }).waitFor();
  assert.deepEqual(writes(), []);
  await edit("Remove the old importer, part 3", "please refuse");
  await field.press("Enter");
  await panel(page).getByText("Could not save the title: The file is locked").waitFor();
  assert.equal(await field.inputValue(), "please refuse");
  // Typed on after the failure, it is still not saved: Back asks, and only Enter sends it.
  await field.fill("Remove the importer");
  await page.evaluate(() => history.back());
  await asks(page).getByRole("button", { name: "Keep editing" }).click();
  await asks(page).waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "Remove the importer");
  await field.press("Enter");
  await heading(page).getByRole("button", { name: "Remove the importer" }).waitFor();
  await page.goBack();
  await row(page, "T-0021").filter({ hasText: "Remove the importer" }).waitFor();
  // Renamed elsewhere while somebody types: nothing is replaced unseen, and what was typed stays.
  const elsewhere = (change) => page.request.post(`${base}${FROM}`, { data: { id: "T-0021", ...change } });
  await openRow(page, "Remove the importer");
  await edit("Remove the importer", "Mine");
  await elsewhere({ title: "From another window" });
  await settled(page);
  await panel(page).getByRole("button", { name: "Mark as done" }).evaluate((e) => e.click()); // the focus stays in the field
  await row(page, "T-0021").filter({ hasText: "From another window" }).waitFor();
  assert.equal(await field.inputValue(), "Mine");
  await field.press("Enter");
  await panel(page).getByText("The title is now “From another window”. Press Enter again to replace it.").waitFor();
  assert.deepEqual([await field.inputValue(), await field.evaluate((e) => e === document.activeElement)], ["Mine", true]);
  // While it is on its way: a change before the press could be read, and shown, before it.
  let once = 0;
  await page.route(`**${FROM}*`, async (route) => {
    if (route.request().method() === "POST" && !once++) await elsewhere({ title: "Once more from there" });
    await route.continue();
  });
  await field.press("Enter");
  await panel(page).getByText("The title is now “Once more from there”. Press Enter again to replace it.").waitFor();
  await field.press("Enter");
  await row(page, "T-0021").filter({ hasText: "Mine" }).waitFor();
  // An agent's task keeps its title.
  await openRow(page, "Write the release notes");
  await panel(page).getByText("Step 1", { exact: true }).waitFor();
  assert.equal(await heading(page).getByRole("button").count(), 0);
});

flow("record.page", {}, async ({ page, ctx, base, phone, go }) => {
  await go(`${URL_}/T-0013`);
  await heading(page).filter({ hasText: "Compare two ways to store receipts" }).waitFor();
  assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1, "the record's title is the title of the page");
  if (phone) assert.equal(await page.locator(".topbar [data-part='back']").isVisible(), true);
  else assert.deepEqual((await page.locator(".dodd-trail li").allTextContents()).map((t) => t.slice(0, 11)), ["Records", "ATLAS", "Compare two"]);
  await expectAccessible(page);
  await go(`${URL_}/gone%20for%20good`);
  await page.getByText("No task called “gone for good”").waitFor();
  assert.equal(await page.getByRole("link", { name: "All tasks" }).locator("svg").count(), 0, "it does not open anything larger");
  await page.getByRole("link", { name: "All tasks" }).click();
  await page.waitForURL(`**${URL_}`);
  await show(ctx, base, "failed");
  await go(`${URL_}/T-0013`);
  await panel(page).getByRole("alert").filter({ hasText: "This task can't be read" }).waitFor();
  await show(ctx, base, "ready");
  await panel(page).getByRole("button", { name: "Retry" }).press("Enter");
  await heading(page).filter({ hasText: "Compare two ways" }).waitFor();
});

flow("record.first-load", {}, async ({ page, ctx, base }) => {
  // The record comes when the test lets it go, however late a busy machine looks at the page.
  await show(ctx, base, "held");
  const letGo = () => page.request.delete(`${base}${FROM}`);
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  // The middle of the title's words.
  const title = () => heading(page).locator("[data-part=name]").evaluate((e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; });
  try {
    for (const address of [`${URL_}?task=T-0003`, `${URL_}/T-0003`]) {
      await page.goto(address, { waitUntil: "commit" });
      await panel(page).locator(".dodd-skeleton").waitFor();
      const before = address.includes("?") ? await eventually(async () => { assert.match(await heading(page).textContent(), /Check the backup/); return title(); }) : null;
      await eventually(async () => {
        await letGo();
        assert.ok(await panel(page).getByText("Step 1", { exact: true }).isVisible(), "the record is there");
      });
      if (before !== null) {
        const after = await title();
        assert.ok(Math.abs(after - before) <= 1, `a title that can be renamed stays where it was: ${before}, then ${after}`);
      }
      await page.waitForTimeout(300); // the browser tells of a shift a moment after it
      const shift = await page.evaluate(() => globalThis.shift);
      assert.ok(shift < 0.05, `${address}: layout shift ${shift}`);
    }
  } finally {
    await letGo();
  }
});

flow("record.tabs", { kinds: ["desktop"] }, async ({ page, go }) => {
  // The tabs under the top bar replace their entry: three tabs, one Back, the page before.
  const tab = async (strip, name, address) => {
    await page.getByRole("navigation", { name: `${strip} pages` }).getByRole("link", { name }).click();
    await page.waitForURL((url) => url.pathname + url.search === address);
  };
  await go("/tasks");
  await go("/review");
  await tab("Review", /History/, "/review?tab=history");
  await tab("Review", /Waiting/, "/review");
  await tab("Review", /History/, "/review?tab=history");
  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/tasks");
  assert.deepEqual(await scrolled(page), [0, 0]);

  // From a list that was scrolled the next tab opens at its top, and so does the first one when its tab is pressed again.
  await go("/tasks");
  await links(page).last().scrollIntoViewIfNeeded();
  for (const [name, address] of [[/Missions/, "/missions"], [/Tasks/, "/tasks"]]) {
    await tab("Work", name, address);
    await links(page).first().waitFor();
    await eventually(async () => assert.ok((await scrolled(page)).every((top) => top < 50), address));
  }

  // A record that is open beside its list: the tab takes its entry, and Back leads to the list without it.
  await links(page).first().press("Enter");
  await panel(page).waitFor();
  assert.ok(query(page).get("task"));
  await tab("Work", /Missions/, "/missions");
  await page.goBack();
  await page.waitForURL((url) => url.pathname + url.search === "/tasks");
  await panel(page).waitFor({ state: "detached" });
});
