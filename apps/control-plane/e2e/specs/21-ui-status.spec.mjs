// The status and label components of @dodd/ui in a real browser: colours, names, and the exact time by pointer, keyboard and touch.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { systemColours } from "../lib/device.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("status", "count-badge", "tag", "key", "working-now", "time");

const EXACT = "22 Dec 2026, 11:00";

describe("Status and labels", { concurrency: true }, () => {
  check("each state has the sheet's colour, on the glyph and the word", async ({ ex }) => {
    const colours = {
      done: "emerald", healthy: "emerald", active: "emerald", waiting: "amber", attention: "amber", late: "amber", failed: "coral", blocked: "coral",
      running: "blue", off: "text-muted", protected: "violet", unknown: "text-muted", todo: "text-secondary",
    };
    for (const [kind, token] of Object.entries(colours)) {
      for (const part of ["glyph", "label"]) assert.equal(await style(ex("status", kind).locator(`[data-part=${part}]`), "color"), rgb(token), `${kind} ${part}`);
    }
  });

  check("a badge is filled with its tone, and an unknown count is not", async ({ ex }) => {
    const fill = (name) => style(ex("count-badge", name).locator(".dodd-count-badge"), "backgroundColor");
    assert.deepEqual([await fill("amber"), await fill("coral"), await fill("unavailable")], [rgb("amber"), rgb("coral"), "rgba(0, 0, 0, 0)"]);
  });

  check("one width for the tags and keys that lead a list", async ({ ex }) => {
    for (const [component, want] of [["tag", 112], ["key", 80]]) {
      const widths = await ex(component, "one-width-in-a-list").locator(component === "tag" ? "[data-part=label]" : ".dodd-key").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      assert.deepEqual(widths, [want, want], component);
    }
  });

  check("Working now is a link that the host's router handles", async ({ page, ex, events }) => {
    const link = ex("working-now", "router-link").getByRole("link", { name: "Agent working now · 1h", exact: true });
    await link.focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["session"]);
    assert.equal(await ex("working-now", "finished").getByRole("link").count(), 0);
  });

  check("Working now keeps its blue on hover, with a thicker underline", async ({ ex }) => {
    const link = ex("working-now", "live").getByRole("link");
    const look = async () => [await style(link, "color"), await style(link.locator("[data-part=label]"), "textDecorationThickness")];
    assert.deepEqual(await look(), [rgb("blue"), "auto"]);
    await link.hover();
    assert.deepEqual(await look(), [rgb("blue"), "2px"]);
  });

  check("forced colours keep an edge around badges and tags", async ({ page, ex }) => {
    const badge = ex("count-badge", "amber").locator(".dodd-count-badge");
    assert.deepEqual([await style(badge, "borderTopStyle"), await style(badge, "borderTopWidth")], ["solid", "1px"]);
    assert.notEqual(await style(badge, "borderTopColor"), "rgba(0, 0, 0, 0)");
    // Each tone and state: a colour of the palette is too pale on a light theme.
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      const { Canvas, CanvasText } = await systemColours(page);
      for (const name of ["amber", "coral", "unavailable"]) {
        const one = ex("count-badge", name).locator(".dodd-count-badge");
        assert.deepEqual([await style(one, "backgroundColor"), await style(one, "color")], [Canvas, CanvasText], `${name}, ${colorScheme}`);
      }
    }
    assert.equal(await style(ex("tag", "plain-label").locator("[data-part=label]"), "outlineStyle"), "solid");
  }, { forcedColors: "active" });
});

describe("Time", { concurrency: true }, () => {
  check("the exact time shows on hover and is part of the control's name", async ({ page, ex }) => {
    const example = ex("time", "hours-ago");
    const tip = example.locator(".dodd-tip");
    await example.getByRole("button", { name: `3h ago (${EXACT})`, exact: true }).hover();
    assert.ok(await tip.isVisible());
    assert.equal(await tip.textContent(), EXACT);
    await page.mouse.move(2, 2);
    await tip.waitFor({ state: "hidden" });
  });

  check("keyboard: focus shows it, Escape and Enter hide it, Enter brings it back", async ({ page, ex }) => {
    const example = ex("time", "hours-ago");
    const tip = example.locator(".dodd-tip");
    await example.getByRole("button").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    assert.ok(await tip.isVisible());
    await page.keyboard.press("Escape");
    assert.ok(!(await tip.isVisible()));
    await page.keyboard.press("Enter");
    assert.ok(await tip.isVisible());
    await page.keyboard.press("Enter");
    assert.ok(!(await tip.isVisible()));
    await page.keyboard.press("Space");
    assert.ok(await tip.isVisible());
    await page.keyboard.press("Tab");
    await tip.waitFor({ state: "hidden" });
  });

  check("the first Escape is for the exact time, and only the next one reaches a panel around it", async ({ page, ex }) => {
    const example = ex("time", "hours-ago");
    await page.evaluate(() => {
      globalThis.escapes = [];
      globalThis.arrived = 0;
      window.addEventListener("keydown", (e) => { if (e.key === "Escape") globalThis.escapes.push(e); }, true);
      window.addEventListener("keydown", (e) => { if (e.key === "Escape") globalThis.arrived += 1; });
    });
    await example.getByRole("button").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    assert.ok(await example.locator(".dodd-tip").isVisible());
    const state = () => page.evaluate(() => [globalThis.escapes.map((e) => e.defaultPrevented), globalThis.arrived]);
    await page.keyboard.press("Escape");
    assert.ok(!(await example.locator(".dodd-tip").isVisible()));
    assert.deepEqual(await state(), [[true], 0]);
    await page.keyboard.press("Escape");
    assert.deepEqual(await state(), [[true, false], 1]);
  });

  check("touch: a tap shows it, another tap or a tap elsewhere hides it", async ({ page, ex }) => {
    const example = ex("time", "hours-ago");
    const [control, tip] = [example.getByRole("button"), example.locator(".dodd-tip")];
    await control.tap();
    assert.ok(await tip.isVisible());
    await control.tap();
    assert.ok(!(await tip.isVisible()));
    await control.tap();
    assert.ok(await tip.isVisible());
    await example.locator(".ex-name").tap();
    await tip.waitFor({ state: "hidden" });
  }, { view: "phone" });

  check("pen: the tip comes with the tap, not before it", async ({ page, ex }) => {
    const example = ex("time", "hours-ago");
    const [control, tip] = [example.getByRole("button"), example.locator(".dodd-tip")];
    await control.scrollIntoViewIfNeeded();
    const { x, y } = await control.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const pen = (type, dx = 5) => cdp.send("Input.dispatchMouseEvent", { type, x: x + dx, y: y + 5, pointerType: "pen", button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    await control.evaluate((el) => {
      globalThis.pointers = [];
      // Chromium follows a change of the layout with a mouse event of its own at the same place; a pen has none.
      for (const type of ["pointerover", "pointerout"]) window.addEventListener(type, (e) => { if (e.pointerType === "mouse") e.stopImmediatePropagation(); }, true);
      el.addEventListener("pointerover", (e) => globalThis.pointers.push(e.pointerType));
      el.parentElement.querySelector(".dodd-tip").addEventListener("beforetoggle", (e) => globalThis.pointers.push(e.newState));
    });
    await pen("mouseMoved");
    await pen("mousePressed");
    assert.ok(!(await tip.isVisible()));
    await pen("mouseReleased");
    assert.ok(await tip.isVisible());
    await pen("mouseMoved", -200);
    assert.deepEqual(await page.evaluate(() => globalThis.pointers), ["pen", "open"]);
  });

  check("plain HTML, no script: hover, keyboard focus and a tap show it", async ({ page, plain }) => {
    const example = plain("time", "hours-ago");
    const tip = example.locator(".dodd-tip");
    assert.ok(!(await tip.isVisible()));
    await example.getByRole("button").hover();
    assert.ok(await tip.isVisible());
    await page.mouse.move(2, 2);
    assert.ok(!(await tip.isVisible()));
    await example.getByRole("button").focus();
    assert.ok(await tip.isVisible());
  });

  check("plain HTML on a phone: a tap shows it, a tap elsewhere hides it", async ({ page, plain }) => {
    const example = plain("time", "hours-ago");
    const tip = example.locator(".dodd-tip");
    await example.getByRole("button").tap();
    assert.ok(await tip.isVisible());
    await page.locator("main > h1").tap();
    assert.ok(!(await tip.isVisible()));
  }, { view: "phone" });

  check("no control where the text already is the exact time, or inside a link", async ({ ex }) => {
    for (const name of ["date-in-another-year", "inside-a-link", "unreadable"]) assert.equal(await ex("time", name).getByRole("button").count(), 0, name);
    assert.equal(await ex("time", "agenda-tomorrow").locator("time").getAttribute("datetime"), "2026-12-23");
  });
});
