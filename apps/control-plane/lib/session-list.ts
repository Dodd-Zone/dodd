// One list over the sessions of Claude Code, Codex, T3 and the jobs: its shape,
// its address parameters, and how the rows are chosen, ordered and paged. Pure
// and client-safe; the reading is lib/data/session-list.ts.

import { isSessionBy, SESSION_BY, type SessionBy, type SessionRanIn, type SessionStartedBy } from "@/lib/session-origin";

export const SESSION_WHERE = ["claude-code", "codex", "t3", "job"] as const;
/** A scheduled run of Dodd is "job", otherwise one that ran in T3 is "t3", otherwise its tool. */
export type SessionWhere = (typeof SESSION_WHERE)[number];

export interface SessionChild {
  id: string;
  title: string;
  startedAt: string | null;
  lastAt: string | null;
  activeMs: number | null;
  live: boolean;
  /** Only where the file says it. */
  outcome: "done" | "failed" | null;
  matches: number | null;
  excerpt: string | null;
}

export interface SessionRow {
  /** "<where>:<id>", the address. */
  id: string;
  where: SessionWhere;
  tool: "claude" | "codex";
  title: string;
  startedBy: SessionStartedBy;
  startedAt: string | null;
  lastAt: string | null;
  live: boolean;
  /** "failed": the run of a job that failed. */
  outcome: "failed" | null;
  /** The time between messages, pauses over 30 minutes left out; null: unknown. */
  activeMs: number | null;
  /** Links that exist: the task that lists the session, the mission whose log names it, and the project of either. */
  project: string | null;
  task: string | null;
  /** What the owner calls the task: its key, where it has one. */
  taskKey: string | null;
  mission: string | null;
  /** Always null in the list: a subagent stands only below its parent. */
  parent: string | null;
  children: SessionChild[];
  /** With a search: how many of its own messages match, 0 when only a subagent's do, and a piece of the newest one. */
  matches: number | null;
  excerpt: string | null;
}

export interface SessionList {
  rows: SessionRow[];
  /** The cursor of the next page, or null on the last one. */
  next: string | null;
  /** Rows that fit the filters and the search, on all pages. */
  total: number;
  /** All sessions, whatever the filters say. */
  all: number;
  /** What could not be read; the rest is shown. */
  sources: { where: SessionWhere | "logs" | "tasks"; reason: string }[];
  /** "Searched N of M sessions", over the sessions the filters show. Null without a search. `retry`: to ask again can help. */
  search: { searched: number; of: number; building: boolean; reason: string | null; retry: boolean } | null;
}

export interface SessionListQuery {
  q?: string;
  where?: SessionWhere[];
  /** Project keys; "none" is a session without one. */
  project?: string[];
  status?: "active" | "past";
  /** "me" when it is not given. */
  by?: SessionBy;
  before?: string;
  limit?: number;
}

export const SESSION_LIST_LIMIT = 50;
/** What one request may ask for; the loader itself gives up to 500. */
export const ROUTE_LIMIT = 100;
export const LOADER_LIMIT = 500;
/** A session that wrote in the last 10 minutes is working now, as presence counts it. */
export const LIVE_MS = 10 * 60_000;

/** The parameters of GET /api/sessions/list, or a sentence saying which one is wrong. */
export function parseSessionListQuery(sp: URLSearchParams): SessionListQuery | string {
  const list = (name: string) => (sp.get(name) ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const where = list("where");
  const wrong = where.find((w) => !(SESSION_WHERE as readonly string[]).includes(w));
  if (wrong !== undefined) return `where: ${SESSION_WHERE.join(", ")}`;
  const status = sp.get("status") || undefined;
  if (status !== undefined && status !== "active" && status !== "past") return "status: active or past";
  const by = sp.get("by") || undefined;
  if (by !== undefined && !isSessionBy(by)) return `by: ${SESSION_BY.join(", ")}`;
  const before = sp.get("before") || undefined;
  if (before !== undefined && !readCursor(before)) return "before: not a cursor of this list";
  const limit = sp.get("limit") || undefined;
  if (limit !== undefined && !/^[1-9]\d{0,3}$/.test(limit)) return "limit: a number from 1";
  return {
    q: sp.get("q") || undefined, where: where as SessionWhere[], project: list("project"), status, by, before,
    limit: Math.min(limit === undefined ? SESSION_LIST_LIMIT : Number(limit), ROUTE_LIMIT),
  };
}

// ---- Addresses ----

/** The two parts of "<where>:<id>", or null for anything else. */
export function parseSessionAddress(address: string): { where: SessionWhere; id: string } | null {
  const m = /^([a-z0-9-]+):([\w-]{8,80})$/.exec(address);
  return m && (SESSION_WHERE as readonly string[]).includes(m[1]) ? { where: m[1] as SessionWhere, id: m[2] } : null;
}

export function sessionWhere(tool: "claude" | "codex", ranIn: SessionRanIn, job: boolean): SessionWhere {
  if (job) return "job";
  if (ranIn === "t3") return "t3";
  return tool === "claude" ? "claude-code" : "codex";
}

// ---- The rows ----

/** A session as the readers and the links give it, before the filters. */
export interface FoundSession extends Omit<SessionRow, "id" | "live" | "activeMs" | "parent" | "children" | "matches" | "excerpt"> {
  /** Its name in the search index, "<tool>:<session id>". */
  key: string;
  sessionId: string;
  children: FoundChild[];
}
export interface FoundChild extends Pick<SessionChild, "id" | "title" | "startedAt" | "lastAt" | "outcome"> {
  key: string;
}

/** What the search index knows. Without one (no search possible) nothing is searched and no length is known. */
export interface IndexFacts {
  done(key: string): boolean;
  activeMs(key: string): number | null;
  /** The number of matching messages; undefined: none. */
  matches(key: string): number | undefined;
  excerpt(key: string): string | null;
  /** Every word is in the session's name. */
  named?(key: string): boolean;
}
export const NO_INDEX: IndexFacts = { done: () => false, activeMs: () => null, matches: () => undefined, excerpt: () => null };

interface Cursor { at: string; id: string }
const writeCursor = (c: Cursor) => `${c.at}~${c.id}`;
function readCursor(text: string): Cursor | null {
  const m = /^((?:\d{4}-\d\d-\d\dT[\d:.]+Z)?)~([\w-]+)$/.exec(text);
  return m ? { at: m[1], id: m[2] } : null;
}

/** Newest first. Equal times are ordered by id, so no session is on two pages or on none. */
const compare = (a: Cursor, b: Cursor) => (a.at === b.at ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.at < b.at ? 1 : -1);
const placeOf = (s: FoundSession): Cursor => ({ at: s.lastAt ?? "", id: s.sessionId });

/** The page a query asks for. `searching`: words were typed (a search for signs alone finds nothing). */
export function buildSessionList(found: FoundSession[], query: SessionListQuery, index: IndexFacts, now: number, most = LOADER_LIMIT): Omit<SessionList, "sources" | "search"> & { searched: number; of: number } {
  const searching = !!query.q;
  const by = query.by ?? "me";
  const isLive = (at: string | null) => !!at && now - Date.parse(at) < LIVE_MS;
  const childLive = (c: Pick<FoundChild, "lastAt" | "outcome">) => c.outcome === null && isLive(c.lastAt);
  // A session whose subagent works is at work, also when it only waits for it. A run that failed is over, however short ago.
  const live = (s: Pick<FoundSession, "lastAt" | "outcome" | "children">) => s.outcome === null && (isLive(s.lastAt) || s.children.some(childLive));
  const shown = found.filter((s) =>
    (by === "all" || s.startedBy === (by === "agents" ? "agent" : "me"))
    && (!query.where?.length || query.where.includes(s.where))
    && (!query.project?.length || query.project.includes(s.project ?? "none"))
    && (!query.status || live(s) === (query.status === "active")));
  const hits = searching ? shown.filter((s) => index.named?.(s.key) || index.matches(s.key) || s.children.some((c) => index.matches(c.key))) : shown;
  const ordered = [...hits].sort((a, b) => compare(placeOf(a), placeOf(b)));
  const cursor = query.before ? readCursor(query.before) : null;
  const rest = cursor ? ordered.filter((s) => compare(cursor, placeOf(s)) < 0) : ordered;
  const page = rest.slice(0, Math.min(Math.max(1, query.limit ?? SESSION_LIST_LIMIT), most));
  const hit = (key: string) => (searching ? { matches: index.matches(key) ?? 0, excerpt: index.excerpt(key) } : { matches: null, excerpt: null });
  return {
    rows: page.map(({ key, sessionId, children, ...s }) => ({
      ...s,
      id: `${s.where}:${sessionId}`,
      live: live({ ...s, children }),
      activeMs: index.activeMs(key),
      parent: null,
      children: children.map(({ key: childKey, ...c }) => ({ ...c, live: childLive(c), activeMs: index.activeMs(childKey), ...hit(childKey) })),
      ...hit(key),
    })),
    next: rest.length > page.length ? writeCursor(placeOf(page[page.length - 1])) : null,
    total: hits.length,
    all: found.length,
    // A session is searched when it and its subagents are.
    searched: searching ? shown.filter((s) => index.done(s.key) && s.children.every((c) => index.done(c.key))).length : 0,
    of: shown.length,
  };
}
