// A project's own page that Dodd makes anew: Refresh, a run that fails, the approval of its script and the choice in Settings, over a
// workspace whose files change here. What may run and what a failed run leaves: packages/project-context/src/page-renew.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { approveCurrentGroups, approveGroup, pageKey, pendingGroups } from "@dodd/activation";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-page-renewal-")));
const ws = path.join(root, "ws"), PAGE = "content/projects/atlas/reports/weekly.html", GROUP = pageKey("ATLAS", "weekly");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const html = (words) => `<!doctype html><html><head><title>Weekly</title></head><body><h1>${words}</h1></body></html>`;
// What it does stands in a file that it reads, so a test changes that and needs no new approval.
const SCRIPT = `import fs from "node:fs";
const { words, fail, wait } = JSON.parse(fs.readFileSync("ops/pages/data.json", "utf8"));
await new Promise((done) => setTimeout(done, wait));
if (fail) { fs.writeFileSync("${PAGE}", "<html>half"); console.error(fail); process.exit(3); }
fs.writeFileSync("${PAGE}", ${JSON.stringify(html("WORDS"))}.replace("WORDS", words));
`;
const data = (more) => put("ops/pages/data.json", JSON.stringify({ words: "Made anew", wait: 700, ...more }));
const approve = () => {
  const { current, approved } = pendingGroups(ws).groups.find((g) => g.group === GROUP);
  approveGroup(ws, { group: GROUP, expectedCurrentDigest: current.digest, expectedApprovedDigest: approved?.effectiveDigest ?? null });
};
/** Each viewport starts with the same page, an approved script and no run behind it. */
function start() {
  put(PAGE, html("As it was"));
  put("ops/pages/build.mjs", SCRIPT);
  data({});
  fs.rmSync(path.join(ws, ".dodd", "pages"), { recursive: true, force: true });
  fs.rmSync(path.join(ws, ".dodd", "machine.yaml"), { force: true });
  if (pendingGroups(ws).groups.some((g) => g.group === GROUP)) approve();
}

let dashboard;
before(async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\nui:\n  nav:\n    - { id: weekly, label: Weekly, path: reports/weekly.html, renew: { run: ops/pages/build.mjs } }\n    - { id: plain, label: Plain, path: reports/plain.html }\n");
  put("content/projects/atlas/reports/plain.html", html("Plain"));
  put(".dodd/x", "");
  approveCurrentGroups(ws, { expected: {} });
  start();
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (tab) => `${dashboard.base}/projects/ATLAS?tab=${tab}`;
const over = (page) => page.getByRole("region", { name: "Renewing this page" });
const refresh = (page) => over(page).getByRole("button", { name: "Refresh", exact: true });
const inside = (page, words) => page.frameLocator(".dodd-project-document > [data-ready] > iframe").getByRole("heading", { name: words });
const choice = (page) => page.getByRole("combobox", { name: "Renew Weekly" });
/** The focus stays on the control while its list is open, so a key that is meant for an option would choose the one from before. */
const choose = async (page, name) => {
  await choice(page).press("Enter");
  await page.getByRole("option", { name, exact: true }).click();
};
const narrow = (page) => page.setViewportSize({ width: 360, height: 780 });

flow("project-page.renew", { server: "empty" }, async ({ page, phone, go, shot }) => {
  start();
  if (phone) await narrow(page);
  await go(url("weekly"));
  await inside(page, "As it was").waitFor();
  await over(page).getByText("Not renewed yet").waitFor();
  assert.equal(await page.getByRole("button", { name: "Reload", exact: true }).count(), 0, "one button, not two that sound the same");
  await page.evaluate(() => { window.sameDocument = true; });

  await refresh(page).focus();
  await page.keyboard.press("Enter");
  await over(page).getByRole("button", { name: "Renewing…" }).waitFor();
  await inside(page, "Made anew").waitFor();
  await over(page).getByText(/^Renewed/).first().waitFor();
  assert.equal(await page.evaluate(() => window.sameDocument), true, "the tab was not loaded again");
  await eventually(async () => assert.match(await focused(page), /Refresh/));
  await shot("renewed");
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: ".dodd-page-renewal" });

  // It fails: the page stays, one sentence says why, and the script's own words are behind it.
  data({ fail: "The source <b>gave</b> no data" });
  await refresh(page).press("Enter");
  await over(page).getByText("The page wasn't renewed. The script failed (exit code 3).").waitFor();
  await inside(page, "Made anew").waitFor();
  assert.equal(fs.readFileSync(path.join(ws, PAGE), "utf8"), html("Made anew"));
  const printed = over(page).locator("summary").filter({ hasText: "What the script printed" });
  assert.equal(await over(page).getByText("The source <b>gave</b> no data").isVisible(), false, "the sentence says what went wrong; the output can be long");
  await printed.press("Enter");
  await over(page).getByText("The source <b>gave</b> no data").waitFor();
  await shot("failed");
  await expectNotClipped(page);
  await expectAccessible(page);

  // The next good run takes the line away.
  data({ words: "Good again" });
  await refresh(page).press("Enter");
  await inside(page, "Good again").waitFor();
  await over(page).getByText("The page wasn't renewed.").waitFor({ state: "detached" });

  await go(url("plain"));
  await inside(page, "Plain").waitFor();
  assert.equal(await over(page).count(), 0, "a page without a script says nothing of it");
  await page.getByRole("button", { name: "Reload", exact: true }).waitFor();
});

flow("project-page.renew-approval", { server: "empty" }, async ({ page, phone, go, shot }) => {
  start();
  if (phone) await narrow(page);
  fs.appendFileSync(path.join(ws, "ops/pages/build.mjs"), "// another version\n");
  await go(url("weekly"));
  await over(page).getByText("The script of this page was changed. It doesn't run until you approve it again.").waitFor();
  assert.equal(await refresh(page).count(), 0);
  await inside(page, "As it was").waitFor();
  await shot("waits");
  await expectNotClipped(page);
  await expectAccessible(page);
  await over(page).getByRole("link", { name: "Review" }).press("Enter");
  await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("item") === `activation:${GROUP}`);
  await page.getByText("ops/pages/build.mjs").first().waitFor();
  approve();
  await go(url("weekly"));
  await refresh(page).waitFor();
});

flow("project-page.renew-setting", { server: "empty" }, async ({ page, phone, go, shot }) => {
  start();
  if (phone) await narrow(page);
  await go(url("weekly"));
  await over(page).getByRole("link", { name: "Change when" }).press("Enter");
  await page.waitForURL((u) => u.searchParams.get("tab") === "settings");
  await choice(page).waitFor();
  assert.equal(await page.getByRole("combobox", { name: "Renew Plain" }).count(), 0);
  await choose(page, "Every … minutes");
  const minutes = page.getByRole("textbox", { name: "Minutes between two renewals of Weekly" });
  await minutes.fill("3");
  await minutes.press("Enter");
  const wrong = page.locator("#pj-pages .dodd-alert").filter({ hasText: "The minutes are a whole number from 5 to 10080." });
  await wrong.waitFor();
  assert.equal(fs.existsSync(path.join(ws, ".dodd/machine.yaml")), false);
  await minutes.fill("30");
  await page.locator("#pj-pages").getByRole("button", { name: "Save" }).press("Enter");
  await eventually(() => assert.match(fs.readFileSync(path.join(ws, ".dodd/machine.yaml"), "utf8"), /weekly: 30/));
  await eventually(async () => assert.equal(await wrong.count(), 0));
  await shot("minutes");
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "#pj-pages" });
  await go(url("weekly"));
  await over(page).getByText("every 30 minutes").waitFor();
  await refresh(page).waitFor();
  await go(url("settings"));
  await choose(page, "Never");
  await eventually(() => assert.match(fs.readFileSync(path.join(ws, ".dodd/machine.yaml"), "utf8"), /weekly: never/));
  await eventually(async () => assert.match(await choice(page).innerText(), /Never/));
  await shot("setting");
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "#pj-pages" });

  await go(url("weekly"));
  await over(page).getByText("set to never").waitFor();
  assert.equal(await refresh(page).count(), 0);
});
