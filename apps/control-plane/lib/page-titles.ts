// What each page calls itself in the browser tab, history and a screen reader's
// "window title" (WCAG 2.4.2). Every page file exports Next metadata built here;
// app/layout.tsx adds the shared suffix (" · Dodd") through its title template.
//
// A title reads general to specific: "Review · Activation". A chosen record
// leads, because a tab shows the start of its title: "T-0008 · Tasks".
// Client-safe and pure: no data is read, only the address (path and query).
// Pinned by scripts/page-titles.selftest.ts, which also checks that every page file uses it.

import type { Metadata } from "next";
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import { sessionAgent } from "./session-agents";

export const SITE_TITLE = "Dodd";
/** The layout's title template: a page title replaces %s. */
export const TITLE_TEMPLATE = `%s · ${SITE_TITLE}`;

/** The titles of the pages whose address is fixed. A trailing section follows a "·". Each uses the words its tab and
 *  rail show: the Knowledge destination's pages, "Next steps", "Dodd status" (design review N10). */
export const PAGE_TITLES: Readonly<Record<string, string>> = {
  "/": "Today",
  "/tasks": "Tasks",
  "/tasks/settings": "Tasks · Settings",
  "/projects": "Projects",
  "/missions": "Missions",
  "/roadmaps": "Roadmaps",
  "/inbox": "Inbox",
  "/inbound": "Inbound",
  "/review": "Review",
  "/review/activation": "Review · Activation",
  "/review/lessons": "Review · Lessons",
  "/review/updates": "Review · Knowledge update",
  "/library": "Library",
  "/library/lessons": "Knowledge · Lessons",
  "/library/proposals": "Knowledge · Proposals",
  "/library/next": "Knowledge · Next steps",
  "/library/project-context": "Knowledge · Project context",
  "/library/health": "Knowledge · Health",
  "/sessions": "Activity · Sessions",
  "/activity": "Activity · Feed",
  "/system": "System · Jobs",
  "/status": "System · Dodd status",
  "/packs": "System · Packs",
};

/** The title of a missing page, and of a missing pack page or roadmap. */
export const NOT_FOUND_TITLES = {
  page: "Page not found",
  packPage: "Pack page not found",
  roadmap: "Roadmap not found",
} as const;

/** The title of the error boundaries (app/error.tsx, app/global-error.tsx). */
export const ERROR_TITLES = {
  page: "This page could not be shown",
  frame: "Something went wrong",
} as const;

export type TitleQuery = Record<string, string | string[] | undefined>;

const TASK_VIEWS: Record<string, string> = { today: "", week: "Week", board: "Board", list: "List" };

/** The longest a record's name or an id taken from the address may be in a title. */
const MAX_NAME = 40;
const clip = (v: string) => (v.length > MAX_NAME ? `${v.slice(0, MAX_NAME - 1)}…` : v);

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

/** The record a page has open through its query, if the page has one: `[param, how it is named]`. */
const OPEN_RECORD: Record<string, [string, (v: string) => string]> = {
  "/": ["task", (v) => v],
  "/tasks": ["task", (v) => v],
  "/missions": ["mission", (v) => v],
  "/library": ["item", itemName],
  "/sessions": ["id", (v) => `Session ${v.slice(0, 8)}`],
};

/**
 * The title of the page at `path` with the given query, without the " · Dodd" suffix.
 * `path` is the address without its query: "/tasks", "/projects/ATLAS", "/packs/notes/page".
 * An address no page serves gets the missing-page title.
 */
export function documentTitle(path: string, query: TitleQuery = {}): string {
  const clean = trimTrailingSlashes(path) || "/";
  const seg = clean.split("/").filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  }).map(clip);
  let base: string | undefined = PAGE_TITLES[clean];
  if (base === undefined) {
    if (seg[0] === "projects" && seg.length === 2) base = `${seg[1]} · Projects`;
    else if (seg[0] === "roadmaps" && seg.length === 2) base = `${seg[1]} · Roadmaps`;
    else if (seg[0] === "sessions" && seg.length === 2) base = `Activity · ${sessionAgent(seg[1])?.label ?? seg[1]} sessions`;
    else if (seg[0] === "packs" && seg.length === 2) base = `${seg[1]} · Packs`;
    else if (seg[0] === "packs" && seg.length === 3) base = `${seg[2]} · ${seg[1]} · Packs`;
    else return NOT_FOUND_TITLES.page;
  }
  if (clean === "/tasks") {
    const asked = one(query, "view");
    const view = Object.hasOwn(TASK_VIEWS, asked) ? TASK_VIEWS[asked] : "";
    if (view) base = `Tasks · ${view}`;
  }
  // Sessions has a page per agent (/sessions/codex), all opening a record through ?id=.
  const open = OPEN_RECORD[seg[0] === "sessions" ? "/sessions" : clean];
  const record = open ? one(query, open[0]) : "";
  return record ? `${clip(open![1](record))} · ${base}` : base;
}

/** Next metadata for the page at `path`; pass the page's query where a view or record changes the title. */
export function pageMeta(path: string, query: TitleQuery = {}): Metadata {
  return { title: documentTitle(path, query) };
}

/** An address's query as a title query: every value of a repeated key, so the first one wins, as it does for the page. */
export function titleQueryOf(params: { keys(): Iterable<string>; getAll(key: string): string[] }): TitleQuery {
  const query: TitleQuery = {};
  for (const key of new Set(params.keys())) query[key] = params.getAll(key);
  return query;
}

/** The whole tab title, suffix included (what Next's title template makes of documentTitle). */
export function fullTitle(path: string, query: TitleQuery = {}): string {
  return `${documentTitle(path, query)} · ${SITE_TITLE}`;
}
