// The feedback and form components of @dodd/ui in a real browser: announcements, timing, focus, narrow places, large text.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";
import { check, rgb, style } from "../lib/examples.mjs";

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
/** Marks an element, to see later whether it is still the same one. */
const mark = (locator) => locator.evaluate((e) => { e.dataset.seen = "yes"; });
/** Longer than a press is ignored after things have moved. */
const settled = (page) => page.waitForTimeout(600);
const answer = (page, name, value) => page.evaluate(([n, v]) => globalThis[n](v), [name, value]);
/** The type of the page at twice its size, as with a browser's text-only zoom. */
const LARGE = `:root { ${Object.entries(cssVariables).filter(([name]) => /^--dodd-type-.*-(size|line)$/.test(name)).map(([name, value]) => `${name}: ${parseFloat(value) * 2}px;`).join(" ")} }`;
const COMPONENTS = ["toast", "inline-alert", "freshness-line", "form-section", "save-bar"];

describe("Feedback and forms", { concurrency: true }, () => {
  check("toast: each is announced once, goes by itself, and later with an action; an error stays", async ({ page, ex, events }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000); // stands still, so a slow machine can't change what is seen
    const live = ex("toast", "live");
    const toast = (text) => live.locator("[data-part=toast]", { hasText: text });
    await live.getByRole("button", { name: "Copy" }).click();
    await mark(toast("Copied"));
    await live.getByRole("button", { name: "Trash" }).click();
    await live.getByRole("button", { name: "Fail" }).click();
    await toast("Could not save").waitFor();
    assert.equal(await toast("Copied").getAttribute("data-seen"), "yes", "a later toast does not draw it again");
    assert.equal(await live.locator("[role=status] [data-part=toast]").count(), 2);
    assert.equal(await live.locator("[role=alert] [data-part=toast]").count(), 1);
    assert.equal(await live.locator(":is([role=status], [role=alert]) :is([role=status], [role=alert], [aria-live])").count(), 0, "no region in a region");
    await page.mouse.move(2, 2);
    await page.clock.fastForward(6_100);
    await toast("Copied").waitFor({ state: "detached" });
    assert.equal(await toast("Moved to trash").count(), 1);
    await page.clock.fastForward(4_000);
    await toast("Moved to trash").waitFor({ state: "detached" });
    await page.clock.fastForward(60_000);
    assert.equal(await toast("Could not save").count(), 1);
    await toast("Could not save").getByRole("button", { name: "Dismiss" }).click();
    await toast("Could not save").waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["dismiss 1", "dismiss 2", "dismiss 3"]);
  });

  check("toast: it stays while the pointer or focus is on it, and goes after that", async ({ page, ex }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000); // stands still, so a slow machine can't change what is seen
    const live = ex("toast", "live");
    const toasts = live.locator("[data-part=toast]");
    await live.getByRole("button", { name: "Copy" }).click();
    await toasts.hover();
    for (let i = 0; i < 3; i += 1) await page.clock.fastForward(6_100);
    assert.equal(await toasts.count(), 1, "hovered");
    await page.mouse.move(2, 2);
    await page.clock.fastForward(6_100);
    await toasts.waitFor({ state: "detached" });
    await live.getByRole("button", { name: "Trash" }).click();
    await live.getByRole("button", { name: "Undo" }).focus();
    await page.mouse.move(2, 2);
    for (let i = 0; i < 3; i += 1) await page.clock.fastForward(10_100);
    assert.equal(await toasts.count(), 1, "focused");
    await live.getByRole("button", { name: "Copy" }).focus();
    await page.clock.fastForward(10_100);
    await toasts.waitFor({ state: "detached" });
  });

  check("toast: focus goes to the next one, then back to where it was; a double-click uses one only", async ({ page, ex, events }) => {
    const live = ex("toast", "live");
    const undo = live.getByRole("button", { name: "Undo" });
    const trash = live.getByRole("button", { name: "Trash" });
    await trash.click();
    await trash.click();
    await live.getByRole("button", { name: "Fail" }).focus();
    await page.keyboard.press("Tab");
    assert.equal(await focused(undo.first()), true, "Tab reaches it");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => globalThis.doddEvents.length === 2);
    assert.deepEqual([await undo.count(), await focused(undo)], [1, true]);
    await page.keyboard.press("Enter");
    await undo.waitFor({ state: "detached" });
    assert.equal(await focused(live.getByRole("button", { name: "Fail" })), true);
    await trash.click();
    await trash.click();
    await settled(page);
    await undo.last().dblclick();
    assert.equal((await events()).filter((e) => e === "undo").length, 3);
    assert.equal(await undo.count(), 1);
  });

  check("toast: in the lower corner, inside the window, and the page under the empty part can be pressed", async ({ page, ex }) => {
    for (const name of ["success", "error", "with-an-action", "long-and-missing-text"]) {
      const [frame, place] = await Promise.all([box(ex("toast", name).locator(".ex-window")), box(ex("toast", name).locator(".dodd-toasts"))]);
      assert.ok(near(place.right, frame.right - 17) && near(place.bottom, frame.bottom - 17) && place.y >= frame.y && place.x >= frame.x, `${name} ${JSON.stringify([frame, place])}`);
      assert.ok(near((await box(ex("toast", name).locator("[data-part=toast]").last())).bottom, place.bottom), `${name}: the last one is in view, with nothing below it`);
    }
    assert.ok((await box(ex("toast", "success").locator("[data-part=toast]"))).height >= 40);
    assert.equal(await style(ex("toast", "success").locator(".dodd-toasts"), "pointerEvents"), "none");
    const glyph = (name) => ex("toast", name).locator("[data-part=glyph]").first();
    assert.deepEqual([await style(glyph("success"), "color"), await style(glyph("error"), "color")], [rgb("emerald"), rgb("coral")]);
    assert.notEqual(await glyph("success").innerHTML(), await glyph("error").innerHTML());
    // Outside such a box it is the window itself.
    await page.addStyleTag({ content: ".ex-window { contain: none !important; }" });
    const { right, bottom } = await box(ex("toast", "success").locator(".dodd-toasts"));
    assert.ok(near(right, page.viewportSize().width - 16, 16) && near(bottom, page.viewportSize().height - 16), JSON.stringify([right, bottom]));
  });

  check("inline alert: a partial read keeps its rows, says again when a retry fails, and gives focus on when it worked", async ({ page, ex, events }) => {
    const live = ex("inline-alert", "partial-read-live");
    const retry = live.getByRole("button", { name: "Retry", exact: true }); // not "Retrying…"
    const rows = live.locator(".dodd-row");
    await settled(page);
    await retry.focus();
    await mark(live.locator("[role=status] > [dir=auto]"));
    await page.keyboard.press("Enter");
    const busy = live.getByRole("button", { name: "Retrying…" });
    await busy.waitFor();
    assert.deepEqual([await rows.count(), await focused(busy)], [2, true]);
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["retry"], "not twice at once");
    await answer(page, "doddRead");
    await retry.waitFor();
    assert.equal(await live.locator("[role=status] > [data-seen]").count(), 0, "new words in the same region");
    await live.getByText("Partner forms read in part").waitFor();
    assert.deepEqual([await rows.count(), await focused(retry)], [2, true]);
    await page.keyboard.press("Enter");
    await busy.waitFor();
    await answer(page, "doddRead");
    await live.locator(".dodd-alert").waitFor({ state: "detached" });
    assert.equal(await rows.count(), 3);
    assert.equal(await page.evaluate(() => document.activeElement.querySelector(".dodd-rows")?.getAttribute("aria-label")), "Partner forms");
  });

  check("inline alert: one in the place of a page takes focus, and has a way out", async ({ page, ex, events }) => {
    const place = ex("inline-alert", "instead-of-a-page");
    await place.getByRole("button", { name: "Open a broken page" }).click();
    const alert = place.locator(".dodd-alert");
    await alert.waitFor();
    await page.waitForFunction(() => document.activeElement.matches(".dodd-alert"));
    await place.getByRole("link", { name: "Overview" }).waitFor();
    await settled(page);
    await place.getByRole("button", { name: "Retry" }).click();
    await alert.waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["reset"]);
  });

  check("inline alert: tones differ by drawing too, the text stands beside the glyph, and the fold works without a script", async ({ ex, plain }) => {
    const glyphs = {};
    for (const [name, colour] of [["info", "blue"], ["warning", "amber"], ["error", "coral"], ["partial", "amber"]]) {
      const alert = ex("inline-alert", name).locator(".dodd-alert");
      const glyph = alert.locator("[data-part=glyph]").first();
      assert.equal(await style(glyph, "color"), rgb(colour), name);
      glyphs[name] = await glyph.innerHTML();
      const [g, t] = [await box(glyph), await box(alert.locator("[data-part=text]"))];
      assert.ok(t.x > g.right && near(t.y, g.y), name);
    }
    // Also where a button makes the band higher.
    const withButton = ex("inline-alert", "with-an-action");
    assert.ok(near((await box(withButton.locator("[data-part=glyph]"))).y, (await box(withButton.locator("[data-part=text]"))).y));
    assert.equal(new Set([glyphs.info, glyphs.warning, glyphs.error]).size, 3);
    const fold = plain("inline-alert", "partial").locator("details");
    assert.equal(await fold.getByText("feeds/bank-b.json").isVisible(), false);
    await fold.locator("summary").click();
    await fold.getByText("feeds/bank-b.json").waitFor();
    await fold.getByText("timed out after 10 s").waitFor();
  });

  check("freshness: old and unknown data stand out by glyph, words and colour, and the exact time is within reach", async ({ page, ex }) => {
    const line = (name) => ex("freshness-line", name).locator(".dodd-freshness");
    assert.deepEqual([await style(line("current"), "color"), await line("current").locator("svg").count()], [rgb("text-muted"), 0]);
    for (const name of ["stale", "stale-refreshing", "unknown"]) {
      assert.equal(await style(line(name), "color"), rgb("amber"), name);
      assert.equal(await line(name).locator("[data-part=glyph]").count(), 1, name);
    }
    assert.equal(await style(line("stale").locator("time"), "color"), rgb("amber"));
    assert.equal(await style(line("current").locator("time"), "fontFamily"), await style(line("current"), "fontFamily"));
    await line("current").locator("button").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await line("current").locator(".dodd-tip", { hasText: "22 Dec 2026, 14:02" }).waitFor();
    assert.equal(await line("inside-a-link").locator("button").count(), 0);
  });

  check("form section: labels above, short fields side by side where there is room, and the title names the group", async ({ page, ex }) => {
    const section = (name) => ex("form-section", name);
    const tops = async (name) => (await Promise.all(["Priority", "Estimate"].map((label) => box(section(name).getByText(label, { exact: true }))))).map((b) => b.y);
    const [wide, narrow] = [await tops("create-a-task"), await tops("create-a-task-narrow")];
    assert.ok(near(wide[0], wide[1], 3) && narrow[1] > narrow[0] + 40, JSON.stringify([wide, narrow]));
    const [label, input] = [await box(section("create-a-task").getByText("Title", { exact: true })), await box(section("create-a-task").getByRole("textbox", { name: "Title" }))];
    assert.ok(label.bottom <= input.y && near(label.x, input.x));
    await page.getByRole("group", { name: "Identity", description: "Shown wherever the project is named." }).waitFor();
    assert.equal(await section("with-a-title").getByRole("heading", { level: 2, name: "Identity" }).count(), 1);
  });

  check("save bar: what was typed and focus survive an error and a conflict, and focus never falls to the page", async ({ page, ex, events }) => {
    const live = ex("save-bar", "live");
    const bar = live.locator(".dodd-save-bar");
    const name = live.getByRole("textbox", { name: "Name" });
    const text = live.getByRole("textbox", { name: "Description" });
    const kept = async () => assert.deepEqual([await name.inputValue(), await text.inputValue()], ["Atlas", "Payouts only"]);
    assert.equal((await box(bar)).height, 0, "nothing to save");
    await name.fill("Atlas");
    await text.fill("Payouts only");
    await bar.getByText("1 unsaved change: name").waitFor();
    // At the lower edge of the scrolled box, although the form goes on below it.
    const [scroller, shown] = [await box(live.locator(".ex-scroll")), await box(bar)];
    assert.ok(near(shown.bottom, scroller.bottom) && shown.height >= 48, JSON.stringify([scroller, shown]));

    await settled(page);
    await bar.getByRole("button", { name: "Save" }).focus();
    await page.keyboard.press("Enter");
    await bar.getByText("Saving…").waitFor();
    assert.equal(await focused(bar.getByRole("button", { name: "Save" })), true);
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["save Atlas"], "refused while it saves");

    await answer(page, "doddSave", "error");
    await bar.getByText("Could not save changes").waitFor();
    await kept();
    await bar.getByText("1 unsaved change: name").waitFor();
    assert.equal(await focused(bar.getByRole("button", { name: "Retry" })), true);
    await page.keyboard.press("Enter");
    await answer(page, "doddSave", "conflict");
    await bar.getByText("Changed elsewhere").waitFor();
    await kept();
    assert.equal(await focused(bar.getByRole("button", { name: "Review" })), true);
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["save Atlas", "save Atlas", "review"]);

    await answer(page, "doddSave", "saved");
    await bar.getByText("Just now").waitFor();
    assert.equal(await focused(bar), true, "the button is gone");
    await answer(page, "doddSave", "clean");
    await bar.getByText("Saved").waitFor({ state: "detached" });
    assert.deepEqual([await focused(bar), (await box(bar)).height], [true, 0]);
    await kept();

    await name.fill("Nova");
    await settled(page);
    await bar.getByRole("button", { name: "Discard" }).click();
    await bar.getByRole("button", { name: "Discard" }).waitFor({ state: "detached" });
    assert.deepEqual([await name.inputValue(), await focused(bar)], ["Payments platform", true]);
  });

  check("save bar: the second press of a double-click never retries or reviews", async ({ page, ex, events }) => {
    const live = ex("save-bar", "live");
    await live.getByRole("textbox", { name: "Name" }).fill("Atlas");
    await settled(page);
    // In one go, and by the bar's state instead of drawn frames: on a slow machine two frames can take longer than the half second.
    const press = (end) => live.locator(".dodd-save-bar").evaluate(async (bar, state) => {
      const click = (detail) => bar.querySelector("[data-part=actions] > :last-child button").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
      const shows = async (want) => { while (bar.dataset.state !== want) await new Promise((done) => setTimeout(done)); };
      click(1);
      await shows("saving");
      globalThis.doddSave(state);
      await shows(state);
      click(2);
    }, end);
    await press("error");
    assert.deepEqual(await events(), ["save Atlas"]);
    await settled(page);
    await press("conflict");
    assert.deepEqual(await events(), ["save Atlas", "save Atlas"], "a later press on Retry works");
  });

  check("save bar: without onSave it submits its form, also from Enter in a field, and stands across a page", async ({ page, ex, events }) => {
    const form = ex("save-bar", "submits-its-form");
    await form.getByRole("textbox", { name: "Name" }).fill("Atlas");
    await page.keyboard.press("Enter");
    await form.getByText("Saving…").waitFor();
    assert.deepEqual(await events(), ["save Atlas"]);
    for (const name of ["conflict", "error", "right-to-left"]) {
      const [words, change] = await Promise.all(["[role=status] > [dir=auto]", "[data-part=change]"].map((part) => box(ex("save-bar", name).locator(part))));
      assert.ok(near(words.x, change.x) && change.y >= words.bottom - 1, `${name}: the change stands under the words`);
    }
    const strip = ex("save-bar", "across-a-page").locator(".dodd-save-bar");
    const [outer, text, actions] = await Promise.all([strip, strip.locator("[data-part=text]"), strip.locator("[data-part=actions]")].map(box));
    assert.ok(outer.width > 1000 && near(actions.right - text.x, 760), JSON.stringify([outer, text, actions]));
  });

  for (const [what, options, css] of [["360px", { view: "phone" }, ""], ["360px and text of twice the size", { view: "phone" }, LARGE], ["text of twice the size", {}, LARGE]]) {
    check(`${what}: long texts, long faults and right-to-left text stay inside, nothing covers anything`, async ({ page }) => {
      if (css) await page.addStyleTag({ content: css });
      // What is folded away counts too.
      await page.locator("[data-component=inline-alert] details").evaluateAll((folds) => { for (const fold of folds) fold.querySelector("summary").click(); });
      await page.waitForFunction(() => document.querySelectorAll("[data-component=inline-alert] details:not([open])").length === 0);
      const wrong = await page.evaluate((components) => {
        const out = [];
        const shown = (e) => e.getClientRects().length && !e.closest("[popover], [data-part=spoken], [data-part=exact], svg");
        for (const root of document.querySelectorAll(components.map((c) => `[data-component="${c}"] :is(.dodd-toasts, .dodd-alert, .dodd-freshness, .dodd-form-section, .dodd-save-bar)`).join())) {
          const r = root.getBoundingClientRect();
          const name = `${root.closest("[data-example]").dataset.example}: `;
          if (r.right > innerWidth + 0.5 || r.x < -0.5) out.push(`${name}wider than the window`);
          // A text cut on purpose, and toasts that scroll, are higher inside than outside.
          for (const e of [...root.querySelectorAll("*")].filter(shown)) {
            const b = e.getBoundingClientRect();
            if (b.right > r.right + 0.5 || b.x < r.x - 0.5) out.push(`${name}${e.outerHTML.slice(0, 80)} sticks out sideways`);
            if (!root.matches(".dodd-toasts") && b.bottom > r.bottom + 0.5) out.push(`${name}${e.outerHTML.slice(0, 80)} sticks out below`);
          }
          // Texts and controls beside each other never lie on each other.
          for (const parent of [root, ...root.querySelectorAll("[data-part=band], [data-part=main], [data-part=toast], [data-part=actions], [data-part=action], li")]) {
            const boxes = [...parent.children].filter(shown).map((e) => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width && b.height);
            boxes.forEach(([e, a], i) => boxes.slice(i + 1).forEach(([, b]) => {
              if (Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1) out.push(`${name}${e.outerHTML.slice(0, 80)} lies on what follows`);
            }));
          }
        }
        return out;
      }, COMPONENTS);
      assert.deepEqual(wrong, []);
    }, options);
  }
});
