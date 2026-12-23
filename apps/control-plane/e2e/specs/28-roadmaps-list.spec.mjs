// The Roadmaps list on the page kit (what every list does is spec 27), over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { readme, writeRoadmaps } from "../fixtures/roadmaps.mjs";
import { count, expectAccessible, expectCount, expectKeyboard, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-roadmaps-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeRoadmaps(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (query = "") => `${dashboard.base}/roadmaps${query}`;
const search = (page) => page.getByRole("searchbox", { name: "Search roadmaps" });
const rename = (title) => fs.writeFileSync(readme(ws, "Payments 2027"), `---\ntype: roadmap\ntitle: ${title}\n---\n`);

flow("roadmaps.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [11, 14]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  const first = await rows(page).first().innerText();
  for (const words of ["Payments 2027", "23 of 56", "5 streams", "Drifting: 3 steps", "1h ago", "Active"]) assert.ok(first.includes(words), `"${words}" in "${first}"`);
  assert.equal(await rows(page).locator("a, button").count(), 11, "one row is one link");
  await expectAccessible(page);
  if (!phone) await expectKeyboard(page, "[data-list='roadmaps']"); // a roadmap's own page is a `.dodd-page`, too

  await go(url("?status=all"));
  assert.deepEqual(await expectCount(page), [14, 14]);
  await go(url("?q=pilot&status=draft"));
  assert.deepEqual([await expectCount(page), await links(page).allTextContents()], [[1, 14], ["E-invoicing pilot"]]);
});

flow("roadmaps.widths", desktop, async ({ page, go }) => {
  await go(url("?status=all"));
  await expectWidths(page);
});

flow("roadmaps.live", desktop, async ({ page, go }) => {
  const follows = page.waitForResponse((r) => r.url().endsWith("/api/roadmaps/events"));
  await go(url("?status=all"));
  await follows;
  await search(page).pressSequentially("payments");
  await eventually(async () => assert.equal(await count(page), "1 of 14"));
  rename("Payments 2028");
  await page.getByRole("link", { name: "Payments 2028" }).waitFor();
  assert.deepEqual([await search(page).inputValue(), await focused(page), new URL(page.url()).search], ["payments", "Search roadmaps", "?status=all&q=payments"]);

  await search(page).fill("");
  await expectCount(page);
  const top = () => page.locator(".page-container").evaluate((e) => e.scrollTop);
  await page.locator(".page-container").evaluate((e) => { e.scrollTop = 120; });
  await links(page).nth(9).evaluate((e) => e.focus({ preventScroll: true }));
  const was = [await focused(page), await top()];
  assert.equal(was[1], 120);
  rename("Payments 2029");
  await page.getByRole("link", { name: "Payments 2029" }).waitFor();
  assert.deepEqual([await focused(page), await top()], was, "focus and scroll stay");

  // One that can't be read is named, and the others stay.
  const broken = path.join(path.dirname(readme(ws, "Exports v2")), "roadmap.yaml");
  fs.writeFileSync(broken, "title: [\n");
  await page.getByText("1 roadmap can't be read").waitFor();
  assert.deepEqual(await expectCount(page), [13, 13]);
  fs.rmSync(broken);
  rename("Payments 2027");
  await eventually(async () => assert.equal(await count(page), "14 of 14"));
});

// A step with a question leads to Review, and no longer waits once it is answered there.
flow("roadmaps.question", { server: "rw", kinds: ["desktop"] }, async ({ page, go, base }) => {
  const decide = page.getByRole("link", { name: "Decide in Review" });
  await go("/roadmaps/2026-q4-orbit-release");
  await decide.first().click();
  await page.waitForURL("**/review?item=question*");
  const id = new URL(page.url()).searchParams.get("item");
  const bar = page.locator(".dodd-panel").getByRole("group", { name: "Decision" });
  await bar.getByRole("button", { name: "Friday", exact: true }).waitFor();
  await settled(page);
  await bar.getByRole("button", { name: "Friday", exact: true }).click();
  await eventually(async () => assert.equal((await (await fetch(`${base}/api/review/item?${new URLSearchParams({ id })}`)).json()).status, "decided"));
  const asked = page.waitForResponse((r) => r.url().includes("/api/ties?roadmap="));
  await go("/roadmaps/2026-q4-orbit-release");
  await asked;
  assert.equal(await decide.count(), 0, "answered, its step no longer waits");
});
