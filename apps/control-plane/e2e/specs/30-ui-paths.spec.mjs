// Path picker of @dodd/ui in a real browser: going through folders, typing and pasting a path, a host that answers late, forms, a phone.
// The page is built from the package's own examples (packages/ui/src/examples/paths.tsx); its folders are made up.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("path-picker");

const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const expanded = (control) => control.getAttribute("aria-expanded");
const texts = (example) => example.locator("[role=option] [data-part=text]").allTextContents();
const active = (control) => control.evaluate((e) => document.getElementById(e.getAttribute("aria-activedescendant"))?.querySelector("[data-part=text]").textContent);
const keys = async (page, ...names) => { for (const name of names) await page.keyboard.press(name); };
const violations = async (page) => {
  await page.evaluate(axe.source);
  const found = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
  return found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`);
};
const BRAND = ["Use this folder", "Up to docs", "Other places", "archive", "icons", "atlas-logo.svg", "logo-guide.md"];

describe("Path picker", { concurrency: true }, () => {
  check("keyboard: into a folder and up again, a file takes it, and a folder is taken with its first line", async ({ page, ex, events }) => {
    const example = ex("path-picker", "empty");
    const control = example.getByRole("combobox", { name: "Path" });
    await control.focus();
    await keys(page, "ArrowDown");
    assert.deepEqual([await control.inputValue(), await active(control), await texts(example)], ["docs/", "Use this folder", ["Use this folder", "Other places", "brand", "guides", "README.md"]]);
    await keys(page, "ArrowDown", "ArrowDown", "Enter");
    assert.deepEqual([await expanded(control), await control.inputValue(), await active(control), await texts(example)], ["true", "docs/brand/", "Use this folder", BRAND]);
    await keys(page, "PageDown", "ArrowUp", "Enter");
    assert.deepEqual([await expanded(control), await control.inputValue(), await focused(control)], ["false", "docs/brand/atlas-logo.svg", true]);
    await keys(page, "ArrowDown");
    assert.equal(await active(control), "atlas-logo.svg", "it opens beside what is chosen");
    await keys(page, "PageUp", "ArrowDown", "Enter");
    assert.equal(await control.inputValue(), "docs/");
    await keys(page, "Tab");
    assert.equal(await control.inputValue(), "docs/brand/atlas-logo.svg", "a folder that was only opened is not taken");
    await control.focus();
    await keys(page, "ArrowDown", "PageUp", "Enter");
    assert.equal(await control.inputValue(), "docs/brand");
    assert.deepEqual(await events(), ["browse:undefined", "browse:docs/brand", "path:docs/brand/atlas-logo.svg", "browse:docs/brand", "browse:docs", "browse:docs/brand", "path:docs/brand"]);
  });

  check("pointer: a folder opens and stays, the second click of a double click hits nothing, other places, Escape", async ({ page, ex, events }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000);
    const example = ex("path-picker", "empty");
    const control = example.getByRole("combobox");
    const option = (name) => example.getByRole("option", { name, exact: true });
    await control.click();
    await page.clock.runFor(600);
    await option("brand folder").dblclick();
    assert.deepEqual([await expanded(control), await texts(example), await focused(control)], ["true", BRAND, true]);
    assert.equal(await style(option("icons folder").locator("[data-part=text]"), "fontFamily"), await style(option("atlas-logo.svg file").locator("[data-part=text]"), "fontFamily"));
    await page.clock.runFor(600);
    await option("Other places").click();
    assert.deepEqual(await example.getByRole("option").allTextContents(), ["Documentsdocs", "Notesnotes"]);
    await page.clock.runFor(600);
    await example.getByRole("option", { name: "Notes" }).click();
    assert.deepEqual([await example.locator("[data-part=note]").textContent(), await example.getByRole("option").count()], ["Not everything is shown. Type the path of what is missing.", 202]);
    await keys(page, "Escape");
    assert.deepEqual([await expanded(control), await control.inputValue()], ["false", ""]);
    assert.deepEqual((await events()).filter((e) => e.startsWith("path:")), []);
  });

  check("typing: a name finds in the folder, a path goes there, and a pasted one is kept as it is", async ({ page, ex, events }) => {
    const example = ex("path-picker", "chosen");
    const control = example.getByRole("combobox");
    await control.click();
    await page.keyboard.type("lo"); // in place of the path, which the press selected
    assert.deepEqual([await texts(example), await active(control)], [["logo-guide.md", "atlas-logo.svg", "Use “lo”"], "logo-guide.md"]);
    await control.fill("docs/brand/icons/cl");
    assert.deepEqual(await texts(example), ["clock.svg", "Use “docs/brand/icons/cl”"]);
    await keys(page, "Enter");
    assert.equal(await control.inputValue(), "docs/brand/icons/clock.svg");
    await control.fill('"D:\\work\\my notes\\"');
    assert.deepEqual([await texts(example), await example.locator("[data-part=note]").textContent()], [["Use “D:\\work\\my notes”", "Documents", "Notes"], "There is no such folder. Check the path."]);
    await keys(page, "Tab");
    assert.equal(await control.inputValue(), "D:\\work\\my notes");
    await control.fill("somewhere");
    await keys(page, "Tab");
    assert.equal(await control.inputValue(), "D:\\work\\my notes", "a word that names nothing was only a search");
    await control.fill("");
    await keys(page, "Tab");
    assert.equal(await control.inputValue(), "");
    assert.deepEqual((await events()).filter((e) => e.startsWith("path:")), ["path:docs/brand/icons/clock.svg", "path:D:\\work\\my notes", "path:"]);
  });

  check("while an answer is on its way nothing of the folder before it can be taken", async ({ page, ex, events }) => {
    const example = ex("path-picker", "an-answer-that-takes-time");
    const control = example.getByRole("combobox");
    const status = example.locator("[data-part=note]");
    const answer = () => example.getByRole("button", { name: "Answer" }).evaluate((e) => e.click()); // the host, not a press of somebody
    await control.focus();
    await keys(page, "ArrowDown", "Enter");
    assert.deepEqual([await status.textContent(), await texts(example), await expanded(control)], ["Loading…", [], "true"]);
    await answer();
    assert.deepEqual([await status.textContent(), await active(control)], ["", "Use this folder"]);
    await keys(page, "ArrowDown", "ArrowDown", "Enter", "Enter");
    assert.deepEqual([await status.textContent(), await texts(example), await events()], ["Loading…", [], []], "the second Enter came too early");
    await answer();
    await keys(page, "Enter");
    assert.deepEqual(await events(), ["path:docs/brand"]);
  });

  check("only folders in a native form, and a reset", async ({ page, ex, events }) => {
    const form = ex("path-picker", "folders-only");
    const control = form.getByRole("combobox", { name: "Folder", description: "Where the project is." });
    await control.focus();
    await keys(page, "ArrowDown");
    assert.deepEqual([await texts(form), await active(control)], [["Use this folder", "Other places", "brand", "guides"], "brand"]);
    await form.getByRole("option", { name: "guides" }).click();
    await form.getByRole("option", { name: "Use this folder" }).click();
    await form.getByRole("button", { name: "Add" }).click();
    await form.getByRole("button", { name: "Reset" }).click();
    await form.getByRole("button", { name: "Add" }).click();
    assert.deepEqual((await events()).filter((e) => e.startsWith("folder=")), ["folder=docs/guides", "folder=docs/brand"]);
  });

  for (const view of ["desktop", "phone"]) {
    check(`a folder typed to its end is taken by Enter and by going on, and opened by a press, ${view}`, async ({ page, ex, events }) => {
      const form = ex("path-picker", "folders-only");
      const control = form.locator("input[data-part=control]"); // the buttons of the form have such a part too
      const field = view === "phone" ? form.locator("[data-part=search]") : control;
      const sent = async () => {
        await form.getByRole("button", { name: "Add" }).click();
        return (await events()).filter((e) => e.startsWith("folder=")).at(-1);
      };
      await control.click();
      await field.fill("docs/guides");
      assert.deepEqual([await active(field), await texts(form)], ["Use “docs/guides”", ["Use “docs/guides”", "guides"]]);
      await keys(page, "Enter");
      assert.deepEqual([await expanded(control), await control.inputValue(), await sent()], ["false", "docs/guides", "folder=docs/guides"]);
      await control.focus();
      await keys(page, "ArrowDown");
      await field.fill("docs/brand");
      if (view === "phone") await form.getByRole("button", { name: "Done" }).click();
      else await keys(page, "Tab");
      assert.equal(await sent(), "folder=docs/brand");
      await control.focus();
      await keys(page, "ArrowDown");
      await field.fill("docs/guides");
      await form.getByRole("option", { name: "guides folder", exact: true }).click();
      assert.deepEqual([await expanded(control), await field.inputValue()], ["true", "docs/guides/"], "a press goes into it");
    }, { view });
  }

  check("missing in amber with its words, an error of the host, disabled", async ({ page, ex }) => {
    const example = ex("path-picker", "missing");
    const control = example.getByRole("combobox", { name: "Path", description: "A file or a folder. This path is not there any more" });
    assert.deepEqual([await style(control, "color"), await style(example.locator("[data-part=frame]"), "borderTopColor"), await style(example.locator("[data-part=frame] > svg"), "color")], [rgb("amber"), rgb("amber"), rgb("amber")]);
    await control.focus();
    await keys(page, "ArrowDown", "PageDown", "Enter");
    assert.equal(await control.inputValue(), "docs/brand/logo-guide.md");
    const wrong = ex("path-picker", "error-of-its-host").getByRole("combobox", { description: "Choose a folder of this workspace." });
    assert.equal(await wrong.getAttribute("aria-invalid"), "true");
    assert.ok(await ex("path-picker", "disabled").getByRole("combobox").isDisabled());
  });

  check("desktop: nothing cut, and axe finds no WCAG A or AA problem while it is open", async ({ page, ex }) => {
    assert.deepEqual(await texts(ex("path-picker", "browsing")), BRAND);
    await expectNotClipped(page);
    assert.deepEqual(await violations(page), []);
  });

  check("on a phone: a sheet with 44px rows, 16px text and long names that wrap", async ({ page, ex }) => {
    await expectTargets(page, { min: 44, scope: '[data-component="path-picker"]' });
    const example = ex("path-picker", "long-path");
    await example.locator("[data-part=control]").click();
    const search = example.locator("[data-part=search]");
    assert.match(await style(example.getByRole("button", { name: "Done" }), "fontFamily"), /^(?!.*Mono)/, "the button of the sheet looks like a button");
    assert.ok(await focused(search) && parseFloat(await style(search, "fontSize")) >= 16);
    await search.fill("docs/guides/");
    for (const o of await example.getByRole("option").all()) assert.ok((await o.boundingBox()).height >= 44);
    assert.ok(await example.getByRole("listbox").evaluate((e) => e.scrollWidth <= e.clientWidth));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.deepEqual(await violations(page), []);
    await example.getByRole("option", { name: "start.md" }).click();
    assert.deepEqual([await search.count(), await example.locator("[data-part=control]").inputValue()], [0, "docs/guides/start.md"]);
  }, { view: "phone" });
});
