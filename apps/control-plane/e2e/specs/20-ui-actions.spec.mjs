// The action components of @dodd/ui in a real browser: pointer, keyboard, focus, layout. No dashboard is involved:
// the page is built from the package's own examples (packages/ui/src/examples) and served from a fake origin.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before } from "node:test";
import axe from "axe-core";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";
import { codeBlockTree } from "../../../../packages/ui/src/code-block/tree.ts";
import { copyButtonTree } from "../../../../packages/ui/src/copy/tree.ts";
import { toHtml } from "../../../../packages/ui/src/markup.ts";
import { rowListHtml } from "../../../../packages/ui/src/row/tree.ts";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { openExamples, ORIGIN, reports } from "../lib/open-examples.mjs";
import { eventually } from "../lib/page.mjs";
import { describe, test } from "../lib/pieces.mjs";

const SECTIONS = ["button", "copy-button", "text-link", "link-button", "inline-confirm", "menu", "tooltip", "path", "row"];
const VIEW = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  phone: { viewport: { width: 360, height: 780 }, hasTouch: true },
};

let browser;
let html;
before(async () => {
  html = await examplesPage();
  const pool = process.env.E2E_BROWSER_WS_POOL ? JSON.parse(process.env.E2E_BROWSER_WS_POOL) : [];
  const ws = pool.length ? pool[process.pid % pool.length] : process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(async () => { await browser?.close(); });

/** One test on the examples page. `ex(component, example)` finds an example; `events()` is what the examples reported, `copied()` what was copied.
 *  The page holds SECTIONS; `whole: true` opens all of it, for a test about the whole page.
 *  `cases: true` opens the small hosts instead, found with `ex("row")`; `host(name, value)` acts as the page around them.
 *  `clipboard` is what the browser's clipboard does: "works", "refuses", "never answers" or "is missing". */
function check(name, body, { view = "desktop", cases = false, whole = false, clipboard = "works", ...context } = {}) {
  test(name, { timeout: 60_000 }, async () => {
    const ctx = await browser.newContext({ ...VIEW[view], colorScheme: "dark", ...context });
    try {
      await ctx.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: html }));
      const page = await ctx.newPage();
      page.setDefaultTimeout(10_000);
      page.setDefaultNavigationTimeout(45_000); // a slow machine may need longer to load a page
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      // The real clipboard belongs to whoever runs the suite: record the text instead.
      await page.addInitScript((does) => {
        globalThis.doddCopied = [];
        const writeText = {
          works: async (text) => { globalThis.doddCopied.push(text); },
          refuses: () => Promise.reject(new DOMException("no", "NotAllowedError")),
          "never answers": () => new Promise(() => {}),
        }[does];
        Object.defineProperty(navigator, "clipboard", { value: writeText && { writeText } });
      }, clipboard);
      const ex = await openExamples(page, { cases, sections: whole || cases ? undefined : SECTIONS });
      const host = (action, value) => page.evaluate(([a, v]) => globalThis.doddHost[a](v), [action, value]);
      await body({ page, ex, host, events: () => reports(page), copied: () => page.evaluate(() => globalThis.doddCopied) });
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
const box = (locator) => locator.boundingBox();
/** Focus by keyboard, which is what shows a ring or a tooltip. */
const tabTo = async (page, locator) => { await locator.focus(); await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab"); };
/** Records every Escape and whether something handled it, seen from the window, where nothing below can hide it. */
const watchEscape = (page) => page.evaluate(() => window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") setTimeout(() => globalThis.doddEvents.push(e.defaultPrevented ? "escape handled" : "escape free"));
}, true));
const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const inWindow = async (page, locator) => {
  const b = await box(locator);
  const { width, height } = page.viewportSize();
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `outside the window: ${JSON.stringify(b)}`);
};

describe("Button", { concurrency: true }, () => {
  check("each variant has the sheet's idle, hover and disabled colours, and a ring on keyboard focus only", async ({ page, ex }) => {
    const none = "rgba(0, 0, 0, 0)";
    const expected = {
      primary: { idle: rgb("emerald"), hover: rgb("emerald-hover"), text: rgb("on-emerald"), off: rgb("surface") },
      secondary: { idle: rgb("raised"), hover: rgb("selected"), text: rgb("text"), off: rgb("surface") },
      quiet: { idle: none, hover: rgb("raised"), text: rgb("text"), off: none },
      destructive: { idle: none, hover: rgb("raised"), text: rgb("coral"), off: none },
    };
    for (const [variant, want] of Object.entries(expected)) {
      const idle = ex("button", `${variant}-idle`).getByRole("button");
      await becomes(idle, "backgroundColor", want.idle, variant);
      await idle.hover();
      await becomes(idle, "backgroundColor", want.hover, `${variant} hover`);
      await becomes(idle, "color", want.text, `${variant} hover text`);
      await idle.click();
      assert.equal(await style(idle, "outlineStyle"), "none", "a click draws no ring");
      const off = ex("button", `${variant}-disabled`).getByRole("button");
      await off.hover();
      assert.equal(await style(off, "backgroundColor"), want.off, `${variant} disabled`);
      assert.equal(await style(off, "color"), rgb("text-muted"), `${variant} disabled text`);
    }
    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth, s.outlineColor]; });
    assert.deepEqual(ring, ["solid", "2px", rgb("emerald")]);
  });

  check("busy keeps the width and the focus, and refuses a second press", async ({ page, ex, events }) => {
    const save = ex("button", "busy-when-pressed").locator("button");
    const before = await box(save);
    await save.focus();
    await page.keyboard.press("Enter");
    await ex("button", "busy-when-pressed").getByRole("button", { name: "Saving…", exact: true }).waitFor();
    assert.deepEqual(await box(save), before);
    assert.ok(await focused(save));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await save.click({ force: true });
    assert.deepEqual(await events(), ["save"]);
  });

  check("a disabled button shows its reason without hover, takes focus and refuses a press", async ({ page, ex, events }) => {
    const example = ex("button", "secondary-disabled");
    assert.ok(await example.getByText("Only your own tasks can be edited").isVisible());
    const off = example.getByRole("button", { name: "Reassign", exact: true });
    await off.focus();
    assert.ok(await focused(off));
    await page.keyboard.press("Enter");
    await off.click({ force: true });
    assert.deepEqual(await events(), []);
  });

  check("32px on a desktop, 44px when asked", async ({ ex }) => {
    assert.equal((await box(ex("button", "size-32px-44px-on-a-phone").getByRole("button"))).height, 32);
    assert.equal((await box(ex("button", "size-44px-everywhere").getByRole("button"))).height, 44);
    const icon = await box(ex("button", "icon-only").getByRole("button", { name: "Close", exact: true }));
    assert.deepEqual([icon.width, icon.height], [32, 32]);
  });

  check("reduced motion stops the spinner and the colour change", async ({ ex }) => {
    assert.equal(await style(ex("button", "primary-busy").locator(".dodd-spinner"), "animationDuration"), "0s");
    assert.match(await style(ex("button", "primary-idle").getByRole("button"), "transitionDuration"), /^0s(, 0s)*$/);
  }, { reducedMotion: "reduce" });

  check("forced colours keep an edge around every button, and mark a disabled one", async ({ ex }) => {
    const edge = async (name) => { const b = ex("button", name).getByRole("button"); return [await style(b, "borderTopWidth"), await style(b, "borderTopStyle"), await style(b, "borderTopColor")]; };
    const idle = await edge("quiet-idle");
    assert.deepEqual(idle.slice(0, 2), ["1px", "solid"]);
    assert.notEqual(idle[2], "rgba(0, 0, 0, 0)");
    assert.notEqual((await edge("quiet-disabled"))[2], idle[2]);
  }, { forcedColors: "active" });
});

describe("Tooltip", { concurrency: true }, () => {
  check("shows on hover, stays while the pointer is on it, and goes when it leaves", async ({ page, ex }) => {
    const example = ex("button", "icon-only");
    const tip = example.locator(".dodd-tip");
    assert.ok(!(await tip.isVisible()));
    await example.getByRole("button").hover();
    assert.ok(await tip.isVisible());
    assert.equal(await tip.textContent(), "Close");
    const b = await box(tip);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    assert.ok(await tip.isVisible(), "the pointer can cross onto the tip");
    await page.mouse.move(5, 5);
    await tip.waitFor({ state: "hidden" });
  });

  check("shows on keyboard focus; Escape hides it and leaves focus where it is", async ({ page, ex }) => {
    const example = ex("tooltip", "on-a-control");
    const tip = example.locator(".dodd-tip");
    await example.getByRole("button").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    assert.ok(await tip.isVisible());
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "hidden" });
    assert.ok(await focused(example.getByRole("button")));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await tip.isVisible(), "it comes back with the next focus");
    await page.keyboard.press("Enter");
    await tip.waitFor({ state: "hidden" });
  });

  for (const view of ["desktop", "phone"]) {
    check(`stays inside the window at its edges (${view})`, async ({ page, ex }) => {
      const example = ex("tooltip", "at-the-window-edge");
      const tip = example.locator(".dodd-tip");
      const button = example.getByRole("button");
      await page.addStyleTag({ content: "main { padding: 3000px 2px !important; }" });
      /** Scrolls until the button's bottom is `y` px below the top of the window. */
      const bottomAt = (y) => button.evaluate((el, to) => window.scrollBy(0, el.getBoundingClientRect().bottom - to), y);
      const gap = async () => { const [t, c] = [await box(tip), await box(button)]; return t.y > c.y ? t.y - c.y - c.height : -(c.y - t.y - t.height); };
      const height = page.viewportSize().height;
      await button.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await tip.waitFor();
      // It follows its control: under it, and over it where the window ends.
      for (const [y, want] of [[height / 2, 8], [height - 4, -8], [60, 8]]) {
        await bottomAt(y);
        await eventually(async () => assert.ok(Math.abs((await gap()) - want) < 1, `${await gap()}px at ${y}`), { timeout: 3000 });
        await inWindow(page, tip);
      }
    }, { view, hasTouch: false });
  }
});

describe("Tooltip in a page that changes", { concurrency: true }, () => {
  check("a button that stays open keeps its tip: only a popup takes its place", async ({ page, ex }) => {
    const [button, tip] = [ex("stays-open").getByRole("button", { name: "Collapse sidebar" }), ex("stays-open").locator(".dodd-tip")];
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    await button.hover();
    await tip.waitFor();
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "hidden" });
    await page.mouse.move(1, 1);
    await tabTo(page, button);
    await tip.waitFor();
  }, { cases: true });

  check("one Escape closes the tip only, the next one is the panel's", async ({ page, ex, events }) => {
    const tip = ex("panel").locator(".dodd-tip");
    await watchEscape(page);
    await tabTo(page, ex("panel").getByRole("button"));
    await tip.waitFor();
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "hidden" });
    await eventually(async () => assert.deepEqual(await events(), ["escape handled"]));
    await page.keyboard.press("Escape");
    await eventually(async () => assert.deepEqual(await events(), ["escape handled", "panel closes", "escape free"]));
  }, { cases: true });

  check("follows the control that replaces its own, and goes with it", async ({ page, ex, host }) => {
    const [example, tip] = [ex("swap"), ex("swap").locator(".dodd-tip")];
    assert.equal(await example.locator(".dodd-tooltip.mine").count(), 1, "className lands on the tooltip");
    const under = async (control) => {
      const [c, t] = [await box(control), await box(tip)];
      assert.ok(Math.abs(t.y - c.y - c.height - 8) < 1 && Math.abs(t.x + t.width / 2 - c.x - c.width / 2) < 1, JSON.stringify([c, t]));
    };
    await page.addStyleTag({ content: "[data-case=swap] .ex-node { padding: 0 200px 2000px; }" });
    await example.getByRole("button").hover();
    await under(example.getByRole("button"));
    await host("swapControl", "a");
    await example.getByRole("link").waitFor();
    await eventually(() => under(example.getByRole("link")));
    await page.evaluate(() => window.scrollBy(0, 5));
    await eventually(() => under(example.getByRole("link")));
    await host("swapControl", "none");
    await tip.waitFor({ state: "hidden" });
    await page.mouse.move(1, 1);
    // Focus that goes with its control takes the tip along.
    await host("swapControl", "button");
    await tabTo(page, example.getByRole("button"));
    await tip.waitFor();
    await host("swapControl", "a");
    await tip.waitFor({ state: "hidden" });
  }, { cases: true });

  check("shows again after its button had text for a while", async ({ page, ex, host }) => {
    const [button, tip] = [ex("content").getByRole("button", { name: "Refresh", exact: true }), ex("content").locator(".dodd-tip")];
    await button.hover();
    await tip.waitFor();
    await host("iconOnly", false);
    await tip.waitFor({ state: "detached" });
    await page.mouse.move(1, 1);
    await host("iconOnly", true);
    await button.waitFor();
    await button.hover();
    await tip.waitFor();
  }, { cases: true });
});

describe("Text link", { concurrency: true }, () => {
  check("a blank label gives way to the address", async ({ ex }) => {
    await ex("link-blank").getByRole("link", { name: "https://example.com/atlas, opens in a new tab", exact: true }).waitFor();
  }, { cases: true });

  check("names, hover and press", async ({ page, ex, events }) => {
    await ex("text-link", "external").getByRole("link", { name: "Repository on GitHub, opens in a new tab", exact: true }).waitFor();
    await ex("text-link", "filter").getByRole("link", { name: "Unread reports · 6", exact: true }).waitFor();
    assert.equal(await ex("text-link", "refused-address").getByRole("link").count(), 0);
    const more = ex("text-link", "more").getByRole("link");
    assert.equal(await style(more, "color"), rgb("text-secondary"));
    await more.hover();
    await becomes(more, "color", rgb("text"));
    const inline = ex("text-link", "inline-in-a-sentence").getByRole("link");
    assert.match(await style(inline, "textDecorationLine"), /underline/);
    await inline.focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await events(), ["activity"]);
    await eventually(() => assert.equal(new URL(page.url()).hash, "#activity"));
  });
});

describe("Link button", { concurrency: true }, () => {
  for (const view of ["desktop", "phone"]) {
    check(`has the box of a Button with the same words, variant and size (${view})`, async ({ ex }) => {
      for (const name of ["primary", "secondary", "quiet", "44px", "icon", "long-label"]) {
        const example = ex("link-button", `beside-a-button-${name}`);
        const measure = (control) => control.evaluate((el) => {
          const [outer, label] = [el, el.querySelector("[data-part=label]")].map((e) => e.getBoundingClientRect());
          const s = getComputedStyle(el);
          return [outer.width, outer.height, label.x - outer.x, label.y - outer.y, label.width, label.height, s.color, s.backgroundColor, s.font, s.textAlign, s.textDecorationLine];
        });
        const [button, link] = [await measure(example.getByRole("button")), await measure(example.getByRole("link"))];
        assert.deepEqual(link, button, name);
        if (view === "phone" && name !== "long-label") assert.equal(link[1], 44, name);
        if (view === "phone" && name === "long-label") assert.ok(link[1] > 44 && link[0] <= 360, `${link[0]} x ${link[1]}`);
      }
    }, { view });
  }

  check("Enter follows it, Space does not, Ctrl and middle click open a new tab, and the ring is the button's", async ({ page, ex }) => {
    const link = ex("link-button", "secondary").getByRole("link", { name: "Open", exact: true });
    await tabTo(page, link);
    const ring = await link.evaluate((el) => { const s = getComputedStyle(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset]; });
    assert.deepEqual(ring, ["solid", "2px", rgb("emerald"), "2px"]);
    await page.keyboard.press("Space");
    assert.equal(new URL(page.url()).hash, "");
    for (const press of [{ modifiers: ["ControlOrMeta"] }, { button: "middle" }]) {
      const [tab] = await Promise.all([page.context().waitForEvent("page"), link.click(press)]);
      await tab.close(); // that it came is the proof; it loads the whole examples page again, which can take longer than a test has
      assert.equal(new URL(page.url()).hash, "", "this tab stays");
    }
    await link.focus();
    await page.keyboard.press("Enter");
    await eventually(() => assert.equal(new URL(page.url()).hash, "#open"));
  });

  check("an external link says that it opens a new tab; a refused address cannot be followed", async ({ page, ex }) => {
    const external = ex("link-button", "external").getByRole("link", { name: "Repository, opens in a new tab", exact: true });
    assert.equal(await external.locator("svg").count(), 1);
    assert.equal(await external.getAttribute("target"), "_blank");
    await ex("link-button", "external-longer-name").getByRole("link", { name: "Open the NOVA board, opens in a new tab", exact: true }).waitFor();
    const refused = ex("link-button", "refused-address").locator("a");
    assert.equal(await refused.getAttribute("href"), null);
    assert.equal(await ex("link-button", "refused-address").getByRole("link").count(), 0);
    assert.equal(await style(refused, "color"), rgb("text-muted"));
    assert.equal(await style(refused, "cursor"), "not-allowed");
    const address = page.url();
    await refused.click();
    assert.equal(page.url(), address);
  });

  check("forced colours keep an edge around every link button", async ({ ex }) => {
    const edge = async (name) => { const a = ex("link-button", name).locator("a"); return [await style(a, "borderTopWidth"), await style(a, "borderTopStyle"), await style(a, "borderTopColor")]; };
    for (const name of ["primary", "secondary", "quiet", "refused-address"]) {
      const [width, line, colour] = await edge(name);
      assert.deepEqual([width, line], ["1px", "solid"], name);
      assert.notEqual(colour, "rgba(0, 0, 0, 0)", name);
    }
    assert.notEqual((await edge("refused-address"))[2], (await edge("quiet"))[2]);
  }, { forcedColors: "active" });
});

const FILE = "~/work/atlas-studio/content/projects/atlas/project.yaml";
const said = (locator, text) => eventually(async () => assert.equal(await locator.getByRole("status").textContent(), text), { timeout: 8000 });

describe("Copy button", { concurrency: true }, () => {
  check("copies the whole value, says so, keeps focus and returns to idle", async ({ page, ex, events, copied }) => {
    const example = ex("copy-button", "idle");
    const button = example.getByRole("button", { name: "Copy path", exact: true });
    assert.equal(await example.getByRole("status").textContent(), "");
    await button.focus();
    await page.keyboard.press("Enter");
    await said(example, "Copied");
    assert.ok(await example.locator("[data-result=copied]").isVisible());
    assert.equal(await style(example.locator("[data-result=copied]"), "color"), rgb("emerald"));
    assert.ok(await focused(button));
    await said(example, "");
    await page.keyboard.press("Space");
    await said(example, "Copied");
    assert.deepEqual(await copied(), [FILE, FILE]);
    assert.deepEqual(await events(), ["copied", "copied"]);
  });

  check("says when copying failed", async ({ ex, events }) => {
    const example = ex("copy-button", "clipboard-refused");
    await example.getByRole("button").click();
    await said(example, "Copy failed");
    assert.equal(await style(example.locator("[data-result=failed]"), "color"), rgb("coral"));
    assert.deepEqual(await events(), ["failed"]);
  });

  for (const view of ["desktop", "phone"]) {
    check(`nothing beside it moves while it says what happened (${view})`, async ({ page, ex }) => {
      const near = page.locator("[data-component=row] .dodd-row", { has: page.getByRole("button", { name: "Copy name" }) }).first();
      const copy = near.getByRole("button", { name: "Copy name" });
      const beside = [near.getByRole("switch"), copy, near.getByRole("button", { name: "More actions" })];
      await copy.scrollIntoViewIfNeeded();
      // "Copied" stands for 2 seconds of the page's clock, which moves by hand: a slow machine cannot measure too late.
      await page.clock.install();
      await page.clock.pauseAt(Date.now() + 60_000);
      const places = async () => Promise.all(beside.map(box));
      const before = await places();
      await copy.click();
      const words = near.locator("[data-result=copied]");
      await words.waitFor();
      assert.deepEqual(await places(), before, "while it says Copied");
      const said = await box(words);
      assert.ok(said.x >= 0 && said.x + said.width <= await page.evaluate(() => innerWidth) && said.y >= before[1].y + before[1].height, "the words stand under it, inside the window");
      await page.clock.runFor(2000);
      await words.waitFor({ state: "detached" });
      assert.deepEqual(await places(), before, "after it");
      const refused = ex("copy-button", "clipboard-refused");
      const idle = await box(refused.locator(".dodd-copy"));
      await refused.getByRole("button").click();
      await refused.locator("[data-result=failed]").waitFor();
      const failed = await box(refused.locator(".dodd-copy"));
      assert.deepEqual([failed.width, failed.height], [idle.width, idle.height], "Copy failed");
      const plain = await Promise.all(["idle", "copied", "failed"].map((state) => box(page.locator(`[data-component=plain] [data-example=copy-button-${state}] .dodd-copy`))));
      assert.ok(plain.every((b) => b.width === idle.width && b.height === idle.height), JSON.stringify(plain));
    }, { view });
  }

  /** A list of three job rows as the plain form draws it, each with a copy button among its actions, in the state given. */
  const threeRows = (...states) => rowListHtml({ label: "Jobs", rows: states.map((state, i) => ({ title: `ATLAS nightly job ${i + 1}`, status: "On", actions: copyButtonTree({ value: "atlas-nightly", label: "Copy name", state }) })) });

  for (const view of ["desktop", "phone"]) {
    check(`the plain form's words of one row stand above the next row and the next list (${view})`, async ({ page }) => {
      // One row says them at a time: one in the middle, then the last one, whose words hang over the next list.
      for (const states of [["idle", "copied", "idle"], ["idle", "idle", "failed"]]) {
        await page.locator("main").evaluate((main, added) => main.insertAdjacentHTML("afterbegin", `<div id="lists">${added}</div>`), threeRows(...states) + threeRows("idle", "idle", "idle"));
        const said = page.locator("#lists [data-part=result]");
        await inWindow(page, said);
        // The words let presses through, so a hit test sees them only while they take presses.
        const onTop = await said.evaluate((el) => {
          el.style.pointerEvents = "auto";
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        assert.ok(onTop, `covered: ${states.join(", ")}`);
        await page.locator("#lists").evaluate((el) => el.remove());
      }
    }, { view });
  }

  check("at 360px the plain form's words stay in the window at its right edge, and the page does not scroll sideways", async ({ page, ex }) => {
    // The plain forms alone reach the window's edges: other examples are not made for a page without its padding.
    await page.addStyleTag({ content: "main > [data-component=plain] { margin-inline: -16px; }" });
    await page.locator("main > [data-component=plain]").evaluate((plain, added) => plain.insertAdjacentHTML("afterbegin", added), toHtml(codeBlockTree({ code: "pnpm build" }, (value, label) => copyButtonTree({ value, label, state: "failed" }))));
    const example = ex("plain", "copy-button-words-end-at-the-button");
    const [button, words] = [await box(example.locator("button")), await box(example.locator("[data-part=result]"))];
    assert.equal(button.x + button.width, 360, "the button stands at the edge");
    assert.ok(words.x >= 0 && words.x + words.width <= 360, JSON.stringify(words));
    const code = await box(page.locator("[data-component=plain] > .dodd-code [data-part=result]"));
    assert.ok(code.x >= 0 && code.x + code.width <= 360, `code block: ${JSON.stringify(code)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    // Without the attribute the same words would leave the window.
    await example.locator(".dodd-copy").evaluate((el) => el.removeAttribute("data-align"));
    const without = await box(example.locator("[data-part=result]"));
    assert.ok(without.x + without.width > 360, JSON.stringify(without));
  }, { view: "phone" });

  const TOOLTIP_CSS = readFileSync(new URL("../../../../packages/ui/src/tooltip/tooltip.css", import.meta.url), "utf8");
  for (const [order, last] of [["as the page ships them", ""], ["tooltip.css after copy.css", TOOLTIP_CSS]]) {
    check(`one Escape is the panel's while the words stand (${order})`, async ({ page, ex, events }) => {
      if (last) await page.addStyleTag({ content: last });
      await page.clock.install();
      await page.clock.pauseAt(Date.now() + 60_000);
      await watchEscape(page);
      const example = ex("copy-button", "in-a-panel");
      const button = example.getByRole("button", { name: "Copy ID", exact: true });
      await button.click();
      await said(example, "Copied");
      await page.mouse.move(1, 1);
      await button.hover();
      assert.equal(await example.locator("[data-part=tip]:visible").count(), 0);
      await page.keyboard.press("Escape");
      await page.clock.runFor(1);
      await eventually(async () => assert.deepEqual(await events(), ["copied", "panel closes", "escape free"]));
    });
  }

  check("a tooltip that came back before the clipboard answered gives way to the words, and takes no Escape", async ({ page, ex, events }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000);
    await watchEscape(page);
    const example = ex("copy-button", "in-a-panel");
    const button = example.getByRole("button", { name: "Copy ID", exact: true });
    await button.click();
    await page.mouse.move(1, 1);
    await button.hover();
    await example.locator("[data-part=tip]").waitFor();
    await page.clock.runFor(4000);
    await said(example, "Copy failed");
    await page.keyboard.press("Escape");
    await page.clock.runFor(1);
    await eventually(async () => assert.deepEqual(await events(), ["failed", "panel closes", "escape free"]));
  }, { clipboard: "never answers" });
});

describe("The browser's own clipboard", { concurrency: true }, () => {
  for (const clipboard of ["refuses", "is missing", "never answers"]) {
    check(`one that ${clipboard} ends in "Copy failed"`, async ({ ex, events }) => {
      for (const example of [ex("copy-button", "idle"), ex("path", "file")]) {
        await example.getByRole("button").click();
        await said(example, "Copy failed");
      }
      assert.deepEqual(await events(), ["failed", "failed"]);
    }, { clipboard });
  }
});

describe("In a clickable row", { concurrency: true }, () => {
  check("a press on Menu, Copy, Path or Inline confirm does not open the row; the rest of the row does", async ({ page, ex, events, copied }) => {
    const row = ex("row");
    const control = (name) => row.getByRole("button", { name, exact: true });
    await control("More actions").click();
    await row.getByRole("menuitem", { name: "Copy link" }).click();
    await control("More actions").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    for (const name of ["Copy ID", "~/work/atlas/projects/a.md"]) {
      await control(name).click();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
    }
    await eventually(async () => assert.equal((await copied()).length, 6));
    await control("Run now").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await control("Run now").click();
    await control("Cancel").click();
    assert.deepEqual(await events(), ["link", "settings", "run"]);
    await row.locator(".dodd-path").last().click();
    await page.keyboard.press("Enter");
    assert.deepEqual((await events()).slice(3), ["row click", "row key"], "text without a press belongs to the row");
  }, { cases: true });
});

describe("The reports of the examples", { concurrency: true }, () => {
  check("one that comes a moment after the screen has changed is read too", async ({ page, events }) => {
    await page.evaluate(() => requestAnimationFrame(() => setTimeout(() => globalThis.doddEvents.push("late"))));
    assert.deepEqual(await events(), ["late"]);
  });
});

describe("Refs", { concurrency: true }, () => {
  check("the host focuses Menu, Path and Copy, and keeps its own handler and ref on a trigger", async ({ page, ex, host, events }) => {
    const button = (name) => ex("refs").getByRole("button", { name, exact: true });
    for (const [ref, name] of [["menu", "More actions"], ["path", "notes/a.md"], ["copy", "Copy ID"], ["trigger", "Run now"]]) {
      await host("focus", ref);
      assert.ok(await focused(button(name)), ref);
    }
    await page.keyboard.press("Enter");
    await button("Cancel").waitFor();
    assert.deepEqual(await events(), ["own press"]);
    assert.equal(await ex("refs").locator(".dodd-confirm.mine").count(), 1);
    await page.keyboard.press("Escape");
    await button("Run now").waitFor();
    assert.ok(await focused(button("Run now")));
    await host("focus", "menu");
    await host("focus", "trigger");
    assert.ok(await focused(button("Run now")), "the host's ref holds the trigger that came back");
  }, { cases: true });
});

describe("Path", { concurrency: true }, () => {
  check("right-to-left folders keep their order, hidden characters are shown, one line, and the copy is exact", async ({ page, ex, copied }) => {
    /** Where each text is drawn, from the left, inside one part of the path. */
    const lefts = (locator, texts) => locator.evaluate((el, wanted) => wanted.map((t) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const i = n.data.indexOf(t);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + t.length);
        return range.getBoundingClientRect().x;
      }
      throw new Error(`no ${t}`);
    }), texts);
    const inOrder = async (locator, texts) => { const x = await lefts(locator, texts); assert.deepEqual(x, [...x].sort((a, b) => a - b), texts.join(" ")); };
    const hebrew = ex("path-hebrew");
    const tip = hebrew.locator(".dodd-tip");
    await inOrder(hebrew.locator("[data-part=text]"), ["…", "ראשון", "שני", "report"]);
    await hebrew.getByRole("button").hover();
    await tip.waitFor();
    await inOrder(tip, ["srv", "atlas", "ראשון", "שני", "report"]);
    assert.equal(await tip.textContent(), "/srv/atlas/ראשון/שני/report.md");
    await ex("path-hebrew-long").locator("[data-part=head]").waitFor();
    assert.equal(await ex("path-hebrew-long").locator("[data-part=tail]").count(), 0, "one piece, cut at its edge");

    const disguised = ex("path-disguised").getByRole("button", { name: "/srv/atlas/projects/in/report[U+202E]md.exe", exact: true });
    assert.equal(await disguised.locator("[data-part=text]").textContent(), "…/projects/in/report[U+202E]md.exe");
    await disguised.click();
    const broken = ex("path-line-break").getByRole("button");
    assert.equal(await broken.locator("[data-part=text]").textContent(), "…/projects/in/two[U+000A]lines.md");
    assert.equal((await box(broken.locator("[data-part=text]"))).height, (await box(disguised.locator("[data-part=text]"))).height);
    await broken.click();
    await eventually(async () => assert.deepEqual(await copied(), ["/srv/atlas/projects/in/report\u202emd.exe", "/srv/atlas/projects/in/two\nlines.md"]));
    assert.equal(await ex("path-blank").textContent(), "No path");
    assert.equal(await ex("path-blank").getByRole("button").count(), 0);
  }, { cases: true });

  check("is named by the full path, shows it on hover and focus, and copies it on click, Enter and Space", async ({ page, ex, copied }) => {
    const example = ex("path", "file");
    const path = example.getByRole("button", { name: FILE, exact: true });
    const tip = example.locator(".dodd-tip");
    assert.equal(await example.locator("[data-part=text]").textContent(), "…/projects/atlas/project.yaml");
    await path.scrollIntoViewIfNeeded();
    const before = await box(path);
    await path.hover();
    assert.ok(await tip.isVisible());
    assert.equal(await tip.textContent(), FILE);
    await becomes(path, "backgroundColor", rgb("hover"));
    assert.equal(await style(example.locator("[data-part=icon]"), "opacity"), "1");
    assert.deepEqual(await box(path), before, "hover moves nothing");
    await path.click();
    await said(example, "Copied");
    await page.mouse.move(1, 1);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await tip.isVisible(), "keyboard focus shows the tooltip");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await eventually(async () => assert.deepEqual(await copied(), [FILE, FILE, FILE]));
  });

  check("a failed copy is said; a missing file is said in its name; without copy it is text with a tooltip", async ({ page, ex }) => {
    const refused = ex("path", "clipboard-refused");
    await refused.getByRole("button").click();
    await said(refused, "Copy failed");
    await ex("path", "missing").getByRole("button", { name: "~/work/atlas-studio/content/projects/atlas/old-notes.md Missing", exact: true }).waitFor();
    const text = ex("path", "without-copy");
    assert.equal(await text.getByRole("button").count(), 0);
    await ex("path", "root").getByRole("button").focus();
    await page.keyboard.press("Tab");
    assert.ok(await text.locator(".dodd-tip").isVisible());
  });

  for (const view of ["desktop", "phone"]) {
    check(`a long name in a narrow place is cut in its middle, on one line (${view})`, async ({ ex }) => {
      for (const component of ["path", "plain"]) {
        const example = ex(component, component === "path" ? "long-name" : "path-long-name");
        const part = (name) => example.locator(`[data-part=${name}]`);
        const cut = (name) => part(name).evaluate((el) => el.scrollWidth > el.clientWidth);
        assert.deepEqual([await cut("lead"), await cut("head")], [false, true]);
        assert.equal(await part("tail").textContent(), "n-final.md");
        const [outer, tail] = [await box(part("control")), await box(part("tail"))];
        assert.ok(outer.width <= 280 && tail.x + tail.width <= outer.x + outer.width, "the end of the name is inside");
      }
    }, { view });
  }

  for (const view of ["desktop", "phone"]) {
    check(`keeps its width and height while it says what happened (${view})`, async ({ page, ex }) => {
      await page.clock.install();
      await page.clock.pauseAt(Date.now() + 60_000);
      const boxes = async (example) => Promise.all([example.locator(".dodd-path"), example.locator("[data-part=control]")].map(async (l) => { const b = await box(l); return [b.width, b.height]; }));
      for (const [name, result, shown] of [["file", "copied", 2000], ["clipboard-refused", "failed", 5000]]) {
        const example = ex("path", name);
        const before = await boxes(example);
        await example.getByRole("button").click();
        await example.locator(`[data-result=${result}]`).waitFor();
        assert.deepEqual(await boxes(example), before, `while it says ${result}`);
        await page.clock.runFor(shown);
        await example.locator("[data-result]").waitFor({ state: "detached" });
        assert.deepEqual(await boxes(example), before, `after ${result}`);
      }
      const [idle, ...said] = await Promise.all(["file", "copied", "copy-failed"].map((name) => boxes(ex("plain", `path-${name}`))));
      assert.deepEqual(said, [idle, idle], "the plain form");
    }, { view });
  }

  check("the plain form shows the full path on hover and focus without a script", async ({ page, ex }) => {
    const example = ex("plain", "path-file");
    const tip = example.locator(".dodd-tip");
    assert.ok(!(await tip.isVisible()));
    await example.getByRole("button", { name: FILE, exact: true }).hover();
    assert.ok(await tip.isVisible());
    await page.mouse.move(1, 1);
    await tip.waitFor({ state: "hidden" });
    await ex("plain", "text-link-long-text").getByRole("link").focus();
    await page.keyboard.press("Tab");
    assert.ok(await tip.isVisible());
  });
});

describe("Menu held by its host", { concurrency: true }, () => {
  check("closing it or removing the focused item never loses focus", async ({ page, ex, host }) => {
    const menu = ex("menu");
    const [button, list] = [menu.getByRole("button"), menu.getByRole("menu")];
    const item = (name) => menu.getByRole("menuitem", { name, exact: true });
    const open = async () => { await button.focus(); await page.keyboard.press("ArrowDown"); await item("Task settings").waitFor(); };
    await open();
    await host("menuOpen", false);
    await list.waitFor({ state: "detached" });
    assert.ok(await focused(button), "closed by the host");

    await open();
    await page.keyboard.press("ArrowDown");
    await host("menuItems", ["settings", "trash"]);
    await item("Copy link").waitFor({ state: "detached" });
    assert.ok(await focused(item("Move to trash")), "the next item");
    await page.keyboard.press("ArrowUp");
    assert.ok(await focused(item("Task settings")), "arrows go on from there");
    await page.keyboard.press("End");
    await host("menuItems", ["settings"]);
    await item("Move to trash").waitFor({ state: "detached" });
    assert.ok(await focused(item("Task settings")), "the last one left");
    await host("menuItems", []);
    await item("Task settings").waitFor({ state: "detached" });
    assert.ok(await focused(button), "none left");
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    assert.ok(await focused(button));

    // The button's tooltip gives way to the menu, also with the pointer on the button, so one Escape closes the menu.
    await button.hover();
    await menu.locator(".dodd-tip").waitFor();
    await page.keyboard.press("ArrowDown");
    await list.waitFor();
    await menu.locator(".dodd-tip").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });

    // Focus that is elsewhere stays there when the host closes the menu.
    await host("menuItems", ["settings"]);
    await open();
    const other = ex("panel").getByRole("button");
    await other.focus();
    await host("menuOpen", false);
    await list.waitFor({ state: "detached" });
    assert.ok(await focused(other));
  }, { cases: true });
});

describe("Menu", { concurrency: true }, () => {
  const parts = (example) => ({
    button: example.getByRole("button", { name: "More actions", exact: true }),
    list: example.getByRole("menu", { name: "More actions" }),
    item: (name) => example.getByRole("menuitem", { name, exact: true }),
  });

  check("arrow keys, Home, End, Enter, Escape and Tab; focus returns to the button", async ({ page, ex, events }) => {
    const { button, list, item } = parts(ex("menu", "closed"));
    const at = async (name) => assert.ok(await focused(item(name)), `focus is not on ${name}`);
    await button.focus();
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    await page.keyboard.press("Enter");
    await at("Task settings");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("ArrowDown");
    await at("Copy link");
    await page.keyboard.press("End");
    await at("Move to trash");
    await page.keyboard.press("ArrowDown");
    await at("Task settings");
    await page.keyboard.press("ArrowUp");
    await at("Move to trash");
    await page.keyboard.press("Home");
    await at("Task settings");
    await watchEscape(page);
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    assert.ok(await focused(button));
    await eventually(async () => assert.deepEqual(await events(), ["escape handled"]));
    await page.keyboard.press("ArrowUp");
    await at("Move to trash");
    await page.keyboard.press("Enter");
    await list.waitFor({ state: "detached" });
    assert.ok(await focused(button));
    assert.deepEqual(await events(), ["escape handled", "trash"]);
    await page.keyboard.press("ArrowDown");
    await at("Task settings");
    await page.keyboard.press("Tab");
    await list.waitFor({ state: "detached" });
    assert.ok(await focused(ex("menu", "open").getByRole("button", { name: "Task actions" })), "Tab goes on to the next control");
  });

  check("a press outside closes it; the pointer marks one item; one tone is destructive", async ({ page, ex, events }) => {
    const { button, list, item } = parts(ex("menu", "closed"));
    await button.click();
    await item("Copy link").hover();
    assert.ok(await focused(item("Copy link")));
    assert.equal(await style(item("Copy link"), "backgroundColor"), rgb("selected"));
    assert.equal(await style(item("Task settings"), "backgroundColor"), "rgba(0, 0, 0, 0)");
    assert.equal(await style(item("Move to trash"), "color"), rgb("coral"));
    await inWindow(page, list);
    await page.locator("main > h1").click();
    await list.waitFor({ state: "detached" });
    await button.click();
    await button.click();
    await list.waitFor({ state: "detached" });
    await button.click();
    await item("Copy link").click();
    assert.deepEqual(await events(), ["link"]);
    assert.equal(await ex("menu", "open").getByRole("menu").count(), 0, "the menu that was open at first closed too");
  });

  check("a press far from an open menu reaches what it was aimed at", async ({ page, ex, events }) => {
    const { button, list } = parts(ex("menu", "closed"));
    await button.click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await ex("button", "primary-idle").getByRole("button").click();
    await list.waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["primary"]);
    assert.equal(await page.evaluate(() => scrollY), 0);
  });
});

describe("Inline confirm", { concurrency: true }, () => {
  check("focus goes to Cancel, Escape cancels, focus returns, and the page around it does not see the Escape", async ({ page, ex, events }) => {
    const example = ex("inline-confirm", "idle");
    const trigger = example.getByRole("button", { name: "Run now" });
    await watchEscape(page);
    await page.evaluate(() => document.addEventListener("keydown", (e) => { if (e.key === "Escape") globalThis.doddEvents.push("page escape"); }));
    await trigger.focus();
    await page.keyboard.press("Enter");
    await example.getByRole("group", { name: "Run now? This spends Claude tokens." }).waitFor();
    assert.ok(await focused(example.getByRole("button", { name: "Cancel" })));
    await page.keyboard.press("Escape");
    await trigger.waitFor();
    assert.ok(await focused(trigger));
    // It is written down a moment later (watchEscape), so wait for it before the next key.
    await eventually(async () => assert.deepEqual(await events(), ["ATLAS opens", "ATLAS closes", "escape handled"]));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter"); // Cancel has focus: a repeated Enter is safe
    await trigger.waitFor();
    assert.ok(await focused(trigger));
    assert.deepEqual(await events(), ["ATLAS opens", "ATLAS closes", "escape handled", "ATLAS opens", "ATLAS closes"]);
  });

  check("confirming runs once, busy takes focus and refuses keys, and focus comes back when it ends", async ({ page, ex, events }) => {
    const example = ex("inline-confirm", "idle");
    await example.getByRole("button", { name: "Run now" }).click();
    // Two presses in one task, before the page can change.
    await example.getByRole("button", { name: "Run", exact: true }).evaluate((el) => { el.click(); el.click(); });
    const busy = example.getByRole("status");
    await busy.getByText("Starting…").waitFor();
    assert.ok(await focused(busy));
    assert.equal(await example.getByRole("button").count(), 0);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    assert.deepEqual(await events(), ["ATLAS opens", "confirm ATLAS", "ATLAS closes"]);
    await page.evaluate(() => globalThis.doddDone());
    await example.getByRole("button", { name: "Run now" }).waitFor();
    assert.ok(await focused(example.getByRole("button", { name: "Run now" })));
  });

  check("opened by the host from a menu, focus goes back to the menu's button", async ({ page, ex, events }) => {
    const example = ex("inline-confirm", "opened-from-a-menu");
    const more = example.getByRole("button", { name: "More actions" });
    await more.click();
    await example.getByRole("menuitem", { name: "Move to trash" }).click();
    const cancel = example.getByRole("button", { name: "Cancel" });
    await cancel.waitFor();
    assert.ok(await focused(cancel));
    await page.keyboard.press("Escape");
    await cancel.waitFor({ state: "detached" });
    assert.ok(await focused(more));
    await more.click();
    await example.getByRole("menuitem", { name: "Move to trash" }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await cancel.waitFor({ state: "detached" });
    assert.ok(await focused(more));
    assert.deepEqual(await events(), ["trash"]);
  });

  check("opened by the host while somebody types: the next Space and Enter answer nothing, and Escape gives the field back", async ({ page, ex, events }) => {
    const example = ex("inline-confirm", "opened-while-somebody-types");
    const field = example.getByRole("textbox", { name: "Comment on ATLAS-142" });
    const question = example.getByRole("group", { name: /^Move to trash/ });
    await field.focus();
    await page.keyboard.type("Half a");
    await page.evaluate(() => globalThis.doddAsk());
    await question.waitFor();
    assert.ok(await focused(question), "the question itself, neither of its buttons");
    await page.keyboard.press("Space");
    await page.keyboard.press("Enter");
    assert.deepEqual([await question.count(), await events()], [1, []]);
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    assert.ok(await focused(field));
    assert.equal(await field.inputValue(), "Half a");
    // After a press on its own button it is Cancel, as ever.
    await example.getByRole("button", { name: "Delete" }).click();
    await question.waitFor();
    assert.ok(await focused(question.getByRole("button", { name: "Cancel" })));
  });

  check("a question drawn open takes no focus, and leaves focus that is elsewhere alone", async ({ page, ex }) => {
    assert.ok(await page.evaluate(() => document.activeElement === document.body));
    const idle = ex("inline-confirm", "idle");
    await idle.getByRole("button", { name: "Run now" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await idle.getByRole("status").waitFor();
    assert.ok(await focused(idle.getByRole("status")));
    const elsewhere = ex("button", "primary-idle").getByRole("button");
    await elsewhere.focus();
    await page.evaluate(() => globalThis.doddDone());
    await idle.getByRole("button", { name: "Run now" }).waitFor();
    assert.ok(await focused(elsewhere), "the end of the work takes no focus back");
    const destructive = ex("inline-confirm", "destructive");
    const [no, yes] = [destructive.getByRole("button", { name: "Cancel" }), destructive.getByRole("button", { name: "Confirm" })];
    assert.ok((await box(no)).x < (await box(yes)).x);
    assert.equal(await style(yes, "borderTopColor"), rgb("coral"));
    assert.equal(await style(yes, "backgroundColor"), rgb("raised"));
    await yes.hover();
    await becomes(yes, "backgroundColor", rgb("selected"), "the destructive action under the pointer");
    await no.focus();
    await page.keyboard.press("Escape");
    await destructive.getByRole("button", { name: "Delete" }).waitFor();
    assert.ok(await focused(destructive.getByRole("button", { name: "Delete" })));
  });
});

describe("Inline confirm under a fast hand", { concurrency: true }, () => {
  for (const tone of ["plain", "cost", "destructive"]) for (const width of [1920, 360]) for (const press of ["click", "tap"]) {
    check(`a double-${press} on the trigger never confirms (${tone}, ${width}px)`, async ({ page, ex, events }) => {
      const example = ex(`ask-${tone}`);
      const trigger = example.locator("[data-state=idle] > .dodd-button > button");
      const confirm = example.locator("[data-part=confirm] button");
      const cancel = example.locator("[data-part=cancel] button");
      const confirmed = async () => (await events()).filter((e) => e !== "landed");
      // Which presses come down on Confirm, so that a changed layout cannot make this test pass for nothing, and when each came.
      await page.evaluate(() => {
        globalThis.doddPresses = [];
        document.addEventListener("click", (e) => {
          if (e.target.closest("[data-part=confirm]")) globalThis.doddEvents.push("landed");
          if (e.detail) globalThis.doddPresses.push(e.timeStamp);
        }, true);
      });
      const settle = () => page.waitForTimeout(600);
      const once = (x, y) => (press === "click" ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
      const back = async () => {
        if (await cancel.isVisible()) await cancel.press("Enter");
        await trigger.waitFor();
        await settle();
      };
      /** Two presses within the half second. On a busy machine they can come later, and are then two presses that were meant: undo them and try again. */
      const twice = async (presses) => {
        for (let tries = 0; tries < 6; tries++) {
          const before = await events();
          await page.evaluate(() => { globalThis.doddPresses = []; });
          await presses();
          const at = await page.evaluate(() => globalThis.doddPresses);
          if (at.length < 2 || at[1] - at[0] < 500) return;
          await back();
          await page.evaluate((e) => { globalThis.doddEvents = e; }, before);
        }
        assert.fail("this machine never pressed twice within half a second");
      };
      const b = await box(trigger);
      for (const part of [0.03, 0.2, 0.4, 0.6, 0.8, 0.97]) {
        const [x, y] = [b.x + b.width * part, b.y + b.height / 2];
        await twice(async () => {
          if (press === "click") return page.mouse.dblclick(x, y);
          await once(x, y);
          await once(x, y);
        });
        if (await cancel.isVisible()) assert.ok(!(await focused(confirm)), "focus is not left on the risky choice");
        await back();
      }
      // The second press right on Confirm, wherever the layout puts it.
      await trigger.press("Enter");
      const c = await box(confirm);
      await back();
      await twice(async () => {
        await once(b.x + b.width / 2, b.y + b.height / 2);
        await once(c.x + 5, c.y + 5);
      });
      assert.ok((await events()).includes("landed"));
      assert.deepEqual(await confirmed(), []);
      // Later by pointer, and by keyboard at any time, it works.
      await settle();
      await once(c.x + 5, c.y + 5);
      await trigger.focus();
      await page.keyboard.press("Enter");
      await confirm.press("Enter");
      assert.deepEqual(await confirmed(), [`confirm ${tone}`, `confirm ${tone}`]);
    }, { cases: true, viewport: { width, height: 900 }, hasTouch: press === "tap" });
  }

  check("the half second runs from the question, not from the last refused press", async ({ page, ex, events }) => {
    const example = ex("ask-cost");
    // Presses with a time of their own, so that a slow machine cannot change the result.
    const bounds = await example.locator("[data-state=idle] > .dodd-button > button").evaluate(async (trigger) => {
      const before = performance.now();
      const root = trigger.closest(".dodd-confirm");
      trigger.click();
      while (!root.querySelector("[data-part=confirm] button")) await new Promise((done) => { requestAnimationFrame(done); });
      return { before, after: performance.now() };
    });
    const pressAt = (time) => example.locator("[data-part=confirm] button").evaluate((el, at) => {
      const e = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 });
      Object.defineProperty(e, "timeStamp", { value: at });
      el.dispatchEvent(e);
    }, time);
    for (const early of [150, 300, 499]) await pressAt(bounds.before + early);
    assert.deepEqual(await events(), [], "too soon");
    assert.ok(await focused(example.getByRole("button", { name: "Cancel" })), "a refused press leaves focus on the safe choice");
    await pressAt(bounds.after + 500);
    await eventually(async () => assert.deepEqual(await events(), ["confirm cost"]));
  }, { cases: true });

  check("one confirm for several rows, keyed by the record, asks about the next row at once", async ({ ex, host, events }) => {
    const confirm = ex("record-keyed").getByRole("button", { name: "Delete" });
    await host("recordKeyed", "A");
    await confirm.waitFor();
    await host("recordKeyed", "B");
    // The question about A says that it went away, and the one about B stays.
    await eventually(async () => assert.deepEqual(await events(), ["A closes"]));
    await confirm.press("Enter");
    await eventually(async () => assert.deepEqual(await events(), ["A closes", "delete B", "B closes"]));
  }, { cases: true });

  for (const [name, action] of [["record", "record"], ["record-controlled", "recordControlled"]]) {
    check(`an open question closes when its record changes (${name})`, async ({ page, ex, host, events }) => {
      const [trigger, confirm] = [ex(name).getByRole("button", { name: "Remove" }), ex(name).getByRole("button", { name: "Delete" })];
      await trigger.focus();
      await page.keyboard.press("Enter");
      await confirm.waitFor();
      await host(action, { record: "B" });
      await trigger.waitFor();
      assert.equal(await confirm.count(), 0);
      assert.ok(await focused(trigger));
      await page.keyboard.press("Enter");
      await confirm.press("Enter");
      await trigger.waitFor();
      assert.deepEqual(await events(), ["A opens", "B closes", "B opens", "delete B", "B closes"]);
      if (action !== "recordControlled") return;
      // A host that asks about another record in one step gets its question.
      await host(action, { record: "C", open: true });
      await confirm.waitFor();
    }, { cases: true });
  }
});

describe("Inline confirm and a host that is slow to close it", { concurrency: true }, () => {
  check("the question of record A is gone for record B, whatever the host says", async ({ ex, host, events }) => {
    const confirm = ex("record-kept-open").getByRole("button", { name: "Delete" });
    await host("recordKeptOpen", { record: "A", open: true });
    await confirm.waitFor();
    await host("recordKeptOpen", { record: "B" });
    await confirm.waitFor({ state: "detached" });
    assert.deepEqual(await events(), ["B closes"]);
    await host("recordKeptOpen", { record: "B", open: false });
    await host("recordKeptOpen", { record: "B", open: true });
    await confirm.waitFor();
  }, { cases: true });
});

describe("the whole page", { concurrency: true }, () => {
  check("axe finds no WCAG A or AA problem", async ({ page }) => {
    await page.evaluate(axe.source);
    const { violations } = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }));
    assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`), []);
  }, { reducedMotion: "reduce", whole: true });
  check("phone, 360px: 44px targets, nothing cut, nothing wider than the screen", async ({ page }) => {
    // The title of a row or a board's card is a stretched link: its target is the card, which 24-ui-rows and 34-ui-board measure. The checkboxes of a document are drawings: they are disabled.
    await expectTargets(page, { min: 44, allow: ":is(.dodd-row, .dodd-board) a[data-part=title], .dodd-document li input" });
    await expectNotClipped(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }, { view: "phone", whole: true });
  check("desktop: nothing cut", async ({ page }) => { await expectNotClipped(page); }, { whole: true });
});
