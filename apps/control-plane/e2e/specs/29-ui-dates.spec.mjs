// Date picker, Time picker and the free text of the Combobox of @dodd/ui in a real browser: typing, the calendar, the clock, zones, forms.
// The page is built from the package's own examples (packages/ui/src/examples/dates.tsx); there it is always 20 December 2026, a Sunday.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack } from "../lib/device.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("date-picker", "time-picker");

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const expanded = (control) => control.getAttribute("aria-expanded");
const onDay = (page) => page.evaluate(() => document.activeElement.getAttribute("aria-label"));
const keys = async (page, ...names) => { for (const name of names) await page.keyboard.press(name); };
/** Time stands still, so a slow machine can't change the gap between two presses; `later` is longer than a double click takes. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(Date.now() + 60_000); };
const later = (page) => page.clock.runFor(600);
const violations = async (page) => {
  await page.evaluate(axe.source);
  const found = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
  return found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`);
};

describe("Date picker", { concurrency: true }, () => {
  check("typing: Enter or going on takes it, a text that is no date stays with the reason, Escape brings the date back", async ({ page, ex, events }) => {
    const example = ex("date-picker", "chosen");
    const control = example.getByRole("combobox", { name: "Due" });
    assert.equal(await control.inputValue(), "24 Dec");
    await control.click();
    await page.keyboard.type("5 jan"); // in place of the date, which the press selected
    assert.deepEqual([await expanded(control), await example.locator("[data-part=month-name]").textContent(), await events()], ["true", "January 2027", []], "the calendar follows");
    await keys(page, "Enter");
    assert.deepEqual([await expanded(control), await control.inputValue(), await focused(control), await events()], ["false", "5 Jan 2027", true, ["date:2027-01-05"]]);
    await control.fill("tomorrow");
    await keys(page, "Tab");
    assert.deepEqual([await control.inputValue(), await events()], ["21 Dec", ["date:2027-01-05", "date:2026-12-21"]]);
    await control.fill("soon");
    await keys(page, "Tab");
    const alert = example.getByRole("alert");
    assert.deepEqual([await control.inputValue(), await alert.textContent(), await control.getAttribute("aria-invalid"), await control.evaluate((e) => e.validity.valid)], ["soon", "Not a date. Write it like 24 Dec or 2026-12-24.", "true", false]);
    assert.equal(await example.getByRole("combobox", { description: "Not a date. Write it like 24 Dec or 2026-12-24." }).count(), 1);
    assert.equal(await style(example.locator("[data-part=frame]"), "borderTopColor"), rgb("coral"));
    await control.focus();
    await keys(page, "Escape");
    assert.deepEqual([await control.inputValue(), await alert.count(), await control.evaluate((e) => e.validity.valid)], ["21 Dec", 0, true]);
    await control.fill("");
    await keys(page, "Enter");
    assert.deepEqual([await control.inputValue(), (await events()).at(-1)], ["", "date:"]);
  });

  check("Tab after a press goes on to the next field, not into the calendar", async ({ page, ex }) => {
    const form = ex("date-picker", "native-form");
    await form.getByRole("combobox", { name: "Due" }).click();
    await page.keyboard.type("31.12.");
    await keys(page, "Tab");
    assert.ok(await focused(form.getByRole("combobox", { name: "Planned for" })));
    assert.deepEqual([await form.getByRole("grid").count(), await form.getByRole("combobox", { name: "Due" }).inputValue()], [0, "31 Dec"]);
  });

  check("keyboard: the arrows go through the days, also over the ends of months and years; Enter takes one", async ({ page, ex, events }) => {
    const example = ex("date-picker", "chosen");
    const control = example.getByRole("combobox");
    await control.focus();
    const steps = [
      ["ArrowDown", "Thursday 24 December 2026"], ["ArrowDown", "Thursday 31 December 2026"], ["ArrowRight", "Friday 1 January 2027"], ["ArrowLeft", "Thursday 31 December 2026"],
      ["Home", "Monday 28 December 2026"], ["End", "Sunday 3 January 2027"], ["ArrowUp", "Sunday 27 December 2026"], ["PageDown", "Wednesday 27 January 2027"],
      ["End", "Sunday 31 January 2027"], ["PageDown", "Sunday 28 February 2027"], ["Shift+PageDown", "Monday 28 February 2028"], ["ArrowRight", "Tuesday 29 February 2028"],
      ["Shift+PageUp", "Sunday 28 February 2027"], ["PageUp", "Thursday 28 January 2027"],
    ];
    for (const [key, day] of steps) {
      await keys(page, key);
      assert.equal(await onDay(page), day, key);
    }
    assert.equal(await example.getByRole("grid", { name: "January 2027" }).count(), 1);
    assert.equal(await example.locator("[data-part=day][tabindex='0']").count(), 1);
    await keys(page, "Enter");
    assert.deepEqual([await expanded(control), await focused(control), await control.inputValue(), await events()], ["false", true, "28 Jan 2027", ["date:2027-01-28"]]);
    await keys(page, "ArrowDown", "ArrowDown", "Escape");
    assert.deepEqual([await expanded(control), await focused(control), await control.inputValue(), (await events()).length], ["false", true, "28 Jan 2027", 1]);
  });

  check("pointer: the calendar of the sheet, its months, a day, Today and Clear", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("date-picker", "chosen");
    const control = example.getByRole("combobox");
    const day = (name) => example.getByRole("gridcell", { name, exact: true });
    await control.click();
    const [c, l] = [await box(example.locator("[data-part=frame]")), await box(example.locator("[data-part=box]"))];
    assert.ok(Math.abs(l.y - c.bottom - 4) < 1 && Math.abs(l.x - c.x) < 1, JSON.stringify([c, l]));
    assert.deepEqual((await example.getByRole("columnheader").allTextContents()).join(""), "MTWTFSS");
    const [today, chosen] = [day("Sunday 20 December 2026"), day("Thursday 24 December 2026")];
    assert.deepEqual([await style(today, "borderTopColor"), await style(today, "color"), await today.getAttribute("aria-current")], [rgb("emerald"), rgb("emerald"), "date"]);
    assert.deepEqual([await style(chosen, "backgroundColor"), await chosen.getAttribute("aria-selected")], [rgb("selected"), "true"]);
    assert.equal(await style(day("Friday 1 January 2027"), "color"), rgb("text-muted"));
    const height = (await box(example.locator("[data-part=calendar]"))).height;
    await example.getByRole("button", { name: "Next month" }).click();
    await later(page);
    await example.getByRole("button", { name: "Next month" }).click();
    assert.equal(await example.locator("[data-part=month-name]").textContent(), "February 2027");
    assert.equal((await box(example.locator("[data-part=calendar]"))).height, height, "nothing moves under the pointer");
    assert.ok(await focused(control), "a press leaves the focus in the field");
    await day("Sunday 28 February 2027").click();
    assert.deepEqual([await expanded(control), await control.inputValue(), await focused(control)], ["false", "28 Feb 2027", true]);
    await later(page);
    for (const [name, shown] of [["Today", "20 Dec"], ["Clear", ""]]) {
      await control.click();
      await later(page);
      await example.getByRole("button", { name }).click();
      assert.equal(await control.inputValue(), shown);
      await later(page);
    }
    assert.deepEqual(await events(), ["date:2027-02-28", "date:2026-12-20", "date:"]);
    await control.click();
    assert.equal(await example.getByRole("button", { name: "Clear" }).count(), 0, "nothing to clear");
    await page.mouse.click(1900, 5);
    assert.equal(await expanded(control), "false");
  });

  check("a month that goes takes its day along: the focus goes to the day in its place", async ({ page, ex }) => {
    await standStill(page);
    const example = ex("date-picker", "chosen");
    await example.getByRole("combobox").focus();
    await keys(page, "ArrowDown");
    await example.getByRole("button", { name: "Previous month" }).click();
    assert.equal(await onDay(page), "Tuesday 24 November 2026");
  });

  check("another value of the host shows at once, also over what is being typed", async ({ page, ex, events }) => {
    const example = ex("date-picker", "saved-by-its-host");
    const control = example.getByRole("combobox", { name: "Due" });
    assert.equal(await example.locator("[data-part=name]").textContent(), "Due");
    await control.fill("1 Feb");
    await example.getByRole("button", { name: "Another one from the host" }).evaluate((e) => e.click());
    assert.deepEqual([await control.inputValue(), await events()], ["5 Jan 2027", []]);
  });

  check("a native form posts plain days and times, hears of each, is not sent with a text that is no date, and resets", async ({ page, ex, events }) => {
    const form = ex("date-picker", "native-form");
    const submit = form.getByRole("button", { name: "Create" });
    const due = form.getByRole("combobox", { name: "Due" });
    await submit.click();
    await due.fill("1/3/2027");
    await keys(page, "Tab");
    await form.getByRole("combobox", { name: "Start" }).fill("9");
    await submit.click();
    await due.fill("whenever");
    await submit.click();
    assert.equal((await events()).length, 4, "not sent");
    await form.getByRole("button", { name: "Reset" }).click();
    assert.deepEqual([await due.inputValue(), await form.getByRole("alert").count()], ["24 Dec", 0]);
    await submit.click();
    const first = "due=2026-12-24&on=&start=11:00";
    assert.deepEqual(await events(), [first, "form:due", "form:start", "due=2027-03-01&on=&start=09:00", first]);
  });

  check("Escape closes the calendar, and only the next one the dialog around it", async ({ page, ex, events }) => {
    const example = ex("date-picker", "in-a-dialog");
    await example.getByRole("button", { name: "Open the dialog" }).click();
    const dialog = example.getByRole("dialog", { name: "Create task" });
    for (const name of ["Due", "Start"]) {
      const control = dialog.getByRole("combobox", { name });
      await control.focus();
      await keys(page, "ArrowDown", "ArrowDown");
      assert.equal(await dialog.getByRole("dialog", { name }).count(), 1, "named by its Field");
      await keys(page, "Escape");
      assert.deepEqual([await expanded(control), await focused(control), await dialog.isVisible()], ["false", true, true], name);
      await control.fill("x");
      await keys(page, "Escape");
      assert.deepEqual([await control.inputValue(), await dialog.isVisible()], ["", true], "the first one drops the text");
    }
    await keys(page, "Escape");
    assert.deepEqual([await dialog.isVisible(), await events()], [false, ["dialog closed"]]);
  });

  check("overdue in amber, a disabled one, an error of the host, and a value that is no day", async ({ ex }) => {
    const overdue = ex("date-picker", "overdue");
    assert.equal(await overdue.getByRole("combobox").inputValue(), "18 Dec · overdue");
    for (const part of ["[data-part=control]", "[data-part=frame] > svg"]) assert.equal(await style(overdue.locator(part), "color"), rgb("amber"));
    assert.ok(await ex("date-picker", "disabled").getByRole("combobox").isDisabled());
    const field = ex("date-picker", "error-of-its-host");
    const control = field.getByRole("combobox", { name: "Due (required)", description: "Choose a day after the start." });
    assert.equal(await control.getAttribute("aria-invalid"), "true");
    const odd = ex("date-picker", "no-day-of-the-calendar");
    assert.deepEqual([await odd.getByRole("combobox").inputValue(), await odd.getByRole("alert").count()], ["2027-02-30", 1]);
  });

  for (const timezoneId of ["Pacific/Kiritimati", "America/Los_Angeles"]) {
    check(`no day shifts in ${timezoneId}`, async ({ page, ex, events }) => {
      const example = ex("date-picker", "chosen");
      const control = example.getByRole("combobox");
      assert.equal(await control.inputValue(), "24 Dec");
      await control.click();
      await example.getByRole("gridcell", { name: "Thursday 31 December 2026" }).click();
      await control.fill("1 Jan");
      await keys(page, "Enter");
      assert.deepEqual(await events(), ["date:2026-12-31", "date:2027-01-01"]);
    }, { timezoneId });
  }
});

describe("Time picker", { concurrency: true }, () => {
  check("typing, and the keys in both columns", async ({ page, ex, events }) => {
    const example = ex("time-picker", "chosen");
    const control = example.getByRole("combobox", { name: "Start" });
    await control.fill("2:30 pm");
    await keys(page, "Enter");
    assert.equal(await control.inputValue(), "14:30");
    const on = () => page.evaluate(() => [document.activeElement.parentElement.getAttribute("aria-label"), document.activeElement.textContent].join(" "));
    const seen = [];
    for (const key of ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowLeft", "Home", "ArrowUp", "End"]) { await keys(page, key); seen.push(await on()); }
    assert.deepEqual(seen, ["Hour 14", "Hour 15", "Minute 30", "Minute 45", "Minute 45", "Hour 15", "Hour 00", "Hour 00", "Hour 23"]);
    assert.deepEqual([await control.inputValue(), await events()], ["23:45", ["time:14:30"]], "only written until it is taken");
    await keys(page, "Enter");
    assert.deepEqual([await expanded(control), await focused(control), await events()], ["false", true, ["time:14:30", "time:23:45"]]);
    await control.fill("25:00");
    await keys(page, "Enter");
    assert.equal(await example.getByRole("alert").textContent(), "Not a time. Write it like 14:30.");
  });

  check("pointer: the hour stays open, the minute takes it; the chosen ones are in view", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("time-picker", "empty");
    const control = example.getByRole("combobox");
    await control.click();
    await later(page);
    await example.getByRole("listbox", { name: "Hour" }).getByRole("option", { name: "11" }).click();
    assert.deepEqual([await expanded(control), await control.inputValue(), await events()], ["true", "11:00", []]);
    assert.equal(await style(example.getByRole("option", { name: "11" }), "backgroundColor"), rgb("selected"));
    await later(page);
    await example.getByRole("listbox", { name: "Minute" }).getByRole("option", { name: "45" }).click();
    assert.deepEqual([await expanded(control), await control.inputValue(), await events()], ["false", "11:45", ["time:11:45"]]);
    const late = ex("time-picker", "a-minute-between-the-steps");
    await late.getByRole("combobox").click();
    for (const [name, option] of [["Hour", "23"], ["Minute", "59"]]) {
      const [l, o] = [await box(late.getByRole("listbox", { name })), await box(late.getByRole("listbox", { name }).getByRole("option", { name: option }))];
      assert.ok(o.y >= l.y && o.bottom <= l.bottom, name);
    }
  });
});

describe("on a phone", { concurrency: true }, () => {
  check("a sheet with 44px targets, its own field with 16px text, and the focus back afterwards", async ({ page, ex, events }) => {
    await standStill(page);
    for (const [component, pick] of [["date-picker", "Thursday 31 December 2026"], ["time-picker", "30"]]) {
      const example = ex(component, "chosen");
      const control = example.locator("[data-part=control]");
      await control.click();
      const s = await box(example.locator("[data-part=box]"));
      assert.ok(s.x === 0 && s.width === 360 && Math.abs(s.bottom - 780) < 1 && s.y > 100, JSON.stringify(s));
      assert.equal(await focused(example.locator("[data-current]")), true, "no keyboard covers it");
      await expectTargets(page, { min: 44, scope: ".dodd-options" });
      for (const o of await example.locator("[data-part=day], [data-part=choice]").all()) { const b = await box(o); assert.ok(b.height >= 44 && b.width >= 44, JSON.stringify(b)); }
      const search = example.locator("[data-part=search]");
      assert.ok(parseFloat(await style(search, "fontSize")) >= 16);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
      await later(page);
      await example.locator("[data-part=day], [data-column=minute]").and(example.locator(component === "date-picker" ? `[aria-label="${pick}"]` : ":text-is('30')")).click();
      assert.deepEqual([await search.count(), await focused(control)], [0, true]);
      await later(page);
      await control.click();
      await search.fill(component === "date-picker" ? "1 feb" : "9.05");
      await example.getByRole("button", { name: "Done" }).click();
      assert.equal(await search.count(), 0);
      await later(page);
    }
    assert.deepEqual(await events(), ["date:2026-12-31", "date:2027-02-01", "time:11:30", "time:09:05"]);
  }, { view: "phone" });

  check("Back closes the sheet and stays on the page; what was typed goes, Done takes it", async ({ page, ex, events }) => {
    await standStill(page);
    await escapeIsBack(page);
    const place = () => page.evaluate(() => [location.href, history.length]);
    const at = await place();
    for (const [component, first, typed, shown] of [["date-picker", "24 Dec", "1 feb", "1 Feb 2027"], ["time-picker", "11:00", "9.05", "09:05"]]) {
      const example = ex(component, "chosen");
      const control = example.locator("[data-part=control]");
      const search = example.locator("[data-part=search]");
      await control.click();
      await search.fill(typed);
      await keys(page, "Escape");
      assert.deepEqual([await search.count(), await focused(control), await control.inputValue()], [0, true, first]);
      await later(page);
      await control.click();
      await search.fill(typed);
      await keys(page, "Tab");
      assert.ok(await example.getByRole("dialog").evaluate((e) => e.contains(document.activeElement)), "Tab stays in the sheet");
      await example.getByRole("button", { name: "Done" }).click();
      assert.equal(await control.inputValue(), shown);
      await later(page);
    }
    assert.deepEqual([await events(), await place()], [["date:2027-02-01", "time:09:05"], at]);
  }, { view: "phone" });

  check("axe finds no WCAG A or AA problem in the sheets", async ({ page, ex }) => {
    for (const component of ["date-picker", "time-picker"]) {
      await ex(component, "chosen").locator("[data-part=control]").click();
      assert.deepEqual(await violations(page), []);
      await keys(page, "Escape");
    }
  }, { view: "phone" });

  check("44px targets, 16px text, nothing cut or wider than the screen", async ({ page }) => {
    for (const c of ["date-picker", "time-picker"]) await expectTargets(page, { min: 44, scope: `[data-component="${c}"]` });
    await expectNotClipped(page);
    const sizes = await page.locator("[data-component=date-picker] input, [data-component=time-picker] input").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(sizes.length > 12 && sizes.every((s) => s >= 16), `smallest ${Math.min(...sizes)}px`);
  }, { view: "phone" });
});

describe("the date family", { concurrency: true }, () => {
  check("desktop: nothing cut, and axe finds no WCAG A or AA problem with a calendar and a clock open", async ({ page, ex }) => {
    assert.equal(await ex("date-picker", "open").getByRole("grid").count(), 1);
    assert.equal(await ex("time-picker", "open").getByRole("listbox").count(), 2);
    await expectNotClipped(page);
    assert.deepEqual(await violations(page), []);
  });

  check("forced colours keep the chosen day and today apart from the others", async ({ ex }) => {
    const day = (name) => ex("date-picker", "open").getByRole("gridcell", { name });
    const [today, chosen, other] = [day("Sunday 20 December 2026"), day("Thursday 24 December 2026"), day("Tuesday 15 December 2026")];
    assert.notEqual(await style(chosen, "backgroundColor"), await style(other, "backgroundColor"));
    assert.notEqual(await style(today, "borderTopColor"), await style(other, "borderTopColor"));
  }, { forcedColors: "active" });
});
