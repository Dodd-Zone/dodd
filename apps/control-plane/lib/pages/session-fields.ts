// What the Sessions list can be searched and filtered by, what its address holds, and which rows it draws: a session, and its subagents
// below it while they are unfolded. The server filters (lib/pages/sessions.ts). Pure, for the server and the browser.
// Pinned by scripts/sessions-page.selftest.ts.

import { many, NONE, one, projectFilter, readFilters, text, type FilterSource } from "@/lib/filter-params";
import { LOADER_LIMIT, SESSION_LIST_LIMIT, type SessionChild, type SessionRow, type SessionWhere } from "@/lib/session-list";
import { ALL, type ListField, type ListOption } from "./list-spec";
import { counted } from "./words";

export const WHERE: Record<SessionWhere, string> = { "claude-code": "Claude Code", codex: "Codex", t3: "T3 Code", job: "Job" };
const STATUS = { active: "Working now", past: "Past" };
const STARTED_BY = { me: "Me", agents: "Agents", all: "All" };
export const PAGE = SESSION_LIST_LIMIT;
export const MOST = LOADER_LIMIT;

/** A value that a filter doesn't have stays, as in every list: nothing answers to it, and the page says so. */
const spec = (projects: readonly string[]) => ({
  q: text(),
  where: { ...many(Object.keys(WHERE)), any: true as const },
  project: { ...projectFilter(projects), any: true as const },
  status: { ...one([ALL, ...Object.keys(STATUS)], ALL), any: true as const },
  by: { ...one(Object.keys(STARTED_BY), "me"), any: true as const },
  limit: one(Array.from({ length: MOST / PAGE }, (_, i) => String((i + 1) * PAGE)), String(PAGE)),
});
export type SessionValues = ReturnType<typeof readSessionsAddress>;
export function readSessionsAddress(projects: readonly string[], source: FilterSource) {
  const values = readFilters(spec(projects), source);
  return { ...values, q: values.q.trim(), where: [...values.where].sort(), project: [...values.project].sort() };
}
export const limitSpec = { limit: spec([]).limit };

/** Something is chosen in the toolbar. */
export const isNarrowed = ({ q, where, project, status, by }: SessionValues) => Boolean(q || where.length || project.length || status !== ALL || by !== "me");
/** The values without how many were asked for. */
export const filtersOf = (read: string) => JSON.stringify({ ...(JSON.parse(read || "{}") as Partial<SessionValues>), limit: undefined });

const named = (words: Record<string, string>): ListOption[] => Object.entries(words).map(([value, label]) => ({ value, label }));
/** No `of` and no `words`: the rows that the list gets are the ones that match. */
export function sessionFields(projects: readonly string[] = []): Record<"q" | "where" | "project" | "status" | "by", ListField<ListedSession>> {
  const { q, where, project, status, by } = spec(projects);
  return {
    q: { kind: "search", label: "Search sessions", param: q, options: [] },
    where: { kind: "filter", label: "Where", param: where, options: [{ value: "", label: "All" }, ...named(WHERE)] },
    project: { kind: "filter", label: "Project", param: project, options: [{ value: "", label: "All" }, ...projects.map((value) => ({ value, label: value })), { value: NONE, label: "No project" }] },
    status: { kind: "filter", label: "Status", param: status, options: [{ value: ALL, label: "All" }, ...named(STATUS)] },
    by: { kind: "filter", label: "Started by", param: by, options: named(STARTED_BY) },
  };
}

// ---- The open session ----

/** What follows the last colon: the same session is "claude-code:<id>" in one link and "t3:<id>" in another, because only its file says where it ran. */
const bare = (address: string) => address.slice(address.lastIndexOf(":") + 1);
/** Links that older versions wrote call Claude Code "claude". */
export const sessionAddress = (address: string) => address.replace(/^claude:/, "claude-code:");

// ---- The rows ----

interface Shared extends Pick<SessionRow, "id" | "title" | "startedAt" | "lastAt" | "activeMs" | "live" | "excerpt"> {
  /** The row it stands below, for a subagent. */
  parent: string | null;
}
export interface ListedParent extends Shared, Pick<SessionRow, "where" | "project" | "taskKey" | "outcome"> {
  parent: null;
  subagents: number;
  /** Its subagents stand below it. */
  unfolded: boolean;
}
export interface ListedChild extends Shared, Pick<SessionChild, "outcome"> {
  parent: string;
}
export type ListedSession = ListedParent | ListedChild;

/** What the readers call a session in which nothing was said yet. */
export const titled = (title: string) => (title === "(empty session)" ? "Untitled session" : title);

/** `folds`: what was folded or unfolded by hand, by the id of the row. Else a session shows its subagents when one of them is the open session, or when the search found only them. */
export function listed(rows: readonly SessionRow[], folds: Readonly<Record<string, boolean>>, open: string | null): ListedSession[] {
  const opened = open && bare(open);
  return rows.flatMap(({ id, where, title, startedAt, lastAt, activeMs, live, excerpt, project, taskKey, outcome, matches, children }): ListedSession[] => {
    const unfolded = children.length > 0 && (folds[id] ?? (matches === 0 || children.some((c) => c.id === opened)));
    return [
      { id, parent: null, where, title: titled(title), startedAt, lastAt, activeMs, live, excerpt, project, taskKey, outcome, subagents: children.length, unfolded },
      ...(unfolded ? children.map((c) => ({ id: `${where}:${c.id}`, parent: id, title: titled(c.title), startedAt: c.startedAt, lastAt: c.lastAt, activeMs: c.activeMs, live: c.live, excerpt: c.excerpt, outcome: c.outcome })) : []),
    ];
  });
}

/** The row of an address, whatever that says of where it ran. */
export const rowOf = (rows: readonly ListedSession[], address: string | null) => (address ? rows.find((r) => bare(r.id) === bare(address)) : undefined);

/** "48 min", "1h 05 min". Nothing for a length that is not known. */
export function lengthWords(ms: number | null): string {
  if (ms === null) return "";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under 1 min";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** The place that the search found is not just the title again. */
export const tellsMore = (excerpt: string, title: string) => !title.includes(excerpt.replace(/^…|…$/g, "").trim());

/** How far a search came that has not looked at every session, and why. */
export const searchLine = ({ searched, of, building, reason }: { searched: number; of: number; building: boolean; reason: string | null }) =>
  `Searched ${searched} of ${counted(of, "session")}. ${reason ?? (building ? "The others follow by themselves." : "The files of the others can't be read.")}`;

/** The text in pieces, where every second one begins a word with something that was searched for. */
export function foundIn(text: string, words: string): string[] {
  const terms = words.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return terms.length ? text.split(new RegExp(`(?<![\\p{L}\\p{N}])(${terms.join("|")})`, "giu")) : [text];
}
