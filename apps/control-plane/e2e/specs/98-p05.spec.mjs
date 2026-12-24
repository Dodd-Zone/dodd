// The board of Tasks (/tasks?view=board), over a workspace of its own whose files change here. What the Board itself does with keys, pointer
// and finger is spec 34-ui-board; which task stands in which column is scripts/task-board.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { fileOf, writeMany, writeTasks } from "../fixtures/tasks.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused, links } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-tasks-board-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
let numbers;
before(async () => {
  numbers = writeTasks(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/tasks${query}`;
const BOARD = "?view=board";
const file = (key) => fileOf(ws, numbers[key]);
const statusOf = (key) => /^status: "?(\w+)/m.exec(fs.readFileSync(file(key), "utf8"))[1];
const id = (key) => `T-${String(numbers[key]).padStart(4, "0")}`;
const card = (page, key) => page.locator(`[data-part=card][data-card="${id(key)}"]`);
const handle = (page, key) => page.getByRole("button", { name: `Move ${key}`, exact: true });
const columnOf = (page, key) => card(page, key).evaluate((el) => el.closest("[data-part=column]").dataset.column);
const heads = (page) => page.locator(".dodd-board [data-part=head]").evaluateAll((all) => all.map((el) => [...el.children].map((e) => e.textContent).join(" · ")));
/** `steps` columns to the right, or to the left when negative, with the keys. */
async function moveBy(page, key, steps) {
  await handle(page, key).focus();
  await page.keyboard.press("Space");
  for (let i = 0; i < Math.abs(steps); i += 1) await page.keyboard.press(steps > 0 ? "ArrowRight" : "ArrowLeft");
  await page.keyboard.press("Space");
}
const said = (page) => page.locator(".dodd-board > [data-part=spoken]").textContent();
/** Holds every change of a task back until `go()`; `sent` counts them. */
async function holdChanges(page) {
  const waiting = [];
  const state = { sent: 0, go: () => { for (const free of waiting.splice(0)) free(); } };
  await page.route("**/api/tasks/T-*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    state.sent += 1;
    await new Promise((free) => waiting.push(free));
    return route.continue();
  });
  return state;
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

flow("p05", { server: "empty" }, async ({ page, go, shot }) => {
  for (const [name, query] of [["list", ""], ["list-no-match", "?q=retry+failed+nowhere"], ["board", BOARD], ["board-no-match", `${BOARD}&q=retry+failed+nowhere`]]) {
    await go(url(query));
    await shoot(page, shot, name);
  }
  // A text changed elsewhere, with the two choices of the bar.
  await go(url(`?task=${id("ATLAS-154")}`));
  const panel = page.locator(".dodd-panel");
  await panel.getByText("Notes of ATLAS-154").first().waitFor();
  await page.waitForTimeout(700);
  await panel.getByRole("button", { name: "Edit", exact: true }).press("Enter");
  await panel.getByRole("textbox", { name: "Notes", exact: true }).fill("My own words");
  fs.writeFileSync(file("ATLAS-154"), fs.readFileSync(file("ATLAS-154"), "utf8").replace("Notes of ATLAS-154.", "Their words."));
  await panel.getByText("Changed elsewhere").waitFor();
  await shoot(page, shot, "task-conflict");
  fs.writeFileSync(file("ATLAS-154"), fs.readFileSync(file("ATLAS-154"), "utf8").replace("Their words.", "Notes of ATLAS-154."));
});
