// The page kit (components/page) in a real browser, on its example page (app/page-kit): address, count, states, focus, width.
import assert from "node:assert/strict";
import { count, expectAccessible, expectCount, expectKeyboard, expectWidths, focused, links, openedRow, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const URL_ = "/page-kit";
const desktop = { kinds: ["desktop"] };
const show = (ctx, base, state) => ctx.addCookies([{ name: "dodd-example", value: state, url: base }]);
const search = (page) => page.getByRole("searchbox", { name: "Search tasks" });
/** Choose in a dropdown of the toolbar. */
const choose = async (page, filter, option) => {
  await page.getByRole("combobox", { name: filter, exact: true }).click();
  // A project has its name after its key, with a space between them for a screen reader.
  await page.getByRole("option", { name: filter === "Project" ? new RegExp(`^${option} \\S`) : option, exact: true }).click();
};
const says = (page, words) => eventually(async () => assert.equal(await count(page), words));

flow("page-kit.address", desktop, async ({ page, go }) => {
  await openList(page, go, "/projects");
  await go(URL_);
  assert.deepEqual(await expectCount(page), [12, 14]);
  await search(page).pressSequentially("retry failed", { delay: 5 });
  await choose(page, "Status", "All");
  await choose(page, "Sort", "Title");
  await eventually(() => assert.equal(new URL(page.url()).search, "?q=retry+failed&status=all&sort=title"));
  assert.deepEqual(await expectCount(page), [2, 14]);
  const before = await links(page).allTextContents();
  await page.reload();
  await eventually(async () => assert.deepEqual(await links(page).allTextContents(), before, "a reload shows the same list"));
  assert.equal(await search(page).inputValue(), "retry failed");
  await page.goBack();
  await page.waitForURL("**/projects");
  // A shared link with two projects: the button names both.
  await go(`${URL_}?project=ATLAS,none`);
  assert.equal(await page.getByRole("combobox", { name: "Project", exact: true }).innerText(), "Project: ATLAS, No project");
  await expectCount(page);
});

// D66: no line at the left edge of the open row or of a list's option, also not in the older lists that open over a page of the kit.
flow("page-kit.no-edge", desktop, async ({ page, go }) => {
  const edge = (locator) => locator.evaluate((e) => [getComputedStyle(e).boxShadow, getComputedStyle(e).borderLeftWidth, getComputedStyle(e, "::before").content]);
  const none = ["none", "0px", "none"];
  await openList(page, go, URL_);
  const filter = page.getByRole("combobox", { name: "Status", exact: true });
  await filter.press("ArrowDown");
  assert.deepEqual(await edge(page.locator(".dodd-options [data-active]")), none);
  await page.keyboard.press("Escape");
  await eventually(async () => assert.deepEqual([await focused(page), await filter.getAttribute("aria-expanded")], ["Status", "false"], "Escape closes the list only"));
  await page.keyboard.press("Control+k");
  assert.deepEqual(await edge(page.locator("#palette-results [aria-selected='true']")), none);
});

// What a list is searched for can be read when the cursor has left the field, on every list, also with the filters open.
flow("page-kit.search-read", { kinds: ["phone"], timeout: 180_000 }, async ({ page, go }) => {
  const words = "retry failed";
  const lost = [];
  for (const route of ["/tasks", "/tasks?view=board", "/missions", "/roadmaps", "/roadmaps/2026-q4-atlas-recovery", "/projects", "/inbox", "/library", "/sessions"]) {
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await go(`${route}${route.includes("?") ? "&" : "?"}q=${encodeURIComponent(words)}`);
      const field = page.locator("main .dodd-toolbar").getByRole("searchbox");
      await eventually(async () => assert.equal(await field.inputValue(), words, route));
      const filters = page.locator("main .dodd-toolbar").getByRole("button", { name: /^Filters/ });
      for (const open of [false, true]) {
        if (open && !(await filters.count())) continue;
        if (open) await filters.tap();
        const [text, room] = await field.evaluate((e) => {
          const style = getComputedStyle(e), pen = document.createElement("canvas").getContext("2d");
          pen.font = style.font;
          return [pen.measureText(e.value).width, e.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)];
        });
        if (text > room) lost.push(`${route} at ${width}${open ? ", filters open" : ""}: ${Math.round(room)} of ${Math.round(text)}px`);
      }
    }
  }
  assert.deepEqual(lost, []);
});

flow("page-kit.keyboard", {}, async ({ page, phone, go }) => {
  await openList(page, go, `${URL_}?q=t`);
  if (!phone) await expectKeyboard(page);
  await expectAccessible(page);
});

flow("page-kit.widths", { kinds: ["desktop"], timeout: 180_000 }, async ({ page, ctx, base, go }) => {
  await show(ctx, base, "many");
  await openList(page, go, URL_);
  await expectWidths(page);
  // A scrollbar that takes room, which the test browser hides: the rows stay in line.
  await page.addStyleTag({ content: ".page-container { border-inline-end: 10px solid; }" });
  await expectWidths(page, [1024, 1920, 2560]);
});

flow("page-kit.more", desktop, async ({ page, ctx, base, go }) => {
  await show(ctx, base, "many");
  await go(`${URL_}?status=all`);
  assert.deepEqual([await expectCount(page), await rows(page).count()], [[120, 120], 50], "it says how many are found, not how many are drawn");
  await page.getByRole("button", { name: "Show 50 more" }).click();
  const drawn = async (n) => eventually(async () => assert.equal(await rows(page).count(), n));
  await drawn(100);
  const row = links(page).nth(80);
  await row.scrollIntoViewIfNeeded();
  const top = () => page.locator(".page-container").evaluate((e) => e.scrollTop);
  const [name, was] = [await row.textContent(), await top()];
  await row.click();
  await openedRow(page);
  await page.goBack();
  await eventually(async () => assert.deepEqual([await focused(page), Math.abs((await top()) - was) < 2], [name, true], "Back finds the row where it was"));
  // The same after the record was read again: Next then forgets the list, so the one of loading.tsx comes before the real one.
  await row.press("Enter");
  await openedRow(page);
  await Promise.all([page.waitForResponse((r) => r.url().includes("_rsc=") && r.url().includes("/T-")), page.getByRole("button", { name: "Read again" }).click()]);
  await page.getByText("Read 2 times").waitFor();
  await page.goBack();
  await eventually(async () => assert.deepEqual([await focused(page), Math.abs((await top()) - was) < 2, await rows(page).count()], [name, true, 100], "Back after a refresh finds it, too"));
  // Forward and Back again: nobody pressed a row this time.
  await page.goForward();
  await openedRow(page);
  await page.goBack();
  await eventually(async () => assert.deepEqual([await focused(page), Math.abs((await top()) - was) < 2, await rows(page).count()], [name, true, 100], "Back, Forward, Back finds it, too"));
  // With the key: this button stands where "Show 50 more" was, and a press there within half a second counts as a double click.
  await page.getByRole("button", { name: "Show 20 more" }).press("Enter");
  await drawn(120);
  assert.equal(await focused(page), "That's everything");
  await expectCount(page);
});

flow("page-kit.states", {}, async ({ page, ctx, base, phone, go }) => {
  await show(ctx, base, "failed");
  await go(URL_);
  const alert = page.locator(".dodd-page").getByRole("alert");
  assert.match(await alert.textContent(), /Tasks can't be read/);
  assert.deepEqual([await count(page), await page.locator(".dodd-empty").count()], ["Count unavailable", 0]);
  await show(ctx, base, "ready");
  await page.getByRole("button", { name: "Retry" }).focus();
  await page.keyboard.press("Enter");
  await says(page, "12 of 14");
  await eventually(async () => assert.equal(await focused(page), "Tasks", "focus goes on to the list"));

  await show(ctx, base, "partial");
  await go(URL_);
  await page.getByText("2 tasks can't be read").waitFor();
  assert.deepEqual(await expectCount(page), [12, 14]);

  await show(ctx, base, "empty");
  await go(URL_);
  await page.getByText("No tasks yet").waitFor();

  await show(ctx, base, "ready");
  await go(`${URL_}?q=nothing-has-this`);
  await page.getByText("No tasks match these filters").waitFor();
  // The rows come up under the button: the second press of a double click must not open one.
  await page.getByRole("button", { name: "Clear filters" }).dblclick();
  await says(page, "12 of 14");
  assert.deepEqual([new URL(page.url()).pathname + new URL(page.url()).search, await focused(page)], [URL_, "Search tasks"]);

  await show(ctx, base, "fixed");
  await go(`${URL_}?project=BOREAL&status=all`);
  const [n, m] = await expectCount(page);
  assert.deepEqual([n, n < 14, await page.getByRole("combobox", { name: "Project", exact: true }).count()], [m, true, 0]);

  await show(ctx, base, "grouped");
  await go(`${URL_}?status=all`);
  assert.deepEqual([await page.locator(".dodd-page").getByRole("heading").count(), (await expectCount(page))[0]], [3, 14]);
  await go(URL_);
  assert.equal(await page.getByText("1 of 5", { exact: true }).count(), 1, "a group's progress also counts the rows that a filter hides");
  if (phone) await expectAccessible(page);
});

flow("page-kit.refresh", desktop, async ({ page, ctx, base, go }) => {
  await page.addInitScript(() => {
    globalThis.EventSource = class { constructor() { globalThis.exampleChanged = () => this.onmessage?.({}); globalThis.exampleBack = () => { this.onerror?.({}); this.onopen?.({}); }; } close() {} };
  });
  const changed = async (state) => { await show(ctx, base, state); await page.evaluate(() => globalThis.exampleChanged()); };
  await go(`${URL_}?status=all&sort=title`);
  await says(page, "14 of 14");
  await search(page).pressSequentially("part");
  await changed("fewer");
  await search(page).pressSequentially(" 2", { delay: 30 });
  await says(page, "7 of 12");
  assert.deepEqual([await search(page).inputValue(), await focused(page)], ["part 2", "Search tasks"], "typed text and focus stay");

  // The events are back, but the server is not quite: Next would answer a failed refresh by loading the whole page anew.
  await page.evaluate(() => { globalThis.same = true; });
  const reads = /api\/health|_rsc=/;
  await page.route(reads, (r) => r.fulfill({ status: 502, body: "Bad gateway" }), { times: 1 });
  const refused = page.waitForResponse((r) => r.status() === 502);
  await show(ctx, base, "ready");
  await page.evaluate(() => globalThis.exampleBack());
  await refused;
  await page.waitForTimeout(500);
  assert.deepEqual([await page.evaluate(() => globalThis.same), await search(page).inputValue(), await focused(page)], [true, "part 2", "Search tasks"], "one 502 loads nothing anew");
  await says(page, "7 of 12");
  await page.evaluate(() => globalThis.exampleBack());
  await eventually(async () => assert.notEqual((await expectCount(page))[1], 12, "the next one reads it again"));

  await search(page).fill("");
  await changed("ready");
  await says(page, "14 of 14");
  const row = page.getByRole("link", { name: "Write the release notes", exact: true });
  const next = await links(page).nth((await links(page).allTextContents()).indexOf("Write the release notes") + 1).textContent();
  await row.focus();
  await changed("fewer");
  await says(page, "12 of 12");
  assert.ok(await focused(page), "focus is not lost with its row");
  assert.equal(await links(page).filter({ hasText: next }).first().isVisible(), true);

  await changed("failed");
  await page.getByText("Tasks can't be read now").waitFor();
  assert.equal(await rows(page).count(), 12, "the rows from before stay");
});

flow("page-kit.first-load", {}, async ({ page, ctx, base }) => {
  await show(ctx, base, "slow");
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(URL_, { waitUntil: "commit" });
  await page.locator(".dodd-skeleton .dodd-row").first().waitFor();
  await rows(page).locator("a").first().waitFor();
  await says(page, "12 of 14");
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);

  // The toolbar works before the rows are there: what is typed and the project of a link stay. The rows come late enough for a busy machine.
  await show(ctx, base, "slower");
  await page.goto(`${URL_}?project=ATLAS`, { waitUntil: "commit" });
  await search(page).waitFor();
  await page.waitForFunction(() => Object.keys(document.querySelector(".dodd-page input[type='search']") ?? {}).some((k) => k.startsWith("__reactFiber")));
  await search(page).pressSequentially("retry");
  assert.equal(await rows(page).locator("a").count(), 0, "the rows are still on their way");
  await eventually(async () => assert.equal(await page.locator(".dodd-skeleton").filter({ visible: true }).count(), 1, "one placeholder is seen")); // a hidden second one is there while the page takes the place of its frame
  await says(page, "1 of 14");
  assert.deepEqual([await search(page).inputValue(), await focused(page), new URL(page.url()).search], ["retry", "Search tasks", "?project=ATLAS&q=retry"]);
});

flow("page-kit.loading-copy", desktop, async ({ page, go }) => {
  await go(`${URL_}?status=all`);
  await links(page).first().press("Enter");
  await openedRow(page);
  // After this Next has forgotten the list, so Back shows the one of loading.tsx until the page is there.
  await page.getByRole("button", { name: "Read again" }).click();
  await page.getByText("Read 2 times").waitFor();
  await page.route((url) => url.pathname === URL_ && url.searchParams.has("_rsc"), async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue().catch(() => {});
  });
  await page.evaluate(() => history.back());
  await page.locator(".dodd-page .dodd-skeleton").waitFor();
  await search(page).pressSequentially("rety");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator(".dodd-page .dodd-skeleton").count(), 1, "the page is still on its way");
  await rows(page).first().waitFor();
  await page.keyboard.press("r");
  await says(page, "2 of 14");
  assert.deepEqual([await search(page).inputValue(), await focused(page)], ["retry", "Search tasks"], "typing goes on where it was");
});

flow("page-kit.midnight", desktop, async ({ page, go }) => {
  await page.clock.install();
  await go(URL_);
  await says(page, "12 of 14");
  let asked = 0;
  page.on("request", (r) => { const url = new URL(r.url()); if (url.pathname === URL_ && url.searchParams.has("_rsc")) asked++; });
  await page.clock.fastForward(61_000);
  await page.waitForTimeout(500);
  assert.equal(asked, 0, "a minute alone reads nothing");
  await page.clock.fastForward(24 * 3_600_000);
  await eventually(() => assert.equal(asked, 1, "the day after, the page is read again"));
});

flow("page-kit.frame-first", desktop, async ({ base }) => {
  const res = await fetch(base + URL_, { headers: { cookie: "dodd-example=slow" } });
  const text = new TextDecoder();
  let html = "";
  for await (const part of res.body) {
    html += text.decode(part, { stream: true });
    if (html.includes("Page kit</h1>")) break;
  }
  for (const words of ["Page kit</h1>", "Search tasks", "Create task", "Loading tasks"]) assert.ok(html.includes(words), `"${words}" is sent before the rows are read`);
  assert.ok(!html.includes("Retry failed payouts"));
});

flow("page-kit.phone", { kinds: ["phone"] }, async ({ page, go }) => {
  await go(URL_);
  const width = () => search(page).evaluate((e) => e.getBoundingClientRect().width);
  await search(page).focus();
  await eventually(async () => assert.ok((await width()) > 330, "the search takes the line while it is typed in"));
  await search(page).blur();
  await eventually(async () => assert.ok((await width()) < 200, "and gives it back"));
  await page.getByRole("button", { name: "Filters · 1" }).click(); // only the open tasks, from the start
  await says(page, "12 of 14");
  await page.getByRole("radiogroup", { name: "Owner" }).getByRole("radio", { name: "Me" }).press("Space"); // a key: the dropdown's list opens over this chip, and the toolbar refuses a second press there for half a second
  await choose(page, "Project", "ATLAS");
  await page.getByRole("button", { name: "Filters · 3" }).waitFor();
  await expectCount(page);
  await expectAccessible(page);
});

flow("page-kit.touch", { kinds: ["tablet"] }, async ({ page, go }) => {
  // The menu, the tabs and the search of the top bar have the size of a finger on a tablet, and in the narrow menu, too.
  const small = () => page.evaluate(() => [...document.querySelectorAll(".dodd-rail [data-part='entry'], .dodd-tabs > a, .topbar [data-part='search']")]
    .map((e) => ({ name: e.getAttribute("aria-label") ?? e.textContent, box: e.getBoundingClientRect() })).filter(({ box }) => box.width && (box.width < 43.5 || box.height < 43.5)).map(({ name, box }) => `${name} ${box.width}x${box.height}`));
  for (const width of [768, 1180]) {
    await page.setViewportSize({ width, height: 1024 });
    await go("/library/health");
    assert.ok(await page.locator(".dodd-rail [data-part='entry']").count() > 5 && await page.locator(".dodd-tabs > a").count() > 1);
    assert.deepEqual(await small(), [], `at ${width}px`);
    const over = await page.locator(".dodd-rail").evaluate((e) => e.scrollWidth - e.clientWidth);
    assert.ok(over <= 0, "nothing in the menu is cut off at its side");
  }
  // The open filters stand beside each other where there is room.
  await page.setViewportSize({ width: 800, height: 1024 });
  await go(URL_);
  await page.getByRole("button", { name: "Filters · 1" }).click();
  const box = page.locator(".dodd-toolbar [data-part='filters'][data-open]");
  const high = (await box.boundingBox()).height;
  assert.ok(high < 140, `the filters take ${high}px`);
  assert.equal(await box.getByRole("radiogroup").filter({ visible: true }).count(), 0, "dropdowns, not chips");
});

flow("page-kit.top-bar", { kinds: ["tablet"] }, async ({ page, go }) => {
  await go(URL_);
  // A long title leaves room for the line beside it, and tabs that don't fit fade.
  const parts = () => page.evaluate(() => ["[data-part='heading']", "h1", "p"].map((s) => { const r = document.querySelector(`.topbar ${s}`).getBoundingClientRect(); return { width: r.width, top: r.top, end: r.right }; }));
  await page.evaluate(() => { document.querySelector(".topbar h1").textContent = "A record with a very long name ".repeat(6); });
  const [bar, , line] = await parts();
  assert.ok(line.width > bar.width * 0.2 && line.top < bar.top + 30, `the line beside the title: ${JSON.stringify([bar, line])}`);
  // A short line leaves the rest to the title.
  await page.evaluate(() => { document.querySelector(".topbar p").textContent = "2 open"; });
  const [whole, title, short] = await parts();
  assert.ok(title.width > whole.width * 0.7 && Math.abs(short.end - whole.end) <= 2, JSON.stringify([whole, title, short]));
  await go("/system");
  const tabs = page.locator(".canvas > .dodd-tabs");
  await tabs.evaluate((e) => { e.style.width = "300px"; });
  await eventually(async () => assert.match(await tabs.evaluate((e) => getComputedStyle(e).maskImage), /gradient/));
});
