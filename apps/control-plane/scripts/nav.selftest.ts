// Self-test: the navigation (lib/nav.ts; owner decisions D17, D55).
// Checks:
//   - the rail is the destinations Overview, Review, Projects, Work, Knowledge,
//     Activity, System, in that order, with number keys 1-7;
//   - every page it shows has a page file, and one that is not built shows nowhere;
//   - their pages, in tab order: Review = Waiting, History (one address, told apart by ?tab=); Work = Tasks, Missions, Roadmaps,
//     Inbox, Inbound; Knowledge = the Library's sections; Activity = Sessions,
//     Feed; System = Jobs, Versions and updates. Work opens Tasks;
//   - display.pages still hides workspace pages (Work then opens Missions),
//     keeps its order inside a destination, drops retired ids quietly and
//     reports unknown ones; Library and Sessions can't be hidden;
//   - each path lands on its destination and page (/missions/x, /roadmaps/x, /activity, /pulse, /sessions/codex,
//     /library/lessons, /packs/x), the longest match winning; /api/ belongs to none;
//   - a destination's tab paths are tab pages; a page under one is not;
//   - phone tabs are Overview, Review, Capture, Work, More (the frames' order),
//     and Overview, Work, Capture, More for a list with no Review destination; More
//     lists Projects and the pages of Knowledge, Activity and System;
//   - number keys 1-7 select the destinations and 8 and 9 select nothing.
// Run: node --import tsx scripts/nav.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  activeDestinationId,
  activePageId,
  destinationForKey,
  isTabPath,
  moreDestinations,
  pageName,
  phoneTabs,
  resolveNav,
  type NavDestination,
} from "../lib/nav";
import { documentTitle } from "../lib/page-titles";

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

const ids = (d: NavDestination[]) => d.map((x) => x.id);
const RAIL = ["today", "review", "projects", "work", "knowledge", "activity", "system"];
const kids = (d: NavDestination[], id: string) => d.find((x) => x.id === id)!.children.map((c) => c.id);

check("rail destinations in order with number keys 1-7 (D17)", () => {
  const { destinations, problem } = resolveNav();
  assert.equal(problem, null);
  assert.deepEqual(ids(destinations), RAIL);
  assert.deepEqual(destinations.map((d) => d.num), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.deepEqual(destinations.map((d) => d.label), ["Overview", "Review", "Projects", "Work", "Knowledge", "Activity", "System"]);
  const review = destinations.find((d) => d.id === "review")!;
  assert.equal(review.href, "/review");
});

check("destinations open the right pages", () => {
  const { destinations } = resolveNav();
  const href = Object.fromEntries(destinations.map((d) => [d.id, d.href]));
  assert.deepEqual(href, { today: "/", review: "/review", projects: "/projects", work: "/tasks", knowledge: "/library", activity: "/sessions", system: "/system" });
});

check("destination tabs in the frames' order", () => {
  const { destinations } = resolveNav();
  assert.deepEqual(kids(destinations, "work"), ["tasks", "missions", "roadmaps", "inbox", "inbound"]);
  assert.deepEqual(kids(destinations, "knowledge"), ["library", "lessons", "health"]);
  assert.deepEqual(kids(destinations, "activity"), ["sessions", "feed"]);
  assert.deepEqual(kids(destinations, "system"), ["jobs", "versions", "providers", "feedback"]);
  assert.deepEqual(kids(destinations, "today"), []);
  assert.deepEqual(kids(destinations, "review"), ["waiting", "history"]);
  assert.deepEqual(kids(destinations, "projects"), []);
  const hrefs = Object.fromEntries(destinations.flatMap((d) => d.children).map((c) => [c.id, c.href]));
  assert.equal(hrefs.feed, "/activity");
  assert.equal(hrefs.jobs, "/system");
  assert.equal(hrefs.versions, "/system?tab=versions");
  assert.ok(destinations.flatMap((d) => d.children).every((c) => c.num === ""), "pages inside a destination have no number key");
});

check("display.pages hides pages and orders them inside a destination", () => {
  const { destinations, problem } = resolveNav(["roadmaps", "status"]);
  assert.equal(problem, null);
  assert.deepEqual(kids(destinations, "work"), ["missions", "roadmaps"]);
  assert.equal(destinations.find((d) => d.id === "work")!.href, "/missions", "Work opens Missions when Tasks is hidden");
  const ordered = resolveNav(["roadmaps", "inbound", "tasks"]);
  assert.deepEqual(kids(ordered.destinations, "work"), ["tasks", "missions", "roadmaps", "inbound"]);
  assert.deepEqual(kids(ordered.destinations, "system"), ["jobs", "versions", "providers", "feedback"], "every workspace has them, listed or not");
});

check("Library and Sessions are destinations: always shown", () => {
  const { destinations } = resolveNav(["tasks"]);
  assert.deepEqual(ids(destinations), RAIL);
  assert.equal(destinations.find((d) => d.id === "knowledge")!.href, "/library");
  assert.equal(destinations.find((d) => d.id === "activity")!.href, "/sessions");
});

check("retired ids dropped quietly; unknown ids reported; empty list shows all", () => {
  assert.equal(resolveNav(["overview", "pulse", "investigations", "status", "tasks"]).problem, null);
  const bad = resolveNav(["tasks", "nope"]);
  assert.match(bad.problem ?? "", /unknown page 'nope'/);
  const none = resolveNav(["nope"]);
  assert.match(none.problem ?? "", /no known page left, showing all/);
  assert.deepEqual(kids(none.destinations, "work"), ["tasks", "missions", "roadmaps", "inbox", "inbound"]);
  assert.deepEqual(kids(resolveNav([]).destinations, "work"), ["tasks", "missions", "roadmaps", "inbox", "inbound"]);
});

check("paths land on their destination and page", () => {
  const { destinations } = resolveNav();
  const at = (p: string) => {
    const d = activeDestinationId(destinations, p);
    const page = activePageId(destinations.find((x) => x.id === d)?.children ?? [], p);
    return page ? `${d}/${page}` : d;
  };
  assert.equal(at("/"), "today");
  assert.equal(at("/tasks"), "work/tasks");
  assert.equal(at("/missions"), "work/missions");
  assert.equal(at("/missions/x"), "work/missions");
  assert.equal(at("/roadmaps/atlas"), "work/roadmaps");
  assert.equal(at("/inbound"), "work/inbound");
  assert.equal(at("/inbox"), "work/inbox");
  assert.equal(at("/projects"), "projects");
  assert.equal(at("/projects/ATLAS"), "projects");
  assert.equal(at("/tasks/T-0008"), "work/tasks");
  assert.equal(at("/library/item/missions/x/README.md"), "knowledge/library");
  assert.equal(at("/review"), "review/waiting");
  assert.equal(at("/review?item=lesson%3Ax"), "review/waiting", "an open item is under Waiting");
  assert.equal(at("/review?tab=history&item=lesson%3Ax"), "review/history");
  assert.equal(at("/review/lesson/x"), "review/waiting");
  assert.equal(at("/tasks/settings"), "work/tasks");
  assert.equal(at("/library"), "knowledge/library");
  assert.equal(at("/library/lessons"), "knowledge/lessons");
  assert.equal(at("/library/knowledge"), "knowledge", "the old Knowledge tab address still lands in Knowledge");
  assert.equal(at("/library/lessons/quote-paths"), "knowledge/lessons", "the longest match wins over /library");
  assert.equal(at("/review/update/ATLAS/p-1"), "review/waiting");
  assert.equal(at("/library/old-tab"), "knowledge", "an old Library address with no tab still lands in Knowledge");
  assert.equal(at("/sessions"), "activity/sessions");
  assert.equal(at("/sessions/codex"), "activity/sessions");
  assert.equal(at("/activity"), "activity/feed", "the feed is Activity's (Q90)");
  assert.equal(at("/system"), "system/jobs");
  assert.equal(at("/system?tab=providers"), "system/providers");
  assert.equal(at("/pulse"), "system/jobs");
  assert.equal(at("/system?tab=versions"), "system/versions");
  assert.equal(at("/system?tab=versions&pack=worktrees"), "system/versions", "with a pack open");
  assert.equal(at("/packs/worktrees/list"), "system", "a pack's own page lies in System");
  assert.equal(at("/api/health"), "");
});

check("a page is called what its tab is, and so is the title of the browser's tab", () => {
  const { destinations } = resolveNav();
  for (const dest of destinations) for (const page of dest.children) {
    if (dest.id === "review") assert.equal(pageName(destinations, page.href), "Review", page.href);
    else {
      assert.equal(pageName(destinations, page.href), page.label, page.href);
      const [path, query] = page.href.split("?");
      assert.equal(documentTitle(path!, Object.fromEntries(new URLSearchParams(query))), `${dest.label} · ${page.label}`, page.href);
    }
  }
  const name = (p: string) => pageName(destinations, p);
  assert.deepEqual(["/", "/projects", "/projects/ATLAS", "/tasks/T-0008", "/library/item/a/README.md", "/packs/worktrees/list", "/review/lesson/x", "/api/health"].map(name),
    ["Overview", "Projects", "Projects", "Tasks", "Library", "System", "Review", ""]);
  assert.equal(pageName(resolveNav(["tasks"]).destinations, "/roadmaps"), "", "a page that the menu hides");
});

check("tab paths are a destination's tabs; pages under a tab are not", () => {
  const { destinations } = resolveNav();
  const dest = (p: string) => destinations.find((d) => d.id === activeDestinationId(destinations, p));
  for (const p of ["/", "/tasks", "/projects", "/library", "/library/lessons", "/activity", "/sessions", "/system", "/review"]) assert.ok(isTabPath(dest(p), p), p);
  for (const p of ["/projects/ATLAS", "/tasks/settings", "/roadmaps/atlas", "/sessions/codex", "/packs/worktrees/list", "/review/lesson/x"]) assert.ok(!isTabPath(dest(p), p), p);
  assert.ok(!isTabPath(undefined, "/x"));
});

check("every page the menu shows has a page file", () => {
  const { pages } = resolveNav();
  // A folder in brackets, a route group, is not in the address.
  const built = fs.globSync("**/page.tsx", { cwd: fileURLToPath(new URL("../app/", import.meta.url)) }).map((file) => `/${file.split(/[\\/]/).slice(0, -1).filter((part) => !part.startsWith("(")).join("/")}`);
  for (const p of pages) assert.ok(built.includes(p.href.split("?")[0]), `${p.href} has no page`);
  // Built, a `?tab=` page is found by the address with its query.
  assert.equal(activePageId(pages, "/system?tab=providers"), "providers");
  assert.equal(activePageId(pages, "/system?tab=versions"), "versions");
  assert.equal(activePageId(pages, "/system?tab=jobs"), activePageId(pages, "/system"));
});

check("a hidden page's URL still lands on its destination only when shown", () => {
  const { destinations } = resolveNav(["tasks"]);
  assert.equal(activeDestinationId(destinations, "/roadmaps"), "", "hidden from the rail: no destination highlighted");
  assert.equal(activeDestinationId(destinations, "/missions"), "work", "Missions is a core page");
});

check("phone tabs: Overview, Review, Capture, Work, More", () => {
  const tabs = phoneTabs(resolveNav().destinations);
  assert.deepEqual(tabs.map((t) => `${t.kind}:${t.id}`), ["page:today", "page:review", "action:capture", "page:work", "action:more"]);
});

check("phone tabs fall back to Overview, Work, Capture, More without a Review destination", () => {
  const noReview: NavDestination[] = resolveNav().destinations.filter((d) => d.id !== "review");
  assert.deepEqual(phoneTabs(noReview).map((t) => t.id), ["today", "work", "capture", "more"]);
});

check("More (0069) lists the destinations that are not tabs, under the menu's names", () => {
  const { destinations } = resolveNav();
  assert.deepEqual(moreDestinations(destinations).map((d) => [d.label, d.href]), [["Projects", "/projects"], ["Knowledge", "/library"], ["Activity", "/sessions"], ["System", "/system"]], "Overview, Review and Work are tabs");
  assert.deepEqual(moreDestinations(destinations.filter((d) => d.id !== "review" && d.id !== "work")).map((d) => d.id), ["projects", "knowledge", "activity", "system"]);
});

check("the palette can tell a tab from others: one whose label needs its destination has a name of its own", () => {
  const names = resolveNav().pages.map((p) => p.name ?? p.label);
  assert.ok(names.includes("What waits for you") && names.includes("Review history"));
  assert.ok(!names.includes("Waiting") && !names.includes("History"));
});

check("number keys select destinations only: 1-7 in rail order, nothing for 8, 9 or other keys", () => {
  const { destinations } = resolveNav();
  assert.deepEqual(["1", "2", "3", "4", "5", "6", "7"].map((k) => destinationForKey(destinations, k)?.href), ["/", "/review", "/projects", "/tasks", "/library", "/sessions", "/system"]);
  for (const k of ["8", "9", "0", "n", "Enter", "12"]) assert.equal(destinationForKey(destinations, k), null, k);
  assert.equal(destinationForKey(resolveNav(["roadmaps"]).destinations, "4")?.href, "/missions", "Work opens Missions when Tasks is hidden");
});

console.log(`\nnav selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
