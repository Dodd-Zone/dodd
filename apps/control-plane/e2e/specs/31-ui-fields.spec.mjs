// Colour field and Editable collection of @dodd/ui in a real browser: typing, order by keys and pointer, focus.
// The page is built from the package's own examples (packages/ui/src/examples/fields.tsx) and served from a fake origin.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const FAMILY = ["colour-field", "editable-collection"];
const check = checkOn(...FAMILY);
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

  check("a name of two words is typed as it is", async ({ page, ex }) => {
    const example = ex("editable-collection", "statuses");
    const name = example.getByRole("textbox", { name: "Status name" }).nth(1);
    await name.fill("");
    await name.pressSequentially("In progress");
    assert.equal(await name.inputValue(), "In progress");
  });

  check("a double click on Add adds one, and holding Enter sends no form", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("editable-collection", "in-a-form");
    const add = example.getByRole("button", { name: "Add status" });
    await add.dblclick();
    assert.equal((await names(example)).length, 5);
    await later(page);
    await add.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    assert.deepEqual([(await names(example)).length, await events()], [6, []]);
    assert.ok(await focused(example.getByRole("textbox", { name: "Status name" }).last()));
    await keys(page, "Enter");
    assert.deepEqual(await events(), ["sent"], "a press of its own counts");
  });

  check("one that takes the place of another goes only when a third one takes its place", async ({ page, ex, events }) => {
    await standStill(page);
    const example = ex("editable-collection", "replaced-when-it-is-saved");
    const used = example.locator("[data-part=used]");
    await example.getByRole("button", { name: "Remove Backlog" }).click();
    assert.deepEqual([await events(), await used.first().textContent()], [[], "In the place of Blocked · choose a replacement"]);
    await example.getByRole("combobox", { name: "Replacement for Backlog" }).focus();
    await keys(page, "ArrowDown");
    assert.deepEqual(await example.getByRole("option").allTextContents(), ["Doing", "Done"]);
    await keys(page, "Enter");
    assert.deepEqual(await events(), ["remove:backlog:doing"]);
    const by = (name) => example.getByRole("combobox", { name: `Replacement for ${name}` }).locator("[data-part=value]").textContent();
    assert.deepEqual([await by("Backlog"), await by("Blocked")], ["Doing", "Doing"], "no replacement is one that goes itself");
    await later(page); // "Keep" stands where "Remove" was, so a press that comes at once is refused
    await example.getByRole("button", { name: "Keep Backlog" }).click();
    assert.equal(await by("Blocked"), "Backlog");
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

describe("both", { concurrency: true }, () => {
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
});
