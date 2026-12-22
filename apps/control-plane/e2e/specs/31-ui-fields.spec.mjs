// Colour field, Editable collection and Schedule editor of @dodd/ui in a real browser: typing, order by keys and pointer, focus, saving.
// The page is built from the package's own examples (packages/ui/src/examples/fields.tsx) and served from a fake origin.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { check, rgb, style } from "../lib/examples.mjs";

const FAMILY = ["colour-field", "editable-collection", "schedule-editor"];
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

describe("Colour field", { concurrency: true }, () => {
  check("the sample follows the text, a colour is written in one way, and a word is no colour", async ({ page, ex, events }) => {
    const example = ex("colour-field", "empty");
    const control = example.getByRole("textbox", { name: "Colour" });
    const sample = () => style(example.locator("[data-part=sample]"), "backgroundColor");
    assert.equal(await sample(), rgb("canvas"));
    await control.fill("3dc");
    assert.deepEqual([await sample(), await events()], ["rgb(51, 221, 204)", []]);
    await keys(page, "Tab");
    assert.deepEqual([await control.inputValue(), await events()], ["#33DDCC", ["colour:#33DDCC"]]);
    await control.fill("teal");
    await keys(page, "Enter");
    assert.deepEqual([await control.inputValue(), await example.getByRole("alert").textContent(), await sample()], ["teal", "Not a colour, use #RRGGBB", rgb("canvas")]);
    assert.equal(await style(example.locator("[data-part=frame]"), "borderTopColor"), rgb("coral"));
    await keys(page, "Escape");
    assert.deepEqual([await control.inputValue(), await example.getByRole("alert").count()], ["#33DDCC", 0]);
  });

  check("a native form posts it, Enter sends it, and one with a word is not sent", async ({ page, ex, events }) => {
    const form = ex("colour-field", "native-form");
    const control = form.getByRole("textbox", { name: "Colour", description: "For the mark of the project." });
    await control.fill("#000");
    await keys(page, "Enter");
    await control.fill("teal");
    await form.getByRole("button", { name: "Save" }).click();
    await form.getByRole("button", { name: "Reset" }).click();
    await form.getByRole("button", { name: "Save" }).click();
    assert.deepEqual(await events(), ["colour=#000000", "colour=#3DDC97"]);
  });
});

describe("Editable collection", { concurrency: true }, () => {
  const names = (example) => example.getByRole("textbox", { name: "Status name" }).evaluateAll((els) => els.map((e) => e.value));
  const said = (example) => example.locator("[data-part=spoken]").textContent();

  check("keyboard: a row moves with the arrows, keeps the focus, and its new place is said", async ({ page, ex, events }) => {
    const example = ex("editable-collection", "statuses");
    const handle = example.getByRole("button", { name: "Move Done", exact: true });
    await handle.focus();
    await keys(page, "ArrowUp");
    assert.deepEqual([await names(example), await said(example), await focused(handle)], [["Backlog", "Doing", "Done", "Blocked"], "Done is 3 of 4", true]);
    await keys(page, "Home", "ArrowUp");
    assert.deepEqual([await names(example), await said(example), await focused(handle)], [["Done", "Backlog", "Doing", "Blocked"], "Done is 1 of 4", true]);
    await keys(page, "ArrowDown", "End");
    assert.deepEqual(await names(example), ["Backlog", "Doing", "Blocked", "Done"]);
    assert.deepEqual(await events(), ["move:done:2", "move:done:0", "move:done:1", "move:done:3"]);
  });

  check("pointer: a row is dragged to its place, a line shows where, and Escape leaves it where it was", async ({ page, ex, events }) => {
    const example = ex("editable-collection", "statuses");
    const rows = example.locator("[data-part=item]");
    await example.scrollIntoViewIfNeeded();
    const middle = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const [first, last] = [await middle(example.getByRole("button", { name: "Move Backlog", exact: true })), await middle(rows.nth(3))];
    await page.mouse.move(...first);
    await page.mouse.down();
    await page.mouse.move(first[0], last[1] + 8, { steps: 6 });
    assert.deepEqual([await rows.nth(3).getAttribute("data-drop"), await rows.nth(0).getAttribute("data-moving")], ["after", "true"]);
    await keys(page, "Escape");
    await page.mouse.up();
    assert.deepEqual([await events(), await example.locator("[data-drop]").count()], [[], 0]);
    await page.mouse.move(...first);
    await page.mouse.down();
    await page.mouse.move(first[0], last[1] + 8, { steps: 6 });
    await page.mouse.up();
    assert.deepEqual([await names(example), await events(), await said(example)], [["Doing", "Blocked", "Done", "Backlog"], ["move:backlog:3"], "Backlog is 4 of 4"]);
  });

  check("add, name, remove and restore: the focus goes to what came or to what took its place", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("editable-collection", "statuses");
    const name = example.getByRole("textbox", { name: "Status name" });
    await example.getByRole("button", { name: "Add status" }).click();
    assert.ok(await focused(name.last()));
    assert.equal(await example.getByRole("alert").textContent(), "Give it a name.");
    await page.keyboard.type("Paused");
    assert.deepEqual([(await names(example)).at(-1), await example.getByRole("alert").count()], ["Paused", 0]);
    await example.getByRole("button", { name: "Remove Doing" }).click();
    assert.deepEqual([await names(example), await said(example)], [["Backlog", "Blocked", "Done", "Paused"], "Doing removed"]);
    assert.ok(await focused(example.getByRole("button", { name: "Remove Blocked" })));
    await later(page);
    await example.locator("summary").click();
    assert.match(await example.locator("summary").textContent(), /Trash.*2 removed/);
    await example.getByRole("button", { name: "Restore Doing" }).click();
    assert.deepEqual([await names(example), await focused(name.last()), await said(example)], [["Backlog", "Blocked", "Done", "Paused", "Doing"], true, "Doing is back"]);
    assert.deepEqual(await events(), ["remove:doing:undefined", "restore:doing"]);
  });

  check("one in use goes only when another takes its place", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("editable-collection", "statuses");
    await example.getByRole("button", { name: "Remove Blocked" }).click();
    assert.deepEqual([await events(), await example.locator("[data-part=used]").textContent()], [[], "Used by 14 tasks · choose a replacement"]);
    assert.equal(await style(example.locator("[data-part=used]"), "color"), rgb("amber"));
    await later(page);
    await example.getByRole("button", { name: "Keep Blocked" }).click();
    assert.equal(await example.locator("[data-part=used]").count(), 0);
    await later(page);
    await example.getByRole("button", { name: "Remove Blocked" }).click();
    await example.getByRole("combobox", { name: "Replacement for Blocked" }).focus();
    await keys(page, "ArrowDown");
    assert.deepEqual(await example.getByRole("option").allTextContents(), ["Backlog", "Doing", "Done"]);
    await keys(page, "Enter");
    assert.deepEqual([await events(), await names(example), await said(example)], [["remove:blocked:backlog"], ["Backlog", "Doing", "Done"], "Blocked is replaced by Backlog"]);
    assert.ok(await focused(example.getByRole("button", { name: "Remove Done" })));
  });

  check("a host that saves later keeps it in the list with its replacement, until Keep", async ({ ex, events }) => {
    const example = ex("editable-collection", "replaced-when-it-is-saved");
    assert.equal(await example.locator("[data-part=used]").textContent(), "Used by 14 tasks · replaced by");
    assert.equal(await example.getByRole("combobox", { name: "Replacement for Blocked" }).locator("[data-part=value]").textContent(), "Backlog");
    await example.getByRole("button", { name: "Keep Blocked" }).click();
    assert.deepEqual([await events(), await example.locator("[data-part=used]").count()], [["restore:blocked"], 0]);
  });

  check("errors at their rows, none at all, and one that is only read", async ({ ex }) => {
    const wrong = ex("editable-collection", "errors-and-a-long-name");
    assert.deepEqual(await wrong.getByRole("alert").allTextContents(), ["Give it a name.", "Another status has this name.", "Another status has this name."]);
    assert.equal(await wrong.getByRole("textbox", { description: "Another status has this name." }).count(), 2);
    assert.equal(await wrong.getByRole("heading").count(), 0);
    assert.equal(await ex("editable-collection", "none").getByText("There is no status yet").count(), 1);
    const read = ex("editable-collection", "only-to-read");
    assert.deepEqual([await read.getByRole("button").count(), await read.getByRole("textbox").first().getAttribute("readonly")], [0, ""]);
  });
});

describe("Schedule editor", { concurrency: true }, () => {
  const line = (example) => example.locator("[data-part=line]").first().textContent();
  const words = (example) => example.locator("[data-part=words]").textContent();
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

describe("the last inputs", { concurrency: true }, () => {
  check("desktop: nothing cut, and axe finds no WCAG A or AA problem", async ({ page, ex }) => {
    await ex("editable-collection", "statuses").locator("summary").click();
    await expectNotClipped(page);
    assert.deepEqual(await violations(page), []);
  });

  check("on a phone: 44px targets, 16px text, nothing cut or wider than the screen", async ({ page, ex }) => {
    await ex("editable-collection", "statuses").locator("summary").click();
    for (const c of FAMILY) await expectTargets(page, { min: 44, scope: `[data-component="${c}"]` });
    await expectNotClipped(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    const sizes = await page.locator(FAMILY.map((c) => `[data-component="${c}"] input`).join()).evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(sizes.length > 15 && sizes.every((s) => s >= 16), `smallest ${Math.min(...sizes)}px`);
    const row = ex("editable-collection", "errors-and-a-long-name").getByRole("listitem").first();
    const [error, remove] = [await row.getByRole("alert").boundingBox(), await row.getByRole("button", { name: /^Remove/ }).boundingBox()];
    assert.ok(error.y < remove.y + remove.height && error.x + error.width <= remove.x, "what is wrong stands beside Remove, not under it");
    assert.deepEqual(await violations(page), []);
  }, { view: "phone" });

  check("forced colours keep chosen days apart", async ({ ex }) => {
    const day = (name) => ex("schedule-editor", "edit").getByRole("button", { name });
    assert.notEqual(await style(day("Monday"), "backgroundColor"), await style(day("Tuesday"), "backgroundColor"));
  }, { forcedColors: "active" });
});
