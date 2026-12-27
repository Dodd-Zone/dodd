// Task settings (frame 0063): one Save for the lists, what is typed stays through everything else that happens on the page, and the trash.
// Over a workspace of its own. The rules of the form: scripts/task-settings-form.selftest.ts; its sources: scripts/task-settings-page.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { FILE, SETTINGS, trashed, writeSettings } from "../fixtures/task-settings.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { focusSeen, LOW, scrolled, tabScrollsNothing } from "../lib/device.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually, keepMine } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-task-settings-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const read = (rel) => fs.readFileSync(path.join(ws, rel), "utf8");
const there = (rel) => fs.existsSync(path.join(ws, rel));
const fresh = () => { fs.rmSync(path.join(ws, "content"), { recursive: true, force: true }); writeSettings({ ws, put }); };

let dashboard;
before(async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  fresh();
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const url = (hash = "") => `${dashboard.base}/tasks/settings${hash}`;
const form = (page) => page.locator(".dodd-task-settings");
const button = (page, name) => form(page).getByRole("button", { name, exact: true });
const names = (page, noun) => form(page).getByRole("textbox", { name: `${noun} name`, exact: true });
const values = (locator) => locator.evaluateAll((all) => all.map((field) => field.value));
const says = (page, words) => form(page).getByText(words).first().waitFor();
/** With the key: the bar refuses a press in the moment it appears. */
const save = (page) => button(page, "Save changes").press("Enter");
/** The name of what has the focus. Without a name: what it is, and in which row. */
const focused = (page) => page.evaluate(() => {
  const at = document.activeElement;
  return at.getAttribute("aria-label") ?? `no name: ${at.tagName.toLowerCase()} ${at.id} ${at.closest("li")?.textContent ?? ""}`;
});
/** Retry, once a file is repaired. A read that was on its way (after a Restore) can find the repair first: then Retry is gone and Save is there. */
const readAgain = (page) => eventually(async () => {
  if (!(await button(page, "Save changes").count())) await form(page).getByRole("button", { name: "Retry" }).first().press("Enter", { timeout: 1000 });
  await button(page, "Save changes").waitFor({ timeout: 3000 });
});
const saved = (words) => eventually(() => assert.match(read(FILE), words));

flow("task-settings.save", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page, kind }) => {
  fresh();
  await page.goto(url());
  await names(page, "Status").first().waitFor();
  assert.deepEqual(await values(names(page, "Status")), ["Backlog", "To do", "Doing", "Waiting", "Blocked", "Done"]);
  await expectAccessible(page);
  await expectNotClipped(page, { scope: "main" });
  if (kind === "phone") {
    await expectTargets(page, { scope: ".dodd-task-settings" });
    // AA2 of check 4: 220 px for each status, Remove on a line of its own, and a link of 16 px.
    const rows = await form(page).locator("[data-part=items] > [data-part=item]").evaluateAll((all) => all.map((row) => {
      const parts = { handle: "[data-part=handle]", name: "[data-part=name]", id: "[data-part=id]", kind: "[data-part=kind]", board: ".dodd-choice", count: "[data-part=count]", remove: "[data-part=line] > .dodd-button" };
      const lines = [];
      let end = -1;
      for (const [part, at] of Object.entries(parts)) {
        const box = row.querySelector(at)?.getBoundingClientRect();
        if (!box) continue;
        if (box.top >= end) lines.push([]);
        lines.at(-1).push(part);
        end = Math.max(end, box.bottom);
      }
      return { height: Math.round(row.getBoundingClientRect().height), lines: lines.map((line) => line.join(" ")).join(", ") };
    }));
    assert.deepEqual(rows.map((row) => row.lines), [...Array(6).fill("handle name, id kind, board count remove"), ...Array(3).fill("handle name, id kind, count remove")]);
    assert.ok(rows.every((row) => row.height <= 172), JSON.stringify(rows));
    // The name and what stands under it start at one edge.
    const starts = await form(page).locator("[data-part=items] > [data-part=item]").evaluateAll((all) => all.map((row) => ["[data-part=name]", "[data-part=kind]"].map((part) => Math.round(row.querySelector(part).getBoundingClientRect().x))));
    assert.ok(starts.every(([name, under]) => Math.abs(name - under) <= 1), JSON.stringify(starts));
  }

  // The number of tasks stands in each row, also when it is 0.
  assert.deepEqual(await form(page).locator("[data-part=count]").allInnerTexts(), ["0 tasks", "0 tasks", "0 tasks", "0 tasks", "14 tasks", "0 tasks", "0 tasks", "0 tasks", "0 tasks"]);
  assert.equal(await form(page).getByRole("link", { name: "14 tasks", exact: true }).getAttribute("href"), "/tasks?status=blocked");

  // A name, the order, a new one, and a status that 14 tasks use, in one save.
  await names(page, "Status").nth(1).fill("Next");
  await form(page).getByRole("button", { name: "Move Doing", exact: true }).press("ArrowDown");
  await button(page, "Remove Blocked").press("Enter");
  await says(page, "Used by 14 tasks");
  assert.equal(await form(page).getByRole("link", { name: "Used by 14 tasks" }).getAttribute("href"), "/tasks?status=blocked");
  assert.deepEqual([await names(page, "Status").nth(4).evaluate((e) => getComputedStyle(e).textDecorationLine), await form(page).getByText("14 tasks", { exact: true }).isVisible()], ["line-through", false], "it looks removed, and its number stands there once");
  if (kind === "phone") {
    const [name, under] = await form(page).getByRole("link", { name: "Used by 14 tasks" }).evaluate((e) => [e.closest("[data-part=item]").querySelector("[data-part=name]"), e].map((part) => part.getBoundingClientRect().x));
    assert.ok(Math.abs(name - under) <= 1, `what stands under a removed status starts where its name does: ${name}, ${under}`);
  }
  await form(page).getByRole("combobox", { name: "Replacement for Blocked" }).click();
  await page.getByRole("option", { name: "Waiting", exact: true }).click();
  await button(page, "Add priority").click();
  await names(page, "Priority").last().fill("Some day");
  await says(page, /^Unsaved: .*Blocked removed; its 14 tasks move to Waiting/);
  assert.equal(read(FILE), SETTINGS, "nothing is written before Save");
  const [left, right] = await form(page).getByRole("group", { name: "Save changes" }).evaluate((bar) => [bar.firstElementChild.getBoundingClientRect().left, innerWidth - bar.lastElementChild.getBoundingClientRect().right]);
  assert.ok(left >= 16 && right >= 16, `the Save bar keeps its distance from both edges: ${left}, ${right}`);
  await save(page);
  await saved(/label: Some day/);
  assert.match(read(FILE), /id: some-day/);
  assert.ok(!/id: blocked/.test(read(FILE)));
  assert.ok(read(FILE).indexOf("id: waiting") < read(FILE).indexOf("id: doing"), "the new order");
  await eventually(async () => assert.deepEqual(await values(names(page, "Status")), ["Backlog", "Next", "Waiting", "Doing", "Done"]));
  const files = fs.readdirSync(path.join(ws, "content/tasks")).filter((name) => /^T-0?1\d\d/.test(name));
  assert.equal(files.length, 14);
  for (const file of files) assert.match(read(`content/tasks/${file}`), /status: waiting/);
  assert.doesNotMatch(await page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? ""), /^Remove/, "one more Enter removes nothing");
  await page.reload();
  await eventually(async () => assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Normal", "Later", "Some day"]));
});

// Row 5 of the finds: a link, a reload, the answer of a slow save and a Restore each lost what was typed. AA1 of check 4: it is kept in this browser.
flow("task-settings.typed", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  const todo = names(page, "Status").nth(1);
  await todo.fill("Next");

  // Another page, Back and a reload: nothing asks, and the words are still there.
  for (const leave of [async () => {
    await page.getByRole("link", { name: "Projects", exact: true }).first().click();
    await page.waitForURL("**/projects");
    await page.goBack();
  }, () => page.reload()]) {
    await leave();
    await says(page, "Unsaved: To do renamed to Next");
    assert.equal(await todo.inputValue(), "Next");
    assert.equal(await page.getByRole("alertdialog").count(), 0);
  }
  assert.equal(read(FILE), SETTINGS);

  // A Restore after another tab saved: the page is read again with new settings, and what is typed is still there.
  put(FILE, SETTINGS.replace("defaultProject: ATLAS", "defaultProject: NOVA"));
  await button(page, "Restore ATLAS-118").click();
  await form(page).getByText("Old refund export").waitFor({ state: "hidden" });
  await eventually(async () => assert.match(await form(page).getByRole("combobox", { name: "Default project" }).innerText(), /NOVA/));
  assert.equal(await todo.inputValue(), "Next");

  // What is typed while a slow save is on its way stays, and is saved with the next one.
  let go;
  const held = new Promise((open) => { go = open; });
  await page.route("**/api/tasks/settings", async (route) => { if (route.request().method() === "PUT") await held; await route.continue(); });
  await button(page, "Add priority").press("Enter");
  await names(page, "Priority").last().fill("Some day");
  await save(page);
  await says(page, "Saving…");
  await todo.fill("Next in line");
  await names(page, "Priority").first().fill("Now");
  go();
  await saved(/label: Next[,\n]/);
  await says(page, /^Unsaved: Next renamed to Next in line, Urgent renamed to Now$/);
  assert.deepEqual([await todo.inputValue(), await names(page, "Priority").first().inputValue()], ["Next in line", "Now"]);
  // The new priority is saved by now, and the draft was typed before that: after a reload it is not there twice.
  await page.reload();
  await says(page, /^Unsaved: Next renamed to Next in line, Urgent renamed to Now$/);
  assert.deepEqual(await values(names(page, "Priority")), ["Now", "Normal", "Later", "Some day"]);
  await save(page);
  await saved(/label: Next in line/);
  assert.match(read(FILE), /label: Now/);
  assert.match(read(FILE), /defaultProject: NOVA/, "the other tab's choice stays");
  assert.equal(read(FILE).match(/some-day/g).length, 1);

  // What is saved or discarded is not kept.
  const none = async () => {
    await form(page).getByText("Unsaved").waitFor({ state: "hidden" });
    await page.reload();
    await eventually(async () => assert.equal(await todo.inputValue(), "Next in line"));
    await eventually(async () => assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((name) => name.includes("task-settings"))), []));
    assert.equal(await form(page).getByText("Unsaved").count(), 0);
  };
  await none();
  await todo.fill("Thrown away");
  await says(page, "Unsaved: Next in line renamed to Thrown away");
  // After Discard the focus is on the page, to be seen: in the field, and where that is gone, in its list.
  const at = async (name) => {
    await button(page, "Discard").press("Enter");
    await eventually(async () => assert.equal(await focused(page), name));
    assert.ok(await page.evaluate(() => { const box = document.activeElement.getBoundingClientRect(); return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight; }), `${name} is in the window`);
  };
  await at("Status name");
  await button(page, "Add priority").press("Enter");
  await names(page, "Priority").last().fill("Not this one");
  await says(page, /^Unsaved: /);
  await at("Priority name");
  assert.equal(await names(page, "Priority").count(), 4);
  // Also where nothing had the focus before: the draft is there after a reload, and the first press is on Discard.
  await todo.fill("Thrown away, too");
  await says(page, /^Unsaved: /);
  await page.reload();
  await says(page, /^Unsaved: /);
  await at("Status name");
  assert.equal(await todo.evaluate((field) => field === document.activeElement), true, "the field that lost its text");
  await none();
});

// A draft kept over a reload has no field that was typed in: a Save by key stays on the bar, and a second Enter restores nothing.
flow("task-settings.save-focus", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await names(page, "Status").nth(1).fill("Next");
  await page.reload();
  await eventually(async () => assert.equal(await names(page, "Status").nth(1).inputValue(), "Next"));
  await button(page, "Save changes").waitFor();
  const trash = () => fs.readdirSync(path.join(ws, "content/.trash"), { recursive: true }).map(String).sort(), was = trash();
  await page.waitForTimeout(1000); // the bar ignores a press in the moment it appears
  for (let i = 0; i < 80 && !(await button(page, "Save changes").evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await saved(/label: Next/);
  const bar = form(page).getByRole("group", { name: "Save changes" });
  await bar.getByText("Saved", { exact: true }).waitFor();
  assert.equal(await bar.evaluate((e) => e === document.activeElement), true, "nothing that acts has the focus");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  assert.deepEqual(trash(), was, "nothing is restored");
});

// The rows are made anew by a save: the focus goes with the name that was typed, and never to the name of another row.
flow("task-settings.save-focus-rows", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  const at = () => page.evaluate(() => [document.activeElement.getAttribute("aria-label"), document.activeElement.value]);
  const byKey = async (words) => {
    await page.waitForTimeout(1000); // the bar ignores a press in the moment it appears
    await button(page, "Save changes").press("Enter");
    await saved(words);
    await form(page).getByRole("group", { name: "Save changes" }).getByText("Saved", { exact: true }).waitFor();
  };
  await button(page, "Add priority").press("Enter");
  await names(page, "Priority").last().fill("Some day");
  await form(page).getByRole("button", { name: "Move Some day", exact: true }).press("ArrowUp");
  await byKey(/label: Some day/);
  await eventually(async () => assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Normal", "Some day", "Later"]));
  await eventually(async () => assert.equal((await at())[1], "Some day", "the row that was moved"));

  await names(page, "Priority").nth(1).fill("Usual");
  await button(page, "Remove Usual").press("Enter");
  await byKey(/^(?![\s\S]*label: Normal)/);
  await eventually(async () => assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Some day", "Later"]));
  await page.keyboard.type("!");
  assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Some day", "Later"], "typing on changes no other row");
  const onBar = () => form(page).getByRole("group", { name: "Save changes" }).evaluate((e) => e === document.activeElement);
  assert.equal(await onBar(), true, "its field is gone: the bar");

  // Its name was also the name of another row, which is not the one that was typed in.
  await names(page, "Priority").nth(1).fill("Later");
  await button(page, "Remove Later").first().press("Enter");
  await byKey(/^(?![\s\S]*id: some-day)/);
  await eventually(async () => assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Later"]));
  await page.keyboard.type("!");
  assert.deepEqual([await values(names(page, "Priority")), await onBar()], [["Urgent", "Later"], true], "the other row of that name is left alone");
});

flow("task-settings.conflict", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await names(page, "Status").nth(1).fill("Next");
  const theirs = SETTINGS.replace("  - {id: doing", "  - {id: review, label: Review, category: active, board: false}\n  - {id: doing");
  put(FILE, theirs);
  await save(page);
  await says(page, "The statuses changed elsewhere since you began");
  assert.equal(read(FILE), theirs, "nothing is replaced before somebody has seen it");
  const inBar = (name) => form(page).getByRole("group", { name: "Save changes" }).getByRole("button", { name });
  const theirList = form(page).locator("pre").getByText("Review · Running · not on the board");
  assert.deepEqual([await theirList.isVisible(), await inBar("Discard mine").isVisible()], [true, true]);
  await keepMine(form(page).getByRole("group", { name: "Save changes" }));
  await says(page, "Saving puts yours in the place of what was changed elsewhere");
  assert.deepEqual([await theirList.isVisible(), await names(page, "Status").nth(1).inputValue()], [true, "Next"], "both stay until one is saved");
  await save(page);
  await saved(/label: Next/);
  assert.match(read(FILE), /label: Review/, "a status that was added elsewhere is not removed");
  await says(page, "Saved");
  // Also what is not a name: the colour of a priority, and the default project.
  await names(page, "Priority").first().fill("Now");
  await form(page).getByRole("combobox", { name: "Default project" }).press("Enter");
  await page.getByRole("option", { name: "No project", exact: true }).click();
  put(FILE, read(FILE).replace("tone: danger", "tone: warn").replace("defaultProject: ATLAS", "defaultProject: NOVA"));
  await save(page);
  await says(page, "The priorities and the default project changed elsewhere since you began");
  for (const words of ["Urgent · Amber", "Currency pricing"]) assert.equal(await form(page).locator("pre").getByText(words).isVisible(), true, words);
  await inBar("Discard mine").press("Enter");
  await eventually(async () => assert.equal(await names(page, "Priority").first().inputValue(), "Urgent"));
});

// A file in a form that can't be changed in place: it asks before its comments are lost, on the page and in the Add project dialog.
flow("task-settings.comments", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page }) => {
  fresh();
  const mine = '# how we work\n{projects: [{key: ATLAS, name: Payments platform}], defaultProject: ATLAS}\n';
  put(FILE, mine);
  await page.goto(url());
  await names(page, "Priority").first().fill("Now");
  const question = page.getByRole("alertdialog", { name: "Save without the comments?" });
  await save(page);
  await question.waitFor();
  await expectAccessible(page);
  await question.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await says(page, /keeps its comments, so nothing was saved/);
  assert.equal(read(FILE), mine);
  assert.equal(await names(page, "Priority").first().inputValue(), "Now", "what was typed stays");
  await button(page, "Retry").press("Enter");
  await question.getByRole("button", { name: "Save without comments" }).press("Enter");
  await saved(/label: Now/);
  assert.doesNotMatch(read(FILE), /how we work/);

  put(FILE, mine);
  await page.goto(`${dashboard.base}/projects`);
  await page.locator(".dodd-toolbar").getByRole("button", { name: "Add project" }).click();
  const dialog = page.getByRole("dialog", { name: "Add project" });
  await dialog.getByRole("textbox", { name: /^Name/ }).fill("Orbit");
  const add = () => dialog.getByRole("button", { name: "Add project", exact: true }).press("Enter");
  await add();
  await dialog.getByText(/^Add it without the comments\?/).waitFor();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await dialog.getByText("The project was not added: content/tasks/settings.yaml keeps its comments, so nothing was saved.").waitFor();
  assert.equal(await dialog.getByRole("textbox", { name: /^Name/ }).inputValue(), "Orbit");
  await dialog.getByRole("button", { name: "Add project", exact: true }).waitFor();
  assert.equal(read(FILE), mine);
  // Typing on takes the question away, and nobody said no.
  await add();
  await dialog.getByText(/^Add it without the comments\?/).waitFor();
  const about = dialog.getByRole("textbox", { name: /^Description/ });
  await about.pressSequentially("Made up");
  await dialog.getByRole("button", { name: "Add project", exact: true }).waitFor();
  assert.equal(await about.inputValue(), "Made up", "the focus stays in the field");
  assert.equal(await dialog.getByText(/was not added/).count(), 0);
  await add();
  await dialog.getByRole("button", { name: "Add without comments" }).press("Enter");
  await saved(/name: Orbit/);
  assert.match(read(FILE), /key: ATLAS/);
});

// Row 10 of the finds: a Restore that failed said nothing.
flow("task-settings.trash", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page }) => {
  fresh();
  put("content/tasks/T-0091-other.md", "---\nid: T-0091\ntitle: Another one with its id\nstatus: todo\nowner: me\n---\n");
  await page.goto(url("#trash"));
  await button(page, "Restore ATLAS-118").click();
  await says(page, "It was not restored: a task T-0091 already exists");
  assert.ok(there("content/.trash/tasks/T-0091-x.md"));

  await button(page, "Restore An idea for the rate page").click();
  await eventually(() => assert.ok(there("content/inbox/2026-12-01-an-idea.md")));
  await button(page, "Restore NOVA-71").press("Enter"); // on a phone the message of the one before can still lie over it
  await eventually(() => assert.ok(there("content/tasks/T-0092-x.md")));
  await page.getByText("Restored NOVA-71").waitFor();
  await form(page).getByText("Duplicate rate check").waitFor({ state: "hidden" });
  assert.equal(await focused(page), "Restore ATLAS-118", "the focus goes on to the next one");
  await page.locator("[data-part=toast]", { hasText: "Restored NOVA-71" }).getByRole("button", { name: "Open", exact: true }).press("Enter"); // a message refuses a pointer in its first half second
  await page.waitForURL("**/tasks?task=T-0092");
  await page.locator(".dodd-panel").getByText("Duplicate rate check").first().waitFor();
});

// Two Restores one after the other, in each order in which their answers and the new reading can come. The third record stays, and has the focus then.
flow("task-settings.trash-two", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page }) => {
  // Each answer is held in the page, so that two can go on in one moment.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.answers = {};
    window.fetch = async (address, init) => {
      const answer = await real(address, init);
      if (init?.method !== "POST" || !answer.ok || !String(address).endsWith("/api/tasks/trash")) return answer;
      const body = await answer.text();
      await new Promise((go) => { window.answers[JSON.parse(init.body).kind] = go; });
      return new Response(body, { status: answer.status, headers: { "content-type": "application/json" } });
    };
  });
  const answer = (...kinds) => page.evaluate((all) => { for (const kind of all) window.answers[kind](); }, kinds);
  const gone = (title) => form(page).getByText(title).waitFor({ state: "detached" });
  const [note, task] = ["An idea for the rate page", "Duplicate rate check"];
  const orders = {
    "both answers at once": () => answer("note", "task"),
    "both at once, the second one first": () => answer("task", "note"),
    "the second one first": async () => {
      await answer("task");
      await gone(task);
      assert.equal(await focused(page), "Restore ATLAS-118", "not at the one that is on its way");
      await answer("note");
    },
    "the first one's reading before the second one's answer": async () => {
      await answer("note");
      await gone(task);
      assert.equal(await focused(page), "Restore ATLAS-118");
      await answer("task");
    },
    "a reading before both answers": async () => {
      await button(page, "Restore ATLAS-118").evaluate((third) => third.click()); // it fails, and the page is read again; the focus stays where it is
      await gone(task);
      assert.equal(await focused(page), "Restore ATLAS-118");
      await answer("note", "task");
    },
  };
  for (const [order, go] of Object.entries(orders)) {
    fresh();
    put("content/tasks/T-0091-other.md", "---\nid: T-0091\ntitle: Another one with its id\nstatus: todo\nowner: me\n---\n");
    await page.goto("about:blank"); // an address with a # that is open already is not loaded again
    await page.goto(url("#trash"));
    await button(page, `Restore ${note}`).press("Enter");
    await button(page, "Restore NOVA-71").press("Enter");
    await page.waitForFunction(() => window.answers.note && window.answers.task);
    await go();
    await gone(note);
    await gone(task);
    await page.getByText("Restored NOVA-71").waitFor();
    assert.equal(await focused(page), "Restore ATLAS-118", order);
  }
});

// All of them restored elsewhere: the whole list goes at once.
flow("task-settings.trash-emptied", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url("#trash"));
  await button(page, "Restore NOVA-71").waitFor();
  fs.rmSync(path.join(ws, "content/.trash"), { recursive: true, force: true });
  await button(page, "Restore NOVA-71").press("Enter");
  await says(page, "Nothing in the trash");
  assert.match(await focused(page), /^no name: section trash /, "the focus stays at the trash");
});

// The settings file breaks while something is typed: no Save that can't work, nothing typed is lost, and it can be saved after the repair.
flow("task-settings.locked", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await names(page, "Status").nth(1).fill("Next");
  await button(page, "Save changes").waitFor();
  put(FILE, "statuses: [\n");
  await button(page, "Restore An idea for the rate page").press("Enter"); // the page is read again after it
  await says(page, "This can't be saved until content/tasks/settings.yaml is repaired");
  assert.deepEqual([await button(page, "Save changes").count(), await names(page, "Status").nth(1).inputValue()], [0, "Next"]);
  assert.deepEqual([await button(page, "Discard").count(), await button(page, "Discard mine").count()], [1, 0], "there is no other text to choose");
  await expectAccessible(page);
  await form(page).getByRole("button", { name: "Retry" }).first().waitFor(); // while the file is broken: the press below may not come to it
  put(FILE, SETTINGS);
  await readAgain(page);
  await button(page, "Save changes").waitFor();
  assert.equal(await names(page, "Status").nth(1).inputValue(), "Next");
  await save(page);
  await saved(/label: Next/);
  // The same while a project file can't be used.
  await names(page, "Status").nth(1).fill("Soon");
  await button(page, "Save changes").waitFor();
  put("content/projects/kite/project.yaml", "version: [\n");
  await button(page, "Restore NOVA-71").press("Enter");
  await says(page, "This can't be saved until each project file can be used");
  assert.deepEqual([await button(page, "Save changes").count(), await names(page, "Status").nth(1).inputValue()], [0, "Soon"]);
  await form(page).getByRole("button", { name: "Retry" }).first().waitFor(); // while the file is broken: the press below may not come to it
  fs.rmSync(path.join(ws, "content/projects/kite"), { recursive: true });
  await readAgain(page);
  await save(page);
  await saved(/label: Soon/);
});

// "P1" as in the lists, and what somebody types stays as it is typed.
flow("task-settings.p1", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  put(FILE, SETTINGS.replace("label: Urgent", "label: p1 (urgent)"));
  await page.goto(url());
  const first = names(page, "Priority").first();
  await first.waitFor();
  assert.equal(await first.inputValue(), "P1 (urgent)");
  assert.equal(await button(page, "Save changes").count(), 0, "nothing is changed by it");
  await first.fill("p1");
  assert.equal(await first.inputValue(), "p1");
  await first.press("Home");
  await first.pressSequentially("ab");
  assert.equal(await first.inputValue(), "abp1", "the caret stays where somebody types");
  await save(page);
  await saved(/label: abp1/);
});

// A long trash: one line for each record in a wide window, two on a phone, and 20 at a time.
flow("task-settings.trash-many", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page, kind }) => {
  fresh();
  for (let n = 1; n <= 42; n++) put(...trashed(`T-0${200 + n}`, `ATLAS-${200 + n}`, `Deleted task ${n}`));
  await page.goto(url("#trash"));
  const list = form(page).getByRole("list", { name: "Trash" }).getByRole("listitem");
  await eventually(async () => assert.equal(await list.count(), 20));
  const heights = await list.evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().height)));
  assert.ok(heights.every((h) => h <= (kind === "phone" ? 92 : 48)), String(heights));
  await expectNotClipped(page, { scope: ".dodd-task-settings" });
  if (kind === "phone") await expectTargets(page, { scope: ".dodd-trash" });
  // The last of the 20 goes: the next record takes its place, and the focus stays on a Restore.
  const last = await list.nth(19).getByRole("button", { name: /^Restore / }).getAttribute("aria-label");
  await button(page, last).press("Enter");
  await eventually(async () => assert.deepEqual([await button(page, last).count(), await list.count()], [0, 20]));
  await eventually(async () => assert.match(await focused(page), /^Restore /));
  await page.getByRole("button", { name: "Show 20 more" }).press("Enter");
  await eventually(async () => assert.equal(await list.count(), 40));
  await page.getByRole("button", { name: "Show 4 more" }).press("Enter");
  await eventually(async () => assert.equal(await list.count(), 44));
});

// A review of #369: any save also moved the tasks whose status or priority is in no list.
flow("task-settings.none", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  const other = "---\nid: T-0301\ntitle: By hand\nstatus: review\npriority: p9\nowner: me\n---\n";
  put("content/tasks/T-0300-x.md", "---\nid: T-0300\ntitle: Now\nstatus: todo\npriority: p1\nowner: me\n---\n");
  put("content/tasks/T-0301-x.md", other);
  await page.goto(url());
  await button(page, "Remove Urgent").press("Enter");
  await form(page).getByRole("combobox", { name: "Replacement for Urgent" }).click();
  await page.getByRole("option", { name: "No priority", exact: true }).click();
  await says(page, "Unsaved: Urgent removed; its task will have no priority");
  await save(page);
  await eventually(() => assert.ok(!/priority:/.test(read("content/tasks/T-0300-x.md"))));
  assert.ok(!/id: p1/.test(read(FILE)));
  assert.equal(read("content/tasks/T-0301-x.md"), other, "a task that nobody chose stays as it is");
  await says(page, "1 task has the status review, which is not in this list");
  await says(page, "1 task has the priority p9, which is not in this list");
});

// A review of #369: the id can't be changed any more after Save, and only five letters of it could be read.
flow("task-settings.new-id", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  const whole = (field) => field.evaluate((input) => [input.scrollWidth <= input.clientWidth, input.value]);
  for (const [noun, id] of [["status", "waiting-for-customer-xyz"], ["priority", "when-there-is-ti"]]) {
    await button(page, `Add ${noun}`).press("Enter");
    await names(page, noun === "status" ? "Status" : "Priority").last().fill("New one");
    const field = form(page).getByRole("textbox", { name: "Id of New one", exact: true }).last();
    await field.fill(id);
    assert.deepEqual(await whole(field), [true, id]);
  }
  await expectNotClipped(page, { scope: "main" });
});

// A review of #369: a new entry goes at once, also when it was to take the place of another one, and the focus went to the top of the page.
flow("task-settings.new-gone", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  const instead = async (name, other) => {
    await button(page, `Remove ${name}`).press("Enter");
    await form(page).getByRole("combobox", { name: `Replacement for ${name}` }).click();
    await page.getByRole("option", { name: other, exact: true }).click();
  };
  await button(page, "Add status").press("Enter");
  await names(page, "Status").last().fill("On hold");
  await instead("Blocked", "On hold");
  await says(page, /Blocked removed; its 14 tasks move to On hold/);
  await instead("On hold", "Waiting");
  await says(page, "Unsaved: Blocked removed; its 14 tasks move to Waiting");
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Remove Done"));
});

// A review of #369: the numbers of the page can be a minute old.
flow("task-settings.used-late", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await button(page, "Remove Doing").press("Enter");
  await says(page, "Unsaved: Doing removed");
  put("content/tasks/T-0301-x.md", "---\nid: T-0301\ntitle: Began just now\nstatus: doing\nowner: ai\n---\n");
  await save(page);
  await says(page, "Used by 1 task now: choose what takes its place");
  assert.equal(read(FILE), SETTINGS);
  assert.match(read("content/tasks/T-0301-x.md"), /status: doing/);
});

// A review of #369: agents change statuses while the page is open.
flow("task-settings.used-since", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await button(page, "Remove Doing").press("Enter");
  await says(page, "Unsaved: Doing removed");
  await names(page, "Status").nth(4).waitFor({ state: "attached" });
  assert.deepEqual(await values(names(page, "Status")), ["Backlog", "To do", "Waiting", "Blocked", "Done"]);
  for (const id of ["T-0301", "T-0302"]) put(`content/tasks/${id}-x.md`, `---\nid: ${id}\ntitle: Began meanwhile\nstatus: doing\nowner: ai\n---\n`);
  await button(page, "Restore An idea for the rate page").press("Enter"); // the page is read again
  await says(page, "Used by 2 tasks · choose a replacement");
  await says(page, "Unsaved: Doing removed; its 2 tasks need another status");
  await save(page);
  await says(page, "Used by 2 tasks now: choose what takes its place");
  assert.equal(read(FILE), SETTINGS, "nothing is saved without an answer");
  await form(page).getByRole("combobox", { name: "Replacement for Doing" }).click();
  await page.getByRole("option", { name: "Waiting", exact: true }).click();
  await save(page);
  await page.getByText("Saved, and 2 tasks moved to Waiting").waitFor();
  assert.match(read("content/tasks/T-0301-x.md"), /status: waiting/);
});

// A review of #369: the answer was lost, and the next save wrote the new entry a second time.
flow("task-settings.no-answer", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await button(page, "Add priority").click();
  await names(page, "Priority").last().fill("Some day");
  let lost = 0;
  await page.route("**/api/tasks/settings", async (route) => {
    if (route.request().method() !== "PUT" || lost++) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await save(page);
  await saved(/label: Some day/);
  await form(page).getByText("Unsaved").waitFor({ state: "hidden" });
  assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Normal", "Later", "Some day"]);
  assert.equal(read(FILE).match(/some-day/g).length, 1);
});

// A review of #427: the page was left before the answer, and the draft had the new entry a second time.
flow("task-settings.left-early", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  await page.goto(url());
  await button(page, "Add priority").click();
  await names(page, "Priority").last().fill("Some day");
  await button(page, "Add status").click();
  await names(page, "Status").last().fill("Review");
  let go;
  const held = new Promise((open) => { go = open; });
  await page.route("**/api/tasks/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await held;
    await route.fetch();
    await route.abort().catch(() => {}); // its page is gone
  });
  await save(page);
  await says(page, "Saving…");
  await page.reload();
  await says(page, "Unsaved: Review added, Some day added");
  assert.equal(read(FILE), SETTINGS);
  go();
  await saved(/label: Some day/);
  await page.reload();
  await eventually(async () => assert.deepEqual(await values(names(page, "Priority")), ["Urgent", "Normal", "Later", "Some day"]));
  assert.deepEqual(await values(names(page, "Status")), ["Backlog", "To do", "Doing", "Waiting", "Blocked", "Done", "Review"]);
  await eventually(async () => assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((name) => name.includes("task-settings"))), []));
  assert.equal(await form(page).getByText(/Unsaved|changed elsewhere/).count(), 0);
  assert.equal(read(FILE).match(/some-day/g).length, 1);
});

// A phone held sideways has room for a field and the bar: it says there that something isn't saved, and Save is in reach.
flow("task-settings.sideways", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  for (const [width, height] of [[844, 390], [667, 375], [568, 320]]) {
    fresh();
    await page.setViewportSize({ width, height });
    await page.goto(url());
    await names(page, "Status").first().click();
    await page.keyboard.type("x");
    await button(page, "Save changes").waitFor();
    const { share } = await focusSeen(page);
    assert.ok(share > 0.95, `${width}x${height}: ${Math.round(share * 100)}% of the field is seen`);
    for (const part of [form(page).getByText(/^Unsaved: /).first(), button(page, "Save changes")]) {
      assert.ok(await part.evaluate((e) => { const box = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(box.left + 5, box.top + box.height / 2)); }), `${width}x${height}: "${await part.innerText()}" is seen`);
    }
  }
  // Made lower and higher with the form open: messages follow the bar, which has no room of its own below 300px.
  const room = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-bottom"));
  assert.notEqual(await room(), "");
  await page.setViewportSize({ width: 568, height: 260 });
  await eventually(async () => assert.equal(await room(), ""));
  await page.setViewportSize({ width: 568, height: 320 });
  await eventually(async () => assert.notEqual(await room(), ""));
});

flow("task-settings.strays", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  fresh();
  const other = "---\nid: T-0301\ntitle: Another one\nstatus: review\nowner: me\n---\n";
  put("content/tasks/T-0300-x.md", "---\nid: T-0300\ntitle: By hand\nstatus: parked\nowner: me\n---\n");
  put("content/tasks/T-0301-x.md", other);
  await page.goto(url());
  await says(page, "1 task has the status parked, which is not in this list");
  await names(page, "Status").nth(1).fill("Next");
  await form(page).getByRole("combobox", { name: "Where the tasks with parked go" }).click();
  await page.getByRole("option", { name: "Doing", exact: true }).click();
  await button(page, "Move the tasks with parked").click();
  await eventually(() => assert.match(read("content/tasks/T-0300-x.md"), /status: doing/));
  await page.getByText("1 task moved to Doing").waitFor();
  await form(page).getByText("has the status parked").waitFor({ state: "hidden" });
  assert.equal(read("content/tasks/T-0301-x.md"), other, "only the tasks of its line");
  assert.equal(await names(page, "Status").nth(1).inputValue(), "Next", "what is typed is not part of it");
  assert.match(read(FILE), /label: To do/);

  // The anchors of the page before.
  await page.goto("about:blank"); // a new page: a jump inside one that is still getting ready can lose its #
  await page.goto(url("#ts-priorities"));
  await page.waitForURL("**/tasks/settings#priorities");
  await page.goto("about:blank");
  await page.goto(url("#ts-projects"));
  await page.waitForURL("**/projects");
});

// At 400 % the Save bar and the phone's tab bar filled the window: the bar stands at the end of the form there, and what has the focus is seen.
flow("task-settings.low", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  for (const size of LOW) {
    const seen = (when) => eventually(async () => { const { share, name } = await focusSeen(page); assert.ok(share > 0.95, `${size.width}x${size.height}, ${when}: ${Math.round(share * 100)}% of "${name}" is seen`); }, { timeout: 2000 });
    fresh();
    await page.setViewportSize(size);
    await page.goto(url());
    const name = names(page, "Status").first();
    await name.click();
    await page.keyboard.press("End");
    await page.keyboard.type("x");
    await button(page, "Save changes").waitFor();
    await seen("typing");
    for (const key of ["Tab", "Shift+Tab"]) for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key);
      if (await page.evaluate(() => document.activeElement.matches("input, button"))) await seen(key);
    }
    // Refused, then typed on, then saved: Save is reached by key and the focus comes back to the field.
    await names(page, "Status").first().fill("");
    await save(page);
    await form(page).getByText(/^Could not save/).waitFor();
    await names(page, "Status").first().focus();
    await page.keyboard.type("Next");
    await seen("after an error");
    await button(page, "Save changes").focus();
    await seen("Save");
    await page.keyboard.press("Enter");
    await saved(/label: Next/);
    await eventually(async () => assert.equal(await focused(page), "Status name"));
    await seen("after Save");
    // A message has the room that the bar no longer takes.
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-bottom")), "");
  }
});

// Tab went on to controls under the Save bar, which then had the focus and could not be seen: the box that scrolls keeps the bar's room free.
flow("task-settings.keys", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  const inBar = () => page.evaluate(() => Boolean(document.activeElement.closest(".dodd-save-bar")));
  for (const [width, height] of [[390, 844], [640, 400], [667, 375], [844, 390], [1280, 800]]) {
    fresh();
    await page.setViewportSize({ width, height });
    await page.goto(url());
    const first = names(page, "Status").first();
    await first.click();
    await page.keyboard.type("x");
    await button(page, "Save changes").waitFor();
    const walk = async (key, end) => {
      for (let stops = 1; ; stops++) {
        await page.keyboard.press(key);
        if (await end()) return stops;
        assert.ok(stops < 100, `${width}x${height}: ${key} comes to an end`);
        if (!(await inBar())) await eventually(async () => { const { share, name } = await focusSeen(page); assert.ok(share > 0.95, `${width}x${height}, ${key} ${stops}: ${Math.round(share * 100)}% of "${name}" is seen`); }, { timeout: 2000 });
      }
    };
    assert.ok(await walk("Tab", inBar) > 20);
    await walk("Shift+Tab", () => first.evaluate((e) => e === document.activeElement));
    // What the page does after the last Tab comes with the next frame: before the page is scrolled from here.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(() => setTimeout(done)))));
    // A click on a field that ends right over the bar, and a letter in it, leave the page where it is.
    const scroller = await page.evaluateHandle(() => { let e = document.querySelector(".dodd-draft-bar"); while (!/auto|scroll/.test(getComputedStyle(e).overflowY) || e.scrollHeight <= e.clientHeight) e = e.parentElement; return e; });
    const name = names(page, "Priority").first();
    await name.evaluate((e, box) => { box.scrollTop += e.getBoundingClientRect().bottom + 2 - document.querySelector(".dodd-draft-bar").getBoundingClientRect().top; }, scroller);
    const [was, box] = [await scroller.evaluate((e) => e.scrollTop), await name.boundingBox()];
    await page.mouse.click(box.x + 20, box.y + 10);
    await page.keyboard.type("y");
    assert.equal(await name.evaluate((e) => e === document.activeElement), true);
    assert.ok(Math.abs(await scroller.evaluate((e) => e.scrollTop) - was) < 1, `${width}x${height}: a click moves nothing`);
  }
});

// Firefox and Safari take a control for one in view that is partly under the bar, and scroll nothing. Chrome doesn't, so here the page has to do it alone.
flow("task-settings.partly", { server: "empty", kinds: ["desktop"] }, async ({ page }) => {
  const name = names(page, "Status").nth(2);
  const at = (by) => scrolled(name, ".dodd-draft-bar", by);
  const still = async (was, when) => { await page.waitForTimeout(100); assert.equal(await at(), was, `${when} moves nothing`); };
  for (const [width, height] of [[667, 375], [390, 844], [390, 500]]) {
    fresh();
    await page.setViewportSize({ width, height });
    await page.goto(url());
    await names(page, "Status").first().click();
    await page.keyboard.type("x");
    await button(page, "Save changes").waitFor();
    await tabScrollsNothing(page);
    // Around the field: from the control before it, and back from the one after it.
    const beside = (step) => name.evaluate((e, step) => { const all = [...document.querySelectorAll("main :is(input, button)")].filter((b) => b.tabIndex >= 0 && !b.disabled && b.checkVisibility()); all[all.indexOf(e) + step].focus({ preventScroll: true }); }, step);
    for (const [key, step] of [["Tab", -1], ["Shift+Tab", 1]]) {
      const where = `${width}x${height}, ${key}`;
      await beside(step);
      await at(15);
      await page.keyboard.press(key);
      assert.equal(await name.evaluate((e) => e === document.activeElement), true);
      await eventually(async () => { const { share } = await focusSeen(page); assert.ok(share > 0.95, `${where}: ${Math.round(share * 100)}% of the field is seen`); }, { timeout: 2000 });
      // Right over the bar it is seen completely.
      await beside(step);
      const was = await at(-2);
      await page.keyboard.press(key);
      await still(was, `${where} to a field that is seen`);
    }
    // Neither a press nor the page itself.
    await beside(-1);
    let was = await at(15);
    await name.click({ position: { x: 20, y: 8 } });
    await still(was, `${width}x${height}: a click`);
    await beside(-1);
    was = await at(15);
    await name.evaluate((e) => e.focus({ preventScroll: true }));
    await still(was, `${width}x${height}: a focus that the page sets`);
  }
});
