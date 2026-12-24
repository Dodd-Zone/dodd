// The Lessons list on the page kit (what every list does is spec 27) and its open lesson, over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import * as lessons from "@dodd/lessons";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { lessonFile, stateFile, writeLesson, writeLessons } from "../fixtures/lessons.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack } from "../lib/device.mjs";
import { expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { expectRecord, panel, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lessons-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeLessons(ws, lessons);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
/** A message stands above the buttons at the foot of the open lesson, so that it covers none of them. */
async function expectToastAbove(page, words) {
  const toast = page.locator(".dodd-toasts [data-part='toast']").filter({ hasText: words });
  await toast.waitFor();
  const [message, foot] = [await toast.boundingBox(), await panel(page).locator("> [data-part='footer']").boundingBox()];
  assert.ok(message.y + message.height <= foot.y, `the message ends at ${message.y + message.height}, the buttons start at ${foot.y}`);
}
const url = (query = "") => `${dashboard.base}/library/lessons${query}`;
const query = (page) => new URL(page.url()).search;
const row = (page, id) => rows(page).filter({ hasText: id });
/** What the open lesson says under this name: "3" for its recurrences, "today" for a date, without the exact one that a tip shows. */
const fact = async (page, name) => (await panel(page).locator(".dodd-linked > div").filter({ has: page.locator("dt", { hasText: name }) }).locator("dd").innerText()).replace(/\s+/g, " ").replace(/ \([^)]*\)$/, "").trim();
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const said = async (page, id) => (await row(page, id).innerText()).replace(/\s+/g, " ");
const heads = async (page) => (await page.locator(".dodd-page details[data-variant='group'] > summary").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
const retry = (page) => page.getByRole("button", { name: "Retry" }).press("Enter");
const [CUTOFF, PRS, REFUNDS] = ["check-bank-cutoff-times", "prefer-small-prs", "use-idempotency-keys-refunds"];
const STRONGER = "Give it to every session";
/** Runs with these files as they are now, and puts them back: tests share the workspace. */
async function restoring(files, run) {
  const was = files.map((f) => [f, fs.readFileSync(f)]);
  try {
    await run();
  } finally {
    for (const [f, text] of was) {
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) fs.rmdirSync(f);
      fs.writeFileSync(f, text);
    }
  }
}

flow("lessons.list", { server: "empty" }, async ({ page, phone, go }) => {
  // Once before it counts: the first visit ever also draws the text again when the fonts have come, on every page, and that is the shell's.
  await openList(page, go, url());
  await page.evaluate(() => document.fonts.ready);
  await page.addInitScript(() => {
    globalThis.shift = 0;
    globalThis.moved = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { globalThis.shift += e.value; globalThis.moved.push(...e.sources.map((s) => `${s.node?.className ?? s.node?.nodeName} ${s.node?.dataset?.part ?? ""} ${s.node?.textContent?.slice(0, 30)} ${s.previousRect.y}+${s.previousRect.height} to ${s.currentRect.y}+${s.currentRect.height}`)); } }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [11, 11]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}: ${await page.evaluate(() => globalThis.moved.join("; "))}`);
  assert.deepEqual(await heads(page), ["Waiting for approval · 1", "Recurring · 3", "Working · 4", "Never used · 2", "Not in use · 1"]);
  if (!phone) await eventually(async () => assert.match(await page.locator(".topbar").innerText(), /11 lessons · 139 deliveries in 14 days/));
  assert.match(await said(page, CUTOFF), /On prompt 18 deliveries 3 recurrences 2h ago Recurring$/);
  assert.match(await said(page, PRS), /Always 41 deliveries 0 recurrences 1h ago Working$/);
  assert.match(await said(page, "audit-legacy-csv-exporter"), /0 deliveries 0 recurrences Never Never used$/);
  assert.match(await said(page, "name-the-ledger"), /Waiting$/, "a new lesson is there before it is approved");
  assert.match(await said(page, "check-eu-vat-rounding"), /A change waits for approval/);
  assert.equal(await rows(page).locator("a, button").count(), 11, "one row is one link");
  assert.equal(await panel(page).count(), 0, "no lesson opens by itself");
  if (!phone) {
    const over = await rows(page).evaluateAll((all) => all.filter((r) => r.querySelector(".dodd-key").getBoundingClientRect().right > r.querySelector("[data-part='title']").getBoundingClientRect().left).length);
    assert.equal(over, 0, "a long id does not run into the title");
  }
  assert.equal(await page.getByRole("link", { name: "2 lesson candidates wait" }).getAttribute("href"), "/review?kind=candidate");
  assert.equal(await page.getByRole("link", { name: "2 changes wait for approval" }).getAttribute("href"), "/review?kind=lesson");
  await expectAccessible(page);

  if (phone) return;
  // With the keys only: from the search to the first row and into it.
  const first = await links(page).first().textContent();
  await page.getByRole("searchbox", { name: "Search lessons" }).focus();
  for (let i = 0; i < 12 && (await focused(page)) !== first; i++) {
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus is never lost on the way");
  }
  assert.equal(await focused(page), first, "Tab reaches the first row");
  await page.keyboard.press("Enter");
  await panel(page).getByText("No session gets it before you approve it.").waitFor();
  assert.equal(query(page), "?lesson=name-the-ledger");
  await eventually(async () => assert.equal(await page.title(), "Name the ledger in every correction · Knowledge · Lessons · Dodd"));
  await expectAccessible(page);
});

flow("lessons.record", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url(), param: "lesson", name: "Check the bank's cut-off time before retrying", noun: "lesson", from: "/api/lesson", phone });
  assert.equal(await fact(page, "Recurrences"), "3");
  assert.deepEqual(await panel(page).getByRole("list", { name: "3 recurrences" }).getByRole("link").allTextContents(), ["Retry payouts after bank timeout", "Bank B timeout log review", "Payout batch settlement check"]);
  await panel(page).getByText("The whole story of check-bank-cutoff-times.").waitFor();
  assert.equal(await fact(page, "Words in a message"), "“payout”, “bank”");
  await panel(page).getByRole("button", { name: `Copy content/vault/lessons/${CUTOFF}/README.md` }).waitFor();
  // At the end nothing lies under the buttons at the foot, where a part of a time would count as a target that is too small.
  if (phone) await page.locator(".app").evaluate((e) => {
    e.scrollTo(0, e.scrollHeight);
    if (!e.scrollTop) throw new Error("the page did not scroll");
  });
  await expectAccessible(page);
});

flow("lessons.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const q of ["", `?lesson=${CUTOFF}`]) {
      await go(url(q));
      await expectNotClipped(page);
      await expectTargets(page, { scope: "main", allow: ".dodd-row" });
      const ids = await page.locator(".dodd-row > [data-part='key']").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
      assert.ok(ids.length > 0 && Math.max(...ids) < 24, `at ${width}px an id stands on two lines`);
      if (q) assert.ok((await panel(page).getByRole("link", { name: "Bank B timeout log review" }).boundingBox()).height >= 44);
      const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main, .dodd-panel")].map((e) => e.scrollWidth - e.clientWidth)));
      assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
    }
  }
  await restoring([lessonFile(ws, PRS)], async () => {
    await go(url(`?lesson=${PRS}`));
    await button(page, "Mark verified").waitFor();
    await settled(page);
    await afterWrite(page, dashboard.base, () => button(page, "Mark verified").tap());
    await expectToastAbove(page, "“Keep pull requests scoped to one task” is verified today.");
    // A keyboard of 300px lifts the buttons, and the message with them.
    const keyboard = (open) => page.evaluate((open) => {
      if (open) Object.defineProperty(visualViewport, "height", { configurable: true, get: () => innerHeight - 300 });
      else delete visualViewport.height;
      visualViewport.dispatchEvent(new Event("resize"));
    }, open);
    const foot = panel(page).locator("> [data-part='footer']");
    const low = (await foot.boundingBox()).y;
    await keyboard(true);
    await eventually(async () => assert.ok((await foot.boundingBox()).y < low - 200, "the buttons stand above the keyboard"));
    await eventually(() => expectToastAbove(page, "“Keep pull requests scoped to one task” is verified today."));
    await keyboard(false);
    await page.locator(".topbar [data-part='back']").tap();
    await panel(page).waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-bottom")), "", "without the panel a message stands at the bottom again");
  });
  await go(url());
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  // Back closes the choices, which lie over the page, and leaves the page, its open filters and the address as they are.
  const [status, option] = [page.getByRole("combobox", { name: "Status", exact: true }), page.getByRole("option", { name: "Never used", exact: true })];
  await status.click();
  await option.waitFor();
  await settled(page);
  await escapeIsBack(page);
  await page.keyboard.press("Escape");
  await option.waitFor({ state: "hidden" });
  assert.deepEqual([await status.isVisible(), page.url()], [true, url()]);
  await status.click();
  await option.click();
  await eventually(() => assert.equal(query(page), "?status=unused"));
  assert.deepEqual(await expectCount(page), [2, 11]);
});

flow("lessons.address", desktop, async ({ page, go }) => {
  for (const [q, n] of [["?q=payout", 0], ["?q=bank", 3], ["?q=webhook+replay", 1], ["?status=recurring", 3], ["?status=waiting", 1], ["?status=inactive", 1], ["?category=topic", 1], ["?category=topic&status=recurring", 0], ["?status=nonsense", 0]]) {
    await go(url(q));
    assert.equal((await expectCount(page))[0], n, q);
  }
  await page.goto("about:blank");
  await go(url());
  await page.getByRole("combobox", { name: "Status", exact: true }).click();
  await page.getByRole("option", { name: "Working", exact: true }).click();
  await eventually(() => assert.equal(query(page), "?status=working"));
  await page.getByRole("combobox", { name: "Category", exact: true }).click();
  await page.getByRole("option", { name: "Topic", exact: true }).click();
  await eventually(() => assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { status: "working", category: "topic" }));
  await page.reload();
  await settle(page);
  assert.deepEqual(await links(page).allTextContents(), ["Round EU VAT line items at invoice total"], "a reload shows the same");
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));

  // The tabs of the page before this one. What waited there is decided in Review.
  for (const [old, now] of [["?tab=lessons", ""], ["?tab=recurring", "?status=recurring"], ["?tab=recurring&suggested=accept", "?status=recurring"]]) {
    await go(url(old));
    await eventually(() => assert.equal(page.url(), url(now), old));
    await expectCount(page);
  }
  await go(url("?tab=queue"));
  assert.equal(new URL(page.url()).pathname, "/review");
  await rows(page).filter({ hasText: "Ask before a refund above the limit" }).waitFor();
  assert.equal(await rows(page).count(), 2, "only the candidates");
  for (const old of [url("?candidate=c2"), url("?tab=queue&candidate=c2")]) {
    await go(old);
    assert.equal(new URL(page.url()).searchParams.get("item"), "candidate:c2", old);
    await page.locator(".dodd-panel").getByRole("heading", { name: "Name the bank in every alert" }).waitFor();
  }
  // From the list, and Back.
  await go(url());
  await page.getByRole("link", { name: "2 lesson candidates wait" }).click();
  await rows(page).filter({ hasText: "Name the bank in every alert" }).waitFor();
  await page.goBack();
  await eventually(() => assert.equal(page.url(), url()));
  await go(url("?lesson=never-there"));
  await panel(page).getByText("No lesson called “never-there”").waitFor();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(page.url(), url()));
  await go(url("?tab=pending"));
  await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("kind") === "lesson");
});

// Everything the owner could do with a lesson on the page before this one.
flow("lessons.actions", desktop, async ({ page, go }) => {
  await restoring([lessonFile(ws, CUTOFF), lessonFile(ws, PRS), lessonFile(ws, REFUNDS), stateFile(ws, "queue.json"), stateFile(ws, "activations.json")], async () => {
    await go(url());
    await row(page, PRS).click();
    await eventually(async () => assert.match(await fact(page, "Last verified"), / ago$/));
    await page.context().setOffline(true);
    await button(page, "Mark verified").press("Enter");
    await panel(page).getByText("Not marked verified: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.").waitFor();
    await page.context().setOffline(false);
    await afterWrite(page, dashboard.base, () => button(page, "Mark verified").press("Enter"));
    await eventually(async () => assert.equal(await fact(page, "Last verified"), "today"));
    assert.match(await said(page, PRS), /Working$/, "a check changes nothing else");
    assert.ok(await button(page, "Mark verified").evaluate((e) => e === document.activeElement), "focus after the check");
    // Again, with the date of today: nothing on the page changes, so a word says it.
    await expectToastAbove(page, "“Keep pull requests scoped to one task” is verified today.");

    // The answer comes once another lesson is open: the message still says which one was verified.
    await row(page, REFUNDS).click();
    await eventually(() => assert.equal(query(page), `?lesson=${REFUNDS}`));
    await eventually(async () => assert.match(await fact(page, "Last verified"), / ago$/));
    let answer;
    const held = new Promise((resolve) => { answer = resolve; });
    await page.route("**/api/lessons/*", async (r) => { await held; await r.continue(); }, { times: 1 });
    await button(page, "Mark verified").press("Enter");
    await row(page, CUTOFF).click();
    await eventually(() => assert.equal(query(page), `?lesson=${CUTOFF}`));
    await button(page, STRONGER).waitFor();
    await afterWrite(page, dashboard.base, async () => answer());
    await expectToastAbove(page, "“Preserve idempotency keys across refund retries” is verified today.");
    await eventually(async () => assert.equal(await fact(page, "Recurrences"), "3"));
    assert.match(await panel(page).getByRole("link", { name: "Retry payouts after bank timeout" }).getAttribute("href"), /^\/library\?item=missions%2F/);
    await settled(page);
    // A question that comes up while somebody types isn't answered by the keys meant for the field, a held Enter included.
    const question = page.getByRole("alertdialog");
    await page.getByRole("searchbox", { name: "Search lessons" }).focus();
    await button(page, STRONGER).evaluate((b) => b.click()); // the focus stays in the field
    await question.waitFor();
    for (let i = 0; i < 3; i += 1) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.keyboard.type(" on ");
    await page.waitForTimeout(300);
    assert.equal(await question.count(), 1, "typing on answered a question");
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    // After a press of the button it opens on Cancel.
    await button(page, STRONGER).click();
    await eventually(async () => assert.ok(await question.getByRole("button", { name: "Cancel", exact: true }).evaluate((b) => b === document.activeElement), "a question after a press opens on Cancel"));
    await question.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    assert.match(await said(page, CUTOFF), /Recurring$/, "Cancel changes nothing");
    await panel(page).getByRole("heading", { name: "Proposed: Always" }).waitFor();
    await panel(page).getByText("Its problem came back 3 times, once after a session got it, so a reminder alone is not enough.").waitFor();
    // An answer that the change waits: the page says so.
    await page.route("**/api/lessons/*", (r) => r.fulfill({ json: { approved: false, pending: true } }), { times: 1 });
    await button(page, STRONGER).click();
    await page.getByRole("alertdialog").getByRole("button", { name: STRONGER, exact: true }).press("Enter");
    await expectToastAbove(page, "The change of “Check the bank's cut-off time before retrying” is saved. It now waits for your approval.");
    await button(page, STRONGER).click();
    await afterWrite(page, dashboard.base, () => page.getByRole("alertdialog").getByRole("button", { name: STRONGER, exact: true }).press("Enter"));
    await eventually(async () => assert.match(await said(page, CUTOFF), /Always 18 deliveries 0 recurrences 2h ago Working$/));
    await eventually(async () => assert.equal(await fact(page, "Recurrences"), "3, 0 since it was made stronger"));
    assert.equal(await button(page, STRONGER).count(), 0);
    assert.ok(await button(page, "Mark verified").evaluate((e) => e === document.activeElement), "focus after the change, whose button is gone");

    // Gone while it is open: the press is refused, and then there is nothing left to press.
    await row(page, REFUNDS).click();
    await eventually(() => assert.equal(query(page), `?lesson=${REFUNDS}`));
    await eventually(async () => assert.match(await fact(page, "Last verified"), /today|ago$/));
    await settled(page); // a press right after the one that opened it counts as its second one
    await panel(page).getByText("Which tool calls").click();
    await panel(page).getByText("^Bash$", { exact: true }).waitFor();
    await expectAccessible(page);
    await page.route("**/api/lessons/*", (r) => r.fulfill({ status: 404, json: { error: "There is no such lesson" } }), { times: 1 });
    await page.route("**/api/lesson?*", (r) => r.fulfill({ json: { missing: true, partial: [], counts: {}, asOf: new Date().toISOString() } }));
    await button(page, "Mark verified").press("Enter");
    await panel(page).getByText("This lesson is not there any more.").waitFor();
    assert.equal(await button(page, "Mark verified").count(), 0, "no press that can't work");
    assert.ok(await panel(page).evaluate((e) => e.contains(document.activeElement)), "focus stays in the lesson");
    await page.unroute("**/api/lesson?*");

    await row(page, "check-eu-vat-rounding").click();
    await panel(page).getByRole("link", { name: "Review", exact: true }).waitFor();
    await settled(page);
    await panel(page).getByRole("link", { name: "Review", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("item") === "lesson:check-eu-vat-rounding");
    await page.locator(".dodd-panel").getByRole("heading", { name: "Round EU VAT line items at invoice total" }).waitFor();
  });
});

// The dashboard goes away right after a check: the page stays, and shows the new date once it is back.
flow("lessons.away", desktop, async ({ page, go }) => {
  await restoring([lessonFile(ws, PRS), stateFile(ws, "queue.json"), stateFile(ws, "activations.json")], async () => {
    await go(url(`?lesson=${PRS}`));
    await eventually(async () => assert.match(await fact(page, "Last verified"), / ago$/));
    await page.evaluate(() => { globalThis.same = true; });
    await page.route("**/*", (r) => (r.request().method() === "POST" ? r.continue() : r.abort()));
    await button(page, "Mark verified").press("Enter");
    await expectToastAbove(page, "“Keep pull requests scoped to one task” is verified today.");
    await page.waitForTimeout(1000); // Next would have left the page by then
    assert.equal(await page.evaluate(() => globalThis.same).catch(() => false), true);
    assert.match(await fact(page, "Last verified"), / ago$/);
    await page.unroute("**/*");
    await eventually(async () => assert.equal(await fact(page, "Last verified"), "today"), { timeout: 15_000 });
    assert.equal(await page.evaluate(() => globalThis.same), true);
  });
});

// What can't be read is named and is no 0, the rest stays; paused lessons are listed, and an empty list is empty.
flow("lessons.unreadable", desktop, async ({ page, go }) => {
  const folder = path.join(ws, "content", "vault", "lessons");
  const [log, queue, approvals] = ["fired.jsonl", "queue.json", "activations.json"].map((name) => stateFile(ws, name));
  const text = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ");
  try {
    await restoring([lessonFile(ws, PRS), lessonFile(ws, "name-the-ledger"), log, queue, approvals], async () => {
      writeLesson(ws, "no-summary", "No summary", { summary: "" });
      fs.writeFileSync(lessonFile(ws, PRS), "---\ntitle: a: b\n---\n");
      await go(url());
      await page.getByText("1 lesson can't be read: no-summary").waitFor();
      assert.match(await said(page, PRS), /Its file has a problem .*Working$/, "sessions still get the approved version");
      await row(page, PRS).click();
      await panel(page).getByText("Its file has a problem: the fields at its top are missing or damaged. Correct the file, the first one under Sources, or ask an agent to.").waitFor();
      assert.equal(await button(page, "Mark verified").count(), 0, "no press that can't work");
      await page.keyboard.press("Escape");
      await panel(page).waitFor({ state: "detached" });
      await page.getByText("Details").click();
      await page.getByText("content/vault/lessons/no-summary/README.md is not a valid lesson").waitFor();
      await expectAccessible(page);
      // Now the whole folder: the lessons from before stay, and the next read after the repair is right again.
      fs.renameSync(folder, path.join(root, "away"));
      fs.writeFileSync(folder, "");
      await retry(page);
      await page.getByText("Lessons can't be read now. These are the ones from before.").waitFor();
      assert.deepEqual(await expectCount(page), [11, 11]);
      fs.rmSync(folder);
      fs.renameSync(path.join(root, "away"), folder);
      fs.rmSync(path.dirname(lessonFile(ws, "no-summary")), { recursive: true });
      await retry(page);
      await eventually(async () => assert.equal(await page.getByText("can't be read").count(), 0));

      // A folder in place of a lesson's file: an approved one stays, a new one is named, and neither was removed.
      for (const id of [PRS, "name-the-ledger"]) {
        fs.rmSync(lessonFile(ws, id));
        fs.mkdirSync(lessonFile(ws, id));
      }
      await go(url("?lesson=name-the-ledger"));
      await page.getByText(/^2 lessons can't be read: /).waitFor();
      await panel(page).getByText("This lesson can't be read").waitFor();
      await settled(page);
      await panel(page).getByText("Details").click();
      await panel(page).getByText(/name-the-ledger\/README\.md can't be read: .* No session gets it/).waitFor();
      assert.match(await said(page, PRS), /Its file can't be read .*Working$/);
      assert.deepEqual(await expectCount(page), [10, 10]);

      fs.rmdirSync(lessonFile(ws, "name-the-ledger"));
      writeLesson(ws, "name-the-ledger", "Name the ledger in every correction");
      fs.rmdirSync(lessonFile(ws, PRS));
      fs.writeFileSync(lessonFile(ws, PRS), "---\ntitle: a: b\n---\n");
      fs.rmSync(log);
      fs.mkdirSync(log);
      fs.writeFileSync(queue, "{");
      await go(url());
      await page.getByText("Some of this page can't be read: Deliveries, Candidates and recurrences").waitFor();
      assert.match(await said(page, CUTOFF), /– deliveries – recurrences – .*Unknown$/);
      assert.deepEqual(await expectCount(page), [11, 11]);
      assert.ok(!/ in 14 days/.test(await page.locator(".topbar").innerText()), "no sum of what is not known");
      assert.equal(await page.getByRole("link", { name: /lesson candidate/ }).count(), 0, "how many wait is not known, and the message above says so");
      assert.ok(!(await text()).includes(root), "no path of this computer");

      fs.writeFileSync(approvals, "{");
      await go(url());
      await page.getByText("Lessons are paused on this machine. The record of approved lessons is damaged or can't be read").waitFor();
      fs.rmSync(approvals);
      await go(url());
      await page.getByText("Lessons are paused on this machine. No lesson is approved here yet").waitFor();
      await page.getByText(`can't be read: Deliveries, Candidates and recurrences, ${PRS}`).waitFor();
      assert.deepEqual(await heads(page), ["Waiting for approval · 10"], "all but the one whose file is not valid now");
      await expectAccessible(page);
      await page.locator(".dodd-page .dodd-alert").getByRole("link", { name: "Review" }).click();
      await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("kind") === "lesson");
    });
    fs.renameSync(folder, path.join(root, "away"));
    fs.writeFileSync(folder, "");
    await go(url());
    await page.getByText("Lessons can't be read", { exact: true }).waitFor();
    assert.equal(await page.getByText("No lessons yet").count(), 0);
    // Approved lessons whose files are gone stay until the owner approves that; without an approval there are none.
    fs.rmSync(folder);
    await retry(page);
    await eventually(async () => assert.match(await said(page, CUTOFF), /Its removal waits for approval/));
    await restoring([approvals], async () => {
      fs.rmSync(approvals);
      await go(url());
      await page.getByText("No lessons yet. A candidate becomes one when you accept it.").waitFor();
      assert.equal(await page.getByText("Lessons are paused").count(), 0);
    });
  } finally {
    fs.rmSync(path.join(folder, "no-summary"), { recursive: true, force: true });
    if (fs.existsSync(path.join(root, "away"))) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(path.join(root, "away"), folder);
    }
  }
});

flow("lessons.widths", desktop, async ({ page, go }) => {
  await go(url());
  await expectWidths(page);
  await go(url(`?lesson=${CUTOFF}`));
  for (const width of [1280, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    await expectNotClipped(page);
    const box = await page.evaluate(() => {
      const [list, side] = ["list", "panel"].map((part) => document.querySelector(`.dodd-page > [data-part='${part}']`).getBoundingClientRect());
      const main = document.querySelector("main").getBoundingClientRect();
      return { apart: side.left - list.right, end: innerWidth - side.right, top: side.top - main.top, bottom: innerHeight - side.bottom, over: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(box.apart >= 0 && Math.abs(box.end) < 1 && Math.abs(box.top) < 2 && Math.abs(box.bottom) < 2 && box.over < 1, `at ${width}px: ${JSON.stringify(box)}`);
  }
});
