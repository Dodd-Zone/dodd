// Select, Multi-select and Combobox of @dodd/ui in a real browser: keyboard, focus, the list and the sheet, native form submit.
// The page is built from the package's own examples (packages/ui/src/examples/selects.tsx) and served from a fake origin.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { LARGE } from "../lib/device.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const FAMILY = ["select", "multi-select", "combobox"];
const check = checkOn(...FAMILY, "text-field-and-textarea");
const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const expanded = (control) => control.getAttribute("aria-expanded");
/** The text of the option that the control names as the active one. */
const active = (control) => control.evaluate((e) => document.getElementById(e.getAttribute("aria-activedescendant"))?.querySelector("[data-part=text]").textContent);
const line = (control) => control.locator("[data-part=line]").evaluate((e) => [...e.children].filter((c) => c.dataset.part !== "spoken").map((c) => c.textContent).join(""));
const chosen = (example) => example.locator("[role=option][aria-selected=true] [data-part=text]").allTextContents();
/** The page's time and that of its keys and presses stand still, so a slow machine can't change the gap between two of them. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(Date.now() + 60_000); };
const middle = async (locator) => { await locator.scrollIntoViewIfNeeded(); const b = await box(locator); return [b.x + b.width / 2, b.y + b.height / 2]; };
const again = async (page) => { await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 }); };
const keys = async (page, ...names) => { for (const name of names) await page.keyboard.press(name); };
const violations = async (page) => {
  await page.evaluate(axe.source);
  const found = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
  return found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`);
};

describe("Select", { concurrency: true }, () => {
  check("keyboard: opens at the chosen option, moves, chooses, and the focus never leaves the button", async ({ page, ex, events }) => {
    const control = ex("select", "closed").getByRole("combobox", { name: "Priority" });
    await control.focus();
    for (const key of ["ArrowDown", "ArrowUp", "Enter", "Space"]) {
      await keys(page, key);
      assert.deepEqual([await expanded(control), await active(control)], ["true", "P2"], key);
      await keys(page, "Escape");
      assert.equal(await expanded(control), "false", key);
    }
    await keys(page, "ArrowDown", "ArrowDown");
    assert.equal(await active(control), "P3");
    const on = ex("select", "closed").getByRole("option", { name: "P3" });
    assert.deepEqual([await style(on, "outlineStyle"), await style(on, "outlineColor")], ["solid", rgb("emerald")], "the ring is on what the keys move");
    await keys(page, "ArrowDown");
    assert.equal(await active(control), "P3", "it stops at the end");
    await keys(page, "Home");
    assert.equal(await active(control), "P1");
    await keys(page, "End", "Enter");
    assert.deepEqual([await expanded(control), await line(control), await focused(control), await events()], ["false", "P3", true, ["priority:p3"]]);
    await keys(page, "ArrowDown", "Enter");
    assert.deepEqual(await events(), ["priority:p3"], "the same one again is no change");
    await keys(page, "ArrowDown", "Home", "Tab");
    assert.deepEqual([await expanded(control), await line(control), await focused(control)], ["false", "P3", false], "Tab goes on and chooses nothing");
  });

  check("type-ahead: a letter opens it, letters make a word, one letter again goes on, a disabled option is passed over", async ({ page, ex }) => {
    await standStill(page);
    const control = ex("select", "filter").getByRole("combobox", { name: "Status" });
    await control.focus();
    await keys(page, "o");
    assert.deepEqual([await expanded(control), await active(control)], ["true", "On track"], "the next one after the chosen Open");
    await keys(page, "o");
    assert.equal(await active(control), "On hold");
    await page.clock.runFor(700);
    for (const key of "on t") await keys(page, key === " " ? "Space" : key);
    assert.deepEqual([await expanded(control), await active(control)], ["true", "On track"], "a space inside a word chooses nothing");
    await page.clock.runFor(700);
    await keys(page, "Space");
    assert.equal(await line(control), "Status: On track");
    const project = ex("select", "disabled-options-keys-and-hints").getByRole("combobox");
    await project.focus();
    await keys(page, "a");
    assert.equal(await active(project), "Payments", "found by its key ATLAS; Archive is disabled");
    await keys(page, "End");
    assert.equal(await active(project), "Later");
    await keys(page, "ArrowUp");
    assert.equal(await active(project), "Data at rest");
  });

  check("the list: 4px under its button and as wide, the colours of the sheet, a press elsewhere closes it", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("select", "closed");
    const control = example.getByRole("combobox");
    await control.hover();
    assert.equal(await style(control, "backgroundColor"), rgb("raised"));
    await control.click();
    const list = example.locator("[data-part=box]");
    const [c, l] = [await box(control), await box(list)];
    assert.ok(Math.abs(l.y - c.bottom - 4) < 1 && Math.abs(l.x - c.x) < 1 && Math.abs(l.width - c.width) < 1, JSON.stringify([c, l]));
    assert.equal(await style(control, "borderTopColor"), rgb("emerald"));
    const [one, two] = [example.getByRole("option", { name: "P1" }), example.getByRole("option", { name: "P2" })];
    assert.deepEqual([await style(two, "backgroundColor"), await style(two.locator("svg"), "color"), await style(two, "outlineStyle")], [rgb("selected"), rgb("emerald"), "none"], "a press shows no ring");
    assert.deepEqual([await style(one, "color"), await style(one.locator("svg"), "visibility")], [rgb("text-secondary"), "hidden"]);
    await one.hover();
    assert.deepEqual([await style(one, "backgroundColor"), await style(one, "outlineStyle"), await active(control)], [rgb("selected"), "none", "P1"], "what is pointed at is the active one");
    await one.click();
    assert.deepEqual([await line(control), await expanded(control), await focused(control), await events()], ["P1", "false", true, ["priority:p1"]]);
    await page.clock.runFor(600); // longer than a double click takes
    await control.click();
    const other = ex("text-field-and-textarea", "filled").getByRole("textbox").first();
    await other.click();
    assert.deepEqual([await expanded(control), await focused(other)], ["false", true], "the focus stays where the press put it");
  });

  check("a double click neither closes it again nor hits what is under a chosen option", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("select", "closed");
    const control = example.getByRole("combobox");
    for (const gap of [0, 150, 480]) {
      const at = await middle(control);
      await page.mouse.click(...at);
      await page.clock.runFor(gap);
      await again(page);
      assert.equal(await expanded(control), "true", `${gap} ms`);
      await page.clock.runFor(600);
      const option = example.getByRole("option", { name: gap === 150 ? "P2" : "P1" });
      const on = await middle(option);
      await page.evaluate(() => { globalThis.pressed = 0; document.addEventListener("click", () => { globalThis.pressed += 1; }, { capture: true, once: false }); });
      await page.mouse.click(...on);
      const before = await page.evaluate(() => globalThis.pressed);
      await page.clock.runFor(gap);
      await again(page);
      assert.equal(await page.evaluate(() => globalThis.pressed), before, "the second click reaches nothing");
      await page.clock.runFor(600);
    }
    assert.deepEqual(await events(), ["priority:p1", "priority:p2", "priority:p1"]);
    // The guard that the toolbar uses too refuses clicks: what a second press comes down on must not open before the click.
    await page.mouse.click(...await middle(control));
    await keys(page, "Escape");
    await page.clock.runFor(300);
    await again(page);
    assert.equal(await expanded(control), "false", "a refused click opens nothing");
  });

  check("a filter: name before value, several values and an unknown one from a link, and the next choice takes their place", async ({ ex, events }) => {
    const at = (example) => ex("select", example).getByRole("combobox", { name: "Status", exact: true });
    const seen = {};
    for (const e of ["filter", "filter-at-its-first-value", "filter-with-several-values-from-a-link", "filter-with-a-value-that-no-option-has"]) seen[e] = await line(at(e));
    assert.deepEqual(Object.values(seen), ["Status: Open", "Status: All", "Status: Open, Blocked", "Status: archived"]);
    const several = ex("select", "filter-with-several-values-from-a-link");
    await several.getByRole("combobox").click();
    assert.deepEqual(await chosen(several), ["Open", "Blocked"]);
    await several.getByRole("option", { name: "Blocked" }).click();
    assert.deepEqual([await line(at("filter-with-several-values-from-a-link")), await events()], ["Status: Blocked", ["status:blocked"]]);
  });

  check("200 options: opens at the chosen one, no higher than 320px, and goes above where there is no room below", async ({ page, ex }) => {
    const example = ex("select", "200-options");
    const control = example.getByRole("combobox");
    await control.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 200));
    await control.focus();
    await keys(page, "ArrowDown");
    const list = example.locator("[data-part=box]");
    const inside = async () => { const [l, o] = [await box(list), await box(example.locator("[data-active]"))]; return o.y >= l.y && o.bottom <= l.bottom; };
    assert.ok((await box(list)).height <= 320 && await inside());
    await keys(page, "PageDown", "PageDown", "PageDown", "PageDown", "PageDown", "PageDown");
    assert.ok(await inside());
    assert.equal(await control.getAttribute("aria-activedescendant"), await example.getByRole("option").last().getAttribute("id"));
    await keys(page, "Escape");
    await control.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().bottom + scrollY - innerHeight + 20));
    await keys(page, "ArrowDown");
    const [c, l] = [await box(control), await box(list)];
    assert.ok(Math.abs(c.y - l.bottom - 4) < 1 && l.y >= 0 && await inside(), JSON.stringify([c, l]));
  });

  check("a native form posts every choice, hears of each, and reset brings the first ones back", async ({ page, ex, events }) => {
    const form = ex("select", "native-form");
    const submit = form.getByRole("button", { name: "Create" });
    await submit.click();
    await form.getByRole("combobox", { name: "Priority" }).click();
    await form.getByRole("option", { name: "P3" }).click();
    await form.getByRole("combobox", { name: "Status" }).focus();
    await keys(page, "ArrowDown", "Enter"); // All, whose value is empty
    await form.getByRole("combobox", { name: "Type" }).focus();
    await keys(page, "ArrowDown", "Home", "Enter", "Escape");
    await form.getByRole("combobox", { name: "Project" }).fill("orb");
    await keys(page, "Enter");
    await form.getByRole("combobox", { name: "Watchers" }).fill("del");
    await keys(page, "Enter", "Escape");
    await submit.click();
    await form.getByRole("button", { name: "Reset" }).click();
    await submit.click();
    const first = "priority=p2&type=task&type=job&project=nova&watch=atlas";
    assert.deepEqual(await events(), [
      first, "form:priority", "form:status", "form:type", "form:project", "form:watch",
      "priority=p3&status=&type=job&project=orbit&watch=atlas&watch=delta", first,
    ]);
    assert.equal(await line(form.getByRole("combobox", { name: "Priority" })), "P2");
  });

  check("Escape closes the list, and only the next one the dialog around it", async ({ page, ex, events }) => {
    const example = ex("select", "in-a-dialog");
    await example.getByRole("button", { name: "Open the dialog" }).click();
    const dialog = example.getByRole("dialog");
    for (const name of ["Priority", "Type", "Project"]) {
      const control = dialog.getByRole("combobox", { name });
      await control.focus();
      await keys(page, "ArrowDown");
      assert.ok(await dialog.getByRole("listbox").isVisible(), name);
      await keys(page, "Escape");
      assert.deepEqual([await expanded(control), await focused(control), await dialog.isVisible()], ["false", true, true], name);
    }
    assert.deepEqual(await events(), []);
    // A panel that is no <dialog> looks at `defaultPrevented`.
    const priority = dialog.getByRole("combobox", { name: "Priority" });
    const handled = () => priority.evaluate((e) => !e.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await priority.focus();
    await keys(page, "ArrowDown");
    assert.deepEqual([await handled(), await expanded(priority), await handled()], [true, "false", false]);
    await keys(page, "Escape");
    assert.deepEqual([await dialog.isVisible(), await events()], [false, ["dialog closed"]]);
  });

  check("inside a row a press on it or its options is not a press on the row", async ({ page, ex, events }) => {
    const example = ex("select", "in-a-row");
    await example.getByRole("combobox").click();
    await example.getByRole("option", { name: "P1" }).click();
    assert.deepEqual([await events(), new URL(page.url()).hash], [["priority:p1"], ""]);
  });

  check("disabled, loading and empty; a Field gives it name, help and error, and its label opens it", async ({ page, ex }) => {
    const off = ex("select", "disabled").getByRole("combobox");
    assert.ok(await off.isDisabled());
    assert.deepEqual([await style(off, "backgroundColor"), await style(off.locator("[data-part=value]"), "color")], [rgb("canvas"), rgb("text-muted")]);
    for (const [example, words] of [["loading", "Loading…"], ["no-options", "No projects yet"]]) {
      await ex("select", example).getByRole("combobox").focus();
      await keys(page, "ArrowDown", "ArrowDown", "Enter");
      assert.equal(await ex("select", example).locator("[data-part=note]").textContent(), words);
      await keys(page, "Escape");
    }
    const example = ex("select", "in-a-field");
    const control = example.getByRole("combobox", { name: "Status (required)", description: "What the list shows. Choose a status." });
    assert.deepEqual([await control.getAttribute("aria-invalid"), await style(control, "borderTopColor")], ["true", rgb("coral")]);
    await example.getByText("Status", { exact: false }).first().click();
    assert.equal(await expanded(control), "true");
    assert.equal(await example.getByRole("listbox", { name: "Status" }).count(), 1);
  });

  check("a long value is cut in the button and whole in the list; right to left keeps its own direction", async ({ ex }) => {
    const example = ex("select", "long-text");
    const control = example.getByRole("combobox");
    await control.click();
    const text = control.locator("[data-part=line]");
    assert.ok(await text.evaluate((e) => e.scrollWidth > e.clientWidth) && (await box(control)).height < 40);
    for (const o of await example.locator("[role=option] [data-part=text]").all()) assert.ok(await o.evaluate((e) => e.scrollWidth <= e.clientWidth));
    assert.ok((await box(ex("select", "a-long-filter").getByRole("combobox"))).width <= 280);
    const rtl = ex("select", "right-to-left-blank-and-odd-data").getByRole("combobox");
    assert.equal(await style(rtl.locator("[data-part=value]"), "direction"), "rtl");
  });
});

describe("Multi-select", { concurrency: true }, () => {
  check("Space and Enter tick options while the list stays open, and the button counts them", async ({ page, ex, events }) => {
    const example = ex("multi-select", "none");
    const control = example.getByRole("combobox", { name: "Type", exact: true });
    assert.equal(await line(control), "Type");
    await control.focus();
    await keys(page, "Space", "Space", "ArrowDown", "Enter");
    assert.deepEqual([await expanded(control), await line(control), await chosen(example)], ["true", "Type · 2", ["Task", "Session"]]);
    const tick = (name) => example.getByRole("option", { name }).locator("[data-part=tick]");
    assert.deepEqual([await style(tick("Task"), "backgroundColor"), await style(tick("Job"), "backgroundColor")], [rgb("emerald"), rgb("canvas")]);
    await example.getByRole("option", { name: "Task" }).click();
    for (const name of ["Task", "Job", "Decision", "Mission", "Inbox"]) await example.getByRole("option", { name }).click();
    assert.deepEqual([await expanded(control), await line(control)], ["true", "Type · All 6"]);
    await keys(page, "Escape");
    assert.deepEqual([await expanded(control), await focused(control)], ["false", true]);
    assert.equal((await events()).at(-1), "types:session,task,job,decision,mission,inbox");
    const some = ex("multi-select", "some").getByRole("combobox");
    assert.equal(await line(some), "Type · 3");
    assert.deepEqual([await style(some.locator("[data-part=name]"), "color"), await style(some.locator("[data-part=count]"), "color"), await style(ex("multi-select", "disabled").locator("[data-part=name]"), "color")], ["text", "text-secondary", "text-muted"].map(rgb));
  });
});

describe("Combobox", { concurrency: true }, () => {
  check("typing finds, Enter chooses, Escape puts the text back, and an emptied field is nothing chosen", async ({ page, ex, events }) => {
    const example = ex("combobox", "chosen");
    const control = example.getByRole("combobox", { name: "Project", description: "Where the task belongs." });
    assert.equal(await control.inputValue(), "ATLAS Payments");
    await control.click();
    assert.equal(await example.getByRole("option").count(), 4, "all of them, also the others than the chosen one");
    await page.keyboard.type("bil"); // in place of the chosen text, which the press selected
    assert.deepEqual([await control.inputValue(), await example.getByRole("option").count(), await active(control)], ["bil", 1, "Billing"]);
    await keys(page, "Escape");
    assert.deepEqual([await control.inputValue(), await expanded(control), await events()], ["ATLAS Payments", "false", []]);
    await control.fill("zzz");
    assert.deepEqual([await example.locator("[data-part=note]").textContent(), await control.getAttribute("aria-activedescendant")], ["No matches", null]);
    await keys(page, "Enter", "Tab");
    assert.deepEqual([await control.inputValue(), await events()], ["ATLAS Payments", []], "a text that is no option is not taken");
    await control.fill("nova");
    await keys(page, "Enter");
    assert.deepEqual([await control.inputValue(), await focused(control), await events()], ["NOVA Billing", true, ["project:nova"]]);
    await control.fill("");
    await keys(page, "Tab");
    assert.deepEqual([await control.inputValue(), await events()], ["", ["project:nova", "project:null"]]);
  });

  check("several: chips, a button on each, Backspace for the last one, and the focus stays in the field", async ({ page, ex, events }) => {
    const example = ex("combobox", "multi");
    const control = example.getByRole("combobox", { name: "Projects" });
    const chips = () => example.locator("[data-part=chosen]").allTextContents();
    assert.deepEqual(await chips(), ["ATLAS", "ORBIT"]);
    await control.fill("delta");
    await keys(page, "Enter");
    assert.deepEqual([await chips(), await control.inputValue(), await expanded(control), await example.getByRole("option").count()], [["ATLAS", "ORBIT", "DELTA"], "", "true", 4]);
    await keys(page, "Escape");
    await example.getByRole("button", { name: "Remove ATLAS Payments" }).click();
    assert.deepEqual([await chips(), await focused(control), await expanded(control)], [["ORBIT", "DELTA"], true, "false"]);
    await keys(page, "Backspace");
    assert.deepEqual([await chips(), await example.locator("[data-part=spoken]").textContent()], [["ORBIT"], "Chosen: ORBIT Search"]);
    assert.deepEqual(await events(), ["projects:atlas,orbit,delta", "projects:orbit,delta", "projects:orbit"]);
  });

  check("chips that go on a second line move the open list, not under it", async ({ page, ex }) => {
    const example = ex("combobox", "multi");
    const frame = example.locator("[data-part=frame]");
    await example.getByRole("combobox").click();
    const before = (await box(frame)).height;
    for (const name of ["NOVA", "DELTA"]) await example.getByRole("option", { name }).click();
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    const [control, list] = [await box(frame), await box(example.locator(".dodd-options"))];
    assert.ok(control.height > before, "the chips take two lines");
    assert.ok(list.y >= control.bottom || list.bottom <= control.y, `the control ends at ${control.bottom}, the list starts at ${list.y}`);
  });

  check("options that come while it is open: said while they load, and the active one stays the same", async ({ page, ex }) => {
    const example = ex("combobox", "loading-then-loaded");
    const control = example.getByRole("combobox");
    await control.focus();
    await keys(page, "ArrowDown");
    assert.equal(await example.locator("[data-part=note]").textContent(), "Loading…");
    const press = (name) => example.getByRole("button", { name }).evaluate((e) => e.click()); // the host, not a press of somebody
    await press("Loaded");
    assert.deepEqual([await example.locator("[data-part=note]").textContent(), await active(control)], ["", "Payments"]);
    await keys(page, "ArrowDown");
    await press("One more");
    assert.deepEqual([await example.getByRole("option").count(), await active(control)], [5, "Billing"]);
  });

  check("a screen reader hears that options load, that there are none and how many match, a moment after each", async ({ page, ex }) => {
    await standStill(page);
    const example = ex("combobox", "loading-then-loaded");
    const [control, said] = [example.getByRole("combobox"), example.getByRole("status")];
    const later = async () => { const before = await said.textContent(); await page.clock.runFor(500); return [before, await said.textContent()]; };
    await control.focus();
    await keys(page, "ArrowDown");
    assert.deepEqual(await later(), ["", "Loading…"], "not there when the list opens, so it is a change");
    await example.getByRole("button", { name: "Loaded" }).evaluate((e) => e.click());
    assert.deepEqual(await later(), ["Loading…", ""]);
    await control.fill("at");
    assert.deepEqual(await later(), ["", "2 matches"]);
    await control.fill("atl");
    assert.deepEqual(await later(), ["2 matches", "1 match"]);
    await control.fill("atlz");
    assert.deepEqual(await later(), ["1 match", "No matches"]);
  });

  check("a chosen value is no raw id while its options load, and keeps its name when they are gone", async ({ ex }) => {
    assert.equal(await line(ex("select", "loading-with-a-value-from-a-link").getByRole("combobox")), "Project: Loading…");
    const example = ex("combobox", "chosen-options-on-their-way");
    const control = example.getByRole("combobox");
    assert.equal(await control.inputValue(), "Loading…");
    for (const press of ["Loaded", "None"]) {
      await example.getByRole("button", { name: press }).click();
      assert.equal(await control.inputValue(), "ORBIT Search", press);
    }
  });

  check("a press on its icon selects the text too, so typing takes its place", async ({ page, ex, events }) => {
    const example = ex("combobox", "chosen");
    await example.locator("[data-part=frame] > svg").click({ force: true });
    await page.keyboard.type("nova");
    await keys(page, "Enter");
    assert.deepEqual([await example.getByRole("combobox").inputValue(), await events()], ["NOVA Billing", ["project:nova"]]);
  });

  check("options that come late near the lower edge: the list goes above, and stays there while it gets shorter", async ({ page, ex }) => {
    const example = ex("combobox", "loading-then-loaded");
    const control = example.getByRole("combobox");
    const [frame, list] = [example.locator("[data-part=frame]"), example.locator("[data-part=box]")];
    await frame.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().bottom + scrollY - innerHeight + 60));
    await control.focus();
    await keys(page, "ArrowDown");
    const at = async () => { const [f, l] = [await box(frame), await box(list)]; return { above: Math.abs(f.y - l.bottom - 4) < 1, below: Math.abs(l.y - f.bottom - 4) < 1, inside: l.y >= 0 && l.bottom <= 1080 }; };
    assert.deepEqual(await at(), { above: false, below: true, inside: true });
    await example.getByRole("button", { name: "Loaded" }).evaluate((e) => e.click());
    assert.deepEqual([await at(), await example.getByRole("option").count()], [{ above: true, below: false, inside: true }, 4]);
    await page.keyboard.type("bil");
    assert.deepEqual([await at(), await example.getByRole("option").count()], [{ above: true, below: false, inside: true }, 1]);
  });

  check("required with several is met by a choice; a form elsewhere gets the values and its reset counts", async ({ page, ex, events }) => {
    const example = ex("combobox", "required-for-a-form-elsewhere");
    const control = example.getByRole("combobox", { name: "Watchers (required)" });
    const [create, reset] = ["Create", "Reset"].map((name) => example.getByRole("button", { name }));
    await create.click();
    assert.deepEqual([await events(), await focused(control)], [[], true], "not sent, and the browser says where");
    await control.fill("nova");
    await keys(page, "Enter", "Escape");
    await create.click();
    assert.deepEqual([await events(), await control.getAttribute("aria-required")], [["watch=nova&priority=p2"], "true"]);
    await reset.click();
    await create.click();
    assert.deepEqual([(await events()).length, await example.locator("[data-part=chip]").count()], [1, 0]);
  });

  check("in a disabled fieldset neither the field nor its icon opens the list", async ({ page, ex }) => {
    const example = ex("combobox", "in-a-disabled-fieldset");
    const b = await (async () => { await example.scrollIntoViewIfNeeded(); return box(example.locator("[data-part=frame]")); })();
    for (const x of [b.x + 40, b.right - 16]) await page.mouse.click(x, b.y + b.height / 2);
    assert.deepEqual([await example.getByRole("listbox").count(), await expanded(example.getByRole("combobox"))], [0, "false"]);
  });

  check("200 options: typing leaves the few that match", async ({ page, ex, events }) => {
    const example = ex("combobox", "200-options");
    const control = example.getByRole("combobox");
    await control.fill("atlas-150");
    assert.equal(await example.getByRole("option").count(), 1);
    await keys(page, "Enter");
    assert.deepEqual([await events(), await control.inputValue()], [["task:t150"], "ATLAS-150 Audit key lifetime"]);
  });
});

describe("Combobox with free text", { concurrency: true }, () => {
  const chips = (example) => example.locator("[data-part=chosen]").allTextContents();
  const texts = (example) => example.locator("[role=option] [data-part=text]").allTextContents();

  check("labels: a suggestion first, a new one last, a comma, a pasted list, and what is typed stays on going on", async ({ page, ex, events }) => {
    const example = ex("combobox", "labels-also-new-ones");
    const control = example.getByRole("combobox", { name: "Labels" });
    await control.fill("#bug");
    assert.deepEqual(await texts(example), ["bug", "bug-bash"], "a # is no part of a label");
    await keys(page, "Enter");
    await control.fill("pay");
    assert.deepEqual(await texts(example), ["payments", "Add “pay”"]);
    await keys(page, "ArrowDown", "Enter");
    assert.deepEqual(await chips(example), ["backend", "bug", "pay"]);
    await control.fill("needs review, #bug, ,ops,");
    assert.deepEqual([await chips(example), await control.inputValue()], [["backend", "bug", "pay", "needs-review", "ops"], ""]);
    await control.fill("BACKEND");
    await keys(page, "Tab");
    await control.fill("late");
    await keys(page, "Tab");
    await control.fill("dropped");
    await keys(page, "Escape");
    assert.deepEqual([await chips(example), await control.inputValue()], [["backend", "bug", "pay", "needs-review", "ops", "late"], ""]);
    assert.equal((await events()).at(-1), "labels:backend,bug,pay,needs-review,ops,late");
  });

  check("labels: Enter never takes a chosen one away, also when the text names it or is a part of it", async ({ page, ex, events }) => {
    const example = ex("combobox", "labels-also-new-ones");
    const control = example.getByRole("combobox", { name: "Labels" });
    await control.fill("backend");
    assert.deepEqual([await texts(example), await example.locator("[data-part=note]").textContent()], [[], "Already chosen"]);
    await keys(page, "Enter");
    assert.deepEqual([await chips(example), await events()], [["backend"], []]);
    await control.fill("end");
    assert.deepEqual(await texts(example), ["Add “end”"]);
    await keys(page, "Enter");
    assert.deepEqual([await chips(example), await events()], [["backend", "end"], ["labels:backend,end"]]);
  });

  check("one value: Enter keeps the text, a name in full is its option, a suggestion is an arrow away", async ({ page, ex, events }) => {
    const example = ex("combobox", "free-text");
    const control = example.getByRole("combobox", { name: "Area" });
    assert.equal(await control.inputValue(), "Ledger");
    await control.fill("pay");
    assert.deepEqual(await texts(example), ["Use “pay”", "Payments", "Payouts"]);
    await keys(page, "Enter");
    assert.equal(await control.inputValue(), "pay");
    await control.fill("pay");
    await keys(page, "Enter");
    assert.deepEqual([await control.inputValue(), (await events()).length], ["pay", 1], "typed once more it is no suggestion either");
    await control.fill("pay");
    await keys(page, "ArrowDown", "Enter");
    await control.fill("search");
    await keys(page, "Tab");
    assert.deepEqual([await control.inputValue(), (await events()).length], ["Search", 3]);
  });
});

describe("on a phone", { concurrency: true }, () => {
  check("a sheet at the lower edge: 44px rows, focus back to the button after a choice, Done, Close and a press beside it", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("select", "closed");
    const control = example.getByRole("combobox");
    const sheet = example.locator("[data-part=box]");
    await control.click();
    const s = await box(sheet);
    assert.ok(s.x === 0 && s.width === 360 && Math.abs(s.bottom - 780) < 1, JSON.stringify(s));
    assert.equal(await sheet.locator("[data-part=title]").textContent(), "Priority");
    await expectTargets(page, { min: 44, scope: ".dodd-options" });
    for (const o of await example.getByRole("option").all()) assert.ok((await box(o)).height >= 44);
    await example.getByRole("option", { name: "P3" }).click();
    assert.deepEqual([await sheet.count(), await focused(control), await line(control), await events()], [0, true, "P3", ["priority:p3"]]);
    await page.clock.runFor(600); // longer than a double tap takes
    await control.click();
    await page.mouse.click(180, 40);
    assert.deepEqual([await sheet.count(), await focused(control)], [0, true], "a press beside it closes it and hits nothing else");
    await page.clock.runFor(600);
    const several = ex("multi-select", "none");
    await several.getByRole("combobox").click();
    await several.getByRole("option", { name: "Job" }).click();
    await several.getByRole("button", { name: "Close" }).click();
    assert.deepEqual([await several.getByRole("listbox").count(), await line(several.getByRole("combobox"))], [0, "Type: Job"]);
  }, { view: "phone" });

  check("combobox: the sheet has the text field, with 16px text, and gives the focus back", async ({ page, ex, events }) => {
    const example = ex("combobox", "nothing-chosen");
    const control = example.locator("[data-part=control]");
    const search = example.locator("[data-part=search]");
    await control.click();
    assert.ok(await focused(search));
    assert.ok(parseFloat(await style(search, "fontSize")) >= 16);
    assert.equal(await style(example.getByRole("button", { name: "Close" }), "fontWeight"), "500", "the button of the sheet looks like a button");
    await page.keyboard.type("orb");
    assert.deepEqual([await active(search), await example.getByRole("option").count()], ["Search", 1]);
    await keys(page, "Enter");
    assert.deepEqual([await search.count(), await focused(control), await control.inputValue(), await events()], [0, true, "ORBIT Search", ["project:orbit"]]);
  }, { view: "phone" });

  check("a chosen combobox is searched at once: what is typed takes the place of the chosen text", async ({ page, ex, events }) => {
    const example = ex("combobox", "chosen");
    await example.locator("[data-part=control]").click();
    const search = example.locator("[data-part=search]");
    assert.equal(await search.inputValue(), "ATLAS Payments");
    await page.keyboard.type("nova");
    assert.deepEqual([await search.inputValue(), await active(search)], ["nova", "Billing"]);
    await keys(page, "Enter");
    assert.deepEqual(await events(), ["project:nova"]);
  }, { view: "phone" });

  check("the host closes the sheet while its field has the focus: it goes to the control", async ({ page, ex }) => {
    await standStill(page);
    const example = ex("combobox", "closed-by-its-host");
    await example.locator("[data-part=control]").click();
    assert.ok(await focused(example.locator("[data-part=search]")));
    await page.keyboard.type("o");
    await page.clock.runFor(1100);
    assert.equal(await example.getByRole("listbox").count(), 0);
    assert.ok(await focused(example.locator("[data-part=control]")));
    assert.equal(await example.locator("[data-part=control]").inputValue(), "", "what was typed goes with it");
  }, { view: "phone" });

  check("free text: Done keeps a new one, Escape drops it, and only the options count as matches", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("combobox", "free-text");
    const [control, search] = [example.locator("[data-part=control]"), example.locator("[data-part=search]")];
    await control.click();
    await search.fill("pa");
    await page.clock.runFor(500);
    assert.deepEqual([await example.getByRole("option").count(), await example.getByRole("status").textContent()], [3, "2 matches"]);
    await keys(page, "Escape");
    assert.deepEqual([await control.inputValue(), await events()], ["Ledger", []]);
    await page.clock.runFor(600);
    await control.click();
    await search.fill("pa");
    await example.getByRole("button", { name: "Done" }).click();
    assert.equal(await control.inputValue(), "pa");
  }, { view: "phone" });

  check("200 options and long texts at 360px: the sheet scrolls and nothing is wider than the screen", async ({ page, ex }) => {
    for (const [component, name] of [["select", "200-options"], ["select", "long-text"], ["combobox", "long-text"]]) {
      const example = ex(component, name);
      const control = example.locator("[data-part=control]");
      await control.focus();
      await keys(page, "ArrowDown");
      const s = await box(example.locator("[data-part=box]"));
      assert.ok(s.y >= 780 * 0.14 && s.bottom <= 781 && s.width === 360, `${component} ${name} ${JSON.stringify(s)}`);
      const list = example.getByRole("listbox");
      assert.ok(await list.evaluate((e) => e.scrollWidth <= e.clientWidth), name);
      assert.deepEqual(await violations(page), []);
      await keys(page, "Escape");
    }
  }, { view: "phone" });

  check("44px targets, 16px text, nothing cut or wider than the screen", async ({ page }) => {
    // The title of a row is a stretched link: its target is the row, which 24-ui-rows measures.
    for (const c of FAMILY) await expectTargets(page, { min: 44, scope: `[data-component="${c}"]`, allow: ".dodd-row a[data-part=title]" });
    await expectNotClipped(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    const sizes = await page.locator(FAMILY.map((c) => `[data-component="${c}"] [role=combobox]`).join()).evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(sizes.length > 30 && sizes.every((s) => s >= 16), `smallest ${Math.min(...sizes)}px`);
  }, { view: "phone" });
});

describe("the whole family of selects", { concurrency: true }, () => {
  check("desktop: nothing cut, and axe finds no WCAG A or AA problem with lists open", async ({ page, ex }) => {
    assert.equal(await ex("select", "open").getByRole("listbox").count(), 1);
    await expectNotClipped(page);
    assert.deepEqual(await violations(page), []);
  });

  for (const view of ["desktop", "phone"]) {
    check(`text of twice the size, ${view}: the controls and options grow with it and cut nothing`, async ({ page, ex }) => {
      await page.addStyleTag({ content: LARGE });
      const cut = () => page.evaluate((family) => {
        const boxes = document.querySelectorAll(family.map((c) => `[data-component="${c}"] :is(.dodd-input, [data-part=option], .dodd-sheet [data-part=head])`).join());
        return [...boxes].filter((e) => e.getClientRects().length).flatMap((e) => {
          const b = e.getBoundingClientRect();
          const line = parseFloat(getComputedStyle(e).lineHeight);
          const out = [...e.querySelectorAll("[data-part=line], [data-part=chip], [data-part=text], [data-part=title], button, input")].filter((c) => { const r = c.getBoundingClientRect(); return r.height && (r.top < b.top - 1 || r.bottom > b.bottom + 1); });
          return b.height < line || out.length ? [`${e.closest("[data-example]").dataset.example}: ${e.className || e.dataset.part} ${b.height}px, a line of ${line}px`] : [];
        });
      }, FAMILY);
      assert.deepEqual(await cut(), []);
      for (const [component, name] of [["select", "disabled-options-keys-and-hints"], ["combobox", "chosen"]]) {
        const example = ex(component, name);
        await example.locator("[data-part=control]").focus();
        await keys(page, "ArrowDown");
        assert.deepEqual(await cut(), [], `${name}, open`);
        const list = example.getByRole("listbox");
        assert.ok(await list.evaluate((e) => e.scrollWidth <= e.clientWidth), name);
        await keys(page, "Escape");
      }
    }, { view });
  }

  check("forced colours keep chosen, active and other options apart", async ({ page, ex }) => {
    const option = (name) => ex("multi-select", "open").getByRole("option", { name });
    const colours = async (name) => [await style(option(name), "backgroundColor"), await style(option(name).locator("[data-part=tick] svg"), "visibility")];
    const [task, session, job] = [await colours("Task"), await colours("Session"), await colours("Job")];
    assert.notEqual(task[0], session[0], "active");
    assert.deepEqual([session[1], job[1]], ["visible", "hidden"]);
    await ex("select", "closed").getByRole("combobox").focus();
    await keys(page, "ArrowDown");
    assert.notEqual(await style(ex("select", "closed").getByRole("option", { name: "P2" }), "backgroundColor"), await style(ex("select", "closed").getByRole("option", { name: "P1" }), "backgroundColor"));
  }, { forcedColors: "active" });
});
