// The folds of a project's report: what the reader opened or closed stays so in the frame that takes its place, after Reload and after
// "Show it" (lab P21). How the kit names a fold and what the page takes from the frame: packages/view-kit/src/kit.selftest.mjs and
// scripts/project-documents.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { MANIFEST, REPORT, manifestWith, report, writeOwnTabs } from "../fixtures/own-tabs.mjs";
import { writeProjects } from "../fixtures/projects.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-report-folds-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
let dashboard;
before(async () => {
  writeProjects(ws);
  put("dodd.config.yaml", "moduleRoots: []\n");
  writeOwnTabs({ put }, { withApp: false });
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const inside = (page) => page.frameLocator(".dodd-project-document iframe");
const fold = (title, more = "<div style='height:300px'></div>", state = "") => `<details${state}><summary>${title}</summary>${more}</details>`;
const tall = "<div style='height:1500px'></div>";
/** Two folds of one title under two headings, one inside another, one that is open by itself, and a place far below them all. */
const folds = ({ failed = "Failed payouts", method = "Method", end = "as agreed" } = {}) => [
  "<h2>March</h2>", fold("Details"), fold(failed, `<p>Fourteen.</p>${fold("Bank A")}`),
  "<h2>April</h2>", fold("Details"), fold(method, "<p>Counted by hand.</p>", " open"),
  tall, "<h2 id='later'>Further down</h2>", tall, `<p>Signed ${end}.</p>`,
].join("");
const state = (page) => inside(page).locator("details").evaluateAll((all) => all.map((d) => (d.open ? 1 : 0)).join(""));
/** As the reader does it, without the pointer: which press reaches a frame is not what is tried here (spec 42, own.press). */
const press = (page, ...which) => inside(page).locator("summary").evaluateAll((all, which) => which.forEach((n) => all[n].click()), which);
/** The frame that is there now; `replaced` waits until another one is. */
const mark = (page) => inside(page).locator("html").evaluate((e) => { e.dataset.before = "yes"; });
const replaced = async (page, folded) => {
  await eventually(async () => assert.equal(await inside(page).locator("html").getAttribute("data-before"), null));
  await eventually(async () => assert.equal(await state(page), folded));
  await page.waitForTimeout(1500); // the room of the old frame is given up, and the height has settled
  assert.equal(await state(page), folded);
};
const reload = (page) => page.getByRole("button", { name: "Reload" }).evaluate((e) => e.click());
const open = async (page, go) => {
  await go(`${dashboard.base}/projects/ATLAS?tab=audit`);
  await inside(page).getByRole("heading", { level: 1 }).waitFor();
};

flow("folds.kept", { server: "empty" }, async ({ page, go }) => {
  put(REPORT, report("Payments audit 1", folds()));
  await open(page, go);
  assert.equal(await state(page), "00001");
  // March: its Details, the failed payouts and the fold in them are opened, the method is closed.
  await press(page, 0, 1, 2, 4);
  await eventually(async () => assert.equal(await state(page), "11100"));
  const later = () => inside(page).locator("#later");
  await later().evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(500);
  const was = Math.round((await later().boundingBox()).y);
  const stays = async (when) => {
    const now = Math.round((await later().boundingBox()).y);
    assert.ok(Math.abs(now - was) <= 8, `${when}: the place is at ${now} and was at ${was}`);
  };

  await mark(page);
  await reload(page);
  await replaced(page, "11100");
  await stays("after Reload");

  // Another version with other words further down: the folds are found again, and the place with them.
  put(REPORT, report("Payments audit 2", folds({ end: "as before" })));
  await page.getByRole("button", { name: "Show it" }).waitFor();
  await mark(page);
  await page.getByRole("button", { name: "Show it" }).click();
  await replaced(page, "11100");
  await stays("after Show it");

  // A fold that has another title now stays as the report has it, and so does what is in it. The others are kept.
  put(REPORT, report("Payments audit 3", folds({ failed: "Payouts that failed", method: "How it is counted" })));
  await page.getByRole("button", { name: "Show it" }).waitFor();
  await mark(page);
  await page.getByRole("button", { name: "Show it" }).click();
  await replaced(page, "10001");

  // Closed again by the reader, it is not opened by the next frame.
  await press(page, 0);
  await eventually(async () => assert.equal(await state(page), "00001"));
  await page.waitForTimeout(300);
  await mark(page);
  await reload(page);
  await replaced(page, "00001");

  // Another file under the same tab is another report: nothing is carried into it.
  await press(page, 0);
  await eventually(async () => assert.equal(await state(page), "10001"));
  await page.waitForTimeout(300);
  put(REPORT.replace("audit", "audit-2"), report("Payments audit 3", folds({ failed: "Payouts that failed", method: "How it is counted" })));
  put(MANIFEST, manifestWith().replace("reports/payments-audit.html", "reports/payments-audit-2.html"));
  await mark(page);
  await reload(page);
  await replaced(page, "00001");
  put(MANIFEST, manifestWith());

  // Another tab of the project and back: the page has forgotten.
  await open(page, go);
  await press(page, 0);
  await eventually(async () => assert.equal(await state(page), "10001"));
  await page.waitForTimeout(300);
  await page.locator(`a[href$="tab=overview"]`).first().click();
  await page.locator(".dodd-project-document").waitFor({ state: "detached" });
  await page.locator(`a[href$="tab=audit"]`).first().click();
  await inside(page).getByRole("heading", { level: 1 }).waitFor();
  await reload(page);
  await page.waitForTimeout(1500);
  assert.equal(await state(page), "00001");
});

// In a browser a field of a form can stand for a property of its form. A report with such names opens, and keeps its folds.
flow("folds.forms", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  const field = (name) => `<input name="${name}">`;
  const forms = `<form title="A">${field("parentElement")}${fold("One")}</form><form title="B">${field("getAttribute")}${fold("Two")}</form>`
    + `<ul><li>Item <form>${field("matches")}</form>${fold("Three")}</li></ul><svg><tr><details><summary>Drawn</summary></details></tr></svg>`;
  put(REPORT, report("Forms", forms));
  await go(`${dashboard.base}/projects/ATLAS?tab=audit`);
  await inside(page).locator("h1").waitFor(); // a search by role trips over these names itself
  await press(page, 0, 1, 2);
  await eventually(async () => assert.match(await state(page), /^111/));
  const left = await state(page);
  await page.waitForTimeout(300);
  await mark(page);
  await reload(page);
  await replaced(page, left);
});

flow("folds.large", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  const many = Array.from({ length: 300 }, (_, i) => fold(`Payout ${i + 1}`, "<p>Sent on the same day.</p>")).join("");
  put(REPORT, report("Every payout", many));
  await open(page, go);
  await inside(page).locator("summary").evaluateAll((all) => all.forEach((s) => s.click()));
  await eventually(async () => assert.equal(await state(page), "1".repeat(300)));
  await page.waitForTimeout(500);
  await mark(page);
  await reload(page);
  // At most 200 are kept; the rest are as the report has them.
  await replaced(page, "1".repeat(200) + "0".repeat(100));
});
