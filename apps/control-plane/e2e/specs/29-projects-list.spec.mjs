// The Projects list on the page kit (what every list does is spec 27), over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { manifest, writeLabels, writeProjects, yaml } from "../fixtures/projects.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectKeyboard, expectWidths, links, openList, rows } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-projects-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeProjects(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/projects${query}`;
/** With the key: a click right after the button appeared is taken for the second half of a double click. */
const retry = (page) => page.getByRole("button", { name: "Retry" }).press("Enter");
/** The list behind a number has as many tasks as the number says. */
const expectTasks = (page, n) => eventually(async () => assert.equal(await page.getByRole("group", { name: "Tasks", exact: true }).locator(".dodd-row").count(), n));
const line = (page) => page.locator(".topbar p");
const loose = (page) => line(page).getByRole("link", { name: "6 tasks without a project" });
/** With focus on the link in the line, no box around it cuts its ring. With the key: after a click, focus set by a script draws none. */
const expectRing = async (page, at) => {
  await loose(page).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.ok(await loose(page).evaluate((a) => a === document.activeElement), `${at}: Tab leads to the link`);
  const ring = await loose(page).evaluate((a) => {
    const css = getComputedStyle(a);
    const out = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
    const r = a.getBoundingClientRect();
    const cut = [];
    for (let box = a.parentElement; box; box = box.parentElement) {
      if (box !== document.documentElement && getComputedStyle(box).overflow === "visible") continue;
      const b = box.getBoundingClientRect();
      const [left, top] = [b.left + box.clientLeft, b.top + box.clientTop];
      const over = Math.max(left - (r.left - out), top - (r.top - out), r.right + out - (left + box.clientWidth), r.bottom + out - (top + box.clientHeight));
      if (over > 0.5) cut.push(`${box.tagName}.${box.className} by ${over}px`);
    }
    return { drawn: css.outlineStyle, wide: parseFloat(css.outlineWidth), line: css.textDecorationLine, cut };
  });
  assert.deepEqual(ring, { drawn: "solid", wide: 2, line: "underline", cut: [] }, at);
};

flow("projects.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [10, 12]);
  await eventually(async () => assert.equal(await line(page).innerText(), phone ? "6 tasks without a project" : "12 projects · 3 need attention · 6 tasks without a project"));
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual((await links(page).allTextContents()).slice(0, 5), ["Payments platform", "Invoice tax engine", "Webhook delivery", "Identity service", "Metrics pipeline"]);
  const first = await rows(page).first().innerText();
  let from = 0;
  for (const words of ["ATLAS", "Payments platform", "9 open", "1 overdue", "2 waiting", "min ago", "Needs attention"]) {
    const at = first.indexOf(words, phone ? from : 0);
    assert.ok(at >= 0, `"${words}" in its place in "${first}"`);
    from = at;
  }
  const states = await rows(page).evaluateAll((all) => all.map((row) => /Needs attention|On track|Quiet/.exec(row.textContent)?.[0]));
  assert.deepEqual(states, [...Array(3).fill("Needs attention"), ...Array(3).fill("On track"), ...Array(4).fill("Quiet")]);
  assert.equal(await rows(page).locator("a, button").count(), 10, "one row is one link");
  assert.equal(await page.locator(".dodd-page .dodd-alert").count(), 0);
  await expectAccessible(page);
  if (!phone) await expectKeyboard(page, "[data-list='projects']");

  if (phone) {
    const clean = writeLabels(ws, ["OLD"]);
    try {
      await go(url());
      const label = page.getByRole("link", { name: "Open OLD" });
      await label.waitFor();
      assert.ok((await label.boundingBox()).height >= 44, "the link of a label has the size of a finger");
    } finally {
      clean();
    }
  }
  await go(url("?status=all&sort=name"));
  assert.deepEqual(await expectCount(page), [12, 12]);
  assert.equal((await links(page).allTextContents())[0], "Billing exports");
  await go(url("?q=ledger&status=paused"));
  assert.deepEqual([await expectCount(page), await links(page).allTextContents()], [[1, 12], ["Ledger archive"]]);
  if (phone) {
    // The whole of a finger's size opens it, not only the words.
    const box = await loose(page).boundingBox();
    assert.ok(box.height >= 44, `the link is ${box.height}px high`);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + 4);
  } else await loose(page).click();
  await page.waitForURL("**/tasks?project=none");
  await expectTasks(page, 6);
  // More of them than the first view of Tasks shows.
  const clean = writeLabels(ws, Array(12).fill("OLD"));
  try {
    await go(url());
    await page.getByText("12 tasks use a project label that is not a project: OLD").waitFor();
    await page.getByRole("link", { name: "Open OLD" }).click();
    await page.waitForURL("**/tasks?**project=OLD");
    await expectTasks(page, 12);
  } finally {
    clean();
  }
});

flow("projects.widths", desktop, async ({ page, go }) => {
  const clean = writeLabels(ws, ["OLD", "OLD", "MISC", "a-label-that-somebody-typed-in-full-a-long-time-ago", "2026-01-01-notes"]);
  fs.writeFileSync(manifest(ws, "KITE"), yaml("KITE").replace(/purpose: .*/, `purpose: ${"Self-service for partners, with everything that belongs to it. ".repeat(8).trim()}`));
  try {
    await go(url("?status=all"));
    await page.getByText("5 tasks use project labels that are not projects").waitFor();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const [high, line, all] = await rows(page).filter({ hasText: "Partner portal" }).locator("[data-part='note']").evaluate((e) => [e.clientHeight, parseFloat(getComputedStyle(e).lineHeight), e.scrollHeight]);
      assert.ok(high <= 2 * line + 1 && all > high, `a long description takes two lines at ${width}px: ${[high, line, all]}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    // Three have their link in the alert, and every one has it in the fold.
    await page.locator("summary").filter({ hasText: "4 labels" }).click();
    const fold = page.locator(".dodd-page .dodd-disclosure li");
    assert.deepEqual(await fold.getByRole("link").count(), 4);
    assert.ok((await fold.filter({ hasText: "Open OLD" }).innerText()).includes("2 open tasks"));
    await expectAccessible(page);
    await expectWidths(page);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expectRing(page, `at ${width}px`);
    }
  } finally {
    clean();
    fs.writeFileSync(manifest(ws, "KITE"), yaml("KITE"));
  }
});

// Wider than a phone, and still used with a finger.
flow("projects.touch", { server: "empty", kinds: ["tablet"] }, async ({ page, go }) => {
  const clean = writeLabels(ws, ["OLD", "MISC"]);
  try {
    await go(url());
    for (const link of [loose(page), page.getByRole("link", { name: "Open OLD" })]) {
      const { height } = await link.boundingBox();
      assert.ok(height >= 44, `${await link.innerText()} is ${height}px high`);
    }
    const [left, right] = (await Promise.all(["Open OLD", "Open MISC"].map((name) => page.getByRole("link", { name }).boundingBox()))).sort((a, b) => a.x - b.x);
    assert.ok(right.x - left.x - left.width >= 16, "the links of two labels stand apart");
    await expectRing(page, "on a tablet");
  } finally {
    clean();
  }
});

flow("projects.unreadable", desktop, async ({ page, go }) => {
  const clean = writeLabels(ws, ["OLD", "MISC", "kite"]);
  fs.writeFileSync(manifest(ws, "KITE"), "version: 1\nkey: KITE\nname: [\n");
  const decisions = path.join(ws, ".dodd", "decisions");
  try {
    await go(url());
    assert.deepEqual(await expectCount(page), [9, 11]);
    // A project whose file is broken is one that can't be read, and not an unknown label too.
    await page.getByText("1 project can't be read: KITE").waitFor();
    await page.getByText("2 tasks use project labels that are not projects: MISC, OLD").waitFor();
    await expectAccessible(page);
    await page.getByText("Details").click();
    await page.getByText("content/projects/kite/project.yaml is not a valid project file. 3 open tasks of this project are not counted here.").waitFor();

    fs.writeFileSync(manifest(ws, "KITE"), yaml("KITE"));
    clean();
    fs.renameSync(decisions, `${decisions}-away`);
    fs.writeFileSync(decisions, "");
    await retry(page);
    await page.getByText("Some of this page can't be read: Decisions").waitFor();
    await page.getByText("Check the folder .dodd/decisions, then retry.").waitFor({ state: "attached" });
    assert.deepEqual(await expectCount(page), [10, 12]);
    const first = await rows(page).first().innerText();
    for (const words of ["– waiting", "1 overdue", "Needs attention"]) assert.ok(first.includes(words), `"${words}" in "${first}"`);
    assert.equal(await rows(page).filter({ hasText: "Quiet" }).count(), 0, "nothing is called quiet while the decisions are not known");
    assert.match(await line(page).innerText(), /^12 projects · \d+\+ need attention · 6 tasks without a project$/, "what is known, and that it may be more");
  } finally {
    if (fs.existsSync(`${decisions}-away`)) {
      fs.rmSync(decisions);
      fs.renameSync(`${decisions}-away`, decisions);
    }
  }
  // Two files with one key: none of them can be trusted, so the page says so and keeps what it has.
  const twin = path.join(ws, "content", "projects", "twin", "project.yaml");
  fs.mkdirSync(path.dirname(twin), { recursive: true });
  fs.writeFileSync(twin, yaml("ATLAS"));
  await go(url());
  await page.getByText("Projects can't be read").waitFor();
  await page.getByText("Details").click();
  await page.getByText("content/projects/atlas/project.yaml and content/projects/twin/project.yaml use the same key, ATLAS.").waitFor();
  assert.equal(await page.getByText("No projects yet").count(), 0);
  fs.rmSync(path.dirname(twin), { recursive: true });
  await retry(page);
  assert.deepEqual(await expectCount(page), [10, 12]);
  // The list takes the focus when what had it goes away: no ring is drawn around all of it.
  assert.deepEqual(await page.locator(".dodd-page [data-part='rows']").evaluate((el) => { el.focus(); return [el === document.activeElement, getComputedStyle(el).outlineStyle]; }), [true, "none"]);
});

const dialog = (page) => page.getByRole("dialog", { name: "Add project" });
const field = (page, name) => dialog(page).getByRole("textbox", { name: new RegExp(`^${name}`) });
const wrong = (page) => dialog(page).locator("[aria-invalid='true']");
const press = (page, name) => dialog(page).getByRole("button", { name, exact: true }).press("Enter");
const openDialog = async (page) => {
  await page.locator(".dodd-toolbar").getByRole("button", { name: "Add project" }).click();
  await dialog(page).waitFor();
};

// The button is there before the page is: the dialog opens as soon as the page has come, and not later over a page that was left meanwhile.
flow("projects.add-early", desktop, async ({ page, go }) => {
  const isPage = (u) => u.pathname === "/projects";
  const opener = page.locator(".dodd-toolbar").getByRole("button", { name: "Add project" });
  const early = async () => {
    let answer;
    const gate = new Promise((done) => { answer = done; });
    await page.route(isPage, async (route) => {
      const { rsc, "next-router-prefetch": ahead } = route.request().headers();
      if (rsc && !ahead) await gate;
      await route.continue().catch(() => {});
    });
    await page.getByRole("link", { name: "Projects", exact: true }).first().click();
    await opener.click();
    assert.equal(await dialog(page).count(), 0);
    return async () => { answer(); await page.unroute(isPage); };
  };
  await go(`${dashboard.base}/roadmaps`);
  const arrive = await early();
  await arrive();
  await dialog(page).waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });

  await go(`${dashboard.base}/roadmaps`);
  const late = await early();
  await page.getByRole("link", { name: "Knowledge", exact: true }).first().click();
  await page.waitForURL("**/library");
  await late();
  await page.getByRole("link", { name: "Projects", exact: true }).first().click();
  await page.waitForURL("**/projects");
  await eventually(async () => assert.deepEqual(await expectCount(page), [10, 12]));
  assert.equal(await dialog(page).count(), 0, "a press on a page that was left opens nothing later");
});

// A whole path takes the place of the folder that the list puts into the field, and one that isn't there is asked about.
flow("projects.add-folder", desktop, async ({ page, go }) => {
  const settings = path.join(ws, "content", "tasks", "settings.yaml");
  const far = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-far-"))); // not listed: no repository, and not near the workspace
  const away = path.join(far, "app");
  fs.mkdirSync(away);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(dashboard.base).origin });
  const folder = dialog(page).getByRole("combobox", { name: /^Folder/ });
  const paste = async (text) => {
    await page.evaluate((t) => navigator.clipboard.writeText(t), text);
    await page.keyboard.press("ControlOrMeta+V");
  };
  const prefilled = () => eventually(async () => assert.match(await folder.inputValue(), /[\\/]$/));
  // A click right after the dialog came is taken for the second half of a double click.
  const enter = () => eventually(async () => {
    await folder.click();
    assert.equal(await folder.evaluate((e) => e === document.activeElement), true);
  });
  const again = async () => {
    if (await folder.getAttribute("aria-expanded") === "true") await page.keyboard.press("Escape");
    await field(page, "Description").fill("Something to discard");
    await press(page, "Cancel");
    await press(page, "Discard");
    await dialog(page).waitFor({ state: "detached" });
    await openDialog(page);
    await eventually(async () => assert.equal(await field(page, "Name").evaluate((e) => e === document.activeElement), true));
  };
  try {
    await go(url());
    await openDialog(page);
    // Click, wait for the list, paste.
    await enter();
    await prefilled();
    await paste(away);
    assert.equal(await folder.inputValue(), away);
    await dialog(page).getByText("Only folders near the workspace are listed here. For another one, type or paste its full path.").waitFor();
    await page.keyboard.press("Enter");
    assert.equal(await folder.inputValue(), away);
    // Click and paste before the list has answered.
    await again();
    let answer;
    const gate = new Promise((done) => { answer = done; });
    await page.route("**/api/fs", async (route) => { await gate; await route.continue().catch(() => {}); });
    await enter();
    await paste(away);
    answer();
    await dialog(page).getByText("Only folders near the workspace").waitFor();
    assert.equal(await folder.inputValue(), away);
    await page.unroute("**/api/fs");
    // Tab, paste, Tab.
    await again();
    await field(page, "Description").focus();
    await page.keyboard.press("Tab");
    assert.equal(await folder.evaluate((e) => e === document.activeElement), true);
    await paste(away);
    await page.keyboard.press("Tab");
    assert.equal(await folder.inputValue(), away);
    // By hand.
    await again();
    await enter();
    await prefilled();
    await page.keyboard.type(`${away}-gone`);
    assert.equal(await folder.inputValue(), `${away}-gone`);
    await page.keyboard.press("Tab");
    assert.equal(await folder.inputValue(), `${away}-gone`);
    // A name goes on from the folder that stands there.
    await again();
    await enter();
    await prefilled();
    const start = await folder.inputValue();
    await page.keyboard.type("content");
    assert.equal(await folder.inputValue(), `${start}content`);

    // It isn't there: it asks. No goes back to the field, yes adds it.
    await folder.fill(`${away}-gone`);
    await page.keyboard.press("Enter");
    await field(page, "Name").fill("Far app");
    await press(page, "Add project");
    await dialog(page).getByText("This folder is not there. Add anyway?").waitFor();
    assert.equal(fs.existsSync(settings), false);
    await press(page, "Cancel");
    await eventually(async () => assert.equal(await folder.evaluate((e) => e === document.activeElement), true, "the folder has the focus"));
    await press(page, "Add project");
    await dialog(page).getByRole("button", { name: "Add anyway" }).waitFor();
    if (process.env.DODD_E2E_PICTURE) await page.screenshot({ path: path.join(process.env.DODD_E2E_PICTURE, "folder-question.png") });
    await press(page, "Add anyway");
    await page.waitForURL("**/projects/FA?tab=settings");
    assert.ok(fs.readFileSync(settings, "utf8").includes(`${away}-gone`));
  } finally {
    fs.rmSync(far, { recursive: true, force: true });
    fs.rmSync(settings, { force: true });
  }
});

// The last one here: it writes the task settings, which the others don't have.
flow("projects.add", { server: "empty" }, async ({ page, phone, go }) => {
  const settings = path.join(ws, "content", "tasks", "settings.yaml");
  try {
    await go(url());
    assert.deepEqual(await expectCount(page), [10, 12]);
    await openDialog(page);
    await eventually(async () => assert.equal(await field(page, "Name").evaluate((e) => e === document.activeElement), true, "the name has the focus"));
    await expectAccessible(page);
    await expectNotClipped(page);
    if (phone) await expectTargets(page, { scope: ".dodd-add-project" });

    // What is wrong stands at its field, and the first one has the focus.
    await press(page, "Add project");
    assert.equal(await wrong(page).count(), 2);
    await eventually(async () => assert.equal(await field(page, "Name").evaluate((e) => e === document.activeElement), true));
    await field(page, "Name").fill("Sample ledger");
    assert.equal(await field(page, "Key").inputValue(), "SL");
    assert.equal(await wrong(page).count(), 0, "the suggested key is no mistake any more, either");
    await field(page, "Key").fill("kite");
    assert.equal(await field(page, "Key").inputValue(), "KITE");
    await dialog(page).getByText("Another project has this key.").waitFor();
    await press(page, "Add project");
    await eventually(async () => assert.equal(await field(page, "Key").evaluate((e) => e === document.activeElement), true));
    await field(page, "Key").fill("SLX");
    await field(page, "Description").fill("Half a sentence");

    // Closed, and after a reload, it is all still there. Cancel asks before it throws it away.
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Add project", "the focus is where it came from"));
    await page.reload();
    await settle(page);
    await openDialog(page);
    assert.deepEqual([await field(page, "Name").inputValue(), await field(page, "Key").inputValue(), await field(page, "Description").inputValue()], ["Sample ledger", "SLX", "Half a sentence"]);
    await press(page, "Cancel");
    await press(page, "Keep editing");
    assert.equal(await field(page, "Name").inputValue(), "Sample ledger");

    if (!phone) {
      const folder = dialog(page).getByRole("combobox", { name: /^Folder/ });
      // (what the form asks about it is projects.add-folder)
      await folder.fill(path.join(ws, "not-there"));
      await folder.press("Enter");
      await dialog(page).getByText("This path is not there any more").waitFor();
      const file = path.join(ws, "a-file.txt");
      fs.writeFileSync(file, "made up\n");
      await folder.fill(file);
      await folder.press("Enter");
      await dialog(page).getByText("This is a file. Choose a folder.").waitFor();
      fs.rmSync(file);
      await folder.fill(ws);
      await page.getByRole("option", { name: /^Use “/ }).waitFor();
      // Pressed as soon as the folder stands in the field: what was said about the file no longer counts.
      await page.route("**/api/tasks/projects", (route) => route.abort());
      assert.deepEqual(await folder.evaluate(async (input, to) => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        for (let n = 0; n < 1000 && (input.value !== to || input.getAttribute("aria-expanded") === "true"); n++) await null;
        const focused = document.activeElement === input;
        input.closest("dialog").querySelector("button[type='submit']").click();
        return { value: input.value, focused };
      }, ws), { value: ws, focused: true }, "the field stays, with its focus");
      await dialog(page).getByText("It isn't known whether the project was added. Dodd isn't answering. What you typed is still here.").waitFor();
      assert.equal(await wrong(page).count(), 0, "the folder is not called a file");
      await page.unroute("**/api/tasks/projects");
      await field(page, "Description").fill("Half a sentence, and the rest");
      await dialog(page).getByText("Dodd isn't answering").waitFor({ state: "detached" });
      await eventually(async () => assert.equal(await folder.inputValue(), ws));
      await dialog(page).getByText("This path is not there any more").waitFor({ state: "detached" });
    }

    // No answer, and a name that is taken: the text stays.
    await page.route("**/api/tasks/projects", (route) => route.abort());
    await press(page, "Add project");
    await dialog(page).getByText("It isn't known whether the project was added. Dodd isn't answering. What you typed is still here.").waitFor();
    await page.unroute("**/api/tasks/projects");
    await field(page, "Name").fill("Payments platform");
    await press(page, "Add project");
    await dialog(page).getByText("Payments platform already names the project ATLAS").waitFor();
    assert.equal(fs.existsSync(settings), false, "nothing is written");
    await field(page, "Name").fill("Sample ledger");
    await press(page, "Add project");
    await page.waitForURL("**/projects/SLX?tab=settings");
    await page.getByRole("heading", { name: "Sample ledger" }).waitFor();
    await eventually(() => assert.match(fs.readFileSync(settings, "utf8"), /key: SLX/));
    if (!phone) assert.ok(fs.readFileSync(settings, "utf8").includes("dir:"), "the folder is kept");
    await page.goBack();
    await eventually(async () => assert.deepEqual(await expectCount(page), [11, 13]));
    await openDialog(page);
    assert.equal(await field(page, "Name").inputValue(), "", "the next one starts empty");
    await field(page, "Name").fill("Not this one");
    await field(page, "Name").fill("");
    await press(page, "Cancel");
    await dialog(page).waitFor({ state: "detached" }); // nothing is typed, so nothing is asked
  } finally {
    fs.rmSync(settings, { force: true });
  }
});
