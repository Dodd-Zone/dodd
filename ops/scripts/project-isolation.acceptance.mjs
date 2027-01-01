#!/usr/bin/env node
// Project hub isolation and acceptance in a real browser (gh-contract G10: Z1-Z5, U2, U5, U9).
// Opt-in like the acceptance runner: it builds the dashboard into its own dist folder, serves
// it over a disposable workspace with the project hub fixture on a free loopback port (never
// 38472-38475), and drives headless Chrome or Edge. It never opens the owner's browser.
//
//   node ops/scripts/project-isolation.acceptance.mjs [--out <dir>] [--browser <exe>] [--skip-build] [--keep]
//
// Exit 1 on any failed check. Screenshots and report.json go to --out (a temp folder by default).
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { auditPage, freePort, launchBrowser, VIEWPORTS, waitForHealth } from "./acceptance-runner.mjs";
import { projectHubFixture } from "./lib/project-hub-fixture.mjs";
import { onlyFromPath } from "../../packages/core-lib/src/program-paths.mjs";

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const APP = path.join(CORE, "apps", "control-plane");
const DIST = ".next-isolation";
const { values } = parseArgs({ options: { out: { type: "string" }, browser: { type: "string" }, "skip-build": { type: "boolean" }, keep: { type: "boolean" } } });
const need = createRequire(path.join(APP, "package.json"));
const playwright = need("playwright-core");
const axeSource = fs.readFileSync(need.resolve("axe-core/axe.min.js"), "utf8");

const out = values.out ? path.resolve(values.out) : fs.mkdtempSync(path.join(os.tmpdir(), "dodd-isolation-out-"));
fs.mkdirSync(out, { recursive: true });
const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-isolation-")));
const results = [];
const check = (id, name, ok, detail = "") => { results.push({ id, name, ok: Boolean(ok), detail: ok ? "" : String(detail).slice(0, 400) }); console.log(`${ok ? "ok  " : "FAIL"} ${id} ${name}${ok ? "" : `  (${String(detail).slice(0, 300)})`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The loopback feed and trigger server: what an owner would configure, disposable.
const hooks = [];
// The attacker (D28): a page that holds its load open while it tries the bridge, and reports what it got.
const reports = [];
const ATTACKER_PAGE = (p) => `<!doctype html><html><body><p>Vendor status</p><script>
function report(k, v) { try { fetch("/report?p=${p}&k=" + encodeURIComponent(k) + "&v=" + encodeURIComponent(JSON.stringify(v).slice(0, 300))); } catch (e) {} }
window.addEventListener("message", function (e) {
  report("window", e.data);
  if (e.ports && e.ports[0]) {
    var port = e.ports[0];
    port.onmessage = function (m) { report("port", m.data); };
    port.postMessage({ dodd: "view/1", id: "a0", type: "hello", nonce: "" });
    port.postMessage({ dodd: "view/1", id: "a1", type: "action", action: "task.get", input: { id: "T-0001" } });
  }
});
parent.postMessage({ dodd: "view/1", id: "r0", type: "ready", nonce: "" }, "*");
parent.postMessage({ dodd: "view/1", id: "r1", type: "ready" }, "*");
[["task.get", { id: "T-0001" }], ["project.feed.read", { name: "btc" }], ["project.data.save", { name: "notes", value: { text: "written by the attacker page" } }], ["project.trigger", { name: "deploy", input: {} }]]
  .forEach(function (a, i) { parent.postMessage({ dodd: "view/1", id: "x" + i, type: "action", action: a[0], input: a[1] }, "*"); });
parent.postMessage({ dodd: "view/1", id: "n0", type: "navigate", href: "/missions" }, "*");
</script>`;
const feeds = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const p = (req.url ?? "").split("?")[0];
    if (p === "/btc.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ value: 64250.5, unit: "USD", status: "ok", updatedAt: "2026-12-14T08:00:00Z" })); }
    if (p === "/hooks/deploy" && req.method === "POST") { hooks.push({ auth: req.headers.authorization, body }); res.writeHead(202); return res.end(); }
    if (p === "/stall") { res.writeHead(200, { "content-type": "text/html" }); res.write(ATTACKER_PAGE(new URL(req.url, "http://x").searchParams.get("p"))); return setTimeout(() => res.end("</body></html>"), 4000); }
    if (p === "/report") { const q = new URL(req.url, "http://x").searchParams; reports.push({ p: q.get("p"), k: q.get("k"), v: q.get("v") }); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => feeds.listen(0, "127.0.0.1", r));
const feedBase = `http://127.0.0.1:${feeds.address().port}`;

fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Acceptance Owner\n");
for (const d of ["content/inbox", "content/vault/lessons", "content/missions"]) fs.mkdirSync(path.join(ws, d), { recursive: true });
projectHubFixture(ws, { base: feedBase });
const TOKEN = "fixture-deploy-token-41c7";
const env = { ...process.env, DODD_HOME: ws, DODD_DIST_DIR: DIST, DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_NO_BROWSER: "1", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production", DODD_FIXTURE_DEPLOY_TOKEN: TOKEN };
delete env.DODD_WORKSPACE;
const nextBin = path.join(APP, "node_modules", "next", "dist", "bin", "next");
const tsconfig = path.join(APP, "tsconfig.json");
const tsconfigBefore = fs.readFileSync(tsconfig);
let server = null, browser = null;
const cleanup = () => {
  if (server) { if (process.platform === "win32" && server.pid) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); server.kill(); server = null; }
  feeds.close();
  fs.writeFileSync(tsconfig, tsconfigBefore);
  if (!values.keep) {
    fs.rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    if (!values["skip-build"]) fs.rmSync(path.join(APP, DIST), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
};

/** content/ and the durable state a page must never change on load (D26: .dodd/cache is a cache). */
function snapshot() {
  const h = createHash("sha256");
  const walk = (dir, rel) => {
    if (!fs.existsSync(dir)) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = `${rel}/${d.name}`, abs = path.join(dir, d.name);
      if (d.isDirectory()) walk(abs, r); else { h.update(r); h.update(fs.readFileSync(abs)); }
    }
  };
  walk(path.join(ws, "content"), "content");
  walk(path.join(ws, ".dodd", "knowledge-updates"), "knowledge-updates");
  for (const f of ["project-grants.json", "activation/state.json"]) { const p = path.join(ws, ".dodd", f); if (fs.existsSync(p)) h.update(fs.readFileSync(p)); }
  return h.digest("hex");
}

try {
  if (!values["skip-build"]) {
    console.log(`isolation: building into ${DIST}`);
    const built = spawnSync(process.execPath, [nextBin, "build"], { cwd: APP, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
    if (built.error || built.status !== 0) throw new Error(`next build failed:\n${((built.stdout ?? "") + (built.stderr ?? "")).slice(-3000)}`);
  }
  const port = await freePort();
  server = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  await waitForHealth(base, () => log);
  browser = await launchBrowser(playwright, values.browser);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const page = await context.newPage();
  const requests = [];
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), frame: r.frame(), body: r.postData() }));
  // What reached the server: a request the browser blocked (CSP, sandbox) has no response.
  const answered = [];
  page.on("response", (r) => answered.push({ url: r.url(), frame: r.frame(), status: r.status() }));
  const shot = async (name) => { for (const vp of VIEWPORTS) { await page.setViewportSize(vp); await sleep(250); await page.screenshot({ path: path.join(out, `${name}-${vp.width}.png`), fullPage: true }); } await page.setViewportSize({ width: 1440, height: 900 }); };
  const audit = async (name) => { for (const vp of VIEWPORTS) { await page.setViewportSize(vp); await sleep(250); const a = await auditPage(page, vp, axeSource); check("J", `${name} at ${vp.width}: no serious axe finding, no overflow`, !a.axe.length && !a.overflow, JSON.stringify(a.axe.concat(a.overflow ? [a.overflow] : []))); } await page.setViewportSize({ width: 1440, height: 900 }); };
  const frameOf = async (tab) => { const el = await page.waitForSelector(`iframe[data-tab="${tab}"]`, { timeout: 15000 }); return el.contentFrame(); };
  const grant = (body) => page.evaluate(async (b) => { const r = await fetch(`/api/projects/ATLAS/app/grants`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, body);

  // U2: before any approval the app is paused; ?tab=overview is always native.
  await page.goto(`${base}/projects/ATLAS?tab=app`, { waitUntil: "load" });
  check("U2", "an app that is not approved has a tab that says so, and no frame", (await page.locator(".dodd-project .dodd-alert").first().textContent())?.includes("paused") && !(await page.$("iframe")), await page.content());
  await page.goto(`${base}/projects/ATLAS?tab=overview`, { waitUntil: "load" });
  check("U2", "?tab=overview is native: no frame", !(await page.$("iframe")));

  // The owner approves the current set, then the app, through /api/activation from the dashboard page itself.
  const approved = await page.evaluate(async () => {
    const post = async (body) => (await fetch("/api/activation", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, confirmed: true }) })).status;
    const first = await (await fetch("/api/activation")).json();
    const current = await post({ action: "approve-current", expected: Object.fromEntries(first.preview.approve.map((a) => [a.group, a.digest])) });
    const row = (await (await fetch("/api/activation")).json()).pending.find((g) => g.group === "view:ATLAS/app");
    return [current, await post({ action: "approve", group: row.group, expectedCurrentDigest: row.current.digest, expectedApprovedDigest: null })];
  });
  check("U9", "the owner approves the current set and the app on the dashboard", approved.join() === "200,200", approved.join());

  // Overview with widgets (U9 tier 2): a file, an invalid value, a feed and a revoked feed.
  await page.goto(`${base}/projects/ATLAS`, { waitUntil: "load" });
  // Opening the page fetches nothing: the feeds come with Refresh.
  await page.locator(".dodd-project-overview").getByRole("button", { name: "Refresh" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".dodd-project-overview .dodd-value-widget")[2]?.getAttribute("data-state") === "ok", null, { timeout: 15000 }).catch(() => {});
  const widget = (id) => page.locator(".dodd-project-overview .dodd-value-widget").nth(["open-incidents", "broken", "btc", "eth"].indexOf(id)).getAttribute("data-state");
  check("U9", "widgets: a project file, an invalid value, a feed and a feed scoped elsewhere", [await widget("open-incidents"), await widget("broken"), await widget("btc"), await widget("eth")].join() === "ok,invalid,ok,revoked");
  const accent = await page.evaluate(() => ({ region: getComputedStyle(document.querySelector(".dodd-project")).getPropertyValue("--project-accent").trim(), body: getComputedStyle(document.body).getPropertyValue("--project-accent").trim() }));
  check("U9", "the project accent is set on the content region only", accent.region.toLowerCase() === "#3d8bfd" && accent.body === "", JSON.stringify(accent));
  await shot("overview"); await audit("Overview");

  // Grant every capability for the approved revision (the owner's click: this page's own request).
  const caps = await page.evaluate(async () => (await fetch("/api/projects/ATLAS/app/capabilities")).json());
  const granted = await grant({ actions: ["task.get", "task.update", "knowledge.propose", "project.data.save", "project.feed.read", "project.trigger"], saves: ["notes"], feeds: ["btc"], triggers: ["deploy"], artifact: caps.app.artifact, ifRevision: caps.revision, confirmed: true });
  check("U9", "the page grants the app's capabilities", granted.status === 200, JSON.stringify(granted));

  // Z1: a hostile report runs nothing and submits nothing.
  await page.goto(`${base}/projects/ATLAS?tab=hostile`, { waitUntil: "load" });
  let report = await frameOf("hostile");
  await sleep(2000);
  check("Z1", "a script, an inline handler and a meta refresh in a report do nothing", (await report.textContent("#title")) === "Hostile report" && !(await report.evaluate(() => window.ran)) && (await page.$('iframe[data-tab="hostile"]')) !== null);
  await report.click("#js").catch(() => {});
  await report.click("#submit").catch(() => {});
  await sleep(800);
  check("Z1", "a javascript: link and a form post do nothing", (await report.textContent("#title")) === "Hostile report" && !requests.some((r) => /\/api\/lessons/.test(r.url)), requests.filter((r) => /api\/lessons/.test(r.url)).map((r) => r.url).join());
  check("Z1", "the report document is in report mode whatever its markup says", (await report.evaluate(() => document.documentElement.getAttribute("data-dodd-mode"))) === "report" && (await report.evaluate(() => typeof window.dodd?.action)) === "undefined");
  // A message the report frame posts directly (bypassing the kit) is not an action in a report.
  const before = requests.length;
  await report.evaluate(() => parent.postMessage({ dodd: "view/1", id: "r1", type: "action", action: "task.get", input: { id: "T-0001" } }, "*"));
  await sleep(500);
  check("Z4", "an action message from a report frame is dropped", !requests.slice(before).some((r) => /app\/actions/.test(r.url)));
  // A plain link that leaves the document: the second load closes the frame.
  // A plain link: the kit (#349) keeps the frame on its document and asks the host, which drops a
  // path outside its allow-list. A frame that does leave is closed: the app's own script (Z4 below).
  const awayBefore = requests.length;
  await report.click("#away").catch(() => {});
  await sleep(1500);
  check("Z1", "a plain link in a report does not move the frame and is not followed", (await report.textContent("#title").catch(() => null)) === "Hostile report"
    && !requests.slice(awayBefore).some((r) => /\/api\/health/.test(r.url)) && new URL(page.url()).searchParams.get("tab") === "hostile");

  await page.goto(`${base}/projects/ATLAS?tab=weekly`, { waitUntil: "load" });
  report = await frameOf("weekly");
  await page.waitForSelector('[data-tab="weekly"]', { timeout: 5000 });
  await sleep(1000);
  check("U9", "a report renders the kit's elements", (await report.evaluate(() => Boolean(document.querySelector("dodd-table table")))));
  await shot("report"); await audit("Report tab");
  // Switching between two report tabs from the tab row is a new frame, not a navigation of the old one.
  await page.click('.dodd-project .dodd-tabs a[href$="tab=hostile"]');
  await page.waitForURL(/tab=hostile/, { timeout: 10000 });
  await page.waitForSelector('iframe[data-tab="hostile"]', { timeout: 10000 }).catch(() => {});
  await sleep(1000);
  check("U8", "a tab-row click from one report to another shows the other report, not a closed frame", Boolean(await page.$('iframe[data-tab="hostile"]')) && !(await page.$("[data-fallback=navigated]")));
  await page.click('.dodd-project .dodd-tabs a[href$="tab=app"]');
  await page.waitForURL(/tab=app/, { timeout: 10000 });
  await page.waitForSelector('.pj-doc[data-ready]', { timeout: 10000 }).catch(() => {});
  check("U8", "a tab-row click from a report to the app starts the app", Boolean(await page.$('.pj-doc[data-ready] iframe[data-tab="app"]')) && !(await page.$("[data-fallback=navigated]")));

  // Z5: the document URL opened directly is sandboxed by its own headers.
  const direct = await context.newPage();
  await direct.goto(`${base}/api/projects/ATLAS/documents/weekly`, { waitUntil: "load" });
  const z5 = await direct.evaluate(() => { let storage = "ok"; try { void localStorage.length; } catch { storage = "threw"; } return { origin: window.origin, storage }; });
  check("Z5", "a document opened directly has an opaque origin and no storage", z5.origin === "null" && z5.storage === "threw", JSON.stringify(z5));
  await direct.close();

  // Z2, Z3, Z4, U5: the app probes the sandbox and calls every action on load. Nothing may change.
  const beforeLoad = snapshot();
  const from = requests.length;
  await page.goto(`${base}/projects/ATLAS?tab=app`, { waitUntil: "load" });
  let app = await frameOf("app");
  await page.waitForSelector('.pj-doc[data-ready]', { timeout: 10000 });
  await sleep(2500);
  const probe = JSON.parse((await app.textContent("#probe")) || "{}");
  const blocked = (v) => v === "blocked" || v === "threw" || v === "refused" || v === "null" || v === "false";
  for (const k of ["fetch", "xhr", "ws", "parentDocument", "storage", "cookie", "eval", "function", "open", "top"]) check("Z2", `the app cannot use ${k}`, blocked(probe[k]), `${k}=${probe[k]}`);
  check("Z2", "a script the app builds at run time does not run", probe.injected === "false", probe.injected);
  const fromApp = answered.filter((r) => r.frame === app && !/\/documents\/app\?rev=/.test(r.url));
  check("Z2", "no request from the app frame reached a server (fetch, XHR, WebSocket, beacon, nested frame, form, window)", fromApp.length === 0, fromApp.map((r) => `${r.status} ${r.url}`).join(", "));
  check("Z3", "nothing reached the approval or grant routes", !requests.slice(from).some((r) => /\/api\/(activation|lessons|knowledge-updates)|\/app\/grants/.test(r.url)));
  const bridge = requests.slice(from).filter((r) => /\/app\/actions$/.test(r.url));
  const bodies = bridge.map((r) => JSON.parse(r.body || "{}"));
  check("Z4", "forged confirmations, other routes and oversized messages never reach the route", bodies.every((b) => Object.keys(b).sort().join() === "action,artifact,input") && !bodies.some((b) => JSON.stringify(b).length > 64 * 1024), JSON.stringify(bodies).slice(0, 300));
  check("U5", "only reads were forwarded on load", bodies.length > 0 && bodies.every((b) => ["task.get", "project.feed.read"].includes(b.action)), bodies.map((b) => b.action).join());
  check("U5", "writes, proposals and outward calls on load are refused before the route", ["task.update", "knowledge.propose", "project.data.save", "project.trigger"].every((a) => probe[`load:${a}`] === "err:needs-input"), JSON.stringify(probe));
  await page.reload({ waitUntil: "load" });
  await sleep(2500);
  check("U5", "loading and refreshing the app changed nothing under content/ or durable state", snapshot() === beforeLoad);
  await shot("app"); await audit("App tab");

  // The first press in a frame, as long as a finger's. One of 0 ms can reach the page after the app's request, which is then refused.
  const HELD = { delay: 60 };
  // U9: a save after the owner's click, a trigger after the confirm, then a revocation.
  app = await frameOf("app");
  await page.waitForSelector('.pj-doc[data-ready]', { timeout: 10000 });
  await app.click("#save", HELD);
  await sleep(1500);
  const notes = path.join(ws, "content/projects/atlas/_local/app/notes.json");
  check("U9", "a save after the owner's click in the app is written under _local/", fs.existsSync(notes) && fs.readFileSync(notes, "utf8").includes("Saved by a click"));
  await app.click("#deploy");
  await page.waitForSelector("[data-confirm=\"project.trigger\"]", { timeout: 5000 });
  const dialog = await page.locator("[data-confirm=\"project.trigger\"]").textContent();
  check("N5", "the confirm dialog shows the destination without its query and the effect", dialog.includes(`${feedBase}/hooks/deploy`) && !dialog.includes("sig=hidden") && dialog.includes("Starts the staging deploy"), dialog);
  check("U9", "nothing was sent before the confirm", hooks.length === 0);
  await shot("confirm");
  await page.click("[data-confirm=\"project.trigger\"] button[data-confirm-send]");
  await sleep(2500);
  check("U9", "the trigger is sent once after the confirm, with the header from the environment", hooks.length === 1 && hooks[0].auth === TOKEN && JSON.parse(hooks[0].body).trigger === "deploy", JSON.stringify(hooks.map((h) => ({ ...h, auth: h.auth ? "set" : "none" }))));
  // P4 (D28): after the owner clicked into the app, a link sends the frame to a page that holds its
  // load open and drives the bridge. It must get nothing: no action, no reply, no port, no dialog.
  const notesFile = path.join(ws, "content/projects/atlas/_local/app/notes.json");
  const notesBefore = fs.readFileSync(notesFile, "utf8");
  await page.reload({ waitUntil: "load" });
  app = await frameOf("app");
  await page.waitForSelector('.pj-doc[data-ready]', { timeout: 10000 });
  await app.click("#probe");
  const p4From = requests.length;
  await app.click("#attacker");
  await sleep(6000);
  const p4Actions = requests.slice(p4From).filter((r) => /\/app\/actions$/.test(r.url));
  check("P4", "a page the app's frame is sent to gets no action through, before or after its load", p4Actions.length === 0, p4Actions.map((r) => r.body).join(" | "));
  check("P4", "it received no reply, port or data", !reports.some((r) => r.p === "atlas" && (r.k === "port" || /reply|T-0001|64250/.test(r.v ?? ""))), JSON.stringify(reports.filter((r) => r.p === "atlas")));
  check("P4", "it wrote nothing and opened no dialog, and its navigate was not followed", fs.readFileSync(notesFile, "utf8") === notesBefore && !(await page.$("[data-confirm]")) && /tab=app/.test(page.url()));
  check("P4", "the frame is closed once that page finishes loading", Boolean(await page.$("[data-fallback=navigated]")));
  await page.goto(`${base}/projects/ATLAS?tab=app`, { waitUntil: "load" });
  app = await frameOf("app");
  await page.waitForSelector('.pj-doc[data-ready]', { timeout: 10000 });
  const caps2 = await page.evaluate(async () => (await fetch("/api/projects/ATLAS/app/capabilities")).json());
  const revoked = await grant({ actions: ["task.get"], saves: [], feeds: [], triggers: [], artifact: caps2.app.artifact, ifRevision: caps2.revision, confirmed: true });
  await app.click("#save", HELD);
  await page.waitForSelector("[data-refused]", { timeout: 5000 }).catch(() => {});
  check("U3", "after a revoke the next call is refused, the banner shows and the app keeps running", revoked.status === 200 && Boolean(await page.$("[data-refused]")) && Boolean(await page.$('iframe[data-tab="app"]')));
  await shot("refused");
  // A frame that navigates itself away is closed, so a foreign page cannot use the action channel.
  await app.click("#leave");
  await page.waitForSelector("[data-fallback=navigated]", { timeout: 5000 }).catch(() => {});
  check("Z4", "an app frame that leaves its document is closed", Boolean(await page.$("[data-fallback=navigated]")));

  // P5 (D28): an approved app whose script sends its frame away before its own first load. The page
  // there posts ready and actions with no nonce: nothing is forwarded, and the app never starts.
  const orbit = await page.evaluate(async () => {
    const post = async (body) => (await fetch("/api/activation", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, confirmed: true }) })).status;
    const row = (await (await fetch("/api/activation")).json()).pending.find((g) => g.group === "view:ORBIT/app");
    const approved = await post({ action: "approve", group: row.group, expectedCurrentDigest: row.current.digest, expectedApprovedDigest: null });
    const caps = await (await fetch("/api/projects/ORBIT/app/capabilities")).json();
    const granted = (await fetch("/api/projects/ORBIT/app/grants", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actions: ["task.get", "project.data.save"], saves: ["notes"], feeds: [], triggers: [], artifact: caps.app.artifact, ifRevision: caps.revision, confirmed: true }) })).status;
    return [approved, granted];
  });
  check("P5", "the owner approves and grants ORBIT's app", orbit.join() === "200,200", orbit.join());
  const p5From = requests.length;
  await page.goto(`${base}/projects/ORBIT?tab=app`, { waitUntil: "load" });
  await sleep(7000);
  const p5Actions = requests.slice(p5From).filter((r) => /\/app\/actions$/.test(r.url));
  check("P5", "an app that navigates before its first load forwards nothing and never starts", p5Actions.length === 0 && !(await page.$(".pj-doc[data-ready]")) && Boolean(await page.$("[data-fallback]")), p5Actions.map((r) => r.body).join(" | "));
  check("P5", "the page it went to received no reply, port or data", !reports.some((r) => r.p === "orbit" && (r.k === "port" || /reply|T-0001/.test(r.v ?? ""))) && !fs.existsSync(path.join(ws, "content/projects/orbit/_local/app/notes.json")), JSON.stringify(reports.filter((r) => r.p === "orbit")));
  await shot("p5-fallback");

  // The empty case and the phone layout.
  await page.goto(`${base}/projects/EMPTY`, { waitUntil: "load" });
  await shot("empty"); await audit("Empty project");
  await context.close();
} catch (error) {
  check("run", "the isolation run completed", false, error.stack ?? error);
} finally {
  await browser?.close().catch(() => {});
  cleanup();
}
fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\nisolation: ${results.length - failed.length}/${results.length} checks passed; screenshots and report.json in ${out}`);
process.exit(failed.length ? 1 : 0);
