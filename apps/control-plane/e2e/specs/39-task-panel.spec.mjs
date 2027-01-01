// One task on the page kit, beside the Tasks list and at /tasks/<id>, over a workspace of its own whose files change here. What every record
// does the same (states of reading, address, Back, the leave question) is spec 31; the rules of a change are scripts/task-record.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { AGENTS, commentsFile, fileOf, MINE, put, writeAround, writeComment, writeTask, writeTasks } from "../fixtures/tasks.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, focused, links, rows } from "../lib/list-page.mjs";
import { focusSeen, scrolled, tabScrollsNothing } from "../lib/device.mjs";
import { eventually, keepMine, settle } from "../lib/page.mjs";
import { expectRecord, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { expectNoQuestion, expectOldTitleBack, expectTitleKept, TITLE_LOSSES } from "../lib/title-kept.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-task-panel-")));
const ws = path.join(root, "ws");
const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
let numbers;
before(async () => {
  numbers = writeTasks(ws);
  writeAround(ws, homes.CLAUDE_CONFIG_DIR);
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  // The workspace is in Tokyo; the browser is not.
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", TZ: "Asia/Tokyo", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/tasks${query}`;
const id = (key) => `T-${String(numbers[key]).padStart(4, "0")}`;
const file = (key) => fs.readFileSync(fileOf(ws, numbers[key]), "utf8");
const panel = (page) => page.locator(".dodd-panel");
const row = (page, words) => rows(page).filter({ hasText: words });
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
/** With a key: a click right after something has appeared is taken for the second one of a double click. */
const press = (page, name) => button(page, name).press("Enter");
const chip = (page, name) => panel(page).getByRole("combobox", { name, exact: true });
const notes = (page) => panel(page).getByRole("textbox", { name: "Notes", exact: true });
const comment = (page) => panel(page).getByRole("textbox", { name: "Add a comment" });
const bar = (page) => panel(page).getByRole("group", { name: "Save changes" });
const choose = async (page, name, value) => {
  await settled(page); // of the choice before, for the same reason
  await chip(page, name).click();
  await page.getByRole("option", { name: value }).click();
};
const open = async (page, key) => {
  await links(page).nth(await rows(page).evaluateAll((all, key) => all.findIndex((e) => e.textContent.includes(key)), key)).click();
  await panel(page).getByText(`Notes of ${key}`).first().waitFor();
  await settled(page);
};
/** The address of a task's file. One function for each: `unroute` only takes away what was given to `route`. */
const of = {};
const isTask = (key) => (of[key] ??= (u) => u.pathname === `/api/tasks/${id(key)}`);
/** Holds back every write to a task until the returned function is called. */
async function hold(page, key) {
  let go;
  const gate = new Promise((done) => { go = done; });
  await page.route(isTask(key), async (route) => { await gate; await route.continue().catch(() => {}); });
  return async () => { go(); };
}

flow("task.record", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url("?owner=me"), param: "task", name: "Write the retry schedule for partners", noun: "task", from: "/api/tasks/record", phone, missing: "This task is not there any more. It may have been deleted." });
});

// B02: the focus lands in the opened task, also when it is read late, and never leaves it on the way: ten of ten.
flow("task.focus", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  await page.route((u) => u.pathname === "/api/tasks/record", async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    await route.continue().catch(() => {});
  });
  await go(url());
  for (let i = 0; i < 10; i++) {
    const name = await links(page).nth(i).textContent();
    await rows(page).nth(i).tap();
    await panel(page).waitFor();
    await eventually(async () => assert.equal(await panel(page).evaluate((e) => e.contains(document.activeElement)), true, `${i + 1}: "${name}"`));
    await page.evaluate(() => {
      globalThis.outside = [];
      globalThis.look = new MutationObserver(() => { if (!document.activeElement?.closest(".dodd-panel")) globalThis.outside.push(document.activeElement?.tagName ?? "nothing"); });
      globalThis.look.observe(document.body, { childList: true, subtree: true });
    });
    await comment(page).waitFor();
    assert.deepEqual(await page.evaluate(() => { globalThis.look.disconnect(); return globalThis.outside; }), [], `${i + 1}: the focus left "${name}" when it was read`);
    await page.goBack();
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.equal(await focused(page), name, "and back on its row"));
  }
});

flow("task.looks", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url(`?task=${MINE}`));
  await panel(page).getByText("Verified the 15m backoff limit").first().waitFor();
  await panel(page).getByRole("link", { name: "Fix payout queue timeout backoff" }).waitFor();
  await expectAccessible(page);
  await expectNotClipped(page);
  if (phone) await expectTargets(page, { scope: ".dodd-panel" });
  const text = await panel(page).innerText();
  for (const words of ["ATLAS-142", "2 of 5", "Payouts reliability", "Retry failed payouts after bank timeout · Payments 2027", "Missing", "payments#48"]) assert.ok(text.includes(words), `"${words}" in ${text}`);
  assert.deepEqual([await chip(page, "Priority").innerText(), await chip(page, "Owner").innerText()], ["P1", "Me"]);
  assert.equal(await panel(page).getByText("Do it.").count(), 0);
  // 58 minutes ago is said in the workspace's zone, whatever the browser's is.
  const { at } = JSON.parse(fs.readFileSync(commentsFile(ws, MINE), "utf8").trim().split("\n").at(-1));
  const there = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" }).format(new Date(at));
  assert.ok((await panel(page).locator(".dodd-task-comments").textContent()).includes(there), there);

  // An agent's task can be read and answered, not changed.
  await go(url(`?task=${AGENTS}`));
  await panel(page).getByText("Agent task · read-only").waitFor();
  assert.deepEqual([await button(page, "Edit").count(), await button(page, "Delete").count(), await panel(page).getByRole("combobox").count(), await panel(page).getByRole("checkbox").evaluateAll((all) => all.every((e) => e.disabled))], [0, 0, 0, true]);
  await panel(page).getByText(/Agent working now/).first().waitFor();
  assert.ok(await comment(page).isEditable());
});

// The checklist stands in one place, also with code and links in it, and a link in an item can still be followed.
flow("task.checklist-once", { server: "empty" }, async ({ page, phone, go }) => {
  writeTask(ws, 4, { key: "ATLAS-142", title: "Retry failed payouts after bank timeout", body: "Before the list.\n\n- [x] Run `npm test`\n- [ ] Read [the runbook](https://example.com/runbook)\n" });
  await go(url(`?task=${MINE}`));
  const box = panel(page).getByRole("checkbox", { name: "Read the runbook" });
  await box.waitFor();
  assert.deepEqual([await panel(page).getByRole("checkbox").count(), await panel(page).getByText("npm test").count(), await panel(page).getByText("Before the list.").count()], [2, 1, 1]);
  const link = panel(page).getByRole("link", { name: "the runbook" });
  assert.deepEqual([await link.getAttribute("href"), await link.getAttribute("target")], ["https://example.com/runbook", "_blank"]);
  await expectAccessible(page);
  await expectNotClipped(page);
  if (phone) await expectTargets(page, { scope: ".dodd-panel" });
  await settled(page);
  await box.click();
  await eventually(() => assert.match(fs.readFileSync(fileOf(ws, 4), "utf8"), /- \[x\] Read \[the runbook\]/));
  writeTasks(ws);
  writeAround(ws, homes.CLAUDE_CONFIG_DIR);
});

/** The trail of a page inside others: the short levels stay whole, and the long titles share what is left. */
flow("task.trail", desktop, async ({ page, go, shot }) => {
  const long = (title) => `${title}, ${"and it goes on for as long as anybody could type it ".repeat(4)}to its end`;
  const retitle = (file, title) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^title: .*$/m, `title: "${long(title)}"`));
  retitle(fileOf(ws, 4), "Retry failed payouts");
  retitle(path.join(ws, "content", "missions", "payouts-reliability", "README.md"), "Payouts reliability");
  const levels = () => page.locator(".dodd-trail li > :is(a, span)").evaluateAll((all) => all.map((el) => ({ text: el.textContent.slice(0, 19), cut: el.scrollWidth > el.clientWidth, wide: Math.round(el.closest("li").getBoundingClientRect().width) })));
  await go(url(`/${MINE}`));
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await eventually(async () => {
      const all = await levels();
      assert.deepEqual(all.map((l) => [l.text, l.cut]), [["Projects", false], ["ATLAS", false], ["Payouts reliability", true], ["Retry failed payout", true]], `${width}`);
      assert.ok(Math.abs(all[2].wide - all[3].wide) <= 1, `${width}: the two long titles have the same room: ${JSON.stringify(all)}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${width}: no sideways scroll`);
    });
    await shot(`${width}`);
  }
  writeTasks(ws);
  writeAround(ws, homes.CLAUDE_CONFIG_DIR);
});

// What is set in the panel shows at once in its row, its group and the counts; two quick changes both arrive; a failure is never "Saved".
flow("task.change", desktop, async ({ page, go }) => {
  await go(url("?group=project"));
  await open(page, "ATLAS-148");
  await choose(page, "Status", "Done");
  await eventually(async () => assert.deepEqual([await count(page), await row(page, "ATLAS-148").count()], ["23 of 61", 0], "it left the open ones"));
  assert.match(await page.locator(".dodd-page details > summary").first().innerText(), /ATLAS · 8[\s\S]*5 of 13/);
  await choose(page, "Status", "To do");
  await eventually(async () => assert.equal(await count(page), "24 of 61"));

  const answer = await hold(page, "ATLAS-148");
  await choose(page, "Priority", "P3");
  await choose(page, "Project", "NOVA");
  assert.equal(await panel(page).getByText("Saved", { exact: true }).count(), 0);
  await answer();
  await eventually(() => assert.match(file("ATLAS-148"), /priority: p3[\s\S]*project: NOVA|project: NOVA[\s\S]*priority: p3/));
  await page.unroute(isTask("ATLAS-148"));
  await eventually(async () => assert.match(await page.locator(".dodd-page details > summary").nth(1).innerText(), /NOVA · 8/));

  // A save that fails keeps the old value, says so, and Retry sends it again.
  await page.route(isTask("ATLAS-148"), (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
  await choose(page, "Status", "Waiting");
  await panel(page).getByText("Could not save: The file is locked").waitFor();
  assert.match(await chip(page, "Status").innerText(), /To do/);
  assert.equal(await panel(page).getByText("Saved", { exact: true }).count(), 0);
  await page.unroute(isTask("ATLAS-148"));
  await press(page, "Retry");
  await eventually(() => assert.match(file("ATLAS-148"), /status: waiting/));

  // A title that somebody else has changed is not replaced unseen, and another field of the same file is.
  await panel(page).getByRole("button", { name: "Verify dead-letter queue alert threshold" }).click();
  // The file can't be read for a moment, as while somebody writes it: the open title field stays and keeps the focus.
  const field = panel(page).getByRole("textbox", { name: "Title", exact: true });
  const focusedField = () => field.evaluate((e) => e === document.activeElement, null, { timeout: 1000 }).catch(() => false);
  const whole = file("ATLAS-148");
  put(fileOf(ws, numbers["ATLAS-148"]), "---\ntitle: [half\n");
  await button(page, "Edit").waitFor({ state: "detached" }); // the panel has read the half file: its notes can't be edited
  assert.equal(await focusedField(), true, "the field is there with the focus while the file can't be read");
  const held = panel(page).getByText("The title can't be changed now. What you typed stays here.");
  await held.waitFor();
  put(fileOf(ws, numbers["ATLAS-148"]), whole);
  await button(page, "Edit").waitFor();
  assert.equal(await focusedField(), true, "the field still has the focus");
  await held.waitFor({ state: "detached" });
  writeTask(ws, numbers["ATLAS-148"], { key: "ATLAS-148", title: "Theirs", project: "ATLAS", priority: "p2", due: 0, status: "todo", body: "Notes of ATLAS-148.\n" });
  await row(page, "Theirs").waitFor();
  assert.equal(await focusedField(), true, "what is typed goes into the title, not to the page's keys");
  await page.keyboard.type("Mine");
  await page.keyboard.press("Enter");
  await panel(page).getByText(/The title is now “Theirs”/).waitFor();
  assert.match(file("ATLAS-148"), /Theirs/);
  await page.keyboard.press("Escape");
  writeTasks(ws);
});

// Enter on a title while the file is half written: the panel reads that before the save has ended, so nothing was saved and nothing may go.
const HELD = [["task.title-enter-first", "ATLAS-154", "read"], ["task.title-half-in-save", "ATLAS-163", "write"]];
for (const [name, key, holds] of HELD) {
  flow(name, desktop, async ({ page, go }) => {
    try {
      await go(url(`?task=${id(key)}`));
      await panel(page).getByText(`Notes of ${key}`).first().waitFor();
      await settled(page);
      // Held back: the page's next read of the task (Enter then comes before it has seen the half file), or the save itself.
      // Before a key is pressed: a request sent right after `page.route` can pass it by.
      let release;
      const gate = new Promise((done) => { release = done; });
      const address = holds === "read" ? (u) => u.pathname === "/api/tasks/record" : isTask(key);
      await page.route(address, async (route) => { await gate; await route.continue().catch(() => {}); });
      await panel(page).locator("[data-part=rename]").click();
      const field = panel(page).getByRole("textbox", { name: "Title", exact: true });
      const kept = async (words) => assert.deepEqual([await field.evaluate((e) => e === document.activeElement, null, { timeout: 1000 }).catch(() => false), await field.inputValue({ timeout: 1000 }).catch(() => null)], [true, "Mine"], words);
      await page.keyboard.type("Mine");
      const whole = file(key);
      if (holds === "read") put(fileOf(ws, numbers[key]), "---\ntitle: [half\n");
      const sent = page.waitForRequest((r) => r.method() === "PATCH" && isTask(key)(new URL(r.url())));
      await page.keyboard.press("Enter");
      await sent;
      if (holds === "write") put(fileOf(ws, numbers[key]), "---\ntitle: [half\n");
      release();
      await button(page, "Edit").waitFor({ state: "detached" });
      const sentence = panel(page).getByText("The title can't be changed now. What you typed stays here.");
      await sentence.waitFor();
      await kept("the field, what was typed and the focus stay");

      // What the sentence promises holds also against leaving: another record and closing ask first.
      for (const go of [() => links(page).filter({ hasText: "Retry failed payouts" }).click(), () => panel(page).getByRole("button", { name: "Close panel" }).click()]) {
        await go();
        const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
        await asks.getByRole("button", { name: "Keep editing" }).click();
        await asks.waitFor({ state: "detached" });
        await field.focus();
        await kept("still here after Keep editing");
      }

      put(fileOf(ws, numbers[key]), whole);
      await button(page, "Edit").waitFor();
      await sentence.waitFor({ state: "detached" });
      await panel(page).getByText(/Could not save the title/).waitFor();
      await kept("and after the file can be read again");
      await page.keyboard.press("Enter");
      await eventually(() => assert.match(file(key), /title: "?Mine"?/));
    } finally {
      writeTasks(ws); // also after a failure: the flows behind this one read the same files
    }
  });
}

// The file can be read again while the question stands: what "Discard changes" drops is not saved on the way out, and one yes is enough.
for (const way of ["closing", "another row"]) {
  flow(`task.title-discard by ${way}`, desktop, async ({ page, go }) => {
    try {
      await go(url(`?task=${id("ATLAS-154")}`));
      await panel(page).getByText("Notes of ATLAS-154").first().waitFor();
      await settled(page);
      await panel(page).locator("[data-part=rename]").click();
      await page.keyboard.type("Dropped");
      const whole = file("ATLAS-154");
      put(fileOf(ws, numbers["ATLAS-154"]), "---\ntitle: [half\n");
      const sentence = panel(page).getByText("The title can't be changed now. What you typed stays here.");
      await sentence.waitFor();
      if (way === "closing") await panel(page).getByRole("button", { name: "Close panel" }).click();
      else await links(page).filter({ hasText: "Publish payout worker" }).click();
      const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
      await asks.waitFor();
      put(fileOf(ws, numbers["ATLAS-154"]), whole);
      await sentence.waitFor({ state: "detached" });
      const writes = [];
      page.on("request", (r) => { if (r.method() === "PATCH") writes.push(r.url()); });
      await asks.getByRole("button", { name: "Discard changes" }).click();
      if (way === "closing") await panel(page).waitFor({ state: "detached" });
      else await panel(page).getByText("Notes of ATLAS-163").first().waitFor();
      await settled(page);
      assert.deepEqual([await asks.count(), writes], [0, []]);
      assert.equal(file("ATLAS-154"), whole);
    } finally {
      writeTasks(ws);
    }
  });
}

// Enter on a title that was held, and refused (somebody else gave another title meanwhile): it is still not saved, so leaving still asks.
flow("task.title-refused", desktop, async ({ page, go }) => {
  try {
    await go(url(`?task=${id("ATLAS-154")}`));
    await panel(page).getByText("Notes of ATLAS-154").first().waitFor();
    await settled(page);
    await panel(page).locator("[data-part=rename]").click();
    await page.keyboard.type("Mine");
    put(fileOf(ws, numbers["ATLAS-154"]), "---\ntitle: [half\n");
    await panel(page).getByText("The title can't be changed now. What you typed stays here.").waitFor();
    writeTask(ws, numbers["ATLAS-154"], { key: "ATLAS-154", title: "Theirs", project: "ATLAS", priority: "p2", due: 4, body: "Notes of ATLAS-154.\n" });
    const only = panel(page).getByText("Only Enter saves this title now.");
    await only.waitFor();
    const field = panel(page).getByRole("textbox", { name: "Title", exact: true });
    await field.press("Enter");
    await panel(page).getByText(/The title is now “Theirs”/).waitFor();
    await only.waitFor();
    await links(page).filter({ hasText: "Publish payout worker" }).click();
    const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
    await asks.getByRole("button", { name: "Keep editing" }).click();
    await asks.waitFor({ state: "detached" });
    assert.equal(await field.inputValue(), "Mine");
    await field.press("Enter");
    await eventually(() => assert.match(file("ATLAS-154"), /title: "?Mine"?/));
    await field.waitFor({ state: "detached" });
  } finally {
    writeTasks(ws);
  }
});

// An ordinary title whose save failed: the same question as for one that was held.
const titled = () => ({
  url: url(), name: "Add 429 Retry-After header unit tests", other: "Publish payout worker", writes: isTask("ATLAS-154"), restore: () => writeTasks(ws), stored: () => file("ATLAS-154"),
  theirs: () => writeTask(ws, numbers["ATLAS-154"], { key: "ATLAS-154", title: "Theirs", project: "ATLAS", priority: "p2", due: 4, body: "Notes of ATLAS-154.\n" }),
});
for (const loss of TITLE_LOSSES) flow(`task.title-failed: ${loss.join(", ")}`, desktop, ({ page, go }) => expectTitleKept(page, go, loss, titled()));
flow("task.title-failed: the old title again", desktop, ({ page, go }) => expectOldTitleBack(page, go, titled()));
flow("task.title-saved asks nothing", desktop, ({ page, go }) => expectNoQuestion(page, go, titled()));

// Notes, their checklist and the smaller fields: nothing typed is lost, lands on another task or replaces what nobody has seen.
flow("task.notes", { server: "empty" }, async ({ page, phone, go }) => {
  await go("about:blank");
  await go(url("?group=project"));
  await open(page, "ATLAS-154");
  await press(page, "Edit");
  await eventually(async () => assert.equal(await notes(page).evaluate((e) => e === document.activeElement), true, "Edit puts the cursor into the notes"));
  await notes(page).fill("My own words");
  await panel(page).getByText("1 unsaved change: text of the notes").waitFor();

  // Another task changes, then another field of this one: the text and the cursor stay.
  writeTask(ws, numbers["ATLAS-163"], { key: "ATLAS-163", title: "Renamed outside", project: "ATLAS", priority: "p3", due: 7, body: "Notes of ATLAS-163.\n" });
  writeTask(ws, numbers["ATLAS-154"], { key: "ATLAS-154", title: "Renamed, too", project: "ATLAS", priority: "p2", due: 4, body: "Notes of ATLAS-154.\n" });
  await eventually(async () => assert.match(await panel(page).innerText(), /Renamed, too/));
  assert.deepEqual(await notes(page).evaluate((e) => [e.value, e === document.activeElement]), ["My own words", true]);

  // To another task and back by the keys, by Back, and after a reload: nobody is asked, and it is still there.
  if (!phone) {
    await links(page).nth(4).focus();
    await page.keyboard.press("j");
    await panel(page).getByText("Notes of ATLAS-157").waitFor();
    assert.equal(await notes(page).count(), 0, "another task has its own");
    await page.keyboard.press("k");
    await eventually(async () => assert.equal(await notes(page).inputValue(), "My own words", "j and k"));
  }
  await page.goBack();
  await panel(page).waitFor({ state: "detached" });
  await page.reload();
  await settle(page);
  await rows(page).filter({ hasText: "ATLAS-154" }).getByRole("link").first().click();
  await eventually(async () => assert.equal(await notes(page).inputValue(), "My own words", "Back and a reload"));

  // A save that fails, then one over notes that somebody else has written since.
  await page.route(isTask("ATLAS-154"), (route) => route.abort());
  await bar(page).getByRole("button", { name: "Save" }).press("Enter");
  await panel(page).getByText(/^Could not save/).first().waitFor();
  assert.deepEqual([await notes(page).inputValue(), await panel(page).getByText("Saved", { exact: true }).count()], ["My own words", 0]);
  await page.unroute(isTask("ATLAS-154"));
  writeTask(ws, numbers["ATLAS-154"], { key: "ATLAS-154", title: "Renamed, too", project: "ATLAS", priority: "p2", due: 4, body: "Their words.\n" });
  await bar(page).getByText("Changed elsewhere").waitFor();
  await panel(page).getByText("The notes as they are saved now").waitFor();
  await panel(page).locator("pre").getByText("Their words.").waitFor();
  await notes(page).press("Control+s");
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  assert.match(file("ATLAS-154"), /Their words/);
  assert.deepEqual(await bar(page).getByRole("button").allTextContents(), ["Discard mine", "Keep mine"]);
  await chip(page, "Owner").click();
  await page.getByRole("option", { name: /Agent/ }).getByText("Choose a text first").waitFor();
  await page.keyboard.press("Escape");
  await keepMine(bar(page));
  await bar(page).getByText("Saving replaces the text of the notes “Their words.").waitFor();
  assert.deepEqual([await panel(page).locator("pre").getByText("Their words.").isVisible(), await notes(page).inputValue()], [true, "My own words"], "both stay until one is saved");
  await notes(page).press("Control+s");
  await eventually(() => assert.match(file("ATLAS-154"), /My own words/));
  await button(page, "Edit").waitFor();

  // Several fields in one Save; Discard throws away what was typed since.
  await press(page, "Edit");
  await panel(page).getByText("More fields").click();
  await panel(page).getByRole("textbox", { name: "Estimate" }).fill("3h");
  await panel(page).getByRole("textbox", { name: "Labels" }).fill("bank, urgent");
  await bar(page).getByRole("button", { name: "Save" }).press("Enter");
  await eventually(() => assert.match(file("ATLAS-154"), /bank[\s\S]*estimate: 3h|estimate: 3h[\s\S]*bank/));
  await panel(page).getByText("bank, urgent").waitFor();
  // A smaller field that somebody else changed meanwhile has the other text under it, too.
  await press(page, "Edit");
  await panel(page).getByText("More fields").click();
  await panel(page).getByRole("textbox", { name: "Estimate" }).fill("5h");
  fs.writeFileSync(fileOf(ws, numbers["ATLAS-154"]), file("ATLAS-154").replace(/estimate: .*/, "estimate: 8h"));
  await bar(page).getByText("Changed elsewhere").waitFor();
  await panel(page).getByText("Estimate, as saved now").waitFor();
  assert.equal(await panel(page).locator("pre").getByText("8h", { exact: true }).isVisible(), true);
  await bar(page).getByRole("button", { name: "Discard mine" }).press("Enter");
  await eventually(async () => assert.equal(await panel(page).getByText("Estimate, as saved now").count(), 0));
  assert.match(file("ATLAS-154"), /estimate: 8h/);
  await press(page, "Edit");
  await notes(page).fill("Not this");
  await press(page, "Discard");
  await panel(page).getByText("My own words").waitFor();
  // The same after a reload, where nothing had the focus before: the form closes, and the focus is on the button that opens it.
  await press(page, "Edit");
  await notes(page).fill("Nor this");
  await settled(page);
  await page.reload();
  await eventually(async () => assert.equal(await notes(page).inputValue(), "Nor this"));
  await settled(page);
  await press(page, "Discard");
  await eventually(async () => assert.equal(await focused(page), "Edit"));
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("dodd.typed:draft")).length), 0);

  // Two quick ticks both arrive.
  await go(url(`?task=${MINE}`));
  await panel(page).getByText("2 of 5").waitFor();
  await settled(page);
  for (const name of ["Add unit test for 429 Retry-After header", "Verify dead-letter queue alert threshold"]) await panel(page).getByRole("checkbox", { name }).click();
  await panel(page).getByText("4 of 5").waitFor();
  await eventually(() => assert.equal(fs.readFileSync(fileOf(ws, 4), "utf8").match(/- \[x\]/g).length, 4));
  writeTasks(ws);
  writeAround(ws, homes.CLAUDE_CONFIG_DIR);
});

// A Save by key leaves the focus on "Edit", where the work was; a failed one, a press of the pointer and a focus that has moved on stay.
flow("task.save-focus", { server: "empty" }, async ({ page, phone, go }) => {
  // A low window, so that "Edit" can be scrolled out of sight before the save.
  if (!phone) await page.setViewportSize({ width: 1440, height: 420 });
  try {
    await go(url("?group=project"));
    await open(page, "ATLAS-154");
    const edit = button(page, "Edit"), save = bar(page).getByRole("button", { name: /^(Save|Retry)$/ });
    const on = (locator) => eventually(async () => assert.equal(await locator.evaluate((e) => e === document.activeElement), true));
    const type = async (words) => {
      await edit.press("Enter");
      await on(notes(page));
      await notes(page).fill(words);
    };
    for (const words of ["One", "Two", "Three"]) {
      await type(words);
      await settled(page);
      await comment(page).evaluate((e) => e.scrollIntoView());
      await save.press("Enter");
      await on(edit);
      await eventually(async () => assert.equal(await edit.evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }), true, "and in sight"));
      await page.keyboard.press("Tab");
      assert.equal(await panel(page).evaluate((e) => e.contains(document.activeElement)), true, "Tab stays in the panel");
    }
    await type("With the keys");
    await notes(page).press("Control+s");
    await on(edit);

    await page.route(isTask("ATLAS-154"), (route) => route.abort());
    await type("Refused");
    await settled(page);
    await save.press("Enter");
    await panel(page).getByText(/^Could not save/).first().waitFor();
    await on(save);
    await page.unroute(isTask("ATLAS-154"));
    const letGo = await hold(page, "ATLAS-154");
    await settled(page);
    await save.press("Enter");
    await comment(page).focus();
    await letGo();
    await edit.waitFor();
    await bar(page).getByText("Saved", { exact: true }).waitFor();
    await on(comment(page));
    await page.unroute(isTask("ATLAS-154"));
    if (!phone) {
      await type("With the pointer");
      await settled(page);
      await save.click();
      await edit.waitFor();
      await bar(page).getByText("Saved", { exact: true }).waitFor();
      assert.equal(await edit.evaluate((e) => e === document.activeElement), false, "nothing is moved for the pointer");
    }
  } finally {
    writeTasks(ws);
  }
});

// In Firefox and Safari Tab leaves a control partly under the footer of a record, too.
flow("task.partly", desktop, async ({ page, go }) => {
  await go(url());
  await page.setViewportSize({ width: 1280, height: 560 }); // up to 500 the footer goes with the text, and covers nothing
  await open(page, "ATLAS-154");
  await press(page, "Edit");
  await notes(page).press("End");
  await page.keyboard.type("x");
  await button(page, "Save").waitFor();
  await tabScrollsNothing(page);
  const more = panel(page).locator("summary", { hasText: "More fields" });
  await scrolled(more, ".dodd-panel > [data-part='footer']", 15);
  const [at, over] = [await more.boundingBox(), await panel(page).locator("> [data-part='footer']").boundingBox()];
  assert.ok(at.y < over.y - 5 && at.y + at.height > over.y + 5, `"More fields" is partly under the footer: ${JSON.stringify([at, over])}`);
  await page.keyboard.press("Tab");
  assert.equal(await more.evaluate((e) => e === document.activeElement), true);
  await eventually(async () => { const { share } = await focusSeen(page); assert.ok(share > 0.95, `${Math.round(share * 100)}% of "More fields" is seen`); }, { timeout: 2000 });
});

// The task becomes an agent's while its owner is typing: the words stay in sight until they are thrown away. The panel itself hands over none.
flow("task.handed-over", { server: "empty" }, async ({ page, go }) => {
  await go(url());
  await open(page, "ATLAS-154");
  await press(page, "Edit");
  await notes(page).fill("My own words");
  await settled(page);
  await chip(page, "Owner").click();
  const agent = page.getByRole("option", { name: /Agent/ });
  await agent.waitFor();
  assert.equal(await agent.getAttribute("aria-disabled"), "true");
  await agent.getByText("Save your changes first").waitFor();
  await page.keyboard.press("Escape");
  writeTask(ws, numbers["ATLAS-154"], { key: "ATLAS-154", title: "Taken over", project: "ATLAS", priority: "p2", due: 4, owner: "ai", body: "Their words.\n" });
  await panel(page).getByText("Typed and not saved").waitFor();
  await panel(page).locator("pre").getByText("My own words").waitFor();
  await panel(page).getByText("Their words.").waitFor();
  await expectAccessible(page);
  await page.reload();
  await panel(page).locator("pre").getByText("My own words").waitFor();
  await settled(page);
  await press(page, "Discard");
  await panel(page).getByRole("group", { name: "Discard what you typed?" }).getByRole("button", { name: "Discard" }).press("Enter");
  await panel(page).getByText("Typed and not saved").waitFor({ state: "detached" });
  assert.match(file("ATLAS-154"), /Their words/);
  writeTasks(ws);
});

// A date that is half typed is asked about; a finished one is saved.
flow("task.due", desktop, async ({ page, go }) => {
  await go(url("?group=project"));
  await open(page, "ATLAS-163");
  await chip(page, "Due").fill("the day aft");
  await links(page).first().click();
  const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await asks.getByRole("button", { name: "Keep editing" }).click();
  assert.equal(await chip(page, "Due").inputValue(), "the day aft");
  // Changed elsewhere meanwhile: the text stays, and what the date is now stands beside it.
  writeTask(ws, numbers["ATLAS-163"], { key: "ATLAS-163", title: "Publish payout worker v2.4.1 release notes", project: "ATLAS", priority: "p3", due: 20, body: "Notes of ATLAS-163.\n" });
  await panel(page).getByText(/^Changed elsewhere: the date is now/).waitFor();
  assert.equal(await chip(page, "Due").inputValue(), "the day aft");
  await chip(page, "Due").fill("2027-01-15");
  await chip(page, "Due").press("Enter");
  await eventually(() => assert.match(file("ATLAS-163"), /due: '?"?2027-01-15/));
  // Two, one right after the other: the second is not taken for a change from elsewhere.
  const answer = await hold(page, "ATLAS-163");
  for (const day of ["2027-01-20", "2027-01-21"]) {
    await chip(page, "Due").fill(day);
    await chip(page, "Due").press("Enter");
  }
  await answer();
  await eventually(() => assert.match(file("ATLAS-163"), /due: '?"?2027-01-21/));
  assert.equal(await panel(page).getByText(/Changed elsewhere/).count(), 0);
  await page.unroute(isTask("ATLAS-163"));
  await links(page).first().click();
  await panel(page).getByText("Notes of ATLAS-143").waitFor();
  writeTasks(ws);
});

flow("task.comment", desktop, async ({ page, go }) => {
  await go(url());
  await open(page, "ATLAS-154");
  // Pressed with nothing written: it says what is missing, and the next key is a letter of the comment.
  const nothing = panel(page).getByText("Write a comment first.");
  await press(page, "Comment");
  await nothing.waitFor();
  await eventually(async () => assert.equal(await comment(page).evaluate((el) => el === document.activeElement), true));
  await page.keyboard.type("H");
  await eventually(async () => assert.equal(await nothing.count(), 0));
  await comment(page).fill("Half a sentence");
  await open(page, "ATLAS-157");
  assert.equal(await comment(page).inputValue(), "", "another task has its own");
  await open(page, "ATLAS-154");
  assert.equal(await comment(page).inputValue(), "Half a sentence");

  // On its way it stands in the list, and what is typed since stays in the field. One that is refused is typed text again.
  const at = (u) => u.pathname === `/api/tasks/${id("ATLAS-154")}/comments`;
  let answer;
  const gate = new Promise((done) => { answer = done; });
  await page.route(at, async (route) => { await gate; await route.fulfill({ status: 500, json: { error: "The file is locked" } }); });
  await press(page, "Comment");
  await panel(page).getByText("Sending…").first().waitFor();
  await comment(page).fill("And one more");
  // The same task in another tab leaves it to this one to say what became of it.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.locator(".dodd-panel").getByText("Sending…").first().waitFor();
  assert.equal(await other.getByRole("textbox", { name: "Add a comment" }).inputValue(), "And one more");
  await other.close();
  answer();
  await panel(page).getByText(/Not saved: The file is locked/).waitFor();
  assert.equal(await comment(page).inputValue(), "Half a sentence\n\nAnd one more");
  await page.unroute(at);
  // The task opened again still says so.
  await page.reload();
  await panel(page).getByText("Not saved. Your text is in the field again.").waitFor();
  assert.equal(await comment(page).inputValue(), "Half a sentence\n\nAnd one more");
  // Written, and only its answer is lost: it is in the list, once, and nobody is told that it was not saved.
  await page.route(at, async (route) => { await route.fetch(); await route.abort(); });
  await comment(page).press("Control+Enter");
  await panel(page).locator(".dodd-task-comments").getByText("And one more").waitFor();
  await eventually(async () => assert.deepEqual([await comment(page).inputValue(), await panel(page).getByText(/Not saved/).count(), await panel(page).locator("[data-part='out']").count()], ["", 0, 0]));
  assert.equal(await panel(page).locator(".dodd-task-comments").getByText("And one more").count(), 1);
  await page.unroute(at);
  const said = panel(page).getByRole("status").filter({ hasText: "Comment saved" });
  await said.waitFor({ state: "attached" });
  // An answer that comes says the same, once: the words of the comment before are gone while the next one is on its way.
  await comment(page).fill("The last one");
  let meanwhile;
  await page.route(at, async (route) => { meanwhile = await said.count(); await route.continue(); });
  await press(page, "Comment");
  await panel(page).locator(".dodd-task-comments").getByText("The last one").waitFor();
  await said.waitFor({ state: "attached" });
  assert.equal(meanwhile, 0);
  await page.unroute(at);
  // Saved is saved: reading the task again can take a while, and holds up neither the words nor the next comment.
  const record = (u) => u.pathname === "/api/tasks/record", lines = panel(page).locator(".dodd-task-comments > li");
  let read;
  const held = new Promise((done) => { read = done; });
  await page.route(record, async (route) => { await held; await route.continue(); });
  const before = await lines.count();
  for (const [i, words] of ["While it is read", "And straight after"].entries()) {
    await comment(page).fill(words);
    await press(page, "Comment");
    await lines.nth(before + i).getByText(words).waitFor();
    await eventually(async () => assert.deepEqual([await panel(page).locator("[data-part='out']").count(), await lines.count()], [0, before + i + 1]));
  }
  // The same words once more, and this one is refused: the one before is not taken for it.
  await page.route(at, (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
  await comment(page).fill("And straight after");
  await press(page, "Comment");
  read();
  await panel(page).getByText(/Not saved: The file is locked/).waitFor();
  assert.equal(await comment(page).inputValue(), "And straight after");
  await page.unroute(at);
  await comment(page).fill("");
  await eventually(async () => assert.deepEqual([await panel(page).locator(".dodd-task-comments > li > p[data-part='text']").count(), await lines.count()], [0, before + 2]), "each is there once, as it was read");
  await page.unroute(record);

  // Comments that can't be read are not "None yet", and the words go away with the next good reading.
  const comments = commentsFile(ws, id("ATLAS-154")), kept = fs.readFileSync(comments);
  fs.rmSync(comments);
  fs.mkdirSync(comments);
  await page.reload();
  await panel(page).getByText("They can't be read.").waitFor();
  await button(page, "Retry").waitFor(); // while the file is broken: the press below may not come to it
  fs.rmdirSync(comments);
  fs.writeFileSync(comments, kept);
  // The page hears of the repaired file by itself, too, and may have read it: then Retry is gone already.
  await eventually(async () => {
    if (!(await panel(page).getByText("And one more").count())) await button(page, "Retry").press("Enter", { timeout: 1000 });
    await panel(page).getByText("And one more").waitFor({ timeout: 3000 });
  });
  assert.equal(await panel(page).getByText("can't be read").count(), 0);

  // In a list of links each says whose session it is, and when.
  writeComment(ws, id("ATLAS-154"), 8, "codex", "Done with the first half.", 90 * 60_000, "agent-0001");
  writeComment(ws, id("ATLAS-154"), 9, "codex", "Done with the rest.", 30 * 60_000, "agent-0002");
  await page.reload();
  await panel(page).getByText("Done with the rest.").waitFor();
  const names = await panel(page).getByRole("link", { name: /^Session, codex, \d+ \w+ \d{4}, \d\d:\d\d$/ }).evaluateAll((all) => all.map((link) => link.getAttribute("aria-label")));
  assert.deepEqual([names.length, new Set(names).size], [2, 2]);
});

// A comment is saved and only its answer is lost. The reading that shows it can come back between a drawing and the effects of that drawing:
// whoever decides there from the drawing before says "Not saved", and the comment is sent twice. By chance that was about one time in twenty, so
// React's turns are held here, and the reading comes back after none of them, after one, and so on.
flow("task.comment-lost", desktop, async ({ page, go }) => {
  await page.addInitScript(() => {
    const { postMessage } = MessagePort.prototype, now = performance.now.bind(performance);
    const held = [];
    let ahead = 0;
    globalThis.letGo = () => { for (const message of held.splice(0)) message(); };
    MessagePort.prototype.postMessage = function (...all) {
      held.push(() => postMessage.apply(this, all));
      if (!globalThis.holding) globalThis.letGo();
    };
    performance.now = () => now() + (globalThis.holding ? (ahead += 3) : ahead); // a turn is over after one thing
    // The readings that the page has gone through, with all that follows from them at once.
    const { json } = Response.prototype;
    globalThis.readings = 0;
    Response.prototype.json = async function () {
      const all = await json.call(this);
      if (this.url.includes("/api/tasks/record")) setTimeout(() => { globalThis.readings++; }, 0);
      return all;
    };
  });
  const gate = () => { let open; const opened = new Promise((done) => { open = done; }); return { open, opened }; };
  const at = (u) => u.pathname === `/api/tasks/${id("ATLAS-160")}/comments`, record = (u) => u.pathname === "/api/tasks/record";
  let sent = false;
  await page.route(at, async (route) => { await route.fetch(); sent = true; await route.abort(); });
  for (const turns of [0, 1, 2, 3]) {
    sent = false;
    await go(url(`?task=${id("ATLAS-160")}`));
    await comment(page).waitFor();
    const words = `Saved, and answered after ${turns} turns`;
    const reading = gate(), answer = gate();
    await page.route(record, async (route) => {
      if (!sent) return route.continue(); // one that the page began by itself, before
      const response = await route.fetch().catch(() => null);
      reading.open();
      await answer.opened;
      if (response) await route.fulfill({ response }).catch(() => {});
    });
    await comment(page).fill(words);
    await settled(page);
    await page.evaluate(() => { globalThis.holding = true; });
    await comment(page).press("Control+Enter");
    await reading.opened;
    for (let turn = 0; turn < turns; turn++) {
      await page.evaluate(() => globalThis.letGo());
      await page.waitForTimeout(50);
    }
    await page.evaluate(() => { globalThis.readings = 0; });
    answer.open();
    await page.waitForFunction(() => globalThis.readings > 0); // it is read, and nothing is drawn yet
    await page.evaluate(() => { globalThis.holding = false; globalThis.letGo(); });
    await panel(page).locator(".dodd-task-comments > li:not([data-part])").getByText(words).waitFor();
    await eventually(async () => assert.deepEqual([await comment(page).inputValue(), await panel(page).getByText(/Not saved/).count(), await panel(page).locator("[data-part='out']").count()], ["", 0, 0], words));
    await page.unroute(record);
  }
  assert.equal(fs.readFileSync(commentsFile(ws, id("ATLAS-160")), "utf8").trim().split("\n").length, 4);
  fs.rmSync(commentsFile(ws, id("ATLAS-160")));
});

// A delete that is answered late closes no other task; it can be undone, and one that is in the trash can be taken out of it.
flow("task.delete", desktop, async ({ page, go }) => {
  await go(url());
  await open(page, "ATLAS-154");
  const answer = await hold(page, "ATLAS-154");
  await press(page, "Delete");
  await press(page, "Move to trash");
  await open(page, "ATLAS-163");
  await answer();
  const undo = page.getByRole("button", { name: "Undo" });
  await undo.waitFor();
  await eventually(async () => assert.equal(await row(page, "ATLAS-154").count(), 0));
  assert.equal(new URL(page.url()).searchParams.get("task"), id("ATLAS-163"));
  await panel(page).getByText("Notes of ATLAS-163").waitFor();
  await undo.press("Enter");
  await row(page, "ATLAS-154").waitFor();
  await page.unroute(isTask("ATLAS-154"));

  await open(page, "ATLAS-154");
  await press(page, "Delete");
  await press(page, "Move to trash");
  await panel(page).waitFor({ state: "detached" });
  await go(url(`?task=${id("ATLAS-154")}`));
  await panel(page).getByText("“Add 429 Retry-After header unit tests” is in the trash.").waitFor();
  await press(page, "Restore from trash");
  await panel(page).getByText("Notes of ATLAS-154").waitFor();
  await row(page, "ATLAS-154").waitFor();

  // Deleted elsewhere while it is open: what was read stays, and it can be taken out of the trash here too.
  const trash = path.join(ws, "content", ".trash", "tasks", path.basename(fileOf(ws, numbers["ATLAS-154"])));
  fs.mkdirSync(path.dirname(trash), { recursive: true });
  fs.renameSync(fileOf(ws, numbers["ATLAS-154"]), trash);
  await panel(page).getByText("This task is in the trash. What you see is from before.").waitFor();
  await panel(page).getByText("Notes of ATLAS-154").waitFor();
  await press(page, "Restore from trash");
  await panel(page).getByText("is in the trash").waitFor({ state: "detached" });
  assert.match(file("ATLAS-154"), /Notes of ATLAS-154/);
});

// Its own address: from the panel and back, for one that is not there, and deleting there leads to the list.
flow("task.page", { server: "empty" }, async ({ page, phone, go }) => {
  // The tests before this one write the tasks anew, without the sessions and files of this one.
  writeTasks(ws);
  writeAround(ws, homes.CLAUDE_CONFIG_DIR);
  if (phone) await go(url(`/${MINE}`));
  else {
    await go(url(`?task=${MINE}`));
    await panel(page).getByRole("link", { name: "Open full page" }).press("Enter");
  }
  await page.waitForURL(`**/tasks/${MINE}`);
  await page.getByRole("heading", { level: 1, name: "Retry failed payouts after bank timeout" }).waitFor();
  await panel(page).getByText("Verified the 15m backoff limit").first().waitFor();
  await expectAccessible(page);
  await expectNotClipped(page);
  // What is written on the left, what belongs to it on the right; under each other in a narrow window (frame 0054).
  const box = (title) => panel(page).locator(".dodd-panel-section").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).boundingBox();
  const places = async () => { const [written, said, linked, details] = [await box("Notes and brief"), await box("Comments"), await box("Linked records"), await box("Details")]; return { written, said, linked, details }; };
  if (!phone) {
    for (const width of [1280, 1920, 2560]) {
      await page.setViewportSize({ width, height: 1080 });
      const { written, said, linked, details } = await places();
      const seen = JSON.stringify({ width, written, said, linked, details });
      assert.ok(Math.abs(written.y - linked.y) < 2 && said.y >= written.y + written.height - 1 && said.x === written.x, seen);
      assert.ok(linked.x >= written.x + written.width - 1 && details.x === linked.x && linked.x + linked.width > Math.min(width, 1880) * 0.9, seen);
      await expectNotClipped(page);
    }
    await page.setViewportSize({ width: 1200, height: 1080 });
  }
  const { written, said, linked, details } = await places();
  assert.ok(written.x === linked.x && said.y > written.y && linked.y >= said.y + said.height - 1 && details.y > linked.y, JSON.stringify({ written, said, linked, details }));
  if (phone) return;
  await page.setViewportSize({ width: 1920, height: 1080 });
  // A path ends where the other values end.
  // A time and a path also hold words that only a screen reader gets; those take no place, but a range measures them.
  const ends = await panel(page).locator(".dodd-linked dd").evaluateAll((all) => all.map((e) => { const seen = e.querySelector(":is(.dodd-path, .dodd-time) [data-part=text]"), range = document.createRange(); range.selectNodeContents(e); return Math.round((seen ?? range).getBoundingClientRect().right); }));
  assert.ok(ends.length > 3 && Math.max(...ends) - Math.min(...ends) <= 2, `the values end at one edge: ${ends}`);
  // The titles of its sessions can't be read: the short id stands there once.
  await page.route((u) => /^\/api\/tasks\/[^/]+\/sessions$/.test(u.pathname), (route) => route.abort());
  await page.reload();
  await panel(page).getByText("Their titles can't be read now.").waitFor();
  const ids = await panel(page).locator(".dodd-task-links > li").filter({ hasText: /Session [0-9a-f]{8}/ }).allInnerTexts();
  assert.ok(ids.length && ids.every((text) => !/([0-9a-f]{8})[\s\S]*\1/.test(text)), ids.join(" | "));
  // One whose log can't be read is not said to have no title, and one of Antigravity, whose logs have none for Dodd, not to have a fault.
  await page.unrouteAll();
  await page.route((u) => /^\/api\/tasks\/[^/]+\/sessions$/.test(u.pathname), async (route) => {
    const { sessions } = await (await route.fetch()).json();
    await route.fulfill({ json: { sessions: Object.fromEntries(Object.entries(sessions).map(([key, { title: _title, where: _where, ...info }], i) => [key, i ? info : { ...info, agent: "antigravity" }])) } });
  });
  await page.reload();
  await panel(page).getByRole("link", { name: "Session with a title that can't be read" }).first().waitFor();
  assert.deepEqual([await panel(page).getByText("Session without a title").count(), await panel(page).getByRole("link", { name: "Antigravity session" }).count()], [0, 1]);
  await page.goBack();
  await panel(page).getByText("Verified the 15m backoff limit").first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get("task"), MINE);
  await go(url("/T-9999"));
  await page.getByText("This task is not there any more. It may have been deleted.").waitFor();
  await page.getByRole("link", { name: "All tasks" }).waitFor();
  await go(url(`/${id("NOVA-104")}`));
  await press(page, "Delete");
  await press(page, "Move to trash");
  await page.waitForURL("**/tasks");
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await row(page, "NOVA-104").waitFor();
});

// A path has no place to break: a long file name must not make the Details column wider than its page.
flow("task.long-file", { server: "empty" }, async ({ page, phone, go }) => {
  const name = "T-0090-rename-the-nightly-export-verification-pipeline.md";
  const at = path.join(ws, "content", "tasks", name);
  put(at, "---\nid: T-0090\ntitle: Long file name\nstatus: todo\nowner: me\n---\n");
  try {
    for (const width of phone ? [360, 390] : [1280]) {
      await page.setViewportSize({ width, height: 800 });
      await go(url("/T-0090"));
      await panel(page).locator(".dodd-linked .dodd-path").waitFor();
      const seen = await page.evaluate(() => ({
        // The page scrolls in a box of its own, so the document's width says nothing.
        sideways: [...document.querySelectorAll("*")].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName}.${e.className}: ${e.scrollWidth} in ${e.clientWidth}`),
        past: [...document.querySelectorAll(".dodd-linked dd")].filter((e) => e.getBoundingClientRect().right > innerWidth).length,
      }));
      assert.deepEqual(seen, { sideways: [], past: 0 }, `${width} px`);
      // Shortened on screen, the whole path stays with the button that copies it.
      assert.equal(await panel(page).locator(".dodd-linked .dodd-path [data-part=full]").textContent(), `content/tasks/${name}`);
    }
  } finally {
    fs.rmSync(at, { force: true });
  }
});
