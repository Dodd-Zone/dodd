// What each page calls itself in the browser tab, history and a screen reader's
// "window title" (WCAG 2.4.2). Every page file exports Next metadata built here;
// app/layout.tsx adds the shared suffix (" · Dodd") through its title template.
//
// A title reads general to specific: "Work · Tasks". A chosen record leads,
// because a tab shows the start of its title: "Retry failed payouts · Work · Tasks".
// Client-safe and pure: no data is read, only the address (path and query).
// Pinned by scripts/page-titles.selftest.ts, which also checks that every page file uses it.

import type { Metadata } from "next";
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import { checkTitle } from "./health-checks";

export const SITE_TITLE = "Dodd";
/** The layout's title template: a page title replaces %s. */
export const TITLE_TEMPLATE = `%s · ${SITE_TITLE}`;

/** The titles of the pages whose address is fixed. A trailing section follows a "·". Each uses the words its tab and
 *  rail show: the Knowledge destination's pages, "Versions and updates" (design review N10). */
export const PAGE_TITLES: Readonly<Record<string, string>> = {
  "/": "Overview",
  "/tasks": "Work · Tasks",
  "/tasks/settings": "Work · Task settings",
  "/projects": "Projects",
  "/missions": "Work · Missions",
  "/roadmaps": "Work · Roadmaps",
  "/inbox": "Work · Inbox",
  "/inbound": "Work · Inbound",
  "/review": "Review",
  "/review/activation": "Review · Activation",
  "/review/lessons": "Review · Lessons",
  "/review/updates": "Review · Knowledge update",
  "/library": "Knowledge · Library",
  "/library/lessons": "Knowledge · Lessons",
  "/library/health": "Knowledge · Health",
  "/sessions": "Activity · Sessions",
  "/activity": "Activity · Feed",
  "/system": "System · Jobs",
};

/** The title of a missing page, and of a missing pack page, roadmap or project. */
export const NOT_FOUND_TITLES = {
  page: "Page not found",
  packPage: "Pack page not found",
  roadmap: "Roadmap not found",
  project: "Project not found",
} as const;

/** The title of the error boundaries (app/error.tsx, app/global-error.tsx). */
export const ERROR_TITLES = {
  page: "This page could not be shown",
  frame: "Something went wrong",
} as const;

/** What the open record is called, where the page knows it: a title says more than an id. */
export interface NamedRecord {
  id: string;
  title: string;
  /** The part of its own page that is open, such as a project's tab. It leads, as an open record does. None for the first part. */
  part?: string;
}

type Named = NamedRecord | readonly NamedRecord[] | null;

export type TitleQuery = Record<string, string | string[] | undefined>;

/** The pages that are a `?tab=` of an address: today's and the redesign's (lib/nav.ts). The first tab has the address's own title. */
const TAB_TITLES: Record<string, Record<string, string>> = {
  "/review": { history: "Review · History" },
  "/system": { versions: "System · Versions and updates", providers: "System · Providers", feedback: "System · Feedback" },
};

const TASK_VIEWS: Record<string, string> = { today: "", week: "Week", board: "Board", list: "List" };

/** The longest a record's name or an id taken from the address may be in a title. */
const MAX_NAME = 40;
const clip = (v: string) => {
  const line = v.replace(/\s+/g, " ").trim(); // as the browser shows it
  const signs = [...line]; // whole ones: an emoji is two in a string
  return signs.length > MAX_NAME ? `${signs.slice(0, MAX_NAME - 1).join("")}…` : line;
};

function one(query: TitleQuery, key: string): string {
  const v = query[key];
  return ((Array.isArray(v) ? v[0] : v) ?? "").trim();
}

/** A library item id ("missions/slug/README.md") by what it is: its folder, or its file without .md. */
function itemName(id: string): string {
  const parts = id.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  const name = /^readme\.md$/i.test(last) && parts.length > 1 ? parts[parts.length - 2] : last.replace(/\.md$/i, "");
  return name || id;
}

/** A record named with its kind: "lesson:quote-paths" is quote-paths, "codex:<id>" the id. */
const bareId = (v: string) => v.slice(v.indexOf(":") + 1) || v;
const asIs = (v: string) => v;
const session = (v: string) => `Session ${bareId(v).slice(0, 8)}`;

/** The records a page can have open through its query: `[param, how it is named]`, today's name first, then the redesign's. */
const OPEN_RECORD: Record<string, [string, (v: string) => string][]> = {
  "/": [["task", asIs]],
  "/tasks": [["task", asIs]],
  "/missions": [["mission", asIs]],
  "/inbox": [["note", asIs]],
  "/inbound": [["record", () => "Record"]], // its id is a source's own and says nothing
  "/review": [["item", bareId]],
  "/library": [["item", itemName]],
  "/library/lessons": [["lesson", asIs]],
  "/library/health": [["problem", (v) => checkTitle(v) ?? v]],
  "/sessions": [["id", session], ["session", session]],
  "/system": [["job", asIs], ["pack", asIs]],
};

/**
 * The title of the page at `path` with the given query, without the " · Dodd" suffix.
 * `path` is the address without its query: "/tasks", "/projects/ATLAS", "/packs/notes/page".
 * An address no page serves gets the missing-page title. `named`: the records of the page that it has read: its own, and the open one.
 */
export function documentTitle(path: string, query: TitleQuery = {}, named: Named = null): string {
  const recordOf = (id: string) => [named ?? []].flat().filter((r) => r.id === id && r.title.trim()).at(-1);
  const nameOf = (id: string) => recordOf(id)?.title;
  const clean = trimTrailingSlashes(path) || "/";
  const parts = clean.split("/").filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  const seg = parts.map(clip);
  const ownName = () => clip(nameOf(parts[1]) ?? parts[1]);
  const ownPart = () => { const part = recordOf(parts[1])?.part; return part ? `${clip(part)} · ` : ""; };
  let base: string | undefined = PAGE_TITLES[clean];
  if (base === undefined) {
    if (seg[0] === "projects" && seg.length === 2) base = `${ownPart()}${ownName()} · Projects`;
    else if (seg[0] === "roadmaps" && seg.length === 2) base = `${ownName()} · ${PAGE_TITLES["/roadmaps"]}`;
    // The redesign's record pages; until each exists its address opens today's page (lib/redirects.mjs).
    else if (seg[0] === "tasks" && seg.length === 2) base = `${ownName()} · ${PAGE_TITLES["/tasks"]}`;
    else if (seg[0] === "missions" && seg.length === 2) base = `${ownName()} · ${PAGE_TITLES["/missions"]}`;
    else if (seg[0] === "library" && seg[1] === "item" && seg.length > 2) {
      const id = parts.slice(2).join("/");
      base = `${clip(nameOf(id) ?? itemName(id))} · ${PAGE_TITLES["/library"]}`;
    }
    else if (seg[0] === "review" && seg.length > 2) {
      const id = parts.slice(2).join("/");
      base = `${clip(nameOf(`${parts[1]}:${id}`) ?? id)} · Review`;
    }
    else if (seg[0] === "packs" && seg.length === 3) base = `${nameOf(`${parts[1]}/${parts[2]}`) ?? `${seg[2]} · ${seg[1]}`} · System`;
    else return NOT_FOUND_TITLES.page;
  }
  if (clean === "/tasks") {
    const asked = one(query, "view");
    const view = Object.hasOwn(TASK_VIEWS, asked) ? TASK_VIEWS[asked] : "";
    if (view) base = `${base} · ${view}`;
  }
  const tab = one(query, "tab");
  if (TAB_TITLES[clean] && Object.hasOwn(TAB_TITLES[clean], tab)) base = TAB_TITLES[clean][tab];
  // A task opens over the page of a roadmap and of a mission.
  const opens = OPEN_RECORD[clean] ?? (seg.length === 2 && (seg[0] === "roadmaps" || seg[0] === "missions") ? OPEN_RECORD["/tasks"] : undefined);
  const open = opens?.find(([param]) => one(query, param));
  if (!open) return base;
  const id = one(query, open[0]);
  return `${clip(nameOf(id) ?? open[1](id))} · ${base}`;
}

/** What a page of a pack is called in a title: its own name and its pack's, each cut by itself. */
export const packPageName = (page: string, pack: string) => `${clip(page)} · ${clip(pack)}`;

/** Next metadata for the page at `path`; pass the page's query where a view or record changes the title, and the names that are known already. */
export function pageMeta(path: string, query: TitleQuery = {}, named: Named = null): Metadata {
  return { title: documentTitle(path, query, named) };
}

/** The metadata of a record's own page (`under` "/missions"): its title comes with the page. `title` is of the page's own reading, which
 *  is not done twice. Without one, as when the record can't be read, it is what the address says. */
export function recordMeta(under: string, id: string, title = ""): Metadata {
  // Only a document's id is a path.
  const parts = under === "/library/item" ? id.split("/") : [id];
  return pageMeta(`${under}/${parts.map(encodeURIComponent).join("/")}`, {}, { id, title });
}

/** An address's query as a title query: every value of a repeated key, so the first one wins, as it does for the page. */
export function titleQueryOf(params: { keys(): Iterable<string>; getAll(key: string): string[] }): TitleQuery {
  const query: TitleQuery = {};
  for (const key of new Set(params.keys())) query[key] = params.getAll(key);
  return query;
}

/** The whole tab title, suffix included (what Next's title template makes of documentTitle). */
export function fullTitle(path: string, query: TitleQuery = {}, named: Named = null): string {
  return `${documentTitle(path, query, named)} · ${SITE_TITLE}`;
}

/** What the browser writes into the tab. `own`: the record that the page is about. While nobody has said what it is called, the title that came
 *  with the page says more than the address: null, and that one stays. */
export function liveTitle(path: string, query: TitleQuery, named: readonly NamedRecord[], own?: string): string | null {
  return own !== undefined && !named.some((r) => r.id === own && r.title.trim()) ? null : fullTitle(path, query, named);
}
