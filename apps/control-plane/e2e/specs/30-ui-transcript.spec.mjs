// The Transcript of @dodd/ui in a real browser: going from hit to hit, folds, code, a session that goes on, a very long one, narrow places.
import assert from "node:assert/strict";
import { describe } from "node:test";
import { check, rgb, style } from "../lib/examples.mjs";
import { examplesPage } from "../../../../packages/ui/scripts/examples-page.mjs";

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

/** One of the small hosts at #cases, with React's development build in strict mode if asked for. */
const host = async (page, name, { strict = false } = {}) => {
  if (strict) {
    const body = await examplesPage({ strict: true });
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body }));
  }
  await page.evaluate(() => { location.hash = "cases"; });
  await page.reload();
  return page.locator(`[data-case=${name}]`);
};
const drawn = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

describe("Transcript", { concurrency: true }, () => {
  for (const strict of [false, true]) {
    check(`the word before, in and after code: next goes down the page${strict ? ", in strict mode too" : ""}`, async ({ page }) => {
      const it = await host(page, "transcript-around-code", { strict });
      await says(it, "limit · 1 of 8");
      assert.deepEqual(await it.locator("mark").evaluateAll((all) => all.map((mark) => Number(mark.dataset.hit))), [0, 1, 2, 3, 4, 5, 6, 7], "numbered as they stand on the page");
      const seen = [];
      for (let i = 0; i < 8; i += 1) {
        await says(it, `limit · ${i + 1} of 8`);
        assert.equal(await it.locator("mark[data-now]").count(), 1, `one current hit at ${i + 1}`);
        seen.push(await it.locator("mark").evaluateAll((all) => all.findIndex((mark) => mark.hasAttribute("data-now"))));
        await it.getByRole("button", { name: "Next match", exact: true }).click();
      }
      assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7]);
    });
  }

  check("a session that leaves out its middle and goes on: the open fold, the place of the reader and the current hit stay with their entry", async ({ page }) => {
    const it = await host(page, "transcript-gap");
    const room = it.getByRole("group", { name: "Session with a gap, messages", exact: true });
    await room.evaluate((e) => { e.style.overflowAnchor = "none"; }); // as in a browser that does not hold the place by itself
    const more = async (left) => { await it.getByRole("button", { name: "Say more" }).click(); await it.getByText(`${left} messages are not shown`).waitFor({ state: "attached" }); await drawn(page); };
    const folds = () => it.locator("[data-part=fold]").evaluateAll((all) => all.filter((e) => e.getAttribute("aria-expanded") === "true").map((e) => e.textContent));
    const fold = it.getByRole("button", { name: "Read file · notes/29.md" });
    await fold.scrollIntoViewIfNeeded();
    await fold.click();
    /** Puts an entry at the top of the box, a little cut off. */
    const toTop = (text) => room.evaluate((e, words) => new Promise((done) => {
      const entry = [...e.querySelectorAll("[data-part=entry]")].find((x) => x.textContent.includes(words));
      e.addEventListener("scroll", () => requestAnimationFrame(() => requestAnimationFrame(done)), { once: true });
      e.scrollTop += entry.getBoundingClientRect().top - e.getBoundingClientRect().top + 9;
    }), text);
    const top = () => room.evaluate((e) => {
      const edge = e.getBoundingClientRect().top;
      const first = [...e.querySelectorAll("[data-part=entry]")].find((x) => x.getBoundingClientRect().bottom > edge);
      return [first.textContent.slice(0, 40), Math.round(first.getBoundingClientRect().top - edge)];
    });
    await toTop("Message 29.");
    const before = await top();
    assert.match(before[0], /Message 29\./);
    for (const left of [14, 15, 16]) {
      await more(left);
      assert.deepEqual([await folds(), await top()], [["Read file · notes/29.md"], before], `${left} left out`);
    }

    await it.getByRole("searchbox", { name: "Search this session" }).fill("attempt keeps");
    await says(it, "attempt keeps · 1 of 22");
    const next = it.getByRole("button", { name: "Next match", exact: true });
    for (let i = 0; i < 12; i += 1) await next.click();
    const current = () => it.locator("[data-part=entry]:has(mark[data-now])").evaluate((e) => /Message \d+/.exec(e.textContent)[0]);
    const [at12, place] = [await current(), await top()];
    await more(17);
    await more(18);
    assert.deepEqual([await current(), await top()], [at12, place], "the hit and the place stay");
    await next.click();
    assert.equal(Number((await current()).slice(8)) > Number(at12.slice(8)), true, "next goes on from there");
  });

  check("Try again keeps the focus in the session, and in a log", async ({ page }) => {
    for (const [name, words, says] of [["transcript-read-again", "Reading the session…", /loan payout retry loop/], ["log-read-again", "Fetching the log…", /ERROR Retry limit/]]) {
      const it = await host(page, name);
      await it.getByRole("button", { name: "Try again" }).focus();
      await page.keyboard.press("Enter");
      await it.getByText(says).first().waitFor();
      assert.equal(await it.locator("section").first().evaluate((e) => e === document.activeElement), true, `${name}, after "${words}"`);
      await page.keyboard.press("Tab");
      assert.equal(await it.locator("section").first().evaluate((e) => e !== document.activeElement && e.contains(document.activeElement)), true, `${name}: Tab goes on in it`);
    }
  });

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

  check("a fold that the reader closed opens again for a hit, and for each press that leads to it", async ({ ex }) => {
    const it = ex("transcript", "with-every-kind-of-entry");
    const fold = it.getByRole("button", { name: /^Ran 4 tools/ });
    const open = () => fold.getAttribute("aria-expanded");
    await fold.click();
    await fold.click();
    assert.equal(await open(), "false");
    const field = it.getByRole("searchbox", { name: "Search this session" });
    await field.fill("exceeded");
    await says(it, "exceeded · 1 of 1");
    assert.equal(await open(), "true");
    // It is the only hit: the next one is this one again.
    await fold.click();
    assert.equal(await open(), "false", "it can be closed at its hit");
    await it.getByRole("button", { name: "Next match", exact: true }).click();
    assert.deepEqual([await open(), await at(it)], ["true", { hit: 0, seen: true }]);
    // From one hit in it to the next one in it.
    await field.fill("a"); // too short to search
    await fold.click();
    await fold.click();
    await field.fill("timeout");
    await says(it, "timeout · 1 of 5");
    await field.press("Enter");
    await says(it, "timeout · 2 of 5");
    assert.deepEqual([await open(), await at(it)], ["true", { hit: 1, seen: true }]);
  });

  check("longer than the page: the search stays in sight, and the first hit comes before the second", async ({ ex }) => {
    const it = ex("transcript", "longer-than-the-page");
    const field = it.getByRole("searchbox", { name: "Search this session" });
    await field.fill("message 5");
    await says(it, "message 5 · 1 of 8");
    assert.equal((await at(it)).seen, false, "the page does not move while somebody types");
    for (const [words, hit] of [["1 of 8", 0], ["2 of 8", 1], ["3 of 8", 2]]) {
      await field.press("Enter");
      await says(it, `message 5 · ${words}`);
      assert.deepEqual(await at(it), { hit, seen: true });
      const [header, mark] = [await box(it.locator("[data-part=header]")), await box(it.locator("mark[data-now]"))];
      assert.ok(header.y >= 0 && header.bottom <= mark.y, JSON.stringify([header, mark]));
    }
  });

  check("typing searches from the first hit; Enter goes on, Shift and Enter back, Escape empties", async ({ page, ex }) => {
    const it = ex("transcript", "with-every-kind-of-entry");
    const field = it.getByRole("searchbox", { name: "Search this session" });
    await field.evaluate((e) => e.scrollIntoView({ block: "start" })); // the first hit is in sight then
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

  check("a session that goes on does not take the reader away from what was just opened at its end", async ({ ex }) => {
    const live = ex("transcript", "live");
    const room = live.getByRole("group", { name: "Live session, messages", exact: true });
    for (const last of [26, 28]) {
      await live.getByRole("button", { name: "Say more" }).click();
      await live.getByText(new RegExp(`^Message ${last}\\.`)).waitFor();
    }
    await live.getByRole("button", { name: "Say more" }).click();
    const fold = live.getByRole("button", { name: "Read file · notes/29.md" });
    await fold.click();
    await live.getByText("Line 12 of the notes").waitFor();
    const before = await room.evaluate((e) => e.scrollTop);
    await live.getByRole("button", { name: "Say more" }).click();
    await live.getByText(/^Message 32\./).waitFor();
    assert.ok(near(await room.evaluate((e) => e.scrollTop), before), "the opened call stays where it is");
    // Whoever goes back to the end follows it again.
    await live.getByRole("button", { name: "Jump to the end" }).click();
    await live.getByRole("button", { name: "Say more" }).click();
    await live.getByText(/^Message 34\./).waitFor();
    assert.ok(await room.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop) <= 8);
  });

  check("states: read, gone and unreadable are announced; only an unreadable one can be tried again", async ({ ex, events }) => {
    await ex("transcript", "being-read").getByRole("status").getByText("Reading the session…").waitFor();
    const gone = ex("transcript", "gone");
    await gone.getByRole("status").filter({ hasText: "This session is gone" }).waitFor();
    await ex("transcript", "empty-with-a-reason").getByRole("status").filter({ hasText: "Codex wrote this session in a form that can not be read yet." }).waitFor();
    const part = ex("transcript", "read-in-part-with-a-reason-and-a-way-on");
    await part.getByRole("status").getByText("The last hour of this session could not be read.").waitFor();
    assert.equal(await part.getByText("Check why the loan payout retry loop stopped after two attempts.").count(), 1);
    await part.getByRole("button", { name: "Try again" }).waitFor();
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
    const took = [];
    /** Milliseconds from a press to the drawing with its result, taken in the page: the click of the test tool alone takes more than a second in a page this long. */
    const press = async (locator) => took.push(await locator.evaluate((e) => new Promise((done) => {
      const start = performance.now();
      e.click();
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => done(Math.round(performance.now() - start)))));
    })));
    /** The same for words that are typed, with the time of the test tool. */
    const time = async (act, ready) => { const start = Date.now(); await act(); await ready(); took.push(Date.now() - start); };
    await press(it.getByRole("button", { name: "Open the session" }));
    await time(() => it.getByRole("searchbox").fill("ledger"), () => says(it, "ledger · 1 of 50"));
    await press(it.getByRole("button", { name: "Previous match" }));
    await says(it, "ledger · 50 of 50");
    assert.deepEqual(await at(it), { hit: 49, seen: true });
    await press(it.getByRole("button", { name: "Say more" }));
    await time(() => it.getByRole("searchbox").fill("never sent"), () => says(it, "1 of the first 1000"));
    await it.getByRole("searchbox").fill("");
    await it.locator("mark").first().waitFor({ state: "detached" });
    for (let i = 0; i < 3; i += 1) await press(it.getByRole("button", { name: "Say more" }));
    console.log(`# 5000 entries, ms to open, search, go, one more while searching, search for much, and three times one more: ${took.join(", ")}`);
    assert.ok(took.every((ms) => ms < 4_000), took.join());
  });

  check("phone, 360px: 44px targets, long texts wrap, nothing sideways", async ({ page, ex }) => {
    for (const name of ["with-a-search", "with-every-kind-of-entry", "words-found-in-a-panel", "odd-and-long-texts", "unavailable", "read-in-part-with-a-reason-and-a-way-on", "live"]) {
      const it = ex("transcript", name);
      assert.deepEqual(await sideways(it), [], name);
      for (const target of [...await it.getByRole("button").all(), ...await it.getByRole("link").all()]) assert.ok((await box(target)).height >= 44, `${name}: ${await target.textContent()}`);
    }
    await ex("transcript", "odd-and-long-texts").getByText("<script>alert(1)</script> &amp; **not bold** [a link](javascript:x)").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }, { view: "phone" });
});
