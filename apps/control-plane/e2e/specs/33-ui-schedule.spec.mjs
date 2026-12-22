// Schedule editor of @dodd/ui in a real browser: choices, words, saving and refusing, focus.
// The page is built from the package's own examples (packages/ui/src/examples/schedules.tsx) and served from a fake origin.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { check, style } from "../lib/examples.mjs";

const ONE = '[data-component="schedule-editor"]';
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const keys = async (page, ...names) => { for (const name of names) await page.keyboard.press(name); };
/** Time stands still, so a slow machine can't change the gap between two presses; `later` is longer than a double click takes. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(Date.now() + 60_000); };
const later = (page) => page.clock.runFor(600);
const violations = async (page) => {
  await page.evaluate(axe.source);
  const found = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
  return found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`);
};

const words = (example) => example.locator("[data-part=words]").textContent();

describe("Schedule editor", { concurrency: true }, () => {
  const line = (example) => example.locator("[data-part=line]").first().textContent();
  const often = async (example, page, name) => {
    await example.getByRole("combobox", { name: "How often" }).focus();
    await keys(page, "ArrowDown");
    await example.getByRole("option", { name }).click();
  };

  check("view and edit: days, time, the words, Save, and the focus there and back", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("schedule-editor", "view");
    const edit = example.getByRole("button", { name: "Edit the schedule of night-reconcile" });
    assert.equal(await line(example), "Daily at 11:00 · next run in 3h");
    await edit.click();
    assert.ok(await focused(example.getByRole("combobox", { name: "How often" })));
    assert.equal(await words(example), "Runs every day at 11:00 local time (UTC+4)");
    await later(page);
    await often(example, page, "Weekly");
    await example.getByRole("button", { name: "Wednesday" }).click();
    await example.getByRole("combobox", { name: "Time" }).fill("9.30");
    await example.getByRole("button", { name: "Save" }).click();
    await edit.waitFor();
    assert.deepEqual([await events(), await line(example), await focused(edit)], [["save:30 9 * * 1,3:Asia/Yerevan"], "Mondays and Wednesdays at 09:30 · next run in 3h", true]);
  });

  check("nothing changed is not saved; Escape and Cancel drop the changes; Escape in a list closes only the list", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "edit");
    const edit = example.getByRole("button", { name: /^Edit/ });
    const time = example.getByRole("combobox", { name: "Time" });
    await time.fill("15:00");
    await keys(page, "Enter");
    assert.equal(await words(example), "Runs every Monday at 15:00 local time (UTC+4)");
    await keys(page, "ArrowDown", "Escape");
    assert.equal(await edit.count(), 0);
    await keys(page, "Escape");
    assert.deepEqual([await line(example), await focused(edit)], ["Mondays at 14:00", true]);
    await keys(page, "Enter");
    await example.getByRole("button", { name: "Save" }).click();
    assert.deepEqual([await edit.count(), await events()], [1, []]);
  });

  check("what is missing or refused is said, and it stays open with what was chosen", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "edit");
    const save = example.getByRole("button", { name: "Save" });
    const time = example.getByRole("combobox", { name: "Time" });
    await example.getByRole("button", { name: "Monday" }).click();
    await save.click();
    assert.equal(await example.getByRole("alert").textContent(), "Choose at least one day.");
    await example.getByRole("button", { name: "Friday" }).click();
    await time.fill("late");
    await save.click(); // the reason comes on leaving the field and moves the button away from under this press
    await save.click();
    assert.deepEqual([await example.getByRole("alert").textContent(), await focused(time), await events()], ["Not a time. Write it like 14:30.", true, []], "not saved with the time from before");
    await time.fill("10:13");
    await save.click();
    await example.getByText("The server refused it. Choose another minute.").waitFor();
    assert.equal(await words(example), "Runs every Friday at 10:13 local time (UTC+4)");
    await example.getByRole("button", { name: "Back to default" }).click();
    await example.getByRole("button", { name: /^Edit/ }).waitFor();
    assert.deepEqual(await events(), ["save:13 10 * * 5:Asia/Yerevan", "reset"]);
  });

  check("an expression without words is shown and kept; one that is wrong is refused; the choices start from it", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "an-expression-without-words");
    assert.equal(await line(example), "0 9 1-7 * 1");
    await example.getByRole("button", { name: /^Edit/ }).click();
    const field = example.getByRole("textbox", { name: "Cron expression" });
    assert.deepEqual([await field.inputValue(), await words(example)], ["0 9 1-7 * 1", "There are no words for this expression. Its clock: local time (UTC+4)."]);
    await field.fill("0 9");
    await example.getByRole("button", { name: "Save" }).click();
    assert.equal(await example.getByRole("textbox", { description: "A cron expression has five parts, such as 0 9 * * 1." }).count(), 1);
    await field.fill("*/30 * * * *");
    assert.equal(await words(example), "Every 30 min, local time (UTC+4)");
    await often(example, page, "Hourly");
    await example.getByRole("textbox", { name: "Minute" }).fill("5");
    await often(example, page, "Cron expression");
    assert.equal(await field.inputValue(), "5 * * * *", "it starts with what the choices made");
    await example.getByRole("button", { name: "Save" }).click();
    await example.getByRole("button", { name: /^Edit/ }).waitFor();
    assert.deepEqual([await events(), await line(example)], [["save:5 * * * *:Asia/Yerevan"], "Hourly at minute 5"]);
    assert.equal(await line(ex("schedule-editor", "an-expression-with-words-of-its-host")), "Every 30 min · next run in 14 min");
    assert.equal(await line(ex("schedule-editor", "never-scheduled")), "No schedule");
  });

  check("another zone is told at once and saved with the same expression", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "with-a-zone-to-choose");
    const zone = example.getByRole("combobox", { name: "Time zone" });
    await zone.fill("berlin");
    await keys(page, "Enter");
    assert.equal(await words(example), "Runs Monday to Friday at 09:30 Berlin time (UTC+1)");
    await zone.fill("");
    await keys(page, "Tab");
    assert.equal(await zone.inputValue(), "Europe/Berlin", "there is always one");
    await example.getByRole("button", { name: "Save" }).click();
    await example.getByRole("button", { name: /^Edit/ }).waitFor();
    assert.deepEqual(await events(), ["zone:Europe/Berlin", "save:30 9 * * 1-5:Europe/Berlin"]);
    assert.equal(await words(ex("schedule-editor", "by-the-clock-of-another-place")), "Runs every hour at minute 5, New York time (UTC-5)");
  });
});

describe("Schedule editor and its host", { concurrency: true }, () => {
  const time = (example) => example.getByRole("combobox", { name: "Time", exact: true });
  const often = (example) => example.getByRole("combobox", { name: "How often" });
  const mode = async (page, example, name) => {
    await often(example).focus();
    await keys(page, "ArrowDown");
    await example.getByRole("option", { name }).click();
    await later(page); // the next press on the same option is no second half of a double click
  };

  check("closed it names the clock of another place", async ({ ex }) => {
    assert.equal(await ex("schedule-editor", "view-by-the-clock-of-another-place").locator("[data-part=line]").textContent(), "Daily at 09:00 · New York time (UTC-5) · next run in 6h");
  });

  check("a zone that the host hands back at once is saved", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "one-editor-for-every-job");
    await example.getByRole("combobox", { name: "Time zone" }).fill("berlin");
    await keys(page, "Enter");
    await example.getByRole("button", { name: "Save" }).click();
    await example.getByRole("button", { name: /^Edit/ }).waitFor();
    assert.deepEqual(await events(), ["save:night-reconcile:0 14 * * 1:Europe/Berlin"]);
  });

  check("another job while it is open: the changes to the first one are not saved to it", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "one-editor-for-every-job");
    await time(example).fill("15:00");
    await keys(page, "Enter");
    await example.getByRole("button", { name: "The other job" }).click();
    const group = example.getByRole("group", { name: "Schedule of weekly-digest" });
    assert.deepEqual([await time(group).inputValue(), await often(group).locator("[data-part=value]").textContent()], ["08:00", "Daily"]);
    await group.getByRole("button", { name: "Save" }).click();
    await example.getByRole("button", { name: "Edit the schedule of weekly-digest" }).waitFor();
    assert.deepEqual(await events(), []);
  });

  check("a double click on Save hits nothing that comes under it", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("schedule-editor", "edit");
    await time(example).fill("15:00");
    await keys(page, "Enter");
    await page.evaluate(() => { globalThis.clicks = 0; document.addEventListener("click", () => { globalThis.clicks += 1; }); });
    await example.getByRole("button", { name: "Save" }).dblclick();
    await example.getByRole("button", { name: /^Edit/ }).waitFor();
    assert.deepEqual([await page.evaluate(() => globalThis.clicks), await events()], [1, ["save:0 15 * * 1:Asia/Yerevan"]]);
  });

  check("an expression is still there after a look at the choices", async ({ page, ex }) => {
    await standStill(page);
    const example = ex("schedule-editor", "an-expression-without-words");
    await example.getByRole("button", { name: /^Edit/ }).click();
    const field = example.getByRole("textbox", { name: "Cron expression" });
    await mode(page, example, "Daily");
    assert.equal(await field.count(), 0);
    await mode(page, example, "Cron expression");
    assert.equal(await field.inputValue(), "0 9 1-7 * 1");
    await mode(page, example, "Daily");
    await time(example).fill("10:00");
    await keys(page, "Enter");
    await mode(page, example, "Cron expression");
    assert.equal(await field.inputValue(), "0 10 * * *", "who used the choices goes on from them");
  });

  check("what is changed while it saves stays, open and not saved yet", async ({ page, ex, events }) => {
    const example = ex("schedule-editor", "an-answer-that-takes-time");
    const save = example.getByRole("button", { name: /^Sav/ });
    const answer = () => example.getByRole("button", { name: "Answer" }).click();
    const write = async (text) => {
      await time(example).fill(text);
      await keys(page, "Enter");
    };
    await standStill(page);
    await write("15:00");
    await save.click();
    await write("16:00");
    await answer();
    await example.getByRole("button", { name: "Save", exact: true }).waitFor();
    assert.deepEqual([await time(example).inputValue(), await words(example)], ["16:00", "Runs every day at 16:00 local time (UTC+4)"]);
    await later(page);
    await save.click();
    await answer();
    await example.getByRole("button", { name: /^Edit/ }).waitFor();
    assert.deepEqual([await events(), await example.locator("[data-part=line]").textContent()], [["save:0 15 * * *", "save:0 16 * * *"], "Daily at 16:00"]);
  });
});

describe("the look of the Schedule editor", { concurrency: true }, () => {
  check("desktop: nothing cut, and axe finds no WCAG A or AA problem", async ({ page }) => {
    await expectNotClipped(page);
    assert.deepEqual(await violations(page), []);
  });

  check("on a phone: 44px targets, 16px text, nothing cut or wider than the screen", async ({ page }) => {
    await expectTargets(page, { min: 44, scope: ONE });
    await expectNotClipped(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    const sizes = await page.locator(`${ONE} input`).evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(sizes.length > 2 && sizes.every((s) => s >= 16), `${sizes.length} fields, smallest ${Math.min(...sizes)}px`);
    assert.deepEqual(await violations(page), []);
  }, { view: "phone" });

  check("forced colours keep chosen days apart", async ({ ex }) => {
    const day = (name) => ex("schedule-editor", "edit").getByRole("button", { name });
    assert.notEqual(await style(day("Monday"), "backgroundColor"), await style(day("Tuesday"), "backgroundColor"));
  }, { forcedColors: "active" });
});
