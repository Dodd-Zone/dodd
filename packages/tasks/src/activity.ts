// The activity timeline: one line per thing that happened (a task created or
// moved, a note captured or triaged, a question asked or answered, a session
// accounted for, a schedule changed, jobs paused). Appended to
// <stateDir>/activity/<YYYY-MM>.jsonl by the library that made the change, so
// the dashboard and the MCP server both record without knowing about it.
// Job runs are not copied here; the dashboard merges them from run-state.
//
// Recording never fails the change it describes: the write already happened,
// and a lost log line is better than a refused save.

import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateDirOf as workspaceStateDir } from "@dodd/core-lib/legacy-names";
import { isCalendarDate } from "./derive.ts";

const actorStorage = new AsyncLocalStorage<{ actor: string; via?: "mcp" }>();

/** Run `fn` with a request-scoped activity actor. `via: "mcp"` says it is a tool call of an agent, whatever name the agent gave. */
export function withActivityActor<T>(actor: string, fn: () => T, via?: "mcp"): T {
  return actorStorage.run({ actor, via }, fn);
}

// Whether the request being served came from the dashboard's own page. On globalThis: a bundler may
// load this module more than once in one process (the server's startup code and its routes).
const shared = globalThis as { __doddPageRequest?: AsyncLocalStorage<boolean> };
const pageRequest = (shared.__doddPageRequest ??= new AsyncLocalStorage<boolean>());

/** For the server that hosts the dashboard: call at the start of each HTTP request. What is recorded while
 *  an own-page request is served is marked `via: "page"`, the only thing the feed reads as "me". */
export function enterRequest(ownPage: boolean): void {
  pageRequest.enterWith(ownPage);
}

export interface DueMove { from: string | null; to: string | null }
/** The due date before and after, each a day of the calendar or null for none. Undefined for anything else: a file or a line edited by hand can hold any text. */
export function dueMove(value: unknown): DueMove | undefined {
  const { from, to } = (value ?? {}) as Record<string, unknown>;
  const isDay = (day: unknown): day is string | null => day === null || (typeof day === "string" && isCalendarDate(day));
  return isDay(from) && isDay(to) ? { from, to } : undefined;
}
/** The due date over two edits, the older one first: from before the first to after the last. Undefined where an edit of it doesn't say its dates, as those of older versions don't. */
export function dueOver(older: { fields: readonly string[]; due?: DueMove }, newer: { fields: readonly string[]; due?: DueMove }): DueMove | undefined {
  if (!newer.fields.includes("due")) return older.due;
  if (!older.fields.includes("due")) return newer.due;
  return older.due && newer.due && { from: older.due.from, to: newer.due.to };
}

export interface ActivityEvent {
  at: string;
  /** area.verb, e.g. task.created, task.status, inbox.captured, decision.answered, job.schedule. */
  kind: string;
  /** What it is about: a task id, a note id, a question id, a job name, a session id. */
  ref?: string;
  /** One line, in the user's terms. */
  title: string;
  detail?: string;
  /** Where to look: a dashboard path. */
  href?: string;
  /** Who did it: dashboard, claude (through the MCP server), scheduler, or a script. */
  actor?: string;
  /** How it came in, when that is known: the dashboard's own page, or an MCP tool call. */
  via?: "page" | "mcp";
  // What the feed needs to say for certain what happened. Older versions ignore these.
  /** inbox.*: the note's own capture time, which tells it from another note of the same name. */
  captured?: string;
  /** inbox.edited: what changed, as a list: "name", "title", "text", "property:<name>". */
  fields?: string[];
  /** task.edited, when `detail` has "due": the due date before and after, null for none. Left out when the one before was no day. */
  due?: DueMove;
  /** task.status: what each status counted as when it changed. */
  categories?: { from?: string; to?: string };
  /** decision.answered: written by a version that keeps a withdrawal apart. */
  outcome?: "answered";
  /** task.comment: `detail` is plain words already. Marks that still stand in it are what was in backticks. */
  plain?: true;
}

function dirOf(stateDir: string): string {
  return join(stateDir, "activity");
}

/** The workspace's state folder from its content folder (<root>/content -> <root>/.dodd). */
export function stateDirOf(contentDir: string): string {
  return workspaceStateDir(dirname(contentDir));
}

export function recordActivity(stateDir: string, ev: Omit<ActivityEvent, "at" | "actor"> & { at?: string; actor?: string }): void {
  try {
    const at = ev.at ?? new Date().toISOString();
    const set = actorStorage.getStore();
    const own = pageRequest.getStore(); // undefined: not inside a request
    const actor = ev.actor ?? set?.actor ?? (own ? "dashboard" : process.env.DODD_ACTOR ?? (own === false ? "api" : "dashboard"));
    const via = set?.via ?? (own && actor === "dashboard" ? "page" : undefined);
    const line: ActivityEvent = { ...ev, at, actor, ...(via ? { via } : {}) };
    const dir = dirOf(stateDir);
    mkdirSync(dir, { recursive: true });
    // One appendFileSync call per event: a single write, so concurrent writers
    // (dashboard and MCP server) interleave whole lines, not halves.
    appendFileSync(join(dir, `${at.slice(0, 7)}.jsonl`), `${JSON.stringify(line)}\n`);
  } catch {
    /* the change is already on disk; a missing log line is the lesser loss */
  }
}

export interface ActivityQuery {
  /** ISO time; only events at or after it. Default: the last 7 days. */
  since?: string;
  /** Only kinds starting with one of these (e.g. "task.", "inbox."). */
  kinds?: string[];
  limit?: number;
}

/** A burst of edits to one task (every field saves on change) reads as one
 *  "edited" line: consecutive task.edited events for the same task within
 *  this window collapse into the latest, listing every field touched. */
const COLLAPSE_MS = 15 * 60 * 1000;

/** Events, newest first. Lines that do not parse are skipped. */
export function readActivity(stateDir: string, q: ActivityQuery = {}): ActivityEvent[] {
  const dir = dirOf(stateDir);
  if (!existsSync(dir)) return [];
  const since = q.since ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
  const fromMonth = since.slice(0, 7);
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f) && f.slice(0, 7) >= fromMonth)
    .sort();
  const events: ActivityEvent[] = [];
  for (const f of files) {
    for (const raw of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!raw.trim()) continue;
      try {
        const ev = JSON.parse(raw) as ActivityEvent;
        if (typeof ev.at !== "string" || typeof ev.kind !== "string" || ev.at < since) continue;
        if (q.kinds?.length && !q.kinds.some((k) => ev.kind.startsWith(k))) continue;
        if ("due" in ev && !(ev.due = dueMove(ev.due))) delete ev.due;
        events.push(ev);
      } catch {
        /* a torn or hand-edited line */
      }
    }
  }
  // Of two in one millisecond the later line is the newer one.
  events.reverse().sort((a, b) => b.at.localeCompare(a.at));
  const out: ActivityEvent[] = [];
  for (const ev of events) {
    const prev = out[out.length - 1];
    if (
      prev &&
      ev.kind === "task.edited" &&
      prev.kind === "task.edited" &&
      prev.ref === ev.ref &&
      Date.parse(prev.at) - Date.parse(ev.at) < COLLAPSE_MS
    ) {
      const [newer, older] = [prev, ev].map((e) => ({ fields: (e.detail ?? "").split(", ").filter(Boolean), due: e.due }));
      prev.detail = [...new Set([...newer.fields, ...older.fields])].join(", ");
      prev.due = dueOver(older, newer);
      if (!prev.due) delete prev.due;
      continue;
    }
    out.push({ ...ev });
  }
  return q.limit ? out.slice(0, q.limit) : out;
}
