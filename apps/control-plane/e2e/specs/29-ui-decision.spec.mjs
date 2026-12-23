// The Properties line, Property chip, Decision bar and Applied confirmation of @dodd/ui in a real browser: choosing, asking, saving, focus, second presses, narrow places.
import assert from "node:assert/strict";
import { describe } from "node:test";
import axe from "axe-core";
import { escapeIsBack } from "../lib/device.mjs";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("property-chip", "properties-line", "decision-bar", "applied-confirmation");

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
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
    await control.press("ArrowDown");
    await settled(page);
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

describe("Property chip in a panel", { concurrency: true }, () => {
  check("on a phone its list is a sheet: Back closes that alone, chooses nothing, and the panel stays", async ({ page, ex, events }) => {
    await standStill(page);
    await escapeIsBack(page);
    const panel = ex("property-chip", "in-a-panel");
    const control = panel.locator("[data-part=line]").getByRole("combobox", { name: "Status" });
    const at = await page.evaluate(() => [location.href, history.length]);
    await control.click();
    const sheet = panel.locator("dialog.dodd-sheet");
    await sheet.waitFor();
    await settled(page);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await hasFocus(control, "the chip");
    assert.equal(await panel.locator(".dodd-panel").count(), 1);
    // A choice that is asked about first: the question takes the focus once the sheet is gone.
    await settled(page);
    await control.click();
    await settled(page);
    await panel.getByRole("option", { name: "On hold" }).click();
    await sheet.waitFor({ state: "detached" });
    await hasFocus(panel.getByRole("button", { name: "Cancel" }), "the question");
    assert.deepEqual([await events(), await page.evaluate(() => [location.href, history.length])], [[], at]);
  }, { view: "phone" });

  check("another record takes an open question with it, about the status or of the host, and an open list", async ({ page, ex, events }) => {
    await standStill(page);
    const panel = ex("property-chip", "in-a-panel");
    const next = (record) => page.evaluate((r) => globalThis.doddNext(r), record);
    const control = panel.locator("[data-part=line]").getByRole("combobox", { name: "Status" });
    await control.click();
    await settled(page);
    await panel.getByRole("option", { name: "On hold" }).click();
    const yes = panel.getByRole("button", { name: "Put on hold" });
    await yes.waitFor();
    await next("ATLAS-146");
    await yes.waitFor({ state: "detached" });
    await settled(page);
    await panel.locator("[data-part=details]").getByRole("combobox", { name: "Priority" }).click();
    await panel.getByRole("option", { name: "P3" }).waitFor();
    await next("ATLAS-147");
    await panel.getByRole("option").first().waitFor({ state: "detached" });
    // A question whose open state the host holds: the panel's header starts anew, and the host hears that it is closed.
    const archive = panel.getByRole("button", { name: "Archive", exact: true });
    await settled(page);
    await archive.click();
    await panel.getByRole("button", { name: "Archive now" }).waitFor();
    await next("ATLAS-148");
    await archive.waitFor();
    assert.equal(await panel.getByRole("button", { name: "Archive now" }).count(), 0);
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
    await failed.getByRole("button", { name: "Retry", exact: true }).click();
    assert.equal((await events()).at(-1), "retry owner");
  });

  for (const view of ["desktop", "phone"]) {
    check(`${view}: nothing sticks out, targets are large enough, no accessibility violation`, async ({ page, ex }) => {
      const wrong = await page.evaluate((phone) => [...document.querySelectorAll('[data-component="properties-line"] .ex-node, [data-component="property-chip"] .ex-node')].flatMap((node) => {
        const r = node.getBoundingClientRect();
        return [...node.querySelectorAll("*")].filter((e) => e.getClientRects().length && !e.matches(".ex-still") && !e.closest("[data-part=spoken], svg, .dodd-tip")).flatMap((e) => {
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

const review = (ex) => {
  const live = ex("decision-bar", "review-live");
  const bar = live.locator(".dodd-decision");
  return { live, bar, title: live.getByRole("heading", { level: 2 }), tick: bar.getByRole("checkbox", { name: "I reviewed this revision" }), note: bar.getByRole("textbox", { name: "Note" }), button: (name) => bar.getByRole("button", { name, exact: true }) };
};
const decided = (page, next) => page.evaluate((n) => globalThis.doddDecision(n), next);
const says = (bar, words) => bar.locator("[role=status]").filter({ hasText: words }).waitFor();

describe("Decision bar", { concurrency: true }, () => {
  check("a choice waits for what it needs, a double click decides once, and the result stands before the next item opens", async ({ page, ex, events }) => {
    await standStill(page);
    const { bar, title, tick, note, button } = review(ex);
    await settled(page);
    assert.equal(await button("Approve").getAttribute("aria-disabled"), "true");
    await button("Approve").click({ force: true }); // it is only said to be disabled, so that its reason can be reached
    assert.deepEqual(await events(), []);
    assert.match(await bar.textContent(), /Delivered to every session.*First tick “I reviewed this revision”/);
    await tick.check();
    await note.fill("Good example");
    await settled(page);
    await button("Approve").dblclick();
    assert.deepEqual(await events(), ["approve r4 reviewed Good example"]);
    await says(bar, "Applying decision…");
    await hasFocus(bar, "the bar, when its button is gone");
    await decided(page, { state: "applied", message: "Applied: now delivered" });
    await says(bar, "Applied: now delivered");
    await page.clock.runFor(1500);
    assert.equal((await events()).length, 1, "the next item waits until the words were heard");
    assert.equal(await title.textContent(), "verify-before-claiming");
    await page.clock.runFor(1000);
    assert.deepEqual((await events()).slice(1), ["by itself"]);
    await hasFocus(title, "the heading of the next item");
    assert.equal(await title.textContent(), "confirm-webhook-signatures");
    assert.deepEqual([await tick.isChecked(), await note.inputValue()], [false, ""], "nothing goes over to it");
    // Next opens it at once, and only once.
    await settled(page);
    await tick.check();
    await settled(page);
    await button("Approve").click();
    await decided(page, { state: "applied" });
    await button("Next · 1 waiting").waitFor(); // the page draws it a moment later: only from then on does its time count
    await settled(page);
    await button("Next · 1 waiting").dblclick();
    await page.clock.runFor(5000);
    assert.deepEqual((await events()).slice(2), ["approve r1 reviewed", "next"]);
    assert.equal(await title.textContent(), "prefer-idempotency-keys");
    await tick.check();
    await button("Approve").click();
    await decided(page, { state: "applied" });
    await says(bar, "Queue clear · nothing waits for you");
    assert.equal(await style(bar.getByRole("link", { name: "Back to Overview" }), "backgroundColor"), rgb("raised"), "a grey button, as on the sheet");
  });

  check("a new revision takes the ticks and the choices away, says so, and keeps what was typed", async ({ page, ex, events }) => {
    await standStill(page);
    const { bar, tick, note, button } = review(ex);
    await settled(page);
    await tick.check();
    await note.fill("Half a thought");
    await decided(page, { revision: "r5" });
    await says(bar, "An agent updated this change; review the new revision");
    assert.equal(await button("Approve").count(), 0);
    await hasFocus(bar, "the bar");
    await settled(page);
    await button("Review r5").click();
    assert.deepEqual([await tick.isChecked(), await note.inputValue(), await events()], [false, "Half a thought", ["review r5"]]);
    await tick.check();
    await settled(page);
    await button("Approve").click();
    assert.equal((await events()).at(-1), "approve r5 reviewed Half a thought");
    // While it is being decided the page may already have the next revision: the answer to this decision comes first.
    await decided(page, { revision: "r6" });
    await says(bar, "Applying decision…");
    await decided(page, { state: "failed", message: "It has changed" });
    await says(bar, "An agent updated this change");
    await settled(page);
    await button("Review r6").click();
    assert.equal(await bar.getByRole("alert").count(), 0, "that failure was of the revision before");
    assert.equal(await button("Approve").getAttribute("aria-disabled"), "true");
  });

  check("failed keeps everything and can be tried again; without an answer nothing is offered twice", async ({ page, ex, events }) => {
    await standStill(page);
    const { bar, tick, note, button } = review(ex);
    await settled(page);
    await tick.check();
    await note.fill("Good example");
    await button("Approve").click();
    await decided(page, { state: "failed", message: "Could not apply this decision: the store is busy" });
    await bar.getByRole("alert").filter({ hasText: "the store is busy" }).waitFor();
    assert.deepEqual([await tick.isChecked(), await note.inputValue()], [true, "Good example"]);
    await settled(page);
    await button("Try “Approve” again").dblclick();
    assert.deepEqual(await events(), Array(2).fill("approve r4 reviewed Good example"));
    await hasFocus(bar, "the bar");
    await decided(page, { state: "uncertain" });
    await says(bar, "No answer came");
    assert.equal(await bar.locator("[data-part=choices]").count(), 0);
    await settled(page);
    await button("Check again").click();
    await decided(page, { state: "already" });
    await says(bar, "Already applied. Nothing was written again");
    assert.equal((await events()).at(-1), "check");
  });

  check("after a failure the button names what it sends, and goes as soon as something is ticked or typed", async ({ page, ex, events }) => {
    await standStill(page);
    const { bar, tick, note, button } = review(ex);
    const again = button("Try “Decline” again");
    const decline = async () => { await settled(page); await button("Decline").click(); await settled(page); await button("Decline").click(); };
    const fail = async () => { await decided(page, { state: "failed", message: "The store is busy" }); await again.waitFor(); await settled(page); };
    await decline();
    await fail();
    await again.click();
    assert.deepEqual(await events(), ["decline r4", "decline r4"], "the same, without its question");
    await fail();
    await tick.check();
    await again.waitFor({ state: "detached" });
    assert.equal(await bar.getByRole("alert").textContent(), "Error: The store is busy", "only the button goes");
    await decline();
    await fail();
    await note.press("a");
    await again.waitFor({ state: "detached" });
    assert.deepEqual([await focused(note), await note.inputValue()], [true, "a"]);
    await button("Decline").click();
    await hasFocus(button("Cancel"), "the question, which is asked again");
    assert.equal((await events()).length, 3);
  });

  check("while the host still works on one decision no other is sent, also before it says so", async ({ page, ex, events }) => {
    await standStill(page);
    const bar = ex("decision-bar", "a-host-that-is-late");
    const button = (name) => bar.getByRole("button", { name, exact: true });
    await bar.getByRole("checkbox").check();
    await settled(page);
    await button("Approve").click();
    await settled(page);
    await button("Decline").click();
    assert.deepEqual(await events(), ["late approve"]);
    await page.evaluate(() => globalThis.doddWorked[0]());
    await settled(page);
    await button("Decline").click();
    assert.deepEqual(await events(), ["late approve", "late decline"]);
  });

  check("a failure opens the choices although the work never ended, and an old end does not open them for a newer decision", async ({ page, ex, events }) => {
    await standStill(page);
    const bar = ex("decision-bar", "a-host-that-is-late");
    const button = (name) => bar.getByRole("button", { name, exact: true });
    const state = async (next) => { await page.evaluate((s) => globalThis.doddLate(s), next); await bar.locator(`.dodd-decision[data-state=${next}]`).waitFor(); await settled(page); };
    const worked = async (n) => { await page.evaluate((i) => globalThis.doddWorked[i](), n); await settled(page); };
    await bar.getByRole("checkbox").check();
    await settled(page);
    await button("Approve").click();
    await state("busy");
    await state("failed");
    await button("Decline").click();
    assert.deepEqual(await events(), ["late approve", "late decline"], "the failure was the answer to the first");
    await worked(0);
    await button("Approve").click();
    assert.equal((await events()).length, 2, "the second is still on its way");
    await worked(1);
    await button("Approve").click();
    assert.equal((await events()).at(-1), "late approve");
    assert.equal((await events()).length, 3);
  });

  check("a question comes in the place of the choices; Escape gives them back and does not close the panel", async ({ page, ex, events }) => {
    await standStill(page);
    const { bar, button } = review(ex);
    await settled(page);
    await button("Decline").dblclick();
    await hasFocus(button("Cancel"), "the safe answer");
    assert.deepEqual([await bar.getAttribute("data-state"), await button("Approve").count(), await events()], ["confirming", 0, []]);
    await page.keyboard.press("Escape");
    await hasFocus(button("Decline"), "the choice");
    assert.deepEqual([await button("Approve").count(), await events()], [1, []]);
    await page.keyboard.press("Enter");
    await hasFocus(button("Cancel"), "the safe answer again");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await settled(page);
    await button("Decline").dblclick();
    assert.deepEqual(await events(), ["decline r4"]);
  });

  check("a question whose note is emptied is over: the next letter does not bring it back, and the focus stays in the note", async ({ page, ex, events }) => {
    await standStill(page);
    const bar = ex("decision-bar", "question-about-a-note");
    const [note, ask, cancel] = [bar.getByRole("textbox", { name: "Note" }), bar.getByRole("button", { name: "Ask for changes" }), bar.getByRole("button", { name: "Cancel" })];
    await settled(page);
    await note.fill("Good");
    await ask.click();
    await hasFocus(cancel, "the safe answer");
    await note.fill("");
    await cancel.waitFor({ state: "detached" });
    await note.press("a");
    await bar.locator('.dodd-button:has-text("Ask for changes")[data-state=idle]').waitFor();
    assert.deepEqual([await cancel.count(), await focused(note), await note.inputValue(), await events()], [0, true, "a", []]);
  });

  check("a blocked choice says why in amber, with the sign", async ({ ex }) => {
    const reason = ex("decision-bar", "blocked").locator("[data-part=reason]");
    assert.deepEqual([await reason.textContent(), await reason.locator("svg").count(), await style(reason, "color"), await style(reason, "borderTopWidth")], ["Needs core 0.66", 1, rgb("amber"), "0px"]);
  });

  check("a phone: the reason stands in place of the effect, and the bar leaves room for the record", async ({ ex }) => {
    const bar = ex("decision-bar", "open").locator(".dodd-decision");
    const effects = async () => bar.locator("[data-part=effect]").evaluateAll((all) => all.map((e) => e.getClientRects().length > 0));
    assert.deepEqual(await effects(), [false, true, false], "Decline needs nothing, so it says what it does");
    const [whole, note] = [await box(bar), await box(bar.getByRole("textbox", { name: "Note" }))];
    assert.ok(whole.height - note.height - 8 <= 250, `${whole.height}px, ${note.height}px of them the note`);
    await bar.getByRole("checkbox").check();
    assert.deepEqual(await effects(), [true, true, false]);
  }, { view: "phone" });

  check("another answer is sent with its own text", async ({ page, ex, events }) => {
    await standStill(page);
    const bar = ex("decision-bar", "question");
    await settled(page);
    assert.equal(await bar.getByRole("button", { name: "Other answer" }).getAttribute("aria-disabled"), "true");
    await bar.getByRole("textbox", { name: "Another answer" }).fill("  Only for Bank B ");
    await bar.getByRole("button", { name: "Other answer" }).click();
    const [sent] = await events();
    assert.deepEqual(JSON.parse(sent.slice(sent.indexOf("{"))), { choice: "other", checks: [], note: "", text: "Only for Bank B" });
    const [one, two] = [await box(bar.getByRole("button", { name: "Retry at once" })), await box(bar.getByRole("button", { name: "Next business day" }))];
    assert.ok(Math.abs(one.y - two.y) < 1 && Math.abs(one.width - two.width) < 1, JSON.stringify([one, two]));
    const [field, send] = [await box(bar.getByRole("textbox", { name: "Another answer" })), await box(bar.getByRole("button", { name: "Other answer" }))];
    assert.ok(Math.abs(field.y - send.y) < 1 && Math.abs(field.height - send.height) < 1, JSON.stringify([field, send]));
    assert.ok(Math.abs(two.right - (await box(bar.locator("[data-part=choices]"))).right) < 1, "two choices fill the bar");
  });

  for (const view of ["desktop", "phone"]) {
    check(`${view}: the bar and the confirmation stay inside, buttons are large enough, no accessibility violation`, async ({ page }) => {
      const wrong = await page.evaluate((phone) => [...document.querySelectorAll('[data-component="decision-bar"] .dodd-decision, [data-component="applied-confirmation"] .dodd-applied')].flatMap((node) => {
        const r = node.getBoundingClientRect();
        const name = node.closest("[data-example]").dataset.example;
        return [...node.querySelectorAll("*")].filter((e) => e.getClientRects().length && !e.closest("[data-part=spoken], [data-empty], [data-state=none], svg, .dodd-tip")).flatMap((e) => {
          const b = e.getBoundingClientRect();
          const least = phone ? 43.5 : 23.5;
          return b.right > r.right + 0.5 || b.x < r.x - 0.5 || (e.matches("button") && (b.height < least || b.width < least)) ? [`${name}: ${e.outerHTML.slice(0, 90)} ${b.width}x${b.height}`] : [];
        });
      }), view === "phone");
      assert.deepEqual(wrong, []);
      for (const component of ["decision-bar", "applied-confirmation"]) assert.deepEqual(await violations(page, `[data-component="${component}"]`), []);
    }, { view });
  }

  check("the check is drawn once, and simply stands there for who asks for less motion", async ({ page, ex }) => {
    assert.equal(await style(ex("applied-confirmation", "applied").locator("[data-part=glyph]"), "animationDuration"), "0s");
  }, { reducedMotion: "reduce" });
});
