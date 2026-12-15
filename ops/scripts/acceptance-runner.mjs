#!/usr/bin/env node
// Dashboard acceptance runner (v0.51 package J, slice J1a). Opt-in: it is not a CI job.
// Builds the control plane into its own dist folder, serves it over a synthetic
// workspace on a free loopback port (never 38472-38475), and drives a headless
// Chrome or Edge over a list of routes. Per route and viewport it checks:
//   - axe: no serious or critical finding (axe-core, dark theme: the only theme);
//   - overflow: document scrollWidth <= viewport width at 390x844, 1024x768, 1440x900;
//   - screenshots: full-page PNGs in a temp folder, for PR evidence.
// On the dialog routes it also checks a basic dialog (the top bar's search palette):
// focus moves inside, Tab and Shift+Tab stay inside in DOM order, Escape closes,
// and focus returns to the opener.
//
//   node ops/scripts/acceptance-runner.mjs [--routes /,/tasks | --routes-file routes.json]
//     [--dialog-routes /missions] [--out <dir>] [--browser <exe>] [--skip-build] [--keep] [--no-fail]
//   node ops/scripts/acceptance-runner.mjs --selftest-browser   (the checks against fixture pages; no server)
//
// --routes-file is a JSON array of paths. Findings print as a table and go to
// <out>/report.json and <out>/summary.md; the exit code is 1 on any finding unless
// --no-fail. It never opens the owner's browser (DODD_NO_BROWSER=1) and removes its
// build and workspace afterwards (--keep leaves both). docs/dashboard.md, "Acceptance runner".

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { buildDashboard, dashboardEnv, freePort, launchBrowser, startDashboard, waitForHealth } from "./lib/dashboard-harness.mjs";

// The build-and-serve harness moved to lib/dashboard-harness.mjs (the end-to-end suite shares it).
export { freePort, launchBrowser, waitForHealth };

export const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
];
export const DEFAULT_ROUTES = [
  "/", "/tasks", "/tasks/settings", "/missions", "/missions/investigations", "/roadmaps", "/inbound", "/review",
  "/library", "/library/lessons", "/library/proposals", "/library/next", "/library/knowledge", "/library/health",
  "/library/project-context", "/review/updates", "/review/lessons", "/sessions", "/system", "/status", "/does-not-exist",
];
const OPENER = ".tb-search";
const BLOCKING = new Set(["serious", "critical"]);

export const parseRoutes = (text) => text.split(",").map((r) => r.trim()).filter(Boolean).map((r) => (r.startsWith("/") ? r : `/${r}`));
export const routeSlug = (route) => (route === "/" ? "home" : route.replace(/^\/|\/$/g, "").replace(/[^A-Za-z0-9]+/g, "-"));
export const overflows = (m, viewport) => m.scrollWidth > viewport.width;
export const blocking = (violations) => violations.filter((v) => BLOCKING.has(v.impact));

/** What the dialog must do, from what the page reported (pure, so the self-test can drive it). */
export function dialogProblems(r) {
  const out = [];
  if (!r.opened) return ["the dialog did not open"];
  if (!r.focusInside) out.push("focus did not move into the dialog");
  if (r.escaped.length) out.push(`Tab left the dialog on step(s) ${r.escaped.join(", ")}`);
  if (r.orderMismatch.length) out.push(`Tab order differs from DOM order at ${r.orderMismatch.join(", ")}`);
  if (!r.closed) out.push("Escape did not close the dialog");
  else if (!r.focusReturned) out.push(`focus did not return to the opener (it is on ${r.activeAfter})`);
  return out;
}

/** The markdown a PR pastes: one row per route, blocking axe rules and overflow widths. */
export function summarize(results) {
  const rows = results.map((r) => {
    const rules = [...new Set(r.checks.flatMap((c) => c.axe.map((v) => `${v.id} (${v.impact})`)))];
    const wide = r.checks.filter((c) => c.overflow).map((c) => `${c.viewport.width}: ${c.overflow.scrollWidth}`);
    const dialog = r.dialogs.flatMap((d) => d.problems.map((p) => `${d.viewport.width}: ${p}`));
    return `| \`${r.route}\` | ${r.status} | ${rules.join("; ") || "-"} | ${wide.join("; ") || "-"} | ${dialog.join("; ") || "-"} |`;
  });
  return ["| Route | HTTP | Serious/critical axe rules | Overflow (scrollWidth) | Dialog |", "| --- | ---: | --- | --- | --- |", ...rows].join("\n");
}

/** A small disposable workspace: a few tasks, a mission and inbox notes, so pages render content, not only empty states. */
export function syntheticWorkspace(root) {
  const put = (rel, text) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  const now = "2026-12-01T10:00:00.000Z";
  put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Acceptance Owner\n");
  for (const d of ["content/inbox", "content/vault/lessons", "content/meta"]) fs.mkdirSync(path.join(root, d), { recursive: true });
  [["todo", "p1"], ["in-progress", "p2"], ["done", "p3"]].forEach(([status, priority], i) =>
    put(`content/tasks/T-000${i + 1}-sample-${status}.md`, `---\nid: T-000${i + 1}\ntitle: Sample ${status} task\nstatus: ${status}\nowner: me\npriority: ${priority}\ncreated: ${now}\nupdated: ${now}\n---\nA task with a body.\n`));
  put("content/missions/2026-12-01-sample-mission/README.md", "---\ntype: mission\nschema_version: 1\nstatus: active\ncreated: \"2026-12-01\"\npriority: P1\ntags: []\n---\n\n# Mission: Sample mission\n\n## Objective\n\nShow a mission on the page.\n");
  put("content/inbox/2026-12-01-first-note.md", `---\ntitle: First note\ntype: inbox\ncaptured: ${now}\n---\n\nA captured thought.\n`);
  put("content/inbox/2026-12-02-second-note.md", `---\ntitle: Second note\ntype: inbox\ncaptured: ${now}\n---\n\nAnother captured thought.\n`);
}

/** Overflow and axe for the page as loaded: blocking findings, plus the count of every impact (proof axe ran). */
export async function auditPage(page, viewport, axeSource) {
  const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth }));
  await page.evaluate(axeSource);
  const found = await page.evaluate(async () => {
    const r = await window.axe.run(document);
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, target: v.nodes[0]?.target.join(" ") ?? "" }));
  });
  const counts = {};
  for (const v of found) counts[v.impact] = (counts[v.impact] ?? 0) + 1;
  return { overflow: overflows(m, viewport) ? m : null, axe: blocking(found), axeCounts: counts };
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Open the palette from its button, walk Tab a full lap and Shift+Tab, close it, and see where focus went. */
export async function checkDialog(page) {
  const opener = page.locator(OPENER).first();
  if (!(await opener.isVisible().catch(() => false))) return { problems: [`no visible opener (${OPENER}) on this route`] };
  await opener.focus();
  await opener.press("Enter");
  const dialog = page.locator('[aria-modal="true"]').first();
  const opened = await dialog.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
  if (!opened) return { problems: dialogProblems({ opened }) };
  // Whether focus is in the dialog (its container counts), and its place among the visible focusable
  // elements in DOM order (-1: on none of them, for example on the container itself).
  const place = () => page.evaluate((sel) => {
    const d = document.querySelector('[aria-modal="true"]');
    const items = [...d.querySelectorAll(sel)].filter((n) => n.offsetParent !== null);
    return { inside: d.contains(document.activeElement), at: items.indexOf(document.activeElement), n: items.length };
  }, FOCUSABLE);
  const start = await place();
  const focusInside = start.inside;
  const escaped = [];
  const orderMismatch = [];
  for (let i = 1; i <= start.n && focusInside; i++) {
    await page.keyboard.press("Tab");
    const p = await place();
    if (!p.inside) escaped.push(i);
    else if (p.at !== (start.at + i) % start.n) orderMismatch.push(`step ${i}: ${p.at}, expected ${(start.at + i) % start.n}`);
  }
  await page.keyboard.press("Shift+Tab");
  if (!(await place()).inside) escaped.push("Shift+Tab");
  await page.keyboard.press("Escape");
  const closed = await dialog.waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false);
  // The hook returns focus after the dialog unmounts (a zero-delay timer), so give it a moment.
  const focusReturned = await page.waitForFunction((sel) => document.activeElement?.matches(sel), OPENER, { timeout: 1500 }).then(() => true, () => false);
  const activeAfter = await page.evaluate(() => document.activeElement?.tagName.toLowerCase() ?? "none");
  const r = { opened, focusInside, escaped, orderMismatch, closed, focusReturned, activeAfter };
  return { ...r, problems: dialogProblems(r) };
}

// Fixture pages for --selftest-browser: each one breaks (or keeps) exactly one rule the runner checks.
const dialogPage = ({ trap = true, restore = true, escape = true, container = false } = {}) => `<!doctype html><html lang="en"><title>t</title><main>
<button class="tb-search" id="o">Open</button><button>after</button>
<div id="d" hidden role="dialog" aria-modal="true" aria-label="d"${container ? ' tabindex="-1"' : ""}><input aria-label="a"><button>b</button></div></main>
<script>const d = document.getElementById("d"), o = document.getElementById("o");
o.onclick = () => { d.hidden = false; (${container} ? d : d.querySelector("input")).focus(); };
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && ${escape}) { d.hidden = true; if (${restore}) o.focus(); }
  if (e.key !== "Tab" || !${trap}) return;
  const f = [...d.querySelectorAll("input,button")], a = document.activeElement, i = f.indexOf(a);
  if (!d.contains(a) || (!e.shiftKey && i === f.length - 1) || (e.shiftKey && i <= 0)) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
});</script>`;
const FIXTURES = [
  { name: "clean page", html: dialogPage(), axe: [], overflow: false, dialog: [] },
  { name: "dialog that focuses its own container", html: dialogPage({ container: true }), axe: [], overflow: false, dialog: [] },
  { name: "overflow", html: `<!doctype html><html lang="en"><title>t</title><main><div style="width:900px">wide</div></main>`, axe: [], overflow: true, dialog: null },
  { name: "unnamed button and image without alt", html: `<!doctype html><html lang="en"><title>t</title><main><button></button><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></main>`, axe: ["button-name", "image-alt"], overflow: false, dialog: null },
  { name: "no focus trap", html: dialogPage({ trap: false }), axe: [], overflow: false, dialog: ["Tab left the dialog"] },
  { name: "no focus restore", html: dialogPage({ restore: false }), axe: [], overflow: false, dialog: ["did not return to the opener"] },
  { name: "Escape does not close", html: dialogPage({ escape: false }), axe: [], overflow: false, dialog: ["Escape did not close"] },
];

/** Runs the exported checks against FIXTURES with setContent: proof that each check can fail and that a clean page passes. */
async function selftestBrowser(playwright, axeSource, explicitBrowser) {
  const browser = await launchBrowser(playwright, explicitBrowser);
  const failures = [];
  try {
    for (const fx of FIXTURES) {
      const viewport = VIEWPORTS[0];
      const page = await (await browser.newContext({ viewport })).newPage();
      await page.setContent(fx.html);
      const a = await auditPage(page, viewport, axeSource);
      const ids = a.axe.map((v) => v.id).sort();
      const problems = fx.dialog ? (await checkDialog(page)).problems : [];
      const bad = [
        !!a.overflow !== fx.overflow && `overflow ${!!a.overflow}, expected ${fx.overflow}`,
        ids.join() !== fx.axe.join() && `axe [${ids}], expected [${fx.axe}]`,
        (fx.dialog ?? []).length !== problems.length && `dialog problems [${problems}], expected ${fx.dialog.length}`,
        ...(fx.dialog ?? []).filter((m) => !problems.some((p) => p.includes(m))).map((m) => `dialog problem "${m}" not reported`),
      ].filter(Boolean);
      console.log(`${bad.length ? "FAIL" : "ok  "} ${fx.name}${bad.length ? `: ${bad.join("; ")}` : ""}`);
      failures.push(...bad.map((b) => `${fx.name}: ${b}`));
    }
  } finally {
    await browser.close();
  }
  if (failures.length) process.exit(1);
}

async function main() {
  const { values } = parseArgs({
    options: {
      routes: { type: "string" }, "routes-file": { type: "string" }, "dialog-routes": { type: "string", default: "/missions" },
      out: { type: "string" }, browser: { type: "string" }, "skip-build": { type: "boolean", default: false },
      keep: { type: "boolean", default: false }, "no-fail": { type: "boolean", default: false }, "selftest-browser": { type: "boolean", default: false },
    },
  });
  const CORE = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
  const APP = path.join(CORE, "apps", "control-plane");
  const DIST = ".next-acceptance";
  const need = createRequire(path.join(APP, "package.json"));
  let playwright, axeSource;
  try {
    playwright = need("playwright-core");
    axeSource = fs.readFileSync(need.resolve("axe-core/axe.min.js"), "utf8");
  } catch {
    throw new Error("playwright-core and axe-core are control-plane dev dependencies: run `pnpm install` first");
  }
  if (values["selftest-browser"]) return selftestBrowser(playwright, axeSource, values.browser);
  const routes = values.routes ? parseRoutes(values.routes) : values["routes-file"] ? JSON.parse(fs.readFileSync(values["routes-file"], "utf8")) : DEFAULT_ROUTES;
  const dialogRoutes = new Set(parseRoutes(values["dialog-routes"]));
  const out = values.out ? path.resolve(values.out) : fs.mkdtempSync(path.join(os.tmpdir(), "dodd-acceptance-out-"));
  fs.mkdirSync(out, { recursive: true });
  const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-acceptance-")));
  syntheticWorkspace(ws);
  const env = dashboardEnv({ home: ws, dist: DIST });
  const tsconfig = path.join(APP, "tsconfig.json");
  const tsconfigBefore = fs.readFileSync(tsconfig);
  let dashboard = null;
  let browser = null;
  const results = [];
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    dashboard?.stop();
    fs.writeFileSync(tsconfig, tsconfigBefore);
    if (!values.keep) {
      fs.rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      fs.rmSync(path.join(APP, DIST), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  };
  // Ctrl-C or a kill: stop the server tree it started and remove its workspace and build (the browser exits with this process).
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(sig, () => { cleanup(); process.exit(code); });
  try {
    if (!values["skip-build"]) {
      console.log(`acceptance: building into ${DIST}`);
      buildDashboard({ app: APP, env });
    }
    dashboard = await startDashboard({ app: APP, env });
    const base = dashboard.base;
    browser = await launchBrowser(playwright, values.browser);
    for (const route of routes) {
      const result = { route, status: 0, checks: [], dialogs: [] };
      for (const viewport of VIEWPORTS) {
        const context = await browser.newContext({ viewport, colorScheme: "dark" });
        const page = await context.newPage();
        try {
          const res = await page.goto(base + route, { waitUntil: "load", timeout: 60_000 });
          result.status = res?.status() ?? 0;
          await page.waitForTimeout(400);
          result.checks.push({ viewport, ...(await auditPage(page, viewport, axeSource)) });
          await page.screenshot({ path: path.join(out, `${routeSlug(route)}-${viewport.width}x${viewport.height}.png`), fullPage: true });
          if (dialogRoutes.has(route)) result.dialogs.push({ viewport, ...(await checkDialog(page)) });
        } catch (e) {
          result.checks.push({ viewport, overflow: null, axe: [], error: String(e.message).split("\n")[0] });
        } finally {
          await context.close();
        }
      }
      results.push(result);
      const bad = result.checks.some((c) => c.overflow || c.axe.length || c.error) || result.dialogs.some((d) => d.problems.length);
      console.log(`${bad ? "FAIL" : "ok  "} ${route} ${result.status}`);
    }
  } finally {
    await browser?.close().catch(() => {});
    cleanup();
  }
  fs.writeFileSync(path.join(out, "report.json"), JSON.stringify({ viewports: VIEWPORTS, results }, null, 2));
  const table = summarize(results);
  fs.writeFileSync(path.join(out, "summary.md"), `${table}\n`);
  console.log(`\n${table}\n\nacceptance: screenshots, report.json and summary.md are in ${out}`);
  const failed = results.some((r) => r.checks.some((c) => c.overflow || c.axe.length || c.error) || r.dialogs.some((d) => d.problems.length));
  if (failed && !values["no-fail"]) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`acceptance: ${e.message}`);
    process.exit(1);
  });
}
