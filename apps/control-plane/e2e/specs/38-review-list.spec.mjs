// The Review page's queue and its panel (what every list and record does is specs 27 and 31), over a made-up workspace in which something of
// every kind waits. Its files change here, as other sessions and tabs change them. Nothing leaves it: `gh` is a stub that writes down what it was asked.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { addCandidate, addFeedback, ago, addIdea, addQuestion, editQueue, fileOf, put, writeLesson, writeSkill } from "../fixtures/review.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { heading, openRow, panel, query, settled, watchWrites, whileFailing } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { addRound } from "../fixtures/rounds.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-list-")));
const ws = path.join(root, "ws"), small = path.join(root, "small"), posted = path.join(root, "gh.txt");
const desktop = { server: "empty", kinds: ["desktop"] }, both = { server: "empty" };
let dashboard, quiet;
before(async () => {
  for (const [dir, what] of [[ws, "kinds"], [small, "stores"]]) {
    const made = spawnSync(process.execPath, ["--import", "tsx", path.join(APP, "e2e", "fixtures", "review.mjs"), dir, what], { cwd: APP, encoding: "utf8", windowsHide: true });
    assert.equal(made.status, 0, made.stderr);
  }
  const gh = path.join(root, "gh.mjs");
  fs.writeFileSync(gh, `import fs from "node:fs";\nif (process.argv[2] === "issue" && process.argv[3] === "create") { fs.appendFileSync(${JSON.stringify(posted)}, JSON.stringify(process.argv.slice(2)) + "\\n"); console.log("https://github.com/acme/orbit/issues/7"); }\n`);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  const start = (home) => startDashboard({ app: APP, env: dashboardEnv({ home, dist: ".next-e2e", extra: { DODD_WIDGET: "0", DODD_GH_BIN: gh, GH_TOKEN: "made-up", ...homes } }) });
  dashboard = await start(ws);
  quiet = await start(small);
});
after(() => {
  dashboard?.stop();
  quiet?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (q = "") => `${dashboard.base}/review${q}`;
const at = (id, more = "") => url(`?item=${encodeURIComponent(id)}${more}`);
const queue = async () => (await fetch(`${dashboard.base}/api/review/queue`)).json();
const stored = async (id) => (await fetch(`${dashboard.base}/api/review/item?${new URLSearchParams({ id })}`)).json();
const bar = (page) => panel(page).getByRole("group", { name: "Decision" });
const button = (page, name) => bar(page).getByRole("button", { name, exact: true });
const state = (page) => bar(page).getAttribute("data-state");
const row = (page, words) => rows(page).filter({ hasText: words });
const group = (page, name) => page.locator(".dodd-page > [data-part='list'] .dodd-disclosure").filter({ has: page.locator("summary", { hasText: name }) });
const isOpen = (fold) => fold.evaluate((e) => e.open);
/** What this browser keeps of what was typed for the items. */
const typedFor = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("dodd.typed:review:")));
const noteOf = (page) => bar(page).getByRole("textbox", { name: "Your note", exact: true });
const said = (page) => bar(page).locator(".dodd-applied [data-part='text']");
const reviewed = (page) => bar(page).getByRole("checkbox", { name: "I reviewed this revision" }).check();
/** The number of the menu, or on a phone that of its tab. */
const menu = (page, phone) => page.locator(`${phone ? '.dodd-phone-tabs a[href="/review"]' : '.dodd-rail a[data-page="review"]'} .dodd-count-badge [data-part="value"]`).textContent();
const opened = async (page, id, title) => {
  await eventually(() => assert.equal(query(page).get("item"), id));
  await heading(page).filter({ hasText: title }).waitFor();
  await settled(page);
};
const press = async (page, name) => {
  await button(page, name).waitFor();
  await settled(page);
  await button(page, name).click();
};
/**
 * Does `act`, which decides, and checks that the bar says `words`, and nothing else. They stand for two seconds, and then the next item opens by
 * itself: a look that comes later finds nothing, however long it waits. So the page writes down what the bar says, from before the press on.
 * `way`: what has to stand beside the words.
 */
const hears = async (page, act, words, way) => {
  const told = await page.evaluateHandle(() => {
    const all = [];
    new MutationObserver(() => {
      const box = document.querySelector(".dodd-panel .dodd-applied"), text = box?.checkVisibility() && box.querySelector("[data-part='text']");
      if (!text) return;
      const now = { words: text.textContent, way: box.querySelector("button")?.textContent ?? "" }, last = all.at(-1);
      if (now.words !== last?.words || now.way !== last?.way) all.push(now);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    return all;
  });
  await act();
  await eventually(async () => {
    const all = await told.jsonValue();
    assert.ok(all.some((one) => words.test(one.words) && (!way || way.test(one.way))), `the bar says ${words}, not only ${JSON.stringify(all)}`);
  }, { timeout: 15_000 });
  await page.waitForTimeout(1000); // words that change while they stand would have changed by now
  const all = await told.jsonValue();
  assert.ok(all.every((one) => words.test(one.words)), `the bar says nothing but ${words}: ${JSON.stringify(all)}`);
};
/** Holds the requests to a route back until the function it returns is called. */
async function hold(page, pathname, then = "continue") {
  let go;
  const gate = new Promise((ok) => { go = ok; });
  await page.route((u) => u.pathname === pathname, async (route) => { await gate; await route[then](); });
  return go;
}
/** Every file of the workspace with its time of change. */
const files = () => Object.fromEntries(fs.readdirSync(ws, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).map((f) => [path.relative(ws, f).replaceAll("\\", "/"), fs.statSync(f).mtimeMs]));

flow("review.list", both, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  const q = await queue();
  assert.equal(q.count, 16);
  assert.equal(await count(page), "16 of 16", "what can be decided, and the owner's action of a roadmap");
  assert.equal(await rows(page).count(), q.items.length + q.held.length + q.ownerActions.length, "and the rest is listed");
  assert.deepEqual((await links(page).allTextContents()).slice(0, 3), q.items.slice(0, 3).map((i) => i.title), "what waits longest is first");
  const first = (await row(page, "Which port").innerText()).replace(/\s+/g, " ");
  // It was asked 50 hours ago, and days are those of the calendar: between midnight and 2 o'clock that is 3 days ago.
  for (const words of [/^Question/, /T-0001/, /\b[23] days ago/]) assert.match(first, words);
  assert.deepEqual(await page.locator(".dodd-page > [data-part='list'] .dodd-disclosure > summary").allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, " ").trim())), ["Waiting · 15", "Your roadmap steps · 1", "Can't be applied · 2", "Can't be decided yet · 1", "Held back · 1"]);
  for (const [name, words] of [["Your roadmap steps", "Sign the store agreement"], ["Can't be applied", "Can't be applied any more: \"Record the old host\""], ["Can't be decided yet", "skill claude/notes"]]) await group(page, name).locator(".dodd-row").filter({ hasText: words }).waitFor();
  assert.match(await row(page, "Move the preview").innerText(), /acme\/orbit#17/, "a request says where it is");
  assert.equal(await isOpen(group(page, "Held back")), false, "for information only: folded until somebody opens it");
  await eventually(async () => assert.equal(parseInt(await menu(page, phone), 10), q.count, "the menu says the same number"));
  const tabs = page.getByRole("navigation", { name: "Review pages" });
  assert.equal(await tabs.getByRole("link", { name: /Waiting/ }).getAttribute("aria-current"), "page");
  assert.match(await tabs.getByRole("link", { name: /Waiting/ }).innerText(), /Waiting\s*16/);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  await expectAccessible(page);
  await group(page, "Held back").locator("summary").click();
  await row(page, "Read the log twice").waitFor();
  await go(url());
  await eventually(async () => assert.equal(await isOpen(group(page, "Held back")), true, "this browser keeps that"));
  await tabs.getByRole("link", { name: "History" }).click();
  await page.waitForURL("**/review?tab=history");
  await eventually(async () => assert.equal(await tabs.getByRole("link", { name: "History" }).getAttribute("aria-current"), "page"));
  await group(page, "Your roadmap steps").waitFor({ state: "detached" }); // what it lists: 38-review-history.spec.mjs
});

flow("review.widths", desktop, async ({ page, go }) => {
  await go(url());
  // Each group says how many it has, and the toolbar how many of them can be decided.
  const groups = await page.locator(".dodd-page > [data-part='list'] .dodd-disclosure").evaluateAll((all) => all.map((g) => [g.querySelector("summary").innerText.replace(/\s+/g, " ").trim(), g.querySelectorAll(".dodd-row").length]));
  for (const [heading, drawn] of groups) assert.equal(Number(/ · (\d+)/.exec(heading)?.[1]), drawn, `${heading}: with ${drawn} rows`);
  const decidable = groups.filter(([heading]) => /^(Waiting|Your roadmap steps)/.test(heading)).reduce((sum, [, drawn]) => sum + drawn, 0);
  assert.equal(await count(page), `${decidable} of ${decidable}`);
  await expectWidths(page);
});

flow("review.address", desktop, async ({ page, go }) => {
  // Narrowed, the count is of the rows that are there; as long as nothing is, of what can be decided, as in the menu.
  const q = await queue(), listed = [...q.items, ...q.held], everything = listed.length + q.ownerActions.length, of = (fits) => listed.filter(fits).length;
  for (const [address, n] of [["?kind=lesson", of((i) => i.kind === "lesson")], ["?kind=lesson,question", of((i) => ["lesson", "question"].includes(i.kind))], ["?project=ORBIT", of((i) => i.project === "ORBIT") + 1], ["?kind=owner", 1], ["?q=store+agreement", 1], ["?q=acme%2Forbit%2317", 1], ["?q=port", of((i) => /port/i.test(`${i.title} ${i.effect} ${i.askedBy?.label} ${i.project}`))], ["?kind=nonsense", 0]]) {
    await go(url(address));
    await eventually(async () => assert.equal(await count(page), `${n} of ${everything}`, address));
    assert.equal(await rows(page).count(), n, `${address}: as many rows`);
    if (/ORBIT|owner|store/.test(address)) await row(page, "Sign the store agreement").waitFor();
  }
  assert.ok(everything > q.count, "some rows are only for information");
  await go(url(`?kind=${[...new Set(listed.map((i) => i.kind)), "owner"].join(",")}`));
  await eventually(async () => assert.equal(await count(page), `${everything} of ${everything}`, "a filter that finds every row"));
  // A search opens what is folded only by default, also once somebody has opened it and closed it again.
  for (const by of ["default", "hand"]) {
    await go(url("?q=read+the+log"));
    await row(page, "Read the log twice").waitFor();
    if (by === "hand") break;
    await go(url());
    for (const open of [true, false]) {
      await group(page, "Held back").locator("summary").click();
      await eventually(async () => assert.equal(await isOpen(group(page, "Held back")), open));
    }
  }
  await go(url("?q=zzz"));
  await page.getByText("No items match these filters").waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await eventually(async () => assert.equal(await count(page), `${q.count} of ${q.count}`));
});

flow("review.leftover", desktop, async ({ page, go }) => {
  const { items, count: waiting } = await queue(), [first, second] = items.filter((i) => i.leftover);
  await go(at(first.id));
  await heading(page).filter({ hasText: /^Can't be applied any more: / }).waitFor();
  await button(page, "Decline").waitFor();
  assert.equal(await bar(page).locator("[data-variant='primary']").count(), 0, "closing it is offered, not advised");
  await hears(page, () => press(page, "Decline"), /Closes it for good/, /Next · 1 left to close/); // it isn't counted, so it doesn't "wait"
  await opened(page, second.id, "Can't be applied any more");
  assert.equal(await count(page), `${waiting} of ${waiting}`, "it was never counted");
  await press(page, "Decline");
  await eventually(() => assert.equal(query(page).get("item"), items.find((i) => i.decidable && !i.leftover).id, "after the last of them the first that waits"));
});

flow("review.read", both, async ({ page, phone, go, shot }) => {
  const q = await queue(), writes = watchWrites(page);
  await go(url());
  const was = files();
  for (const kind of ["question", "candidate", "lesson", "update", "activation", "proposal", "inbound", "feedback"]) {
    const item = q.items.find((i) => i.kind === kind && i.decidable);
    await openRow(page, item.title);
    await eventually(() => assert.equal(query(page).get("item"), item.id));
    await eventually(async () => assert.ok((await page.title()).startsWith(item.title.slice(0, 30)), `the tab says “${item.title}”: ${await page.title()}`));
    for (const action of item.actions.filter((a) => !a.onlyWith && !a.needs.includes("target"))) await button(page, action.label).waitFor();
    const effects = await bar(page).locator("[data-part='effect']").allTextContents();
    for (const action of item.actions.filter((a) => !a.onlyWith && !a.needs.includes("target"))) assert.ok(effects.some((t) => t.startsWith(action.effect)), `${kind}: “${action.label}” says what it does`);
    if (item.project) assert.ok(await panel(page).getByText(item.project, { exact: true }).first().isVisible());
    if (item.askedBy) await panel(page).getByText(item.askedBy.label).first().waitFor();
    if (["update", "activation", "lesson"].includes(kind)) {
      await panel(page).getByRole("tab", { name: /Compare files/ }).press("Enter");
      await eventually(() => assert.equal(query(page).get("pane"), "compare"));
    }
    await shot(`read-${kind}`);
    await expectNotClipped(page);
    await expectAccessible(page);
    await settled(page);
    if (phone) await page.locator(".topbar [data-part='back']").click();
    else await panel(page).getByRole("button", { name: "Close panel" }).click();
    await panel(page).waitFor({ state: "detached" });
    assert.deepEqual([...query(page).keys()], [], "the tab goes with its item");
  }
  assert.deepEqual(writes(), [], "reading sends no write");
  const now = files(), touched = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((f) => was[f] !== now[f] && !/^\.dodd\/(cache|logs|jobs|presence)\//.test(f));
  assert.deepEqual(touched, [], "and changes no file");
});

flow("review.tab-name", both, async ({ page, go }) => {
  const item = (await queue()).items.find((i) => i.decidable);
  await go(url());
  const row = links(page).filter({ hasText: item.title }).first();
  await row.waitFor();
  // No title in the very task that opens the record: the address has moved on before anyone can answer the change.
  await row.evaluate((link) => { document.title = ""; link.click(); });
  await eventually(() => assert.equal(query(page).get("item"), item.id));
  const named = () => eventually(async () => assert.ok((await page.title()).startsWith(item.title.slice(0, 30)), `the tab says “${await page.title()}”`));
  await named();
  // Taken out of the document while the record is open: the name comes back.
  await page.evaluate(() => { for (const title of document.querySelectorAll("title")) title.remove(); });
  await named();
});

flow("review.next", both, async ({ page, phone, go }) => {
  const n = phone ? "one" : "two", ids = [3, 2, 1].map((i) => addQuestion(ws, `fig${n}${i}`, `Fig ${n}, part ${4 - i}?`, { hours: i }));
  await go(url(`?q=fig+${n}`));
  await openRow(page, `Fig ${n}, part 1`);
  await hears(page, () => press(page, "Yes"), /Yes: Answers "Yes"\./);
  await opened(page, ids[1], `Fig ${n}, part 2`);
  assert.equal(await panel(page).evaluate((e) => e.contains(document.activeElement)), true, "the focus is in the next item");
  assert.equal(await state(page), "open", "nothing is chosen for it");
  await press(page, "No");
  await button(page, "Next · 1 waiting").waitFor();
  await settled(page);
  await button(page, "Next · 1 waiting").click();
  await opened(page, ids[2], `Fig ${n}, part 3`);
  await press(page, "Yes");
  await said(page).waitFor();
  await page.waitForTimeout(2600); // longer than the words stand
  assert.equal(query(page).get("item"), ids[2], "the last one of the filter stays: nothing is opened from outside of it");
  assert.equal(await bar(page).getByText("Queue clear").count(), 0, "others wait, and the page doesn't say that nothing does");
});

flow("review.changed", desktop, async ({ page, go }) => {
  const id = writeLesson(ws, "quince", { summary: "Quince, the first text." });
  const writes = watchWrites(page);
  await go(at(id));
  await panel(page).getByText("Quince, the first text.").first().waitFor();
  await settled(page);
  await reviewed(page);
  writeLesson(ws, "quince", { summary: "Quince, the second text." });
  await button(page, "Approve").click();
  await bar(page).getByText("This was changed while you had it open; review the new revision").waitFor();
  await panel(page).getByText("Quince, the second text.").first().waitFor();
  assert.equal(await button(page, "Approve").count(), 0, "it can't be approved unread");
  assert.equal((await stored(id)).status, "waiting");
  await press(page, "Review it");
  await button(page, "Approve").waitFor();
  assert.equal(await bar(page).getByRole("checkbox").isChecked(), false, "and has to be read again");
  await settled(page);
  await reviewed(page);
  await button(page, "Approve").click();
  await eventually(async () => assert.equal((await stored(id)).status, "decided"));
  assert.equal(writes().length, 2);

  // An answer that says it was done and the item waits all the same: why is said together with the new revision.
  writeLesson(ws, "quince", { summary: "Quince, the third text." });
  await go(at(id));
  await panel(page).getByText("Quince, the third text.").first().waitFor();
  await settled(page);
  await reviewed(page);
  await page.route((u) => u.pathname === "/api/lessons/quince", (route) => {
    writeLesson(ws, "quince", { summary: "Quince, the fourth text." });
    return route.fulfill({ json: { status: "returned_to_review" } });
  });
  await button(page, "Approve").click();
  await bar(page).getByText("None of its files was written, so nothing is left to reconcile. It waits here as before; review the new revision").waitFor();
  await page.unrouteAll();

  // An activation, the same: the server compares the digests of the texts that stood here.
  const skill = writeSkill(ws, "quince", "First.");
  await go(at(skill, "&pane=compare"));
  await panel(page).getByText("First.").first().waitFor();
  await settled(page);
  await reviewed(page);
  writeSkill(ws, "quince", "Second.");
  await bar(page).getByRole("button", { name: /^Approve/ }).click();
  await bar(page).getByText("review the new revision").waitFor();
  await panel(page).getByText("Second.").first().waitFor();
  assert.equal(query(page).get("pane"), "compare", "the open tab stays");
  assert.equal((await stored(skill)).status, "waiting", "nothing was approved");
});

flow("review.typed", desktop, async ({ page, go }) => {
  const id = addIdea(ws, "p-plum", "Plum idea");
  await go(at(id));
  await noteOf(page).fill("Built in the last release.");
  editQueue(ws, "idea", (all) => { all.find((i) => i.cid === "p-plum").draft.summary = "Another summary."; });
  await press(page, "Already done");
  await bar(page).getByText("review the new revision").waitFor();
  await press(page, "Review it");
  assert.equal(await noteOf(page).inputValue(), "Built in the last release.", "what was typed is still there");
  await panel(page).getByText("Another summary.").first().waitFor();

  // It is kept with its item, so nothing asks before somebody leaves: another item, another page, a reload.
  const still = (why) => eventually(async () => assert.equal(await noteOf(page).inputValue(), "Built in the last release.", why));
  const other = addIdea(ws, "p-quince", "Quince idea");
  await go(url("?q=idea"));
  await openRow(page, "Plum idea");
  await still("the list, and its row");
  await openRow(page, "Quince idea");
  await opened(page, other, "Quince idea");
  assert.equal(await noteOf(page).inputValue(), "", "each item has its own");
  await openRow(page, "Plum idea");
  await still("another item");
  await page.locator('nav a[href="/projects"]').first().click();
  await page.waitForURL("**/projects");
  assert.equal(await page.getByRole("alertdialog").count(), 0);
  await go(at(id));
  await still("another page");
  // Also while the answer is on its way: it can be a refusal.
  await whileFailing(page, "/api/proposals", async () => {
    await go(url("?q=idea"));
    await openRow(page, "Plum idea");
    const letGo = await hold(page, "/api/proposals", "fallback");
    await press(page, "Already done");
    await eventually(async () => assert.equal(await state(page), "busy"));
    await openRow(page, "Quince idea");
    letGo();
    await page.getByText('“Build "Plum idea"?”: ').filter({ hasText: "The file is locked" }).first().waitFor();
    await openRow(page, "Plum idea");
    await still("a refusal that came when another item was open");
  }, { writes: true });
  await page.unrouteAll();
  await press(page, "Already done");
  await eventually(async () => assert.equal((await stored(id)).status, "decided"));
  await eventually(async () => assert.deepEqual(await typedFor(page), [], "it goes with the decision"));

  // Decided elsewhere: nothing is left of it either.
  await go(at(other));
  await noteOf(page).fill("Not needed.");
  assert.equal((await typedFor(page)).length, 1);
  editQueue(ws, "idea", (all) => Object.assign(all.find((i) => i.cid === "p-quince"), { status: "rejected", decided: new Date().toISOString(), reason: "x" }));
  await go(at(other));
  await panel(page).getByText(/^It was decided/).waitFor();
  await eventually(async () => assert.deepEqual(await typedFor(page), []));
});

flow("review.words", both, async ({ page, phone, go, shot }) => {
  const n = phone ? "hazel" : "alder", at_ = ago(1);
  const cid = `c-${n}`, lesson = addCandidate(ws, cid, `Look at the ${n} twice`, { suggestion: { action: "accept", note: "Say it shorter.", at: at_, draft: { title: `Look at the ${n}`, summary: `Look at the ${n}, always.` } } });
  const idea = addIdea(ws, `p-${n}`, `Move the ${n}`), gone = addIdea(ws, `p-${n}-2`, `Drop the ${n}`);
  editQueue(ws, "idea", (all) => { all.find((i) => i.cid === `p-${n}`).draft.evidence = ["vault/lessons/quote-paths/README.md", "missions/gone/README.md", "Two people asked for it.", "[The report](https://example.org/report) has the numbers.", "https://example.org/alone"]; });

  // Both wordings can be read before one of them is taken.
  await go(at(lesson));
  await heading(page).filter({ hasText: `Look at the ${n} twice` }).waitFor();
  for (const words of [`Look at the ${n} twice, always.`, `Look at the ${n}, always.`]) await panel(page).getByText(words, { exact: true }).first().waitFor();
  await button(page, "Accept").waitFor();
  await settled(page);
  await shot("words-lesson");
  await expectNotClipped(page);
  await expectAccessible(page);
  await press(page, "Accept as suggested");
  // The lesson keeps the name that the page shows, which comes from the first title.
  await eventually(() => assert.match(fs.readFileSync(fileOf(ws, `content/vault/lessons/look-at-the-${n}-twice/README.md`), "utf8"), new RegExp(`title: Look at the ${n}\\n`)));
  await eventually(() => assert.equal(kept("candidate", cid)[0], "accepted"));

  // One part "Evidence": a path is a link only where a page shows the file.
  await go(at(idea));
  const evidence = panel(page).locator(".dodd-panel-section").filter({ hasText: "Two people asked for it." });
  await evidence.waitFor();
  assert.equal(await panel(page).getByRole("heading", { name: /^Evidence/ }).count(), 1);
  assert.equal(await evidence.getByRole("link", { name: "vault/lessons/quote-paths/README.md" }).getAttribute("href"), "/library?item=vault%2Flessons%2Fquote-paths%2FREADME.md");
  await evidence.getByText("missions/gone/README.md").first().waitFor();
  assert.equal(await evidence.getByRole("link", { name: "missions/gone/README.md" }).count(), 0);
  assert.deepEqual((await evidence.locator(".rq-part").evaluateAll((all) => all.map((p) => [p.firstElementChild.innerText, p.querySelectorAll("li").length]))).map(([name, n]) => `${name} ${n}`), ["Files 3", "What was said 3"], "each with its name");
  const alone = evidence.getByRole("link", { name: /^https:\/\/example\.org\/alone/ });
  if (phone) for (const link of [alone, evidence.getByRole("link", { name: "vault/lessons/quote-paths/README.md" })]) assert.ok((await link.boundingBox()).height >= 44, "a finger can hit it");
  assert.equal(await evidence.getByRole("button", { name: "Copy path: missions/gone/README.md" }).count(), 1);
  assert.equal(await evidence.getByRole("link", { name: /^https:\/\/example\.org\/report/ }).getAttribute("href"), "https://example.org/report");

  // What was typed for an item that is gone goes with it; what was erased again isn't kept.
  await noteOf(page).fill("Later.");
  await eventually(async () => assert.deepEqual(await typedFor(page), [`dodd.typed:review:${idea}`]));
  await noteOf(page).fill("");
  await eventually(async () => assert.deepEqual(await typedFor(page), []));
  await go(at(gone));
  await noteOf(page).fill("Not needed.");
  await eventually(async () => assert.equal((await typedFor(page)).length, 1));
  editQueue(ws, "idea", (all) => { all.splice(all.findIndex((i) => i.cid === `p-${n}-2`), 1); });
  await go(url());
  await rows(page).first().waitFor();
  await eventually(async () => assert.deepEqual(await typedFor(page), []));
});

// The list doesn't follow its files, so an open one is older than what arrives after it.
flow("review.typed-elsewhere", desktop, async ({ page, ctx, go }) => {
  for (const [id, title] of [["cedar01", "Cedar, the one?"], ["cedar02", "Cedar, the other?"]]) addQuestion(ws, id, title, { hours: 3 });
  await go(url("?q=cedar"));
  await row(page, "Cedar, the other").waitFor();
  const late = addIdea(ws, "p-cedar", "Plant the cedar"), tab = await ctx.newPage();
  await tab.goto(at(late));
  await noteOf(tab).fill("Not before spring.");
  await eventually(async () => assert.deepEqual(await typedFor(page), [`dodd.typed:review:${late}`]));
  const asked = () => page.waitForResponse((r) => { const u = new URL(r.url()); return u.pathname === "/api/review/item" && u.searchParams.get("id") === late; }).then((r) => r.finished());

  // It isn't in the list of the first tab, and still waits.
  let answer = asked();
  await openRow(page, "Cedar, the one");
  await answer;
  await settled(page);
  assert.deepEqual([(await typedFor(page)).length, await noteOf(tab).inputValue()], [1, "Not before spring."]);
  // Its store can't be asked: that says nothing about it.
  await page.route((u) => u.pathname === "/api/review/item" && u.searchParams.get("id") === late, (route) => route.fulfill({ json: { status: "unread", id: late, reason: "x" } }), { times: 1 });
  answer = asked();
  await openRow(page, "Cedar, the other");
  await answer;
  await settled(page);
  assert.equal((await typedFor(page)).length, 1);
  await tab.close();
  editQueue(ws, "idea", (all) => { all.splice(all.findIndex((i) => i.cid === "p-cedar"), 1); });
  await openRow(page, "Cedar, the one");
  await eventually(async () => assert.deepEqual(await typedFor(page), [], "gone, so its note goes, too"));
});

flow("review.late", desktop, async ({ page, go }) => {
  const first = addQuestion(ws, "lime01", "Lime, the slow one?", { hours: 3 }), second = addQuestion(ws, "lime02", "Lime, the other one?", { hours: 2 });
  const writes = watchWrites(page);
  await go(url("?q=lime"));
  const letGo = await hold(page, `/api/decisions/${first.split(":")[1]}/answer`);
  await openRow(page, "Lime, the slow one");
  await press(page, "Yes");
  await eventually(async () => assert.equal(await state(page), "busy"));
  await openRow(page, "Lime, the other one");
  assert.equal(await state(page), "open");
  letGo();
  await page.getByText("“Lime, the slow one?”: Yes").first().waitFor();
  assert.deepEqual([query(page).get("item"), await state(page), await said(page).count()], [second, "open", 0], "the answer says nothing about the item that is open now");
  assert.deepEqual([(await stored(first)).status, (await stored(second)).status, writes().length], ["decided", "waiting", 1]);
});

flow("review.elsewhere", both, async ({ page, ctx, phone, go }) => {
  const n = phone ? "a" : "b", id = addQuestion(ws, `melon${n}`, `Melon ${n}?`, { hours: 3 });
  await go(at(id));
  await button(page, "Yes").waitFor();
  const tab = await ctx.newPage();
  await tab.goto(at(id));
  await press(tab, "No");
  await eventually(async () => assert.equal((await stored(id)).status, "decided"));
  await tab.close();
  await press(page, "Yes");
  await said(page).filter({ hasText: /Already decided .*\. Nothing was written again/ }).waitFor();
  assert.equal(new URL(await bar(page).getByRole("link", { name: "Open in History" }).getAttribute("href"), dashboard.base).searchParams.get("item"), id, "the way to what was decided");
  await eventually(async () => assert.equal(await row(page, `Melon ${n}`).count(), 0, "the row is gone"));

  // From a link: it says so in place of the choices, with a way on, and is called what it was.
  await go(at(id));
  await heading(page).filter({ hasText: `Melon ${n}?` }).waitFor();
  await panel(page).getByText(/^It was decided/).waitFor();
  assert.equal(await bar(page).count(), 0);
  await panel(page).getByRole("link", { name: "Open in History" }).waitFor();
});

flow("review.once", desktop, async ({ page, go }) => {
  const ids = ["kiwi01", "kiwi02", "kiwi03", "kiwi04"].map((name, i) => addQuestion(ws, name, `Kiwi ${i + 1}?`, { hours: 9 - i }));
  const writes = watchWrites(page);
  await go(url("?q=kiwi"));
  await openRow(page, "Kiwi 1");
  await button(page, "Yes").waitFor();
  await settled(page);
  await button(page, "Yes").dblclick();
  await opened(page, ids[1], "Kiwi 2");
  assert.equal(writes().length, 1, "a double press decides once");
  // Enter held down: it repeats while the next item comes.
  await button(page, "Yes").focus();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(45);
  }
  await page.keyboard.up("Enter");
  await opened(page, ids[2], "Kiwi 3");
  assert.deepEqual([writes().length, (await stored(ids[2])).status], [2, "waiting"], "a held key doesn't decide the next one");
  // Somebody who types elsewhere keeps the field.
  await press(page, "Yes");
  await said(page).waitFor();
  await page.locator(".dodd-page input[type='search']").focus();
  await page.waitForTimeout(2600); // longer than the words stand
  assert.equal(query(page).get("item"), ids[2]);
  assert.equal(await page.evaluate(() => document.activeElement.matches("input")), true, "the focus stays in the search");
});

flow("review.post", desktop, async ({ page, go }) => {
  const sent = () => (fs.existsSync(posted) ? fs.readFileSync(posted, "utf8").trim().split("\n").length : 0);
  const clean = addIdea(ws, "p-guava", "Guava idea");
  await go(at("proposal:p-mail"));
  await press(page, "Open an issue");
  await panel(page).getByRole("heading", { name: "What would be posted in acme/orbit" }).waitFor();
  await panel(page).getByText("The leak scan found 1 place in this text that should not be public").waitFor();
  assert.equal(sent(), 0, "reading the text posts nothing");
  assert.equal(await button(page, "Open an issue").count(), 0, "with a finding there is no plain post");
  await press(page, "Post anyway");
  await bar(page).getByText("Post this text in acme/orbit?").waitFor();
  await page.keyboard.press("Escape");
  await press(page, "Back");
  await button(page, "Make it a task").waitFor();
  assert.equal(sent(), 0);
  assert.equal(await button(page, "Post anyway").count(), 0, "and not before the text has been read");

  await go(at(clean));
  await press(page, "Open an issue");
  await panel(page).getByText("The leak scan found nothing in it.").waitFor();
  assert.equal(await button(page, "Post anyway").count(), 0);
  const text = await panel(page).textContent();
  await press(page, "Open an issue");
  await bar(page).getByText("Post this text in acme/orbit?").waitFor();
  await press(page, "Open an issue");
  await eventually(async () => assert.equal((await stored(clean)).status, "decided"));
  assert.equal(sent(), 1);
  const args = JSON.parse(fs.readFileSync(posted, "utf8"));
  assert.ok(text.includes(args[args.indexOf("--title") + 1]), "the title that was read is the one that was posted");

  // An attempt that nobody knows the end of: the text says so, with the way to look, and it is posted again only from there.
  const lost = addIdea(ws, "p-grape", "Grape idea", { posting: { id: "a1", at: ago(2), repo: "acme/orbit", title: "Grape idea" } });
  await go(at(lost));
  await press(page, "Open an issue");
  await panel(page).locator(".dodd-alert").filter({ hasText: "has no recorded result, so the issue may be on GitHub" }).waitFor();
  assert.equal(await panel(page).getByRole("link", { name: "Look at the issues" }).getAttribute("href"), "https://github.com/acme/orbit/issues");
  await press(page, "Open an issue");
  await bar(page).getByText("Post this text in acme/orbit again?").waitFor();
  assert.equal(sent(), 1);
  await press(page, "Open an issue");
  await eventually(async () => assert.equal((await stored(lost)).status, "decided"));
  assert.equal(sent(), 2);
});

flow("review.fail", both, async ({ page, phone, go }) => {
  const id = addIdea(ws, phone ? "p-nut-a" : "p-nut-b", "Nut idea"), route = "/api/proposals";
  await go(at(id));
  await noteOf(page).fill("Not now.");
  await whileFailing(page, route, async () => {
    await press(page, "Reject");
    await bar(page).getByRole("alert").filter({ hasText: "The file is locked." }).waitFor();
    assert.equal(await noteOf(page).inputValue(), "Not now.", "the reason is still there");
  }, { writes: true });
  // No answer at all: it may have gone through, so it is looked up and not sent again.
  await page.route((u) => u.pathname === route, (r) => r.abort());
  await press(page, "Reject");
  await bar(page).getByText("No answer came, so it is not known whether this was applied").waitFor();
  assert.equal(await button(page, "Reject").count(), 0);
  await press(page, "Check again");
  await bar(page).getByRole("alert").filter({ hasText: "It still waits, so nothing was decided." }).waitFor();
  assert.equal(await noteOf(page).inputValue(), "Not now.");
  await page.unrouteAll();
  await press(page, "Reject");
  await eventually(async () => assert.equal((await stored(id)).status, "decided"));
});

// The whole dashboard is away, not only the answer: the page and the note stay, and the decision goes through once it is back.
flow("review.focus", desktop, async ({ page, go }) => {
  // The name of a file goes out of view with the Summary.
  const change = (await queue()).items.find((i) => i.kind === "update" && i.decidable);
  await go(at(change.id));
  await button(page, "Decline").waitFor();
  await settled(page);
  await panel(page).locator(".dodd-panel-section").filter({ has: page.getByRole("heading", { name: /^Files/ }) }).getByRole("button").first().press("Enter");
  await eventually(() => assert.equal(query(page).get("pane"), "compare"));
  const tab = panel(page).getByRole("tab", { name: /Compare files/ });
  await eventually(async () => assert.deepEqual([await tab.getAttribute("aria-selected"), await tab.evaluate((e) => e === document.activeElement)], ["true", true], "the focus is on the tab that shows"));

  // Whoever has left the decision isn't pulled to the next item.
  const ids = [2, 1].map((i) => addQuestion(ws, `sloe${i}`, `Sloe, part ${3 - i}?`, { hours: i }));
  await go(url("?q=sloe"));
  await openRow(page, "Sloe, part 1");
  await press(page, "Yes");
  await said(page).waitFor();
  const menu = page.locator('nav a[href="/projects"]').first();
  await menu.focus();
  await page.waitForTimeout(2600); // longer than the words stand
  assert.deepEqual([query(page).get("item"), await menu.evaluate((e) => e === document.activeElement)], [ids[0], true]);
  await button(page, "Next · 1 waiting").click();
  await opened(page, ids[1], "Sloe, part 2");
});

flow("review.away", desktop, async ({ page, go }) => {
  const id = addIdea(ws, "p-nut-c", "Nut idea");
  await go(at(id));
  await noteOf(page).fill("Not before spring.");
  await page.evaluate(() => { globalThis.same = true; });
  await page.route("**/*", (r) => r.abort());
  await press(page, "Reject");
  await bar(page).getByText("No answer came, so it is not known whether this was applied").waitFor();
  await page.waitForTimeout(1000); // Next would have left the page by then
  assert.equal(await page.evaluate(() => globalThis.same).catch(() => false), true, "the page is still there");
  // Another build answers then: it is not loaded while the note is not saved.
  const read = [];
  page.on("request", (r) => { if (r.url().includes("_rsc=")) read.push(r.url()); });
  await page.route(/api\/health/, (r) => r.fulfill({ json: { buildId: "a-newer-one", roles: { web: { dev: false } } } }));
  await page.waitForResponse(/api\/health/);
  await page.waitForTimeout(500);
  assert.deepEqual([read, await page.evaluate(() => globalThis.same)], [[], true]);
  await page.unroute(/api\/health/);
  await page.unroute("**/*");
  await press(page, "Check again");
  await bar(page).getByRole("alert").filter({ hasText: "It still waits, so nothing was decided." }).waitFor();
  assert.deepEqual([await page.evaluate(() => globalThis.same), await noteOf(page).inputValue()], [true, "Not before spring."]);
  await press(page, "Reject");
  await eventually(async () => assert.equal((await stored(id)).status, "decided"));
});

flow("review.merge", desktop, async ({ page, go }) => {
  const from = addIdea(ws, "p-date", "Date idea", { suggestion: { action: "merge", target: "p-ports", note: "The same thing." } });
  await go(at(from));
  await panel(page).getByRole("heading", { name: "Suggested by the monthly review" }).waitFor();
  assert.equal(await button(page, "Merge").count(), 0, "nothing is picked yet, also not the suggested one");
  await settled(page);
  await bar(page).getByRole("combobox", { name: "Merge into" }).click();
  assert.match(await page.getByRole("option").first().innerText(), /Name the ports[\s\S]*suggested/);
  await page.getByRole("option").first().click();
  await bar(page).getByText(/Adds it to the idea "Name the ports"/).waitFor();
  await press(page, "Merge");
  await eventually(async () => assert.equal((await stored(from)).status, "decided"));
});

flow("review.broken", both, async ({ page, phone, go }) => {
  const q = await queue();
  const cases = [
    ["Lesson candidates", ".dodd/lessons/queue.json"], ["Ideas", ".dodd/proposals/queue.json"], ["Knowledge updates", "project-context.yaml"],
    ["Questions", `.dodd/decisions/${q.items.find((i) => i.kind === "question").id.split(":")[1]}.json`], ["Inbound", ".dodd/cache/feed.json"],
    ["Feedback", `.dodd/feedback/${q.items.find((i) => i.kind === "feedback").id.split(":")[1]}/report.json`],
  ];
  for (const [name, file] of phone ? cases.slice(0, 1) : cases) {
    const whole = fs.readFileSync(fileOf(ws, file));
    put(ws, file, "{");
    try {
      await go(url());
      await page.locator(".dodd-page .dodd-alert").filter({ hasText: `Some of this page can't be read: ${name}` }).waitFor();
      const left = (await queue()).count;
      assert.ok(left > 0 && left < q.count, `${name}: the other kinds are still there`);
      await eventually(async () => assert.equal(await count(page), `${left} of at least ${left}`, name));
      await eventually(async () => assert.equal(await menu(page, phone), `${left}+`, `${name}: at least`));
    } finally { put(ws, file, whole); }
  }
  // An open item whose store breaks stays, and can't be decided from what is old.
  await go(at(addCandidate(ws, phone ? "c-olive-a" : "c-olive-b", "Olive lesson")));
  await button(page, "Reject").waitFor();
  const file = ".dodd/lessons/queue.json", whole = fs.readFileSync(fileOf(ws, file));
  put(ws, file, "{");
  try {
    await press(page, "Reject");
    await panel(page).getByText("This item can't be read now. What you see is from before.").waitFor();
    assert.equal(await button(page, "Reject").getAttribute("aria-disabled"), "true");
  } finally { put(ws, file, whole); }
  // A read that was on its way can find the file whole already: then there is nothing to try again.
  const retry = panel(page).getByRole("button", { name: "Retry" });
  await eventually(async () => {
    if (await retry.count()) await retry.press("Enter", { timeout: 1000 });
    assert.equal(await button(page, "Reject").getAttribute("aria-disabled"), null);
  });
});

flow("review.gone", desktop, async ({ page, go }) => {
  await go(at("question:Q-neverasked"));
  await panel(page).getByText("Nothing waits under this address.").waitFor();
  await panel(page).getByRole("button", { name: "Close panel" }).waitFor();
  await heading(page).filter({ hasText: "Not found" }).waitFor();
  await page.waitForFunction(() => document.title.startsWith("Item not found"));
  // The same on its own page, whose title the server makes of the address.
  await go("/review/question/Q-neverasked");
  await page.waitForFunction(() => document.title.startsWith("Item not found"));
  // Removed while it is open, without a decision.
  await go(at(addCandidate(ws, "c-prune", "Prune lesson")));
  await button(page, "Accept").waitFor();
  editQueue(ws, "candidate", (all) => all.splice(all.findIndex((i) => i.cid === "c-prune"), 1));
  await press(page, "Accept");
  await panel(page).getByText("This item doesn't wait any more, and nothing records a decision about it.").waitFor();
  assert.equal(await button(page, "Accept").getAttribute("aria-disabled"), "true");
});

flow("review.feedback", both, async ({ page, phone, go }) => {
  const n = phone ? "a" : "b", long = `made-up-${"x".repeat(180)}`, more = { expected: "Fig.", details: `Error: ${long}`, record: "/tasks?task=T-0001" };
  const keep = addFeedback(ws, `Peach ${n}, to keep\n<b>As it is</b>`, { hours: 4, ...more }), reject = addFeedback(ws, `Peach ${n}, to reject`, { hours: 3, ...more }), other = addFeedback(ws, `Peach ${n}, elsewhere`, { hours: 2 });
  const folder = (id) => fileOf(ws, `.dodd/feedback/${id.split(":")[1]}`), writes = watchWrites(page);
  // It is text, whole, and nothing in it is run or made bigger.
  await go(at(keep));
  await panel(page).getByText("<b>As it is</b>").waitFor();
  assert.equal(await panel(page).getByText(long).first().isVisible(), false, "folded at first");
  await settled(page); // the panel refuses a press in its first half second
  await panel(page).getByText("Technical details").click();
  await panel(page).getByText(long).first().waitFor();
  assert.deepEqual([await panel(page).locator(".rq-by").innerText(), await panel(page).getByText("Technical details").count()], ['Reported by agent "codex"', 1]);
  await expectNotClipped(page);
  const seenAt = panel(page).getByRole("link", { name: "/tasks?task=T-0001" });
  assert.equal(await seenAt.getAttribute("href"), "/tasks?task=T-0001");
  if (phone) assert.ok((await seenAt.boundingBox()).height >= 44, "a finger can hit the address");
  assert.equal(await bar(page).locator("[data-variant='destructive']").innerText(), "Reject", "it deletes the report");
  await hears(page, () => press(page, "Keep"), /Nothing is sent\./);
  await eventually(async () => assert.equal((await stored(keep)).status, "decided"));
  const { rows: past } = await (await fetch(`${dashboard.base}/api/review/history?kind=feedback`)).json();
  assert.deepEqual(past.filter((r) => r.id === keep).map((r) => [r.title, r.outcome, r.decidedBy]), [[`Peach ${n}, to keep`, "kept", "me"]]);

  // Reject asks once more. The report is gone then, and the panel says what was done, not that it was removed.
  await go(at(reject));
  await press(page, "Reject");
  assert.equal(writes().length, 1, "the first press only asks");
  await hears(page, () => press(page, "Reject"), /Deletes the report for good\./);
  await eventually(() => assert.equal(fs.existsSync(folder(reject)), false));
  assert.equal(await page.getByText("nothing records a decision").count(), 0, "it was decided here");
  await go(at(reject));
  await panel(page).getByText("Nothing waits under this address.").waitFor();

  // Changed while it is open: nothing is done, and it is read again.
  await go(at(other));
  await button(page, "Keep").waitFor();
  await settled(page);
  const file = path.join(folder(other), "report.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), happened: `Peach ${n}, another text` }));
  await button(page, "Keep").click();
  await bar(page).getByText("review the new revision").waitFor();
  assert.equal((await stored(other)).status, "waiting");
  await press(page, "Review it");
  // An answer that comes late and is a refusal: the report is there, and can still be decided.
  const route = `/api/feedback/${other.split(":")[1]}`;
  await whileFailing(page, route, async () => {
    const letGo = await hold(page, route, "fallback");
    await press(page, "Reject");
    await press(page, "Reject");
    await eventually(async () => assert.equal(await state(page), "busy"));
    letGo();
    await bar(page).getByRole("alert").filter({ hasText: "The file is locked." }).waitFor();
  }, { writes: true });
  await page.unrouteAll();
  assert.equal((await stored(other)).status, "waiting");
  // Rejected elsewhere: it is deleted, so nobody can say that it was decided. Opened anew: after the refusal it is read once more.
  await go(at(other));
  await button(page, "Keep").waitFor();
  await settled(page);
  fs.rmSync(folder(other), { recursive: true });
  await button(page, "Keep").click();
  await panel(page).getByText("nothing records a decision about it").waitFor();
  assert.equal(await panel(page).getByText("Already decided").count(), 0);
  // Kept elsewhere: the store has the time.
  const kept = addFeedback(ws, `Peach ${n}, kept elsewhere`, { hours: 1 }), of = path.join(folder(kept), "report.json");
  await go(at(kept));
  await button(page, "Reject").waitFor();
  await settled(page);
  fs.writeFileSync(of, JSON.stringify({ ...JSON.parse(fs.readFileSync(of, "utf8")), state: "kept", keptAt: new Date().toISOString() }));
  await press(page, "Reject");
  await press(page, "Reject");
  await said(page).filter({ hasText: /Already decided .*\. Nothing was written again/ }).waitFor();
  assert.ok(fs.existsSync(of), "a kept report isn't deleted by an old page");
});

// The store of the lessons keeps only what is approved now: nothing of a removal, and nothing of a change that was taken back.
flow("review.lesson-gone", desktop, async ({ page, go }) => {
  const text = writeLesson(ws, "quote-paths", { summary: "Another summary." });
  await go(at(text));
  await panel(page).getByText("Another summary.").first().waitFor();
  await settled(page);
  await reviewed(page);
  writeLesson(ws, "quote-paths");
  await button(page, "Approve").click();
  await panel(page).getByText("nothing records a decision about it").waitFor();
  assert.equal(await panel(page).getByText("Already decided").count(), 0, "the approval of the version before is no decision about this change");

  fs.rmSync(path.join(small, "content", "vault", "lessons", "read-first"), { recursive: true });
  await go(`${quiet.base}/review?item=${encodeURIComponent("lesson:read-first")}`);
  await button(page, "Approve removal").waitFor();
  await settled(page);
  await reviewed(page);
  await button(page, "Approve removal").click();
  await said(page).filter({ hasText: "Agents no longer get this lesson." }).waitFor();
  await bar(page).getByText("Queue clear · nothing waits for you").waitFor();
  assert.equal(await panel(page).getByText("nothing records a decision").count(), 0, "it was decided here");
});

flow("review.unshown", both, async ({ page, go }) => {
  // One file of the skill is no text, so the page can't show what would be approved.
  await go(at("activation:skill:claude/notes"));
  await panel(page).locator(".dodd-alert").filter({ hasText: "It can't be approved" }).first().waitFor();
  assert.equal(await bar(page).count(), 0, "nothing is offered that the server would refuse");
  await settled(page);
  await panel(page).getByRole("button", { name: "old.md" }).first().click();
  await panel(page).getByText("This file can't be shown: it isn't text, or it is too large.").first().waitFor();
  assert.equal(query(page).get("pane"), "compare");
});

flow("review.window", desktop, async ({ page, go }) => {
  await go(at(addIdea(ws, "p-window", "Window idea")));
  await noteOf(page).fill("Half a thought");
  await panel(page).evaluate((e) => { e.dataset.mine = "yes"; });
  for (const width of [1920, 1241, 1240, 1000, 760, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await eventually(async () => assert.deepEqual([await panel(page).getAttribute("data-mine"), await noteOf(page).inputValue()], ["yes", "Half a thought"], `at ${width}px it is the same panel`));
    await expectNotClipped(page);
  }
  await page.setViewportSize({ width: 1920, height: 900 });
  await eventually(async () => assert.equal(Math.round((await panel(page).boundingBox()).width), 760));
});

flow("review.page", both, async ({ page, phone, go, shot }) => {
  const q = await queue(), writes = watchWrites(page), n = phone ? "a" : "b";
  const pageOf = (id, more = "") => `${dashboard.base}/review/${id.slice(0, id.indexOf(":"))}/${encodeURIComponent(id.slice(id.indexOf(":") + 1))}${more}`;
  const whatWaits = page.locator(".dodd-record").getByRole("link", { name: "What waits" });
  for (const kind of ["question", "candidate", "lesson", "update", "activation", "proposal", "inbound", "feedback"]) {
    const item = q.items.find((i) => i.kind === kind && i.decidable && !i.leftover);
    if (!item) continue; // decided by a flow before
    await go(pageOf(item.id));
    await heading(page).filter({ hasText: item.title.slice(0, 40) }).waitFor();
    await eventually(async () => assert.ok((await page.title()).startsWith(item.title.slice(0, 30)), `the browser's tab says “${item.title}”: ${await page.title()}`));
    // Next writes the server's title late, and into <body> when it streams it there: the tab gets its name back.
    await page.evaluate(() => {
      const late = document.createElement("title");
      late.textContent = "The server's late title";
      for (const title of document.querySelectorAll("head > title, body > title")) title.remove();
      document.body.prepend(late);
    });
    await eventually(async () => assert.ok((await page.title()).startsWith(item.title.slice(0, 30)), `after a late title in <body> the tab still says “${item.title}”: ${await page.title()}`));
    await button(page, item.actions[0].label).waitFor();
    if (["update", "activation", "lesson"].includes(kind)) {
      await panel(page).getByRole("tab", { name: /Compare files/ }).press("Enter");
      await eventually(() => assert.equal(query(page).get("pane"), "compare"));
    }
    await shot(`page-${kind}`);
    await expectNotClipped(page);
    await expectAccessible(page);
    if (phone) await expectTargets(page, { scope: ".dodd-record" });
  }

  // From the panel, with an id that holds what an address uses itself, and back to the same filter.
  const cid = `log:missions/fern/summary.md#draft-${n}`, id = addCandidate(ws, cid, `Fern ${n} lesson`);
  await go(url("?q=fern&kind=candidate"));
  await openRow(page, `Fern ${n} lesson`);
  await noteOf(page).fill("Known already.");
  if (phone) await go(pageOf(id, "?q=fern&kind=candidate"));
  else {
    await settled(page); // the panel refuses a press in its first half second
    await panel(page).getByRole("link", { name: "Open full page" }).click();
  }
  await page.waitForURL(pageOf(id, "?q=fern&kind=candidate"));
  await page.locator(".dodd-record").waitFor();
  assert.equal(await noteOf(page).inputValue(), "Known already.", "the note is the same one");
  // It can be read again there, and changed while it is open.
  editQueue(ws, "candidate", (all) => { all.find((i) => i.cid === cid).draft.summary = "Another summary of the fern."; });
  await press(page, "Reject");
  await bar(page).getByText("review the new revision").waitFor();
  await panel(page).getByText("Another summary of the fern.").first().waitFor();
  await press(page, "Review it");
  assert.equal(await noteOf(page).inputValue(), "Known already.");
  const before = parseInt(await menu(page, phone), 10);
  await press(page, "Reject");
  await said(page).filter({ hasText: "Keeps it as rejected" }).waitFor();
  assert.equal(await bar(page).getByText("Queue clear").count(), 0, "nobody looked at what else waits");
  await eventually(async () => assert.equal(parseInt(await menu(page, phone), 10), before - 1, "the menu follows"));
  assert.equal(writes().length, 2, "opening writes nothing");
  await whatWaits.click();
  await page.waitForURL(url("?q=fern&kind=candidate"));
  await page.getByText("No items match these filters").waitFor();
  assert.equal(await row(page, `Fern ${n}`).count(), 0, "the list knows it, too");

  // Decided, never there, and gone while it is open.
  await go(pageOf(id));
  await panel(page).getByText(/^It was decided/).waitFor();
  await whatWaits.waitFor();
  assert.deepEqual(await typedFor(page), []);
  await go(pageOf("question:Q-neverasked"));
  await panel(page).getByText("Nothing waits under this address. It never did, or nothing records what became of it.").waitFor();
  await whatWaits.waitFor();
  const gone = addCandidate(ws, `c-moss-${n}`, "Moss lesson");
  await go(pageOf(gone));
  await button(page, "Accept").waitFor();
  editQueue(ws, "candidate", (all) => all.splice(all.findIndex((i) => i.cid === `c-moss-${n}`), 1));
  await press(page, "Accept");
  await panel(page).getByText("This item doesn't wait any more, and nothing records a decision about it.").waitFor();
  await whatWaits.waitFor();
  // A link from 0.65.0, in the list and as an address of its own: the item, under its name of today.
  const change = (await queue()).items.find((i) => i.kind === "update" && i.decidable), [, project, ref] = /^update:([^/]+)\/(.+)$/.exec(change.id);
  await go(at(`update:${project}:${ref}`));
  await opened(page, change.id, change.title);
  await go(`${dashboard.base}/review/update/${project}:${ref}`);
  await heading(page).filter({ hasText: change.title }).waitFor();
  // A kind that isn't one: the page for an address that leads nowhere (its loading screen was sent before, so the status is 200).
  await page.goto(`${dashboard.base}/review/nonsense/x`);
  await page.getByRole("heading", { name: /not found/i }).first().waitFor();
});

const box = (page, title) => page.getByRole("checkbox", { name: new RegExp(`^Choose .*${title}`) });
const reasonOf = (page) => page.getByRole("textbox", { name: "Reason", exact: true });
const rejectAll = (page, n) => page.getByRole("button", { name: n ? `Reject ${n}` : "Reject", exact: true });
const started = (page) => page.getByRole("button", { name: "Select", exact: true });
const alertOf = (page, text) => page.locator(".dodd-page > [data-part='list'] .dodd-alert").filter({ hasText: text });
/** What the store keeps of an item: how it was decided, and why. */
const kept = (which, cid) => { const i = JSON.parse(fs.readFileSync(fileOf(ws, which === "idea" ? ".dodd/proposals/queue.json" : ".dodd/lessons/queue.json"), "utf8")).items.find((x) => x.cid === cid); return [i.status, i.decisionNote ?? i.outcome?.note]; };

flow("review.several", both, async ({ page, phone, go, shot }) => {
  const n = phone ? "rowan" : "yew", writes = watchWrites(page);
  addCandidate(ws, `c-${n}`, `The ${n} lesson`);
  addIdea(ws, `p-${n}`, `The ${n} idea`);
  addIdea(ws, `p-${n}-2`, `The ${n} other`);
  addQuestion(ws, n, `Which ${n} question?`);
  await go(url(`?q=${n}`));
  await started(page).click();
  await box(page, "lesson").waitFor();
  assert.equal(await page.getByRole("checkbox").count(), 3, "a question is decided by itself");
  assert.equal(await rejectAll(page).getAttribute("aria-disabled"), "true");
  await box(page, "lesson").check();
  await box(page, "idea").check();
  assert.equal(await rejectAll(page, 2).getAttribute("aria-disabled"), "true", "it needs a reason");
  const listAt = () => rows(page).first().evaluate((e) => Math.round(e.getBoundingClientRect().top)), before = await listAt();
  await reasonOf(page).fill("Not this year.");
  if (!phone) assert.equal(await listAt(), before, "typing doesn't move the list");
  await settled(page);
  await shot("several");
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row a" });
  assert.deepEqual(writes(), [], "choosing writes nothing");
  assert.equal(await page.locator(".dodd-page .dodd-toolbar").evaluate((e) => getComputedStyle(e).position), "sticky", "the reason stays in view, however far down the rows are");
  // A row still opens: what is chosen can be read first, and stays chosen.
  if (!phone) {
    await openRow(page, `The ${n} idea`);
    await settled(page);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    assert.equal(await box(page, "idea").isChecked(), true);
  }
  await settled(page);
  await rejectAll(page, 2).dblclick();
  await page.getByText("Rejected 2 items").first().waitFor();
  await started(page).waitFor();
  assert.deepEqual([kept("candidate", `c-${n}`), kept("idea", `p-${n}`), kept("idea", `p-${n}-2`)[0]], [["rejected", "Not this year."], ["rejected", "Not this year."], "pending"]);
  assert.deepEqual(writes(), ["POST /api/review/reject-several"], "a double press sends once");
  await eventually(async () => assert.equal(await rows(page).count(), 2, "the two that were left out"));
  await started(page).click();
  assert.equal(await reasonOf(page).inputValue(), "", "the reason went with them");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await page.getByRole("checkbox").count(), 0);
});

flow("review.several-part", desktop, async ({ page, go }) => {
  for (const name of ["one", "two", "three"]) addIdea(ws, `p-sloe-${name}`, `Sloe ${name}`);
  const route = "/api/review/reject-several", still = () => reasonOf(page).inputValue();
  await go(url("?q=sloe"));
  await started(page).click();
  for (const name of ["one", "two", "three"]) await box(page, name).check();
  await reasonOf(page).fill("Too much.");
  // No answer: nobody knows, everything stays as it was, and it can be sent again.
  await page.route((u) => u.pathname === route, (r) => r.abort());
  await rejectAll(page, 3).click();
  await alertOf(page, "3 of 3 didn't go through as asked").waitFor();
  assert.equal(await still(), "Too much.");
  await page.unrouteAll();
  // One was changed since it was chosen, and the server never hears of another: the third goes through, and each of the two is named with its reason.
  // The route takes only a request that the page itself sent, so its answer is left as it is.
  editQueue(ws, "idea", (all) => { all.find((i) => i.cid === "p-sloe-two").draft.summary = "Another summary."; });
  await page.route((u) => u.pathname === route, (r) => {
    const { items, reason } = r.request().postDataJSON();
    return r.continue({ postData: JSON.stringify({ items: items.filter((i) => i.id !== "proposal:p-sloe-three"), reason }) });
  });
  await rejectAll(page, 3).click();
  await alertOf(page, "2 of 3 didn't go through as asked").waitFor();
  assert.deepEqual([kept("idea", "p-sloe-one"), kept("idea", "p-sloe-two")[0], kept("idea", "p-sloe-three")[0]], [["rejected", "Too much."], "pending", "pending"]);
  await page.getByText("The answer doesn't say what became of it.").first().waitFor({ state: "attached" });
  assert.deepEqual([await still(), await box(page, "two").isChecked(), await box(page, "three").isChecked()], ["Too much.", false, true], "what changed is read again before it is chosen again");
  await page.unrouteAll();
  await rejectAll(page, 1).click();
  await started(page).waitFor();
  assert.deepEqual([kept("idea", "p-sloe-three"), kept("idea", "p-sloe-two")[0]], [["rejected", "Too much."], "pending"]);
});

flow("review.leftover-all", desktop, async ({ page, go }) => {
  const added = spawnSync(process.execPath, ["--import", "tsx", path.join(APP, "e2e", "fixtures", "review.mjs"), ws, "leftovers"], { cwd: APP, encoding: "utf8", windowsHide: true });
  assert.equal(added.status, 0, added.stderr);
  const left = async () => (await queue()).items.filter((i) => i.leftover);
  const all = (await left()).filter((i) => i.title.includes("Leftover of")), writes = watchWrites(page);
  assert.equal(all.length, 3);
  await go(url("?q=leftover+of"));
  await page.getByRole("button", { name: "Decline all 3", exact: true }).click();
  await page.getByText("Decline all 3? This closes them for good, and nothing more of them is written.").waitFor();
  assert.deepEqual(writes(), [], "the first press only asks");
  assert.equal(await focused(page), "Cancel");
  // One fails: the others are done, and it is named.
  let first = true;
  await page.route((u) => u.pathname === "/api/knowledge-updates", (r) => (first ? (first = false, r.fulfill({ status: 500, json: { error: "The file is locked" } })) : r.fallback()));
  await settled(page);
  await page.getByRole("button", { name: "Decline 3", exact: true }).dblclick();
  await alertOf(page, "The file is locked.").waitFor();
  assert.equal(writes().length, 3);
  await eventually(async () => assert.deepEqual((await left()).filter((i) => i.title.includes("Leftover of")).map((i) => i.id), [all[0].id]));
  await eventually(async () => assert.equal(await rows(page).count(), 1));
  assert.equal(await page.getByRole("button", { name: /^Decline all/ }).count(), 0, "a single one is declined in its panel");
  // None is left: what went wrong still stands on the page, until it is hidden.
  await openRow(page, "Leftover of");
  await press(page, "Decline");
  await eventually(async () => assert.equal(await rows(page).count(), 0));
  await alertOf(page, "The file is locked.").getByRole("button", { name: "Hide" }).click();
  assert.equal(await alertOf(page, "The file is locked.").count(), 0);
});

flow("review.recent", both, async ({ page, phone, go, shot }) => {
  const recent = page.getByRole("region", { name: "Recently decided" }), titles = recent.locator(".dodd-row a[data-part='title']");
  await go("/review");
  await page.getByText("Nothing waits for you").waitFor();
  await page.waitForLoadState("networkidle");
  assert.equal(await recent.count(), 0, "no heading where nothing was ever decided");

  const n = phone ? "a" : "b", now = Date.now();
  for (let i = 1; i <= 6; i++) put(ws, `.dodd/decisions/Q-rec${n}0${i}.json`, { id: `Q-rec${n}0${i}`, question: `Decided ${n}${i}?`, options: ["Yes", "No"], allow_other: false, asked_by: { kind: "task", ref: "T-0001" }, created: new Date(now - 86_400_000).toISOString(), answer: { choice: "Yes", at: new Date(now - i).toISOString() } }); // later than what the flows before have decided
  await go(url());
  await recent.waitFor();
  assert.deepEqual(await titles.allInnerTexts(), [1, 2, 3, 4, 5].map((i) => `Decided ${n}${i}?`), "the last five, newest first");
  const under = async () => (await recent.boundingBox()).y >= (await page.locator(".dodd-page > [data-part='list'] > [data-part='rows']").boundingBox()).y;
  assert.ok(await under() && await rows(page).count() > 0, "under what waits");
  assert.equal(await recent.getByRole("link", { name: "All history" }).getAttribute("href"), "/review?tab=history");
  await recent.scrollIntoViewIfNeeded();
  await settled(page);
  await shot("recently-decided");
  await expectNotClipped(page);
  await expectAccessible(page);

  // A kind that can't be read: the list says so with its count, and these are still there.
  const file = fileOf(ws, ".dodd/proposals/queue.json"), kept = fs.readFileSync(file);
  const bad = [7, 8].map((i) => `.dodd/decisions/Q-rec${n}0${i}.json`);
  for (const rel of [".dodd/proposals/queue.json", ...bad]) put(ws, rel, "{");
  try {
    await go(url());
    await recent.getByText(/^A newer decision may be missing: (Questions, Ideas|Ideas, Questions) can't be read\.$/).waitFor(); // each kind once
    assert.equal(await titles.count(), 5);
    assert.match(await count(page), /^(\d+) of at least \1$/, "as History says it");
  } finally {
    fs.writeFileSync(file, kept);
    for (const rel of bad) fs.rmSync(fileOf(ws, rel), { force: true });
  }

  await go(url());
  await titles.first().click();
  await page.waitForURL(`**/review?tab=history&item=${encodeURIComponent(`question:Q-rec${n}01`)}`);
  await heading(page).filter({ hasText: `Decided ${n}1?` }).waitFor();
});

flow("review.paused", both, async ({ page, go, shot }) => {
  const state = [".dodd/lessons/activations.json", ".dodd/activation/state.json"].map((rel) => fileOf(small, rel));
  for (const file of state) fs.rmSync(file, { force: true });
  await go(`${quiet.base}/review`);
  const approve = page.getByRole("button", { name: "Approve current set" });
  for (const [title, name, change] of [
    ["Lessons are paused on this machine", "Title of quote-paths", () => writeLesson(small, "quote-paths", { summary: `Another summary, ${Date.now()}.` })],
    ["Activation is paused on this machine", "claude/release", () => writeSkill(small, "release", `Changed at ${Date.now()}.`)],
  ]) {
    const notice = alertOf(page, title), set = page.getByRole("region", { name: `What would be approved: ${title}` });
    await notice.waitFor();
    assert.equal(await approve.count(), 0, "nothing can be approved before it was shown");
    await notice.getByRole("button", { name: "Look at the set" }).click();
    await set.getByText(name).waitFor();
    assert.equal(await approve.getAttribute("aria-disabled"), "true");
    await set.getByRole("checkbox", { name: "I reviewed this set" }).check();
    await settled(page);
    await shot(`paused-${title.split(" ")[0]}`);
    await expectNotClipped(page);
    await expectAccessible(page);
    // It changes meanwhile: nothing is approved, and the new set has to be read.
    change();
    await approve.click();
    await alertOf(page, /changed|moved/i).last().waitFor();
    await eventually(async () => assert.equal(await set.getByRole("checkbox").isChecked(), false));
    await set.getByRole("checkbox").check();
    await approve.click();
    await page.getByText(/Approved the (one|\d+) shown/).first().waitFor();
    await notice.waitFor({ state: "detached" });
  }
  for (const file of state) assert.ok(fs.existsSync(file));
});

flow("review.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go, shot }) => {
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await go(url());
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  }
  await shot("list");
  const list = page.url();
  await openRow(page, "Which port");
  await eventually(async () => {
    const [foot, tabs] = await page.evaluate(() => [".dodd-panel > [data-part='footer']", ".dodd-phone-tabs"].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; }));
    assert.ok(Math.abs(foot.bottom - tabs.top) < 6 && foot.top > 200, `the bar stands on the tab bar: ${JSON.stringify([foot, tabs])}`);
  });
  await expectTargets(page, { scope: ".dodd-panel" });
  const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main, .dodd-panel")].map((e) => e.scrollWidth - e.clientWidth)));
  assert.ok(wide < 1, `something scrolls sideways by ${wide}px`);
  await settled(page);
  await page.locator(".topbar [data-part='back']").click();
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), list);

  // Those of a question stay in view over a text that is longer than the screen.
  const asked = addQuestion(ws, "long01", "Which text is the longest?", { options: ["The first", "The second"], context: Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1} of a long context.`).join("\n\n") });
  await go(at(asked));
  for (const name of ["The first", "The second"]) await button(page, name).waitFor();
  await settled(page);
  const seen = await panel(page).evaluate((e) => ({ position: getComputedStyle(e.querySelector(":scope > [data-part='footer']")).position, top: e.querySelector(":scope > [data-part='footer']").getBoundingClientRect().top, longer: e.scrollHeight > innerHeight * 1.5 }));
  assert.ok(seen.position === "sticky" && seen.longer && seen.top > 200 && seen.top < 800, JSON.stringify(seen));
  fs.rmSync(fileOf(ws, ".dodd/decisions/Q-long01.json"));

  // Those of a candidate and of an update would cover nearly half of the screen: they stand under the text, not over it.
  for (const kind of ["candidate", "update"]) {
    await go(at((await queue()).items.find((i) => i.kind === kind && i.decidable && !i.leftover).id));
    await noteOf(page).waitFor();
    await eventually(async () => assert.equal(await panel(page).locator("> [data-part='footer']").evaluate((e) => getComputedStyle(e).position), "static", kind));
  }

  // "Review it" leads to the beginning of the new text, whatever scrolls.
  const long = (summary) => writeLesson(ws, "long-one", { summary, body: Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of a long lesson.`).join("\n\n") });
  await go(at(long("The first text.")));
  await button(page, "Approve").waitFor();
  await settled(page);
  await reviewed(page);
  long("The second text.");
  const top = () => page.evaluate(() => { let most = 0; for (let e = document.querySelector(".dodd-panel"); e; e = e.parentElement) most = Math.max(most, e.scrollTop); return most; });
  await page.evaluate(() => { for (let e = document.querySelector(".dodd-panel"); e; e = e.parentElement) e.scrollTop = e.scrollHeight; });
  assert.ok((await top()) > 200, "it is long enough to scroll");
  await button(page, "Approve").click();
  await press(page, "Review it");
  await eventually(async () => assert.equal(await top(), 0));
});

flow("review.bar", desktop, async ({ page, go }) => {
  // On a computer the bar of every kind stays in view, that of a candidate, the tallest, too.
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const kind of ["candidate", "update", "question"]) {
    await go(at((await queue()).items.find((i) => i.kind === kind && i.decidable && !i.leftover).id));
    await noteOf(page).or(bar(page).getByRole("button").first()).first().waitFor();
    await settled(page);
    assert.equal(await panel(page).locator("> [data-part='footer']").evaluate((e) => getComputedStyle(e).position), "sticky", kind);
  }
});

// After the others: it takes items away that they count.
flow("review.decide", desktop, async ({ page, go }) => {
  // One of every kind, decided with what it needs; the store says so, the row goes and the numbers follow.
  addQuestion(ws, "pear01", "Pear: may it start?", { options: ["It may", "Not yet"] });
  const idea = addIdea(ws, "p-pear", "Pear idea"), candidate = addCandidate(ws, "c-pear", "Pear lesson");
  const lesson = writeLesson(ws, "pear-new"), skill = writeSkill(ws, "pear", "First.");
  const update = (await queue()).items.find((i) => i.title.includes("Record the new port")).id;
  const cases = [
    ["question:Q-pear01", "It may", /Answers "It may"/, () => {}],
    [idea, "Reject", /isn't offered again/, () => noteOf(page).fill("Built already.")],
    [candidate, "Accept", /Writes the lesson/, () => {}],
    [lesson, "Approve", /Agents get the lesson/, () => reviewed(page)],
    [skill, /^Approve/, /./, () => reviewed(page)],
    [update, "Apply", /Writes the file as shown/, () => reviewed(page)],
    ["inbound:feed/deploy-1", "Archive", /Takes it off this list/, () => {}],
    [(await queue()).items.find((i) => i.kind === "feedback").id, "Keep", /Nothing is sent/, () => {}],
  ];
  for (const [id, name, words, give] of cases) {
    const waited = (await queue()).count;
    await go(at(id));
    const control = bar(page).getByRole("button", { name, exact: typeof name === "string" }).first();
    await control.waitFor();
    await settled(page);
    await give();
    await hears(page, () => control.click(), words);
    await eventually(async () => assert.equal((await stored(id)).status, "decided", id));
    await eventually(async () => assert.equal(await count(page), `${waited - 1} of ${waited - 1}`, id));
    await eventually(async () => assert.equal(parseInt(await menu(page, false), 10), waited - 1, `the menu after ${id}`));
  }
  assert.match(fs.readFileSync(fileOf(ws, "content/projects/orbit/guide.md"), "utf8"), /with the new port/);
});

flow("review.clear", desktop, async ({ page, go }) => {
  await go(`${quiet.base}/review`);
  await page.getByText("Nothing waits for you").waitFor();
  addQuestion(small, "last01", "The last one?");
  await go(`${quiet.base}/review`);
  await openRow(page, "The last one?");
  await press(page, "Yes");
  await bar(page).getByText("Queue clear · nothing waits for you").waitFor();
  await page.waitForTimeout(2600); // longer than the words stand
  assert.equal(await bar(page).getByText("Queue clear · nothing waits for you").isVisible(), true, "the last words stay");
  await page.locator(".dodd-page > [data-part='list']").getByText("Nothing waits for you").waitFor();
  await page.mouse.move(0, 0);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  assert.notEqual(await focused(page), "", "the focus isn't lost with the row");
});

flow("review.round-next", desktop, async ({ page, go }) => {
  // A round stands between two questions and has no panel: going on passes it, and at the end the bar leads to its page.
  const [first, second] = [["plum01", 5], ["plum02", 3]].map(([id, hours]) => addQuestion(small, id, `Plum, ${id}?`, { hours })), round = addRound(small, "R-plum0000", { hours: 4, title: "Plum, the round" });
  // Its row says "Questions", and the filter of that name finds it beside the single ones.
  await go(`${quiet.base}/review?q=plum`);
  await row(page, "Plum, the round").waitFor();
  await page.getByRole("combobox", { name: "Kind", exact: true }).click();
  await page.getByRole("option", { name: "Questions", exact: true }).click();
  await eventually(() => assert.equal(query(page).get("kind"), "question"));
  await eventually(async () => assert.equal(await rows(page).count(), 3));
  await row(page, "Plum, the round").waitFor();
  await go(`${quiet.base}/review?q=plum`);
  await openRow(page, "Plum, plum01?");
  await press(page, "Yes");
  await opened(page, second, "Plum, plum02?");
  await press(page, "Yes");
  const on = bar(page).getByRole("link", { name: "Next: a round of questions" });
  await on.waitFor();
  await page.waitForTimeout(2600); // longer than the words stand
  assert.equal(query(page).get("item"), second, "a round never opens in the panel");
  assert.equal(await bar(page).getByText("Queue clear").count(), 0);
  assert.equal(await on.getAttribute("href"), `/review/round/${round}`);
  assert.notEqual(first, second);
  fs.rmSync(fileOf(small, `.dodd/decisions/${round}.json`)); // the next test begins with nothing that waits
});
