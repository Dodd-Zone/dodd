// The rail, the destination tabs and the phone tabs: which pages they show,
// grouped how, in what order.
//
// The rail is seven destinations, always in this order (D17), with number keys
// 1-7: Today, Review, Projects, Work, Knowledge, Activity, System. Five of them
// hold pages, drawn as tabs under the top bar rather than in the rail:
//   Review     Waiting, History
//   Work       Tasks, Missions, Roadmaps, Inbox, Inbound
//   Knowledge  Library, Lessons, Proposals, Next steps, Project context, Health
//   Activity   Sessions, Feed
//   System     Jobs, Dodd status, Packs, Providers
// The rail follows the address (D55): /missions/<slug> marks Work, whatever
// project the mission belongs to. Every page keeps its address; one that moves
// has a row in lib/redirects.mjs. A destination opens its first tab (Work opens
// Tasks, or Missions when Tasks is hidden).
//
// Every page of the redesign is listed already. One that does not exist yet has
// `ready: false` and shows nowhere. The slice that builds it removes that word,
// and the slice that deletes an old page removes its line; nothing else here
// changes (scripts/nav.selftest.ts checks that every shown page has a file).
//
// The workspace still picks which of its pages appear, with dodd.config.yaml
// display.pages (ids from WORKSPACE_PAGES): a page left out is only hidden
// from the tabs and the phone More list, and its URL still works. Library and
// Sessions are always shown; naming or omitting them changes nothing.
//
// On a phone (760px and below) the rail gives way to a tab bar: Today, Review,
// Capture, Work, More (Today, Work, Capture, More without Review). More lists
// the pages of the destinations that are not tabs, then the packs.
//
// Pure and client-safe: the server resolves it, the client Shell renders it.

import type { IconName } from "@/components/ui/Icon";

export type DestinationId = "today" | "review" | "projects" | "work" | "knowledge" | "activity" | "system";

export interface PageDef {
  id: string;
  href: string;
  label: string;
  /** What the palette calls it, where its label says too little without its destination. */
  name?: string;
  icon: IconName;
  /** The destination this entry is, or belongs to. */
  group: DestinationId;
  /** Other addresses this entry also covers, with the paths under them. */
  also?: string[];
  /** The page is this `?tab=` of its address. */
  tab?: string;
  /** false: the page is not built yet, so nothing shows or links to it. */
  ready?: false;
  /** Only this exact path, not the paths under it (Library's /library, beside /library/lessons). */
  exact?: boolean;
}

export interface NavPage extends PageDef {
  /** Keyboard shortcut ("1".."9") for a destination; "" for a page inside one. */
  num: string;
}

export interface NavDestination extends NavPage {
  /** The pages inside this destination, in tab order (none for Today and Projects). */
  children: NavPage[];
}

/** The destinations, in rail order. One with pages opens its first page. */
const DESTINATIONS: PageDef[] = [
  { id: "today", href: "/", label: "Today", icon: "today", group: "today" },
  { id: "review", href: "/review", label: "Review", icon: "decision", group: "review" },
  // The project directory and each project's page.
  { id: "projects", href: "/projects", label: "Projects", icon: "folder", group: "projects" },
  { id: "work", href: "/tasks", label: "Work", icon: "task", group: "work" },
  { id: "knowledge", href: "/library", label: "Knowledge", icon: "book", group: "knowledge" },
  { id: "activity", href: "/sessions", label: "Activity", icon: "pulse", group: "activity" },
  { id: "system", href: "/system", label: "System", icon: "server", group: "system" },
];

/** Pages inside a destination that every workspace has. */
export const CORE_PAGES: PageDef[] = [
  { id: "waiting", href: "/review", label: "Waiting", name: "What waits for you", icon: "decision", group: "review" },
  { id: "history", href: "/review?tab=history", label: "History", name: "Review history", icon: "list", group: "review", tab: "history" },
  { id: "missions", href: "/missions", label: "Missions", icon: "map", group: "work" },
  // Knowledge: the Library's sections, each its own address under /library.
  { id: "lessons", href: "/library/lessons", label: "Lessons", icon: "bulb", group: "knowledge" },
  { id: "proposals", href: "/library/proposals", label: "Proposals", icon: "edit", group: "knowledge" },
  { id: "next", href: "/library/next", label: "Next steps", icon: "arrow", group: "knowledge" },
  { id: "project-context", href: "/library/project-context", label: "Project context", icon: "folder", group: "knowledge" },
  { id: "health", href: "/library/health", label: "Health", icon: "success", group: "knowledge" },
  // Activity: the feed of what changed (/system?tab=activity until v0.53).
  { id: "feed", href: "/activity", label: "Feed", icon: "list", group: "activity" },
  // System: the scheduled jobs (/pulse until v0.50) and the installed packs.
  { id: "jobs", href: "/system", label: "Jobs", icon: "job", group: "system", also: ["/pulse"] },
  { id: "packs", href: "/packs", label: "Packs", icon: "layers", group: "system" },
  // Replaces Dodd status and Packs (their old addresses open it, lib/redirects.mjs).
  { id: "versions", href: "/system?tab=versions", label: "Versions and updates", icon: "layers", group: "system", tab: "versions", ready: false },
  { id: "providers", href: "/system?tab=providers", label: "Providers", icon: "terminal", group: "system", tab: "providers" },
  { id: "feedback", href: "/system?tab=feedback", label: "Feedback", icon: "edit", group: "system", tab: "feedback", ready: false },
];

/** The workspace's pages; display.pages picks them. */
export const WORKSPACE_PAGES: PageDef[] = [
  { id: "tasks", href: "/tasks", label: "Tasks", icon: "task", group: "work" },
  { id: "library", href: "/library", label: "Library", icon: "book", group: "knowledge", exact: true, also: ["/library/item"] },
  { id: "roadmaps", href: "/roadmaps", label: "Roadmaps", icon: "pipeline", group: "work" },
  { id: "inbox", href: "/inbox", label: "Inbox", icon: "inbox", group: "work" },
  { id: "inbound", href: "/inbound", label: "Inbound", icon: "inbox", group: "work" },
  { id: "sessions", href: "/sessions", label: "Sessions", icon: "terminal", group: "activity" },
  /** This install: the core and pack versions, Update now, migrations. */
  { id: "status", href: "/status", label: "Dodd status", icon: "layers", group: "system" },
];

/** Workspace pages that are always shown: their destination opens them. */
const ALWAYS = new Set(["library", "sessions"]);

/** Tab order inside each destination (the frames' order); pages not listed follow in display.pages order. */
const ORDER = ["waiting", "history", "tasks", "missions", "roadmaps", "inbox", "inbound", "library", "lessons", "proposals", "next", "project-context", "health", "sessions", "feed", "jobs", "status", "packs", "versions", "providers", "feedback"];

/** Page ids that no longer name a workspace entry. A display.pages list naming
 *  one is still valid: the id is dropped quietly instead of reported as unknown.
 *  investigations: a page that was removed.
 *  overview, pulse: the destinations Today and System now. */
const RETIRED = new Set(["investigations", "overview", "pulse", "today", "missions", "projects", "system"]);

export interface ResolvedNav {
  /** The rail: destinations in order, each with its pages. */
  destinations: NavDestination[];
  /** Every entry, destinations first then their pages, for the palette and lookups. */
  pages: NavPage[];
  /** Set when display.pages named unknown ids or left nothing to show. */
  problem: string | null;
}

export function resolveNav(configured?: string[] | null): ResolvedNav {
  const known = WORKSPACE_PAGES.map((p) => p.id);
  let ids = (configured && configured.length ? configured : known).filter((id) => !RETIRED.has(id));
  const unknown = ids.filter((id) => !known.includes(id));
  ids = ids.filter((id, i) => known.includes(id) && ids.indexOf(id) === i);
  const problems: string[] = [];
  if (unknown.length) problems.push(`unknown page ${unknown.map((u) => `'${u}'`).join(", ")} (known: ${known.join(", ")})`);
  if (!ids.length) {
    problems.push("no known page left, showing all");
    ids = known;
  }
  const shown = WORKSPACE_PAGES.filter((p) => ids.includes(p.id) || ALWAYS.has(p.id));
  const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length + ids.indexOf(id));
  const destinations: NavDestination[] = DESTINATIONS.map((d, i) => {
    const children = [...CORE_PAGES, ...shown]
      .filter((p) => p.group === d.id && p.ready !== false)
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((p) => ({ ...p, num: "" }));
    // Work opens Tasks, else Missions; the others open their own page (also their first tab).
    const opens = d.id === "work" ? (children.find((c) => c.id === "tasks") ?? children.find((c) => c.id === "missions")) : null;
    return { ...d, href: opens?.href ?? d.href, num: i < 9 ? String(i + 1) : "", children };
  });
  return {
    destinations,
    pages: [...destinations.map(({ children: _c, ...d }) => d), ...destinations.flatMap((d) => d.children)],
    problem: problems.length ? `dodd.config.yaml display.pages: ${problems.join("; ")}` : null,
  };
}

/** How closely an entry matches an address (a pathname, with its query where a `?tab=` page matters): 0 for not at all, else the length of what matched (longest wins). */
function matchLength(p: PageDef, address: string): number {
  const [pathname, query] = address.split("?");
  if (p.href === "/") return pathname === "/" ? 1 : 0;
  if (p.tab) return p.href.split("?")[0] === pathname && new URLSearchParams(query).get("tab") === p.tab ? p.href.length : 0;
  if (pathname === p.href) return p.href.length;
  if (!p.exact && pathname.startsWith(`${p.href}/`)) return p.href.length;
  const also = p.also?.find((a) => pathname === a || pathname.startsWith(`${a}/`));
  return also ? also.length : 0;
}

/** The entry a pathname belongs to among `pages` ("" when none): the longest match. */
export function activePageId(pages: PageDef[], pathname: string): string {
  let best = "";
  let len = 0;
  for (const p of pages) {
    const n = matchLength(p, pathname);
    if (n > len) [best, len] = [p.id, n];
  }
  return best;
}

/** The destination a pathname belongs to ("" when none, e.g. a pack page). */
export function activeDestinationId(destinations: NavDestination[], pathname: string): string {
  let best = "";
  let len = 0;
  for (const d of destinations) {
    for (const p of [d, ...d.children]) {
      const n = matchLength(p, pathname);
      if (n > len) [best, len] = [d.id, n];
    }
  }
  return best;
}

/** Whether the pathname is a destination's tab itself (/tasks, /library/lessons), not a page under one (/projects/ATLAS). */
export function isTabPath(destination: NavDestination | undefined, pathname: string): boolean {
  return !!destination && (destination.href === pathname || destination.children.some((c) => c.href === pathname));
}

/** A phone tab: a destination, or an action the shell runs (Capture, More). */
export type PhoneTab =
  | { kind: "page"; id: string; href: string; label: string; icon: IconName }
  | { kind: "action"; id: "capture" | "more"; label: string; icon: IconName };

/** The phone tab bar. The frames' order is Today, Review, Capture, Work, More;
 *  without a Review page it is Today, Work, Capture, More. */
export function phoneTabs(destinations: NavDestination[]): PhoneTab[] {
  const tab = (id: string): PhoneTab | null => {
    const d = destinations.find((x) => x.id === id);
    return d ? { kind: "page", id: d.id, href: d.href, label: d.label, icon: d.icon } : null;
  };
  const capture: PhoneTab = { kind: "action", id: "capture", label: "Capture", icon: "plus" };
  const more: PhoneTab = { kind: "action", id: "more", label: "More", icon: "list" };
  const review = tab("review");
  const order = review ? [tab("today"), review, capture, tab("work"), more] : [tab("today"), tab("work"), capture, more];
  return order.filter((t): t is PhoneTab => t !== null);
}

export interface MoreSection {
  id: string;
  label: string;
  entries: NavPage[];
}

/** The phone More list (frame 0186), one section per destination that is not
 *  a phone tab, in rail order: its pages, or itself when it has none. Today,
 *  Review and Work are tabs and have no section (Work's pages are its
 *  tabs); Projects has no tab on a phone, so it leads the list. The shell adds the installed packs and Work's Task settings. */
export function moreSections(destinations: NavDestination[]): MoreSection[] {
  const tabbed = new Set(phoneTabs(destinations).filter((t) => t.kind === "page").map((t) => t.id));
  const out: MoreSection[] = [];
  for (const d of destinations) {
    if (tabbed.has(d.id)) continue;
    const { children, ...self } = d;
    out.push({ id: d.id, label: d.label, entries: children.length ? children : [self] });
  }
  return out;
}

/** The destination a number key selects ("1" Today ... "7" System, in rail order), or null:
 *  only destinations have keys, so 8, 9 and every other key select nothing. */
export function destinationForKey(destinations: NavDestination[], key: string): NavDestination | null {
  if (!/^[1-9]$/.test(key)) return null;
  return destinations.find((d) => d.num === key) ?? null;
}
