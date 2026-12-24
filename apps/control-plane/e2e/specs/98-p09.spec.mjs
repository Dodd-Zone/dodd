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
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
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
const saved = (words) => eventually(() => assert.match(read(FILE), words));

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

flow("p09", { server: "empty" }, async ({ page, shot }) => {
  fresh();
  await page.goto(url());
  await names(page, "Status").first().waitFor();
  await shoot(page, shot, "settings");
  await button(page, "Remove Blocked").press("Enter").catch(() => {});
  await page.waitForTimeout(500);
  await shoot(page, shot, "status-removed");
  await button(page, "Discard").press("Enter").catch(() => {});
  for (let i = 1; i <= 30; i += 1) put(...trashed(`T-0${200 + i}`, `ATLAS-${200 + i}`, `Deleted task ${i}`));
  await page.goto(url("#trash"));
  await page.reload();
  await names(page, "Status").first().waitFor();
  await page.waitForTimeout(800);
  for (const [width, height] of Object.entries(sizes)) {
    if (page.viewportSize().width < 800 !== Number(width) < 800) continue;
    await page.setViewportSize({ width: Number(width), height });
    await page.locator("#trash").first().scrollIntoViewIfNeeded().catch(() => {});
    await page.evaluate(() => document.querySelector("#trash")?.scrollIntoView());
    await page.waitForTimeout(500);
    await shot(`trash-${width}`);
  }
});
