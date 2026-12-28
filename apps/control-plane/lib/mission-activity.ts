// When something last happened in a mission: the one answer for Missions and for the pages of a project. It takes the days that the work
// itself recorded. The dates of files and folders are no proof: a copy, a fresh checkout or an edit of many files at once sets them all anew.
// Pure. Pinned by scripts/mission-activity.selftest.ts.

import type { Task } from "@dodd/tasks";
import { slugsNamedBy } from "@dodd/tasks/derive";
import { dateInZone, zoneOffsetMinutes } from "./zone-time";

/** The day that a value or a folder's name begins with; undefined where that is no day. A value with a time is on the workspace's day; a day alone is read as midnight in UTC. */
function dayOf(value: unknown, timeZone: string): string | undefined {
  const text = value instanceof Date ? (Number.isNaN(value.getTime()) ? "" : value.toISOString()) : typeof value === "string" ? value.trim() : "";
  const instant = /^\d{4}-\d{2}-\d{2}[T ]\d/.test(text) ? Date.parse(text) : NaN;
  if (instant % 86_400_000) return dateInZone(instant, timeZone);
  const day = /^\d{4}-\d{2}-\d{2}(?!\d)/.exec(text)?.[0];
  const at = day && new Date(`${day}T00:00:00Z`);
  return at && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) ? day : undefined;
}

/** A file's time, but never later than the day its work was recorded for. Without a day the file's time is all there is. */
function within(mtime: number, day: string | undefined, timeZone: string): number {
  if (!day) return mtime;
  const end = Date.parse(`${day}T23:59:59Z`);
  return Math.min(mtime, end - zoneOffsetMinutes(new Date(end), timeZone) * 60_000);
}

/** When a session was logged. `folder`: the name of its folder, which begins with its day. */
export const loggedAt = (folder: string, mtime: number, timeZone: string): number => within(mtime, dayOf(folder, timeZone), timeZone);

/** When the mission itself was last recorded: the latest day at the top of its README or in its folder's name. */
export function recordedAt({ slug, data, mtime }: { slug: string; data: Record<string, unknown>; mtime: number }, timeZone: string): number {
  const days = [data.updated, data.date, data.started, data.created, slug].flatMap((value) => dayOf(value, timeZone) ?? []);
  return within(mtime, days.sort().at(-1), timeZone);
}

/** The latest of the mission itself, its session logs and its tasks, in ms. The first two as the functions above give them. */
export const lastActivityOf = (recorded: number, logs: readonly number[], tasks: readonly Pick<Task, "updated">[]): number =>
  Math.max(recorded, ...logs, ...tasks.map((t) => Date.parse(t.updated) || 0));

/** The tasks of each mission: of those it names, or, when it names none, of the one its project is about. `slugs`: every mission there is. */
export function tasksByMission(tasks: readonly Task[], slugs: readonly string[], homes: ReadonlyMap<string, string>): Map<string, Task[]> {
  const byMission = new Map<string, Task[]>(), known = new Set(slugs);
  for (const t of tasks) {
    const own = [...slugsNamedBy(t)].filter((s) => known.has(s));
    const home = homes.get(t.project ?? "");
    for (const slug of own.length || !home ? own : [home]) {
      const theirs = byMission.get(slug);
      if (theirs) theirs.push(t);
      else byMission.set(slug, [t]);
    }
  }
  return byMission;
}
