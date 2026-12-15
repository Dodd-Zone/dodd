// Self-test: every page names itself in the browser tab (lib/page-titles.ts; WCAG 2.4.2).
// Checks:
//   - the 38 addresses the v0.60 UI sweep opened (every page, with its views and open records, and a missing
//     page) each get a title of their own, and the layout's template adds " · Dodd";
//   - the titles read as designed: the page first ("Review · Activation"), an open record leading ("T-0008 · Tasks");
//   - every page file under app/ exports its metadata from lib/page-titles.ts (or only redirects), every fixed
//     address has a PAGE_TITLES entry, and the three not-found pages and the layout carry theirs.
// Run: node --import tsx scripts/page-titles.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { documentTitle, NOT_FOUND_TITLES, PAGE_TITLES, pageMeta, SITE_TITLE, TITLE_TEMPLATE } from "../lib/page-titles";

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};

/** The title a tab shows: the page's, then the layout's template applied. */
const tab = (url: string) => {
  const u = new URL(url, "http://dodd.invalid");
  const query: Record<string, string> = {};
  u.searchParams.forEach((v, k) => (query[k] = v));
  return TITLE_TEMPLATE.replace("%s", documentTitle(u.pathname, query));
};

// The addresses of the v0.60 sweep (fixture ids only).
const SWEEP = [
  "/", "/?task=T-0008", "/tasks", "/tasks?view=week", "/tasks?view=board", "/tasks?view=list", "/tasks?view=list&task=T-0008",
  "/tasks?task=T-0008", "/tasks/settings", "/projects", "/projects/ATLAS", "/missions", "/missions?mission=2026-12-03-orbit-release-train",
  "/missions/investigations", "/roadmaps", "/roadmaps/2026-q4-orbit-release", "/inbox", "/inbound", "/review", "/review/activation",
  "/review/lessons", "/review/updates", "/library", "/library?item=missions%2F2026-12-03-orbit-release-train%2FREADME.md",
  "/library/lessons", "/library/proposals", "/library/next", "/library/project-context", "/library/health", "/sessions",
  "/sessions?id=c1a0de00-0000-4000-8000-000000000004", "/activity", "/system", "/status", "/packs", "/packs/fx-notes-pack",
  "/packs/fx-notes-pack/notes", "/no-such-page",
];

check("the 38 swept addresses each have a title of their own", () => {
  assert.equal(SWEEP.length, 38);
  const titles = SWEEP.map(tab);
  const dupes = titles.filter((t, i) => titles.indexOf(t) !== i);
  assert.deepEqual(dupes, [], "two addresses share a tab title");
  for (const t of titles) assert.ok(t.endsWith(` · ${SITE_TITLE}`) && t !== SITE_TITLE, t);
});

check("a page reads page first, an open record leads", () => {
  assert.equal(tab("/tasks"), "Tasks · Dodd");
  assert.equal(tab("/review/activation"), "Review · Activation · Dodd");
  assert.equal(tab("/status"), "System · Status · Dodd");
  assert.equal(tab("/tasks?view=week"), "Tasks · Week · Dodd");
  assert.equal(tab("/tasks?task=T-0008"), "T-0008 · Tasks · Dodd");
  assert.equal(tab("/projects/ATLAS"), "ATLAS · Projects · Dodd");
  assert.equal(tab("/packs/fx-notes-pack/notes"), "notes · fx-notes-pack · Packs · Dodd");
  assert.equal(tab("/library?item=missions%2Fm1%2FREADME.md"), "m1 · Library · Dodd");
  assert.equal(tab("/sessions/codex"), "Activity · Codex sessions · Dodd");
});

check("an unknown address and a bad query get a sane title", () => {
  assert.equal(documentTitle("/no-such-page"), NOT_FOUND_TITLES.page);
  assert.equal(documentTitle("/tasks/", { view: ["week", "board"] }), "Tasks · Week");
  assert.equal(documentTitle("/tasks", { view: "nonsense", task: "  " }), "Tasks");
  assert.equal(documentTitle("/projects/%E0%A4%A"), "%E0%A4%A · Projects"); // a malformed escape does not throw
  assert.deepEqual(pageMeta("/inbox"), { title: "Inbox" });
});

// ---- the page files

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "api") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
/** "app/(today)/page.tsx" -> "/", "app/packs/[pack]/page.tsx" -> "/packs/[pack]". */
const routeOf = (file: string) => {
  const parts = path.relative(APP, path.dirname(file)).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s));
  return "/" + parts.join("/");
};

check("every page file sets its title from lib/page-titles.ts or only redirects", () => {
  const pages = walk(APP).filter((f) => /[\\/]page\.tsx$/.test(f));
  assert.ok(pages.length >= 30, `found ${pages.length} pages`);
  const bad: string[] = [];
  for (const f of pages) {
    const src = fs.readFileSync(f, "utf8");
    const route = routeOf(f);
    const redirectOnly = /\bredirect\(/.test(src) && !/PageHeading|<[A-Z]\w+ /.test(src.replace(/redirect\([^)]*\)/g, ""));
    if (redirectOnly) continue;
    if (!/from "@\/lib\/page-titles"/.test(src) || !/\bpageMeta\(/.test(src) || !/export (const metadata|async function generateMetadata)/.test(src)) bad.push(`${route}: no metadata`);
    else if (!route.includes("[") && !src.includes(`pageMeta("${route}"`)) bad.push(`${route}: pageMeta is not called with its own address`);
    if (!route.includes("[") && !(route in PAGE_TITLES) && route !== "/") bad.push(`${route}: no PAGE_TITLES entry`);
  }
  assert.deepEqual(bad, []);
});

check("every PAGE_TITLES entry is a page that exists and the titles are distinct", () => {
  const routes = new Set(walk(APP).filter((f) => /[\\/]page\.tsx$/.test(f)).map(routeOf));
  for (const r of Object.keys(PAGE_TITLES)) assert.ok(routes.has(r), `${r} has no page`);
  const values = Object.values(PAGE_TITLES);
  assert.equal(new Set(values).size, values.length);
});

check("the layout and the not-found pages carry titles", () => {
  const layout = fs.readFileSync(path.join(APP, "layout.tsx"), "utf8");
  assert.ok(/template: TITLE_TEMPLATE/.test(layout) && /default: SITE_TITLE/.test(layout), "layout title template");
  assert.ok(fs.readFileSync(path.join(APP, "not-found.tsx"), "utf8").includes("title: NOT_FOUND_TITLES.page"), "not-found.tsx");
  // A dynamic page answers its own metadata before its not-found page is read, so it picks the missing-page title itself.
  for (const [file, key] of [["packs/[pack]/page.tsx", "packPage"], ["packs/[pack]/[page]/page.tsx", "packPage"], ["roadmaps/[slug]/page.tsx", "roadmap"], ["projects/[key]/page.tsx", "page"], ["sessions/[agent]/page.tsx", "page"]] as const) {
    assert.ok(fs.readFileSync(path.join(APP, file), "utf8").includes(`title: NOT_FOUND_TITLES.${key}`), file);
  }
  assert.equal(new Set(Object.values(NOT_FOUND_TITLES)).size, 3);
});

console.log(`\npage titles selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
