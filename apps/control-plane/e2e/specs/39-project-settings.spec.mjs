// The Settings tab of a project (frame 0053): one form with one Save, what its app may do, and removing a project without a file, over a
// workspace of its own. What is stored and refused, for every kind of project and each source damaged, is scripts/project-settings-form.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { manifest, writeProjects, yaml } from "../fixtures/projects.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { focusSeen, LOW } from "../lib/device.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually, keepMine } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-settings-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const read = (rel) => fs.readFileSync(path.join(ws, rel), "utf8");
const desktop = { server: "empty", kinds: ["desktop"] };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const VIEW = "schema: dodd.view/1\nlabel: Atlas workspace\nentry: index.html\nactions: [task.get, project.feed.read]\nfeeds: [btc]\n";
const app = (key) => { put(`content/projects/${key}/app/view.yaml`, VIEW); put(`content/projects/${key}/app/index.html`, "<main>Made up</main>\n"); };
const NOVA = "content/projects/nova/project.yaml", ORBIT = "content/projects/orbit/project.yaml";

let dashboard;
before(async () => {
  writeProjects(ws);
  const here = path.join(root, "repos", "core");
  fs.mkdirSync(here, { recursive: true });
  put("content/projects/atlas/project.yaml", `${yaml("ATLAS")}aliases: [Payments]\nrepos:\n  - {id: core, remote: example/core}\n  - {id: tools, remote: example/tools}\n  - {id: docs, remote: example/docs}\nui:\n  widgets:\n    - {id: lag, label: Settlement lag, source: {file: lag.json}}\n`);
  put(".dodd/machine.yaml", `version: 1\nprojects:\n  ATLAS:\n    repos:\n      core: {base: ${JSON.stringify(here)}}\n      tools: {base: ${JSON.stringify(path.join(root, "repos", "gone"))}}\n`);
  put("content/tasks/settings.yaml", "projects:\n  - {key: SIDE, name: Side project, description: Only in the settings, color: \"#22d3ee\"}\n  - {key: OTHER, name: The other one}\n");
  for (const n of [1, 2]) put(`content/tasks/T-800${n}-side.md`, `---\nid: T-800${n}\ntitle: Side task ${n}\nstatus: todo\nowner: me\nproject: ${n === 1 ? "SIDE" : "Side project"}\n---\n`);
  app("atlas");
  app("orbit");
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (key, hash = "") => `${dashboard.base}/projects/${key}?tab=settings${hash}`;
const form = (page) => page.locator(".dodd-project-settings");
const bar = (page) => form(page).getByRole("group", { name: "Save changes", exact: true });
const button = (page, name) => bar(page).getByRole("button", { name, exact: true });
/** With the key: the bar refuses a press that comes in the moment it appears, as nobody can have meant it. */
const press = (page, name) => button(page, name).press("Enter");
/** A save is in the file before the page has the answer, and until it has, the button takes no press: a test that saves again waits for this. */
const answered = (page) => eventually(async () => assert.notEqual(await bar(page).getAttribute("data-state"), "saving"));
const section = (page, name) => form(page).getByRole("group", { name, exact: true });
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, " ").trim();
const says = (locator, words) => eventually(async () => assert.match(await text(locator), words));
const choose = async (page, name, option) => {
  await form(page).getByRole("combobox", { name }).press("Enter"); // a click where the last choice was made just now counts as its second click
  await page.getByRole("option", { name: option, exact: true }).click();
};
/** The file changes while `run` runs; what was there is back afterwards. */
const changed = async (rel, content, run) => {
  const kept = read(rel);
  if (content === null) fs.rmSync(path.join(ws, rel)); else put(rel, content);
  try { await run(); } finally { put(rel, kept); }
};

/**
 * The page reads itself once more, and that reading arrives only with `letIn`: it has a new task of `key` in its numbers, and knows nothing of
 * what is saved after this. Until `end` no other reading begins, as the page asks for the dashboard's health before each.
 */
const holdReading = async (page, key) => {
  const numbers = page.locator(".dodd-project > .dodd-record-header .dodd-metric").filter({ hasText: "Open" });
  let asked = false, letIn, end;
  const arrives = new Promise((go) => { letIn = go; }), over = new Promise((go) => { end = go; });
  const read = new Promise((done, failed) => {
    void page.route((url) => url.pathname.startsWith("/projects/") && url.searchParams.has("_rsc"), async (route) => {
      if (asked || route.request().headers()["next-router-prefetch"]) return route.continue();
      asked = true;
      try {
        const response = await route.fetch();
        done();
        await arrives;
        await route.fulfill({ response });
      } catch (error) { failed(error); }
    });
  });
  await page.route("**/api/health?scope=web", async (route) => {
    if (asked) await over;
    await route.continue().catch(() => {}); // the page has given up on it
  });
  const before = await text(numbers), task = `T-7${key.length}${key.charCodeAt(0)}`;
  // Again until it is heard: the page may only just have begun to listen.
  await eventually(async () => {
    if (!asked) put(`content/tasks/${task}-meanwhile.md`, `---\nid: ${task}\ntitle: Made at ${Date.now()}\nstatus: todo\nowner: me\nproject: ${key}\n---\n`);
    await new Promise((go) => setTimeout(go, 500));
    assert.ok(asked, "the page reads again");
  });
  await read;
  return { letIn: async () => { letIn(); await eventually(async () => assert.notEqual(await text(numbers), before)); }, end };
};

// A Save by key goes back to the field that was changed, not to the last one passed on the way to the bar, so the next Tab stays in the page.
flow("settings.save-focus", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  await go(url("NOVA"));
  const name = form(page).getByRole("textbox", { name: /^Name( |$)/ });
  const on = (locator) => eventually(async () => assert.equal(await locator.evaluate((e) => e === document.activeElement), true));
  const save = async () => {
    await settled(page);
    const save = button(page, "Save changes");
    for (let i = 0; i < 40 && !(await save.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
  };
  const was = await name.inputValue();
  for (const words of ["One", "Two", was]) {
    await name.fill(words);
    await save();
    await on(name);
    await says(bar(page), /Saved/);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement !== document.body && Boolean(document.activeElement.closest("main"))), true, "Tab stays in the page");
  }
  // A draft kept over a reload and typed on: the bar's words stay the same, and the field is still found.
  await name.fill("Kept");
  await settled(page);
  await go(url("NOVA"));
  await name.press("End");
  await page.keyboard.type("!");
  await save();
  await on(name);
  await says(bar(page), /Saved/);
  await name.fill(was);
  await save();
  await says(bar(page), /Saved/);

  // A folder is saved as soon as its field is left: the focus never goes back there, but to the field of the form.
  await go(url("SIDE"));
  const about = form(page).getByLabel("Description"), add = section(page, "Folders").getByRole("combobox", { name: "Add a folder" }), words = await about.inputValue();
  for (const typed of ["Typed before the folder", words]) {
    await about.fill(typed);
    await add.pressSequentially("x");
    await add.press("Backspace");
    await add.press("Escape");
    await save();
    await on(about);
    await says(bar(page), /Saved/);
  }
});

flow("settings.save", { server: "empty" }, async ({ page, phone, go }) => {
  const [key, file] = phone ? ["PULSE", "content/projects/pulse/project.yaml"] : ["NOVA", NOVA];
  await go(url(key));
  assert.equal(await form(page).getByLabel("Key", { exact: true }).getAttribute("readonly"), "");
  assert.equal(await bar(page).getByRole("button").count(), 0, "nothing to save yet");
  await form(page).getByLabel("Description").fill("What it is for, in new words");
  await choose(page, /^Default tab/, "Missions");
  await says(bar(page), /2 unsaved changes: description, default tab/);
  assert.equal(await form(page).getByText("Changed", { exact: true }).count(), 2, "both fields say so");
  if (phone) await expectTargets(page, { scope: ".dodd-project-settings" });
  await press(page, "Save changes");
  await says(bar(page), /Saved/);
  assert.equal(await form(page).getByLabel("Description").inputValue(), "What it is for, in new words");
  assert.match(read(file), /purpose: What it is for, in new words\n[\s\S]*defaultTab: missions/);
  assert.equal(await form(page).getByText("Changed", { exact: true }).count(), 0);

  // Back to the first tab is no value in the file, and Discard puts back what is stored.
  await choose(page, /^Default tab/, "Overview");
  await press(page, "Save changes");
  await eventually(async () => assert.doesNotMatch(read(file), /defaultTab/));
  await form(page).getByLabel("Name", { exact: true }).fill("Another name");
  await press(page, "Discard");
  await eventually(async () => assert.equal(await bar(page).getByRole("button").count(), 0));
  assert.notEqual(await form(page).getByLabel("Name", { exact: true }).inputValue(), "Another name");
});

flow("settings.kept", desktop, async ({ page, go }) => {
  // By its role: after a reload the page as the server sent it is still there, hidden, for a moment.
  const field = form(page).getByRole("textbox", { name: /^Description/ }), before = read(NOVA);
  const tab = (name) => page.getByRole("navigation", { name: /: tabs$/ }).getByRole("link", { name, exact: true }).click();
  await go(url("NOVA"));
  await field.fill("Not saved yet");
  await says(bar(page), /1 unsaved change: description/);
  // Another tab of the project, a reload, another project: nothing asks, and the words are still there.
  for (const leave of [async () => { await tab("Tasks"); await page.waitForURL(/tab=tasks/); await tab("Settings"); }, () => page.reload(), async () => {
    await go(url("PULSE"));
    await field.waitFor();
    assert.notEqual(await field.inputValue(), "Not saved yet", "they belong to one project");
    assert.equal(await bar(page).getByRole("button").count(), 0);
    await go(url("NOVA"));
  }]) {
    await leave();
    await says(bar(page), /1 unsaved change: description/);
    assert.equal(await field.inputValue(), "Not saved yet");
    assert.equal(await page.getByRole("alertdialog").count(), 0);
  }
  assert.equal(read(NOVA), before);
  await press(page, "Discard");
  await eventually(async () => assert.equal(await bar(page).getByRole("button").count(), 0));
  await page.reload();
  await field.waitFor();
  assert.notEqual(await field.inputValue(), "Not saved yet");
  assert.equal(await bar(page).getByRole("button").count(), 0);
});

flow("settings.look", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url("ATLAS"));
  await says(section(page, "Folder and repositories"), /projects\/atlas.*core example\/core.*tools example\/tools folder missing.*docs example\/docs no folder set/);
  assert.deepEqual(await section(page, "Folder and repositories").evaluate((el) => ["no folder set", "folder missing"].map((words, i) => {
    const said = [...el.querySelectorAll("li > span")].find((span) => span.textContent === words), like = said.parentElement.appendChild(document.createElement("i"));
    like.style.color = `var(--dodd-color-${["text-secondary", "amber"][i]})`;
    const same = getComputedStyle(said).color === getComputedStyle(like).color;
    like.remove();
    return same;
  })), [true, true], "grey where nothing is wrong, amber where a folder is missing");
  assert.equal(await section(page, "Folder and repositories").getByRole("button", { name: /^Copy path of / }).count(), 3);
  assert.ok(!(await text(form(page))).includes(root), "no path of this PC in full");
  await says(section(page, "Presentation"), /Widgets shown Settlement lag Change these in the project file/);
  await says(section(page, "Identity"), /So far: Payments/);
  assert.equal(await form(page).getByRole("group", { name: "Remove project" }).count(), 0, "it has a file of its own");
  await choose(page, /^Status/, "Archived");
  await says(section(page, "Lifecycle"), /only under Archived.*nothing is deleted/);
  await expectNotClipped(page, { scope: "main" });
  if (phone) await expectTargets(page, { scope: ".dodd-project-settings" });
  await expectAccessible(page);

  // Settings is no tab to open with. A file that names it from before is shown as it is, with what the project does.
  await changed("content/projects/zephyr/project.yaml", `${yaml("ZEPHYR")}ui:\n  defaultTab: settings\n`, async () => {
    await go(url("ZEPHYR"));
    const first = form(page).getByRole("combobox", { name: /^Default tab/ });
    await says(first, /^Settings \(the project opens with Overview\)$/);
    await expectNotClipped(page, { scope: "main" });
    await first.press("Enter");
    await page.getByRole("option", { name: "Context", exact: true }).waitFor();
    assert.equal(await page.getByRole("option", { name: "Settings", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
  });
});

// A typed field without a list draws its ring as any other field does.
flow("settings.ring", desktop, async ({ page, go }) => {
  await go(url("ATLAS"));
  const colour = form(page).getByRole("textbox", { name: "Colour" });
  await colour.focus();
  assert.equal(await colour.evaluate((e) => getComputedStyle(e.parentElement).outlineStyle), "solid");
});

flow("settings.refused", desktop, async ({ page, go }) => {
  await go(url("NOVA"));
  const name = form(page).getByLabel(/^Name/); // its label goes on with "Changed"
  await name.fill(" ");
  await press(page, "Save changes");
  await form(page).getByText("A project needs a name").waitFor();
  await name.fill("Webhook delivery");
  assert.equal(await form(page).getByText("A project needs a name").count(), 0, "typing takes the reason away");
  await press(page, "Save changes");
  await form(page).getByText("Webhook delivery already names the project ORBIT").waitFor();
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  await says(bar(page), /Could not save: see the name/);

  // The dashboard doesn't answer: what was typed stays, and Retry saves it.
  await name.fill("Invoice tax rules");
  await page.route("**/api/projects/NOVA/settings", (route) => route.abort());
  await press(page, "Save changes");
  await says(bar(page), /Dodd isn't answering\. What you typed is still here\./);
  assert.equal(await name.inputValue(), "Invoice tax rules");
  await page.unroute("**/api/projects/NOVA/settings");
  await press(page, "Retry");
  await says(page.locator(".dodd-project > .dodd-record-header"), /Invoice tax rules/);
  await says(section(page, "Identity"), /So far: Invoice tax engine/);
});

flow("settings.elsewhere", desktop, async ({ page, go }) => {
  await go(url("ORBIT"));
  const about = form(page).getByLabel("Description");
  await about.fill("My words");
  // Another field changed meanwhile: both stay.
  put(ORBIT, read(ORBIT).replace("status: active", "status: paused"));
  await press(page, "Save changes");
  await eventually(async () => assert.match(read(ORBIT), /purpose: My words\nstatus: paused/));
  await eventually(async () => assert.match(await text(section(page, "Lifecycle")), /Paused/));
  await answered(page);

  // The same field: nothing is replaced unseen.
  await about.fill("My next words");
  // Only once the save is sent: a reading of the page would say it before the press.
  await page.route("**/api/projects/ORBIT/settings", (route) => { put(ORBIT, read(ORBIT).replace("My words", "Words of an agent")); return route.continue(); }, { times: 1 });
  await press(page, "Save changes");
  // The line can say it while the save is still on its way: the page's next reading may arrive before the save is done, and only then are the two buttons there.
  await eventually(async () => assert.equal(await button(page, "Discard mine").count(), 1, "the save is done, and the bar asks"));
  await says(bar(page), /The description is now “Words of an agent”/);
  assert.match(read(ORBIT), /Words of an agent/);
  const theirs = form(page).locator("pre").getByText("Words of an agent");
  assert.deepEqual([await theirs.isVisible(), await button(page, "Discard mine").isVisible()], [true, true]);
  await keepMine(bar(page));
  await says(bar(page), /Saving replaces the description “Words of an agent”/);
  assert.deepEqual([await about.inputValue(), await theirs.isVisible()], ["My next words", true], "both stay until one is saved");
  await press(page, "Save changes");
  await eventually(async () => assert.match(read(ORBIT), /purpose: My next words/));
  await answered(page);

  // What is typed while a save is on its way is a next change, also where something else is stored than was sent.
  const other = form(page).getByLabel(/^Add another name/);
  const holdSave = async () => {
    let answer;
    const held = new Promise((resolve) => { answer = resolve; });
    await page.route("**/api/projects/ORBIT/settings", async (route) => { await held; await route.continue(); });
    return answer;
  };
  let answer = await holdSave();
  await other.fill("First name");
  await press(page, "Save changes");
  await says(bar(page), /Saving/);
  await other.fill("Second name");
  answer();
  await eventually(async () => assert.match(read(ORBIT), /First name/));
  await answered(page);
  await says(bar(page), /1 unsaved change: other name/);
  await press(page, "Save changes");
  await eventually(async () => assert.match(read(ORBIT), /First name[\s\S]*Second name/));

  // Typed into while another field is saved, and changed by somebody else before that is done: it is said as well, and not replaced.
  await says(bar(page), /Saved/);
  answer = await holdSave();
  await other.fill("Third name");
  await press(page, "Save changes");
  await says(bar(page), /Saving/);
  await about.fill("Typed meanwhile");
  put(ORBIT, read(ORBIT).replace("My next words", "Newer words of an agent"));
  answer();
  await eventually(async () => assert.match(read(ORBIT), /Newer words of an agent[\s\S]*Third name/));
  await eventually(async () => assert.equal(await button(page, "Keep mine").count(), 1, "the save is done, and the bar asks"));
  await says(bar(page), /The description is now “Newer words of an agent”/);
  assert.equal(await about.inputValue(), "Typed meanwhile");

  // Discard mine takes back what is asked about, and leaves what is typed in the other fields.
  await other.fill("Fourth name");
  await press(page, "Discard mine");
  await says(bar(page), /1 unsaved change: other name/);
  assert.deepEqual([await about.inputValue(), await other.inputValue()], ["Newer words of an agent", "Fourth name"]);
  // The button is "Discard" by now, and a second Enter on it would take the other name as well.
  await eventually(async () => assert.equal(await about.evaluate((e) => e === document.activeElement), true, "the focus is in the field that lost its text"));
});

// The project's own file is damaged while somebody types, and an entry of the task settings has its key: that entry never looks like a text of somebody else.
flow("settings.damaged", desktop, async ({ page, go }) => {
  const settings = "content/tasks/settings.yaml", about = form(page).getByLabel("Description");
  await go(url("ORBIT"));
  await about.fill("Typed before it broke");
  await changed(settings, read(settings).replace("projects:\n", "projects:\n  - {key: ORBIT, name: Orbit}\n"), () => changed(ORBIT, "version: 1\nkey: ORBIT\nname: [broken\n", async () => {
    await press(page, "Save changes");
    await says(bar(page), /Could not save/);
    assert.deepEqual([await about.inputValue(), await form(page).locator("pre").count(), await button(page, "Keep mine").count()], ["Typed before it broke", 0, 0]);
    assert.match(read(ORBIT), /broken/, "nothing is written over it");
  }));
  await press(page, "Retry");
  await eventually(async () => assert.match(read(ORBIT), /purpose: Typed before it broke/));
});

flow("settings.late-reading", desktop, async ({ page, go }) => {
  // The page was read before the save, and that arrives after it: what was saved stays in its field.
  await go(url("KITE"));
  const about = form(page).getByLabel("Description"), reading = await holdReading(page, "KITE");
  await about.fill("Saved in the meantime");
  await press(page, "Save changes");
  await says(bar(page), /Saved/);
  await reading.letIn();
  assert.equal(await about.inputValue(), "Saved in the meantime");
  // A later change of the file still arrives.
  const file = "content/projects/kite/project.yaml";
  put(file, read(file).replace("Saved in the meantime", "Changed after it"));
  reading.end();
  await eventually(async () => assert.equal(await about.inputValue(), "Changed after it"));
});

flow("settings.logo", desktop, async ({ page, go }) => {
  await go(url("HELIX"));
  const logo = form(page).getByLabel("Logo");
  const browse = async (name, mimeType, buffer) => {
    const chooser = page.waitForEvent("filechooser");
    await form(page).getByRole("button", { name: "Browse for a logo" }).click();
    await (await chooser).setFiles({ name, mimeType, buffer });
  };
  await browse("huge.png", "image/png", Buffer.concat([PNG, Buffer.alloc(300 * 1024)]));
  await form(page).getByText("huge.png has 301 KB, and a logo may have 256").waitFor();
  await browse("notes.txt", "text/plain", Buffer.from("no picture"));
  await form(page).getByText("notes.txt is not a PNG, JPEG, WebP, GIF or SVG picture").waitFor();
  assert.equal(await bar(page).getByRole("button").count(), 0, "neither is a change");
  // It says it is a picture and is none: the server looks into it.
  await browse("lie.png", "image/png", Buffer.from("no picture"));
  await press(page, "Save changes");
  await form(page).getByText("It is not a PNG, JPEG, WebP, GIF or SVG image").waitFor();
  await browse("mark.png", "image/png", PNG);
  await eventually(async () => assert.equal(await logo.inputValue(), "mark.png"));
  await press(page, "Save changes");
  await eventually(async () => assert.match(await logo.inputValue(), /^assets\/logo-[0-9a-f]{16}\.png$/));
  assert.ok(await form(page).locator("[data-part='logo'] img").evaluate((img) => img.decode().then(() => img.naturalWidth > 0)));

  // Its file goes: the field says so, and Remove takes the name away.
  const stored = await logo.inputValue();
  fs.rmSync(path.join(path.dirname(manifest(ws, "HELIX")), stored));
  await go(url("HELIX"));
  await says(section(page, "Branding"), /can't be shown/);
  await form(page).getByRole("button", { name: "Remove the logo" }).click();
  await press(page, "Save changes");
  await eventually(async () => assert.doesNotMatch(fs.readFileSync(manifest(ws, "HELIX"), "utf8"), /logo/));
});

flow("settings.unread", desktop, async ({ page, go }) => {
  // The file of another project is damaged: this one can still change, but not in what the other one may use.
  await changed("content/projects/kite/project.yaml", "version: 1\nkey: KITE\nname: [\n", async () => {
    await go(url("VERGE"));
    await page.locator(".dodd-project .dodd-alert").filter({ hasText: "Some of this page can't be read" }).waitFor();
    assert.equal(await form(page).getByLabel("Name", { exact: true }).getAttribute("readonly"), "");
    assert.equal(await form(page).getByLabel("Add another name").count(), 0);
    await form(page).getByLabel("Description").fill("Still possible");
    await press(page, "Save changes");
    await eventually(async () => assert.match(read("content/projects/verge/project.yaml"), /purpose: Still possible/));
  });
  // The project's own file is gone for a moment: the page and what was typed stay. A project that never was is still not found.
  await go(url("VERGE"));
  const about = form(page).getByLabel("Description");
  await about.fill("Half a senten");
  await changed("content/projects/verge/project.yaml", null, async () => {
    const alert = page.locator(".dodd-project .dodd-alert").filter({ hasText: "can't be read now. This is from before." });
    put("content/tasks/T-9997-meanwhile.md", "---\nid: T-9997\ntitle: Made meanwhile\nstatus: todo\nowner: me\n---\n");
    await alert.waitFor();
    assert.equal(await about.inputValue(), "Half a senten");
  });
  await page.locator(".dodd-project .dodd-alert").getByRole("button", { name: "Retry" }).press("Enter");
  await eventually(async () => assert.equal(await page.locator(".dodd-project .dodd-alert").count(), 0));
  assert.equal(await about.inputValue(), "Half a senten");
  await press(page, "Discard");
  assert.equal((await go(url("NOPE"))).status(), 404);
});

flow("settings.access", desktop, async ({ page, go, shot }) => {
  const access = section(page, "App access");
  await go(url("ATLAS", "#pj-access"));
  await says(access, /This app waits for your approval\. Nothing is approved on this computer yet/);
  assert.equal(await access.getByRole("link", { name: "Review" }).getAttribute("href"), "/review?kind=activation");
  // The owner approves what is there, and then the app of ATLAS, on the page of the dashboard.
  const statuses = await page.evaluate(async () => {
    const post = async (body) => (await fetch("/api/activation", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, confirmed: true }) })).status;
    const state = async () => (await fetch("/api/activation")).json();
    const all = [await post({ action: "approve-current", expected: Object.fromEntries((await state()).preview.approve.map((a) => [a.group, a.digest])) })];
    const row = (await state()).pending.find((g) => g.group === "view:ATLAS/app");
    return [...all, await post({ action: "approve", group: row.group, expectedCurrentDigest: row.current.digest, expectedApprovedDigest: null })];
  });
  assert.deepEqual(statuses, [200, 200]);
  await go(url("ORBIT"));
  await says(access, /Waiting for approval/);
  assert.equal(await access.getByRole("link", { name: "Review" }).getAttribute("href"), "/review?item=activation%3Aview%3AORBIT%2Fapp");

  await go(url("ATLAS", "#pj-access"));
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement?.id), "pj-access", "the address leads there"));
  const row = access.getByRole("listitem").filter({ hasText: "Read project tasks" });
  await says(access, /Atlas workspace asks for these.*Read feeds.*Not granted.*Read project tasks.*Not granted.*Read the feed “btc”.*Not granted/);
  const grant = row.getByRole("button", { name: "Grant selected capabilities: Read project tasks" });
  let sent = 0;
  page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/app/grants")) sent++; });
  // The focus of the question is on Cancel: Enter, and Enter again, grants nothing. The row also holds on a phone's width.
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNotClipped(page, { scope: "#pj-access" });
    if (width === 390) await shot("access-390");
    await grant.press("Enter");
    await says(row, /Grant “Read project tasks” to Atlas workspace\?/);
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Cancel"));
    await expectNotClipped(page, { scope: "#pj-access" });
    if (width === 390) { await expectTargets(page, { scope: "#pj-access" }); await shot("access-390-question"); }
    await page.keyboard.press("Enter");
    await eventually(async () => assert.equal(await grant.count(), 1, "the question is closed"));
    await says(row, /Not granted Grant selected capabilities$/);
  }
  await go(url("ATLAS", "#pj-access"));
  await says(row, /Not granted Grant selected capabilities$/);
  assert.equal(sent, 0, "Enter alone sends nothing");
  await grant.click();
  await says(row, /Grant “Read project tasks” to Atlas workspace\?/);
  assert.equal(fs.existsSync(path.join(ws, ".dodd/project-grants.json")), false, "a question grants nothing");
  await row.getByRole("button", { name: "Grant selected capabilities", exact: true }).press("Enter");
  await says(row, /Granted Revoke/);
  assert.deepEqual(JSON.parse(read(".dodd/project-grants.json")).views.map((v) => [v.project, v.actions, v.feeds]), [["ATLAS", ["task.get"], []]]);
  await go(url("ATLAS", "#pj-access"));
  const reading = await holdReading(page, "ATLAS");
  await row.getByRole("button", { name: "Revoke access: Read project tasks" }).press("Enter");
  await row.getByRole("button", { name: "Revoke access", exact: true }).press("Enter");
  await says(row, /Not granted/);
  assert.deepEqual(JSON.parse(read(".dodd/project-grants.json")).views, []);
  // The page was read before that, and it arrives now: the row doesn't go back to "Granted", and the next question stays open.
  await grant.press("Enter");
  await says(row, /Grant “Read project tasks” to Atlas workspace\?/);
  await reading.letIn();
  assert.match(await text(row), /Not granted.*Grant “Read project tasks” to Atlas workspace\?/);
  reading.end();
  await page.keyboard.press("Escape");
  await says(row, /Not granted Grant selected capabilities$/);

  // Granted in another tab while the question is open: the question goes, and doesn't turn into the one of Revoke.
  await grant.press("Enter");
  await says(row, /Grant “Read project tasks” to Atlas workspace\?/);
  assert.equal(await page.evaluate(async () => {
    const at = "/api/projects/ATLAS/app", { app, revision } = await (await fetch(`${at}/capabilities`)).json();
    const body = { actions: ["task.get"], saves: [], feeds: [], triggers: [], artifact: app.artifact, ifRevision: revision, confirmed: true };
    return (await fetch(`${at}/grants`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  }), 200);
  put("content/tasks/T-9998-meanwhile.md", "---\nid: T-9998\ntitle: Made meanwhile\nstatus: todo\nowner: me\n---\n");
  await says(row, /Granted Revoke$/);

  // No answer: nobody knows whether it was saved, and nothing says it was not.
  await page.route("**/app/grants", (route) => route.abort());
  await row.getByRole("button", { name: "Revoke access: Read project tasks" }).press("Enter");
  await row.getByRole("button", { name: "Revoke access", exact: true }).press("Enter");
  await says(access, /It isn't known whether this was saved\. Dodd isn't answering\./);
  await page.unroute("**/app/grants");

  // What is granted can't be read: nothing can be granted from here.
  await changed(".dodd/project-grants.json", "{", async () => {
    await go(url("ATLAS"));
    await says(access, /What the app may do can't be read/);
    assert.equal(await access.getByRole("button", { name: /^(Grant|Revoke)/ }).count(), 0);
  });
});

flow("settings.folders", desktop, async ({ page, go }) => {
  // Without a file its folders stand in the task settings. What the form above holds stays in it, and a folder added elsewhere stays too.
  const [first, second, other] = ["side-app", "side-docs", "side-other"].map((name) => path.join(root, "repos", name));
  for (const dir of [first, second, other]) fs.mkdirSync(dir, { recursive: true });
  const stored = () => read("content/tasks/settings.yaml").replaceAll("\\\\", "\\");
  await go(url("SIDE"));
  const folders = section(page, "Folders"), add = folders.getByRole("combobox", { name: "Add a folder" });
  await form(page).getByLabel("Description").fill("Typed, not saved");
  for (const dir of [first, second]) {
    await add.fill(dir);
    await add.press("Tab");
    await folders.getByText(dir, { exact: true }).waitFor();
    await eventually(async () => assert.ok(stored().includes(dir)));
  }
  assert.equal(await form(page).getByLabel("Description").inputValue(), "Typed, not saved");
  assert.doesNotMatch(stored(), /Typed, not saved/);
  await button(page, "Save changes").waitFor();

  put("content/tasks/settings.yaml", `projects:\n  - {key: SIDE, name: Side project, description: Only in the settings, color: "#22d3ee", dir: ${JSON.stringify(first)}, dirs: ${JSON.stringify([second, other])}}\n  - {key: OTHER, name: The other one}\n`);
  await folders.getByRole("button", { name: `Remove ${first}` }).press("Enter");
  await folders.getByText(other, { exact: true }).waitFor();
  await eventually(async () => assert.ok(!stored().includes(first) && stored().includes(second) && stored().includes(other)));

  const whole = read("content/tasks/settings.yaml");
  put("content/tasks/settings.yaml", "projects: [\n");
  await folders.getByRole("button", { name: `Remove ${other}` }).press("Enter");
  await says(folders, /The folders were not changed\. The task settings can't be used, so nothing was saved\./);
  assert.equal(read("content/tasks/settings.yaml"), "projects: [\n");
  // A file that can't be changed in place, with comments: it asks, and after a no the path need not be typed again.
  const mine = "# mine\n{projects: [{key: SIDE, name: Side project}, {key: OTHER, name: The other one}]}\n";
  put("content/tasks/settings.yaml", mine);
  await add.fill(first);
  await add.press("Tab");
  const question = page.getByRole("alertdialog", { name: "Save without the comments?" });
  await question.waitFor();
  await page.keyboard.press("Escape");
  await says(folders, /The folders were not changed\. content\/tasks\/settings\.yaml keeps its comments, so nothing was saved\. Not added: /);
  assert.equal(read("content/tasks/settings.yaml"), mine);
  await folders.getByRole("button", { name: "Retry" }).press("Enter");
  await question.getByRole("button", { name: "Save without comments" }).press("Enter");
  await folders.getByText(first, { exact: true }).waitFor();
  await eventually(async () => assert.ok(stored().includes(first)));
  put("content/tasks/settings.yaml", whole);
  await press(page, "Discard");

  // A path that the list on the page has already: nothing is written for it, and a message says so.
  await folders.getByRole("button", { name: `Remove ${second}` }).waitFor();
  const before = read("content/tasks/settings.yaml");
  const readAfter = page.waitForResponse((r) => r.url().endsWith("/api/projects/SIDE/settings"));
  await add.fill(second);
  await add.press("Tab");
  await page.getByText("The folder already belongs to Side project").waitFor();
  await readAfter; // else it could bring the next file to the page before the path is typed
  assert.equal(read("content/tasks/settings.yaml"), before);
  // Taken out elsewhere, and the page has not read that yet: the path is added again, not dropped.
  const reading = Promise.withResolvers(), itsPage = (at) => at.pathname === "/projects/SIDE";
  await page.route(itsPage, async (route) => { await reading.promise; await route.continue().catch(() => {}); }); // the page may have dropped it
  put("content/tasks/settings.yaml", `projects:\n  - {key: SIDE, name: Side project, description: Only in the settings, color: "#22d3ee", dir: ${JSON.stringify(other)}}\n  - {key: OTHER, name: The other one}\n`);
  await add.fill(second);
  await add.press("Tab");
  await eventually(async () => assert.ok(stored().includes(second)));
  reading.resolve();
  await page.unroute(itsPage);
  await folders.getByRole("button", { name: `Remove ${second}` }).waitFor();
});

flow("settings.remove", desktop, async ({ page, go }) => {
  // That it has no file is said once, here, as a hint. No other tab warns of it.
  await go(url("SIDE").replace("tab=settings", "tab=overview"));
  assert.deepEqual(await page.locator(".dodd-project .dodd-alert").allInnerTexts(), []);
  await go(url("SIDE"));
  await says(form(page), /This project is kept in the task settings\./);
  assert.equal(await form(page).getByRole("group", { name: "Lifecycle" }).count(), 0, "the task settings keep no status");
  await form(page).getByLabel("Description").fill("New words");
  await press(page, "Save changes");
  await eventually(async () => assert.match(read("content/tasks/settings.yaml"), /New words/));
  // What is typed and not saved goes with it: a new project with this key doesn't show it.
  const kept = () => page.evaluate(() => Object.keys(localStorage).filter((name) => name.includes("project-settings:SIDE")).length);
  await form(page).getByLabel("Description").fill("Words that nobody saved");
  await eventually(async () => assert.equal(await kept(), 1));
  const remove = section(page, "Remove project");
  await remove.getByRole("combobox", { name: "Its 2 tasks go to" }).click();
  await page.getByRole("option", { name: "OTHER The other one" }).click();
  await remove.getByRole("button", { name: "Remove project" }).click();
  await says(remove, /Remove Side project\? Its 2 tasks go to The other one\./);
  // A file that can't be changed in place, with comments: it asks, and a no changes nothing, also not what is typed above.
  const mine = "# mine\n{projects: [{key: SIDE, name: Side project, description: New words}, {key: OTHER, name: The other one}]}\n";
  put("content/tasks/settings.yaml", mine);
  await remove.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  const question = page.getByRole("alertdialog", { name: "Save without the comments?" });
  await question.waitFor();
  await page.keyboard.press("Escape");
  await says(remove, /The project was not removed\. content\/tasks\/settings\.yaml keeps its comments, so nothing was saved\./);
  assert.equal(read("content/tasks/settings.yaml"), mine);
  for (const n of [1, 2]) assert.doesNotMatch(read(`content/tasks/T-800${n}-side.md`), /project: OTHER/);
  assert.equal(await form(page).getByLabel("Description").inputValue(), "Words that nobody saved");
  await remove.getByRole("button", { name: "Remove project" }).press("Enter");
  await says(remove, /Remove Side project\? Its 2 tasks go to The other one\./);
  await remove.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await question.getByRole("button", { name: "Save without comments" }).press("Enter");
  await page.waitForURL((u) => u.pathname === "/projects");
  await page.getByText("Side project was removed, 2 tasks moved to The other one").waitFor();
  assert.equal(await kept(), 0);
  assert.doesNotMatch(read("content/tasks/settings.yaml"), /SIDE/);
  for (const n of [1, 2]) assert.match(read(`content/tasks/T-800${n}-side.md`), /project: OTHER/);

  // It is done, and the answer is lost: the message says only what is known, and where to look.
  await go(url("OTHER"));
  await remove.getByRole("combobox", { name: "Its 2 tasks go to" }).click();
  await page.getByRole("option", { name: /^ZEPHYR / }).click();
  await page.route("**/api/tasks/settings", async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fetch();
    await route.abort();
  });
  await remove.getByRole("button", { name: "Remove project" }).click();
  await remove.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await page.getByText("The other one was removed. It is not known whether all of its 2 tasks moved to Docs site: look in Tasks for what is still under The other one or OTHER.").waitFor();

  // Nobody answers any more, so it isn't known whether it was removed.
  await page.unroute("**/api/tasks/settings");
  put("content/tasks/settings.yaml", "projects:\n  - {key: LAST, name: The last one}\n");
  await go(url("LAST"));
  let sent = false;
  await page.route("**/api/tasks/settings", (route) => {
    sent ||= route.request().method() !== "GET";
    return sent ? route.abort() : route.continue();
  });
  await remove.getByRole("button", { name: "Remove project" }).click();
  await remove.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await says(remove, /It isn't known whether the project was removed\. Dodd isn't answering\. If it doesn't come back in a minute, start Dodd again\. Then look in Projects\./);
  assert.match(read("content/tasks/settings.yaml"), /LAST/);
});

// At 400 % the Save bar covered the field that was typed in: it stands at the end of the form there.
flow("settings.low", desktop, async ({ page, go }) => {
  for (const size of LOW) {
    const seen = (when) => eventually(async () => { const { share, name } = await focusSeen(page); assert.ok(share > 0.95, `${size.width}x${size.height}, ${when}: ${Math.round(share * 100)}% of "${name}" is seen`); }, { timeout: 2000 });
    await page.setViewportSize(size);
    await go(url("NOVA"));
    const name = form(page).getByRole("textbox", { name: /^Name( |$)/ }), was = await name.inputValue();
    await name.click();
    await page.keyboard.press("End");
    await page.keyboard.type("x");
    await settled(page);
    await seen("typing");
    await button(page, "Save changes").focus();
    await seen("Save");
    await page.keyboard.press("Enter");
    await eventually(async () => assert.equal(await name.evaluate((e) => e === document.activeElement), true));
    await seen("after Save");
    await name.fill(was);
    await settled(page);
    await button(page, "Save changes").press("Enter");
    await says(bar(page), /Saved/);
  }
});

// Of a text area the browser brings only the caret into view: the Save bar covered the half of the description.
flow("settings.area", desktop, async ({ page, go }) => {
  for (const [width, height] of [[390, 844], [640, 400], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await go(url("NOVA"));
    const name = form(page).getByRole("textbox", { name: /^Name( |$)/ }), area = form(page).getByRole("textbox", { name: "Description" });
    const has = (field) => field.evaluate((e) => e === document.activeElement);
    const seen = (key) => eventually(async () => { const { share } = await focusSeen(page); assert.ok(share > 0.95, `${width}x${height}, ${key}: ${Math.round(share * 100)}% of the text area is seen`); }, { timeout: 2000 });
    await name.click();
    await page.keyboard.press("End");
    await page.keyboard.type("x");
    await button(page, "Save changes").waitFor();
    for (let i = 0; i < 8 && !(await has(area)); i++) await page.keyboard.press("Tab");
    await seen("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await has(area), true);
    await seen("Shift+Tab");
    if (height < 500) {
      // A click on one that is half under the bar moves nothing: the page would go from under the pointer. (At 390 x 844 the page can't be scrolled that far.)
      await name.focus();
      const top = () => area.evaluate((e) => e.getBoundingClientRect().top);
      const half = () => area.evaluate((e) => {
        let box = e.parentElement;
        while (!/auto|scroll/.test(getComputedStyle(box).overflowY) || box.scrollHeight <= box.clientHeight) box = box.parentElement;
        const at = e.getBoundingClientRect();
        box.scrollTop += at.top + at.height / 2 - document.querySelector(".dodd-draft-bar").getBoundingClientRect().top;
      });
      await half();
      const [was, at, over] = [await top(), await area.boundingBox(), await page.locator(".dodd-draft-bar").boundingBox()];
      assert.ok(at.y + 12 < over.y && at.y + at.height > over.y + 12, `${width}x${height}: the text area is half under the bar`);
      await page.mouse.click(at.x + 20, at.y + 12);
      assert.equal(await has(area), true);
      assert.ok(Math.abs(await top() - was) < 1, `${width}x${height}: a click moves nothing`);
      // A click on its label is none on the area: that comes into view.
      await name.focus();
      await half();
      await (await area.evaluateHandle((e) => e.labels[0])).asElement().click();
      assert.equal(await has(area), true);
      await seen("its label");
    }
    await button(page, "Discard").press("Enter");
  }
});
