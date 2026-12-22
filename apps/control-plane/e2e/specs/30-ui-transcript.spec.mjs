// The Transcript of @dodd/ui in a real browser: going from hit to hit, folds, code, a session that goes on, a very long one, narrow places.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { check, rgb, style } from "../lib/examples.mjs";

const box = (locator) => locator.evaluate((e) => { const { x, y, width, height, right, bottom } = e.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const near = (a, b, by = 1) => Math.abs(a - b) <= by;
const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
const sideways = (locator) => locator.evaluate((e) => [e, ...e.querySelectorAll("*")].filter((x) => x.dataset.part !== "spoken" && x.scrollWidth > x.clientWidth + 1 && x.tagName !== "PRE" && !/inline|contents/.test(getComputedStyle(x).display) && getComputedStyle(x).overflowX !== "visible" && !x.matches("[data-part=query], .dodd-copy-hidden, [popover]")).map((x) => x.dataset.part ?? x.className));
const says = async (it, words) => it.locator("[data-part=count]").filter({ hasText: words }).waitFor();
/** The hit the reader is at, and whether it can be seen. */
const at = (it) => it.locator("mark[data-now]").evaluate((mark) => {
  const [m, r] = [mark.getBoundingClientRect(), mark.closest("[data-part=messages]").getBoundingClientRect()];
  return { hit: Number(mark.dataset.hit), seen: m.top >= r.top - 1 && m.bottom <= r.bottom + 1 && m.top >= 0 && m.bottom <= innerHeight };
});

describe("Transcript", { concurrency: true }, () => {
  check("the sheet's look: who and when, the hits in amber, the fold and the link", async ({ ex }) => {
    const it = ex("transcript", "with-a-search");
    assert.ok(near((await box(it.locator("[data-part=header]"))).height, 45, 1));
    assert.deepEqual([await style(it.getByText("Me", { exact: true }), "color"), await style(it.getByText("14:05"), "color")], [rgb("text"), rgb("text-muted")]);
    assert.deepEqual([await style(it.locator("p[data-part=text]").first(), "color"), await style(it.locator("p[data-part=text]").first(), "lineHeight")], [rgb("text-secondary"), "21px"]);
    const marks = it.locator("mark");
    assert.deepEqual([await style(marks.first(), "backgroundColor"), await style(marks.last(), "backgroundColor")], [rgb("amber"), rgb("tint-amber")], "the one the reader is at stands out");
    assert.equal((await box(it.getByRole("button", { name: /^Read file/ }))).height, 36);
    assert.equal(await it.getByRole("link", { name: "Subagent started · Explore" }).getAttribute("href"), "#session-explore");
    await says(it, "loan · 1 of 3");
  });

  check("next and previous go from hit to hit, bring it into sight, open its fold and begin again after the last", async ({ page, ex }) => {
    const it = ex("transcript", "words-found-in-a-panel");
    await says(it, "timeout · 1 of 5");
    const next = it.getByRole("button", { name: "Next match", exact: true });
    const fold = it.getByRole("button", { name: /^Ran 4 tools/ });
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    await next.click();
    await says(it, "timeout · 2 of 5");
    assert.deepEqual([await fold.getAttribute("aria-expanded"), await at(it)], ["true", { hit: 1, seen: true }]);
    for (const [words, hit] of [["3 of 5", 2], ["4 of 5", 3], ["5 of 5", 4], ["1 of 5", 0]]) {
      await next.click();
      await says(it, `timeout · ${words}`);
      assert.deepEqual(await at(it), { hit, seen: true });
    }
    await it.getByRole("button", { name: "Previous match", exact: true }).click();
    await says(it, "timeout · 5 of 5");
    assert.deepEqual(await at(it), { hit: 4, seen: true });
    await page.evaluate(() => scrollTo(0, 0));
  });

  check("typing searches from the first hit; Enter goes on, Shift and Enter back, Escape empties", async ({ page, ex }) => {
    const it = ex("transcript", "with-every-kind-of-entry");
    const field = it.getByRole("searchbox", { name: "Search this session" });
    await field.fill("bank b");
    await says(it, "bank b · 1 of 5");
    await field.press("Enter");
    await says(it, "2 of 5");
    await field.press("Shift+Enter");
    await field.press("Shift+Enter");
    await says(it, "5 of 5");
    assert.equal(await focused(field), true);
    await field.fill("retry-after");
    await says(it, "retry-after · 1 of 1");
    assert.equal(await it.locator("code mark").textContent(), "Retry-After");
    await field.fill("invoice");
    await says(it, "No matches");
    await field.press("Enter");
    await field.press("Escape");
    assert.deepEqual([await field.inputValue(), await it.locator("mark").count(), await it.getByRole("button", { name: "Next match" }).count()], ["", 0, 0]);
    await page.evaluate(() => scrollTo(0, 0));
  });

  check("tool calls open and close by a press, and say how they ended", async ({ page, ex }) => {
    const it = ex("transcript", "with-every-kind-of-entry");
    const fold = it.getByRole("button", { name: "Ran 4 tools: read 2 files, ran tests 1 failed 1 refused", exact: true });
    await fold.focus();
    await page.keyboard.press("Enter");
    const calls = it.locator("[data-part=calls] > li");
    assert.deepEqual([await fold.getAttribute("aria-expanded"), await calls.count()], ["true", 4]);
    await calls.nth(2).getByText("Error: Timeout of 300s exceeded").waitFor();
    assert.deepEqual([await style(calls.nth(2).getByText("Failed"), "color"), await style(calls.nth(3).getByText("Refused"), "color")], [rgb("coral"), rgb("amber")]);
    await page.keyboard.press("Enter");
    assert.equal(await calls.count(), 0);
    await it.getByRole("group", { name: "services/atlas-api/retry.ts" }).waitFor();
    await it.getByRole("button", { name: "Copy services/atlas-api/retry.ts" }).waitFor();
    await it.getByText("12 messages are not shown").waitFor();
  });

  check("a session that goes on stays at its end, until the reader goes up or searches", async ({ ex, events }) => {
    const live = ex("transcript", "live");
    const room = live.getByRole("group", { name: "Live session, messages", exact: true });
    const gap = () => room.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop));
    assert.ok(await gap() <= 8);
    await live.getByRole("button", { name: "Say more" }).click();
    await live.getByText(/^Message 26\./).waitFor();
    assert.ok(await gap() <= 8, `${await gap()}`);
    await room.evaluate((e) => new Promise((done) => { e.addEventListener("scroll", () => requestAnimationFrame(done), { once: true }); e.scrollTop = 0; }));
    await live.getByRole("button", { name: "Say more" }).click();
    await live.getByText(/^Message 28\./).waitFor();
    assert.equal(await room.evaluate((e) => e.scrollTop), 0);
    await live.getByRole("button", { name: "Jump to the end" }).click();
    assert.ok(await gap() <= 8);
    await live.getByText("Working now").waitFor();
    await live.getByRole("button", { name: "End", exact: true }).click();
    await live.getByText("Working now").waitFor({ state: "detached" });
    await live.getByRole("searchbox").fill("ledger");
    await says(live, "ledger · 1 of 1");
    assert.deepEqual([await at(live), await events()], [{ hit: 0, seen: true }, ["search ledger"]]);
  });

  check("states: read, gone and unreadable are announced; only an unreadable one can be tried again", async ({ ex, events }) => {
    await ex("transcript", "being-read").getByRole("status").getByText("Reading the session…").waitFor();
    const gone = ex("transcript", "gone");
    await gone.getByRole("status").filter({ hasText: "This session is gone" }).waitFor();
    const unavailable = ex("transcript", "unavailable");
    await unavailable.getByRole("status").filter({ hasText: "Transcript unavailable" }).waitFor();
    assert.deepEqual([await gone.getByRole("button").count(), await gone.getByRole("searchbox").count()], [0, 0]);
    await unavailable.getByRole("button", { name: "Try again" }).click();
    assert.deepEqual(await events(), ["retry"]);
  });

  check("5000 entries: open, search and go to the last hit without a wait", async ({ page }) => {
    await page.evaluate(() => { location.hash = "cases"; });
    await page.reload();
    const it = page.locator("[data-case=transcript-long]");
    /** Milliseconds from something the reader does to the first drawing with its result. */
    const took = [];
    const time = async (act, ready) => { const start = Date.now(); await act(); await ready(); took.push(Date.now() - start); };
    await time(() => it.getByRole("button", { name: "Open the session" }).click(), () => it.getByRole("searchbox").waitFor());
    await time(() => it.getByRole("searchbox").fill("ledger"), () => says(it, "ledger · 1 of 50"));
    await time(() => it.getByRole("button", { name: "Previous match" }).click(), () => says(it, "ledger · 50 of 50"));
    assert.deepEqual(await at(it), { hit: 49, seen: true });
    await time(() => it.getByRole("searchbox").fill("never sent"), () => says(it, "1 of the first 1000"));
    console.log(`# 5000 entries, ms to open, search, go, search for much: ${took.join(", ")}`);
    assert.ok(took.every((ms) => ms < 4_000), took.join());
  });

  check("phone, 360px: 44px targets, long texts wrap, nothing sideways", async ({ page, ex }) => {
    for (const name of ["with-a-search", "with-every-kind-of-entry", "words-found-in-a-panel", "odd-and-long-texts", "unavailable", "live"]) {
      const it = ex("transcript", name);
      assert.deepEqual(await sideways(it), [], name);
      for (const target of [...await it.getByRole("button").all(), ...await it.getByRole("link").all()]) assert.ok((await box(target)).height >= 44, `${name}: ${await target.textContent()}`);
    }
    await ex("transcript", "odd-and-long-texts").getByText("<script>alert(1)</script> &amp; **not bold** [a link](javascript:x)").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }, { view: "phone" });
});
