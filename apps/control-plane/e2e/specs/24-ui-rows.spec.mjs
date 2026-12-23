// The rows and lists of @dodd/ui in a real browser: targets, states, columns, narrow places, folds.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("row", "row-preset", "group-header", "disclosure");

const boxes = (locator) => locator.evaluateAll((els) => els.map((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height, right: x + width, bottom: y + height }; }));
const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;
const pseudo = (locator, which, prop) => locator.evaluate((e, [w, p]) => getComputedStyle(e, w)[p], [which, prop]);
/** The left edges of one kind of slot, a row each. */
const lefts = async (list, part) => (await boxes(list.locator(`.dodd-row > [data-part=${part}]`))).map((b) => Math.round(b.x));
const same = (numbers) => new Set(numbers).size === 1;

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
});
