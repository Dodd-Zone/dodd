// The rows and lists of @dodd/ui in a real browser: targets, states, columns, narrow places, folds.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { check, rgb, style } from "../lib/examples.mjs";

const boxes = (locator) => locator.evaluateAll((els) => els.map((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height, right: x + width, bottom: y + height }; }));
const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;
const pseudo = (locator, which, prop) => locator.evaluate((e, [w, p]) => getComputedStyle(e, w)[p], [which, prop]);
/** The left edges of one kind of slot, a row each. */
const lefts = async (list, part) => (await boxes(list.locator(`.dodd-row > [data-part=${part}]`))).map((b) => Math.round(b.x));
const same = (numbers) => new Set(numbers).size === 1;
const centre = async (locator) => { await locator.scrollIntoViewIfNeeded(); const [b] = await boxes(locator); return [b.x + b.width / 2, b.y + b.height / 2]; };
const tips = (page) => page.locator("[data-row-tip]:popover-open").allTextContents();
const EXACT = "22 Dec 2026, 13:53";
const COUNTS = "70 done · 12 running · 3 waiting · 247 to do";
/** The long list of the examples, drawn as a server sends it and taken over. */
const many = async (ex, count) => {
  const host = ex("row", "many-rows");
  await host.getByRole("button", { name: `Draw ${count} rows` }).click();
  await host.locator(".dodd-row").nth(count - 1).locator("[data-part=progress][data-js]").waitFor({ state: "attached" });
  return host.locator(".dodd-rows");
};

describe("Rows", { concurrency: true }, () => {
  check("a press anywhere on the row opens it once; a press on a control never does", async ({ page, ex, events }) => {
    const row = ex("row", "with-controls").locator(".dodd-row");
    await row.scrollIntoViewIfNeeded();
    const [box] = await boxes(row);
    const drain = async () => { const all = await events(); await page.evaluate(() => { globalThis.doddEvents.length = 0; }); return all; };
    await page.mouse.click(box.x + box.width / 2, box.bottom - 3);
    assert.deepEqual(await drain(), ["host click", "open #nightly"], "the empty part of the row");
    const [status] = await boxes(row.locator("[data-part=status]"));
    await page.mouse.click(status.x + 20, status.y + status.height / 2);
    assert.deepEqual(await drain(), ["host click", "open #nightly"], "the status is no control");
    await row.getByRole("checkbox", { name: "Pick" }).click();
    await row.getByText("Pick", { exact: true }).click();
    assert.deepEqual(await drain(), ["picked true", "picked false"]);
    await row.getByRole("switch").click();
    assert.deepEqual(await drain(), ["switched false"]);
    await row.getByRole("button", { name: "Copy name" }).click();
    assert.deepEqual(await drain(), ["copied"]);
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Run now" }).click();
    assert.deepEqual(await drain(), ["menu run"]);
    await row.getByRole("link", { name: "2 waiting" }).click();
    await row.getByRole("link", { name: "Weekly improve" }).click();
    assert.deepEqual(await drain(), ["open #waiting", "open #requester"]);
    // The gap between two controls belongs to them. "Copied" is wider than the icon and goes after 2 seconds, which moves the switch.
    await row.locator("[data-result=copied]").waitFor({ state: "detached" });
    const [copy] = await boxes(row.locator("[data-part=actions] button").first());
    await page.mouse.click(copy.x - 4, copy.y + copy.height / 2);
    assert.deepEqual(await drain(), []);
  });

  check("a native select is pressed, not the row; a double click on a button that turns into words does not open it", async ({ page, ex, events }) => {
    const row = ex("row", "controls-that-change").locator(".dodd-row").first();
    await row.scrollIntoViewIfNeeded();
    const hit = await row.locator("select").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e; }));
    assert.deepEqual(hit, [true, true]);
    const [save] = await boxes(row.getByRole("button", { name: "Save" }));
    await page.mouse.dblclick(save.x + save.width / 2, save.y + save.height / 2);
    await row.getByText("Saved").waitFor();
    assert.deepEqual(await events(), ["saved"]);
  });

  check("a menu stays open, with its focus, when another part of the row goes", async ({ page, ex }) => {
    const row = ex("row", "controls-that-change").locator(".dodd-row").last();
    await row.getByRole("button", { name: "Draft actions" }).click();
    await row.getByText("File can't be read").waitFor();
    assert.equal(await row.getByRole("menuitem", { name: "Open" }).isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("role")), "menuitem");
  });

  check("a checkbox and a switch keep their presses from a clickable box around them", async ({ page, ex, events }) => {
    const box = ex("row", "controls-in-a-clickable-box");
    await box.getByText("Pick this one").click();
    await box.getByRole("switch").click();
    await box.getByRole("checkbox").focus();
    await page.keyboard.press("Space");
    assert.equal(await box.getByRole("checkbox").isChecked(), false, "they still work: ticked, then cleared with the keyboard");
    assert.equal(await box.getByRole("switch").isChecked(), false);
    assert.deepEqual(await events(), []);
    await box.getByText("beside them").click();
    assert.deepEqual(await events(), ["box pressed"]);
  });

  check("keyboard: the title first, then each control; the ring goes around the row", async ({ page, ex, events }) => {
    const row = ex("row", "with-controls").locator(".dodd-row");
    const order = [];
    await row.getByRole("checkbox").focus();
    for (let i = 0; i < 7; i += 1) {
      await page.keyboard.press("Tab");
      order.push(await page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent));
    }
    assert.deepEqual(order.slice(0, 4), ["Nightly backup", "Weekly improve", "2 waiting", "Nightly backup"]);
    assert.match(order.slice(4).join(" "), /Copy name.*More actions/);
    const title = row.getByRole("link", { name: "Nightly backup" });
    await title.focus();
    assert.deepEqual([await pseudo(title, "::after", "outlineStyle"), await pseudo(title, "::after", "outlineColor")], ["solid", rgb("emerald")]);
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["host click", "open #nightly"]);
  });

  check("states: the bar stands on every selected row, and hover, read-only, no link and a fault differ by more than colour", async ({ page, ex }) => {
    const rows = ex("row", "states").locator(".dodd-row");
    const [plain, selected, readOnly, noLink, fault] = [0, 1, 2, 3, 4].map((i) => rows.nth(i));
    for (const row of [selected, ex("row-preset", "task").locator("[data-selected]")]) {
      assert.deepEqual([await pseudo(row, "::before", "width"), await pseudo(row, "::before", "backgroundColor"), await style(row, "backgroundColor")], ["2px", rgb("emerald"), rgb("selected")]);
      assert.equal(await row.locator("[aria-current=true]").count(), 1);
    }
    assert.equal(await pseudo(plain, "::before", "content"), "none");
    await plain.hover();
    assert.deepEqual([await style(plain, "backgroundColor"), await style(plain.getByRole("link"), "textDecorationLine")], [rgb("hover"), "underline"]);
    await noLink.hover();
    assert.deepEqual([await style(noLink, "backgroundColor"), await noLink.getByRole("link").count()], ["rgba(0, 0, 0, 0)", 0]);
    assert.notEqual(await style(noLink.locator("[data-part=title]"), "fontWeight"), await style(plain.locator("[data-part=title]"), "fontWeight"));
    await readOnly.getByText("read-only", { exact: true }).waitFor();
    await fault.getByText("File can't be read").waitFor();
    // A list that draws its dividers with a border colour does not recolour the bar.
    await page.addStyleTag({ content: ".dodd-row { border-color: rgb(255, 0, 0) !important; }" });
    assert.equal(await pseudo(selected, "::before", "backgroundColor"), rgb("emerald"));
  });

  check("a line is 48px high, a title of two lines makes it grow, and a longer one is cut", async ({ ex }) => {
    const heights = (await boxes(ex("row", "states").locator(".dodd-row"))).map((b) => b.height);
    assert.deepEqual(heights.slice(0, 3), [48, 48, 48]);
    const titles = await boxes(ex("row", "odd-data").locator("[data-part=title]"));
    const mains = await boxes(ex("row", "odd-data").locator("[data-part=main]"));
    assert.ok(mains[0].width >= 700, `a long reason leaves the titles ${mains[0].width}px`);
    assert.ok(titles.every((t) => t.height <= 40), JSON.stringify(titles.map((t) => t.height)));
    const [first] = await boxes(ex("row-preset", "project").locator(".dodd-row").first());
    assert.ok(first.height >= 56, String(first.height));
  });

  // 750px is what a list has left at 1024 beside the open menu.
  for (const width of [750 + 82, 1024, 1920, 2560]) {
    check(`columns stand in line at ${width}px, inside a list and from group to group, and the list fills its place`, async ({ page, ex }) => {
      const context = await page.evaluate(() => innerWidth);
      assert.equal(context, width);
      for (const name of ["task", "project", "agenda", "mission", "roadmap"]) {
        const list = ex("row-preset", name).locator(".dodd-rows");
        for (const part of ["key", "main", "status"]) assert.ok(same(await lefts(list, part)), `${name}: ${part} ${await lefts(list, part)}`);
        const [outer] = await boxes(list);
        for (const row of await boxes(list.locator(".dodd-row"))) assert.ok(near(row.width, outer.width) && row.height < 120, name);
        const ends = await boxes(list.locator(".dodd-row > [data-part=status]"));
        assert.ok(ends.every((end) => near(end.right, outer.right - 12, 1)), `${name}: the last column ends at the edge`);
        if (name === "roadmap") {
          const words = await boxes(list.locator(".dodd-row > [data-part=status] > .dodd-status"));
          assert.ok(words.length === 4 && words.every((word) => near(word.right, outer.right - 12, 1)), `the status ends there too: ${words.map((w) => w.right)}`);
        }
        const mains = await boxes(list.locator("[data-part=main]"));
        assert.ok(mains.every((main) => main.width >= 140), `${name}: ${mains.map((m) => m.width)}`);
        const under = (await boxes(list.locator("[data-part=cell]").first()))[0].y > mains[0].y + 20;
        assert.equal(under, width <= 1024 && ["project", "mission", "roadmap"].includes(name), `${name}: metadata under the title`);
        if (under) assert.ok(near((await boxes(list.locator(".dodd-row").last().locator("[data-part=cell]:not(:empty)").first()))[0].x, mains[0].x), `${name}: it starts where the title does`);
      }
      const bars = await boxes(ex("row-preset", "mission").locator("[data-part=bar]"));
      assert.ok(same(bars.map((b) => Math.round(b.width))), JSON.stringify(bars));
      const groups = ex("group-header", "groups-of-tasks");
      for (const part of ["key", "main", "status"]) assert.ok(same(await lefts(groups, part)), `groups: ${part} ${await lefts(groups, part)}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling");
    }, { viewport: { width, height: 1080 } });
  }

  for (const width of [832, 1920]) {
    check(`roadmap at ${width}px: the bar stands under its title and the number under the bar`, async ({ ex }) => {
      const rows = ex("row-preset", "roadmap").locator(".dodd-row:not([data-fault])");
      const [titles, bars, figures] = await Promise.all(["title", "bar", "figure"].map((part) => boxes(rows.locator(`[data-part=${part}]`))));
      assert.equal(titles.length, 4);
      titles.forEach((title, i) => {
        assert.ok(bars[i].y >= title.bottom && figures[i].y >= bars[i].bottom, `row ${i}: from top to bottom`);
        assert.ok(near(bars[i].x, title.x) && near(figures[i].x, title.x), `row ${i}: from one left edge`);
        assert.ok(bars[i].width >= 140 && bars[i].width <= 720, `row ${i}: a bar of ${bars[i].width}px`);
      });
      assert.equal(await style(rows.first().locator("[data-part=figure]"), "textAlign"), "start");
      const [[row], [key], [cell]] = await Promise.all([rows.first(), rows.first().locator("[data-part=key]"), rows.first().locator("[data-part=cell]").first()].map(boxes));
      const centre = (b) => b.y + b.height / 2;
      if (width === 1920) assert.ok(near(centre(key), centre(row), 2) && near(centre(cell), centre(row), 2), "the columns are centred on both lines");
      else assert.ok(cell.y >= figures[0].bottom - 1, "the metadata stands under the number");
    }, { viewport: { width, height: 1080 } });
  }

  check("phone: rows are cards of at least 56px, nothing is cut off, and every target is 44px", async ({ page, ex }) => {
    for (const component of ["row", "row-preset", "disclosure", "group-header"]) {
      const wide = await page.locator(`[data-component=${component}] .ex-node *`).evaluateAll((els) => els
        .filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 0.5 && !e.closest("[popover]"))
        .map((e) => e.outerHTML.slice(0, 90)));
      assert.deepEqual(wide, [], component);
    }
    const cards = await boxes(page.locator("[data-component=row] .dodd-row, [data-component=row-preset] .dodd-row"));
    assert.ok(cards.length > 20 && cards.every((card) => card.height >= 56));
    const small = await page.locator(":is([data-component=row], [data-component=row-preset], [data-component=group-header], [data-component=disclosure]) :is(a[data-part=fact], summary, .dodd-choice, button:not([role=menuitem]))")
      .evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.height < 44 || r.width < 44); }).map((e) => e.outerHTML.slice(0, 90)));
    assert.deepEqual(small, []);
    // The parts of a card, from top to bottom; in a project the status stands beside the key.
    const tops = async (row, parts) => Promise.all(parts.map(async (part) => (await boxes(row.locator(`[data-part=${part}]`).first()))[0].y));
    const task = await tops(ex("row-preset", "task").locator(".dodd-row").first(), ["key", "main", "status"]);
    assert.deepEqual(task, [...task].sort((a, b) => a - b));
    const [key, main, status] = await tops(ex("row-preset", "project").locator(".dodd-row").first(), ["key", "main", "status"]);
    assert.ok(near(key, status, 4) && main > status, JSON.stringify([key, main, status]));
    const roadmap = await tops(ex("row-preset", "roadmap").locator(".dodd-row").first(), ["key", "status", "main", "progress", "cell"]);
    assert.ok(near(roadmap[0], roadmap[1], 4) && roadmap.slice(1).every((top, i, all) => i === 0 || top > all[i - 1]), JSON.stringify(roadmap));
    // The box of a title is as small as its text; its target is the card.
    const missed = await page.evaluate(() => {
      for (const open of document.querySelectorAll(":popover-open")) open.hidePopover(); // the examples of an open menu
      const cards = [...document.querySelectorAll(":is([data-component=row], [data-component=row-preset], [data-component=group-header]) .dodd-row[data-link]")].filter((e) => e.getClientRects().length);
      const names = cards.flatMap((card) => {
        card.scrollIntoView({ block: "center" });
        const at = (x, y) => document.elementFromPoint(x, y);
        const middle = (e) => { const b = e.getBoundingClientRect(); return at(b.x + b.width / 2, b.y + b.height / 2); };
        const r = card.getBoundingClientRect();
        const title = card.querySelector("[data-part=title]");
        const edges = [[4, 4], [r.width - 4, 4], [4, r.height - 4], [r.width - 4, r.height - 4]].every(([x, y]) => at(r.x + x, r.y + y) === title);
        const own = [...card.querySelectorAll("a:not([data-part=title]), button, input, select")].filter((e) => e.getClientRects().length);
        return edges && title.contains(middle(title)) && own.every((e) => { const hit = middle(e); return e.contains(hit) || hit.closest("label")?.contains(e); }) ? [] : [title.textContent];
      });
      return { cards: cards.length, controls: cards.filter((e) => e.querySelector("button")).length, grouped: cards.filter((e) => e.closest("details")).length, names };
    });
    assert.deepEqual(missed.names, []);
    assert.ok(missed.cards > 30 && missed.controls >= 3 && missed.grouped >= 9, JSON.stringify(missed));
  }, { view: "phone" });

  check("a narrow list on a wide screen is a list of cards too", async ({ ex }) => {
    const [plain, narrow] = await Promise.all(["task", "task-narrow"].map((name) => style(ex("row-preset", name).locator(".dodd-row").first(), "display")));
    assert.deepEqual([plain, narrow], ["grid", "flex"]);
    assert.equal(await style(ex("group-header", "groups-of-tasks-narrow").locator("summary"), "borderRadius"), "6px");
  });

  check("plain HTML: the same row, without a script", async ({ ex, plain }) => {
    const [a, b] = await Promise.all([ex("row", "states"), plain("row", "states")].map((e) => boxes(e.locator(".dodd-row"))));
    assert.deepEqual(a.map((r) => [r.width, r.height]), b.map((r) => [r.width, r.height]));
    const fold = plain("disclosure", "closed").locator("details");
    await fold.locator("summary").click();
    assert.equal(await fold.evaluate((e) => e.open), true);
  });

  check("disclosure: the whole header toggles, by pointer and by keyboard, and says its state", async ({ page, ex, events }) => {
    const fold = ex("disclosure", "closed").locator("details");
    const header = fold.locator("summary");
    await header.scrollIntoViewIfNeeded();
    const [box] = await boxes(header);
    assert.ok(box.height >= 44);
    await page.mouse.click(box.right - 3, box.y + 3);
    assert.equal(await fold.evaluate((e) => e.open), true);
    await header.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    assert.deepEqual(await events(), ["closed open", "closed closed", "closed open"]);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "SUMMARY");
    await ex("disclosure", "open").getByRole("heading", { level: 3, name: "Revision details" }).waitFor();
  });

  check("disclosure: opened before the script was ready, it follows the next press", async ({ ex }) => {
    const fold = ex("disclosure", "opened-before-the-script").locator("details");
    assert.equal(await fold.evaluate((e) => e.open), true);
    const seen = [];
    for (let i = 0; i < 3; i += 1) { await fold.locator("summary").click(); seen.push(await fold.evaluate((e) => e.open)); }
    assert.deepEqual(seen, [false, true, false]);
  });

  check("disclosure: the host decides, and focus inside a fold that closes goes to its header", async ({ page, ex, events }) => {
    const folds = ex("disclosure", "the-host-decides").locator("details");
    await folds.nth(0).locator("summary").click();
    assert.deepEqual([await events(), await folds.nth(0).evaluate((e) => e.open)], [["asked true"], false]);
    // The browser opens a fold by itself for a search in the page; the host may refuse that too.
    await folds.nth(0).evaluate((e) => { e.open = true; });
    await page.waitForFunction(() => globalThis.doddEvents.length === 2);
    assert.equal(await folds.nth(0).evaluate((e) => e.open), false);
    await folds.nth(1).getByRole("button", { name: "Close from inside" }).click();
    assert.equal(await folds.nth(1).evaluate((e) => e.open), false);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Closed by its content");
  });

  check("group header: one line between header and rows, and the bars of two groups line up", async ({ ex }) => {
    const groups = ex("group-header", "groups-of-tasks").locator("details");
    const [[header], [first]] = await Promise.all([boxes(groups.first().locator("summary")), boxes(groups.first().locator(".dodd-row").first())]);
    assert.ok(near(first.y, header.bottom - 1), JSON.stringify([header, first]));
    const bars = await boxes(groups.locator("summary [data-part=bar]"));
    assert.ok(same(bars.map((b) => Math.round(b.x))) && same(bars.map((b) => Math.round(b.width))), JSON.stringify(bars));
    assert.deepEqual(await groups.evaluateAll((els) => els.map((e) => e.open)), [true, true, false]);
  });

  check("forced colours: the selected bar and the ring are drawn in system colours", async ({ ex }) => {
    const selected = ex("row", "states").locator("[data-selected]");
    assert.notEqual(await pseudo(selected, "::before", "backgroundColor"), rgb("emerald"));
    const link = selected.getByRole("link");
    await link.focus();
    assert.equal(await pseudo(link, "::after", "outlineStyle"), "solid");
  }, { forcedColors: "active" });

  check("row tips: the time and the bar each show their own, inside the window, and never two", async ({ page, ex }) => {
    const rows = (await many(ex, 10)).locator(".dodd-row");
    const inside = async () => {
      const [tip] = await boxes(page.locator("[data-row-tip]:popover-open"));
      const [width, height] = await page.evaluate(() => [document.documentElement.clientWidth, innerHeight]);
      assert.ok(tip.x >= 0 && tip.y >= 0 && tip.right <= width && tip.bottom <= height, JSON.stringify(tip));
      return tip;
    };
    for (const row of [rows.first(), rows.last()]) {
      await row.evaluate((e) => e.scrollIntoView({ block: "end" })); // the lowest it can be, so the tip has to go above
      for (const [part, text] of [[".dodd-time time", EXACT], [".dodd-progress [data-part=bar]", COUNTS], [".dodd-progress [data-part=figure]", COUNTS]]) {
        await page.mouse.move(...await centre(row.locator(part)));
        assert.deepEqual(await tips(page), [text], part);
        await inside();
      }
      await page.mouse.move(...await centre(row.locator("[data-part=name]")));
      assert.deepEqual(await tips(page), [], "off the text");
      await page.mouse.move(...await centre(row.locator(".dodd-time")));
      await page.mouse.move(1, 1);
      assert.deepEqual(await tips(page), [], "off the row");
    }
    // Down a column, from one text past the tip to the next.
    for (const i of [2, 3, 5]) {
      await page.mouse.move(...await centre(rows.nth(i).locator("[data-part=bar]")));
      assert.deepEqual([await tips(page), await rows.nth(i).locator("[data-row-tip]:popover-open").count()], [[COUNTS], 1], `row ${i}`);
    }
    // A time at the right edge of the window.
    const time = rows.nth(2).locator(".dodd-time");
    await page.mouse.move(1, 1);
    await time.evaluate((e) => { e.closest(".dodd-row").style.translate = `${document.documentElement.clientWidth - e.getBoundingClientRect().right}px`; });
    await page.mouse.move(...await centre(time));
    const tip = await inside();
    assert.ok(tip.right > (await boxes(time))[0].right - 40, "it stands by its text");
  });

  check("row tips: the mouse may rest on a tip and press through it, and no tip is left behind", async ({ page, ex, events }) => {
    const rows = (await many(ex, 10)).locator(".dodd-row");
    /** The titles of the rows whose tip shows. */
    const open = () => page.evaluate(() => [...document.querySelectorAll("[data-row-tip]:popover-open")].map((tip) => tip.closest(".dodd-row").querySelector("[data-part=name]").textContent));
    const settles = (titles) => page.waitForFunction((want) => [...document.querySelectorAll("[data-row-tip]:popover-open")].map((tip) => tip.closest(".dodd-row").querySelector("[data-part=name]").textContent).join() === want, titles.join());
    /** Puts the mouse on a row's time, then on the lower end of its tip. */
    const onto = async (row) => {
      await page.mouse.move(1, 1);
      await row.evaluate((e) => e.scrollIntoView({ block: "center" }));
      const time = row.locator(".dodd-time time");
      await page.mouse.move(...await centre(time));
      const [[tip], [text]] = await Promise.all([boxes(page.locator("[data-row-tip]:popover-open")), boxes(time)]);
      await page.mouse.move(tip.x + 4, (text.bottom + tip.y) / 2);
      assert.deepEqual(await tips(page), [EXACT], "in the gap");
      await page.mouse.move(tip.x + 4, tip.bottom - 3);
      return [tip.x + 4, tip.bottom - 3];
    };
    let at = await onto(rows.nth(2));
    const over = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest(".dodd-row")?.querySelector("[data-part=name]").textContent, at);
    assert.deepEqual([over, await open()], ["Stream 4", ["Stream 3"]], "over the next row, and it stays");
    await page.mouse.click(...at);
    assert.deepEqual([await events(), await open()], [["open #n-4"], []]);
    // Off the tip: what is under the mouse counts again, another text or none.
    at = await onto(rows.nth(2));
    await page.mouse.move(at[0], at[1] + 8);
    assert.deepEqual(await open(), ["Stream 4"]);
    await onto(rows.nth(2));
    await page.mouse.move(...await centre(rows.nth(3).locator("[data-part=name]")));
    assert.deepEqual(await open(), []);
    // The tip of the last row hangs below the list: from there the mouse leaves without any row hearing of it.
    at = await onto(rows.last());
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest(".dodd-row"), at), null);
    assert.deepEqual(await open(), ["Stream 10"]);
    await page.mouse.move(1, 1);
    assert.deepEqual(await open(), []);
    // A resting mouse and a list that scrolls under it.
    await onto(rows.nth(2));
    await page.mouse.move(...await centre(rows.nth(2).locator(".dodd-time time")));
    const [first, second] = await boxes(rows);
    await page.mouse.wheel(0, 4 * (second.y - first.y));
    await settles(["Stream 7"]);
    await page.mouse.wheel(0, 3000);
    await settles([]);
  });

  check("row tips: a tip under a resting mouse goes when the focus goes into a sheet", async ({ page, ex }) => {
    const rows = ex("row", "rows-that-open").locator(".dodd-row");
    await rows.nth(2).getByRole("link").focus();
    const time = rows.first().locator(".dodd-time time");
    await page.mouse.move(...await centre(time));
    const [tip] = await boxes(page.locator("[data-row-tip]:popover-open"));
    await page.mouse.move(tip.x + 4, tip.bottom - 3);
    assert.deepEqual(await tips(page), [EXACT]);
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Opens 3" }).waitFor();
    assert.deepEqual(await tips(page), []);
  });

  check("row tips: focus that a closed panel gives back has no tip, focus by Tab or an arrow key has", async ({ page, ex }) => {
    const rows = ex("row", "rows-that-open").locator(".dodd-row");
    const link = rows.first().getByRole("link");
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await page.getByRole("dialog", { name: "Opens 1" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement.textContent === "Opens 1");
    assert.deepEqual(await tips(page), [], "given back");
    // Neither a pointer that passes a text nor a key that leaves the focus where it is brings one.
    await page.mouse.move(...await centre(rows.first().locator(".dodd-time time")));
    await page.mouse.move(1, 1);
    await page.keyboard.press("ArrowUp");
    assert.deepEqual(await tips(page), []);
    const open = () => Promise.all([0, 1].map((i) => rows.nth(i).locator("[data-row-tip]:popover-open").count()));
    await page.keyboard.press("ArrowDown");
    assert.deepEqual(await open(), [0, 1], "by an arrow key");
    await page.keyboard.press("Shift+Tab");
    assert.deepEqual(await open(), [1, 0], "by Tab");
  });

  check("row tips add no tab stop, and a press on the time or the bar opens the row as before", async ({ page, ex, events }) => {
    const list = await many(ex, 10);
    const stops = list.locator("a[href], button, input, select, [tabindex]");
    assert.equal(await stops.count(), 12, "ten titles, one count and one switch");
    await list.getByRole("link", { name: "Stream 1", exact: true }).focus();
    let inside = 0;
    while (inside < 20 && await list.evaluate((e) => e.contains(document.activeElement))) { inside += 1; await page.keyboard.press("Tab"); }
    assert.equal(inside, 12);
    const row = list.locator(".dodd-row").nth(2);
    // Only the address of a new tab counts: an empty page, since four more copies of all examples can take a busy runner over 30 s.
    await page.context().route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "" }));
    for (const part of [".dodd-time time", ".dodd-progress [data-part=bar]"]) {
      const at = await centre(row.locator(part));
      await page.evaluate(() => { history.replaceState(null, "", "/"); globalThis.doddEvents.length = 0; }); // setting the hash would scroll
      await page.mouse.click(...at);
      assert.deepEqual([await events(), await page.evaluate(() => location.hash)], [["open #n-3"], "#n-3"], part);
      for (const how of ["ctrl", "middle"]) {
        if (how === "ctrl") await page.keyboard.down("Control");
        const [tab] = await Promise.all([page.context().waitForEvent("page"), page.mouse.click(...at, { button: how === "middle" ? "middle" : "left" })]);
        if (how === "ctrl") await page.keyboard.up("Control");
        await tab.waitForURL(/#n-3$/, { waitUntil: "commit" });
        await tab.close();
      }
    }
    const first = list.locator(".dodd-row").first();
    const count = first.getByRole("link", { name: "2 waiting" });
    const toggle = first.getByRole("switch");
    for (const control of [count, toggle]) { await page.mouse.move(...await centre(control)); assert.deepEqual(await tips(page), []); }
    await page.evaluate(() => { globalThis.doddEvents.length = 0; });
    await first.locator(".dodd-progress").evaluate((bar) => { const a = Object.assign(document.createElement("a"), { className: bar.className, href: "#bar" }); a.append(...bar.childNodes); bar.replaceWith(a); });
    await page.mouse.move(...await centre(first.locator("[data-part=bar]")));
    assert.deepEqual(await tips(page), [], "a bar that is a link");
    await count.click();
    await toggle.click();
    assert.deepEqual([await events(), await toggle.isChecked()], [["open #n-waiting"], true]);
  });

  check("row tips with the keyboard: one tip, the time's before the bar's; Escape hides it and goes on to the page", async ({ page, ex }) => {
    const list = await many(ex, 10);
    await page.evaluate(() => { globalThis.escapes = []; addEventListener("keydown", (e) => { if (e.key === "Escape") globalThis.escapes.push(e.defaultPrevented); }); });
    const focused = () => page.evaluate(() => document.activeElement.textContent);
    await ex("row", "many-rows").getByRole("button", { name: "Draw 500 rows" }).focus();
    await page.keyboard.press("Tab");
    assert.deepEqual([await focused(), await tips(page)], ["Stream 1", [EXACT]]);
    await page.keyboard.press("Escape");
    assert.deepEqual([await focused(), await tips(page), await page.evaluate(() => globalThis.escapes)], ["Stream 1", [], [false]], "one press for the tip and the page");
    await page.keyboard.press("Tab");
    assert.deepEqual(await tips(page), [], "a control of the row");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.deepEqual([await focused(), await tips(page)], ["Stream 2", [COUNTS]], "a row without a time");
    await page.keyboard.press("Tab");
    assert.deepEqual([await focused(), await tips(page)], ["Stream 3", [EXACT]]);
    // The pointer borrows the tip and gives it back.
    await page.mouse.move(...await centre(list.locator(".dodd-row").nth(2).locator("[data-part=bar]")));
    assert.deepEqual(await tips(page), [COUNTS]);
    await page.mouse.move(1, 1);
    assert.deepEqual(await tips(page), [EXACT]);
  });

  check("phone: a tap opens the record and shows no tip; a long key and status of a roadmap card share one line", async ({ page, ex }) => {
    const list = await many(ex, 10);
    for (const [i, part] of [[2, ".dodd-time time"], [3, ".dodd-progress [data-part=bar]"]]) {
      await page.touchscreen.tap(...await centre(list.locator(".dodd-row").nth(i).locator(part)));
      await page.waitForFunction((hash) => location.hash === hash, `#n-${i + 1}`);
      assert.deepEqual(await tips(page), []);
    }
    const card = ex("row-preset", "roadmap").locator(".dodd-row").first();
    await card.getByText("Drifting: 3 steps", { exact: true }).waitFor();
    await card.evaluate((e) => {
      e.querySelector(".dodd-key").textContent = "ATLAS-PAYMENTS-PLATFORM-2027";
      e.querySelector(".dodd-status [data-part=label]").textContent = "Needs attention from the owner";
    });
    const [[key], [status], [title]] = await Promise.all(["key", "status", "main"].map((part) => boxes(card.locator(`[data-part=${part}]`))));
    assert.ok(status.x >= key.right - 1 && status.y < key.bottom && title.y >= Math.max(key.bottom, status.bottom), JSON.stringify([key, status, title]));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }, { view: "phone" });

  check("row tips of 500 rows: listeners on the rows alone, and nothing is measured while the pointer rests", async ({ page, ex }) => {
    await page.addInitScript(() => {
      globalThis.added = { page: 0, row: 0 };
      globalThis.looks = 0;
      const add = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function (...args) {
        if (this === window || this === document) globalThis.added.page += 1;
        else if (this instanceof Element && this.classList.contains("dodd-row")) globalThis.added.row += 1;
        return add.apply(this, args);
      };
      for (const [proto, name] of [[Document.prototype, "elementsFromPoint"], [Element.prototype, "getBoundingClientRect"]]) {
        const real = proto[name];
        proto[name] = function (...args) { globalThis.looks += 1; return real.apply(this, args); };
      }
    });
    await page.reload();
    await page.locator("main").waitFor();
    const drawn = async (count) => {
      await page.evaluate(() => { globalThis.added = { page: 0, row: 0 }; });
      const list = await many(ex, count);
      return [list, await page.evaluate(() => globalThis.added)];
    };
    const [, ten] = await drawn(10);
    const [list, all] = await drawn(500);
    assert.deepEqual([ten.row, all.row, all.page <= ten.page], [60, 3000, true], `six a row, and on the document ${ten.page} then ${all.page}`);
    await page.mouse.move(...await centre(list.locator(".dodd-row").nth(2).locator(".dodd-time")));
    assert.deepEqual(await tips(page), [EXACT]);
    await page.evaluate(() => { globalThis.looks = 0; });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => globalThis.looks), 0);
  });

  check("row tips: the server's rows are taken over without a warning; a link is named by its title and described by the time in the zone passed in", async ({ page: built }) => {
    // A page of its own with React's development build, which alone compares the attributes too. Its errors at load are another example's.
    const page = await built.context().newPage();
    const strict = await examplesPage({ strict: true });
    await page.route("https://examples.test/**", (route) => route.fulfill({ contentType: "text/html", body: strict }));
    await page.goto("https://examples.test");
    await page.locator("main").waitFor();
    await page.waitForTimeout(500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (["warning", "error"].includes(m.type())) errors.push(m.text()); });
    const ex = (component, example) => page.locator(`[data-component="${component}"] [data-example="${example}"]`);
    const row = (await many(ex, 10)).locator(".dodd-row").nth(2);
    await page.mouse.move(...await centre(row.locator(".dodd-time")));
    assert.deepEqual(await tips(page), [EXACT]);
    // Strict mode runs the effects of the page's own rows twice; they still have one description and their tips.
    const preset = ex("row-preset", "mission").locator(".dodd-row").first();
    assert.equal((await preset.locator("[data-part=title]").getAttribute("aria-describedby")).split(" ").length, 1);
    await page.mouse.move(...await centre(preset.locator("[data-part=bar]")));
    assert.deepEqual(await tips(page), ["4 done · 5 to do"]);
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const links = new Map(nodes.filter((n) => n.role?.value === "link").map((n) => [n.name?.value, n.description?.value ?? ""]));
    assert.deepEqual([1, 2, 3].map((i) => links.get(`Stream ${i}`)), [EXACT, "", EXACT]);
    assert.equal(links.get("Audit idempotency key TTL in webhook worker"), "19 Dec 2026");
    assert.deepEqual(errors, []);
  }, { timezoneId: "America/Lima" });
});
