// One task on the page kit, beside the Tasks list and at /tasks/<id>, over a workspace of its own whose files change here. What every record
// does the same (states of reading, address, Back, the leave question) is spec 31; the rules of a change are scripts/task-record.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { AGENTS, commentsFile, fileOf, MINE, writeAround, writeComment, writeTask, writeTasks } from "../fixtures/tasks.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, focused, links, rows } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { expectRecord, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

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

const sizes = { 1920: 1080, 2560: 1440, 390: 844, 360: 800 };
async function shoot(page, shot, name, full = true) {
  for (const [width, height] of Object.entries(sizes)) {
    if (page.viewportSize().width < 800 !== Number(width) < 800) continue;
    await page.setViewportSize({ width: Number(width), height });
    await page.evaluate(() => { document.activeElement?.blur?.(); scrollTo(0, 0); });
    await page.waitForTimeout(700);
    await shot(`${name}-${width}`);
  }
}

flow("p06", { server: "empty" }, async ({ page, go, shot }) => {
  await go(url(`/${MINE}`));
  await panel(page).getByText("Verified the 15m backoff limit").first().waitFor();
  await shoot(page, shot, "page");
  await go(url("?owner=me"));
  await open(page, "ATLAS-154");
  await shoot(page, shot, "panel");
});
