// Board of @dodd/ui in a real browser: moving a card by keys and pointer, focus, words for a screen reader, narrow windows, many cards.
// The page is built from the package's own examples (packages/ui/src/examples/boards.tsx) and served from a fake origin.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectTargets } from "../lib/assertions.mjs";
import { checkOn } from "../lib/examples.mjs";
import { eventually } from "../lib/page.mjs";

const check = checkOn("board");
const keys = async (page, ...names) => { for (const name of names) await page.keyboard.press(name); };
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const said = (board) => board.locator("[data-part=spoken]").textContent();
const cardsIn = (board, column) => board.locator(`[data-column=${column}] [data-part=card]`).evaluateAll((all) => all.map((el) => el.dataset.card));
const handle = (board, key) => board.getByRole("button", { name: `Move ${key}`, exact: true });
const middle = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

describe("Board", { concurrency: true }, () => {
  check("keyboard: Space lifts a card, the arrows choose a column, Space drops it, and the focus goes with it", async ({ page, ex, events }) => {
    const board = ex("board", "by-status");
    const grip = handle(board, "ATLAS-142");
    await grip.focus();
    await keys(page, "Space");
    assert.deepEqual([await grip.getAttribute("aria-pressed"), await said(board)], ["true", "ATLAS-142 is lifted. It is in To do, column 1 of 4"]);
    await keys(page, "ArrowRight", "ArrowRight");
    assert.deepEqual([await said(board), await board.locator("[data-drop]").getAttribute("data-column"), await events()], ["Blocked, column 3 of 4", "blocked", []]);
    await keys(page, "Space");
    assert.deepEqual([await cardsIn(board, "blocked"), await events(), await said(board)], [["atlas-142"], ["move:atlas-142:blocked"], "ATLAS-142 is in Blocked, column 3 of 4"]);
    assert.deepEqual([await focused(grip), await grip.getAttribute("aria-pressed"), await board.locator("[data-drop]").count()], [true, "false", 0]);
    // On from there, to the last column and back to the first.
    await keys(page, "Enter", "End", "Enter", "Enter", "Home", "Enter");
    assert.deepEqual(await events(), ["move:atlas-142:blocked", "move:atlas-142:done", "move:atlas-142:todo"]);
    assert.ok(await focused(grip));
  });

  check("keyboard: Escape and leaving the handle put a card back, and dropping it where it was changes nothing", async ({ page, ex, events }) => {
    const board = ex("board", "by-status");
    const grip = handle(board, "ATLAS-142");
    await grip.focus();
    await keys(page, "Space", "ArrowRight", "Escape");
    assert.deepEqual([await said(board), await focused(grip), await grip.getAttribute("aria-pressed")], ["ATLAS-142 stays in To do, column 1 of 4", true, "false"]);
    await keys(page, "Space", "Space", "Space", "ArrowRight", "Tab");
    assert.deepEqual([await events(), await grip.getAttribute("aria-pressed"), await board.locator("[data-drop]").count()], [[], "false", 0]);
  });

  check("pointer: a card goes where it is dropped, the click at the end opens nothing, and a press opens it", async ({ page, ex, events }) => {
    const board = ex("board", "by-status");
    await board.scrollIntoViewIfNeeded();
    const card = board.locator("[data-card=atlas-142]");
    const to = await middle(board.locator("[data-column=doing]"));
    // By the card itself, on its title, which is a link.
    await page.mouse.move(...(await middle(card.getByRole("link"))));
    await page.mouse.down();
    await page.mouse.move(to[0], to[1], { steps: 8 });
    assert.deepEqual([await board.locator("[data-drop]").getAttribute("data-column"), await board.locator("[data-part=ghost]").isVisible()], ["doing", true]);
    const ghost = await board.locator("[data-part=ghost]").boundingBox();
    assert.ok(to[0] >= ghost.x && to[0] <= ghost.x + ghost.width && to[1] >= ghost.y && to[1] <= ghost.y + ghost.height, "the copy is under the pointer");
    await page.mouse.up();
    assert.deepEqual([await cardsIn(board, "doing"), await events(), await board.locator("[data-part=ghost]").count()], [["atlas-142", "nova-89"], ["move:atlas-142:doing"], 0]);
    await card.getByRole("link").click();
    assert.deepEqual(await events(), ["move:atlas-142:doing", "open:atlas-142"]);
  });

  check("pointer: Escape, a drop beside the board and a card that is read-only move nothing", async ({ page, ex, events }) => {
    const board = ex("board", "by-status");
    await board.scrollIntoViewIfNeeded();
    const [from, to, locked] = [await middle(handle(board, "ATLAS-142")), await middle(board.locator("[data-column=blocked]")), await middle(board.locator("[data-card=nova-89]"))];
    const drag = async (start, end) => { await page.mouse.move(...start); await page.mouse.down(); await page.mouse.move(...end, { steps: 6 }); };
    await drag(from, to);
    await keys(page, "Escape");
    assert.equal(await board.locator("[data-part=ghost]").count(), 0);
    await page.mouse.up();
    const box = await board.locator("[data-part=columns]").boundingBox();
    await drag(from, [to[0], box.y + box.height + 60]);
    await page.mouse.up();
    await drag(locked, to);
    await page.mouse.up();
    // Pressed at the edge and let go outside, where the board hears nothing of it: the card doesn't hang on the pointer afterwards.
    await handle(board, "ATLAS-142").dispatchEvent("pointerdown", { button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", clientX: from[0], clientY: from[1] });
    await page.mouse.move(...to, { steps: 4 });
    assert.equal(await board.locator("[data-part=ghost]").count(), 0);
    await page.mouse.down();
    await page.mouse.up();
    assert.deepEqual([await events(), await cardsIn(board, "todo"), await cardsIn(board, "doing")], [[], ["atlas-142", "orbit-31"], ["nova-89"]]);
  });

  check("pointer: a release before the board is drawn again lands where it is, and another pointer changes nothing", async ({ page, ex, events }) => {
    const board = ex("board", "by-status");
    await board.scrollIntoViewIfNeeded();
    const [from, doing, blocked] = [await middle(handle(board, "ATLAS-142")), await middle(board.locator("[data-column=doing]")), await middle(board.locator("[data-column=blocked]"))];
    await page.mouse.move(...from); // now the browser knows the mouse, pointer 1
    // In one go, so nothing is drawn between them.
    const send = (steps) => page.evaluate((all) => {
      const at = document.elementFromPoint(all[0][1], all[0][2]);
      for (const [type, clientX, clientY, pointerId = 1] of all) at.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "mouse", pointerId, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX, clientY }));
    }, steps);
    await send([["pointerdown", ...from], ["pointermove", ...doing], ["pointerup", ...blocked]]);
    await eventually(async () => assert.deepEqual([await events(), await cardsIn(board, "blocked")], [["move:atlas-142:blocked"], ["atlas-142"]]));
    assert.equal(await board.locator("[data-part=ghost]").count(), 0);

    const again = await middle(handle(board, "ATLAS-142"));
    await page.mouse.move(...again);
    await send([["pointerdown", ...again], ["pointermove", ...doing], ["pointermove", ...blocked, 9], ["pointerup", ...blocked, 9]]);
    assert.equal(await board.locator("[data-part=ghost]").count(), 1);
    await send([["pointerup", ...doing]]);
    await eventually(async () => assert.deepEqual((await events()).at(-1), "move:atlas-142:doing"));
    assert.equal(await board.locator("[data-part=ghost]").count(), 0);
  });

  check("a card that the host leaves where it was keeps its place and the focus", async ({ page, ex, events }) => {
    const board = ex("board", "the-host-refuses");
    await handle(board, "ATLAS-142").focus();
    await keys(page, "Space", "ArrowRight", "Space");
    assert.deepEqual([await events(), await cardsIn(board, "todo"), await focused(handle(board, "ATLAS-142"))], [["move:atlas-142:doing"], ["atlas-142", "orbit-31"], true]);
  });

  check("narrow: the columns scroll sideways, a lifted card takes the board along, and nothing runs out of a card", async ({ page, ex }) => {
    const board = ex("board", "phone");
    const sides = () => board.locator(".dodd-board").evaluate((el) => ["data-more-before", "data-more-after"].filter((name) => el.hasAttribute(name)));
    const inView = (card) => board.locator(`[data-card=${card}]`).evaluate((el) => { const [a, b] = [el.getBoundingClientRect(), el.closest("[data-part=columns]").getBoundingClientRect()]; return a.left >= b.left && a.right <= b.right; });
    // The card that is open stands in the last column.
    await eventually(async () => assert.deepEqual([await sides(), await inView("atlas-139")], [["data-more-before"], true]));
    await handle(board, "ATLAS-142").focus();
    await eventually(async () => assert.deepEqual([await sides(), await inView("atlas-142")], [["data-more-after"], true]));
    await keys(page, "Space", "End", "Space");
    await eventually(async () => assert.deepEqual([await sides(), await inView("atlas-142")], [["data-more-before"], true]));
    // Measured on the text itself and against the card: a handle reaches into the card's padding, so the row it stands in is no measure.
    const wide = await ex("board", "long-texts").locator("[data-part=card]").evaluateAll((all) => all.flatMap((card) => {
      const frame = card.getBoundingClientRect();
      const out = [...card.querySelectorAll("*")].filter((el) => { const r = document.createRange(); r.selectNodeContents(el); return [el, r].some((x) => { const b = x.getBoundingClientRect(); return b.width && (b.left < frame.left - 1 || b.right > frame.right + 1); }); });
      return out.map((el) => el.outerHTML.slice(0, 80));
    }));
    assert.deepEqual(wide, []);
  });

  check("430 cards: all of them are there, and a move is drawn in time", async ({ page, ex, events }) => {
    const board = ex("board", "many-cards");
    assert.equal(await board.locator("[data-part=card]").count(), 430);
    const column = await board.locator("[data-column=doing]").boundingBox();
    assert.ok(column.height <= 480, `a column is ${column.height}px high`);
    await handle(board, "NOVA-1").focus();
    await keys(page, "Space", "ArrowRight", "Space");
    assert.deepEqual(await events(), ["move:nova-1:doing"]);
    assert.ok(await focused(handle(board, "NOVA-1")));
  });

  check("accessibility: no violations", async ({ page }) => {
    await page.evaluate(axe.source);
    const found = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
    assert.deepEqual(found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`), []);
  });

  check("phone: a handle is as large as a finger, a finger on it moves the card, and one on the card scrolls", async ({ page, ex, events }) => {
    const board = ex("board", "by-status");
    await expectTargets(page, { min: 44, scope: '[data-component="board"]', allow: "a[data-part=title]" }); // the title's link covers its whole card
    assert.ok((await board.locator("[data-card=orbit-31]").boundingBox()).height >= 44);
    await board.scrollIntoViewIfNeeded();
    const touch = await page.context().newCDPSession(page);
    const drag = async (from, to, pause = 0, hold = 0) => {
      const at = (type, x, y) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await at("touchStart", ...from);
      for (let i = 1; i <= 6; i += 1) await at("touchMove", from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6), await page.waitForTimeout(pause);
      await page.waitForTimeout(hold);
      await at("touchEnd");
    };
    const columns = board.locator("[data-part=columns]");
    // It starts at its open card, which stands in the last column. After a swipe the columns run on for a moment, so it is there when it stays there.
    const standsAt = (left) => eventually(async () => assert.equal(await columns.evaluate((el, to) => { const was = el.scrollLeft; el.scrollLeft = to; return was; }, left), left));
    const toStart = () => standsAt(0);
    // The board snaps back to where a column begins: a swipe that ran a little short on a slow machine ends where it started. And all that
    // shows of the next column at the start lies at the edge, where a held card takes the board along. So the snapping is off until the
    // slow finger below: a finger then scrolls as far as it went, and can let go in the next column well short of the edge.
    const snapping = (on) => columns.evaluate((el, on) => { el.style.scrollSnapType = on ? "" : "none"; }, on);
    await snapping(false);
    await toStart();
    const card = await middle(board.locator("[data-card=orbit-31]"));
    await drag(card, [20, card[1]]);
    await eventually(async () => assert.ok((await columns.evaluate((el) => el.scrollLeft)) > 40, "the finger scrolled the columns"));
    assert.deepEqual(await events(), []);
    // A finger alone gets back to the first column: the open card doesn't hold the board. After a swipe the columns run on for a moment, so
    // where they stand counts once they rest. A swipe too many, at the start, is the browser's own "back", and the page is gone.
    const rest = () => eventually(async () => {
      const [before, now] = await columns.evaluate(async (el) => { const was = el.scrollLeft; await globalThis.doddAtRest(); return [was, el.scrollLeft]; });
      assert.equal(now, before, "the columns still move");
      return now;
    });
    for (let swipes = 0; (await rest()) >= 10; swipes += 1) {
      assert.ok(swipes < 5, "five swipes bring the first column back");
      await drag([60, card[1]], [340, card[1]]);
    }
    await standsAt(100); // further on, so that the next column begins well short of the edge and the finger may rest there
    const grip = await middle(handle(board, "ATLAS-142"));
    const next = await board.locator("[data-column=doing]").boundingBox(), shown = await columns.boundingBox();
    assert.ok(next.x + 40 < shown.x + shown.width - 48, "the finger lets go short of the edge");
    await drag(grip, [next.x + 40, grip[1]], 0, 500);
    await eventually(async () => assert.deepEqual(await events(), ["move:atlas-142:doing"]));
    await snapping(true);
    // A slow finger that stays at the edge takes the board along to the last column, and back to the first.
    const resting = async (locator) => { let was; return eventually(async () => { const now = await middle(locator); const same = String(now) === String(was); was = now; assert.ok(same && now[0] > 16 && now[0] < 344); return now; }); };
    await toStart();
    for (const [edge, column] of [[350, "done"], [10, "todo"]]) {
      const other = await resting(handle(board, "ORBIT-31"));
      await drag(other, [edge, other[1]], 40, 3000);
      await eventually(async () => assert.equal((await events()).at(-1), `move:orbit-31:${column}`));
    }
  }, { view: "phone" });
});
