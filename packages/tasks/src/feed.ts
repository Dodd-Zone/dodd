// The Dodd feed: what changed, newest first, and who did it (docs/dashboard.md, "Feed"). Pure; the reads
// are in apps/control-plane/lib/data/feed.ts.
//
// Every row's id and time come from the record it was made of, never from the window that was read, and the
// pages after the first are read as of the first one's time, so "Show more" neither repeats nor skips a row.

import { createHash } from "node:crypto";
import { dueOver, type ActivityEvent, type DueMove } from "./activity.ts";
import { cutAtWord, plainWords, plainWordsOfCut } from "./excerpt.ts";

export const FEED_TYPES = ["task", "mission", "roadmap", "review", "inbox", "session", "job", "release"] as const;
export type FeedType = (typeof FEED_TYPES)[number];
const WHO = ["me", "agent", "job"] as const;
export type FeedWho = (typeof WHO)[number];
const SINCE_HOURS = { "24h": 24, "7d": 7 * 24, "30d": 30 * 24, "90d": 90 * 24 } as const;

export interface FeedRow {
  /** Stable: the same event has the same id at the next load, and so has a row that stands for several. */
  id: string;
  at: string;
  type: FeedType;
  title: string;
  detail: string | null;
  /** null: the record doesn't show it. */
  who: FeedWho | null;
  whoLabel: string | null;
  /** The canonical project key. */
  project: string | null;
  href: string | null;
  /** What happened, as the record says it, never from the title: the log's own kind, "area.verb". */
  event: string;
  /** The record it is about, as its store names it: T-0002, a question's id, inbox/<file>, a job, a session. null for several sessions. */
  ref: string | null;
  /** What changed, where the record says it; a status by its id. */
  change: FeedChange;
}
/** `due`: a task's due date before and after, where the line says it. */
export type FeedChange = { from: string; to: string } | { fields: string[]; due?: DueMove } | null;
export interface FeedUnread { source: string; reason: string }
export interface Feed { rows: FeedRow[]; next: string | null; partial: boolean; unread: FeedUnread[] }
export interface FeedQuery {
  type?: FeedType[] | null;
  /** Project keys; "none" is a row without one. */
  project?: string[] | null;
  who?: FeedWho[] | null;
  since?: keyof typeof SINCE_HOURS | null;
  q?: string | null;
  /** `next` of the page before. */
  before?: string | null;
  limit?: number | null;
}

/** What an event names, to find its project. */
export interface FeedAbout { kind: "task" | "mission" | "roadmap" | "question" | "project" | "session"; ref: string }
/** A row before its project is known. `hidden`: it only keeps another record of the same event out.
 *  `repeats`: a line of the log that may come again with the same id. `untitled`: a session that nothing names.
 *  `unlisted`: a session the agents' list leaves out; it stands here only for a line of the log about it. `where`:
 *  the repository or folder it started in. `project`: known already. */
export type FeedDraft = Omit<FeedRow, "project"> & { about?: FeedAbout; hidden?: boolean; repeats?: boolean; untitled?: boolean; unlisted?: boolean; where?: string; project?: string | null } & FeedSaid;
/** What the line stored, for the loader to check the row against its record. `choice`: the answer or the
 *  reason of a line that doesn't say which of the two it is. */
interface FeedSaid { captured?: string; categories?: ActivityEvent["categories"]; choice?: string }

const PAGE = 50;
/** What the route allows, and what the page's own loader allows (its "Show more" raises the limit). */
export const FEED_ROUTE_LIMIT = 100;
export const FEED_LOAD_LIMIT = 500;

const HARNESS: Record<string, string> = { claude: "Claude Code", "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity", grok: "Grok", "remote-grok": "Grok" };
const SCRIPTS: Record<string, string> = { cli: "Command line", api: "API", dodd: "Dodd" };
/** The `<where>` of a session's address. */
const WHERE: Record<string, string> = { "claude-code": "claude", codex: "codex", antigravity: "antigravity" };

const line = (s: string, max = 300) => cutAtWord(s, max);
const iso = (v: unknown): string | null => { const ms = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
const enc = encodeURIComponent;
const sessionId = (where: string, id: string) => `session:${where}:${id}`;
export const sessionHref = (where: string, id: string) => `/sessions?session=${where}:${enc(id)}`;

/** An error may quote a path of this computer: only its last name stays. An apostrophe inside a name
 *  ("O'Brien") doesn't end the path. */
export const noPaths = (text: string) =>
  text
    .replace(/file:\/\/\/?(?=[A-Za-z]:)|file:\/\/(?=\/)/g, "")
    .replace(/(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|(?<=^|[\s'"(=:,[<`])\/(?=[^\s/'"]+\/))(?:[^'"]|'(?=\w))*/g, (found) => found.replace(/[\\/]+$/, "").split(/[\\/]/).pop()!);

/** The kinds whose detail is "<from> -> <to>". */
const STATUS_KINDS = new Set(["task.status", "mission.status", "roadmap.step"]);

/** One word of an older note line: "title", "content" or a property's name. A rename holds spaces. */
const NOTE_PART = /^[a-z][a-z0-9_-]*$/i;

/** The dates of a due date that moved; a line that says them in another way says nothing. */
function dueOf({ due }: ActivityEvent): DueMove | undefined {
  if (!due || typeof due !== "object") return undefined;
  const { from, to } = due;
  return (from === null || typeof from === "string") && (to === null || (typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to) && Number.isFinite(Date.parse(to)))) ? { from, to } : undefined;
}

/** What changed, where the line says it: a status from one to another, or the fields that were edited. */
function changeOf(e: ActivityEvent): FeedChange {
  const detail = typeof e.detail === "string" ? e.detail : "";
  if (STATUS_KINDS.has(e.kind)) {
    // Without "$", which is slow on a long text of arrows: that all of it matches is asked afterwards.
    const m = /^(.+?) -> (.+)/.exec(detail);
    return m && m[0].length === detail.length ? { from: m[1]!, to: m[2]! } : null;
  }
  if (e.kind === "task.edited") {
    const fields = detail ? detail.split(", ") : [];
    const due = fields.includes("due") ? dueOf(e) : undefined;
    return fields.length ? { fields, ...(due ? { due } : {}) } : null;
  }
  if (e.kind !== "inbox.edited") return null;
  if (Array.isArray(e.fields)) return { fields: e.fields.map(String) };
  // An older line has words only: split where they can mean one thing.
  const parts = detail.split(", ");
  if (!parts.every((p) => NOTE_PART.test(p))) return null;
  return { fields: parts.map((p) => (p === "title" ? p : p === "content" ? "text" : `property:${p}`)) };
}

/** What a comment says, without markdown's marks. A line says so where it has none (what was code may look like them). An older one was cut after so many characters, with nothing to show it. */
function commentOf(detail: string, plain: boolean): string {
  if (plain) return detail;
  const [, by, text] = /^([^:]+): ([\s\S]*)$/.exec(detail) ?? [];
  if (!by || text === undefined) return detail;
  const answer = by === "dodd" ? /^(?:answer to|withdrew) \S+ \(revision \d+\): ([\s\S]*)$/.exec(text)?.[1] : undefined;
  return `${by}: ${(answer === undefined ? text.length === 140 : answer.length === 120) ? plainWordsOfCut(text) : plainWords(text)}`;
}

/** 0.65.0 and older wrote "answered" for a withdrawal too, and "enabled" for switching a job off. */
function saidBy(e: ActivityEvent): Pick<FeedDraft, "event"> & FeedSaid {
  const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const stored = e.categories && typeof e.categories === "object" ? { from: text(e.categories.from), to: text(e.categories.to) } : undefined;
  const kept = { ...(text(e.captured) ? { captured: e.captured } : {}), ...(stored ? { categories: stored } : {}) };
  // Neither is claimed until the loader has asked the question.
  if (e.kind === "decision.answered" && e.outcome !== "answered") return { event: "decision.closed", choice: String(e.detail ?? ""), ...kept };
  // The writer's own ending, after the job's name.
  if (e.kind === "job.enabled" && e.title.endsWith(" switched off")) return { event: "job.disabled", ...kept };
  return { event: e.kind, ...kept };
}

/** A change of status that closes a task, or opens a closed one again, says so. By the categories the line
 *  stored; an older line's statuses are looked up with `now`, and both must still be there. */
export function feedTaskStatus(row: FeedDraft, now: (status: string) => string | undefined): FeedDraft {
  const c = row.change;
  if (row.event !== "task.status" || !c || !("from" in c)) return row;
  const { from, to } = row.categories ?? { from: now(c.from), to: now(c.to) };
  if (!from || !to || (from === "closed") === (to === "closed")) return row;
  return { ...row, event: to === "closed" ? "task.closed" : "task.reopened" };
}

/** Never "me" by guess: only what the dashboard's own page sent. A script or an unknown writer is null. */
function whoOf(e: ActivityEvent): [FeedWho | null, string | null] {
  const actor = String(e.actor ?? "");
  if (actor === "dodd") return [null, SCRIPTS.dodd!];
  if (e.via === "mcp") return ["agent", HARNESS[actor] ?? (actor || null)];
  if (actor === "scheduler") return ["job", "Scheduler"];
  if (actor === "dashboard") {
    if (e.via === "page") return ["me", null];
    const job = e.kind === "decision.asked" ? /^by job (.+)$/.exec(e.detail ?? "") : null;
    return job ? ["job", job[1]!] : [null, null];
  }
  if (actor === "hook") {
    const harness = /\(([\w-]+)\)/.exec(e.title)?.[1] ?? "claude-code";
    return ["agent", HARNESS[harness] ?? harness];
  }
  return HARNESS[actor] ? ["agent", HARNESS[actor]!] : [null, SCRIPTS[actor] ?? null];
}

/** Where one line of the log belongs; null: a kind this version doesn't know. */
function placed(e: ActivityEvent): Pick<FeedDraft, "type" | "href" | "about"> | null {
  const ref = e.ref ?? "";
  const area = e.kind.slice(0, e.kind.indexOf("."));
  const history = (item: string) => `/review?tab=history&item=${enc(item)}`;
  switch (area) {
    case "task": return { type: "task", href: e.kind === "task.deleted" ? e.href ?? null : `/tasks?task=${enc(ref)}`, about: { kind: "task", ref } };
    case "tasks": return { type: "task", href: "/tasks/settings" };
    case "mission": return { type: "mission", href: `/missions/${enc(ref)}`, about: { kind: "mission", ref } };
    case "roadmap": return { type: "roadmap", href: e.href ?? null, about: { kind: "roadmap", ref: ref.split("#")[0]! } };
    // A question that still waits isn't in the history yet.
    case "decision": return { type: "review", href: e.kind === "decision.asked" ? "/review" : history(`question:${ref}`), about: { kind: "question", ref } };
    case "review": {
      const update = /^update:(.+)\/[^/]+$/.exec(ref);
      return { type: "review", href: history(ref), ...(update ? { about: { kind: "project" as const, ref: update[1]! } } : {}) };
    }
    case "outcome": return { type: "review", href: null };
    // A rejected report is deleted, and its line names none.
    case "feedback": return { type: "review", href: ref ? history(`feedback:${ref}`) : null };
    case "inbox": return { type: "inbox", href: e.kind === "inbox.deleted" ? "/inbox" : `/inbox?note=${enc(ref)}` };
    // Only a start names its agent; for the others the loader looks it up.
    case "session": return { type: "session", href: null, about: { kind: "session", ref } };
    case "job": return { type: "job", href: `/system?job=${enc(ref)}` };
    case "jobs": return { type: "job", href: "/system" };
    default: return null;
  }
}

/** A burst of edits to one task reads as one row (as in readActivity). Counted from the first edit and
 *  listed at its time, so a later edit neither moves the row nor changes which row an earlier one is in. */
const COLLAPSE_MS = 15 * 60 * 1000;
/** Decisions an item can get once: a repeated request records the same one again. */
const ONCE = new Set(["review.rejected", "review.declined", "review.merged", "review.task", "review.lesson", "review.issue", "review.done"]);

/** The rows of one month of the log. A line that doesn't parse is left out. */
export function feedLogRows(text: string): FeedDraft[] {
  const events: { e: ActivityEvent; raw: string }[] = [];
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    try {
      const e = JSON.parse(raw) as ActivityEvent;
      const at = iso(e?.at);
      const texts = [e?.ref, e?.href].every((v) => v === undefined || v === null || typeof v === "string");
      if (at && texts && typeof e.kind === "string" && typeof e.title === "string") events.push({ e: { ...e, at }, raw: raw.trim() });
    } catch {
      /* a torn or hand-edited line */
    }
  }
  events.sort((a, b) => a.e.at.localeCompare(b.e.at));
  const out: FeedDraft[] = [];
  let burst: { row: FeedDraft; key: string; from: number } | null = null;
  for (const { e, raw } of events) {
    const key = e.kind === "task.edited" ? JSON.stringify([e.ref, e.actor, e.via]) : null;
    if (burst && key === burst.key && Date.parse(e.at) - burst.from < COLLAPSE_MS) {
      const [older, newer] = [burst.row.change, changeOf(e)].map((c) => (c && "fields" in c ? c : { fields: [] }));
      const fields = [...new Set([...older!.fields, ...newer!.fields])].filter(Boolean);
      const due = dueOver(older!, newer!);
      Object.assign(burst.row, { title: line(e.title), detail: line(fields.join(", ")), change: fields.length ? { fields, ...(due ? { due } : {}) } : null });
      continue;
    }
    burst = null;
    const place = placed(e);
    if (!place) continue;
    const [who, whoLabel] = whoOf(e);
    let id = `log:${createHash("sha1").update(raw).digest("hex").slice(0, 16)}`;
    let started: Pick<FeedDraft, "untitled" | "where"> = {};
    const repeats = ONCE.has(e.kind) || e.kind === "session.started";
    if (ONCE.has(e.kind)) id = `${e.kind}:${e.ref}`;
    if (e.kind === "session.started") {
      // The same id as the session store's row, so the start is listed once.
      const where = WHERE[/\(([\w-]+)\)/.exec(e.title)?.[1] ?? ""] ?? "claude";
      id = sessionId(where, e.ref ?? "");
      place.href = sessionHref(where, e.ref ?? "");
      // Looked for in the last line alone, so the pattern needs no "$", which is slow on a long title.
      const last = e.title.split(/[\n\r\p{Zl}\p{Zp}]/u).at(-1)!;
      started = { untitled: true, where: / started \([\w-]+\) in (.+)/.exec(last)?.[1] };
    }
    // Before they are cut to one line: a heading or a list is one only at the start of its line.
    const words = e.kind.startsWith("decision.") ? plainWords : e.kind === "task.comment" ? (text: string) => commentOf(text, e.plain === true) : String;
    const row: FeedDraft = { id, at: e.at, title: line(e.kind === "task.comment" ? e.title : words(e.title)), detail: e.detail ? line(words(String(e.detail))) : null, who, whoLabel, ...place, ...started, ...(repeats ? { repeats } : {}), ...saidBy(e), ref: e.ref || null, change: changeOf(e) };
    out.push(row);
    if (key) burst = { row, key, from: Date.parse(e.at) };
  }
  return out;
}

export interface FeedRun {
  id: string | number;
  job: string;
  name: string;
  status: string;
  degraded?: boolean | null;
  trigger: string;
  error?: string | null;
  at: string;
}

/** What comes again and again is one row for each of these spans of the clock: the clean scheduled runs of a job
 *  ("ran 6 times"), its runs that failed with the same words, and sessions that nothing names. */
export const FOLD_MS = 6 * 3600 * 1000;
const spanOf = (at: string) => Math.floor(Date.parse(at) / FOLD_MS);
const clock = (at: string) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The lines of an error that say why: the first, and where that is empty or ends with ":" ("Command failed:") the next, too. */
function reasonOf(error: string | null | undefined): string[] {
  const lines = (error ?? "").split("\n").map((l) => l.trim()).filter((l) => /[\p{L}\p{N}]/u.test(l));
  const last = lines.findIndex((l) => !l.endsWith(":"));
  return last < 0 ? lines : lines.slice(0, last + 1);
}

/** `asOf`: runs that ended later are left out before folding, so that a folded row doesn't move between pages. */
export function feedRunRows(runs: FeedRun[], asOf?: string): FeedDraft[] {
  const out: FeedDraft[] = [];
  const groups = new Map<string, { row: FeedDraft; n: number; name: string; word: string; first: string; from: number; to: number }>();
  const ended = new Map<string, number>();
  for (const r of [...runs].sort((a, b) => a.at.localeCompare(b.at))) {
    const at = iso(r.at);
    if (!at || (asOf && at > asOf)) continue;
    const nth = (ended.get(r.job) ?? 0) + 1;
    ended.set(r.job, nth);
    const clean = r.status === "success" && !r.degraded;
    const word = clean ? "ran" : r.status === "success" ? "ran degraded" : r.status === "skipped" ? "skipped" : "failed";
    const event = clean ? "job.ran" : r.status === "success" ? "job.degraded" : r.status === "skipped" ? "job.skipped" : "job.failed";
    const reason = clean ? [] : reasonOf(r.error);
    const said = clean ? (r.trigger !== "cron" ? r.trigger : "") : reason.map(noPaths).join(" ");
    const row: FeedDraft = {
      id: `run:${r.job}:${r.id}`, at, type: "job", title: line(`${r.name} ${word}`), detail: said ? line(said) : null,
      who: "job", whoLabel: r.job, href: `/system?job=${enc(r.job)}&run=${enc(String(r.id))}`, event, ref: r.job, change: null,
    };
    if (clean && r.trigger !== "cron") {
      out.push(row);
      continue;
    }
    // Another error is another row, by the whole of its stored words: two paths can look the same in the row.
    const key = `${r.job}:${spanOf(at)}${clean ? "" : `:${createHash("sha1").update([event, ...reason].join("\n")).digest("hex").slice(0, 8)}`}`;
    const seen = groups.get(key);
    if (!seen) groups.set(key, { row: { ...row, id: `run:${key}` }, n: 1, name: r.name, word, first: at, from: nth, to: nth });
    else Object.assign(seen, { n: seen.n + 1, to: nth, row: { ...seen.row, at, href: row.href } });
  }
  for (const { row, n, name, word, first, from, to } of groups.values()) {
    if (n === 1) {
      out.push(row);
      continue;
    }
    const clean = row.event === "job.ran";
    // Runs that ended another way in between have their own rows; the number says that there were some.
    const all = to - from + 1;
    out.push({
      ...row, title: line(`${name} ${word} ${n}${!clean && all > n ? ` of ${all}` : ""} times`),
      detail: `since ${clock(first)}${row.detail ? `: ${row.detail}` : ""}`,
      // No single run is what the row is about.
      ...(clean ? {} : { href: `/system?job=${enc(row.ref!)}` }),
    });
  }
  return out;
}

export interface FeedSession {
  sessionId: string;
  /** "claude", "codex" or "antigravity". */
  agent: string;
  at: string;
  label?: string | null;
  /** A job's run (its own row) or a session with nothing in it. */
  hidden?: boolean;
  /** Short of what the agents' own list shows: it names a start that the log has, and is no row by itself. */
  unlisted?: boolean;
}

/** What a reader of the agents' files says for "no title", and what a harness wrote in the place of a person. */
const NO_TITLE = /^(?:\((?:empty session|no label)\)$|<\/?(?:command-|local-command|bash-|system-reminder|task-notification)|Caveat: The messages below were generated by the user|\[Request interrupted by user)/;

export function feedSessionRows(sessions: FeedSession[]): FeedDraft[] {
  return sessions.flatMap((s) => {
    const at = iso(s.at);
    if (!at) return [];
    const label = s.label?.trim() && !NO_TITLE.test(s.label.trim()) ? s.label : "";
    return [{
      id: sessionId(s.agent, s.sessionId), at, type: "session" as const, title: line(label || `Session ${s.sessionId.slice(0, 8)}`, 200), detail: null,
      who: "agent" as const, whoLabel: HARNESS[s.agent] ?? s.agent, href: sessionHref(s.agent, s.sessionId),
      about: { kind: "session" as const, ref: s.sessionId }, ...(s.hidden ? { hidden: true } : {}), ...(s.unlisted ? { unlisted: true } : {}), ...(label ? {} : { untitled: true }), event: "session.started", ref: s.sessionId, change: null,
    }];
  });
}

/** An update receipt, as ops/scripts/update.mjs (source "updater") or upgrade.mjs (source "cli") wrote it. */
export interface FeedReceipt {
  source?: string;
  state?: string;
  at?: string;
  startedAt?: string;
  attempt?: string;
  parentAttempt?: string | null;
  what?: string[];
  before?: { name: string; version: string | null }[];
  after?: { name: string; version: string | null }[];
}

/** A receipt that can be read at all; the loader names one that can't. */
export function isFeedReceipt(value: unknown): value is FeedReceipt {
  const r = value as { what?: unknown; before?: unknown; after?: unknown } | null;
  const changes = (list: unknown) => list === undefined || list === null || (Array.isArray(list) && list.every((c) => typeof c?.name === "string"));
  return !!r && typeof r === "object" && !Array.isArray(r) && (r.what === undefined || r.what === null || Array.isArray(r.what)) && changes(r.before) && changes(r.after);
}

/** The installed releases: one row for an update, also when it left two receipts. */
export function feedReleaseRows(receipts: FeedReceipt[]): FeedDraft[] {
  const updates = receipts.filter((r) => r.source === "updater" && r.state === "updated" && Array.isArray(r.what) && r.what.length);
  const rows = new Map<string, FeedDraft>();
  const add = (key: string, attempt: string | undefined, at: string | null, changes: { name: string; from: string | null; to: string }[]) => {
    if (!at || !changes.length) return;
    const core = changes.find((c) => c.name === "core");
    const title = core ? `Installed core ${core.to}` : changes.length === 1 ? `Installed ${changes[0]!.name} ${changes[0]!.to}` : `Installed ${changes.length} pack releases`;
    rows.set(key, {
      id: `release:${key}`, at, type: "release", title, detail: line(changes.map((c) => `${c.name} ${c.from ?? "new"} -> ${c.to}`).join(", ")),
      who: null, whoLabel: null, href: "/system?tab=versions", event: "release.installed", ref: attempt ?? null, change: null,
    });
  };
  for (const u of updates) {
    add(u.attempt ?? u.at!, u.attempt, iso(u.at), u.what!.flatMap((w) => {
      const m = /^(\S+) (\S+) -> (\S+)$/.exec(String(w));
      return m ? [{ name: m[1]!, from: m[2]!, to: m[3]! }] : [];
    }));
  }
  for (const r of receipts) {
    if (r.source !== "cli" || r.state !== "updated" || r.parentAttempt) continue;
    const at = iso(r.at);
    // The upgrade a one-click update ran itself, from before receipts named their attempt.
    if (!at || updates.some((u) => (iso(u.startedAt) ?? "~") <= at && at <= (iso(u.at) ?? ""))) continue;
    add(`cli:${at}`, r.attempt, at, (r.after ?? []).flatMap((a) => {
      const from = r.before?.find((b) => b.name === a.name)?.version ?? null;
      return a.version && a.version !== from ? [{ name: a.name, from, to: a.version }] : [];
    }));
  }
  return [...rows.values()];
}

/** The last row of a page, and when the first page was read. */
interface Cursor { at: string; id: string; asOf: string }
const cursorOf = (c: Cursor) => Buffer.from(JSON.stringify([c.at, c.id, c.asOf])).toString("base64url");
export function parseFeedCursor(text: string): Cursor | null {
  try {
    const [at, id, asOf] = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as unknown[];
    const time = (v: unknown): v is string => typeof v === "string" && iso(v) === v;
    return time(at) && typeof id === "string" && time(asOf) ? { at, id, asOf } : null;
  } catch {
    return null;
  }
}

/** The time this page is read as of: the first page's. */
export const feedAsOf = (query: FeedQuery, now = new Date()) => (query.before ? parseFeedCursor(query.before)?.asOf : undefined) ?? now.toISOString();

const EPOCH = new Date(0).toISOString();
const floorOf = (query: FeedQuery, now: Date) => (query.since ? new Date(now.getTime() - SINCE_HOURS[query.since] * 3600_000).toISOString() : EPOCH);

/** How far back to read, step by step, until a page is full: each entry is the oldest time of one read. */
export function feedWindows(query: FeedQuery, now = new Date()): string[] {
  const floor = floorOf(query, now);
  const top = Date.parse((query.before ? parseFeedCursor(query.before)?.at : null) ?? now.toISOString());
  return [...[31, 93, 366].map((days) => new Date(top - days * 86_400_000).toISOString()).filter((at) => at > floor), floor];
}

/** Which of the stores beside the log can give a row for this query. */
export function feedSources(query: FeedQuery): { log: boolean; runs: boolean; sessions: boolean; releases: boolean } {
  const type = (t: FeedType) => !query.type?.length || query.type.includes(t);
  const who = (w: FeedWho) => !query.who?.length || query.who.includes(w);
  return {
    log: !query.type?.length || query.type.some((t) => t !== "release"),
    runs: type("job") && who("job"),
    sessions: type("session") && who("agent"),
    releases: type("release") && !query.who?.length,
  };
}

/** Records that are searched by their id, too: a task by "T-0001" also when its row says "ATLAS-7". */
const NUMBERED = new Set<string>(["task", "session", "mission"]);

/** A row's own words once more, by what its record says now: buildFeed asks it only for the rows it needs. */
export type FeedNames = (d: FeedDraft) => FeedDraft;

/** The words in which a page shows a row, for its search. */
export type FeedSays = (row: Omit<FeedRow, "project">) => string;

/** A status as people read it: the label the settings give it, else its id as words ("on-hold" is "On hold"). */
export function statusWord(id: string, statuses: readonly { id: string; label: string }[] = []): string {
  const words = id.replace(/[-_]+/g, " ").trim();
  return statuses.find((s) => s.id === id)?.label ?? (words.charAt(0).toUpperCase() + words.slice(1));
}

/** Sessions that nothing names are one row for each span of the clock; one alone stays as it is. */
function foldSessions(rows: FeedDraft[], projectOf: (d: FeedDraft) => string | null): FeedDraft[] {
  const spans = new Map<number, FeedDraft[]>();
  for (const d of rows) {
    if (d.event !== "session.started" || !d.untitled) continue;
    const span = spans.get(spanOf(d.at));
    if (span) span.push(d);
    else spans.set(spanOf(d.at), [d]);
  }
  const folded = new Map([...spans].filter(([, all]) => all.length > 1));
  if (!folded.size) return rows;
  const same = <T>(all: FeedDraft[], of: (d: FeedDraft) => T): T | null => (all.every((d) => of(d) === of(all[0]!)) ? of(all[0]!) : null);
  return [
    ...rows.filter((d) => !(d.event === "session.started" && d.untitled && folded.has(spanOf(d.at)))),
    ...[...folded].map(([span, all]): FeedDraft => {
      const [first, last] = all.reduce(([a, b], d) => [d.at < a ? d.at : a, d.at > b ? d.at : b], [all[0]!.at, all[0]!.at]);
      const where = same(all, (d) => d.where ?? null);
      return {
        id: `sessions:${span}`, at: last, type: "session", title: line(`${all.length} sessions started${where ? ` in ${where}` : ""}`), detail: `since ${clock(first)}`,
        who: "agent", whoLabel: same(all, (d) => d.whoLabel), project: same(all, projectOf), href: null, event: "session.started", ref: null, change: null,
      };
    }),
  ];
}

/** One page. `drafts` hold everything read, of which rows older than `readFrom` wait for a longer read. Of two
 *  with one id the first counts, but of two lines of the log that repeat one the newest. */
export function buildFeed(drafts: FeedDraft[], unread: FeedUnread[], query: FeedQuery, projectOf: (about: FeedAbout) => string | null, now = new Date(), readFrom = EPOCH, nameOf: FeedNames = (d) => d, saidOf: FeedSays = () => ""): Feed {
  const since = floorOf(query, now);
  const floor = since > readFrom ? since : readFrom;
  const after = query.before ? parseFeedCursor(query.before) : null;
  const needle = query.q?.trim().toLowerCase();
  const limit = Math.min(FEED_LOAD_LIMIT, Math.max(1, Math.floor(query.limit || PAGE)));
  const byId = new Map<string, FeedDraft>();
  for (const d of drafts) {
    if (after && d.at > after.asOf) continue;
    const first = byId.get(d.id);
    // A session can stand in two folders of the agents' files: the one that their list shows counts.
    const listed = first?.unlisted && !d.repeats && !d.unlisted;
    if (!first || listed || (first.repeats && d.repeats && d.at > first.at)) byId.set(d.id, d);
    // The store's row of a start that the log has, too: that line knows where, and that somebody began it.
    else if (!first.repeats && d.repeats && d.event === "session.started") byId.set(d.id, { ...first, unlisted: false, where: d.where, ...(first.untitled ? { title: d.title } : {}) });
  }
  const known = new Map<string, string | null>();
  const project = (d: FeedDraft) => {
    if (d.project !== undefined || !d.about) return d.project ?? null;
    const key = `${d.about.kind}:${d.about.ref}`;
    if (!known.has(key)) known.set(key, projectOf(d.about));
    return known.get(key)!;
  };
  // The sessions of a row for several were asked one by one; together they may have no project.
  const asked = (d: FeedDraft) => !query.project?.length || d.project !== undefined || query.project.includes(project(d) ?? "none");
  // A row for several needs all of its span, also what lies before the range or on the page before.
  const from = floor === EPOCH ? floor : new Date(Date.parse(floor) - FOLD_MS).toISOString();
  const named = (d: FeedDraft): FeedDraft => {
    const now = nameOf(d);
    return { ...now, title: line(now.title), detail: now.detail && line(now.detail) };
  };
  /** What a search looks at: the row's words, also as the page says them, and the number that a name has taken the place of. */
  const words = (was: FeedDraft, d: FeedDraft) =>
    [saidOf(d), d.title, d.detail, d.whoLabel, d.change && "to" in d.change ? d.change.to : "", d.about && NUMBERED.has(d.about.kind) ? d.ref : "", d.event === "inbox.triaged" ? was.detail : ""].join(" ").toLowerCase();
  let rows = [...byId.values()].filter((d) => !d.hidden && !d.unlisted && d.at >= from
    && (!query.type?.length || query.type.includes(d.type))
    && (!query.who?.length || (d.who !== null && query.who.includes(d.who))));
  // Who searches, or asks for sessions, finds each one.
  if (!needle && !query.type?.includes("session")) {
    rows = rows.map((d) => (d.untitled ? named(d) : d));
    rows = foldSessions(rows.filter((d) => !d.untitled || asked(d)), project);
  }
  rows = rows.filter((d) => d.at >= floor && (!after || d.at < after.at || (d.at === after.at && d.id < after.id)));
  const matching = (needle ? rows.flatMap((was) => { const d = named(was); return words(was, d).includes(needle) ? [d] : []; }) : rows)
    .filter(asked)
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.at < b.at ? 1 : -1));
  const page = matching.slice(0, limit);
  return {
    rows: (needle ? page : page.map(named)).map((d) => ({ id: d.id, at: d.at, type: d.type, title: d.title, detail: d.detail, who: d.who, whoLabel: d.whoLabel, project: project(d), href: d.href, event: d.event, ref: d.ref, change: d.change })),
    next: matching.length > limit ? cursorOf({ ...page[page.length - 1]!, asOf: feedAsOf(query, now) }) : null,
    partial: unread.length > 0,
    unread,
  };
}

/** The route's query, or why it is refused. */
export function parseFeedQuery(params: URLSearchParams): { query: FeedQuery } | { error: string } {
  const list = (name: string) => (params.get(name) ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const type = list("type"), who = list("who"), since = params.get("since"), before = params.get("before"), limit = params.get("limit");
  if (type.some((t) => !(FEED_TYPES as readonly string[]).includes(t))) return { error: `type is one or more of: ${FEED_TYPES.join(", ")}` };
  if (who.some((w) => !(WHO as readonly string[]).includes(w))) return { error: `who is one or more of: ${WHO.join(", ")}` };
  if (since && !Object.hasOwn(SINCE_HOURS, since)) return { error: `since is one of: ${Object.keys(SINCE_HOURS).join(", ")}` };
  if (before && !parseFeedCursor(before)) return { error: "before is the `next` of the page before" };
  if (limit !== null && !(/^\d+$/.test(limit) && Number(limit) >= 1 && Number(limit) <= FEED_ROUTE_LIMIT)) return { error: `limit is 1 to ${FEED_ROUTE_LIMIT}` };
  return {
    query: {
      type: type as FeedType[], who: who as FeedWho[], project: list("project"), since: (since || null) as FeedQuery["since"],
      q: params.get("q")?.slice(0, 200) ?? null, before, limit: limit === null ? null : Number(limit),
    },
  };
}
