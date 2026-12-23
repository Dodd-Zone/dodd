// The reading components of @dodd/ui in a real browser: what a document asks other websites for, scrolling, copying, narrow places.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("document", "code-block", "picture-from-another-website");

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="40"><rect width="4000" height="40"/></svg>';
const LARGE = `:root { ${Object.entries(cssVariables).filter(([name]) => /^--dodd-type-.*-(size|line)$/.test(name)).map(([name, value]) => `${name}: ${parseFloat(value) * 2}px;`).join(" ")} }`;

/** Opens the page again with the other websites in the test's hands; returns what they are asked for. `answers` says how each path ends. */
async function websites(page, answers = {}) {
  const asked = [];
  await page.route(/^https?:\/\/[^/]*\.example\.(?:com|org)\//, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    asked.push(pathname + search);
    const answer = answers[pathname] ?? "picture";
    if (answer === "never") return;
    if (typeof answer === "object") await answer.go;
    // Not a picture: the browser reports the same error as for one that is gone, but nothing on its console.
    await route.fulfill(answer === "broken" ? { contentType: "image/png", body: "x" } : { contentType: "image/svg+xml", body: PICTURE });
  });
  await page.reload();
  await page.locator("main").waitFor();
  return asked;
}

describe("Reading", { concurrency: true }, () => {
  check("pictures: opening a page with documents asks no other website, and those of this host are drawn", async ({ page, ex, plain }) => {
    const asked = await websites(page);
    const doc = ex("document", "pictures-from-other-websites");
    assert.equal(await doc.locator(".dodd-picture").count(), 5);
    // The pictures of this host come after the others in the text: once they are drawn, the browser has asked for all it will ask for.
    await page.waitForFunction((e) => ["Own", "Built in"].every((alt) => e.querySelector(`img[alt="${alt}"]`)?.complete), await doc.elementHandle());
    await page.waitForLoadState("load");
    assert.deepEqual(asked, []);
    assert.equal(await doc.getByRole("img", { name: "Own" }).getAttribute("src"), "https://examples.test/own.png", "only the browser knows its own host");
    assert.equal(await doc.getByRole("img", { name: "Beside the document" }).getAttribute("src"), "own.png?a=1&b=2");
    assert.equal(await doc.getByRole("img", { name: "Beside the document" }).getAttribute("srcset"), null, "a second address on another website stays held");
    assert.ok(await doc.getByRole("img", { name: "Built in" }).evaluate((e) => e.complete && e.naturalWidth > 0));
    // Without a script nothing is asked either.
    assert.equal(await plain("document", "pictures-from-other-websites").locator("img[src*=example\\.com], img[src*=example\\.org]").count(), 0);
  });

  check("comments and texts that look like tags: no handler runs and no website is asked, in React and in the plain form", async ({ page, events }) => {
    await page.evaluate(() => { location.hash = "cases"; });
    const asked = await websites(page);
    for (const name of ["lookalikes", "lookalikes-plain", "lookalikes-after-picture"]) {
      const it = page.locator(`[data-case=${name}]`);
      assert.equal(await it.locator(".dodd-document").count(), 23, name);
      assert.equal(await it.locator("pre[onfocus], table[onfocus], img[src*=example], img[srcset*=\"2x\"]").count(), 0, name);
      // As if the reader went through the page: whatever can take the focus gets it.
      await it.locator("*").evaluateAll((all) => { for (const e of all) e.focus?.(); });
    }
    // One picture that is asked for on purpose: the answers would show before it does.
    await page.evaluate(() => new Promise((done) => { const img = new Image(); img.onload = done; img.src = "https://last.example.com/last.png"; }));
    assert.deepEqual([asked, await events()], [["/last.png"], []]);
  });

  check("pictures: a press loads that one, says so while it waits, and gives it the focus", async ({ page, ex }) => {
    let go;
    const asked = await websites(page, { "/retry.png": { go: new Promise((r) => { go = r; }) } });
    const doc = ex("document", "pictures-from-other-websites");
    const holder = doc.locator(".dodd-picture[data-place=box]", { hasText: "Retry delay chart" });
    assert.match(await holder.innerText(), /From charts\.example\.com/);
    const button = holder.getByRole("button", { name: "Load picture: Retry delay chart from charts.example.com", exact: true });
    await button.focus();
    const request = page.waitForRequest(/retry\.png/);
    await page.keyboard.press("Enter");
    const busy = holder.getByRole("button", { name: "Loading picture…", exact: true });
    await busy.waitFor();
    assert.deepEqual([await busy.getAttribute("aria-busy"), await holder.getByRole("status").textContent(), await focused(busy)], ["true", "Loading picture…", true]);
    assert.equal(await holder.locator("[data-part=busy]").evaluate((e) => getComputedStyle(e).visibility), "visible", "in words, not only by the cursor");
    await page.keyboard.press("Enter");
    assert.equal((await request).headers().referer, undefined, "the website does not learn which page shows it");
    go();
    const image = doc.getByRole("img", { name: "Retry delay chart" });
    await image.waitFor();
    assert.deepEqual(asked, ["/retry.png"], "once, and no other one");
    assert.deepEqual([await focused(image), await image.getAttribute("title")], [true, "December"]);
    const [shown, room] = [await box(image), await box(doc.locator("[data-part=text]"))];
    assert.ok(shown.width > 0 && shown.right <= room.right + 0.5, JSON.stringify([shown, room]));
  });

  check("pictures: in a line the button is small and named; beside a link it is not inside it, and the link keeps a name", async ({ page, ex }) => {
    const asked = await websites(page);
    const doc = ex("document", "pictures-from-other-websites");
    const line = doc.getByRole("button", { name: "Load picture: build badge from badges.example.org", exact: true });
    assert.ok((await box(line)).height <= 26);
    const [words, button] = [await box(doc.getByText("The worker status is")), await box(line)];
    assert.ok(button.y >= words.y - 4 && button.bottom <= words.bottom + 4, "it stands in the line");
    const link = doc.getByRole("link", { name: "CI state", exact: true });
    assert.deepEqual([await link.count(), await doc.locator("a button").count()], [1, 0]);
    await doc.getByRole("link", { name: "Docs", exact: true }).waitFor();
    await doc.getByRole("button", { name: "Load picture from badges.example.org", exact: true }).first().click();
    await doc.getByRole("img", { name: "CI state" }).waitFor();
    assert.deepEqual([asked, await page.evaluate(() => location.hash)], [["/build.svg?of=ci"], ""]);
  });

  check("pictures: one that fails says so in words, keeps the focus and can be tried again; one that never answers fails too", async ({ page, ex }) => {
    const answers = { "/gone.png": "broken" };
    const asked = await websites(page, answers);
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000); // stands still, so a slow machine can't change what is seen
    const holder = ex("document", "pictures-from-other-websites").locator(".dodd-picture", { hasText: "charts.example.com" }).last();
    await holder.getByRole("button", { name: "Load picture from charts.example.com", exact: true }).focus();
    await page.keyboard.press("Enter");
    const again = holder.getByRole("button", { name: "Try again: picture from charts.example.com", exact: true });
    await again.waitFor();
    assert.deepEqual([await holder.getByRole("status").textContent(), await focused(again)], ["Couldn't load the picture", true]);
    assert.equal(await style(holder.locator("[data-part=state]"), "color"), rgb("coral"));
    assert.deepEqual([await holder.locator("[data-part=state] svg").count(), await holder.locator("[data-part=site]").isVisible()], [1, false], "by a drawing too, in the place of the website");
    answers["/gone.png"] = "never";
    await page.keyboard.press("Enter");
    await holder.getByRole("button", { name: "Loading picture…" }).waitFor();
    await page.clock.runFor(29_000);
    assert.equal(await holder.getAttribute("data-state"), "loading");
    await page.clock.runFor(1_100);
    await again.waitFor();
    answers["/gone.png"] = "picture";
    await page.keyboard.press("Enter");
    const image = ex("document", "pictures-from-other-websites").getByRole("img", { name: "Picture from charts.example.com" });
    await image.waitFor();
    assert.deepEqual([asked, await focused(image)], [["/gone.png", "/gone.png", "/gone.png"], true]);
  });

  check("pictures: a loaded one stays when the page draws itself again, and goes with its document", async ({ page, ex }) => {
    const asked = await websites(page);
    const live = ex("document", "live");
    const press = (name) => live.getByRole("button", { name }).click();
    await press(/^Load picture/);
    await live.getByRole("img", { name: "Retry delay chart" }).waitFor();
    await press("Draw again");
    await live.getByText("Drawn 2").waitFor();
    assert.equal(await live.getByRole("img", { name: "Retry delay chart" }).count(), 1);
    await press("Another document");
    await live.getByText("Another text.").waitFor();
    await press("Another document");
    await live.getByRole("button", { name: /^Load picture/ }).waitFor();
    assert.deepEqual(asked, ["/retry.png"], "a document opened again asks again");
  });

  check("document: reading width, the sheet's type, and details that fold without a script", async ({ ex, plain }) => {
    const doc = ex("document", "with-details-and-its-source").locator(".dodd-document");
    assert.equal((await box(doc)).width, 760);
    const read = async (selector, ...props) => Promise.all(props.map((p) => style(doc.locator(selector).first(), p)));
    assert.deepEqual(await read("h1", "fontSize", "lineHeight", "color"), ["20px", "28px", rgb("text")]);
    assert.deepEqual(await read("[data-part=text] p", "fontSize", "lineHeight", "color"), ["14px", "21px", rgb("text-secondary")]);
    assert.deepEqual(await read("th", "backgroundColor", "fontSize"), [rgb("sidebar"), "12px"]);
    assert.deepEqual(await read("pre", "backgroundColor", "lineHeight"), [rgb("sidebar"), "24px"]);
    assert.ok(near((await box(doc.locator("summary"))).height, 40, 2) && near((await box(doc.locator("tbody tr").first())).height, 36, 2));
    assert.ok(near((await box(doc.locator("table"))).width, 758), "a table fills the text");
    await doc.getByRole("link", { name: "content/missions/2026-12-17-atlas/README.md" }).waitFor();
    const fold = plain("document", "with-details-and-its-source");
    assert.equal(await fold.getByText("ATLAS", { exact: true }).isVisible(), false);
    await fold.getByText("Details", { exact: true }).click();
    await fold.getByText("ATLAS", { exact: true }).waitFor();
  });

  for (const view of ["desktop", "phone"]) {
    check(`${view}: text after placeholders is what was written, and its table scrolls in its own box`, async ({ page, ex, plain }) => {
      for (const it of [ex, plain].map((find) => find("document", "text-after-placeholders"))) {
        assert.equal(await it.locator(".dodd-picture").count(), 6);
        await it.getByText('Move the src folder, then set src="a.png" and src = b. See the src folder.', { exact: true }).waitFor();
        assert.equal(await it.getByRole("link", { name: "the src folder" }).getAttribute("href"), "/x/src/y?src=1");
        assert.ok((await it.locator("pre").textContent()).startsWith("cp -r src/ background/ && ls poster "));
        const table = it.locator("[data-part=table]", { has: page.locator("table") });
        assert.equal(await table.count(), 1);
        if (view === "phone") assert.ok(await table.evaluate((e) => e.scrollWidth > e.clientWidth));
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    }, { view });
  }

  check("document: right-to-left text starts at the right", async ({ ex }) => {
    const doc = ex("document", "right-to-left").locator("[data-part=text]");
    const [text, room] = await doc.locator("p").evaluate((p) => { const r = document.createRange(); r.selectNodeContents(p); return [r.getBoundingClientRect().right, p.getBoundingClientRect().right]; });
    assert.ok(near(text, room, 2), JSON.stringify([text, room]));
    assert.equal(await style(doc.locator("ul"), "direction"), "rtl", "its bullets stand at the right too");
    assert.deepEqual([await style(doc.getByRole("checkbox"), "marginLeft"), await style(doc.getByRole("checkbox"), "marginRight")], ["4px", "0px"], "the gap of a box is on the side of its text");
    assert.equal(await style(ex("document", "with-details-and-its-source").locator("ul"), "direction"), "ltr");
  });

  check("document: code and tables have a name, headings go below the title of the page, and a box in a list has no bullet", async ({ page, ex }) => {
    const doc = ex("document", "every-kind-of-block");
    assert.deepEqual([await doc.getByRole("group", { name: "Code" }).count(), await doc.getByRole("group", { name: "Table" }).count()], [1, 1]);
    const marks = (words) => style(doc.getByRole("listitem").filter({ hasText: words }), "listStyleType");
    assert.deepEqual([await marks("Written"), await marks("With space around it"), await marks("Not a box")], ["none", "none", "disc"]);
    const below = ex("document", "below-the-title-of-a-page");
    // Asked of the browser itself, which is what a screen reader gets: Playwright goes by the tag alone.
    const cdp = await page.context().newCDPSession(page);
    const { result } = await cdp.send("Runtime.evaluate", { expression: `document.querySelector('[data-component="document"] [data-example="below-the-title-of-a-page"]')` });
    const { nodes } = await cdp.send("Accessibility.queryAXTree", { objectId: result.objectId, role: "heading" });
    assert.deepEqual(nodes.map((n) => [n.name.value, n.properties.find((p) => p.name === "level").value.value]), [["Retry policy", 2], ["Limits", 3]]);
    assert.equal(await style(below.locator("h1"), "fontSize"), "20px");
  });

  check("pictures: what is announced is there from the start, and the edge of the button can be seen", async ({ ex }) => {
    const luminance = (color) => { const [r, g, b] = color.match(/\d+/g).map((n) => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (const name of ["not-loaded", "in-a-line"]) {
      const it = ex("picture-from-another-website", name);
      const said = it.locator("[data-part=state]");
      assert.deepEqual([await style(said, "display") === "none", await style(said, "visibility"), (await box(said)).width], [false, "visible", 1], name);
      const ground = name === "not-loaded" ? await style(it.locator(".dodd-picture"), "backgroundColor") : rgb("canvas");
      const [edge, under] = [luminance(await style(it.getByRole("button"), "borderTopColor")), luminance(ground)];
      assert.ok((edge + 0.05) / (under + 0.05) >= 3, `${name}: ${(edge + 0.05) / (under + 0.05)}`);
    }
  });

  check("code block: one that is cut at a set height can be reached and scrolled with the keyboard", async ({ page, ex }) => {
    const code = ex("code-block", "cut-at-a-set-height").getByRole("group", { name: "cut.txt" });
    assert.deepEqual(await code.evaluate((e) => [e.scrollWidth > e.clientWidth, e.scrollHeight > e.clientHeight, e.getAttribute("tabindex")]), [false, true, "0"]);
    await code.focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction((e) => e.scrollTop > 0, await code.elementHandle());
    assert.equal(await ex("code-block", "without-numbers").getByRole("group").getAttribute("tabindex"), null);
  });

  for (const [what, options, css] of [["1920px", {}, ""], ["1024px", { viewport: { width: 1024, height: 900 } }, ""], ["390px", { view: "phone", viewport: { width: 390, height: 844 } }, ""], ["360px", { view: "phone" }, ""], ["360px and text of twice the size", { view: "phone" }, LARGE]]) {
    check(`${what}: code and tables scroll inside themselves, with the keyboard too; the page never does`, async ({ page, ex }) => {
      if (css) await page.addStyleTag({ content: css });
      await page.locator("[data-component=document] details").evaluateAll((folds) => { for (const fold of folds) fold.open = true; });
      const { wrong, stops } = await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const wrong = [];
        const stops = [];
        const scroller = "pre, [data-part='table']";
        for (const root of document.querySelectorAll("[data-component=document] .dodd-document, [data-component=code-block] .dodd-code, [data-component=picture-from-another-website] .dodd-picture")) {
          const r = root.getBoundingClientRect();
          const name = root.closest("[data-example]").dataset.example;
          if (r.right > innerWidth + 0.5) wrong.push(`${name}: wider than the window`);
          for (const e of root.querySelectorAll("*")) {
            const b = e.getBoundingClientRect();
            if (!b.width || e.closest("[popover], svg") || e.parentElement.closest(scroller)) continue;
            if (b.right > r.right + 0.5 || b.x < r.x - 0.5) wrong.push(`${name}: ${e.outerHTML.slice(0, 90)} sticks out`);
          }
          for (const e of root.querySelectorAll(scroller)) {
            const scrolls = e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight;
            if (scrolls !== (e.tabIndex === 0 && e.hasAttribute("tabindex"))) wrong.push(`${name}: scrolls ${scrolls}, tabindex ${e.getAttribute("tabindex")}`);
            if (scrolls) stops.push(name);
          }
        }
        return { wrong, stops };
      });
      assert.deepEqual(wrong, []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
      assert.ok(stops.includes("every-kind-of-block") && stops.includes("long-lines-and-a-long-name"), stops.join());
      const code = ex("code-block", "long-lines-and-a-long-name").getByRole("group");
      await code.focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction((e) => e.scrollLeft > 0, await code.elementHandle());
    }, options);
  }

  check("code block: Copy takes the whole code to the letter, and a selection has no line numbers", async ({ page, ex, events }) => {
    const CODE = "export function nextDelayMs(attempt: number): number {\n  const raw = 30_000 * Math.pow(4, attempt - 1);\n  return Math.min(raw, 900_000);\n}\n";
    const live = ex("code-block", "live");
    const copy = live.getByRole("button", { name: "Copy retry.ts", exact: true });
    assert.ok(await copy.getByText("Copy", { exact: true }).isVisible(), "in words, also where there is no tooltip");
    await copy.click();
    await live.getByRole("status").getByText("Copied").waitFor();
    assert.deepEqual(await events(), [`copied ${JSON.stringify(CODE)}`]);
    const selected = await live.locator("code").evaluate((e) => { const s = getSelection(); s.selectAllChildren(e); return s.toString(); });
    assert.equal(selected.trimEnd(), CODE.trimEnd());
    const number = await live.locator("[data-part=line]").nth(3).evaluate((e) => { const { content, color } = getComputedStyle(e, "::before"); return [content.startsWith("counter(line)"), color]; });
    assert.deepEqual(number, [true, rgb("text-muted")]);
    assert.equal(await ex("code-block", "one-line").locator("[data-numbers]").count(), 0);
  });

  check("code block: 40px header, the sheet's colours, and code that is not a list of tags", async ({ ex }) => {
    const code = ex("code-block", "with-its-path").locator(".dodd-code");
    assert.ok(near((await box(code.locator("[data-part=header]"))).height, 41, 1));
    assert.deepEqual([await style(code.locator("[data-part=header]"), "backgroundColor"), await style(code.locator("[data-part=name]"), "color"), await style(code.locator("pre"), "lineHeight")], [rgb("sidebar"), rgb("text-muted"), "24px"]);
    const long = ex("code-block", "long-lines-and-a-long-name");
    assert.equal(await long.locator("pre script").count(), 0);
    await long.getByText("<script>alert(1)</script> &amp;").waitFor();
  });

  check("code block: line 100 begins where line 1 does", async ({ ex }) => {
    const starts = await ex("code-block", "more-than-a-hundred-lines").locator("[data-part=line]").evaluateAll((lines) => [0, 9, 98, 99, 100].map((i) => {
      const text = document.createRange();
      text.selectNodeContents(lines[i]);
      return Math.round(text.getClientRects()[0].x);
    }));
    assert.deepEqual(starts, starts.map(() => starts[0]));
  });
});
