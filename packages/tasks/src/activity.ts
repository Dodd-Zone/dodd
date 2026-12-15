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

const actorStorage = new AsyncLocalStorage<string>();

/** Run `fn` with a request-scoped activity actor (used by the shared HTTP MCP server). */
export function withActivityActor<T>(actor: string, fn: () => T): T {
  return actorStorage.run(actor, fn);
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
}

function dirOf(stateDir: string): string {
  return join(stateDir, "activity");
}

/** The workspace's state folder from its content folder (<root>/content -> <root>/.dodd, or the old .jarvis while only that exists). */
export function stateDirOf(contentDir: string): string {
  return workspaceStateDir(dirname(contentDir));
}

export function recordActivity(stateDir: string, ev: Omit<ActivityEvent, "at" | "actor"> & { at?: string; actor?: string }): void {
  try {
    const at = ev.at ?? new Date().toISOString();
    const line: ActivityEvent = { ...ev, at, actor: ev.actor ?? actorStorage.getStore() ?? process.env.DODD_ACTOR ?? "dashboard" };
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
        events.push(ev);
      } catch {
        /* a torn or hand-edited line */
      }
    }
  }
  events.sort((a, b) => b.at.localeCompare(a.at));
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
      const fields = new Set([...(prev.detail ?? "").split(", "), ...(ev.detail ?? "").split(", ")].filter(Boolean));
      prev.detail = [...fields].join(", ");
      continue;
    }
    out.push({ ...ev });
  }
  return q.limit ? out.slice(0, q.limit) : out;
}
