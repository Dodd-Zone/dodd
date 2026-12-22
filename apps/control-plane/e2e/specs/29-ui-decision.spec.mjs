// The Properties line, Property chip, Decision bar and Applied confirmation of @dodd/ui in a real browser: choosing, asking, saving, focus, second presses, narrow places.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { check, rgb, style } from "../lib/examples.mjs";

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
/** Focus moves with the drawing, not with the press. */
const hasFocus = async (locator, what) => {
  const page = locator.page();
  await page.waitForFunction((e) => e === document.activeElement, await locator.elementHandle(), { timeout: 5_000 }).catch(async () => {
    assert.fail(`focus is not on ${what}, but on ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 120))}`);
  });
};
/** The time of the page stands still, so no press is late or early because the machine is slow. */
const standStill = async (page) => { await page.clock.install(); await page.clock.pauseAt(new Date(Date.now() + 60_000)); };
/** Longer than a press is ignored after things have moved. */
const settled = (page) => page.clock.runFor(600);
const violations = async (page, within) => {
  await page.evaluate(axe.source);
  const found = await page.evaluate((w) => globalThis.axe.run(w, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }), within);
  return found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`);
};

const status = (ex) => {
  const live = ex("property-chip", "status-of-a-mission-live");
  return { live, chip: live.locator(".dodd-property"), control: live.getByRole("combobox", { name: "Status" }), option: (name) => live.getByRole("option", { name }), button: (name) => live.getByRole("button", { name, exact: true }) };
};
const set = (page, next) => page.evaluate((n) => globalThis.doddStatus(n), next);

describe("Property chip", { concurrency: true }, () => {
  check("the status of a mission: a list with the current one marked, a question, saving, saved", async ({ page, ex, events }) => {
    await standStill(page);
    const { live, chip, control, option, button } = status(ex);
    await control.click();
    assert.equal(await live.locator("[role=option][aria-selected=true]").textContent(), "Draft");
    await settled(page);
    // Without a question it goes to the host at once.
    await option("Active").click();
    assert.deepEqual(await events(), ["status draft active"]);
    assert.deepEqual([await control.getAttribute("aria-busy"), await control.textContent()], ["true", "Active"]);
    await hasFocus(control, "the button while it saves");
    await control.press("ArrowDown");
    assert.equal(await control.getAttribute("aria-expanded"), "false", "nothing opens while it saves");
    await set(page, { value: "active", state: "idle" });
    await page.waitForFunction(() => document.querySelector('[data-example="status-of-a-mission-live"] .dodd-property > [role=status]').textContent === "Status: Active");
    assert.equal(await style(control.locator(".dodd-status"), "color"), rgb("emerald"));
    await settled(page);
    // With one, the host hears of it only after the answer.
    await control.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await hasFocus(button("Cancel"), "the safe answer");
    assert.match(await chip.textContent(), /Put this mission on hold\? Its 3 tasks stay open\./);
    await page.keyboard.press("Escape");
    await hasFocus(control, "the button that asked");
    assert.equal(await button("Put on hold").count(), 0);
    await control.press("End");
    await control.press("ArrowDown");
    await option("On hold").click();
    await settled(page);
    await button("Put on hold").click();
    await hasFocus(control, "the button, after the answer");
    assert.deepEqual(await events(), ["status draft active", "status active on-hold"]);
    assert.equal(await control.textContent(), "On hold");
  });

  check("a change that failed keeps the old value, says why and can be tried again; one made elsewhere closes the question", async ({ page, ex, events }) => {
    await standStill(page);
    const { live, control, option, button } = status(ex);
    const choose = async (name) => { await settled(page); await control.click(); await settled(page); await option(name).click(); };
    await choose("Active");
    await set(page, { state: "failed", message: "Could not save the status: the file is locked" });
    const alert = live.getByRole("alert");
    await alert.waitFor();
    assert.deepEqual([await control.textContent(), await alert.textContent()], ["Draft", "Error: Could not save the status: the file is locked"]);
    await settled(page);
    await button("Retry").click();
    await hasFocus(control, "the button, when the error goes");
    assert.deepEqual([await events(), await alert.count()], [["status draft active", "retry active"], 0]);
    await set(page, { state: "idle", value: "active" });
    await choose("Complete");
    await button("Complete").waitFor();
    await set(page, { value: "on-hold" });
    await live.getByText("Changed elsewhere: now On hold").waitFor();
    assert.equal(await button("Complete").count(), 0, "the answer can not reach another value");
    await hasFocus(control, "the button");
    await choose("Complete");
    await button("Complete").waitFor();
    assert.equal(await live.getByText("Changed elsewhere").count(), 0);
    await set(page, { record: "another", value: "draft" });
    await button("Complete").waitFor({ state: "detached" });
    assert.equal(await live.getByText("Changed elsewhere").count(), 0, "another record is no change of this one");
    assert.equal((await events()).length, 2);
  });

  check("a double click chooses once and hits nothing under the list; a chip that turns read-only keeps the focus", async ({ page, ex, events }) => {
    await standStill(page);
    const { live, chip, control, option } = status(ex);
    await control.dblclick();
    assert.equal(await control.getAttribute("aria-expanded"), "true", "the second press does not close it again");
    await settled(page);
    await option("Complete").dblclick();
    await live.getByRole("button", { name: "Complete", exact: true }).waitFor();
    assert.deepEqual(await events(), []);
    await settled(page);
    await live.getByRole("button", { name: "Complete", exact: true }).dblclick();
    assert.deepEqual(await events(), ["status draft complete"]);
    await set(page, { state: "idle", value: "complete", readOnly: true });
    await control.waitFor({ state: "detached" });
    await hasFocus(chip, "the place of the button");
  });

  check("in a panel its presses and Escape stay its own", async ({ page, ex, events }) => {
    await standStill(page);
    const panel = ex("property-chip", "in-a-panel");
    const control = panel.locator("[data-part=line]").getByRole("combobox", { name: "Status" });
    await control.click();
    await page.keyboard.press("Escape");
    await hasFocus(control, "the button");
    await settled(page);
    await control.click();
    await settled(page);
    await panel.getByRole("option", { name: "On hold" }).click();
    await hasFocus(panel.getByRole("button", { name: "Cancel" }), "the question");
    await page.keyboard.press("Escape");
    await hasFocus(control, "the button after the question");
    assert.deepEqual(await events(), []);
  });
});

describe("Properties line", { concurrency: true }, () => {
  check("each chip saves its own value; an error stands under all of them", async ({ page, ex, events }) => {
    await standStill(page);
    const line = ex("properties-line", "editable");
    for (const [name, option, word] of [["Status", "Waiting", "Waiting"], ["Owner", "Agent", "Agent"], ["Priority", "P3", "P3"], ["Project", "NOVA Billing", "NOVA"]]) {
      const control = line.getByRole("combobox", { name });
      await control.click();
      await settled(page);
      await line.getByRole("option", { name: option }).click();
      await settled(page);
      assert.equal(await control.textContent(), word);
    }
    assert.deepEqual(await events(), ["status doing waiting", "owner me agent", "priority p1 p3", "project atlas nova"]);
    assert.equal(await line.getByRole("combobox").count(), 4, "Due has no list, so it is only text");
    const failed = ex("properties-line", "one-could-not-be-saved");
    const [alert, chips] = [await box(failed.locator(".dodd-alert")), await failed.getByRole("combobox").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().bottom))];
    assert.ok(chips.every((bottom) => bottom <= alert.y), JSON.stringify([chips, alert]));
    await failed.getByRole("button", { name: "Retry" }).click();
    assert.equal((await events()).at(-1), "retry owner");
  });

  for (const view of ["desktop", "phone"]) {
    check(`${view}: nothing sticks out, targets are large enough, no accessibility violation`, async ({ page, ex }) => {
      const wrong = await page.evaluate((phone) => [...document.querySelectorAll('[data-component="properties-line"] .ex-node, [data-component="property-chip"] .ex-node')].flatMap((node) => {
        const r = node.getBoundingClientRect();
        return [...node.querySelectorAll("*")].filter((e) => e.getClientRects().length && !e.closest("[data-part=spoken], svg, .dodd-tip")).flatMap((e) => {
          const b = e.getBoundingClientRect();
          const least = phone ? 43.5 : 23.5;
          return b.right > r.right + 0.5 || b.x < r.x - 0.5 || (e.matches("button") && (b.height < least || b.width < least)) ? [`${node.parentElement.dataset.example}: ${e.outerHTML.slice(0, 90)} ${b.width}x${b.height}`] : [];
        });
      }), view === "phone");
      assert.deepEqual(wrong, []);
      await ex("properties-line", "editable").getByRole("combobox", { name: "Status" }).click();
      for (const component of ["properties-line", "property-chip"]) assert.deepEqual(await violations(page, `[data-component="${component}"]`), []);
    }, { view });
  }
});
