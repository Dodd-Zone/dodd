// Derived facts about a task, shared by the server, the browser and the MCP
// server. Pure: no file system, no YAML, so a client bundle can import it
// (as "@dodd/tasks/derive") without pulling in node-only code.

import type { Task } from "./schema.ts";

type T = Pick<Task, "status" | "owner" | "due" | "scheduled" | "priority" | "updated" | "body"> & Partial<Pick<Task, "category" | "priority_rank" | "broken">>;

/** What a status means, whatever it is called (settings.ts): open (to pick
 *  up), active (in progress), waiting (on someone else), blocked, closed
 *  (finished: done or dropped). */
export const CATEGORIES = ["open", "active", "waiting", "blocked", "closed"] as const;
export type TaskCategory = (typeof CATEGORIES)[number];

// For a task object made without the store (it sets `category` from the
// settings): the built-in statuses.
const BUILTIN: Record<string, TaskCategory> = { todo: "open", doing: "active", waiting: "waiting", blocked: "blocked", done: "closed", dropped: "closed" };

export function categoryOfTask(t: Pick<Task, "status"> & { category?: TaskCategory }): TaskCategory {
  return t.category ?? BUILTIN[t.status] ?? "open";
}

/** Local calendar date (YYYY-MM-DD) for "today" comparisons. */
export function localDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The local calendar day of a stored value: a UTC moment ("...T21:30:00.000Z") is turned into its local day; a plain
 *  day stays as written. Cutting the first ten characters off a moment gives the UTC day, which differs at night. */
export function localDay(value: string): string {
  const at = value.includes("T") ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? localDate(new Date(at)) : value.slice(0, 10);
}

/** True for a YYYY-MM-DD that names a day on the calendar. Date.parse rolls an
 *  overflow over ("2027-02-30" reads as 2 March), so the parts must come back
 *  unchanged: 2028-02-29 passes, 2027-02-29, 2027-02-30 and 2027-04-31 do not. */
export function isCalendarDate(s: string): boolean {
  return dateProblem(s) === null;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Why a string is not a YYYY-MM-DD calendar date, in words for the person who typed it, or null when it is
 *  one: "use YYYY-MM-DD" (20270203, 2027-2-3, ""), "no month 13: use 01 to 12", "not a real date: February
 *  2027 has no day 30". */
export function dateProblem(s: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return "use YYYY-MM-DD";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Years below 1000 are typos ("0026-12-15"), and the dashboard's local Date arithmetic reads 0-99 as 1900-1999.
  if (y < 1000) return `no year ${m[1]}: use a four-digit year from 1000`;
  if (mo < 1 || mo > 12) return `no month ${m[2]}: use 01 to 12`;
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  if (d < 1 || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return `not a real date: ${MONTH_NAMES[mo - 1]} ${m[1]} has no day ${m[3]}`;
  return null;
}

/** Lower-case words joined by "-", for file names. */
export function slugify(title: string, max = 48, fallback = "task"): string {
  const s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.slice(0, max).replace(/-+$/, "") || fallback;
}

/** The text under a "## Brief" heading, up to the next heading of level 1-2. */
export function briefOf(body: string): string {
  const m = body.match(/^##\s+Brief\s*$([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/im);
  return m ? m[1].trim() : "";
}

/** Checklist progress from "- [ ]" / "- [x]" lines, ignoring fenced code. */
export function checklistOf(body: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  let fenced = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+/);
    if (!m) continue;
    total += 1;
    if (m[1] !== " ") done += 1;
  }
  return { done, total };
}

export function isOpen(t: Pick<Task, "status"> & { category?: TaskCategory }): boolean {
  return categoryOfTask(t) !== "closed";
}

export function isOverdue(t: T, today = localDate()): boolean {
  return isOpen(t) && Boolean(t.due) && (t.due as string) < today;
}

export function isDueToday(t: T, today = localDate()): boolean {
  return isOpen(t) && t.due === today;
}

/** Scheduled ("do it on") for today or earlier, still open. */
export function isScheduledNow(t: T, today = localDate()): boolean {
  return isOpen(t) && Boolean(t.scheduled) && (t.scheduled as string) <= today;
}

/** An AI-covered task that can be handed to an agent now: still to do, with a brief, and not scheduled for a
 *  later day. It says nothing about permission to run it. */
export function isReadyForAgent(t: T, today = localDate()): boolean {
  return t.owner === "ai" && categoryOfTask(t) === "open" && !(t.scheduled && t.scheduled > today) && briefOf(t.body).length > 0;
}

const PRIO_RANK: Record<string, number> = { p1: 0, p2: 1, p3: 2 };

/** Broken files first (what they were due is not known), then earliest due, then
 *  priority (its place in the settings list), then most recently updated. */
export function compareTasks(a: T, b: T): number {
  if (!a.broken !== !b.broken) return a.broken ? -1 : 1;
  const da = a.due ?? "9999-99-99";
  const db = b.due ?? "9999-99-99";
  if (da !== db) return da < db ? -1 : 1;
  const pa = a.priority ? a.priority_rank ?? PRIO_RANK[a.priority] ?? 50 : 99;
  const pb = b.priority ? b.priority_rank ?? PRIO_RANK[b.priority] ?? 50 : 99;
  if (pa !== pb) return pa - pb;
  return b.updated.localeCompare(a.updated);
}

/** A calendar date `n` days after `iso` (YYYY-MM-DD). Plain dates in UTC on
 *  purpose: local midnight shifted by the time zone moves a day boundary (in
 *  UTC+4, "today + 7" read as day 6). */
export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A deadline within this many days (or past) is "close": it outranks a plan. */
export const CLOSE_DAYS = 7;

/** Which step of the focus order a task falls in (compareFocus):
 *  1, the deadline is close (overdue or due within CLOSE_DAYS);
 *  2, planned ("scheduled") for today or earlier, deadline not close;
 *  3, everything else. */
export function focusStep(t: Pick<Task, "due" | "scheduled">, today: string, closeDays = CLOSE_DAYS): 1 | 2 | 3 {
  if (t.due && t.due <= addDays(today, closeDays)) return 1;
  if (t.scheduled && t.scheduled <= today) return 2;
  return 3;
}

/** The order to work in: the deadline first, the plan second (Today's week strip
 *  and lists). Step 1 by earliest due, step 2 by earliest planned day, step 3 by
 *  planned day then due; ties by priority, then most recently updated.
 *  Example: A planned today and due on the 20th, B planned the 18th and due the
 *  16th: B comes first, because its deadline is earlier. */
export function compareFocus(a: T, b: T, today: string, closeDays = CLOSE_DAYS): number {
  const sa = focusStep(a, today, closeDays);
  const sb = focusStep(b, today, closeDays);
  if (sa !== sb) return sa - sb;
  const NONE = "9999-99-99";
  const keys = (t: T, s: number) => (s === 1 ? [t.due ?? NONE] : s === 2 ? [t.scheduled ?? NONE] : [t.scheduled ?? NONE, t.due ?? NONE]);
  const ka = keys(a, sa);
  const kb = keys(b, sb);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  const pa = a.priority ? a.priority_rank ?? PRIO_RANK[a.priority] ?? 50 : 99;
  const pb = b.priority ? b.priority_rank ?? PRIO_RANK[b.priority] ?? 50 : 99;
  if (pa !== pb) return pa - pb;
  return b.updated.localeCompare(a.updated);
}

/** The content folder names a task names: its free-text project (how tasks were
 *  filed under a mission before task projects) and its [[links]] ([[slug]],
 *  [[slug|alias]], [[missions/slug]], [[.../slug/README#part]]). The Missions map
 *  puts a task on the card of each mission it names. */
export function slugsNamedBy(t: Pick<Task, "project" | "links">): Set<string> {
  const out = new Set<string>();
  if (t.project) out.add(t.project);
  for (const l of t.links ?? []) {
    const m = /^\[\[([^\]|#]+)/.exec(l.trim());
    if (!m) continue;
    const parts = m[1].trim().replace(/\\/g, "/").replace(/\.md$/i, "").split("/").filter(Boolean);
    if (parts.length > 1 && /^(README|summary)$/i.test(parts[parts.length - 1])) parts.pop();
    if (parts.length) out.add(parts[parts.length - 1]);
  }
  return out;
}
