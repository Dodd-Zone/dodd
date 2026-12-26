// What closes on Back, in a real browser: the Sheet of a phone, lists, Menu and a panel with `useCloseRequest` (@dodd/ui).
// `escapeIsBack` hides the Escape key from the page, so the browser makes its own close request of it, as Android does of Back.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack, LARGE } from "../lib/device.mjs";
import { checkOn, style } from "../lib/examples.mjs";

const check = checkOn("select", "multi-select", "combobox", "sheet", "close-request", "menu");

const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const expanded = (control) => control.getAttribute("aria-expanded");
const keys = async (page, ...names) => { for (const name of names) await page.keyboard.press(name); };
/** The time stands still. Between two presses that may land on the same place `runFor` lets more pass than a double click takes: its second one is refused. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(Date.now() + 60_000); };
/** Where the page is, and how often its router heard of a step in the history. */
const where = async (page) => page.evaluate(() => {
  if (globalThis.steps === undefined) { globalThis.steps = 0; addEventListener("popstate", () => { globalThis.steps += 1; }); }
  return [location.href, history.length, globalThis.steps];
});
/** How many close watchers are left: one that stays would take the next Back. */
const countWatchers = (page) => page.evaluate(() => {
  const live = new Set();
  globalThis.CloseWatcher = class extends globalThis.CloseWatcher {
    constructor() { super(); live.add(this); this.addEventListener("close", () => live.delete(this)); }
    destroy() { live.delete(this); super.destroy(); }
  };
  globalThis.watchers = () => live.size;
});
const watchers = (page) => page.evaluate(() => globalThis.watchers());

/**
 * Back six times in a row, with no press between, on something its host keeps open. How many of them can be refused is the browser's
 * decision. Whatever it is: the host hears each one until the browser no longer asks, and from then on none, so Back is no trap.
 */
const backsInARow = async (page, events, settled = async () => {}) => {
  const before = (await events()).length;
  const heard = [];
  for (let i = 0; i < 6; i += 1) {
    await keys(page, "Escape");
    await settled();
    heard.push((await events()).length - before);
  }
  const last = heard.at(-1);
  assert.ok(last >= 1 && last < 6, `the host heard ${last} of 6`);
  assert.deepEqual(heard, heard.map((_, i) => Math.min(i + 1, last)), "none is lost on the way");
};

describe("Back beside a control", { concurrency: true }, () => {
  check("closes a list or a menu, chooses nothing and stays on the page", async ({ page, ex, events }) => {
    await standStill(page);
    await escapeIsBack(page);
    const at = await where(page);
    for (const [component, name] of [["select", "closed"], ["multi-select", "some"], ["combobox", "chosen"]]) {
      const control = ex(component, name).getByRole("combobox");
      await control.click();
      assert.equal(await expanded(control), "true", component);
      await keys(page, "Escape");
      assert.deepEqual([await expanded(control), await focused(control)], ["false", true], component);
      await page.clock.runFor(600);
    }
    const button = ex("menu", "closed").getByRole("button");
    await button.click();
    await keys(page, "Escape");
    assert.deepEqual([await expanded(button), await focused(button)], ["false", true]);
    assert.deepEqual([await events(), await where(page)], [[], at]);
  });

  check("one press closes one thing: the list, then the dialog around it", async ({ page, ex, events }) => {
    await escapeIsBack(page);
    const example = ex("select", "in-a-dialog");
    await example.getByRole("button", { name: "Open the dialog" }).click();
    const dialog = example.getByRole("dialog");
    for (const name of ["Priority", "Type", "Project"]) {
      const control = dialog.getByRole("combobox", { name });
      await control.click();
      await keys(page, "Escape");
      assert.deepEqual([await expanded(control), await dialog.isVisible(), await events()], ["false", true, []], name);
    }
    await keys(page, "Escape");
    assert.deepEqual([await dialog.isVisible(), await events()], [false, ["dialog closed"]]);
  });

  for (const back of [false, true]) {
    check(`${back ? "Back" : "Escape"} in a panel: first its menu or list, then the panel, once each`, async ({ page, ex, events }) => {
      if (back) await escapeIsBack(page);
      const example = ex("close-request", "a-panel-of-the-page");
      const opener = example.getByRole("button", { name: "Open the panel" });
      await opener.click();
      const panel = example.getByRole("region", { name: "Task" });
      for (const control of [panel.getByRole("button", { name: "Task actions" }), panel.getByRole("combobox", { name: "Priority" })]) {
        await control.click();
        assert.equal(await expanded(control), "true");
        await keys(page, "Escape");
        assert.deepEqual([await expanded(control), await panel.isVisible(), await events()], ["false", true, []]);
      }
      await keys(page, "Escape");
      assert.deepEqual([await panel.count(), await focused(opener), await events()], [0, true, ["panel asked"]]);
    });
  }

  check("what closed or went away takes no Back any more", async ({ page, ex, events }) => {
    await countWatchers(page);
    const priority = ex("select", "closed");
    const control = priority.getByRole("combobox");
    await control.click();
    assert.equal(await watchers(page), 1);
    await priority.getByRole("option", { name: "P1" }).click();
    assert.equal(await watchers(page), 0, "after a choice");
    await control.focus();
    await keys(page, "ArrowDown", "Escape");
    assert.equal(await watchers(page), 0, "after Escape");
    const example = ex("close-request", "a-panel-of-the-page");
    await example.getByRole("button", { name: "Open the panel" }).click();
    await example.getByRole("combobox", { name: "Priority" }).click();
    assert.equal(await watchers(page), 2, "the panel and its list");
    await example.getByRole("button", { name: "Take it away" }).evaluate((e) => e.click()); // the host, not a press of somebody
    assert.equal(await watchers(page), 0, "after they went away");
    assert.deepEqual(await events(), ["priority:p1"]);
  });

  check("a panel that stays open is asked for each Back, is no trap, and does not go with the menu in it", async ({ page, ex, events }) => {
    await escapeIsBack(page);
    const panel = ex("close-request", "a-panel-of-the-page");
    await panel.getByRole("button", { name: "Open the panel" }).click();
    const unsaved = panel.getByRole("button", { name: "Type something" });
    await standStill(page);
    const menu = panel.getByRole("button", { name: "Task actions" });
    const typed = panel.getByRole("textbox", { name: "Note" });
    await typed.fill("Half a thought");
    for (const asked of [1, 2, 3]) {
      await unsaved.click();
      await keys(page, "Escape");
      assert.equal((await events()).length, asked);
      await page.clock.runFor(600);
    }
    await menu.click();
    await keys(page, "Escape");
    assert.deepEqual([await expanded(menu), (await events()).length], ["false", 3], "after three refusals Back closes only the menu");
    await unsaved.click();
    await backsInARow(page, events);
    await page.clock.runFor(600);
    const before = (await events()).length;
    await unsaved.click();
    await keys(page, "Escape");
    assert.equal((await events()).length, before + 1, "after a press it is asked again");
    assert.equal(await typed.inputValue(), "Half a thought", "nothing typed is lost");
  });

  check("a browser without close watchers: Escape closes as before", async ({ page, ex }) => {
    await page.evaluate(() => { delete globalThis.CloseWatcher; });
    for (const control of [ex("select", "closed").getByRole("combobox"), ex("menu", "closed").getByRole("button")]) {
      await control.click();
      await keys(page, "Escape");
      assert.deepEqual([await expanded(control), await focused(control)], ["false", true]);
    }
  });
});

describe("The sheet of a phone", { concurrency: true }, () => {
  check("Back closes it, keeps the choice, gives the focus back, and the page neither moves nor scrolls", async ({ page, ex, events }) => {
    await standStill(page);
    await escapeIsBack(page);
    const at = await where(page);
    for (const [component, name] of [["select", "closed"], ["multi-select", "some"], ["combobox", "chosen"]]) {
      const example = ex(component, name);
      const control = example.locator("[data-part=control]").first();
      await control.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 500));
      const scrolled = await page.evaluate(() => scrollY);
      assert.ok(scrolled > 0);
      const sheet = example.getByRole("dialog");
      for (const close of [() => keys(page, "Escape"), () => example.getByRole("button", { name: "Close" }).click()]) {
        await control.click();
        assert.ok(await sheet.evaluate((e) => e.matches(":modal") && e.contains(document.activeElement)), component);
        assert.equal(await page.evaluate(() => scrollY), scrolled, `${component}: opening scrolls nothing`);
        await close();
        assert.deepEqual([await sheet.count(), await focused(control), await page.evaluate(() => scrollY)], [0, true, scrolled], component);
        await page.clock.runFor(600);
      }
    }
    assert.deepEqual([await events(), await where(page)], [[], at]);
  }, { view: "phone" });

  for (const back of [false, true]) {
    check(`${back ? "Back" : "Escape"}: first the sheet, then the dialog around it`, async ({ page, ex, events }) => {
      if (back) await escapeIsBack(page);
      const example = ex("select", "in-a-dialog");
      await example.getByRole("button", { name: "Open the dialog" }).click();
      const dialog = example.getByRole("dialog", { name: "Create task" });
      for (const name of ["Priority", "Type", "Project"]) {
        await dialog.getByRole("combobox", { name }).click();
        const sheet = dialog.getByRole("dialog", { name });
        assert.ok(await sheet.isVisible(), name);
        await keys(page, "Escape");
        assert.deepEqual([await sheet.count(), await dialog.isVisible(), await events()], [0, true, []], name);
      }
      await keys(page, "Escape");
      assert.deepEqual([await dialog.isVisible(), await events()], [false, ["dialog closed"]]);
    }, { view: "phone" });
  }

  for (const [view, back] of [["phone", false], ["phone", true], ["desktop", false], ["desktop", true]]) {
    check(`${back ? "Back" : "Escape"} in the Side panel, ${view}: only what one of its inputs or its menu opened`, async ({ page, ex, events }) => {
      await standStill(page);
      if (back) await escapeIsBack(page);
      const example = ex("sheet", "in-a-side-panel");
      await example.getByRole("button", { name: "Open the task" }).click();
      const panel = example.locator(".dodd-panel");
      await page.clock.runFor(600);
      for (const control of [panel.getByRole("combobox", { name: "Priority" }), panel.getByRole("combobox", { name: "Project" }), panel.getByRole("button", { name: "Task actions" })]) {
        const one = await control.elementHandle(); // the sheet of a Combobox has another one with its name
        await control.click();
        assert.equal(await one.getAttribute("aria-expanded"), "true");
        const inside = panel.locator("dialog[open], [popover]:popover-open").last();
        assert.ok(await inside.evaluate((e) => !e.closest("[inert]")), "the panel does not take it out of reach");
        await keys(page, "Escape");
        assert.deepEqual([await one.getAttribute("aria-expanded"), await one.evaluate((e) => e === document.activeElement), await panel.count(), await events()], ["false", true, 1, []]);
        await page.clock.runFor(600);
      }
      await panel.getByRole("combobox", { name: "Priority" }).click();
      await panel.getByRole("option", { name: "P1" }).click();
      if (!back) await keys(page, "Escape");
      assert.deepEqual([await events(), await panel.count()], back ? [["priority:p1"], 1] : [["priority:p1", "record closed"], 0]);
    }, { view });
  }

  check("closed by the browser without asking: the component is closed too, and opens again", async ({ page, ex }) => {
    const example = ex("select", "closed");
    const control = example.locator("[data-part=control]");
    const sheet = example.getByRole("dialog");
    await control.click();
    await sheet.evaluate((e) => HTMLDialogElement.prototype.close.call(e)); // past the component, as the browser does it
    await example.locator("dialog").waitFor({ state: "detached" }); // a closed one has no role any more, but its button is there until the component knows
    assert.deepEqual([await expanded(control), await focused(control)], ["false", true]);
    await keys(page, "Enter");
    assert.ok(await sheet.isVisible());
  }, { view: "phone" });

  check("a host that keeps it open: it stays, and Back is free again until the next press", async ({ page, ex, events }) => {
    await escapeIsBack(page);
    const example = ex("sheet", "kept-open-by-its-host");
    await example.getByRole("button", { name: "Edit" }).click();
    const sheet = example.getByRole("dialog", { name: "Unsaved text" });
    const typed = sheet.getByRole("textbox", { name: "Note" });
    await typed.fill("Half a thought");
    // One that can't be refused closes the dialog, and it is shown again.
    await backsInARow(page, events, () => sheet.waitFor());
    assert.ok(await sheet.evaluate((e) => e.matches(":modal")), "still over the page");
    const before = (await events()).length;
    await sheet.getByText("Unsaved text").click();
    await keys(page, "Escape");
    await sheet.waitFor();
    assert.deepEqual([(await events()).length, await typed.inputValue()], [before + 1, "Half a thought"], "after a press it is asked again, and nothing typed is lost");
    await sheet.getByRole("button", { name: "Discard" }).click();
    assert.equal(await sheet.count(), 0);
  }, { view: "phone" });

  check("Close keeps what is chosen, also after its text was emptied; Clear takes it away", async ({ page, ex, events }) => {
    const example = ex("combobox", "chosen");
    const control = example.locator("[data-part=control]");
    await control.click();
    await keys(page, "Backspace");
    await example.getByRole("button", { name: "Close" }).click();
    assert.deepEqual([await control.inputValue(), await events()], ["ATLAS Payments", []]);
    await control.focus();
    await keys(page, "ArrowDown");
    await example.getByRole("button", { name: "Clear" }).click();
    assert.deepEqual([await control.inputValue(), await events(), await example.getByRole("dialog").count(), await focused(control)], ["", ["project:null"], 0, true]);
    await keys(page, "ArrowDown");
    assert.equal(await example.getByRole("button", { name: "Clear" }).count(), 0, "nothing to take away");
  }, { view: "phone" });

  check("several: Backspace in the sheet does not remove a chip that the sheet covers", async ({ page, ex, events }) => {
    const example = ex("combobox", "multi");
    await example.locator("[data-part=control]").click();
    await page.keyboard.type("a");
    await keys(page, "Backspace", "Backspace", "Backspace");
    await example.getByRole("button", { name: "Close" }).click();
    assert.deepEqual([await example.locator("[data-part=chosen]").allTextContents(), await events()], [["ATLAS", "ORBIT"], []]);
  }, { view: "phone" });

  check("a narrower and a wider window while it is open: what is typed and the focus stay", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("combobox", "nothing-chosen");
    const [control, search] = [example.locator("[data-part=control]"), example.locator("[data-part=search]")];
    await control.click();
    await page.keyboard.type("or");
    await page.setViewportSize({ width: 360, height: 780 });
    await search.waitFor();
    assert.deepEqual([await search.inputValue(), await focused(search), await example.getByRole("option").count()], ["or", true, 1]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await search.waitFor({ state: "detached" });
    assert.deepEqual([await control.inputValue(), await focused(control), await expanded(control)], ["or", true, "true"]);
    await keys(page, "Enter");
    assert.deepEqual(await events(), ["project:orbit"]);
    const select = ex("select", "closed");
    const button = select.locator("[data-part=control]");
    // The page scrolls to it, so this press can land where the first one did. As a second press of that one it would be refused.
    await page.clock.runFor(600);
    await button.click();
    assert.equal(await expanded(button), "true");
    await page.setViewportSize({ width: 360, height: 780 });
    await select.getByRole("dialog").waitFor();
    assert.ok(await focused(select.getByRole("listbox")));
    await page.setViewportSize({ width: 1920, height: 1080 });
    await select.locator("dialog").waitFor({ state: "detached" });
    assert.deepEqual([await focused(button), await expanded(button)], [true, "true"]);
    await keys(page, "ArrowDown", "Enter");
    assert.deepEqual(await events(), ["project:orbit", "priority:p3"]);
  });

  check("inside a form, Enter in its text field sends nothing", async ({ page, ex, events }) => {
    const form = ex("select", "native-form");
    await form.getByRole("combobox", { name: "Project" }).click();
    await page.keyboard.type("zzz");
    await keys(page, "Enter");
    assert.deepEqual(await events(), []);
    await form.locator("[data-part=search]").fill("orb");
    await keys(page, "Enter");
    assert.deepEqual(await events(), ["form:project"]);
  }, { view: "phone" });

  check("longer than the window: its title and buttons stay, the first field has the focus, and a keyboard hides no field", async ({ page, ex, events }) => {
    const example = ex("sheet", "longer-than-the-window");
    await example.getByRole("button", { name: "Report" }).focus();
    await keys(page, "Enter");
    const sheet = example.getByRole("dialog", { name: "Unsaved feedback report" });
    assert.ok(await focused(sheet.getByRole("textbox", { name: "What happened" })), "not the button that discards");
    const shown = (e, seen) => { const { top, bottom } = e.getBoundingClientRect(); return top >= 0 && bottom <= seen; };
    const last = sheet.getByRole("textbox", { name: "Contact" });
    await last.focus();
    for (const part of [sheet.getByText("Unsaved feedback report"), sheet.getByRole("button", { name: "Discard text" }), sheet.getByRole("button", { name: "Keep writing" }), last]) assert.ok(await part.evaluate(shown, 780));
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { configurable: true, get: () => 480 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    assert.ok(await last.evaluate(shown, 480), "above the keyboard");
    await sheet.getByRole("button", { name: "Keep writing" }).click();
    assert.deepEqual(await events(), ["kept"]);
  }, { view: "phone" });

  check("text at twice its size: the title keeps a readable width and no button is cut off", async ({ page, ex }) => {
    await page.addStyleTag({ content: LARGE });
    for (const [name, opener] of [["longer-than-the-window", "Report"], ["with-a-text-field", "Add a note"]]) {
      const example = ex("sheet", name);
      await example.getByRole("button", { name: opener }).click();
      const sheet = example.getByRole("dialog");
      const at = await sheet.locator("[data-part=head]").evaluate((head) => {
        const box = (e) => { const { left, right, top, bottom, width } = e.getBoundingClientRect(); return { left, right, top, bottom, width }; };
        return { title: box(head.querySelector("[data-part=title]")), buttons: [...head.querySelectorAll("button")].map(box), end: innerWidth };
      });
      assert.ok(at.title.width >= 200, `${name}: the title is ${at.title.width}px wide`);
      for (const b of at.buttons) {
        assert.ok(b.left >= 0 && b.right <= at.end, `${name}: a button ends at ${b.right}`);
        assert.ok(b.top >= at.title.bottom || b.left >= at.title.right, `${name}: a button lies over the title`);
      }
      await expectNotClipped(page, { scope: ".dodd-sheet" });
      await keys(page, "Escape");
    }
  }, { view: "phone" });

  check("in a clickable row its presses are its own, and a cross has a name", async ({ page, ex, events }) => {
    const example = ex("sheet", "in-a-clickable-row");
    const opener = example.getByRole("button", { name: "Capture" });
    await opener.focus();
    await keys(page, "Enter");
    const sheet = example.getByRole("dialog", { name: "Capture" });
    const close = sheet.getByRole("button", { name: "Close", exact: true });
    assert.ok(await focused(close), "nothing else in it can have the focus");
    await expectTargets(page, { min: 44, scope: ".dodd-sheet" });
    await sheet.getByText("Nothing to press in here.").click();
    assert.deepEqual(await events(), []);
    await close.focus();
    await keys(page, "Enter");
    assert.deepEqual([await events(), await sheet.count()], [["closed"], 0]);
    await opener.focus();
    await keys(page, "Enter");
    await page.mouse.click(180, 40);
    assert.deepEqual(await events(), ["closed", "closed"]);
  }, { view: "phone" });

  check("a cross that got the focus with the sheet shows its tip, but Escape is the sheet's; once Tab leads to the cross it is the tip's", async ({ page, ex, events }) => {
    const example = ex("sheet", "in-a-clickable-row");
    const sheet = example.getByRole("dialog", { name: "Capture" });
    const tip = sheet.locator(".dodd-tip");
    const open = async () => {
      await example.getByRole("button", { name: "Capture" }).focus();
      await keys(page, "Enter");
      await tip.waitFor();
    };
    // To another window and back: the page loses the focus and the cross keeps its place. A test's page never does, so the events are made here.
    const window = (event) => page.evaluate((event) => { document.activeElement.dispatchEvent(new FocusEvent(event, { bubbles: true })); }, event);
    const awayAndBack = async () => {
      await window("focusout");
      await tip.waitFor({ state: "hidden" });
      await window("focusin");
      await tip.waitFor();
    };
    await open();
    await awayAndBack(); // nobody went to the cross by that
    await keys(page, "Escape");
    assert.deepEqual([await sheet.count(), await events()], [0, ["closed"]]);
    // A mouse that only passes over it asks for nothing either.
    await open();
    await sheet.getByRole("button", { name: "Close" }).hover();
    await page.mouse.move(1, 1);
    await keys(page, "Escape");
    assert.deepEqual([await sheet.count(), await events()], [0, ["closed", "closed"]]);
    // One that stays on it does.
    await open();
    await sheet.getByRole("button", { name: "Close" }).hover();
    await keys(page, "Escape");
    await tip.waitFor({ state: "hidden" });
    assert.equal(await sheet.count(), 1);
    await keys(page, "Escape");
    assert.equal(await sheet.count(), 0);
    await page.mouse.move(1, 1);
    await open();
    await sheet.evaluate((e) => e.querySelector("[data-part='body']").append(document.createElement("button")));
    await keys(page, "Tab");
    await tip.waitFor({ state: "hidden" });
    await page.evaluate(() => document.activeElement.blur()); // as after a press on plain text
    await keys(page, "Shift+Tab");
    await tip.waitFor();
    await awayAndBack();
    await keys(page, "Escape");
    await tip.waitFor({ state: "hidden" });
    assert.equal(await sheet.count(), 1);
    await keys(page, "Escape");
    assert.deepEqual([await sheet.count(), await events()], [0, ["closed", "closed", "closed", "closed"]]);
  });

  check("a host that keeps its list open is asked once for each Back or press", async ({ page, ex, events }) => {
    await standStill(page);
    await escapeIsBack(page);
    const example = ex("sheet", "of-a-list-that-stays-open");
    await example.locator("[data-part=control]").click();
    await keys(page, "Escape");
    await example.locator("dialog[closedby=none]").waitFor(); // closed, refused and shown again
    assert.deepEqual(await events(), ["open:true", "open:false"]);
    await page.clock.runFor(600);
    await example.getByRole("button", { name: "Close" }).click();
    await example.locator("dialog[closedby=none]").waitFor();
    assert.deepEqual(await events(), ["open:true", "open:false", "open:false"]);
  }, { view: "phone" });

  check("opened by itself while somebody types: the next space and Enter press nothing in it", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("sheet", "opened-by-itself");
    const message = example.getByRole("textbox", { name: "Message" });
    await example.getByRole("button", { name: "Lose the session in a second" }).click();
    await message.focus();
    await page.keyboard.type("Half a");
    await page.clock.runFor(1000);
    const sheet = example.getByRole("dialog", { name: "You are signed out" });
    await sheet.waitFor();
    assert.ok(await focused(sheet));
    await keys(page, "Space", "Enter");
    assert.deepEqual([await events(), await message.inputValue()], [[], "Half a"]);
    await sheet.getByRole("button", { name: "Sign in" }).click();
    await keys(page, "Escape");
    assert.deepEqual([await events(), await sheet.count(), await focused(message)], [["pressed", "closed"], 0, true]);
  }, { view: "phone" });

  check("the ring is on the active option, not around the list too", async ({ page, ex }) => {
    const example = ex("select", "closed");
    await example.locator("[data-part=control]").focus();
    await keys(page, "Enter", "ArrowDown");
    assert.deepEqual([await style(example.getByRole("listbox"), "outlineStyle"), await style(example.getByRole("option", { name: "P3" }), "outlineStyle")], ["none", "solid"]);
  }, { view: "phone" });

  check("by itself, for other components: its name, its first focus, its ways to close and its targets", async ({ page, ex, events }) => {
    const example = ex("sheet", "with-a-text-field");
    const opener = example.getByRole("button", { name: "Add a note" });
    const sheet = example.getByRole("dialog", { name: "Add a note" });
    const open = async () => { await opener.focus(); await keys(page, "Enter"); };
    await open();
    assert.ok(await focused(sheet.getByRole("textbox", { name: "Note" })));
    await expectTargets(page, { min: 44, scope: ".dodd-sheet" });
    await page.evaluate(axe.source);
    const found = await page.evaluate(() => globalThis.axe.run(document.querySelector("dialog[open]"), { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
    assert.deepEqual(found.violations.map((v) => v.id), []);
    await sheet.getByRole("button", { name: "Close" }).focus();
    await keys(page, "Escape");
    assert.deepEqual([await sheet.count(), await focused(opener)], [0, true]);
    await open();
    await page.mouse.click(180, 40);
    await open();
    await sheet.getByRole("button", { name: "Save" }).click();
    assert.deepEqual([await events(), await sheet.count(), await focused(opener)], [["by a key", "by a press", "saved"], 0, true]);
  }, { view: "phone" });
});
