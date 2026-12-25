// The lines over an open report of a project (a newer version, a file that is gone) and what Reload does when nothing can be read:
// components/projects/ProjectDocument.tsx. The line about a newer version and the reader's place in general: spec 42, own tabs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { REPORT, report, writeOwnTabs } from "../fixtures/own-tabs.mjs";
import { writeProjects } from "../fixtures/projects.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-report-lines-")));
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
const tall = "<div style='height:1500px'></div>";
const long = (title) => report(title, `${tall}<h2 id='later'>Further down</h2>${tall}`);
const later = (page) => inside(page).locator("#later");
const top = async (page) => Math.round((await later(page).boundingBox()).y);
const open = async (page, go) => {
  put(REPORT, long("Payments audit 1"));
  await go(`${dashboard.base}/projects/ATLAS?tab=audit`);
  await inside(page).getByRole("heading", { level: 1 }).waitFor();
};
const readFar = async (page) => {
  await later(page).evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(500);
};
/** The frame that is there now; `replaced` waits until another one is. */
const mark = (page) => inside(page).locator("html").evaluate((e) => { e.dataset.before = "yes"; });
const marked = (page) => inside(page).locator("html").getAttribute("data-before");
const reload = (page) => page.getByRole("button", { name: "Reload" }).evaluate((e) => e.click());
const inSight = async (page, locator) => {
  const box = await locator.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height, `in the window, at ${box?.y}`);
};

flow("lines.newer", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  await open(page, go);
  // The fold over the report is opened, and then the reader goes down into it.
  await page.getByText("File", { exact: true }).click();
  await readFar(page);
  const was = await top(page);
  put(REPORT, long("Payments audit 2"));
  const line = page.locator(".dodd-project-document > [data-part='newer']");
  await line.waitFor();
  await page.waitForTimeout(500);
  const now = await top(page);
  assert.ok(Math.abs(now - was) <= 8, `the text is at ${now} and was at ${was}: only the new line is evened out`);
  await inSight(page, line);
  const words = await line.getByText("This report has a newer version.").boundingBox(), button = await line.getByRole("button", { name: "Show it" }).boundingBox();
  assert.ok(button.x >= words.x + words.width - 1, "the button stands beside the words");
  const { height } = await line.boundingBox();
  assert.ok(height <= 100, `and the line is low, not ${height}`);
  // Show it while nobody answers: what is open stays, and is replaced once Dodd is back.
  await mark(page);
  await page.route("**/api/health*", (route) => route.abort());
  await line.getByRole("button", { name: "Show it" }).evaluate((e) => e.click());
  await page.getByText("Dodd isn't answering.", { exact: false }).first().waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await marked(page), "yes", "Show it waits");
  await page.unroute("**/api/health*");
  await eventually(async () => assert.equal(await marked(page), null));
  // And where the file is gone by the time Dodd is back: what is open stays.
  await inside(page).getByRole("heading", { level: 1 }).waitFor();
  put(REPORT, long("Payments audit 3"));
  await line.waitFor();
  await mark(page);
  await page.route("**/api/health*", (route) => route.abort());
  await line.getByRole("button", { name: "Show it" }).evaluate((e) => e.click());
  await page.getByText("Dodd isn't answering.", { exact: false }).first().waitFor();
  fs.rmSync(path.join(ws, REPORT));
  const back = page.waitForResponse((response) => response.url().includes("/api/health"), { timeout: 60_000 });
  await page.unroute("**/api/health*");
  await back; // Show it acts now
  await page.waitForTimeout(2000);
  await page.getByText("Below is the report as it was last read.", { exact: false }).waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await marked(page), "yes", "the report stays");
});

flow("lines.gone", { server: "empty" }, async ({ page, phone, go }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 740 });
  await open(page, go);
  await readFar(page);
  await mark(page);
  fs.rmSync(path.join(ws, REPORT));
  const said = page.getByText("Below is the report as it was last read.", { exact: false });
  await said.waitFor();
  await inSight(page, said);
  const words = await said.boundingBox(), retry = await page.getByRole("button", { name: "Retry" }).boundingBox();
  assert.ok(retry.x >= words.x + words.width - 1, "the button stands beside the words");
  assert.equal(await marked(page), "yes", "the report stays");
  if (!phone) return;
  // The phone is turned: the line breaks into other lines. That is no line that came or went, also when the page is drawn again.
  await page.setViewportSize({ width: 740, height: 360 });
  await page.waitForTimeout(800);
  const turned = await top(page);
  await page.getByRole("button", { name: "Retry" }).evaluate((e) => e.click());
  await page.waitForTimeout(2000);
  const now = await top(page);
  assert.ok(Math.abs(now - turned) <= 8, `the text is at ${now} and was at ${turned} after the turn`);
});

// The page hears of nothing here: it learns of a change only when it is asked to read.
flow("lines.gone-at-reload", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  await page.route("**/api/projects/events*", (route) => route.abort());
  await open(page, go);
  await mark(page);
  fs.rmSync(path.join(ws, REPORT));
  await reload(page);
  await page.getByText("Below is the report as it was last read.", { exact: false }).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await marked(page), "yes", "the report stays");
  put(REPORT, long("Payments audit 2"));
  await page.getByRole("button", { name: "Retry" }).evaluate((e) => e.click());
  await page.getByRole("button", { name: "Show it" }).waitFor();
  assert.equal(await marked(page), "yes", "the next version waits for a press");
});

flow("lines.away", { server: "empty" }, async ({ page, go }) => {
  await open(page, go);
  await mark(page);
  await page.route("**/api/health*", (route) => route.abort());
  await reload(page);
  await page.getByText("Dodd isn't answering.", { exact: false }).first().waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await marked(page), "yes", "the open report stays while nobody answers");
  await page.unroute("**/api/health*");
  await eventually(async () => assert.equal(await marked(page), null));
  await inside(page).getByRole("heading", { level: 1 }).waitFor();
});

// Names a report may give its own things, which in a browser stand for what the kit asks of the document or of a form.
flow("lines.names", { server: "empty" }, async ({ page, go }) => {
  const images = ["body", "title", "readyState", "createElement", "createTextNode", "createTreeWalker", "createDocumentFragment", "getElementsByName", "styleSheets", "addEventListener"];
  const fields = ["parentNode", "replaceChild", "nodeName", "setAttribute", "hasAttribute", "getAttribute", "closest", "getBoundingClientRect"].map((name) => `<input type="hidden" name="${name}">`).join("");
  put(REPORT, report("Names", `${images.map((name) => `<img name="${name}" alt="">`).join("")}
<dodd-tabs><form data-tab="One">${fields}<p>[[/tasks|The tasks]]</p></form><form data-tab="Two">two</form></dodd-tabs>
<form>${fields}<p>[[/missions|The missions]]</p></form>${tall}`));
  await go(`${dashboard.base}/projects/ATLAS?tab=audit`);
  await eventually(async () => assert.equal(await inside(page).locator("a.dk-link").count(), 2));
  assert.equal(await inside(page).locator("form[data-tab]").nth(1).isVisible(), false, "the tabs are built");
  await eventually(async () => assert.ok((await page.locator(".dodd-project-document iframe").boundingBox()).height >= 1500, "as tall as what is in it"));
  await inside(page).locator("a.dk-link", { hasText: "The missions" }).evaluate((e) => e.click()); // a press of Playwright itself trips over these names
  await page.waitForURL(/\/missions$/);
});
