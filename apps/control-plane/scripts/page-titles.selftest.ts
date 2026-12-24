// Self-test: every page names itself in the browser tab (lib/page-titles.ts; WCAG 2.4.2).
// Checks:
//   - the 34 addresses that are left of the v0.60 UI sweep (every page, with its views and open records, and a missing
//     page) each get a title of their own, and the layout's template adds " · Dodd";
//   - the titles read as designed: the page first ("Work · Tasks"), an open record leading ("T-0008 · Work · Tasks");
//   - every page file under app/ exports its metadata from lib/page-titles.ts (or only redirects), every fixed
//     address has a PAGE_TITLES entry, and the three not-found pages and the layout carry theirs.
// Run: node --import tsx scripts/page-titles.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { documentTitle, ERROR_TITLES, fullTitle, liveTitle, NOT_FOUND_TITLES, packPageName, PAGE_TITLES, pageMeta, recordMeta, SITE_TITLE, titleQueryOf, TITLE_TEMPLATE } from "../lib/page-titles";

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
  const title = fullTitle(u.pathname, query);
  assert.equal(title, TITLE_TEMPLATE.replace("%s", () => documentTitle(u.pathname, query)), "the suffix is the layout's template");
  return title;
};

// The addresses of the v0.60 sweep (fixture ids only).
const SWEEP = [
  "/", "/?task=T-0008", "/tasks", "/tasks?view=week", "/tasks?view=board", "/tasks?view=list", "/tasks?view=list&task=T-0008",
  "/tasks?task=T-0008", "/tasks/settings", "/projects", "/projects/ATLAS", "/missions", "/missions?mission=2026-12-03-orbit-release-train",
  "/roadmaps", "/roadmaps/2026-q4-orbit-release", "/inbox", "/inbound", "/review", "/review/activation",
  "/review/lessons", "/review/updates", "/library", "/library?item=missions%2F2026-12-03-orbit-release-train%2FREADME.md",
  "/library/lessons", "/library/health", "/sessions",
  "/sessions?id=c1a0de00-0000-4000-8000-000000000004", "/activity", "/system", "/system?tab=versions", "/system?tab=versions&pack=core", "/system?tab=versions&pack=fx-notes-pack",
  "/packs/fx-notes-pack/notes", "/no-such-page",
];

check("the 34 swept addresses each have a title of their own", () => {
  assert.equal(SWEEP.length, 34);
  const titles = SWEEP.map(tab);
  const dupes = titles.filter((t, i) => titles.indexOf(t) !== i);
  assert.deepEqual(dupes, [], "two addresses share a tab title");
  for (const t of titles) assert.ok(t.endsWith(` · ${SITE_TITLE}`) && t !== SITE_TITLE, t);
});

check("a page reads page first, an open record leads", () => {
  assert.equal(tab("/tasks"), "Work · Tasks · Dodd");
  assert.equal(tab("/tasks/settings"), "Work · Task settings · Dodd");
  assert.equal(tab("/library"), "Knowledge · Library · Dodd");
  assert.equal(tab("/review/activation"), "Review · Activation · Dodd");
  assert.equal(tab("/system?tab=versions"), "System · Versions and updates · Dodd");
  assert.equal(tab("/system?tab=versions&pack=fx-notes-pack"), "fx-notes-pack · System · Versions and updates · Dodd");
  assert.equal(tab("/library/health"), "Knowledge · Health · Dodd");
  assert.equal(tab("/library/health?problem=wiki-links"), "Broken wiki-links · Knowledge · Health · Dodd");
  assert.equal(tab("/library/health?problem=constructor"), "constructor · Knowledge · Health · Dodd");
  assert.equal(tab("/tasks?view=week"), "Work · Tasks · Week · Dodd");
  assert.equal(tab("/tasks?task=T-0008"), "T-0008 · Work · Tasks · Dodd");
  assert.equal(tab("/projects/ATLAS"), "ATLAS · Projects · Dodd");
  assert.equal(tab("/packs/fx-notes-pack/notes"), "notes · fx-notes-pack · System · Dodd");
  assert.equal(fullTitle("/packs/fx-notes-pack/notes", {}, { id: "fx-notes-pack/notes", title: packPageName("All notes", "Notes") }), "All notes · Notes · System · Dodd");
  assert.equal(fullTitle("/packs/fx-notes-pack/notes", {}, { id: "other/notes", title: "Other" }), "notes · fx-notes-pack · System · Dodd", "the name of another page");
  assert.match(packPageName("long ".repeat(20), "Notes"), /^.{39}… · Notes$/, "a long name leaves the pack its place");
  assert.equal(tab("/library?item=missions%2Fm1%2FREADME.md"), "m1 · Knowledge · Library · Dodd");
});

check("the redesign's addresses have their titles already", () => {
  for (const [url, title] of [
    ["/tasks/T-0008", "T-0008 · Work · Tasks"],
    ["/missions/2026-12-03-orbit", "2026-12-03-orbit · Work · Missions"],
    ["/library/item/missions/m1/README.md", "m1 · Knowledge · Library"],
    ["/review/lesson/quote-paths", "quote-paths · Review"],
    ["/review?tab=history", "Review · History"],
    ["/review?item=lesson:quote-paths", "quote-paths · Review"],
    ["/system?tab=versions", "System · Versions and updates"],
    ["/system?tab=providers", "System · Providers"],
    ["/system?tab=feedback", "System · Feedback"],
    ["/system?tab=constructor", "System · Jobs"],
    ["/system?job=release-check", "release-check · System · Jobs"],
    ["/sessions?session=codex:01a0aaaa-0000", "Session · Activity · Sessions"],
    ["/sessions?id=01a0aaaa-0000", "Session · Activity · Sessions"],
  ]) assert.equal(tab(url), `${title} · Dodd`, url);
});

check("an item's own page is called by its title once the page has read it", () => {
  const at = "/review/inbound/github/acme%2Fapp/12", named = { id: "inbound:github/acme/app/12", title: "Move the preview" };
  assert.equal(documentTitle(at), "github/acme/app/12 · Review");
  assert.equal(documentTitle(at, {}, named), "Move the preview · Review");
  assert.equal(documentTitle(at, {}, { ...named, id: "inbound:github/acme/app/13" }), "github/acme/app/12 · Review", "another one's name");
});

check("a project is called by its name, and the open tab leads", () => {
  const atlas = { id: "ATLAS", title: "Payments platform" };
  assert.equal(documentTitle("/projects/ATLAS", {}, atlas), "Payments platform · Projects");
  assert.equal(documentTitle("/projects/ATLAS", { tab: "tasks" }, { ...atlas, part: "Tasks" }), "Tasks · Payments platform · Projects");
  assert.equal(documentTitle("/projects/ATLAS", {}, { ...atlas, title: "x".repeat(200), part: "y".repeat(200) }), `${"y".repeat(39)}… · ${"x".repeat(39)}… · Projects`);
});

check("a record of Inbound is not called by its raw id", () => {
  assert.equal(documentTitle("/inbound", { record: "github:acme/app#12" }), "Record · Work · Inbound");
  assert.equal(documentTitle("/inbound", { record: "github:acme/app#12" }, { id: "github:acme/app#12", title: "Record not found" }), "Record not found · Work · Inbound");
});

check("a record's own page brings its title, and the address stands in where there is none", () => {
  assert.deepEqual([
    recordMeta("/missions", "2026-12-03-orbit", "Orbit release"), recordMeta("/library/item", "vault/ledger #1/README.md", "One ledger"),
    recordMeta("/library/item", "vault/ledger #1/README.md"), recordMeta("/tasks", "T-0008"), recordMeta("/tasks", "a/b"),
  ].map((m) => m.title), ["Orbit release · Work · Missions", "One ledger · Knowledge · Library", "ledger #1 · Knowledge · Library", "T-0008 · Work · Tasks", "a/b · Work · Tasks"]);
});

// A review of #440: the browser wrote the id over the title of the server until the record was read.
check("a record's own page keeps the title it came with until the record is read", () => {
  const plan = { id: "2026-plan", title: "Payments 2027" }, task = { id: "T-0008", title: "Retry failed payouts" };
  assert.equal(liveTitle("/missions/2026-plan", {}, [], "2026-plan"), null);
  assert.equal(liveTitle("/missions/2026-plan", { task: "T-0008" }, [task], "2026-plan"), null, "also with a task open over it");
  assert.equal(liveTitle("/missions/2026-plan", {}, [plan], "2026-plan"), "Payments 2027 · Work · Missions · Dodd");
  assert.equal(liveTitle("/tasks/T-0009", {}, [{ id: "T-0009", title: "T-0009" }], "T-0009"), "T-0009 · Work · Tasks · Dodd", "one that isn't there is called by its id");
  assert.equal(liveTitle("/tasks", { task: "T-0008" }, []), "T-0008 · Work · Tasks · Dodd", "a list has no record of its own");
  for (const file of ["app/tasks/[id]/page.tsx", "app/missions/[slug]/page.tsx"]) assert.match(fs.readFileSync(path.join(APP, "..", file), "utf8"), /<RecordTitle own=/, file);
});

check("an unknown address and a bad query get a sane title", () => {
  assert.equal(documentTitle("/no-such-page"), NOT_FOUND_TITLES.page);
  assert.equal(documentTitle("/tasks/", { view: ["week", "board"] }), "Work · Tasks · Week");
  assert.equal(documentTitle("/tasks", { view: "nonsense", task: "  " }), "Work · Tasks");
  assert.equal(documentTitle("/projects/%E0%A4%A"), "%E0%A4%A · Projects"); // a malformed escape does not throw
  assert.deepEqual(pageMeta("/inbox"), { title: "Work · Inbox" });
});

check("a view name from the address cannot reach Object.prototype, and a long name is cut", () => {
  assert.equal(documentTitle("/tasks", { view: "constructor" }), "Work · Tasks");
  assert.equal(documentTitle("/tasks", { view: "__proto__" }), "Work · Tasks");
  const long = "T-" + "9".repeat(200);
  assert.ok(documentTitle("/tasks", { task: long }).length <= 40 + " · Work · Tasks".length, "record cut");
  assert.ok(documentTitle("/projects/" + "x".repeat(200)).length <= 40 + " · Projects".length, "project id cut");
  assert.equal(fullTitle("/tasks", { task: "$&$1" }), "$&$1 · Work · Tasks · Dodd", "no replacement patterns in a record name");
});

check("a repeated key names the first record, as the page opens it", () => {
  const params = new URLSearchParams("task=A&task=B&view=week");
  assert.equal(params.get("task"), "A", "the page opens the first");
  assert.equal(fullTitle("/", titleQueryOf(params)), "A · Overview · Dodd");
  assert.equal(fullTitle("/tasks", titleQueryOf(params)), "A · Work · Tasks · Week · Dodd");
});

check("the open record is called by its title once the page has read it", () => {
  const named = { id: "T-0008", title: "Retry failed payouts" };
  assert.equal(fullTitle("/tasks", { task: "T-0008" }, named), "Retry failed payouts · Work · Tasks · Dodd");
  assert.equal(fullTitle("/tasks", { task: "T-0009" }, named), "T-0009 · Work · Tasks · Dodd", "the title of another record is not used");
  assert.equal(fullTitle("/tasks", {}, named), "Work · Tasks · Dodd");
  assert.equal(fullTitle("/tasks", { task: "T-0008" }, { ...named, title: " Call the bank  about\n the card " }), "Call the bank about the card · Work · Tasks · Dodd", "one space, as the browser has it");
  assert.equal(fullTitle("/tasks", { task: "T-0008" }, { ...named, title: " " }), "T-0008 · Work · Tasks · Dodd");
  assert.equal(fullTitle("/tasks", { task: "T-0008" }, { ...named, title: "🚲".repeat(50) }), `${"🚲".repeat(39)}… · Work · Tasks · Dodd`, "no half sign at the cut");
});

check("a record's own page is called by its title, and by its task's while one is open over it", () => {
  const plan = { id: "2026-plan", title: "Payments 2027" }, task = { id: "T-0008", title: "Retry failed payouts" };
  assert.equal(fullTitle("/roadmaps/2026-plan", {}, plan), "Payments 2027 · Work · Roadmaps · Dodd");
  assert.equal(fullTitle("/roadmaps/2026-plan", {}, { ...plan, id: "other" }), "2026-plan · Work · Roadmaps · Dodd");
  assert.equal(fullTitle("/missions/2026-plan", {}, [plan]), "Payments 2027 · Work · Missions · Dodd");
  assert.equal(fullTitle("/tasks/T-0008", {}, [task]), "Retry failed payouts · Work · Tasks · Dodd");
  for (const known of [[plan, task], [task, plan]]) assert.equal(fullTitle("/roadmaps/2026-plan", { task: "T-0008" }, known), "Retry failed payouts · Payments 2027 · Work · Roadmaps · Dodd");
  assert.equal(fullTitle("/missions/2026-plan", { task: "T-0008" }, plan), "T-0008 · Payments 2027 · Work · Missions · Dodd", "until the task is read");
});

check("a title names a record only while it is open (Overview, Tasks, Missions, Sessions)", () => {
  // The client keeps the title from the live address (RecordTitle), so opening then closing is these two titles.
  for (const [path, param, id] of [["/", "task", "T-0008"], ["/tasks", "task", "T-0008"], ["/missions", "mission", "m1"], ["/sessions", "session", "codex:c1a0de00-0000"]] as const) {
    const open = fullTitle(path, { [param]: id });
    const closed = fullTitle(path, {});
    assert.notEqual(open, closed, path);
    const short = path === "/sessions" ? "Session ·" : id; // a session's number is no name
    assert.ok(open.includes(short), `${path}: ${open}`);
    assert.ok(!closed.includes(short), `${path}: ${closed}`);
  }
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
  assert.ok(pages.length >= 24, `found ${pages.length} pages`);
  const bad: string[] = [];
  for (const f of pages) {
    const src = fs.readFileSync(f, "utf8");
    const route = routeOf(f);
    const redirectOnly = /\bredirect\(/.test(src) && !/PageHeading|<[A-Z]\w+ /.test(src.replace(/redirect\([^)]*\)/g, ""));
    if (redirectOnly) continue;
    if (!/from "@\/lib\/page-titles"/.test(src) || !/\b(page|record)Meta\(/.test(src) || !/export (const metadata|async function generateMetadata)/.test(src)) bad.push(`${route}: no metadata`);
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

check("the pages that open records by shallow routing keep their tab title in step", () => {
  for (const file of ["app/tasks/page.tsx", "app/missions/page.tsx", "app/system/page.tsx", "app/sessions/page.tsx"]) {
    assert.match(fs.readFileSync(path.join(APP, "..", file), "utf8"), /<RecordTitle \/>/, file);
  }
  assert.match(fs.readFileSync(path.join(APP, "missions", "page.tsx"), "utf8"), /pageMeta\("\/missions", await searchParams\)/, "a direct load of /missions?mission=");
  assert.match(fs.readFileSync(path.join(APP, "sessions", "page.tsx"), "utf8"), /pageMeta\("\/sessions", await searchParams\)/, "a direct load of /sessions?session=");
});

check("the error boundaries are titled in the same shape", () => {
  assert.notEqual(ERROR_TITLES.page, ERROR_TITLES.frame);
  assert.match(fs.readFileSync(path.join(APP, "error.tsx"), "utf8"), /ERROR_TITLES\.page/);
  assert.match(fs.readFileSync(path.join(APP, "global-error.tsx"), "utf8"), /ERROR_TITLES\.frame/);
});

check("the layout and the not-found pages carry titles", () => {
  const layout = fs.readFileSync(path.join(APP, "layout.tsx"), "utf8");
  assert.ok(/template: TITLE_TEMPLATE/.test(layout) && /default: SITE_TITLE/.test(layout), "layout title template");
  assert.ok(fs.readFileSync(path.join(APP, "not-found.tsx"), "utf8").includes("title: NOT_FOUND_TITLES.page"), "not-found.tsx");
  // A dynamic page answers its own metadata before its not-found page is read, so it picks the missing-page title itself.
  for (const [file, key] of [["packs/[pack]/[page]/page.tsx", "packPage"], ["roadmaps/[slug]/page.tsx", "roadmap"], ["projects/[key]/page.tsx", "project"]] as const) {
    assert.ok(fs.readFileSync(path.join(APP, file), "utf8").includes(`title: NOT_FOUND_TITLES.${key}`), file);
  }
  assert.equal(new Set(Object.values(NOT_FOUND_TITLES)).size, 4);
});

console.log(`\npage titles selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
