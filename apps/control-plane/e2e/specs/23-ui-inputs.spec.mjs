// The input components of @dodd/ui in a real browser: keyboard, focus, native form submit, layout. No dashboard is involved:
// the page is built from the package's own examples (packages/ui/src/examples) and served from a fake origin.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import axe from "axe-core";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";

const ORIGIN = "https://examples.test";
const VIEW = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  phone: { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true },
};
const FAMILY = ["field", "text-field-and-textarea", "search-field", "checkbox-and-radio", "choice-chips", "switch"];

let browser;
let html;
before(async () => {
  html = await examplesPage();
  const pool = process.env.E2E_BROWSER_WS_POOL ? JSON.parse(process.env.E2E_BROWSER_WS_POOL) : [];
  const ws = pool.length ? pool[process.pid % pool.length] : process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(async () => { await browser?.close(); });

/** One test on the examples page. `ex(component, example)` finds an example; `events()` is what the examples reported. */
function check(name, body, { view = "desktop", ...context } = {}) {
  test(name, { timeout: 60_000 }, async () => {
    const ctx = await browser.newContext({ ...VIEW[view], colorScheme: "dark", ...context });
    try {
      await ctx.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: html }));
      const page = await ctx.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.goto(ORIGIN);
      await page.locator("main").waitFor();
      const ex = (component, example) => page.locator(`[data-component="${component}"] [data-example="${example}"]`);
      await body({ page, ex, events: () => page.evaluate(() => globalThis.doddEvents) });
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });
}

const rgb = (token) => { const hex = cssVariables[`--dodd-color-${token}`]; return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`; };
const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);
/** The computed style once its transition is over. */
const becomes = (locator, prop, value, what) => eventually(async () => assert.equal(await style(locator, prop), value, what), { timeout: 3000 });
const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const ring = async (locator) => [await style(locator, "outlineStyle"), await style(locator, "outlineWidth"), await style(locator, "outlineColor")];
const RING = ["solid", "2px", rgb("emerald")];

describe("Field", { concurrency: true }, () => {
  check("the label focuses its input, and the browser gives the input its name, help and error", async ({ ex }) => {
    const example = ex("field", "error");
    const input = example.getByRole("textbox", { name: "Project key", exact: true, description: "Key must be 2 to 6 uppercase letters." });
    await example.getByText("Project key", { exact: true }).click();
    assert.ok(await focused(input));
    assert.deepEqual(await ring(input), RING);
    assert.equal(await style(input, "borderTopColor"), rgb("coral"));
    assert.equal(await style(ex("field", "help-text").getByRole("textbox"), "borderTopColor"), rgb("outline"));
  });

  check("an error is announced once: typing on with the same error leaves the alert alone", async ({ page, ex }) => {
    const example = ex("field", "help-error-and-required-checked-while-typing");
    const input = example.getByRole("textbox");
    const alert = example.getByRole("alert");
    assert.equal(await alert.count(), 0);
    await example.evaluate((el) => {
      globalThis.alerts = [];
      new MutationObserver((list) => {
        for (const m of list) {
          const hit = [...m.addedNodes, m.target].find((n) => (n.nodeType === 1 ? n : n.parentElement)?.closest("[role=alert]"));
          if (hit) globalThis.alerts.push(hit.textContent);
        }
      }).observe(el, { subtree: true, childList: true, characterData: true });
    });
    await input.press("End");
    await page.keyboard.type("-123");
    await alert.waitFor();
    assert.equal(await input.inputValue(), "ATLAS-123");
    assert.deepEqual(await page.evaluate(() => globalThis.alerts), ["Key must be 2 to 6 uppercase letters."]);
    assert.equal(await example.getByText("Key must be 2 to 6 uppercase letters.").count(), 1);
    for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
    await alert.waitFor({ state: "detached" });
    assert.equal(await input.getAttribute("aria-invalid"), null);
  });

  check("a right-to-left label starts at the edge where its help starts, and is only as wide as its text", async ({ ex }) => {
    const example = ex("field", "right-to-left");
    const [label, help] = await Promise.all(["label", "help"].map((part) => example.locator(`.dodd-field > [data-part="${part}"]`).boundingBox()));
    assert.ok(Math.abs(label.x + label.width - help.x - help.width) < 1, `label ends at ${label.x + label.width}, help at ${help.x + help.width}`);
    assert.ok(label.width < help.width - 40);
  });

  check("a native form posts every input, a refused or unnamed one adds nothing, and reset brings the first values back", async ({ page, ex, events }) => {
    const form = ex("field", "native-form");
    const submit = form.getByRole("button", { name: "Create" });
    await submit.click();
    await form.getByRole("textbox", { name: /^Title/ }).fill("Call the bank");
    await form.getByRole("textbox", { name: "Notes" }).fill("One\nTwo");
    await form.getByRole("button", { name: "Clear search" }).click();
    await form.getByRole("radio", { name: "Agent" }).check();
    await form.getByRole("radio", { name: "Overdue" }).check();
    await form.getByRole("radio", { name: "Only me" }).check();
    await form.getByRole("checkbox", { name: "Picture" }).check();
    await form.getByRole("switch", { name: "Notify me" }).uncheck();
    await submit.click();
    await form.getByRole("button", { name: "Reset" }).click();
    await submit.click();
    const first = "title=Retry payouts&notes=Two lines&q=atlas&owner=me&visibility=team&attach=log&notify=yes";
    const posted = (await events()).map((e) => e.replace(/\r\n/g, "\n"));
    assert.deepEqual(posted, [first, "title=Call the bank&notes=One\nTwo&q=&owner=agent&visibility=private&attach=log&attach=picture", first]);
    await form.getByRole("button", { name: "Edit title" }).click();
    assert.ok(await focused(form.getByRole("textbox", { name: /^Title/ })), "a ref reaches the input");
    await page.keyboard.press("Enter");
    assert.equal((await events()).length, 4, "Enter in a text field submits");
  });
});

describe("Text field and Textarea", { concurrency: true }, () => {
  check("the states of the sheet, and text that cannot be edited", async ({ page, ex }) => {
    const c = (example) => ex("text-field-and-textarea", example).locator(".dodd-input").first();
    assert.deepEqual([await style(c("filled"), "backgroundColor"), await style(c("filled"), "color")], [rgb("surface"), rgb("text")]);
    for (const off of ["disabled", "read-only"]) assert.deepEqual([await style(c(off), "backgroundColor"), await style(c(off), "color")], [rgb("canvas"), rgb("text-muted")], off);
    assert.equal(await c("empty").evaluate((el) => getComputedStyle(el, "::placeholder").color), rgb("text-muted"));
    assert.equal((await c("filled").boundingBox()).height, 36);
    await c("read-only").focus();
    await page.keyboard.type("X");
    assert.equal(await c("read-only").inputValue(), "ATLAS");
    const long = ex("text-field-and-textarea", "long-text").getByRole("textbox", { name: "Notes" });
    assert.ok(await long.evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === "auto"), "a long text scrolls inside");
  });
});

describe("Search field", { concurrency: true }, () => {
  check("filters as you type and announces the count; Clear empties it, keeps the focus and goes away", async ({ page, ex, events }) => {
    const example = ex("search-field", "filters-as-you-type");
    const input = example.getByRole("searchbox", { name: "Search tasks", exact: true });
    const clear = example.getByRole("button", { name: "Clear search", exact: true });
    const count = example.getByRole("status");
    assert.ok(!(await clear.isVisible()));
    assert.equal(await count.textContent(), "");
    await input.pressSequentially("lo");
    assert.equal(await count.textContent(), "2 results");
    await clear.dblclick();
    assert.equal(await input.inputValue(), "");
    assert.ok(await focused(input));
    assert.ok(!(await clear.isVisible()));
    assert.deepEqual(await events(), ["search:l", "search:lo", "search:"], "the second click of a double-click does nothing");
    await page.keyboard.type("x");
    assert.equal(await count.textContent(), "No results");
  });

  check("Escape empties it once and reaches the dialog around it only when it is empty", async ({ page, ex, events }) => {
    const input = ex("search-field", "filters-as-you-type").getByRole("searchbox");
    /** Whether the field handled the key: a host whose listener sits beside React's (Next puts both on the document) can only ask this. */
    const handled = () => input.evaluate((el) => !el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await input.pressSequentially("a");
    await page.keyboard.press("Escape");
    assert.equal(await input.inputValue(), "");
    assert.deepEqual(await events(), ["search:a", "search:"]);
    await page.keyboard.press("Escape");
    assert.deepEqual(await events(), ["search:a", "search:", "dialog closed"]);
    await input.fill("b");
    assert.deepEqual([await handled(), await handled()], [true, false]);
  });

  check("one ring around the frame for the input, one on the button; a press on the icon is a press on the field", async ({ page, ex }) => {
    const example = ex("search-field", "typing");
    const frame = example.locator(".dodd-search");
    const input = example.getByRole("searchbox");
    const clear = example.getByRole("button");
    await frame.scrollIntoViewIfNeeded();
    const b = await frame.locator("> svg").boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    assert.ok(await focused(input));
    assert.deepEqual(await ring(frame), RING);
    assert.equal((await ring(input))[1], "0px");
    await page.keyboard.press("Tab");
    assert.ok(await focused(clear));
    assert.deepEqual(await ring(clear), RING);
    assert.equal((await ring(frame))[0], "none");
    await clear.hover();
    await becomes(clear, "backgroundColor", rgb("selected"), "hover");
    await becomes(clear, "color", rgb("text"), "hover text");
    await page.keyboard.press("Enter");
    assert.equal(await input.inputValue(), "");
    assert.ok(await focused(input), "focus does not fall back to the page when the button goes");
  });

  check("the text never runs under the icon, whichever way the text or the page reads", async ({ page, ex }) => {
    for (const example of ["right-to-left", "long-text"]) {
      for (const dir of ["ltr", "rtl"]) {
        await page.evaluate((d) => { document.documentElement.dir = d; }, dir);
        const frame = ex("search-field", example).locator(".dodd-search");
        const [icon, input] = [await frame.locator("> svg").boundingBox(), await frame.getByRole("searchbox").boundingBox()];
        const [left, right] = [await style(frame.getByRole("searchbox"), "paddingLeft"), await style(frame.getByRole("searchbox"), "paddingRight")].map(parseFloat);
        const gap = dir === "ltr" ? input.x + left - (icon.x + icon.width) : icon.x - (input.x + input.width - right);
        assert.ok(gap >= 4, `${example} on a ${dir} page: ${gap}px between icon and text`);
      }
    }
  });

  check("the plain form shows the clear button only when there is something to clear", async ({ ex }) => {
    assert.ok(await ex("plain", "search-field-typing").getByRole("button", { name: "Clear search" }).isVisible());
    assert.equal(await ex("plain", "search-field-empty").getByRole("button").count(), 0);
  });
});

describe("Checkbox and Radio", { concurrency: true }, () => {
  check("Space and a press on the label toggle a checkbox, which shows its mark and ring", async ({ page, ex, events }) => {
    const example = ex("checkbox-and-radio", "checkbox-states");
    const box = example.getByRole("checkbox", { name: "Unchecked", exact: true });
    const mark = example.locator(".dodd-choice", { hasText: "Unchecked" }).locator("svg");
    assert.deepEqual([await style(box, "borderTopColor"), await style(mark, "visibility")], [rgb("outline"), "hidden"]);
    await box.focus();
    await page.keyboard.press("Space");
    assert.deepEqual([await style(box, "backgroundColor"), await style(mark, "visibility")], [rgb("emerald"), "visible"]);
    assert.deepEqual(await ring(box), RING);
    await example.getByText("Unchecked", { exact: true }).click();
    assert.deepEqual(await events(), ["checkbox:true", "checkbox:false"]);
    await example.getByText("Disabled", { exact: true }).click({ force: true });
    assert.ok(!(await example.getByRole("checkbox", { name: "Disabled", exact: true }).isChecked()));
  });

  check("a radio group is one tab stop; arrows choose, wrap and skip a disabled option", async ({ page, ex, events }) => {
    const example = ex("checkbox-and-radio", "radio-states");
    const radio = (name) => example.getByRole("radio", { name, exact: true });
    await example.getByRole("radiogroup", { name: "Radio states", exact: true }).waitFor();
    await radio("Checked").focus();
    for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) await page.keyboard.press(key);
    assert.deepEqual(await events(), ["radio:unchecked", "radio:last", "radio:checked", "radio:last"]);
    assert.ok(await focused(radio("Last")) && await radio("Last").isChecked());
    await page.keyboard.press("Tab");
    assert.equal(await example.evaluate((el) => el.contains(document.activeElement)), false);
  });

  check("a choice stays with its option when options are added and removed around it", async ({ ex, events }) => {
    const example = ex("checkbox-and-radio", "options-that-change");
    const press = (name) => example.getByRole("button", { name, exact: true }).click();
    await example.getByRole("radio", { name: "Me", exact: true }).check();
    for (const step of ["Add first", "Remove first", "Remove first"]) {
      await press(step);
      assert.ok(await example.getByRole("radio", { name: "Me", exact: true }).isChecked(), step);
      await press("Post");
    }
    await press("Remove first");
    assert.equal(await example.getByRole("radio", { checked: true }).count(), 0, "no other option takes over when the chosen one goes");
    await press("Post");
    assert.deepEqual(await events(), ["changed:me", "owner=me", "owner=me", "owner=me", ""]);
  });

  check("an error colours what is not chosen yet, and describes each checkbox", async ({ page, ex }) => {
    const boxes = ex("checkbox-and-radio", "checkbox-group-with-an-error");
    await boxes.getByRole("group", { name: "Before you apply", exact: true, description: "Both are needed. Confirm both to go on." }).waitFor();
    const missing = boxes.getByRole("checkbox", { name: "The files are saved", exact: true, description: "Confirm both to go on." });
    assert.equal(await style(missing, "borderTopColor"), rgb("coral"));
    assert.equal(await style(ex("checkbox-and-radio", "radio-group-with-an-error").getByRole("radio").first(), "borderTopColor"), rgb("coral"));
    assert.equal(await page.getByText("Unnamed", { exact: true }).count(), 1, "a blank option from data still has a name");
  });
});

describe("Choice chips", { concurrency: true }, () => {
  check("press, arrows, hover and the chosen look", async ({ page, ex, events }) => {
    const group = ex("choice-chips", "group").getByRole("radiogroup", { name: "Owner", exact: true });
    const chip = (name) => group.getByRole("radio", { name, exact: true });
    assert.deepEqual([await style(chip("All"), "borderTopColor"), await style(chip("All"), "backgroundColor")], [rgb("emerald"), rgb("selected")]);
    await chip("Me").hover();
    await becomes(chip("Me"), "backgroundColor", rgb("raised"), "hover");
    await becomes(group.locator(".dodd-chip", { hasText: "Me" }), "color", rgb("text"), "hover text");
    await page.mouse.down();
    await page.mouse.up();
    assert.ok(await chip("Me").isChecked());
    await page.keyboard.press("ArrowRight");
    assert.ok(await focused(chip("Agent")) && await chip("Agent").isChecked());
    assert.deepEqual(await ring(chip("Agent")), RING);
    assert.deepEqual(await events(), ["owner:me", "owner:agent"]);
    assert.equal((await chip("Agent").boundingBox()).height, 36);
  });

  check("the host decides: a choice it does not take is not shown, and it is asked again the next time", async ({ ex, events }) => {
    const example = ex("choice-chips", "controlled-by-a-host-that-says-no");
    for (let i = 0; i < 2; i++) await example.getByRole("radio", { name: "Agent" }).click();
    assert.ok(await example.getByRole("radio", { name: "All" }).isChecked());
    assert.deepEqual(await events(), ["asked:agent", "asked:agent"]);
  });

  check("a disabled chip cannot be chosen", async ({ ex }) => {
    const example = ex("choice-chips", "disabled");
    const off = example.getByRole("radio", { name: "Overdue" });
    await example.getByText("Overdue", { exact: true }).hover({ force: true });
    assert.equal(await style(off, "backgroundColor"), rgb("canvas"));
    await example.getByText("Overdue", { exact: true }).click({ force: true });
    assert.ok(!(await off.isChecked()));
  });
});

describe("Switch", { concurrency: true }, () => {
  check("Space and a press on the word turn it, and the word follows", async ({ page, ex, events }) => {
    const example = ex("switch", "off");
    const control = example.getByRole("switch", { name: "Nightly report", exact: true });
    assert.equal(await style(control, "borderTopColor"), rgb("outline"));
    await control.focus();
    await page.keyboard.press("Space");
    assert.ok(await example.getByText("On", { exact: true }).isVisible());
    await becomes(control, "backgroundColor", rgb("emerald"));
    assert.deepEqual(await ring(control), RING);
    await example.getByText("On", { exact: true }).click();
    assert.ok(await example.getByText("Off", { exact: true }).isVisible());
    assert.deepEqual(await events(), ["plain:true", "plain:false"]);
  });

  check("busy keeps the old state and the focus and refuses a press; a failure goes back and says why; success turns it", async ({ page, ex, events }) => {
    const example = ex("switch", "saves-when-pressed");
    const control = example.getByRole("switch");
    const alert = example.getByRole("alert");
    await control.focus();
    await page.keyboard.press("Space");
    assert.equal(await example.getByRole("status").textContent(), "Saving…");
    assert.ok(!(await control.isChecked()) && await focused(control));
    await page.keyboard.press("Space");
    await control.click({ force: true });
    assert.ok(!(await control.isChecked()));
    assert.deepEqual(await events(), ["switch:true"]);
    await example.getByRole("button", { name: "Failed" }).click();
    assert.equal(await alert.textContent(), "Could not turn on; reverted");
    assert.ok(!(await control.isChecked()));
    assert.equal(await style(control, "borderTopColor"), rgb("coral"));
    await example.getByRole("switch", { description: "Could not turn on; reverted" }).click();
    assert.equal(await alert.count(), 0);
    await example.getByRole("button", { name: "Saved" }).click();
    assert.ok(await control.isChecked());
    assert.deepEqual(await events(), ["switch:true", "switch:true"], "the press after a refused one is not lost");
  });

  check("after an error it shows the host's state: the same error twice, two quick presses, an error after a success", async ({ ex }) => {
    const example = ex("switch", "turns-at-once-goes-back-on-an-error");
    const control = example.getByRole("switch");
    const press = (name) => example.getByRole("button", { name, exact: true }).click();
    const shows = async (on, what) => {
      assert.equal(await control.isChecked(), on, what);
      assert.ok(await example.getByText(on ? "On" : "Off", { exact: true }).isVisible(), what);
    };
    for (const what of ["an error", "the same error again"]) {
      await control.click();
      await shows(false, "it turns at once");
      await press("Failed");
      await shows(true, what);
      await example.getByRole("alert").waitFor();
    }
    await press("Failed");
    await shows(true, "the same error with no press between");
    await control.dblclick();
    await press("Failed");
    await shows(true, "an error after two quick presses");
    await control.click();
    await press("Saved");
    await press("Failed");
    await shows(false, "an error after a success");
  });

  check("a form around it hears only of a press that was taken", async ({ ex, events }) => {
    const example = ex("switch", "refused-in-a-form");
    for (const name of ["Saving", "Locked"]) {
      const control = example.getByRole("switch", { name, exact: true });
      await control.click({ force: true });
      await control.press("Space");
      assert.ok(!(await control.isChecked()), name);
    }
    assert.deepEqual(await events(), []);
    await example.getByRole("switch", { name: "Free", exact: true }).click();
    assert.deepEqual(await events(), ["form changed"]);
  });

  check("a disabled switch takes focus, gives its reason and refuses, without swallowing the state", async ({ page, ex, events }) => {
    const control = ex("switch", "disabled").getByRole("switch", { name: "Nightly report", description: "Managed by workspace policy" });
    await control.focus();
    assert.ok(await focused(control));
    await page.keyboard.press("Space");
    assert.ok(!(await control.isChecked()));
    await ex("switch", "disabled-while-on").getByRole("switch").click({ force: true });
    assert.ok(await ex("switch", "disabled-while-on").getByRole("switch").isChecked());
    assert.deepEqual(await events(), []);
  });
});

describe("the whole family", { concurrency: true }, () => {
  check("phone, 360px: 44px targets, 16px text in what is typed into, nothing cut or wider than the screen", async ({ page }) => {
    for (const c of FAMILY) await expectTargets(page, { min: 44, scope: `[data-component="${c}"]` });
    await expectNotClipped(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    const sizes = await page.locator(".dodd-input, .dodd-search > input").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(sizes.length > 20 && sizes.every((s) => s >= 16), `smallest ${Math.min(...sizes)}px`);
  }, { view: "phone" });

  check("desktop: nothing cut", async ({ page }) => { await expectNotClipped(page); });

  check("axe finds no WCAG A or AA problem", async ({ page }) => {
    await page.evaluate(axe.source);
    const { violations } = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
    assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html).join(" | ")}`), []);
  });

  check("forced colours keep chosen and not chosen apart", async ({ ex }) => {
    const fill = (locator) => style(locator, "backgroundColor");
    const boxes = ex("checkbox-and-radio", "checkbox-states").getByRole("checkbox");
    assert.notEqual(await fill(boxes.nth(0)), await fill(boxes.nth(1)));
    const chips = ex("choice-chips", "group").getByRole("radio");
    assert.notEqual(await fill(chips.nth(0)), await fill(chips.nth(1)));
    assert.notEqual(await fill(ex("switch", "on").getByRole("switch")), await fill(ex("switch", "off").getByRole("switch")));
    const dot = (n) => ex("checkbox-and-radio", "radio-states").getByRole("radio").nth(n).evaluate((el) => getComputedStyle(el, "::before").content);
    assert.notEqual(await dot(0), await dot(1));
  }, { forcedColors: "active" });

  check("reduced motion: the switch jumps", async ({ ex }) => {
    assert.match(await style(ex("switch", "on").getByRole("switch"), "transitionDuration"), /^0s$/);
  }, { reducedMotion: "reduce" });
});
