// Case 20, page.reads (T-0312): opening a roadmap or a project only reads; their Refresh buttons
// fetch. It serves its own workspace, so the folder comparison sees no other spec's writes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-page-reads-")));
const ws = path.join(root, "ws");
const offline = path.join(root, "offline");
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
/** Every file of the workspace (content and .dodd state) with its hash. Not .dodd/cache/kept: the
 *  dashboard writes that by itself after its start, not for a page (lib/data/kept.ts). */
const snapshot = () => {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (path.relative(ws, f) !== path.join(".dodd", "cache", "kept")) walk(f);
      } else out.push(`${path.relative(ws, f)} ${createHash("sha256").update(fs.readFileSync(f)).digest("hex").slice(0, 12)}`);
    }
  };
  walk(ws);
  return out.sort();
};

let feedRequests = 0;
let feedStatus = 200;
let feed, dashboard;

before(async () => {
  feed = http.createServer((req, res) => {
    // Only the feed itself counts: anything else probing the port is not the dashboard fetching.
    if (req.url !== "/btc") return void res.writeHead(404).end();
    feedRequests += 1;
    res.writeHead(feedStatus, { "content-type": "application/json" });
    res.end(JSON.stringify({ value: 42, updatedAt: "2026-12-14T08:00:00Z" }));
  });
  await new Promise((resolve) => feed.listen(0, "127.0.0.1", resolve));
  // gh: pull request 1 is open, 2 is merged; while the `offline` file exists every call fails.
  const gh = path.join(root, "gh.mjs");
  put(gh, `import fs from "node:fs";\nif (fs.existsSync(${JSON.stringify(offline)})) process.exit(1);\nconsole.log(JSON.stringify({ state: process.argv[4] === "1" ? "OPEN" : "MERGED", isDraft: false }));\n`);
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\n");
  put(path.join(ws, ".dodd", "machine.yaml"), `version: 1\nproviders:\n  http:\n    btc: { kind: feed, url: "http://127.0.0.1:${feed.address().port}/btc", projects: [DESK, PHON], allowLoopback: true }\n`);
  // One roadmap and one project per viewport: each starts with no cached value.
  for (const [kind, key] of [["desktop", "DESK"], ["phone", "PHON"]]) {
    put(path.join(ws, "content", "roadmaps", `reads-${kind}`, "streams", "a.yaml"), [
      "stream: a", "title: Work", "phases:", '  - id: "1"', "    title: Ship", "    items:",
      `      - { step: "1.1", title: Open change, status: doing, links: ["https://github.com/acme/reads-${kind}/pull/1"] }`,
      `      - { step: "1.2", title: Merged change, status: doing, links: ["https://github.com/acme/reads-${kind}/pull/2"] }`, "",
    ].join("\n"));
    put(path.join(ws, "content", "projects", `reads-${kind}`, "project.yaml"),
      `version: 1\nkey: ${key}\nname: Reads ${kind}\nui:\n  widgets:\n    - { id: btc, label: Price, source: { feed: btc } }\n`);
  }
  const homes = path.join(root, "homes");
  const extra = { DODD_WIDGET: "0", DODD_GH_BIN: gh, CLAUDE_CONFIG_DIR: path.join(homes, "claude"), CODEX_HOME: path.join(homes, "codex"), AGY_HOME: path.join(homes, "agy"), ANTIGRAVITY_HOME: path.join(homes, "agy") };
  for (const dir of [extra.CLAUDE_CONFIG_DIR, extra.CODEX_HOME, extra.AGY_HOME]) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: APP, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra }) });
});

after(() => {
  dashboard?.stop();
  feed?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** Open the page and return the requests it sent that were not GET, after it has had time to send them. */
async function opened(page, go, url) {
  const writes = [];
  const note = (r) => { if (r.method() !== "GET") writes.push(`${r.method()} ${new URL(r.url()).pathname}`); };
  page.on("request", note);
  await go(dashboard.base + url);
  await page.waitForTimeout(1000);
  page.off("request", note);
  return writes;
}
const press = async (page, name) => {
  const [response] = await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), page.getByRole("button", { name }).click()]);
  assert.equal(response.status(), 200);
};
const shows = (page, text) => eventually(async () => assert.match(await page.locator("main").innerText(), text));

flow("page.reads.roadmap", { server: "empty" }, async ({ page, go, kind }) => {
  const url = `/roadmaps/reads-${kind}`;
  await go(`${dashboard.base}/roadmaps`);
  const files = snapshot();
  assert.deepEqual(await opened(page, go, url), [], "opening the roadmap sends only GET");
  assert.deepEqual(snapshot(), files, "opening the roadmap changes no file");
  await shows(page, /Pull request states not checked yet/);

  await press(page, "Refresh pull request states");
  await shows(page, /Pull request states checked just now/);
  await shows(page, /PR #2 merged/);

  const cached = snapshot();
  assert.deepEqual(await opened(page, go, url), [], "a cached roadmap is opened with GET only");
  assert.deepEqual(snapshot(), cached);
  await shows(page, /Pull request states checked just now/);

  fs.writeFileSync(offline, "");
  try {
    await press(page, "Refresh pull request states");
    await eventually(async () => assert.match(await page.getByRole("alert").filter({ hasText: "gh could not check" }).innerText(), /1 of 1 pull requests/));
    await shows(page, /PR #1 open/);
  } finally {
    fs.rmSync(offline);
  }
  // The error above stands there before the page has read itself again. When that reading is cut off, Next leaves the page.
  await eventually(async () => assert.equal(await page.getByRole("button", { name: "Refresh pull request states" }).isEnabled(), true));

  // The dashboard goes away right after its answer: the page stays, and reads the new state once it is back.
  await page.evaluate(() => { globalThis.same = true; });
  await page.route("**/*", (r) => (r.request().method() === "POST" ? r.continue() : r.abort()));
  await press(page, "Refresh pull request states");
  await page.waitForTimeout(1000); // Next would have left the page by then
  assert.equal(await page.evaluate(() => globalThis.same).catch(() => false), true, "the page is still there");
  await shows(page, /Refreshing…/);
  await page.unroute("**/*");
  await shows(page, /Pull request states checked just now/);
  assert.equal(await page.evaluate(() => globalThis.same), true);
});

flow("page.reads.project", { server: "empty" }, async ({ page, go, kind }) => {
  const url = `/projects/${kind === "phone" ? "PHON" : "DESK"}`;
  await go(`${dashboard.base}/projects`);
  const files = snapshot();
  const asked = feedRequests;
  assert.deepEqual(await opened(page, go, url), [], "opening the project sends only GET");
  assert.deepEqual(snapshot(), files, "opening the project changes no file");
  assert.equal(feedRequests, asked, "opening the project asks no feed");
  await shows(page, /No value yet[\s\S]*Not fetched yet/);

  await press(page, "Refresh feed values");
  await shows(page, /42[\s\S]*Feed values fetched just now/);

  const cached = snapshot();
  const after1 = feedRequests;
  assert.deepEqual(await opened(page, go, url), []);
  assert.deepEqual(snapshot(), cached);
  assert.equal(feedRequests, after1, "a cached project page asks no feed");
  await shows(page, /42/);

  feedStatus = 500;
  try {
    await press(page, "Refresh feed values");
    await page.getByRole("alert").getByText("Could not refresh: btc (http-500).").waitFor();
  } finally {
    feedStatus = 200;
  }
  // It fails, and Dodd goes away before the page has been read again: the failure is said all the same, and nothing seems to run.
  const health = "**/api/health?scope=web", feeds = "**/api/projects/*/feeds";
  await page.route(health, (route) => route.abort());
  await page.route(feeds, (route) => route.fulfill({ status: 500, json: {} }));
  await page.getByRole("button", { name: "Refresh feed values" }).click();
  await page.locator(".dodd-toasts").getByText("Dodd isn't answering.").waitFor();
  await page.getByText("Could not refresh the feed values: the dashboard answered with an error (500).").waitFor();
  assert.equal(await page.getByRole("status").filter({ hasText: "Refreshing…" }).count(), 0);
  await page.unroute(health);
  await page.unroute(feeds);
  await page.locator(".dodd-toasts").getByText("Dodd isn't answering.").waitFor({ state: "detached" });
  // Opened again it still says so, and not that there is no value yet.
  const failed = snapshot();
  assert.deepEqual(await opened(page, go, url), []);
  assert.deepEqual(snapshot(), failed);
  await shows(page, /Not all of it can be read[\s\S]*Value unavailable/);
});
