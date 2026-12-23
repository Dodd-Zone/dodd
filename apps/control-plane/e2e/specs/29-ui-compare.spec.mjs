// Compare files and Log of @dodd/ui in a real browser: the look of a change, the two layouts, folds, long texts, what is copied, narrow places.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { checkOn, rgb, style } from "../lib/examples.mjs";

const check = checkOn("compare-files", "log");

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
/** What holds more than its width shows. The words that only a screen reader reads are a pixel wide on purpose. */
const sideways = (locator) => locator.evaluate((e) => [e, ...e.querySelectorAll("*")].filter((x) => x.dataset.part !== "spoken" && x.scrollWidth > x.clientWidth + 1 && !/inline|contents/.test(getComputedStyle(x).display) && getComputedStyle(x).overflowX !== "visible").map((x) => x.dataset.part ?? x.className));
const line = (ex, text) => ex.locator("[data-part=line]", { hasText: text });

describe("Compare files", { concurrency: true }, () => {
  check("a changed line differs by its sign, its colour and its name, and a kept one starts at the same place", async ({ ex }) => {
    const it = ex("compare-files", "unified");
    const [kept, removed, added] = [line(it, "const baseDelay"), line(it, "baseDelay * attempt"), line(it, "Math.pow")];
    assert.deepEqual([await style(removed, "backgroundColor"), await style(added, "backgroundColor"), await style(kept, "backgroundColor")], [rgb("tint-coral"), rgb("tint-emerald"), "rgba(0, 0, 0, 0)"]);
    for (const [row, sign, name, colour] of [[removed, "−", "Removed", "coral"], [added, "+", "Added", "emerald"]]) {
      const mark = row.getByRole("img", { name, exact: true });
      assert.deepEqual([await mark.textContent(), await style(mark, "color"), await style(row.locator("[data-part=number]"), "color")], [sign, rgb(colour), rgb(colour)]);
    }
    assert.deepEqual([await removed.locator("[data-part=number]").textContent(), await added.locator("[data-part=number]").textContent()], ["13", "13"]);
    const starts = await Promise.all([kept, removed, added].map(async (row) => (await box(row.locator("[data-part=text]"))).x));
    assert.ok(starts.every((x) => near(x, starts[0], 0.1)), `the indentation can be compared: ${starts}`);
    assert.equal((await box(kept)).height, 24);
    assert.equal((await box(it.locator("[data-part=files]"))).width, 280);
  });

  check("a selection of lines holds their text alone, without numbers and signs", async ({ page, ex }) => {
    const region = ex("compare-files", "unified").getByRole("group", { name: "Lines of services/payments/retry.ts" });
    const text = await region.evaluate((e) => { getSelection().selectAllChildren(e); return getSelection().toString(); });
    assert.deepEqual(text.split(/\n+/).filter(Boolean), ["const baseDelay = 30_000;", "return Math.min(baseDelay * attempt, 300_000);", "const backoff = baseDelay * Math.pow(4, attempt - 1);", "return Math.min(backoff, 900_000);", "}"]);
    await page.evaluate(() => getSelection().removeAllRanges());
  });

  check("the layout is chosen with the keyboard; split puts before and after beside each other", async ({ page, ex, events }) => {
    const it = ex("compare-files", "live");
    const unified = it.getByRole("radio", { name: "Unified", exact: true });
    assert.equal(await unified.isChecked(), true);
    await unified.focus();
    await page.keyboard.press("ArrowRight");
    const split = it.getByRole("radio", { name: "Split", exact: true });
    assert.deepEqual([await split.isChecked(), await focused(split), await events()], [true, true, ["split"]]);
    const [before, after] = [await box(line(it, "Drop payloads")), await box(line(it, "Move exhausted payloads"))];
    assert.ok(near(before.y, after.y) && near(before.right, after.x, 2) && near(before.width, after.width, 2), JSON.stringify([before, after]));
    await it.getByText("Before", { exact: true }).waitFor();
    // The page draws itself again: nothing the reader chose is lost.
    await it.getByRole("button", { name: "Draw again" }).click();
    await it.getByText("Drawn 2").waitFor();
    assert.equal(await split.isChecked(), true);
  });

  check("the list opens a file, says what happened to it and keeps the focus", async ({ page, ex, events }) => {
    const it = ex("compare-files", "live");
    const list = it.getByRole("list", { name: "Changed files" });
    const second = list.getByRole("button", { name: "knowledge/limits.md 2 lines added 2 lines removed", exact: true });
    await second.focus();
    await page.keyboard.press("Enter");
    await it.getByRole("group", { name: "Lines of knowledge/limits.md" }).waitFor();
    assert.deepEqual([await second.getAttribute("aria-current"), await focused(second), await events()], ["true", true, ["file 1"]]);
    await list.getByRole("button").first().click();
    await it.getByRole("group", { name: "Lines of knowledge/retry-policy.md" }).waitFor();
    // The host may choose as well.
    await it.getByRole("button", { name: "Second file" }).click();
    await line(it, "Window: 6 h").waitFor();
  });

  check("every state of a file: a warning is announced, a file without lines says why", async ({ ex }) => {
    const it = ex("compare-files", "every-state-of-a-file");
    const open = (path) => it.getByRole("list").first().getByRole("button", { name: path }).click();
    await open("knowledge/based-on-an-old-version.md");
    await it.getByRole("status").filter({ hasText: "This file has changed since this comparison was made. Compare it again before you decide." }).waitFor();
    assert.equal(await style(it.getByRole("button", { name: "knowledge/based-on-an-old-version.md" }).getByText("out of date", { exact: true }), "color"), rgb("amber"));
    // On a phone the list shows only a few files: the header says how many of all are out of date.
    assert.equal(await it.locator("[data-part=total]").textContent(), "12 files changed, 2 out of date");
    await line(it, "Attempts: 6").waitFor();
    await open("knowledge/very-long.md");
    await it.getByRole("status").filter({ hasText: "too long to show in full" }).waitFor();
    await open("assets/retry-chart.png");
    await it.getByText("A picture has no lines to compare.").waitFor();
    assert.equal(await it.locator("[data-part=line]").count(), 0);
    await open("knowledge/locked.md");
    await it.getByText("This file could not be read.").waitFor();
    await open("knowledge/retry/limits.md");
    await it.getByText("Renamed from knowledge/limits.md").waitFor();
    await open("knowledge/line-ends.md");
    await it.getByText("No text differs. Line ends change on 2 lines that look the same: CRLF to LF, CRLF to none.", { exact: true }).waitFor();
  });

  check("files that are being fetched, and files that could not be read with a reason and a way on", async ({ ex, events }) => {
    await ex("compare-files", "fetching").getByRole("status").getByText("Fetching the changed files…", { exact: true }).waitFor();
    assert.equal(await ex("compare-files", "fetching").getByRole("button").count(), 0);
    const unread = ex("compare-files", "files-that-could-not-be-read-with-a-reason-and-a-way-on");
    await unread.getByRole("status").getByText("The changed files could not be read.", { exact: true }).waitFor();
    await unread.getByText("The proposal was moved while it was read. Try again in a moment.", { exact: true }).waitFor();
    await unread.getByRole("button", { name: "Try again" }).click();
    assert.deepEqual(await events(), ["retry"]);
  });

  check("what can't be seen in a change shows: hidden characters, other spaces and line ends", async ({ ex }) => {
    const it = ex("compare-files", "hidden-characters");
    await it.getByText("Retry 3[U+00A0]times", { exact: true }).waitFor();
    await it.getByText("Owner: AT[U+E0041]LAS[U+3164]", { exact: true }).waitFor();
    await it.getByText("Line ends change on 1 line that looks the same: CRLF to LF.", { exact: true }).waitFor();
  });

  check("folds: long stretches open by a press, and reading goes on with their first line", async ({ page, ex }) => {
    const it = ex("compare-files", "long-stretches-without-a-change");
    const lines = it.locator("[data-part=line]");
    assert.deepEqual([await it.getByRole("button").allTextContents(), await lines.count()], [["Show 56 unchanged lines", "Show 134 unchanged lines", "Show 37 unchanged lines"], 15]);
    const fold = it.getByRole("button", { name: "Show 134 unchanged lines" });
    await fold.focus();
    await page.keyboard.press("Enter");
    await fold.waitFor({ state: "detached" });
    assert.equal(await lines.count(), 149);
    assert.match(await page.evaluate(() => document.activeElement.textContent), /^64line 64/);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Show 37 unchanged lines");
    // A double click opens one fold, not the one that moves to its place.
    await it.getByRole("button", { name: "Show 56 unchanged lines" }).dblclick();
    assert.equal(await it.getByRole("button").count(), 1);
  });

  check("5000 lines: shown at once, drawn only where they are seen, and the end can be reached", async ({ page }) => {
    await page.evaluate(() => { location.hash = "cases"; });
    await page.reload();
    const it = page.locator("[data-case=compare-long]");
    /** Milliseconds from a press to the first drawing with its result. */
    const press = (locator) => locator.evaluate((e) => new Promise((done) => {
      const start = performance.now();
      e.click();
      requestAnimationFrame(() => setTimeout(() => done(performance.now() - start)));
    }));
    const took = [await press(it.getByRole("button", { name: "Some lines" })), await press(it.getByRole("radio", { name: "Split" })), await press(it.getByRole("radio", { name: "Unified" }))];
    assert.equal(await it.locator("[data-part=line]").count(), 5_500);
    took.push(await press(it.getByRole("button", { name: "All lines" })));
    console.log(`# 5000 lines, ms from press to picture: ${took.map(Math.round).join(", ")}`);
    assert.ok(took.every((ms) => ms < 2_000), took.join());
    await it.getByText("Too much has changed to compare line by line").waitFor();
    // The browser lays out the 200 lines in sight and the last 200, which have their real height so that a jump to the end arrives there.
    const drawn = await it.locator("[data-part=line]").evaluateAll((all) => all.map((e) => e.checkVisibility({ contentVisibilityAuto: true })));
    assert.deepEqual([drawn.length, drawn[0], drawn[3_000], drawn.at(-1)], [6_000, true, false, true]);
    assert.ok(drawn.filter(Boolean).length <= 600, `${drawn.filter(Boolean).length} of 6000 lines are laid out`);
    const last = it.locator("[data-part=line]").last();
    const seen = () => last.evaluate((e) => e.checkVisibility({ contentVisibilityAuto: true }));
    const more = it.getByRole("button", { name: "Show the last 4000 lines" });
    await more.focus();
    await page.keyboard.press("Enter");
    await more.waitFor({ state: "detached" });
    assert.match(await page.evaluate(() => document.activeElement.textContent), /^1001\+after 1001/);
    await last.scrollIntoViewIfNeeded();
    assert.deepEqual([await last.textContent(), await seen()], ["5000+after 5000", true]);
  });

  check("in a panel with a set height the lines scroll inside, with the keyboard too", async ({ page, ex }) => {
    const it = ex("compare-files", "in-a-panel-with-a-set-height");
    const lines = it.getByRole("group", { name: "Lines of knowledge/retry-policy.md" });
    // 320px of lines, 44px of header and three lines of a pixel.
    assert.ok(near((await box(it.locator(".dodd-compare"))).height, 367));
    assert.equal(await lines.getAttribute("tabindex"), "0");
    await lines.focus();
    // The browser takes the end from the moment of the press: a size that still changes while it scrolls there would leave it short.
    const state = (e) => ({ top: e.scrollTop, height: e.clientHeight, full: e.scrollHeight, focused: e === document.activeElement });
    const size = await lines.evaluate(async (e) => {
      let [last, same] = ["", 0];
      while (same < 10) {
        const now = [e.clientHeight, e.scrollHeight, scrollY].join();
        same = now === last ? same + 1 : 0;
        last = now;
        await new Promise((done) => requestAnimationFrame(done));
      }
      return last;
    });
    await page.keyboard.press("End");
    await page.waitForFunction((e) => e.scrollTop > 0 && Math.abs(e.scrollTop + e.clientHeight - e.scrollHeight) < 2, await lines.elementHandle())
      .catch(async (e) => assert.fail(`${e.message} Before the press: ${size}. Now: ${JSON.stringify(await lines.evaluate(state))}`));
    // Where all of it shows there is nothing to stop at.
    assert.equal(await ex("compare-files", "unified").getByRole("group", { name: /^Lines of/ }).getAttribute("tabindex"), null);
  });

  check("long warnings at a set height leave room for the lines, and all of it can be reached", async ({ ex }) => {
    const it = ex("compare-files", "long-warnings-in-a-panel-with-a-set-height");
    const [pane, lines, alerts] = [it.locator("[data-part=pane]"), it.getByRole("group", { name: "Lines of knowledge/retry-policy.md" }), it.locator("[data-part=alerts]")];
    assert.deepEqual([(await box(pane)).height, (await box(lines)).height >= 120], [320, true]);
    assert.ok(await alerts.evaluate((e) => e.scrollHeight <= e.clientHeight + 1), "no warning is cut");
    assert.ok(await pane.evaluate((e) => e.scrollHeight > e.clientHeight));
    await lines.focus();
    await pane.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    assert.ok(near((await box(lines)).bottom, (await box(pane)).bottom));
  });

  check("a narrow place: the list above, always unified, long words broken, nothing sideways", async ({ ex }) => {
    const it = ex("compare-files", "narrow");
    const [files, lines] = [await box(it.locator("[data-part=files]")), await box(it.locator("[data-part=lines]"))];
    assert.ok(files.bottom <= lines.y && near(files.width, lines.width), JSON.stringify([files, lines]));
    assert.deepEqual([await it.getByRole("radio").count(), await it.locator("[data-part=pair]").count()], [0, 0]);
    for (const name of ["narrow", "long-words-and-odd-texts", "every-state-of-a-file", "split-with-several-files"]) assert.deepEqual(await sideways(ex("compare-files", name)), [], name);
  });

  check("phone, 360px: targets of 44px, nothing sideways", async ({ page, ex }) => {
    for (const name of ["unified", "split", "every-state-of-a-file", "long-words-and-odd-texts", "long-stretches-without-a-change", "hidden-characters", "long-warnings-in-a-panel-with-a-set-height"]) {
      const it = ex("compare-files", name);
      assert.deepEqual(await sideways(it), [], name);
      for (const button of await it.getByRole("button").all()) assert.ok((await box(button)).height >= 44, name);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }, { view: "phone" });
});

describe("Log", { concurrency: true }, () => {
  check("the sheet's look: times grey, the error coral, the line that is being written bright", async ({ ex }) => {
    const [failed, running] = [ex("log", "failed"), ex("log", "running")];
    assert.equal(await style(failed.getByText("14:06:11"), "color"), rgb("text-muted"));
    assert.equal(await style(failed.getByText("Connecting to staging worker pool"), "color"), rgb("text-secondary"));
    assert.equal(await style(failed.getByText(/^ERROR Retry limit/), "color"), rgb("coral"));
    assert.equal(await style(running.getByText("Waiting for mock webhook server…"), "color"), rgb("text"));
    const head = failed.locator("[data-part=header]");
    assert.ok(near((await box(head)).height, 40, 2) && near((await box(line(failed, "Connecting"))).height, 24));
    const button = head.getByRole("button", { name: "Copy whole log", exact: true });
    const [icon, words] = [await box(button.locator("svg")), await box(button.getByText("Copy whole log"))];
    assert.ok(icon.right <= words.x && words.width > 60, "the icon, then the words");
    assert.ok(near((await box(ex("log", "unavailable").locator(".dodd-log"))).height, 98, 2));
  });

  check("a log that is cut off has nothing to copy and says so; the whole one is copied with what is not drawn", async ({ page, ex, events }) => {
    await ex("log", "cut-off").getByText("Only the end of this log: its last 3 lines. What came before is not shown.").waitFor();
    await ex("log", "cut-off-with-a-way-to-the-whole-log").getByText("The whole log is in logs/atlas-142.log").waitFor();
    for (const name of ["cut-off", "cut-off-with-a-way-to-the-whole-log", "fetching", "unavailable", "empty", "running-nothing-written"]) assert.equal(await ex("log", name).getByRole("button").count(), 0, name);
    const live = ex("log", "live");
    await live.getByRole("button", { name: "Copy whole log" }).click();
    await live.getByText("Copied", { exact: true }).first().waitFor();
    assert.deepEqual(await events(), ["copied 30 lines"]);
    await ex("log", "unavailable-with-a-reason-and-a-way-on").getByRole("button", { name: "Try again" }).press("Enter");
    assert.equal((await events()).at(-1), "retry");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

  check("a log that grows stays at its end, but not when the reader has gone up; its end is announced", async ({ ex }) => {
    const live = ex("log", "live");
    const lines = live.getByRole("group", { name: "Log of maintenance-review, run 1, lines", exact: true });
    const gap = () => lines.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop));
    assert.equal(await gap(), 0);
    await live.getByRole("button", { name: "Write more" }).click();
    await live.getByText("Step 35", { exact: true }).waitFor();
    assert.equal(await gap(), 0);
    await lines.evaluate((e) => new Promise((done) => { e.addEventListener("scroll", () => requestAnimationFrame(done), { once: true }); e.scrollTop = 40; }));
    await live.getByRole("button", { name: "Write more" }).click();
    await live.getByText("Step 40", { exact: true }).waitFor();
    assert.equal(await lines.evaluate((e) => e.scrollTop), 40);
    await live.getByRole("button", { name: "Fail" }).click();
    await live.getByRole("status").getByText("Failed").waitFor();
  });

  check("a reader further up stays at the same line while the host cuts off the first ones; another run starts at its end", async ({ ex }) => {
    const live = ex("log", "live-only-its-end");
    const lines = live.getByRole("group", { name: /, lines$/ });
    /** The line at the top of the box, and how far below its edge it begins. */
    const top = () => lines.evaluate((e) => {
      const edge = e.getBoundingClientRect().top;
      const first = [...e.querySelectorAll("[data-part=line]")].find((x) => x.getBoundingClientRect().bottom > edge);
      return [first.querySelector("[data-part=text]").textContent, Math.round(first.getBoundingClientRect().top - edge)];
    });
    const gap = () => lines.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop));
    const scroll = (to) => lines.evaluate((e, y) => new Promise((done) => { e.addEventListener("scroll", () => requestAnimationFrame(done), { once: true }); e.scrollTop = y; }), to);
    const write = async (last) => {
      await live.getByRole("button", { name: "Write more" }).click();
      await live.getByText(`Step ${last}`, { exact: true }).waitFor();
      await lines.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    await scroll(400);
    const before = await top();
    await write(35);
    assert.deepEqual(await top(), before);
    await write(40);
    assert.deepEqual(await top(), before);
    // Its line is gone: the oldest one there is stands at the top.
    await scroll(20);
    await write(45);
    assert.deepEqual([await lines.evaluate((e) => e.scrollTop), (await top())[0]], [0, "Step 16"]);
    await live.getByRole("button", { name: "Another run" }).click();
    await live.getByRole("group", { name: "Log of maintenance-review, run 2, lines", exact: true }).waitFor();
    assert.equal(await gap(), 0);
    await write(50);
    assert.equal(await gap(), 0);
  });

  check("thousands of lines: the last ones first, earlier ones by a press, in the same place", async ({ page, ex }) => {
    const it = ex("log", "thousands-of-lines");
    const lines = it.locator("[data-part=line]");
    assert.deepEqual([await lines.count(), await lines.first().textContent(), await lines.last().textContent()], [2000, "line 2501", "line 4500"]);
    await it.getByRole("group", { name: "Log, thousands of lines, lines", exact: true }).evaluate((e) => { e.scrollTop = 0; });
    const first = it.getByText("line 2501", { exact: true });
    const more = it.getByRole("button", { name: "Show 2000 earlier lines" });
    await more.focus(); // the page scrolls to it
    const before = (await box(first)).y;
    await page.keyboard.press("Enter");
    await it.getByRole("button", { name: "Show 500 earlier lines" }).waitFor();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.ok(near((await box(first)).y, before, 2), "what was in sight stays there");
    await page.keyboard.press("Enter");
    await it.getByText("line 1", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "line 1");
    assert.equal(await lines.count(), 4500);
  });

  for (const view of ["desktop", "phone"]) {
    check(`${view}: long and odd lines wrap, and stay text`, async ({ page, ex }) => {
      const it = ex("log", "long-and-odd-lines");
      assert.deepEqual(await sideways(it), []);
      await it.getByText("<script>alert(1)</script> &amp;").waitFor();
      await it.getByText("ok 12 checks", { exact: true }).waitFor();
      await it.getByText("hidden[U+202E]", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    }, { view });
  }
});
