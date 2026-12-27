// The pages that packs bring (/packs/<pack>/<page>, frame 0065), over a workspace of its own with made-up packs. What the document of a pack
// may do is the point here: it runs nothing, asks no address and sends nothing, and it is as high as what is in it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { damageSnapshot, DIGEST, STATES, writeFolders, writeLetters, writePackPages, writeSnapshot } from "../fixtures/pack-pages.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, focused, links, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { heading, openRow, panel, query } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-pages-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writePackPages(ws);
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0" } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (page) => `${dashboard.base}/packs/${page}`;
const frame = (page) => page.locator(".dodd-document-frame iframe");
const inside = (page) => page.frameLocator(".dodd-document-frame iframe");
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** Every request that is no reading of the dashboard fails the test. `other`: a website whose requests the test counts itself. */
async function onlyReads(page, other = null) {
  const wrong = [];
  page.on("request", (r) => { if (other && r.method() === "GET" && r.url().startsWith(`${other}/`)) return; if (!["GET", "HEAD"].includes(r.method()) || (/^https?:/.test(r.url()) && new URL(r.url()).origin !== dashboard.base)) wrong.push(`${r.method()} ${r.url()}`); });
  return wrong;
}
const high = (page, name) => rows(page).filter({ has: page.getByRole("link", { name, exact: true }) }).evaluate((row) => Math.round(row.getBoundingClientRect().height));
/** The states in a row, those whose words take more than one line, and the pairs of things in its cells that lie over each other. */
const marks = (page, name) => rows(page).filter({ has: page.getByRole("link", { name, exact: true }) }).evaluate((row) => {
  const things = [...row.querySelectorAll("[data-part='cell'] > *")].map((e) => {
    const words = document.createRange();
    words.selectNodeContents(e);
    return { text: e.textContent, box: words.getBoundingClientRect(), state: Boolean(e.closest("[data-part='cell']:first-child")) };
  });
  const over = things.flatMap((a, i) => things.slice(i + 1).filter((b) => a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1).map((b) => `${a.text} / ${b.text}`));
  const states = things.filter((t) => t.state);
  return { states: states.map((t) => t.text), broken: states.filter((t) => t.box.height > 24).map((t) => t.text), over };
});
/** The height of the frame, and whether anything in it is left over. */
const fits = (page) => frame(page).evaluate((f) => { const e = f.contentDocument.documentElement; return { height: Math.round(f.getBoundingClientRect().height), over: e.scrollHeight - e.clientHeight }; });
const settledAt = (page, says) => eventually(async () => { const at = await fits(page); assert.ok(says(at), JSON.stringify(at)); return at; });

flow("packs.page", { server: "empty" }, async ({ page, phone, go }) => {
  const wrong = await onlyReads(page);
  await go(url("fx-mail/today"));
  await inside(page).getByRole("heading", { name: "Three letters since yesterday" }).waitFor();
  assert.equal(await page.title(), "Mail today · Mail · System · Dodd");
  if (!phone) {
    const trail = page.locator(".topbar").getByRole("navigation");
    assert.deepEqual(await trail.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href")])), [["System", "/system"], ["Mail", "/system?tab=versions&pack=fx-mail"]]);
  }
  await page.getByText("What arrived since yesterday, and what asks for an answer.").waitFor();
  const tabs = page.getByRole("navigation", { name: "Mail: pages" });
  assert.deepEqual(await tabs.getByRole("link").allTextContents(), ["Mail today", "All letters", "Letters and calls", "Calls"]);
  assert.equal(await tabs.locator("[aria-current='page']").textContent(), "Mail today");
  assert.match(await page.locator(".dodd-document-frame > header").innerText(), /Mail · snapshot from\s+5 min ago/);
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main" });
  await tabs.getByRole("link", { name: "All letters" }).press("Enter");
  await page.waitForURL(url("fx-mail/letters"));
  await page.locator("main").getByText("Two books are due").first().waitFor();
  await eventually(async () => assert.equal(await page.title(), "All letters · Mail · System · Dodd"));
  assert.equal(await tabs.getByRole("link", { name: "All letters" }).evaluate((e) => e === document.activeElement), true, "the focus stays on the tab");
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });

  await go(url("fx-one/board"));
  await page.getByText("One page has not written this page yet. It shows here as soon as the pack does.").waitFor();
  assert.equal(await page.getByRole("navigation", { name: /: pages$/ }).count(), 0, "one page needs no tabs");
  await expectAccessible(page);
  assert.deepEqual(wrong, []);
});

flow("packs.states", desktop, async ({ page, go }) => {
  try {
    damageSnapshot(ws);
    await go(url("fx-mail/today"));
    const alert = page.locator(".dodd-alert").filter({ hasText: "Mail today can't be read" });
    await alert.waitFor();
    assert.equal(await page.getByText("has not written this page yet").count(), 0, "a damaged one is not a missing one");
    await alert.getByText("Details", { exact: true }).click();
    await alert.getByText("The file with it is damaged.").waitFor();
    await expectAccessible(page);
    writeSnapshot(ws, DIGEST);
    await alert.getByRole("button", { name: "Retry" }).press("Enter");
    await inside(page).getByText("The invoice for December").waitFor();
    await alert.waitFor({ state: "detached" });

    // It was read, and then it can't be: what was there stays, and the page says that it is from before.
    damageSnapshot(ws);
    await button(page, "Reload").press("Enter");
    await page.getByText("Mail today can't be read now. This is from before.").waitFor();
    await inside(page).getByText("The invoice for December").waitFor();
  } finally {
    writeSnapshot(ws, DIGEST);
  }

  // A source that fails, one that no module has, and none at all are three different things.
  await go(url("fx-mail/letters"));
  const torn = page.locator(".dodd-source-says .dodd-alert");
  await torn.getByText("Parcels can't be read, so its records are missing here. Retry, or wait until it is fetched again.").waitFor();
  assert.equal(await page.getByText("Nothing waiting.").count(), 0, "one that can't be read is not empty");
  assert.equal(await page.getByText("Two books are due").first().isVisible(), true, "the other source stays");
  await torn.getByText("Details", { exact: true }).click();
  await torn.getByText(/not valid JSON/).waitFor();
  await expectAccessible(page);
  // Another pack here is off, and could have it. The page says so in its own words, and leads to where packs are turned on.
  const missing = page.locator(".dodd-pack-page > .dodd-alert");
  for (const [at, words] of [["half", "Some of this page is missing. It may be in a pack that doesn't run."], ["none", "Nothing to show. What belongs on this page may be in a pack that doesn't run."]]) {
    await go(url(`fx-mail/${at}`));
    await missing.getByText(words).waitFor();
    assert.equal(await page.getByText("Two books are due").first().isVisible(), at === "half", "the other sources stay");
    assert.doesNotMatch(await page.locator("main").innerText(), /fx-|\bmodule\b/, "no id and no word from inside");
    assert.equal(await missing.getByRole("button", { name: "Retry" }).count(), 0, "a retry can't help");
    await expectAccessible(page);
    await missing.getByText("Details", { exact: true }).click();
    await missing.getByText("fx-calls").waitFor();
    await missing.getByText(/It may be in a pack that doesn't run: fx-away\.$/).waitFor();
    await missing.getByRole("link", { name: "Look in Versions and updates" }).press("Enter");
    await page.waitForURL((u) => u.pathname === "/system" && u.search === "?tab=versions");
  }
  // While the file of another module can't be used, nobody knows whether it has the source.
  const more = path.join(ws, "packs/fx-mail/modules/fx-more");
  fs.mkdirSync(more);
  fs.writeFileSync(path.join(more, "dodd.module.yaml"), "name: fx-more\ncontributes: { inbound: [\n");
  const unread = page.locator(".dodd-alert").filter({ hasText: "What belongs on this page can't be read." });
  try {
    // The dashboard looks at its modules again after two seconds.
    await eventually(async () => { await go(url("fx-mail/none")); await unread.waitFor({ timeout: 1500 }); }, { timeout: 15_000 });
    assert.equal(await page.getByText(/Nothing to show|not installed/).count(), 0);
    await unread.getByRole("link", { name: "Look in Versions and updates" }).waitFor();
    await unread.getByText("Details", { exact: true }).click();
    await unread.getByText(/^Whether a module here has it is not known/).waitFor();
    await expectAccessible(page);
  } finally {
    fs.rmSync(more, { recursive: true });
  }
  await eventually(async () => { await unread.getByRole("button", { name: "Retry" }).press("Enter", { timeout: 1000 }).catch(() => {}); await page.getByText("Nothing to show").waitFor({ timeout: 1500 }); }, { timeout: 15_000 });
  assert.equal(await page.evaluate(() => document.activeElement === document.body), false, "the button is gone, the focus is not");
});

flow("packs.rows", { server: "empty" }, async ({ page, phone, go }) => {
  const wrong = await onlyReads(page);
  writeFolders(ws);
  try {
    await go(url("fx-mail/letters"));
    assert.deepEqual(await expectCount(page), [700, 700]);
    assert.equal(await rows(page).count(), 50);
    const list = page.locator(".dodd-page > [data-part='list']");
    await list.getByText(/· all projects/).waitFor();
    await list.getByText("Nothing waiting.").waitFor(); // the other source was read, and has none
    await list.getByRole("button", { name: "Show 50 more" }).waitFor();
    assert.equal(await page.locator("main table").count(), 0, "the same rows as in the other lists");
    const waiting = await list.locator(".dodd-source-mark").filter({ hasText: /^Waiting$/ }).evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().height)));
    assert.ok(waiting.length > 1 && new Set(waiting).size === 1, `the word stays whole beside a long name, too: ${waiting}`);
    await expectNotClipped(page);
    await expectAccessible(page);

    if (!phone) {
      // From the search through all rows and out of the list: one stop for a row, and a link in it is none.
      await list.getByRole("searchbox").focus();
      let steps = 0;
      const seen = new Set();
      while (steps < 80 && (await list.evaluate((e) => e.contains(document.activeElement)))) {
        await page.keyboard.press("Tab");
        steps++;
        seen.add(await focused(page));
      }
      assert.ok(steps < 80, "Tab leaves the list");
      // The button has the words of its busy state in it, too.
      assert.ok(seen.has("branch-1") && [...seen].some((name) => name.startsWith("Show 50 more")), `it came by the first row and the button for more: ${[...seen].slice(0, 6)} … ${[...seen].slice(-3)}`);
    }

    // Its record: beside the list, or the whole window of a phone. Escape and Back close it, on the row that opened it.
    const url0 = page.url();
    for (const leave of [phone ? null : () => page.keyboard.press("Escape"), () => page.goBack()].filter(Boolean)) {
      await openRow(page, "branch-15");
      assert.equal(query(page).get("row"), "fx-letters:folder-14");
      await panel(page).getByText("C:/made-up/a-folder-with-a-long-name/project-0/branch-15").waitFor(); // the row has its end only
      assert.equal(await panel(page).getByRole("link", { name: "#15" }).getAttribute("href"), "https://example.invalid/pull/15", "the link of the row, where the keys reach it");
      if (phone) assert.equal(await rows(page).first().isVisible(), false, "the record is the page");
      else assert.equal(await page.locator(".dodd-row[data-selected]").count(), 1, "its row is marked");
      await expectNotClipped(page);
      await expectAccessible(page);
      if (phone) await expectTargets(page, { scope: ".dodd-panel" });
      await page.mouse.move(0, 0);
      await leave();
      await panel(page).waitFor({ state: "detached" });
      await eventually(async () => assert.deepEqual([page.url(), await focused(page)], [url0, "branch-15"]));
    }

    // The search and the source's own filter are in the address, and find in all 700.
    await list.getByRole("searchbox").fill("branch-70");
    await eventually(async () => { assert.deepEqual(await expectCount(page), [2, 700]); assert.deepEqual((await links(page).allTextContents()).sort(), ["branch-70", "branch-700"]); });
    assert.equal(await list.getByText(/all projects/).count(), 0, "a part of them is not all");
    await go(url("fx-mail/letters?tab=fx-letters&filter=answer"));
    assert.deepEqual(await expectCount(page), [70, 700]);
    await go(url("fx-mail/letters?q=nothing-like-it"));
    await list.getByText(/No records match these filters/).waitFor();
    assert.equal(await rows(page).count(), 0);

    for (const width of phone ? [390, 360] : [1920, 1440, 1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      for (const at of ["", "?row=fx-letters:folder-7"]) {
        await go(url(`fx-mail/letters${at}`));
        await (at ? heading(page) : links(page).first()).waitFor();
        await expectNotClipped(page);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing scrolls sideways at ${width}px${at}`);
        if (!at) assert.deepEqual(await marks(page, "branch-22"), { states: STATES, broken: [], over: [] }, `many states of one record at ${width}px`);
        // Two states have their column's one line as before, so such a row is as high as its neighbours.
        if (!at && width >= 1440) assert.equal(await high(page, "branch-29"), await high(page, "branch-15"), `two states at ${width}px`);
      }
      // A link of several lines has its room for a finger outside its words, which stay under the name of their fact.
      const link = await panel(page).getByRole("link", { name: /^The pull request whose name/ }).evaluate((a) => {
        const words = document.createRange();
        words.selectNodeContents(a.querySelector("[data-part='label']"));
        const [box, dt] = [words.getBoundingClientRect(), a.closest("dd").parentElement.querySelector("dt")];
        return { lines: new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size, under: box.top - dt.getBoundingClientRect().bottom, inside: a.closest("dd").getBoundingClientRect().bottom - box.bottom };
      });
      if (phone) assert.ok(link.lines > 1, JSON.stringify(link));
      assert.ok(link.under > -1 && link.inside > -1, `at ${width}px: ${JSON.stringify(link)}`);
      if (phone) await expectTargets(page, { scope: ".dodd-panel" });
    }
    assert.deepEqual(wrong, []);
  } finally {
    writeLetters(ws);
  }
});

flow("packs.jobs", desktop, async ({ page, go }) => {
  // The same list under the jobs: each list has its own rows, record and keys.
  await go(`${dashboard.base}/system`);
  const bills = page.locator(".dodd-jobs-health");
  await bills.getByText("The bill for water").waitFor();
  assert.equal(await bills.getByRole("searchbox").count(), 0, "the search is the jobs' own");
  // j in what stands around these rows is no step in the jobs.
  await bills.locator("[data-part='list']").first().evaluate((e) => { e.tabIndex = -1; e.focus(); });
  await page.keyboard.press("j");
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".dodd-jobs-health") !== null), true, "the focus stays with this list");
  await bills.getByRole("link", { name: "The bill for water" }).press("Enter");
  await heading(page).filter({ hasText: "The bill for water" }).waitFor();
  await eventually(async () => assert.equal(await heading(page).evaluate((h) => h === document.activeElement), true, "the record has the focus"));
  await page.keyboard.press("j");
  await heading(page).filter({ hasText: "The bill for light" }).waitFor();
  assert.deepEqual([query(page).get("row"), query(page).get("job")], ["fx-bills:bill-2", null], "j goes on in the list of the record");
  await expectNotClipped(page);
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), "The bill for light"));
});

flow("packs.missing", { server: "empty" }, async ({ page, phone, go }) => {
  for (const at of ["fx-mail/never", "never/today", "core/today"]) {
    assert.equal((await go(url(at))).status(), 404, at);
    await page.getByText(/^There is no page “(never|today)” in a pack “(fx-mail|never|core)”/).waitFor();
  }
  assert.match(await page.title(), /^Pack page not found/);
  await expectNotClipped(page);
  await expectAccessible(page);
  await go(url("fx-mail/never"));
  await page.locator("main").getByRole("link", { name: "Look in Versions and updates" }).press("Enter");
  await page.waitForURL((u) => u.search === "?tab=versions&pack=fx-mail");
  await heading(page).filter({ hasText: "Mail" }).waitFor();
  await panel(page).getByText("This pack also has a card for Overview (Letters today). Overview shows no cards of packs.").waitFor();

  await go(url("fx-mail/none"));
  await page.getByText("Nothing to show.").waitFor();
  if (phone) await expectTargets(page, { scope: "main" });

  // Off: its page says so, and is no 404.
  assert.equal((await go(url("fx-away/list"))).status(), 200);
  await page.getByText("This pack is turned off.").waitFor();
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });

  // While the settings can't be read, nobody knows whether there is such a page.
  const file = path.join(ws, "dodd.config.yaml");
  const good = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, "moduleRoots: 5\n");
  try {
    // The dashboard looks at its settings again after two seconds.
    await eventually(async () => {
      assert.equal((await go(url("fx-mail/today"))).status(), 200);
      await page.getByText("This pack can't be read").waitFor({ timeout: 1500 });
    }, { timeout: 15_000 });
    assert.equal(await page.getByText("There is no page").count(), 0);
  } finally {
    fs.writeFileSync(file, good);
  }
  await page.getByRole("button", { name: "Retry" }).press("Enter");
  await eventually(async () => assert.equal(await page.getByText("This pack can't be read").count(), 0));
});

flow("packs.document", desktop, async ({ page, go }) => {
  // Everything that a document could try: none of it runs, and no address is asked.
  const other = "https://example.invalid";
  const wrong = await onlyReads(page, other);
  // The browser announces a request that the document's policy stops, too. Here only what goes out arrives; the link at the end shows that it would.
  const sent = [];
  await page.context().route(`${other}/**`, (r) => { sent.push(r.request().url()); return r.fulfill({ body: "made up" }); });
  const said = [];
  page.on("dialog", (d) => { said.push(d.message()); void d.dismiss(); });
  writeSnapshot(ws, `<h1>A document that tries</h1>
    <script>parent.document.title = "taken"; top.taken = 1; fetch("/api/tasks", { method: "POST" })</script>
    <img src="${other}/pixel.png" onerror="top.taken = 2" alt="A picture"><svg onload="top.taken = 3"></svg>
    <link rel="stylesheet" href="${other}/a.css"><style>@import "${other}/b.css"; p { background: url("${other}/c.png") }</style>
    <iframe src="${other}/frame"></iframe><object data="${other}/o"></object><video src="${other}/v" autoplay></video>
    <base href="${other}/"><meta http-equiv="refresh" content="0;url=${other}/away">
    <form action="/api/tasks" method="post"><button>Send it</button></form>
    <p><a href="javascript:top.taken=4">Run this</a> <a href="${other.replace("https", "http")}/plain">Not safe</a> <a href="/api/tasks">Raw data</a> <a href="/review/activation">Rights</a></p>
    <p><a href="/.//example.invalid/x">Two slashes</a> <a href="blob:${dashboard.base}/review/activation">In a blob</a> <a href="/%72eview/activation">Written oddly</a></p>
    <svg width="200" height="20"><a xlink:href="/api/tasks"><text y="15">In a picture</text></a></svg>
    <svg width="200" height="20"><a><set attributeName="href" to="${other}/moved"/><text y="15">Set by a picture</text></a></svg>
    <svg width="0" height="0"><symbol id="sign" viewBox="0 0 200 30"><a href="${other}/drawn"><rect width="200" height="30"/></a></symbol></svg>
    <svg id="drawn" width="200" height="30"><use href="#sign" width="200" height="30"/></svg>
    <a name="mark"><svg id="drawn-in-a-mark" width="200" height="30"><use href="#sign" width="200" height="30"/></svg></a>
    <div><template shadowrootmode="closed"><a href="/api/tasks">Out of sight</a></template></div>
    <p id="framed"><iframe style="height:60px" srcdoc="<a style='display:block;height:40px' href='/review/activation'>In a frame</a>"></iframe></p>
    <img name="URL" alt=""><img name="addEventListener" alt=""><img name="documentElement" alt=""><img name="body" alt="">
    <p><a href="#">To the top</a> <a href="#named">A named place</a> <a href="/tasks">Tasks</a> <a href="#end">The end</a> <a href="${other}/site" target="_top">A website</a></p>
    <div style="height:3000px"></div><p id="end">The last line</p><a name="named">Here</a>`);
  try {
    await go(url("fx-mail/today"));
    const doc = inside(page);
    await doc.getByRole("heading", { name: "A document that tries" }).waitFor();
    await doc.getByRole("button", { name: "Send it" }).click();
    const tabs = page.context().pages().length;
    for (const name of ["Run this", "Not safe", "Raw data", "Rights", "Two slashes", "In a blob", "Written oddly"]) for (const button of ["left", "middle"]) await doc.getByRole("link", { name }).click({ button });
    for (const name of ["In a picture", "Set by a picture"]) for (const button of ["left", "middle"]) await doc.getByText(name).click({ button });
    for (const id of ["#drawn", "#drawn-in-a-mark"]) for (const button of ["left", "middle"]) await doc.locator(id).click({ button });
    assert.equal(await doc.getByText("Out of sight").count(), 0);
    await doc.frameLocator("#framed iframe").getByText("In a frame").waitFor();
    for (const how of [{}, { button: "middle" }, { modifiers: ["Control"] }, { modifiers: ["Shift"] }]) await doc.locator("#framed").click({ ...how, position: { x: 20, y: 12 }, force: true }); // the frame takes no press
    assert.equal(await doc.locator("#framed iframe").evaluate((e) => { e.focus(); return e.ownerDocument.activeElement === e; }), false, "nor the keyboard");
    await page.waitForTimeout(500);
    assert.deepEqual([wrong, sent, said, await page.evaluate(() => globalThis.taken ?? null), page.url()], [[], [], [], null, url("fx-mail/today")]);
    assert.equal(page.context().pages().length, tabs, "nor in a new tab");
    await settledAt(page, (at) => at.over === 0 && at.height > 3000);
    assert.equal(await page.title(), "Mail today · Mail · System · Dodd");
    assert.equal(await frame(page).getAttribute("sandbox"), "allow-same-origin", "never together with allow-scripts");
    await doc.getByRole("heading", { name: "A document that tries" }).waitFor();

    // A place in it, another website in a tab of its own, and a page of the dashboard.
    for (const [link, place] of [["The end", "The last line"], ["To the top", "A document that tries"], ["A named place", "Here"], ["To the top", "A document that tries"]]) {
      await doc.getByRole("link", { name: link }).click();
      await eventually(async () => assert.equal(await doc.getByText(place, { exact: true }).evaluate((e) => { const f = e.ownerDocument.defaultView.frameElement.getBoundingClientRect(); const y = f.top + e.getBoundingClientRect().top; return y > 0 && y < top.innerHeight; }), true, `${place} is in view`));
    }
    const [tab] = await Promise.all([page.context().waitForEvent("page"), doc.getByRole("link", { name: "A website" }).click()]);
    await tab.waitForURL(`${other}/site`);
    assert.deepEqual([sent, await tab.evaluate(() => opener)], [[`${other}/site`], null], "it can't reach back");
    await tab.close();
    await page.evaluate(() => { globalThis.marked = true; });
    await doc.getByRole("link", { name: "Tasks", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/tasks");
    assert.equal(await page.evaluate(() => globalThis.marked), true, "without a load");
    await page.goBack();
    await page.waitForURL(url("fx-mail/today"));
  } finally {
    writeSnapshot(ws, DIGEST);
  }
});

flow("packs.height", { server: "empty" }, async ({ page, phone, go }) => {
  const show = async (html) => { writeSnapshot(ws, html); await go(url("fx-mail/today")); };
  try {
    await show("<p>Short</p>");
    const short = await settledAt(page, (at) => at.over === 0 && at.height === 120);
    if (!phone) assert.equal(await page.evaluate(() => { const m = document.querySelector("main"); return m.scrollHeight - m.clientHeight; }), 0, "a short one needs no scrollbar");
    await show(`<div style="height:2500px">Long</div>`);
    await settledAt(page, (at) => at.over === 0 && at.height > 2500 && at.height < 2540);
    await expectNotClipped(page);
    // A fold that opens and closes, with the keys only.
    await show(`<details><summary>More of it</summary><div style="height:1800px">Folded</div></details>`);
    await settledAt(page, (at) => at.over === 0 && at.height === short.height);
    await inside(page).locator("summary").focus();
    await page.keyboard.press("Enter");
    await settledAt(page, (at) => at.over === 0 && at.height > 1800);
    assert.equal(await inside(page).locator("summary").evaluate((e) => e === e.ownerDocument.activeElement), true, "the focus stays");
    await page.keyboard.press("Enter");
    await settledAt(page, (at) => at.height === short.height);
    // A mark for a place is no link: a fold that has one in its heading, or stands in one that is never closed, opens by a press.
    const symbol = `<svg width="0" height="0"><symbol id="sign" viewBox="0 0 20 20"><rect width="20" height="20"/></symbol></svg>`;
    for (const [html, pressed] of [
      [`<details><summary><a name="part">More of it</a></summary><div style="height:1800px">Folded</div></details>`, "summary a"],
      [`<a name="part"><details><summary>More of it</summary><div style="height:1800px">Folded</div></details>`, "summary"],
      [`${symbol}<details><summary>More of it <svg id="icon" width="20" height="20"><use href="#sign"/></svg></summary><div style="height:1800px">Folded</div></details>`, "#icon"],
    ]) {
      await show(html);
      await settledAt(page, (at) => at.height < 200);
      await inside(page).locator(pressed).click();
      await settledAt(page, (at) => at.over === 0 && at.height > 1800);
    }
    await show(`<a name="part"><label><input type="checkbox">Tick it</label>`);
    await inside(page).getByText("Tick it").click();
    assert.equal(await inside(page).getByRole("checkbox").isChecked(), true);
    // The same in a part that floats, which the body's own size doesn't tell.
    await show(`<div style="float:left"><details><summary>More of it</summary><div style="height:1800px">Folded</div></details></div>`);
    await settledAt(page, (at) => at.height === short.height);
    await inside(page).locator("summary").press("Enter");
    await settledAt(page, (at) => at.over === 0 && at.height > 1800);
    await inside(page).locator("summary").press("Enter");
    await settledAt(page, (at) => at.height === short.height);
    // A field with the name of what measures an element: it is still measured.
    await show(`<form style="position:absolute"><input name="getBoundingClientRect"><div style="height:1200px">In a form</div></form>`);
    await settledAt(page, (at) => at.over === 0 && at.height > 1200);
    // One that uses its window has the height of the browser's window, less what stands over it, and scrolls inside. It does not grow.
    const room = Math.max(320, page.viewportSize().height - 160);
    for (const html of [
      `<div style="height:100vh">As high as the window</div><p>And a line</p>`,
      `<style>body{min-height:100vh}</style><div style="height:3000px">Long</div>`,
      `<style>html,body{height:100%}</style><details><summary>More of it</summary><div style="height:1800px">Folded</div></details>`,
      `<p style="position:fixed;bottom:0">At the foot</p>`,
      // Fields with the names of what the rule asks an element for.
      `<form><input name="parentNode"><input name="nodeType"><p style="position:absolute;top:20%">In a form</p></form>`,
    ]) {
      await show(html);
      await settledAt(page, (at) => at.height === room);
      if (html.includes("summary")) await inside(page).locator("summary").press("Enter");
      await page.waitForTimeout(600);
      const once = await fits(page);
      assert.equal(once.height, room, html);
      if (/3000|summary/.test(html)) assert.ok(once.over > 1000, "the rest is reached by scrolling");
    }
    // A change of the window's height leaves the place where it was read.
    await show(`<style>body{min-height:100vh}</style><div style="height:3000px">Long</div>`);
    await settledAt(page, (at) => at.height === room);
    const top = () => frame(page).evaluate((f) => Math.round(f.contentDocument.documentElement.scrollTop));
    await frame(page).evaluate((f) => { f.contentDocument.documentElement.scrollTop = 1500; });
    const size = page.viewportSize();
    await page.setViewportSize({ ...size, height: size.height - 100 });
    await settledAt(page, (at) => at.height === Math.max(320, room - 100));
    assert.equal(await top(), 1500);
    await page.setViewportSize(size);
    // Another width breaks its lines anew.
    await show(`<p>${"Words that take more lines on a narrow window. ".repeat(60)}</p>`);
    const wide = await settledAt(page, (at) => at.over === 0);
    await page.setViewportSize({ width: phone ? 360 : 768, height: phone ? 844 : 500 });
    await settledAt(page, (at) => at.over === 0 && (phone ? at.height >= wide.height : at.height > 120));
    await expectNotClipped(page);
  } finally {
    writeSnapshot(ws, DIGEST);
  }
});

flow("packs.reload", desktop, async ({ page, go }) => {
  await go(url("fx-mail/today"));
  await inside(page).getByText("The invoice for December").waitFor();
  const steps = await page.evaluate(() => history.length);
  writeSnapshot(ws, "<p>Written anew</p>", 0);
  try {
    await button(page, "Reload").press("Enter");
    await inside(page).getByText("Written anew").waitFor();
    await eventually(async () => assert.match(await page.locator(".dodd-document-frame > header").innerText(), /snapshot from\s+just now/));
    assert.equal(await page.evaluate(() => history.length), steps, "a new document is no step for Back");
    await eventually(async () => assert.match(await focused(page), /^Reload/, "the focus stays on the button"));
  } finally {
    writeSnapshot(ws, DIGEST);
  }
});

flow("packs.widths", desktop, async ({ page, go }) => {
  const file = path.join(ws, "packs/fx-mail/modules/fx-mail/dodd.module.yaml");
  const good = fs.readFileSync(file, "utf8");
  const long = `${"A page whose name goes on for as long as anybody could type it ".repeat(2)}${"without-a-place-to-break-".repeat(5)}`;
  fs.writeFileSync(file, good.replace("label: Mail today", `label: ${long}`).replace("What arrived since yesterday, and what asks for an answer.", "no-place-to-break".repeat(30)));
  writeSnapshot(ws, `<table><tr>${"<td>a-cell-without-a-place-to-break</td>".repeat(12)}</tr></table>`);
  try {
    // The dashboard looks at its modules again after two seconds: until then the tab has its short name.
    await eventually(async () => { await go(url("fx-mail/today")); await page.locator(".topbar h1").filter({ hasText: "A page whose name goes on" }).waitFor({ timeout: 1500 }); }, { timeout: 15_000 });
    for (const width of [1920, 1440, 1024, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 900 });
      await go(url("fx-mail/today"));
      await frame(page).waitFor();
      await expectNotClipped(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing scrolls sideways at ${width}px`);
      const at = await page.evaluate(() => {
        const box = (what) => document.querySelector(what).getBoundingClientRect();
        const [tab, frame] = [box(".dodd-pack-page > .dodd-tabs > [aria-current='page']"), box(".dodd-document-frame")];
        const title = document.querySelector(".topbar h1");
        return { left: Math.round(tab.left - frame.left), right: Math.round(frame.right - tab.right), lines: Math.round(title.clientHeight / parseFloat(getComputedStyle(title).lineHeight)) };
      });
      assert.deepEqual(at, { left: 0, right: 0, lines: width > 760 ? 1 : 2 }, `the tab stands inside the page's margins and the title is cut, ${width}px`);
    }
  } finally {
    fs.writeFileSync(file, good);
    writeSnapshot(ws, DIGEST);
  }
});
