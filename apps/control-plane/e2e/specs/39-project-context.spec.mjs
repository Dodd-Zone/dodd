// The Context tab of a project (frame 0052): its sources and the search in them, one source beside them, the updates and the related projects,
// over a workspace of its own. What is read, for each source damaged, shut and gone, is scripts/project-context-tab.selftest.ts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { fileOf, RETRY } from "../fixtures/project-context.mjs";
import { writeProjects } from "../fixtures/projects.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectHeadings } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-context-")));
const ws = path.join(root, "ws");
const file = path.join(ws, "content", fileOf("retry-policy"));
const desktop = { server: "empty", kinds: ["desktop"] };

let dashboard;
before(async () => {
  writeProjects(ws);
  const made = spawnSync(process.execPath, ["--import", "tsx", path.join(APP, "e2e", "fixtures", "project-context.mjs"), ws], { cwd: APP, encoding: "utf8", windowsHide: true });
  assert.equal(made.status, 0, made.stderr);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: APP, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (more = "") => `${dashboard.base}/projects/ATLAS?tab=context${more}`;
const tab = (page) => page.locator(".dodd-project-context");
const part = (page, name) => tab(page).getByRole("region", { name, exact: true });
const panel = (page) => tab(page).locator(".dodd-panel");
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, " ").trim();
const says = (locator, words) => eventually(async () => assert.match(await text(locator), words));
const query = (page) => new URL(page.url()).searchParams;

flow("context.look", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await says(part(page, "Purpose and summary"), /Payouts, refunds and bank connectors 12 sources: 8 own, 4 shared · readable folders: /);
  await says(part(page, "Sources"), /Shared · 4 Retry policy for payouts Shared .*Own · 8 Bank B timeout notes Own Main/);
  await says(part(page, "Waiting updates"), /Name the bank before a replay/);
  assert.match(await part(page, "Waiting updates").getByRole("link", { name: /Name the bank/ }).getAttribute("href"), /^\/review\?item=update%3AATLAS%2F/);
  assert.equal(await tab(page).getByRole("link", { name: "2 decided updates" }).getAttribute("href"), "/review?tab=history&kind=update&project=ATLAS");
  await says(part(page, "Related projects"), /ORBIT Webhook delivery Sends the payout webhooks.*NOVA Invoice tax engine Adds tax lines to payouts/);
  assert.equal(await part(page, "Related projects").getByRole("link", { name: /Webhook delivery/ }).getAttribute("href"), "/projects/ORBIT?tab=context");
  await says(part(page, "Recent"), /held payout.*Applied/);
  // The arrow of a row that leads away stands at its right end.
  for (const name of ["Waiting updates", "Related projects", "Recent"]) {
    const off = await part(page, name).locator(".dodd-row").evaluateAll((all) => all.map((row) => {
      const arrow = row.querySelector("[data-part='actions'] > svg").getBoundingClientRect(), box = row.getBoundingClientRect();
      return Math.round(box.right - arrow.right);
    }));
    assert.ok(off.length && off.every((px) => px >= 0 && px <= 24), `${name}: ${off} px from the end`);
  }
  if (phone) {
    // Also beside the longest state of an update: that one wraps, and the arrow stays on its line. The made-up one waits without a state, so a decided row says it.
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const at = await part(page, "Recent").locator(".dodd-row").first().evaluate((row) => {
        const status = row.querySelector("[data-part='status']"), words = status.querySelector("[data-part='label']"), was = words.textContent;
        words.textContent = "Interrupted, and the file changed since";
        const [box, state, arrow, time] = [row, status, row.querySelector("[data-part='actions'] > svg"), row.querySelector("time")].map((e) => e.getBoundingClientRect());
        words.textContent = was;
        return { off: Math.round(box.right - arrow.right), beside: arrow.top < state.bottom && arrow.bottom > state.top && arrow.left >= state.right - 1, sameLine: time.top < state.bottom && time.bottom > state.top, inside: state.left >= time.right };
      });
      assert.ok(at.off >= 0 && at.off <= 24 && at.beside && at.sameLine && at.inside, `${width}: ${JSON.stringify(at)}`);
    }
  }
  assert.equal(await page.getByRole("button", { name: /propose/i }).count(), 0, "agents propose, the dashboard doesn't");
  assert.ok(!(await text(tab(page))).includes(root), "no path of this PC");
  await expectNotClipped(page, { scope: "main" });
  if (phone) await expectTargets(page, { scope: ".dodd-project-context", allow: ".dodd-row" });
  await expectAccessible(page);
});

flow("context.search", { server: "empty" }, async ({ page, go }) => {
  await go(url());
  const field = tab(page).getByRole("searchbox", { name: "Search in the sources of ATLAS" });
  await field.fill("retr");
  await field.press("Enter");
  const found = part(page, "Matching evidence");
  await says(found, /3 .*Bank B needs a longer wait before a retry/);
  assert.equal(query(page).get("q"), "retr");
  await found.getByRole("link", { name: "Whole words only" }).click();
  await says(found, /No source holds “retr” as a whole word/);
  assert.equal(await field.inputValue(), "retr");
  await found.getByRole("link", { name: "Parts of words, too" }).click();
  await says(found, /Retry policy for payouts/);
  // Back goes through the searches, and the field with them.
  await page.goBack();
  await says(found, /as a whole word/);
  await field.fill("");
  await found.waitFor({ state: "detached" });
  assert.deepEqual([query(page).get("q"), query(page).get("word"), query(page).get("tab")], [null, null, "context"]);
});

flow("context.typed", desktop, async ({ page, go }) => {
  // Each answer waits until it is let go: what was typed in the meantime stays.
  let letGo = () => {}, held = null;
  await page.route((to) => to.searchParams.has("_rsc"), async (route) => { await held; await route.continue().catch(() => {}); });
  const late = () => { held = new Promise((done) => { letGo = done; }); };
  await go(url("&q=retry"));
  const field = tab(page).getByRole("searchbox", { name: "Search in the sources of ATLAS" }), found = part(page, "Matching evidence");
  await found.waitFor();
  late();
  await field.fill("");
  await field.pressSequentially("ban");
  letGo();
  await found.waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "ban", "the answer to the clearing leaves the next word alone");
  late();
  await field.press("Enter");
  await field.pressSequentially("k b");
  letGo();
  await says(found, /Who to ask at the banks/);
  assert.deepEqual([query(page).get("q"), await field.inputValue()], ["ban", "bank b"]);
  await field.press("Enter");
  await eventually(() => assert.equal(query(page).get("q"), "bank b"));
  await page.goBack();
  await eventually(async () => assert.deepEqual([query(page).get("q"), await field.inputValue()], ["ban", "ban"]));
  await page.goForward();
  await eventually(async () => assert.equal(await field.inputValue(), "bank b"));
});

flow("context.source", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url("&q=retry"));
  const row = part(page, "Matching evidence").getByRole("link", { name: "Retry policy for payouts" });
  await row.click();
  await says(panel(page), /^Shared Retry policy for payouts .*Formatted Raw Source revision .*When to retry/);
  assert.deepEqual([query(page).get("item"), query(page).get("q")], ["retry-policy", "retry"]);
  assert.match(await text(panel(page)), new RegExp(fileOf("retry-policy")));
  await expectNotClipped(page, { scope: ".dodd-project-context .dodd-panel" });
  if (phone) await expectTargets(page, { scope: ".dodd-project-context .dodd-panel" });
  await expectAccessible(page);
  await expectHeadings(page);
  await page.waitForTimeout(600); // a panel refuses presses in its first half second: the second one of a double click isn't meant for it
  await panel(page).getByRole("tab", { name: "Raw" }).click();
  await says(panel(page), /status: agreed/);
  assert.equal(query(page).get("view"), "raw");
  await page.reload();
  await says(panel(page), /status: agreed/);
  await page.waitForTimeout(600);
  await panel(page).getByRole("tab", { name: "Formatted" }).click();
  await panel(page).locator("summary").filter({ hasText: "Source revision" }).press("Enter");
  await says(panel(page), /Why it is here Listed in project-context\.yaml/);
  assert.equal(await panel(page).getByRole("link", { name: "Open in the Library" }).getAttribute("href"), `/library?item=${encodeURIComponent(fileOf("retry-policy"))}`);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  assert.deepEqual([query(page).get("item"), query(page).get("view"), query(page).get("q")], [null, null, "retry"]);
  if (phone) return; // there the source is the page, and covers the tabs

  // A tab takes the entry of the open source: Back leads to the tab before it, without the source.
  await row.click();
  await says(panel(page), /When to retry/);
  await page.getByRole("navigation", { name: /: tabs$/ }).getByRole("link", { name: "Tasks", exact: true }).click();
  await page.waitForURL(/tab=tasks/);
  await page.goBack();
  await eventually(() => assert.deepEqual([query(page).get("tab"), query(page).get("item"), query(page).get("q")], ["context", null, "retry"]));
  await panel(page).waitFor({ state: "detached" });
});

flow("context.trouble", desktop, async ({ page, go }) => {
  await go(url("&item=dead-letters"));
  await says(panel(page), /Waiting updates 1 Name the bank before a replay/);
  await go(url("&item=no-such-source"));
  await says(panel(page), /ATLAS has no such source\. It may have been moved, renamed or taken out of project-context\.yaml/);
  await go(url("&item=retry-policy"));
  await says(panel(page), /When to retry/);
  // Its file goes and comes back: the row and the panel say so, and nothing looks empty.
  fs.rmSync(file);
  try {
    await go(url("&item=retry-policy"));
    await says(panel(page), /This source can't be shown/);
    await says(part(page, "Sources"), /Retry policy for payouts File missing/);
    assert.doesNotMatch(await text(panel(page)), /This document is empty/);
  } finally {
    fs.writeFileSync(file, RETRY);
  }
  // An update that can't be applied any more keeps its row and leaves the number.
  const runbook = path.join(ws, "content", fileOf("dead-letters")), asked = fs.readFileSync(runbook);
  fs.writeFileSync(runbook, "# Written anew since\n");
  try {
    await go(url());
    await says(part(page, "Waiting updates"), /^Waiting updates Name the bank before a replay/);
  } finally {
    fs.writeFileSync(runbook, asked);
  }
  const registry = path.join(ws, "project-context.yaml"), kept = fs.readFileSync(registry);
  fs.writeFileSync(registry, "version: [");
  try {
    await go(url());
    await page.locator("main").getByText("Context can't be read").waitFor();
    await page.locator("main .dodd-alert").filter({ hasText: "Context can't be read" }).getByText("Details").click();
    await page.getByText(/project-context\.yaml can't be opened, is damaged/).waitFor();
    assert.equal(await page.getByText(/has no sources yet/).count(), 0);
  } finally {
    fs.writeFileSync(registry, kept);
  }
});
