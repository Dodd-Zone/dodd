// The Tasks list on the page kit (what every list does is spec 27), over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { fileOf, writeMany, writeTask, writeTasks } from "../fixtures/tasks.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { edgeContrast } from "../lib/device.mjs";
import { count, expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-tasks-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
let numbers;
before(async () => {
  numbers = writeTasks(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/tasks${query}`;
const id = (key) => `T-${String(numbers[key]).padStart(4, "0")}`;
const asked = (page, name) => new URL(page.url()).searchParams.get(name);
const query = (page) => decodeURIComponent(new URL(page.url()).search);
const row = (page, words) => rows(page).filter({ hasText: words });
const panel = (page) => page.locator(".dodd-panel");
const comment = (page) => panel(page).getByRole("textbox", { name: "Add a comment" });
const search = (page) => page.getByRole("searchbox", { name: "Search tasks" });
const headers = (page) => page.locator(".dodd-page details > summary h2").allInnerTexts();
const RETRY = "Retry failed payouts after bank timeout";

flow("tasks.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [24, 61]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  // What is late stands first, whichever project it is of. Two are as late and as urgent as each other.
  assert.deepEqual(await headers(page), ["Overdue · 3", "This week · 14", "Later · 5", "No date · 2"]);
  const names = await links(page).allTextContents();
  assert.deepEqual([names.slice(0, 2).sort(), names.slice(2, 4)], [["Audit idempotency key TTL in webhook worker", "Reconcile nightly invoice rounding diffs"], ["Replay events lost in the queue move", "Verify dead-letter queue alert threshold"]]);
  const said = async (words) => (await row(page, words).innerText()).replace(/\s+/g, " ");
  for (const words of ["ATLAS-143", "Agent", "3 days overdue", "P1", "Waiting"]) assert.ok((await said("ATLAS-143")).includes(words), `"${words}" in "${await said("ATLAS-143")}"`);
  assert.match(await said("NOVA-89"), /3 days overdue.*Overdue|Overdue.*3 days overdue/, "not started and past its day");
  assert.match(await said("ATLAS-148"), /Today/);
  const look = (words, part) => row(page, words).locator(part).evaluate((e) => { const { color, fontFamily } = getComputedStyle(e); return { color, fontFamily }; });
  const [title, today, later] = [await look("ATLAS-148", "a[data-part='title']"), await look("ATLAS-148", "time"), await look("ATLAS-154", "time")];
  assert.deepEqual([today, later.fontFamily, later.color !== title.color], [title, title.fontFamily, true], "a date is words, and today's is as bright as the title");
  assert.equal(await rows(page).locator("a, button").count(), 24, "one row is one link");
  await expectAccessible(page);
  if (!phone) {
    await page.getByRole("button", { name: "More actions" }).click();
    const items = await page.getByRole("menuitem").evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return { left: Math.round(b.left), top: b.top, height: b.height }; }));
    assert.ok(items.length > 4 && items.every((b, i) => b.left === items[0].left && b.height >= 28 && (!i || b.top > items[i - 1].top)), `one item under the other: ${JSON.stringify(items)}`);
    const ends = await page.evaluate(() => ["[role='menu']", "[aria-label='More actions']"].map((s) => document.querySelector(s).getBoundingClientRect().right));
    assert.ok(ends[0] <= ends[1] + 1, `the menu ends with its button, not beside the page: ${ends}`);
    await page.keyboard.press("Escape");
    // The search has the edge of the filters beside it.
    const edges = await page.locator(".dodd-toolbar").evaluate((e) => [".dodd-search", "[data-part='filters'] [data-part='control'] :is(button, .dodd-input)"].map((s) => getComputedStyle(e.querySelector(s)).borderTopColor));
    assert.equal(edges[0], edges[1]);
  }

  // A row opens its task; it is chosen in the list, and closing goes back to it.
  const first = names[0], key = first.startsWith("Audit") ? "ATLAS-143" : "NOVA-89";
  if (phone) await rows(page).first().tap();
  else {
    // With the keys only: from the search to the first row and into it.
    await search(page).focus();
    for (let i = 0; i < 14 && (await focused(page)) !== first; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus is never lost on the way");
    }
    assert.equal(await focused(page), first, "Tab reaches the first row");
    await page.keyboard.press("Enter");
  }
  await panel(page).getByText(`Notes of ${key}`).waitFor();
  assert.equal(query(page), `?task=${id(key)}`);
  if (phone) {
    assert.equal(await rows(page).first().isVisible(), false, "the task is the page");
    await page.goBack();
  } else {
    await expectAccessible(page);
    assert.equal(await rows(page).first().getAttribute("data-selected") !== null, true, "the open row is marked");
    await page.mouse.move(0, 0); // it rests where the cross is now, and Escape first takes away its tip
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), first, "focus is back on the row"));
});

/** Whether the field draws no words: it looks as it does with a blank placeholder. */
const iconAlone = async (input) => {
  const box = input.locator("xpath=.."), words = await input.getAttribute("placeholder");
  const drawn = await box.screenshot();
  await input.evaluate((e) => { e.placeholder = " "; });
  const blank = await box.screenshot();
  await input.evaluate((e, w) => { e.placeholder = w; }, words);
  return drawn.equals(blank);
};

// At rest the search says all of "Search", or shows its icon alone: never a cut word. 360, 768 and 1280px are where it was cut.
flow("tasks.search-rest", desktop, async ({ page, go }) => {
  const box = page.locator(".dodd-toolbar [data-part='search']"), input = search(page);
  const look = () => input.evaluate((e) => {
    const s = getComputedStyle(e), c = document.createElement("canvas").getContext("2d");
    c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return { room: e.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), need: c.measureText(e.placeholder).width };
  });
  await openList(page, go, url());
  for (const [width, icon] of [[360, true], [390, false], [768, false], [1280, false]]) {
    await page.setViewportSize({ width, height: 800 });
    await eventually(async () => {
      const at = { ...await look(), icon: await iconAlone(input) };
      assert.equal(at.icon, icon, `${width}px: ${JSON.stringify(at)}`);
      assert.ok(icon || at.room >= at.need, `${width}px: "Search" needs ${at.need}px and has ${at.room}`);
    });
  }
  // The icon alone takes the line on focus, and says the word there.
  await page.setViewportSize({ width: 360, height: 800 });
  await input.focus();
  await eventually(async () => assert.deepEqual([(await box.boundingBox()).width > 250, await iconAlone(input)], [true, false]));
});

// The edge of the search and of the filters is seen without the mouse; under it, open and chosen they differ from rest.
flow("tasks.edges", { server: "empty" }, async ({ page, phone, go }) => {
  await openList(page, go, url());
  const bar = page.locator(".dodd-page .dodd-toolbar");
  const edge = (at) => at.evaluate((e) => getComputedStyle(e).borderTopColor);
  const seen = async (at, name) => { const has = await edgeContrast(at); assert.ok(has >= 3, `${name}: ${has.toFixed(2)}:1`); return edge(at); };
  const field = bar.locator(".dodd-search"), filter = bar.locator(".dodd-select > button").filter({ visible: true }).first();
  const rest = await seen(field, "the search");
  if (phone) {
    const unfold = bar.getByRole("button", { name: /^Filters/ });
    const folded = await seen(unfold, "the button of the filters");
    await unfold.tap();
    assert.notEqual(await seen(unfold, "the same, open"), folded);
    const chips = bar.locator(".dodd-chip [data-part='control']");
    const [chosen, other] = [await seen(chips.and(page.locator(":checked")).first(), "the chosen one"), await seen(chips.and(page.locator(":not(:checked)")).first(), "one to choose")];
    assert.notEqual(chosen, other);
  }
  assert.equal(await seen(filter, "a filter"), rest, "the search has the edge of the filters beside it");
  if (!phone) {
    // "Search everything" in the top bar looks and answers as the others do, also where only its icon is left.
    const everything = page.getByRole("button", { name: "Search everything" });
    const size = page.viewportSize();
    for (const width of [768, size.width]) {
      await page.setViewportSize({ ...size, width });
      assert.equal(await seen(everything, `"Search everything" at ${width}px`), rest);
    }
    const under = [];
    for (const at of [field, filter, everything]) {
      await at.hover();
      under.push(await seen(at, "under the mouse"));
    }
    assert.ok(under[0] !== rest && under.every((edge) => edge === under[0]), `all the same under the mouse, and not as at rest: ${under}`);
    await page.mouse.move(0, 0);
    await everything.focus();
    assert.equal(await everything.evaluate((e) => getComputedStyle(e).outlineStyle), "solid");
    await field.getByRole("searchbox").focus();
    assert.equal(await field.evaluate((e) => getComputedStyle(e).outlineStyle), "solid");
    await page.keyboard.press("Tab");
    assert.equal(await filter.evaluate((e) => getComputedStyle(e).outlineStyle), "solid");
    await filter.press("Enter");
    assert.notEqual(await seen(filter, "an open filter"), rest);
  }
});

// Forced colours (Windows high contrast) paint the words in the system's colour: the icon still stands alone, on nothing.
flow("tasks.search-forced", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    for (const [path, name] of [["/tasks", "Search tasks"], ["/projects", "Search projects"]]) {
      await go(`${dashboard.base}${path}`);
      await settled(page);
      const input = page.getByRole("searchbox", { name });
      await eventually(async () => assert.equal(await iconAlone(input), true, `${path}, ${colorScheme}: words under the icon`));
    }
  }
});

flow("tasks.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go(url());
    await expectNotClipped(page);
    // A row is one target, as large as itself: its link is drawn over all of it.
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    assert.ok(Math.min(...await rows(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) >= 44);
    const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
    assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
    const tops = await page.locator(".dodd-toolbar [data-part='tools'] :is(input, button)").evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => { const b = e.getBoundingClientRect(); return Math.round(b.top + b.height / 2); }));
    assert.ok(tops.length >= 3 && Math.max(...tops) - Math.min(...tops) < 8, `one row of controls at ${width}px: ${tops}`);
  }
  // Firefox first draws a list that comes back into view without the width of its containers. The search has its width then, too: a change
  // of it would wait for 300ms, with a toolbar of two lines until then. Chrome never draws it so, so the containers are taken away here.
  const basis = () => page.locator(".dodd-toolbar [data-part='search']").first().evaluate((e) => getComputedStyle(e).flexBasis);
  const narrow = await basis();
  const none = await page.addStyleTag({ content: "* { container-type: normal !important; }" });
  assert.equal(await basis(), narrow, "the search is as wide before the containers have a width");
  await none.evaluate((e) => e.remove());
  // The line beside the title: every link in it is whole, and opens as many tasks as it says.
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [words, n] of [["3 overdue", 3], ["3 due today", 3]]) {
      await go(url());
      const link = page.locator(".topbar p").getByRole("link", { name: words });
      const [box, line] = [await link.boundingBox(), await page.locator(".topbar p").boundingBox()];
      assert.ok(box.x >= line.x - 1 && box.x + box.width <= Math.min(line.x + line.width, width) + 1, `"${words}" is whole at ${width}px`);
      await link.tap();
      await eventually(async () => assert.equal((await expectCount(page))[0], n, words));
    }
    assert.equal(await page.locator(".topbar p").getByText("due this week").isVisible(), false);
  }
  await go(url());
  // The filters unfold; Back closes nothing but the page.
  await page.getByRole("button", { name: "Filters · 1", exact: true }).click(); // only the open ones
  await page.getByRole("radio", { name: "Agent", exact: true }).check();
  await eventually(() => assert.equal(asked(page, "owner"), "agent"));
  await expectCount(page);
  await page.getByRole("button", { name: "Filters · 2" }).waitFor();
  // With them come the ways to look at the list: to the board and back.
  const way = (name) => page.getByRole("navigation", { name: "View" }).getByRole("link", { name });
  await expectTargets(page, { scope: ".dodd-toolbar" });
  await way("Board").tap();
  await eventually(() => assert.deepEqual([asked(page, "view"), asked(page, "owner")], ["board", "agent"]));
  await way("List").tap();
  await eventually(() => assert.deepEqual([asked(page, "view"), asked(page, "owner")], [null, "agent"]));

  // Several of a kind from a link, and what has no control: named, and one tap takes it away.
  await go(url("?due=overdue&project=NOVA,ORBIT"));
  assert.deepEqual(await expectCount(page), [2, 61]);
  await page.getByRole("button", { name: "Due: overdue, remove this filter" }).tap();
  await eventually(() => assert.equal(query(page), "?project=NOVA,ORBIT"));
  assert.deepEqual(await expectCount(page), [15, 61]);
});

flow("tasks.sheet", { server: "empty", kinds: ["laptop"] }, async ({ page, go }) => {
  await go(url());
  // A scrollbar that takes room, which the test browser hides.
  await page.addStyleTag({ content: "main.page-container { border-inline-end: 10px solid; }" });
  const end = () => rows(page).first().evaluate((e) => Math.round(e.getBoundingClientRect().right));
  const before = await end();
  await links(page).first().click();
  await panel(page).getByText(/^Notes of /).waitFor();
  assert.equal(await end(), before, "the rows behind the sheet stay as wide as they were");
});

// Check 1 to 4 of the brief: every parameter from a link and from the page, a reload shows the same, and several values can be cleared.
flow("tasks.address", desktop, async ({ page, go }) => {
  for (const [q, n] of [
    ["?q=payout", 2], ["?q=atlas+key", 1], ["?project=ATLAS", 9], ["?project=ATLAS,NOVA", 16], ["?project=none", 0], ["?owner=me", 12], ["?owner=agent", 12],
    ["?status=doing", 4], ["?status=doing,waiting", 6], ["?status=done", 36], ["?status=closed", 37], ["?status=closed&project=KITE", 26], ["?due=overdue", 3], ["?due=today", 3], ["?due=none", 2],
    ["?label=urgent", 5], ["?status=done&closed=7d&project=ATLAS", 2], ["?only=ready", 0],
    // Addresses from before this page: the same tasks as the count beside the link says.
    ["?scope=overdue&view=list", 3], ["?unfiled=1", 0],
  ]) {
    await go(url(q));
    assert.equal((await expectCount(page))[0], n, q);
  }
  await go(url("?view=today"));
  await eventually(() => assert.equal(query(page), "?due=today")); // the frame of the page is there before it goes on to the new address
  assert.deepEqual(await expectCount(page), [3, 61]);

  // From the page: what is due by the line beside the title, the rest by the toolbar.
  await go("about:blank");
  await go(url());
  const lines = page.locator(".topbar p").getByRole("link");
  assert.deepEqual(await lines.allInnerTexts(), ["3 overdue", "3 due today", "14 due this week"]);
  await lines.nth(2).click();
  await eventually(() => assert.equal(query(page), "?due=week"));
  assert.equal((await expectCount(page))[0], 14);
  await page.goBack();
  await eventually(() => assert.equal(query(page), ""));
  const choose = async (filter, value) => {
    await page.getByRole("combobox", { name: filter, exact: true }).click();
    // A project has its name after its key, with a space between them for a screen reader.
    await page.getByRole("option", { name: filter === "Project" && value !== "All" ? new RegExp(`^${value} \\S`) : value, exact: true }).click();
  };
  await choose("Project", "ORBIT");
  await choose("Owner", "Agent");
  await choose("Status", "To do");
  await choose("Sort", "Title");
  await eventually(() => assert.equal(query(page), "?project=ORBIT&owner=agent&status=todo&sort=title"));
  const found = await links(page).allTextContents();
  assert.deepEqual(found, ["Compare delivery times by region", "Replay events lost in the queue move"]);
  assert.deepEqual(await headers(page), ["ORBIT · 2"], "in another order they stand by project, and under a status filter the header counts the rows it shows");
  await page.reload();
  await settle(page);
  assert.deepEqual(await links(page).allTextContents(), found, "a reload shows the same");
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));

  // Several projects and statuses from a link, cleared one by one and all at once.
  await go(url("?project=ATLAS,NOVA&status=doing,waiting&label=urgent"));
  assert.deepEqual(await expectCount(page), [2, 61]);
  await page.getByRole("combobox", { name: "Project", exact: true }).filter({ hasText: "ATLAS, NOVA" }).waitFor();
  await page.getByRole("button", { name: "Label: urgent, remove this filter" }).click();
  await eventually(() => assert.equal(query(page), "?project=ATLAS,NOVA&status=doing,waiting"));
  await choose("Project", "All");
  await eventually(() => assert.equal(query(page), "?status=doing,waiting"));
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await eventually(() => assert.equal(query(page), ""));
  assert.deepEqual(await expectCount(page), [24, 61]);

  // Groups, by the menu; the whole group is counted, and one of many rows is not lost with Show more.
  await page.locator(".dodd-toolbar [aria-haspopup='menu']").click();
  await page.getByRole("menuitem", { name: "Group by owner" }).click();
  await eventually(() => assert.equal(query(page), "?group=owner"));
  assert.deepEqual(await headers(page), ["Me · 12", "Agent · 12"]);
  await page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "List" }).click();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(query(page), "?group=owner", "a press on the view that is open changes nothing");
  assert.deepEqual(await headers(page), ["Me · 12", "Agent · 12"]);
  await go(url("?status=all&group=status"));
  assert.deepEqual([await expectCount(page), await rows(page).count()], [[61, 61], 50]);
  assert.deepEqual(await headers(page), ["To do · 17", "Doing · 4", "Blocked · 1", "Waiting · 2", "Done · 36"], "a header counts all of its tasks, also those not drawn yet");
  await page.getByRole("button", { name: /Show .*more/ }).click();
  assert.deepEqual([await expectCount(page), await rows(page).count()], [[61, 61], 61]);
  assert.equal((await headers(page)).at(-1), "Dropped · 1");
});

/** The tab keeps the title of the open task: Next writes the server's own, with the id in it, some time after a load or a new reading. */
const titled = async (page, title) => {
  const said = `${title} · Work · Tasks · Dodd`;
  await eventually(async () => assert.equal(await page.title(), said));
  await page.waitForTimeout(1500);
  assert.equal(await page.title(), said, "and still does a moment later");
};

flow("tasks.tab", desktop, async ({ page, go }) => {
  await go(url(`?task=${id("ATLAS-143")}`));
  await titled(page, "Audit idempotency key TTL in webhook wo…");
  // One that isn't there is called that, not by what the address says. The page puts that back over the server's title, and not for ever.
  await go(url("?task=a%20%20b"));
  await titled(page, "Task not found");
  // A finished task is not among the open ones, and its panel is there all the same.
  const dir = path.join(ws, "content", "tasks");
  const done = fs.readdirSync(dir).find((f) => fs.readFileSync(path.join(dir, f), "utf8").includes("Finished step 2 of ATLAS"));
  await go(url(`?task=${done.slice(0, 6)}`));
  await titled(page, "Finished step 2 of ATLAS");
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await page.title(), "Work · Tasks · Dodd"));
  await page.getByRole("link", { name: "Inbox", exact: true }).first().click();
  await eventually(async () => assert.equal(await page.title(), "Work · Inbox · Dodd"));
});

// Check 6: what changes in the open task shows in the list, which does not move, and the keys go from task to task. What is typed: spec 39.
flow("tasks.panel", desktop, async ({ page, go }) => {
  await go("about:blank");
  await go(url());
  const top = () => page.locator("main").evaluate((e) => Math.round(Math.max(e.scrollTop, e.closest(".page-container")?.scrollTop ?? 0)));
  await row(page, "ORBIT-67").scrollIntoViewIfNeeded();
  await row(page, "ORBIT-67").click();
  await panel(page).getByText("Notes of ORBIT-67").waitFor();
  await settled(page);
  const was = await top();

  // A write from the panel: the row follows, the list does not move, and a comment that is being typed stays.
  await comment(page).fill("Half a sent");
  await panel(page).getByRole("combobox", { name: "Status" }).click();
  await afterWrite(page, dashboard.base, () => page.getByRole("option", { name: /Waiting/ }).click());
  await eventually(async () => assert.match(await row(page, "ORBIT-67").innerText(), /Waiting/));
  await panel(page).getByRole("combobox", { name: "Due" }).fill("tomorrow");
  await afterWrite(page, dashboard.base, () => page.keyboard.press("Enter"));
  await eventually(async () => assert.match(await row(page, "ORBIT-67").innerText(), /Tomorrow/));
  assert.equal(await comment(page).inputValue(), "Half a sent");
  assert.equal(await top(), was);
  await comment(page).fill("");

  // The keys: ↑ and ↓ from a row, j and k from anywhere, one after the other, in the same entry.
  await go(url(`?group=project&task=${id("ATLAS-143")}`));
  await panel(page).getByText("Notes of ATLAS-143").waitFor();
  const entries = await page.evaluate(() => history.length);
  const names = await links(page).allTextContents();
  await links(page).first().focus();
  for (const [key, at] of [["ArrowDown", 1], ["j", 2], ["j", 3], ["k", 2], ["ArrowUp", 1]]) {
    await page.keyboard.press(key);
    await eventually(async () => assert.equal(await focused(page), names[at], key));
    await eventually(async () => assert.equal(await panel(page).getByText(names[at], { exact: true }).count() > 0, true, `${key} opens "${names[at]}"`));
  }
  assert.deepEqual([asked(page, "task"), await page.evaluate(() => history.length)], [id("ATLAS-148"), entries]);
  // Whoever goes on to the next row keeps the focus there: the panel that closes doesn't take it back to its own row, however late.
  await links(page).nth(3).click();
  await panel(page).getByText(names[3], { exact: true }).first().waitFor();
  await page.evaluate(() => {
    globalThis.stood = [];
    addEventListener("focusin", (e) => globalThis.stood.push(e.target.textContent), true);
  });
  await page.keyboard.press("ArrowDown");
  await panel(page).getByText(names[4], { exact: true }).first().waitFor();
  await settle(page);
  assert.deepEqual([...new Set(await page.evaluate(() => globalThis.stood))], [names[4]]);
  // Past the last row a key does nothing here, so the page scrolls as ever.
  const stopped = (key) => page.evaluate((key) => !document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })), key);
  await links(page).last().focus();
  assert.equal(await stopped("ArrowDown"), false, "past the last row");
  await links(page).nth(1).focus();
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(asked(page, "task"), null));
  assert.equal(writeTasks(ws)["ORBIT-67"], numbers["ORBIT-67"]); // as it was
});

// With the keys only: Enter leads into the open task, Escape back to its row. The mouse leaves the focus where it was.
flow("tasks.into", desktop, async ({ page, go }) => {
  const inTitle = () => page.evaluate(() => document.activeElement.matches(".dodd-panel h2"));
  await go(url());
  const names = await links(page).allTextContents();
  await links(page).nth(1).press("Enter");
  await eventually(async () => assert.equal(await inTitle(), true, "Enter goes to the title of the task"));
  await page.keyboard.press("j");
  await eventually(async () => assert.equal(await focused(page), names[2]));
  await page.keyboard.press("Enter");
  await eventually(async () => assert.equal(await inTitle(), true, "also where the task is open already"));
  await settle(page);
  assert.equal(await inTitle(), true, "and it stays there when the text of the task is read");
  // Firefox reports Enter on a link as a first click, only without a pointer. Chrome never does, so the event is made here.
  await links(page).nth(2).focus();
  const click = (pointerType) => links(page).nth(2).evaluate((e, pointerType) => { e.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerType })); }, pointerType);
  await click("mouse");
  assert.equal(await inTitle(), false, "a mouse leaves the focus where it was");
  await click("");
  assert.equal(await inTitle(), true, "Enter in Firefox");
  await links(page).nth(2).focus();
  // The step and Enter one right after the other, before the next task is drawn.
  await page.evaluate(() => {
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
    document.activeElement.click();
  });
  await panel(page).getByText(names[3], { exact: true }).first().waitFor();
  await settle(page);
  assert.equal(await inTitle(), true, "a quick Enter after a step leads there, too");
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), names[3], "Escape goes back to the row of this task"));
  await links(page).nth(3).click();
  await panel(page).getByText(names[3], { exact: true }).first().waitFor();
  await eventually(async () => assert.equal(await inTitle(), true, "a click leads there, too"));
});

// Beside an open task the toolbar stays in view on one line, and never covers the open row.
flow("tasks.beside", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await go(url("?status=all"));
  const box = (s) => page.locator(s).first().evaluate((e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; });
  const tools = ".dodd-toolbar > [data-part='tools']";
  await links(page).nth(30).click();
  await panel(page).waitFor();
  for (const [press, height] of [[null, 1080], ["j", 1080], ["j", 1080], [null, 700]]) {
    await page.setViewportSize({ width: 1920, height });
    if (press) await page.keyboard.press(press);
    await eventually(async () => {
      const [bar, top, open] = [await box(".topbar"), await box(tools), await box(".dodd-row[data-selected]")];
      assert.ok(top.top >= bar.bottom - 1 && top.height < 60, `one line, under the top bar: ${JSON.stringify([bar, top])}`);
      if (height === 1080) assert.ok(open.top >= top.bottom - 1 && open.bottom <= height, `the open row is in view: ${JSON.stringify([top, open])}`);
    });
  }
  // A page that is scrolled goes under the whole toolbar, not between it and the tabs.
  const at = await page.locator(tools).evaluate((e) => { const b = e.getBoundingClientRect(); return [b.left + 40, b.top - 4]; });
  assert.equal(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".dodd-row")), at), false);

  // On a laptop the filters fold. In a list that is scrolled down they open where one looks, under their button.
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(url("?status=all"));
  await links(page).nth(30).click();
  await panel(page).waitFor();
  const seen = async (at, words) => {
    const b = await at.evaluate((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return { y, height, hit: e.contains(document.elementFromPoint(x + width / 2, y + height / 2)) }; });
    assert.ok(b.hit && b.y >= 0 && b.y + b.height <= 900, `${words} is in view: ${JSON.stringify(b)}`);
  };
  const scrolled = () => page.locator("main.page-container").evaluate((e) => e.scrollTop);
  await eventually(async () => assert.ok((await scrolled()) > 500));
  const filters = page.getByRole("button", { name: /^Filters/ });
  await filters.click();
  await seen(filters, "the button");
  await seen(page.locator(".dodd-toolbar [data-part='filter']").first(), "the first filter");
  assert.ok((await box(".dodd-toolbar")).height < 500, "the rows keep the larger part of the window");
  // What is found begins under the toolbar, not above it.
  await page.getByRole("searchbox").fill("a");
  await eventually(async () => {
    const [top, first] = [await box(".dodd-toolbar"), await box(".dodd-page [data-part='rows']")];
    assert.ok(Math.abs(first.top - top.bottom) < 2, `the first match is under the toolbar: ${JSON.stringify([top, first])}`);
  });
});

// Up to 1240px the open task lies over the list. It is the same panel there: what is typed, the focus and the place in the text stay.
flow("tasks.narrower", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(url(`?task=${id("ATLAS-142")}`));
  await comment(page).fill("Half a sent");
  await comment(page).press("ArrowLeft");
  for (const [width, role] of [[1200, "dialog"], [1440, "complementary"]]) {
    await page.setViewportSize({ width, height: 900 });
    await eventually(async () => assert.equal(await panel(page).getAttribute("role"), role));
    assert.deepEqual(await comment(page).evaluate((e) => [e.value, e === document.activeElement, e.selectionStart]), ["Half a sent", true, 10], `at ${width}px`);
  }
});

/** The dialog Create task: its fields, and the button in the toolbar that opens it. */
const making = (page) => {
  const dialog = page.getByRole("dialog", { name: "Create task" });
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const opener = page.locator(".dodd-toolbar").getByRole("button", { name: "Create task" });
  return {
    dialog, button, opener,
    text: (name) => dialog.getByRole("textbox", { name: new RegExp(`^${name}( \\(required\\))?$`) }),
    box: (name) => dialog.getByRole("combobox", { name, exact: true }),
    submit: () => button("Create task").press("Enter"),
    open: async () => {
      await opener.click();
      await dialog.waitFor();
      await settled(page);
    },
  };
};
const isNew = (u) => u.pathname === "/api/tasks";
/** A task that a test has made: the others count the rows. */
const dropTask = (title) => {
  const tasks = path.join(ws, "content", "tasks");
  for (const name of fs.readdirSync(tasks)) if (/^T-/.test(name) && fs.readFileSync(path.join(tasks, name), "utf8").includes(`title: ${title}`)) fs.rmSync(path.join(tasks, name));
};

// Create task: what is wrong is said at its field, what is typed outlives closing, a reload and a refused save, and the task has everything.
flow("tasks.create", { server: "empty" }, async ({ page, phone, go }) => {
  const mission = path.join(ws, "content", "missions", "payouts"), roadmap = path.join(ws, "content", "roadmaps", "year");
  const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
  write(path.join(mission, "README.md"), "---\ntitle: Payouts reliability\nstatus: active\n---\n");
  write(path.join(roadmap, "README.md"), "---\ntype: roadmap\ntitle: The year\n---\n");
  const stream = path.join(roadmap, "streams", "main.yaml");
  write(stream, "stream: main\ntitle: Main\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: a, title: Ask the bank }\n      - { id: b, title: Taken already, task: ATLAS-142 }\n");

  const { dialog, button, text, box, submit, open } = making(page);
  await go(url());
  await open();
  assert.equal(await text("Title").evaluate((e) => e === document.activeElement), true, "the title is typed at once");
  await expectAccessible(page);
  await expectNotClipped(page, { scope: "dialog[open]" });
  if (phone) await expectTargets(page, { scope: "dialog[open]" });

  await submit();
  await dialog.getByText("Give the task a title.").waitFor();
  await eventually(async () => assert.equal(await text("Title").evaluate((e) => e === document.activeElement), true, "the first wrong field has the focus"));
  await text("Title").fill("Call the bank");
  await box("Due").fill("the day aft");
  await submit();
  await eventually(async () => assert.equal(await box("Due").evaluate((e) => e === document.activeElement), true, "a text that is no date is not sent"));
  await box("Due").fill("2027-02-03");
  await text("Notes").fill("## Brief\n\nAsk them.");

  // Escape closes it, back to its button; the text is still there, after a reload too.
  await text("Notes").press("Escape");
  await dialog.waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), "Create task", "the focus is on the button again"));
  await page.reload();
  await settle(page);
  await open();
  assert.deepEqual([await text("Title").inputValue(), await text("Notes").inputValue()], ["Call the bank", "## Brief\n\nAsk them."]);

  const pick = async (name, option) => {
    await box(name).click();
    await page.getByRole("option", { name: option }).click();
    await settled(page);
  };
  await pick("Priority", /P2/);
  await pick("Project", /Invoice tax engine/);
  await pick("Mission", /Payouts reliability/);
  await box("Roadmap step").click();
  await page.getByRole("option", { name: /Ask the bank/ }).waitFor();
  assert.equal(await page.getByRole("option", { name: /Taken already/ }).count(), 0);
  await page.getByRole("option", { name: /Ask the bank/ }).click();
  await box("Labels").fill("money");
  await box("Labels").last().press("Enter"); // a phone types it in a sheet
  if (phone) await page.getByRole("button", { name: "Done", exact: true }).press("Enter");

  // Refused: nothing is lost, and it says why.
  await page.route(isNew, (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
  await submit();
  await dialog.getByText("The task was not created: The file is locked").waitFor();
  assert.equal(await text("Title").inputValue(), "Call the bank");
  await page.unroute(isNew);

  await text("Notes").press("Control+Enter");
  await dialog.waitFor({ state: "detached" });
  await panel(page).getByRole("button", { name: "Call the bank", exact: true }).waitFor();
  const made = path.join(ws, "content", "tasks", fs.readdirSync(path.join(ws, "content", "tasks")).find((name) => name.startsWith(`${asked(page, "task")}-`)));
  const file = fs.readFileSync(made, "utf8");
  for (const words of [/title: Call the bank/, /owner: me/, /priority: p2/, /project: NOVA/, /due: '?"?2027-02-03/, /money/, /missions\/payouts/, /## Brief\s+Ask them\./]) assert.match(file, words);
  assert.match(fs.readFileSync(stream, "utf8"), /title: Ask the bank[^}]*task: /);

  // The next one begins empty. Cancel asks once something is typed, and only then.
  await go(url());
  await open();
  assert.equal(await text("Title").inputValue(), "");
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await open();
  await text("Title").fill("Not this one");
  await button("Cancel").press("Enter");
  await button("Keep editing").press("Enter");
  assert.equal(await text("Title").inputValue(), "Not this one");
  if (!phone) {
    // A path that is in the list already: the field says so, and the list keeps it once.
    for (let i = 0; i < 2; i++) {
      await box("Files and folders").fill(ws);
      await box("Files and folders").press("Tab");
      await dialog.getByRole("button", { name: `Remove ${ws}` }).waitFor();
    }
    await dialog.getByText(`${ws} is already in the list`).waitFor();
    assert.equal(await dialog.getByRole("button", { name: `Remove ${ws}` }).count(), 1);
    await box("Files and folders").fill("x");
    await dialog.getByText(`${ws} is already in the list`).waitFor({ state: "detached" });
    await box("Files and folders").press("Tab");
  }
  await button("Cancel").press("Enter");
  await button("Discard").press("Enter");
  await dialog.waitFor({ state: "detached" });
  await open();
  assert.equal(await text("Title").inputValue(), "");
  for (const gone of [made, mission, roadmap]) fs.rmSync(gone, { recursive: true });
});

// Answered after its dialog was closed: the task doesn't open over what is there now, and its message leads to it. The palette opens it too.
flow("tasks.create-late", desktop, async ({ page, go }) => {
  const { dialog, button, text, submit } = making(page);
  await go(url("?create=1"));
  await dialog.waitFor();
  assert.equal(asked(page, "create"), null, "a reload doesn't open it again");
  await text("Title").fill("Answered late");
  let answer;
  const gate = new Promise((done) => { answer = done; });
  await page.route(isNew, async (route) => { await gate; await route.continue().catch(() => {}); });
  await submit();
  await button("Creating…").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await row(page, "ATLAS-154").getByRole("link").first().click();
  await panel(page).getByText("Notes of ATLAS-154").waitFor();
  answer();
  await page.getByText(/^Created “Answered late”/).first().waitFor();
  assert.equal(asked(page, "task"), id("ATLAS-154"));
  await page.unroute(isNew);
  await page.getByRole("button", { name: "Open", exact: true }).press("Enter");
  await panel(page).getByRole("button", { name: "Answered late", exact: true }).waitFor();
  const made = fs.readdirSync(path.join(ws, "content", "tasks")).find((name) => name.startsWith(`${asked(page, "task")}-`));
  fs.rmSync(path.join(ws, "content", "tasks", made));
});

// Back while the task is on its way, with the dialog still open: the answer doesn't bring the page of the tasks back.
flow("tasks.create-left", desktop, async ({ page, go }) => {
  const { button, text, submit, open } = making(page);
  await go(`${dashboard.base}/projects`);
  await page.getByRole("link", { name: "Work", exact: true }).first().click();
  await page.waitForURL("**/tasks");
  await open();
  await text("Title").fill("Answered elsewhere");
  let answer;
  const gate = new Promise((done) => { answer = done; });
  await page.route(isNew, async (route) => { await gate; await route.continue().catch(() => {}); });
  await submit();
  await button("Creating…").waitFor();
  // Both in one turn: the address is the other page's, and the page of the tasks is still drawn.
  await page.evaluate(() => { window.addEventListener("popstate", () => { window.left = true; }, { once: true }); history.back(); });
  await page.waitForFunction(() => window.left);
  answer();
  await page.getByText(/^Created “Answered elsewhere”/).first().waitFor();
  await page.getByRole("heading", { name: "Projects" }).first().waitFor();
  assert.deepEqual([new URL(page.url()).pathname, asked(page, "task")], ["/projects", null]);
  await page.unroute(isNew);
  dropTask("Answered elsewhere");
});

// Its message offers the task later, over a page where something is typed: then Open asks first.
flow("tasks.create-asks", desktop, async ({ page, go }) => {
  const { dialog, button, text, submit, open } = making(page);
  await go(url());
  await open();
  await text("Title").fill("Answered over a date");
  let answer;
  const gate = new Promise((done) => { answer = done; });
  await page.route(isNew, async (route) => { await gate; await route.continue().catch(() => {}); });
  await submit();
  await button("Creating…").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await row(page, "ATLAS-163").getByRole("link").first().click();
  await panel(page).getByText("Notes of ATLAS-163").waitFor();
  const due = panel(page).getByRole("combobox", { name: "Due", exact: true });
  await due.fill("the day aft");
  answer();
  await page.getByRole("button", { name: "Open", exact: true }).press("Enter");
  await page.getByRole("alertdialog", { name: "Leave without saving?" }).getByRole("button", { name: "Keep editing" }).press("Enter");
  assert.deepEqual([asked(page, "task"), await due.inputValue()], [id("ATLAS-163"), "the day aft"]);
  await page.unroute(isNew);
  dropTask("Answered over a date");
});

// By project, and by due date: the project with the earliest one stands first; in any other order they stand as in the settings.
flow("tasks.group-order", desktop, async ({ page, go }) => {
  await go("about:blank");
  await go(url("?group=project"));
  assert.deepEqual(await headers(page), ["ATLAS · 9", "NOVA · 7", "ORBIT · 8"]);
  assert.match(await page.locator(".dodd-page details > summary").first().innerText(), /4 of 13/);
  writeTask(ws, numbers["ORBIT-74"], { key: "ORBIT-74", title: "Collect feedback on the event browser", project: "ORBIT", priority: "p3", due: -30 });
  await eventually(async () => assert.deepEqual(await headers(page), ["ORBIT · 8", "ATLAS · 9", "NOVA · 7"]));
  assert.match(await rows(page).first().innerText(), /ORBIT-74/);
  await go(url("?sort=title"));
  assert.deepEqual(await headers(page), ["ATLAS · 9", "NOVA · 7", "ORBIT · 8"]);
  assert.equal(writeTasks(ws)["ORBIT-74"], numbers["ORBIT-74"]); // as it was
});

// Check 7: groups stay open or closed in this browser, and a link to a task in a closed one shows it.
flow("tasks.groups", desktop, async ({ page, go }) => {
  const group = (name) => page.locator(".dodd-page details", { has: page.locator("summary", { hasText: name }) });
  const open = (name) => group(name).evaluate((e) => e.open);
  await go(url());
  await group("This week").locator("summary").click();
  await eventually(async () => assert.equal(await open("This week"), false));
  await page.reload();
  await settle(page);
  assert.deepEqual([await open("This week"), await open("Overdue"), new URL(page.url()).search], [false, true, ""], "kept in the browser, not in the address");
  assert.equal((await expectCount(page))[0], 24, "a closed group is still counted");
  await go(url(`?task=${id("ATLAS-142")}`));
  assert.equal(await open("This week"), true, "a link to a task in a closed group shows it");
  assert.ok(await row(page, RETRY).isVisible());
  await page.keyboard.press("Escape");
  await eventually(async () => assert.equal(await open("This week"), false, "and leaves it as it was kept"));
  await group("This week").locator("summary").click();
  await eventually(async () => assert.equal(await open("This week"), true));
});

// Check 5: a file that can't be read is a row that says so. No project counts it.
flow("tasks.broken", desktop, async ({ page, go }) => {
  const file = fileOf(ws, 900);
  try {
    fs.writeFileSync(file, "---\nid: T-0900\ntitle: [\n<<<<<<< HEAD\ndue: 2026-01-01\n---\n");
    await go(url());
    assert.deepEqual([await expectCount(page), (await headers(page))[0]], [[25, 62], "Can't be read · 1"]);
    const said = await rows(page).first().innerText();
    assert.match(said, /content\/tasks\/T-0900-task\.md/);
    assert.match(said, /File can't be read/);
    assert.doesNotMatch(said, /[Oo]verdue|Jan|Me\b|To do/);
    await expectAccessible(page);
    await rows(page).first().click();
    await panel(page).locator("summary", { hasText: "Details" }).waitFor();
    await settled(page);
    await panel(page).locator("summary", { hasText: "Details" }).click();
    await panel(page).getByText(/Repair the file by hand/).first().waitFor();
    await panel(page).getByRole("heading", { name: "Damaged task file" }).waitFor();
    await panel(page).getByText("Its file is damaged, so nothing can be changed here. Repair it by hand: content/tasks/T-0900-task.md").waitFor();
    await go(url("?unfiled=1"));
    assert.deepEqual(await expectCount(page), [0, 62], "nobody knows that it has no project");
    await page.getByText("1 task file can't be read: content/tasks/T-0900-task.md").waitFor();
  } finally {
    fs.rmSync(file, { force: true });
  }
  await eventually(async () => assert.equal(await page.getByText("task file can't be read").count(), 0, "the page follows the repair"));
  const project = path.join(ws, "content/projects/broken-kite");
  try {
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "project.yaml"), "version: [\n");
    await go(url());
    await page.getByText("Some project files can't be read, so a task may be missing from a project or stand under its former name.").first().waitFor();
    await page.getByText("content/projects/broken-kite/project.yaml can't be read or has a mistake in it (line 2). Correct the file, then retry.").first().waitFor({ state: "attached" });
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

// Check 8 and the widths of the design: the list alone, and with a task beside it.
flow("tasks.widths", desktop, async ({ page, go }) => {
  await go(url("?status=all"));
  await expectWidths(page);
  // A long key moves the titles of every group, so they still stand under each other.
  const starts = () => rows(page).locator("[data-part='title']").evaluateAll((all) => [...new Set(all.map((e) => Math.round(e.getBoundingClientRect().x)))]);
  const [short] = await starts();
  try {
    writeTask(ws, 900, { key: "LONGESTKEY-10452", title: "One with a long key", project: "ATLAS", due: 1 });
    await go(url());
    await row(page, "LONGESTKEY-10452").waitFor();
    const at = await starts();
    assert.ok(at.length === 1 && at[0] > short, `the titles start at ${at}, and at ${short} without it`);
  } finally {
    fs.rmSync(fileOf(ws, 900), { force: true });
  }
  await go(url(`?task=${id("ATLAS-142")}`));
  for (const width of [1280, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    await expectNotClipped(page);
    const at = await page.evaluate(() => {
      const [list, side] = ["list", "panel"].map((part) => document.querySelector(`.dodd-page > [data-part='${part}']`).getBoundingClientRect());
      return { apart: side.left - list.right, end: innerWidth - side.right, top: side.top, bottom: innerHeight - side.bottom, over: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(at.apart >= 0 && Math.abs(at.end) < 1 && Math.abs(at.top - 103) < 2 && Math.abs(at.bottom) < 2 && at.over < 1, `at ${width}px: ${JSON.stringify(at)}`);
  }
});

// Check 9: as many tasks as a real workspace has, over 430.
// The limit is for the list, not for the computer: a runner that has to share its processors draws everything late (1755 ms at best of
// four, where 400 to 900 ms is usual). So the same page with its usual 61 tasks is timed first, and a machine that takes long over those
// gets two and a half times that for 461. Up to 600 ms for the small list the limit is 1500 ms as before.
// The price: a page that got slower at every length raises its own limit, as a slow machine does.
flow("tasks.many", desktop, async ({ page, go, t }) => {
  let clean = () => {};
  try {
    await page.addInitScript(() => {
      const look = new MutationObserver(() => {
        if (!document.querySelector(".dodd-page [data-part='rows'] .dodd-row")) return; // not the empty ones of the first load
        globalThis.firstRow = performance.now();
        look.disconnect();
      });
      look.observe(document, { childList: true, subtree: true });
    });
    const loads = async () => {
      const times = [];
      for (let i = 0; i < 4; i++) {
        await go(url("?status=all"));
        times.push(Math.round(await page.evaluate(() => globalThis.firstRow)));
      }
      return times;
    };
    const few = await loads();
    assert.deepEqual(await expectCount(page), [61, 61]);
    clean = writeMany(ws, 400);
    const times = await loads();
    assert.deepEqual(await expectCount(page), [461, 461]);
    const limit = Math.max(1500, 2.5 * Math.min(...few));
    const said = `461 tasks, first rows after ${times.join(", ")} ms (61 tasks: ${few.join(", ")} ms; limit ${limit} ms)`;
    t.diagnostic(said);
    assert.ok(Math.min(...times) < limit, said);
    const before = Date.now();
    await search(page).fill("T-1396");
    await eventually(async () => assert.equal(await count(page), "1 of 461"));
    t.diagnostic(`a search over them: ${Date.now() - before} ms`);
  } finally {
    clean();
  }
});
