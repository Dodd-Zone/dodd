// The page of a round of questions (components/review/round), over made-up workspaces: typing in two windows and over a reload, taking the
// recommendations, the look, sending a part, changing a sent answer before and after it was read, a question withdrawn while the page is open,
// a damaged file, and dismissing. Its files change here as an agent's tools change them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { put } from "../fixtures/review.mjs";
import { addRound, editRound, readDrafts, readRound, spoil, typeAnswers, TYPED } from "../fixtures/rounds.mjs";
import { expectNotClipped, expectReachable, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, links } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-round-"))), ws = path.join(root, "ws");
const both = { server: "empty" }, desktop = { server: "empty", kinds: ["desktop"] };
let dashboard, n = 0;
before(async () => {
  const made = spawnSync(process.execPath, ["--import", "tsx", path.join(APP, "e2e", "fixtures", "review.mjs"), ws, "stores"], { cwd: APP, encoding: "utf8", windowsHide: true });
  assert.equal(made.status, 0, made.stderr);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: APP, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", DODD_GH_BIN: path.join(root, "no-gh.mjs"), ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** All of it can be seen and pressed: nothing lies over it, and it isn't outside the window. */
const expectInView = (what, words) => eventually(async () => assert.ok(await what.evaluate((e) => {
  const { left, right, top, bottom } = e.getBoundingClientRect();
  return top >= 0 && bottom <= innerHeight && right <= innerWidth && e.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
}), words));
/** A round of its own for each test. */
const round = (typed) => {
  const id = addRound(ws, `R-round${String(++n).padStart(3, "0")}`);
  if (typed) typeAnswers(ws, typed, id);
  return { id, url: `${dashboard.base}/review/round/${id}` };
};
const q = (page, number) => page.locator(`#question-${number}`);
const status = (page, number) => q(page, number).locator(".qf-head .dodd-status").innerText();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const figure = (page) => page.locator(".qf-progress > span[aria-hidden]").innerText();
const press = async (page, name) => { await button(page, name).waitFor(); await settled(page); await button(page, name).click(); };
const answer = (number, value) => (r) => { const one = r.questions[number - 1]; one.answer = { choices: [value], at: new Date().toISOString(), by: "me" }; };

flow("review.round.answer", both, async ({ page, phone, go }) => {
  const { id, url } = round(TYPED);
  await go(url);
  await eventually(async () => assert.equal(await figure(page), "3 of 8 answered, 1 to discuss"));
  await expectAccessible(page);
  await expectNotClipped(page);
  await expectReachable(page);
  if (phone) await expectTargets(page, { scope: ".qf", allow: "p a" });
  // Taken: only the open ones with a recommendation. Nothing goes before the look.
  await press(page, "Take all recommendations");
  await page.getByText("Nothing is sent yet.").waitFor();
  await expectAccessible(page);
  await expectNotClipped(page);
  const sections = await page.locator(".qf .dodd-panel-section h3, .qf .dodd-panel-section h2").allInnerTexts();
  assert.deepEqual(sections, ["Recommendations you just took", "Your own answers", "To discuss before deciding", "Stays open"]);
  assert.ok(readRound(ws, id).questions.every((one) => !one.answer && !one.talk));
  await press(page, "Undo");
  await eventually(async () => assert.equal(await button(page, "Send 4 of 8").count(), 1));
  assert.deepEqual(Object.keys(readDrafts(ws, id)).sort(), ["1", "2", "4", "6"], "the owner's own answers stay");
  await page.getByRole("button", { name: "Change: What should the app be called?" }).click();
  await eventually(async () => assert.equal(await q(page, 4).locator("textarea").evaluate((e) => e === document.activeElement), true, "the focus is on the question"));
  await q(page, 4).locator("textarea").fill("Bookshelf");
  // Pressed at once: what is still on its way is waited for.
  await button(page, "Look and send").click();
  await page.locator(".qf-answer", { hasText: "Bookshelf" }).waitFor();
  await press(page, "Send 4 of 8");
  await page.getByText(/You sent 4 of 8 at .* Claude Code reads them when its session goes on; Dodd can't wake it\. The other 4 stay here for you\./).waitFor();
  const stored = readRound(ws, id);
  assert.deepEqual([stored.questions[3].answer.text, stored.questions[3].answer.by, stored.questions[5].talk[0].text, stored.questions[2].answer], ["Bookshelf", "me", TYPED[6].note, undefined]);
  assert.equal(await status(page, 6), "Sent, to discuss");
  await button(page, "Copy a line for the agent").waitFor();

  // Changed before it was read, and not after.
  await q(page, 1).getByRole("button", { name: /^Change the answer/ }).click();
  await q(page, 1).getByRole("radio", { name: /As an app on the phone/ }).check();
  await eventually(async () => assert.equal(await status(page, 1), "Changed, not sent"));
  await press(page, "Look and send");
  await page.getByText("In place of what you sent: “In the browser”").waitFor();
  await press(page, "Send 1 of 8");
  await eventually(() => assert.deepEqual([readRound(ws, id).questions[0].answer.choices, readRound(ws, id).questions[0].answer.changed], [["As an app on the phone"], true]));
  editRound(ws, (r) => {
    r.questions[0].answer.read = { at: new Date().toISOString(), by: "claude-code" };
    r.questions[5].talk.push({ by: "agent", name: "claude-code", text: "About 4 € a month.\n<img src=x onerror=alert(1)>", at: new Date().toISOString() });
  }, id);
  await q(page, 1).getByText(/Claude Code read it at .* can't be changed any more/).waitFor();
  assert.equal(await q(page, 1).getByRole("button").count(), 0);
  // The reply is text, and the question is open again.
  await q(page, 6).getByText("<img src=x onerror=alert(1)>").waitFor();
  assert.equal(await q(page, 6).locator("img").count(), 0);
  assert.equal(await status(page, 6), "Open, with a reply");
});

flow("review.round.windows", desktop, async ({ page, ctx, go }) => {
  const { id, url } = round();
  const second = await ctx.newPage();
  await go(url);
  await second.goto(url);
  const mine = q(page, 4).locator("textarea"), other = q(second, 4).locator("textarea");
  await mine.fill("Shelf");
  await eventually(async () => assert.equal(await other.inputValue(), "Shelf", "the second window shows it"));
  // Both type at the same moment: the later one is told, and nothing is lost.
  let go2;
  const held = new Promise((r) => { go2 = r; });
  await second.route("**/api/rounds/draft", async (route) => { await held; await route.continue(); });
  await other.fill("Pages");
  await mine.fill("Shelves");
  await eventually(() => assert.equal(readDrafts(ws, id)[4]?.text, "Shelves"));
  go2();
  await second.getByText("Another window changed this answer. Yours: “Pages”. The other: “Shelves”.").waitFor();
  assert.equal(await other.inputValue(), "Pages");
  await button(second, "Keep mine").click();
  await eventually(async () => assert.equal(await mine.inputValue(), "Pages"));
  // A look that isn't true any more sends nothing.
  await press(page, "Look and send");
  await second.unroute("**/api/rounds/draft");
  await other.fill("Later");
  await eventually(() => assert.equal(readDrafts(ws, id)[4]?.text, "Later"));
  await press(page, "Send 1 of 8");
  await page.getByText(/Question 4 was changed in another window or by the agent\. Look through it again\./).waitFor();
  assert.equal(readRound(ws, id).questions[3].answer, undefined);
  await page.locator(".qf-answer", { hasText: "Later" }).waitFor();
});

flow("review.round.kept", both, async ({ page, phone, go }) => {
  const { id, url } = round({ 1: { choices: ["In the browser"], discuss: true, note: "Why?" } });
  await go(url);
  // It arrives, and the dashboard's answer is lost on the way back: the page reads the round again.
  // In the page itself: a request that the test sends in its place isn't the owner's press, and the dashboard refuses it.
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (...args) => { const res = await real(...args); if (String(args[0]).endsWith("/api/rounds/send")) throw new TypeError("Failed to fetch"); return res; };
  });
  await press(page, "Look and send");
  await press(page, "Send 1 of 8");
  await q(page, 1).getByText("Your answer waits here and isn't sent: “In the browser”").waitFor();
  assert.deepEqual([readRound(ws, id).questions[0].talk[0].text, readRound(ws, id).questions[0].answer], ["Why?", undefined]);
  assert.equal(await status(page, 1), "Sent, to discuss");
  assert.equal(await figure(page), "0 of 8 answered, 1 to discuss");
  if (!phone) {
    // Decided before the reply: the answer that waited is the answer, without choosing it again.
    await q(page, 1).getByRole("button", { name: /^Decide it now/ }).click();
    await eventually(async () => assert.equal(await status(page, 1), "Answered"));
    await eventually(() => assert.deepEqual([readDrafts(ws, id)[1]?.choices, readDrafts(ws, id)[1]?.beside], [["In the browser"], undefined]));
    return;
  }
  await expectNotClipped(page);
  editRound(ws, (r) => { r.questions[0].talk.push({ by: "agent", name: "claude-code", text: "It works everywhere.", at: new Date().toISOString() }); }, id);
  await eventually(async () => assert.equal(await status(page, 1), "Answered before the reply"));
  assert.equal(await q(page, 1).getByRole("radio", { name: /In the browser/ }).isChecked(), true);
});

flow("review.round.closed", both, async ({ page, go }) => {
  const { id, url } = round({ 4: { text: "Shelf", note: "Or shorter" } });
  editRound(ws, answer(1, "In the browser"), id);
  await go(url);
  await press(page, "Dismiss this round");
  await settled(page);
  await button(page, "Dismiss").click();
  await page.getByText(/^You dismissed this round at/).waitFor();
  await q(page, 4).getByText("You had typed this, and it was not sent: “Shelf”, with the note “Or shorter”").waitFor();
  // What was sent and not read can still be changed, but not discussed.
  await q(page, 1).getByRole("button", { name: /^Change the answer/ }).click();
  await q(page, 1).getByRole("radio", { name: /As an app on the phone/ }).check();
  assert.equal(await q(page, 1).getByRole("checkbox", { name: "Discuss before deciding" }).count(), 0);
  await press(page, "Look and send");
  await press(page, "Send 1 of 1");
  await eventually(() => assert.deepEqual(readRound(ws, id).questions[0].answer.choices, ["As an app on the phone"]));
});

flow("review.round.reload", both, async ({ page, go }) => {
  const { id, url } = round();
  await go(url);
  // Loaded again before it was saved, while the dashboard doesn't answer.
  await page.route("**/api/rounds/draft", (route) => route.abort());
  await q(page, 4).locator("textarea").fill("Shelf");
  await q(page, 4).getByText(/^Not saved yet/).waitFor();
  assert.deepEqual(readDrafts(ws, id), {});
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await eventually(async () => assert.equal(await q(page, 4).locator("textarea").inputValue(), "Shelf"));
  await page.unroute("**/api/rounds/draft");
  await eventually(() => assert.equal(readDrafts(ws, id)[4]?.text, "Shelf"));
  await q(page, 4).getByText(/^Not saved yet/).waitFor({ state: "detached" });
  // Withdrawn while the page is open, with something typed.
  editRound(ws, (r) => { r.questions[3].withdrawn = { at: new Date().toISOString(), reason: "The name is settled.", by: "agent", name: "claude-code" }; }, id);
  await q(page, 4).getByText(/Claude Code took it back at .*: The name is settled\./).waitFor();
  await q(page, 4).getByText("You had typed this, and it was not sent: “Shelf”").waitFor();
  assert.equal(await figure(page), "0 of 7 answered");
  // The file is damaged while it is open: what is there stays, and it is said.
  spoil(ws, id);
  await page.locator(".dodd-panel [data-tone='error']").first().waitFor();
  await q(page, 1).waitFor();
  await go(url);
  await page.getByText("This round of questions can't be read").waitFor();
  assert.equal(await page.locator(".qf-question").count(), 0);
});

// Left before the page has read itself again: Back draws it from its first reading, and what was typed since still stands there.
flow("review.round.back", both, async ({ page, go }) => {
  const { id, url } = round(), text = q(page, 4).locator("textarea"), choice = q(page, 1).getByRole("radio", { name: /As an app on the phone/ });
  const away = async () => { await page.locator("a[href='/tasks']:visible").first().click(); await page.waitForURL("**/tasks"); await text.waitFor({ state: "detached" }); };
  const back = async () => { await page.goBack(); await page.waitForURL(url); await text.waitFor(); };
  const saved = (words) => eventually(() => assert.equal(readDrafts(ws, id)[4]?.text, words));
  const noWarning = async () => assert.equal(await page.getByText("Another window changed this answer").count(), 0);
  await page.route("**/api/rounds/events", (route) => route.abort()); // or a quick machine reads it again before it is left
  await go(url);
  await settled(page);
  await choice.check();
  await text.fill("Shelf");
  await away();
  await saved("Shelf");
  await back();
  assert.deepEqual([await text.inputValue(), await choice.isChecked()], ["Shelf", true]);
  await text.fill("Shelves");
  await saved("Shelves");
  await noWarning();
  // Left while the first letters are on their way: the rest is sent after them, not beside them.
  let arrive, asked = 0;
  const held = new Promise((r) => { arrive = r; });
  await page.route("**/api/rounds/draft", async (route) => { asked++; await held; await route.continue(); });
  await text.fill("Book");
  await eventually(() => assert.equal(asked, 1));
  await text.fill("Bookshelf");
  await away();
  await back();
  assert.equal(await text.inputValue(), "Bookshelf");
  arrive();
  await saved("Bookshelf");
  await text.fill("Bookshelves");
  await saved("Bookshelves");
  await noWarning();
  // Really changed in another window meanwhile: that is still said, and nothing is replaced.
  await away();
  typeAnswers(ws, { 4: { key: "other", text: "Pages" } }, id);
  await back();
  await text.fill("Shelf");
  await page.getByText("Another window changed this answer. Yours: “Shelf”. The other: “Pages”.").waitFor();
  assert.equal(readDrafts(ws, id)[4].text, "Pages");
  await button(page, "Take the other").click();
  await eventually(async () => assert.equal(await text.inputValue(), "Pages"));
});

flow("review.round.keys", desktop, async ({ page, go }) => {
  const { id, url } = round();
  await go(url);
  await button(page, "Next open question").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await eventually(() => assert.deepEqual(readDrafts(ws, id)[1]?.choices, ["In the browser"]));
  await page.keyboard.press("ArrowDown");
  await eventually(() => assert.deepEqual(readDrafts(ws, id)[1]?.choices, ["As an app on the phone"]));
  assert.equal(await q(page, 3).getByRole("radio", { name: "On the device Recommended", exact: true }).count(), 1, "the name is the answer, the rest is its description");
  await button(page, "Look and send").press("Enter");
  await button(page, "Send 1 of 8").press("Enter");
  await eventually(() => assert.deepEqual(readRound(ws, id).questions[0].answer?.choices, ["As an app on the phone"]));
});

flow("review.round.note", both, async ({ page, phone, go }) => {
  const { id, url } = round(), one = q(page, 1), note = one.getByRole("textbox"), press = (name) => one.getByRole("button", { name }).click();
  const focused = (name) => eventually(async () => assert.match(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), name));
  await go(url);
  await settled(page);
  // Begun and left again: the page is as it was, and nothing is kept.
  await press(/^Add a note/);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "#question-1", allow: "p a" });
  await press(/^Cancel the note/);
  await note.waitFor({ state: "detached" });
  await focused(/^Add a note/);
  assert.equal(await one.getByRole("button", { name: /^Bring the note back/ }).count(), 0, "there was none");
  assert.equal(readDrafts(ws, id)["1"], undefined);
  // One with words is taken away with one press, too, and can come back. The answer beside it stays.
  await one.getByRole("radio", { name: /In the browser/ }).check();
  await press(/^Add a note/);
  await note.fill("Only if it works offline.");
  await eventually(() => assert.equal(readDrafts(ws, id)["1"]?.note, "Only if it works offline."));
  await press(/^Remove the note/);
  await eventually(() => assert.deepEqual([readDrafts(ws, id)["1"].note, readDrafts(ws, id)["1"].choices], [undefined, ["In the browser"]]));
  await focused(/^Add a note/);
  await expectNotClipped(page);
  const back = one.getByRole("button", { name: /^Bring the note back/ });
  await back.scrollIntoViewIfNeeded();
  const { y } = await one.boundingBox();
  await back.press("Enter"); // by key: the same press must not also type into the note
  await eventually(() => assert.equal(readDrafts(ws, id)["1"]?.note, "Only if it works offline."));
  assert.equal(await note.inputValue(), "Only if it works offline.");
  // The focus is in the note that came back, the next Tab goes on from there, and the page stays where it was.
  await focused(/^Your note/);
  assert.equal(await note.evaluate((e) => e.selectionStart), "Only if it works offline.".length, "typing goes on after the last letter");
  await page.keyboard.press("Tab");
  await focused(/^Remove the note/);
  assert.equal((await one.boundingBox()).y, y, "the page didn't move");
  // Taken away at once after typing, before that was saved: the note doesn't come back by itself.
  await note.fill("Never mind");
  await press(/^Remove the note/);
  await page.waitForTimeout(1500);
  assert.equal(readDrafts(ws, id)["1"].note, undefined);
});

// The button that was pressed goes away: the focus stays on its question, and the next Tab goes on from there.
flow("review.round.focus", both, async ({ page, phone, go }) => {
  const { id, url } = round({ 1: { choices: ["In the browser"] } });
  const on = (locator) => eventually(async () => assert.equal(await locator.evaluate((e) => e === document.activeElement), true));
  const by = (number, name) => q(page, number).getByRole("button", { name });
  /** Tab goes forward from where the focus is, not from the top of the page. */
  const next = async () => {
    const was = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press("Tab");
    assert.equal(await was.evaluate((e) => e !== document.body && Boolean(e.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING)), true, "Tab goes on from there");
  };
  await go(url);
  await settled(page);
  for (const number of [1, 5, 8]) {
    const first = q(page, number).getByRole("radio").first();
    await first.press("Space");
    await by(number, /^Clear the answer/).press("Enter");
    await on(first);
    await next();
  }
  editRound(ws, (r) => { for (const [number, choice] of [[1, "In the browser"], [5, "The newest pages"], [8, "It is switched off on the same day"]]) answer(number, choice)(r); }, id);
  await go(url);
  await settled(page);
  for (const [number, chosen] of [[1, "In the browser"], [5, "The newest pages"], [8, "It is switched off on the same day"]]) {
    await by(number, /^Change the answer/).press("Enter");
    await on(q(page, number).getByRole("radio", { name: chosen }));
    await next();
    await settled(page);
    await by(number, "Keep what was sent").press("Enter");
    await on(by(number, /^Change the answer/));
    await next();
  }
  // A changed draft kept over a reload: with the answer cleared no field is left, only the button that opens them.
  await by(1, /^Change the answer/).press("Enter");
  await q(page, 1).getByRole("radio", { name: "As an app on the phone" }).press("Space");
  await eventually(() => assert.deepEqual(readDrafts(ws, id)[1]?.choices, ["As an app on the phone"]));
  await go(url);
  await settled(page);
  await by(1, /^Clear the answer/).press("Enter");
  await on(by(1, /^Change the answer/));

  // "Use this" by key: on in the text, behind its last letter. With a finger the field is left alone, or the phone's keyboard would open.
  editRound(ws, (r) => { r.questions.find((one) => one.id === "4").recommended = "Shelf"; }, id);
  await go(url);
  await settled(page);
  const text = q(page, 4).getByRole("textbox").first(), use = by(4, "Use this");
  if (phone) await use.tap();
  else await use.press("Enter");
  await eventually(async () => assert.equal(await text.inputValue(), "Shelf"));
  await use.waitFor({ state: "detached" });
  if (phone) assert.equal(await text.evaluate((e) => e === document.activeElement), false, "no keyboard opens");
  else {
    await on(text);
    assert.equal(await text.evaluate((e) => e.selectionStart), "Shelf".length);
  }
});

flow("review.round.document", both, async ({ page, phone, go }) => {
  const { id, url } = round();
  editRound(ws, (r) => { r.document = { path: "content/missions/reading-list/evidence/two-ways.md", title: "The plan for version 2" }; }, id);
  await go(url);
  await settled(page);
  // On a phone the link takes a finger's tap over 44px; on a desktop it is its line, as before.
  const tap = await q(page, 3).locator("a[aria-expanded]").evaluate((a) => {
    a.scrollIntoView({ block: "center" });
    const { left, top, bottom } = a.getBoundingClientRect();
    let hit = 0;
    for (let y = top - 30; y < bottom + 30; y++) if (a.contains(document.elementFromPoint(left + 8, y))) hit++;
    return hit;
  });
  assert.ok(phone ? tap >= 44 : tap < 24, `the link takes a tap over ${tap}px`);
  await q(page, 3).getByRole("link", { name: "Two ways to keep the pages, compared" }).click();
  const document = page.getByRole("complementary", { name: "Linked document" });
  await document.getByText("0.1 seconds").waitFor();
  assert.equal(await q(page, 3).isVisible(), !phone, "on a phone it is the page");
  await expectInView(document.getByRole("heading", { name: "Two ways to keep the pages, compared" }), "it begins at its top");
  await expectNotClipped(page);
  if (phone) await page.locator(".topbar [data-part='back']").click();
  else await document.getByRole("button", { name: "Close the document" }).click();
  await document.waitFor({ state: "detached" });
  await expectInView(q(page, 3).locator("a[aria-expanded]"), "back at the link");
  // The browser's own Back does the same.
  await q(page, 3).locator("a[aria-expanded]").click();
  await document.getByText("0.1 seconds").waitFor();
  await page.goBack();
  await document.waitFor({ state: "detached" });
  await expectInView(q(page, 3).locator("a[aria-expanded]"), "back at the link with the browser's Back");
  // The one of the whole round stands above the questions, not in one of them.
  const plan = page.getByRole("link", { name: "The plan for version 2" });
  assert.equal(await page.locator(".qf-question").filter({ has: plan }).count(), 0);
  await plan.click();
  await document.getByRole("heading", { name: "The plan for version 2" }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("document"), "round");
  await document.getByRole("button", { name: "Close the document" }).click();
  await document.waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await plan.evaluate((e) => e === document.activeElement), true, "the focus is on its link"));
});

flow("review.round.document-place", desktop, async ({ page, go, shot }) => {
  const { url } = round(), document = page.getByRole("complementary", { name: "Linked document" }), popup = page.getByRole("dialog", { name: "Two ways to keep the pages, compared" });
  put(ws, "content/missions/reading-list/evidence/two-ways.md", `# Two ways\n\n${Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the comparison.`).join("\n\n")}\n`);
  const link = (number) => q(page, number).locator("a[aria-expanded]"), top = (where) => where.evaluate((e) => Math.round(e.getBoundingClientRect().top));
  const close = document.getByRole("button", { name: "Close the document" });
  // Where both have room it stands beside the questions, at a width of its own, and comes along while they scroll.
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await go(url);
    await settled(page);
    await link(3).scrollIntoViewIfNeeded();
    const before = await top(link(3)), kind = () => page.locator("main").evaluate((e) => getComputedStyle(e).containerType), was = await kind();
    await link(3).click();
    await document.getByText("Line 1 of the comparison.").waitFor();
    assert.ok(Math.abs((await top(link(3))) - before) <= 2, `${width}: the question stays where it was pressed`);
    assert.equal(await kind(), was, `${width}: Firefox keeps the place only while this stays the same`);
    const box = await document.boundingBox(), questions = await page.locator(".qf-questions").boundingBox();
    assert.ok(box.width >= 480 && questions.width >= 480 && box.x >= questions.x + questions.width, `${width}: ${JSON.stringify([box, questions])}`);
    for (const number of [8, 1, 5]) {
      await q(page, number).evaluate((e) => e.scrollIntoView({ block: "center" }));
      await expectInView(close, `${width}: the cross at question ${number}`);
      assert.ok(await document.locator(".dodd-document").evaluate((e) => { const { top, bottom } = e.getBoundingClientRect(); return Math.min(bottom, innerHeight) - Math.max(top, 0) > 400; }), `${width}: the text at question ${number}`);
    }
    // Its last line can be reached, over the bar at the lower edge.
    await document.getByText("Line 60 of the comparison.").evaluate((e) => e.scrollIntoView({ block: "end" }));
    await expectInView(document.getByText("Line 60 of the comparison."), `${width}: the last line`);
    await shot(`beside-${width}`);
    // The reader has gone on: closing it leaves the page where it is.
    const place = await top(q(page, 5));
    await close.click();
    await document.waitFor({ state: "detached" });
    await settled(page);
    assert.ok(Math.abs((await top(q(page, 5))) - place) <= 2, `${width}: the page stays`);
  }
  // In a low window the bar isn't at the edge but after the last question: the title and the cross stay there, too.
  await page.setViewportSize({ width: 1280, height: 500 });
  await go(`${url}?document=3`);
  await document.getByText("Line 1 of the comparison.").waitFor();
  for (const end of [false, true]) {
    await page.locator(".page-container").evaluate((e, end) => { e.scrollTop = end ? e.scrollHeight : 0; }, end);
    await expectInView(close, `the cross in a low window, ${end ? "end" : "top"} of the page`);
  }
  // Where they don't have the room it is a pop-up, and the questions behind it stay as they are.
  for (const width of [800, 1024, 1240]) {
    await page.setViewportSize({ width, height: 800 });
    await go(url);
    await settled(page);
    await link(3).scrollIntoViewIfNeeded();
    const before = await top(link(3));
    await link(3).click();
    await popup.getByText("Line 1 of the comparison.").waitFor();
    await expectNotClipped(page);
    await shot(`over-${width}`);
    await popup.getByText("Line 60 of the comparison.").evaluate((e) => e.scrollIntoView({ block: "end" }));
    if (width === 1024) await page.keyboard.press("Escape"); else await popup.getByRole("button", { name: "Close", exact: true }).click();
    await popup.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).searchParams.get("document"), null);
    assert.equal(await top(link(3)), before, `${width}: the page stays`);
  }
  // A window that gets smaller while it is open.
  await page.setViewportSize({ width: 1440, height: 800 });
  await link(3).click();
  await document.waitFor();
  await page.setViewportSize({ width: 1000, height: 800 });
  await popup.getByText("Line 1 of the comparison.").waitFor();
  await page.setViewportSize({ width: 1440, height: 800 });
  await document.getByText("Line 1 of the comparison.").waitFor();
  assert.equal(await popup.count(), 0);
});

flow("review.round.row", both, async ({ page, go }) => {
  const { id, url } = round(TYPED), title = "Reading list app: how version 2 starts";
  for (const name of fs.readdirSync(path.join(ws, ".dodd", "decisions"))) if (!name.startsWith(id)) fs.rmSync(path.join(ws, ".dodd", "decisions", name));
  await go(`${dashboard.base}/review`);
  const row = page.locator(".dodd-row").filter({ hasText: title });
  assert.equal(await row.count(), 1, "one item, not eight");
  assert.match((await row.innerText()).replace(/\s+/g, " "), /Questions.*8 questions\. The next open one: Where are the saved pages kept\?.*3 of 8 answered/);
  await links(page).filter({ hasText: title }).click();
  await page.waitForURL(url);
  await press(page, "Dismiss this round");
  await page.getByText(/^Dismiss this round\?/).waitFor();
  await settled(page);
  await button(page, "Dismiss").click();
  await page.getByText(/^You dismissed this round at/).waitFor();
  assert.equal(readRound(ws, id).withdrawn.by, "me");
  await go(`${dashboard.base}/review?item=round:${id}`);
  await page.waitForURL(url);
  await go(`${dashboard.base}/review`);
  // It waits no more, and stands once, among the last decisions.
  await page.getByText("Nothing waits for you").waitFor();
  const decided = page.getByRole("region", { name: "Recently decided" }).locator(".dodd-row").filter({ hasText: title });
  await decided.waitFor();
  assert.match(await decided.innerText(), /Withdrawn/);
  assert.equal(await page.locator(".dodd-row").filter({ hasText: title }).count(), 1);
});

flow("review.round.history", both, async ({ page, go }) => {
  const { id, url } = round();
  editRound(ws, answer(1, "In the browser"), id);
  const panel = page.locator(".dodd-panel");
  await go(`${dashboard.base}/review?tab=history`);
  await page.locator(".dodd-row").filter({ hasText: "Reading list app: how version 2 starts" }).filter({ hasText: "1 of 8 answered, 7 still open" }).first().waitFor();
  await go(`${dashboard.base}/review?tab=history&item=${encodeURIComponent(`round:${id}`)}`);
  await panel.getByText("In the browser").first().waitFor();
  await panel.getByText("1 of 8 answered, 7 still open").first().waitFor();
  await panel.getByText("No agent has read this answer yet.").first().waitFor();
  await panel.getByText("Not answered yet.").first().waitFor();
  assert.match(page.url(), /tab=history/, "it opens in the history and not on its page");
  await expectNotClipped(page);
  await settled(page);
  await panel.getByRole("link", { name: "Open its page" }).first().click();
  await page.waitForURL(url);
});

flow("review.round.widths", { server: "empty", kinds: ["low"] }, async ({ page, go }) => {
  const { id, url } = round(TYPED);
  editRound(ws, answer(1, "In the browser"), id);
  for (const width of [360, 390, 768, 1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const more of ["", "?document=3", "?look=1"]) {
      await go(url + more);
      await page.locator(more === "?look=1" ? ".qf-list" : ".qf-question").first().waitFor({ state: "attached" });
      await expectNotClipped(page);
    }
  }
});
