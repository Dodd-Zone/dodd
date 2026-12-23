// What the agent tools keep about their own schedules, turned into one row each. Pure: lib/data/outside-schedules.ts
// reads the files. Each parser answers null for an entry in a form it doesn't know, never a guess. The forms are the
// ones the tools' own apps write: Claude Code's desktop scheduled tasks, Codex's automations, T3 Code's scheduled tasks.
// Pinned by scripts/outside-schedules.selftest.ts.

import { nextFireIso, type JobDefinition } from "@dodd/jobs";

/** One schedule as a tool stores it; `prompt` still whole. */
export interface Found {
  id: string;
  title: string;
  prompt: string | null;
  words: string;
  cron: string | null;
  zone: string | null;
  on: boolean;
  nextRun: string | null;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: number) => String(n).padStart(2, "0");

/** `days`: 0 is Sunday; null is every day. */
export function atWords(hour: number, minute: number, days: readonly number[] | null): string {
  const set = [...new Set((days ?? []).map((d) => d % 7))].sort((a, b) => a - b);
  const which = !set.length || set.length === 7 ? "Daily" : set.join() === "1,2,3,4,5" ? "Weekdays"
    : set.length === 1 ? `${DAYS[set[0]!]}s` : set.map((d) => DAYS[d]!.slice(0, 3)).join(", ");
  return `${which} at ${two(hour)}:${two(minute)}`;
}

export function everyWords(ms: number): string {
  const [size, unit] = ms % 86_400_000 === 0 ? [86_400_000, "day"] : ms % 3_600_000 === 0 ? [3_600_000, "hour"]
    : ms % 60_000 === 0 ? [60_000, "minute"] : [1000, "second"];
  const n = Math.round(ms / (size as number));
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}

/** A moment, on this computer's clock. */
export function onceWords(at: number): string {
  const d = new Date(at);
  return `Once on ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const DAY_NAMES = DAYS.map((d) => d.slice(0, 3).toLowerCase());

/** The days of a cron field such as "1-5" or "mon,thu"; null when it says something else. */
function cronDaysOf(field: string): number[] | null {
  const days: number[] = [];
  for (const part of field.toLowerCase().split(",")) {
    const m = /^(\d|[a-z]{3})(?:-(\d|[a-z]{3}))?$/.exec(part);
    const num = (s: string) => (/\d/.test(s) ? Number(s) : DAY_NAMES.indexOf(s));
    const from = m ? num(m[1]!) : -1;
    const to = m?.[2] ? num(m[2]) : from;
    if (from < 0 || to < from || to > 7) return null;
    for (let d = from; d <= to; d++) days.push(d);
  }
  return days;
}

/** A five-field cron in words; one that has no plain words is shown as it is. */
export function cronWords(cron: string): string {
  const [min = "", hour = "", dom = "", mon = "", dow = "", ...rest] = cron.trim().split(/\s+/);
  const plain = `Cron ${cron.trim()}`;
  if (!dow || rest.length || mon !== "*") return plain;
  const num = (s: string) => /^\d+$/.test(s);
  const step = (s: string, of: number) => {
    const n = Number(/^\*\/(\d+)$/.exec(s)?.[1]);
    return n > 0 && of % n === 0 ? n : null;
  };
  const past = min === "0" ? "" : ` at :${min.padStart(2, "0")}`;
  if (dom === "*" && dow === "*") {
    if (hour === "*" && min === "*") return everyWords(60_000);
    if (hour === "*" && step(min, 60)) return everyWords(step(min, 60)! * 60_000);
    if (hour === "*" && num(min)) return `${everyWords(3_600_000)}${past}`;
    if (step(hour, 24) && num(min)) return `${everyWords(step(hour, 24)! * 3_600_000)}${past}`;
  }
  if (!num(min) || !num(hour)) return plain;
  if (num(dom) && dow === "*") return `Monthly on day ${dom} at ${two(Number(hour))}:${two(Number(min))}`;
  const days = dow === "*" ? null : cronDaysOf(dow);
  return dom !== "*" || (dow !== "*" && !days) ? plain : atWords(Number(hour), Number(min), days);
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The next fire of a cron in a zone (null: this computer's), planned as Dodd plans its own jobs. */
export function nextCron(cron: string, zone: string | null, now: Date): string | null {
  try {
    return nextFireIso({ cron, timezone: zone ?? localZone() } as JobDefinition, now);
  } catch {
    return null;
  }
}

const RRULE_DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** A recurrence rule in words. `cron` is set where the rule is a time of day, to plan the next run with. */
export function rruleWords(rrule: string): { words: string; cron: string | null; zone: string | null } {
  const zone = /DTSTART;TZID=([^:;\r\n]+)/i.exec(rrule)?.[1] ?? (/DTSTART:\d{8}T\d{6}Z/i.test(rrule) ? "UTC" : null);
  const rule = rrule.split(/\r?\n/).map((l) => l.trim().replace(/^RRULE:/i, "")).find((l) => /^FREQ=|;FREQ=/i.test(l)) ?? "";
  const part = new Map(rule.toUpperCase().split(";").map((p) => p.split("=") as [string, string]));
  const custom = { words: "Custom schedule", cron: null, zone };
  if ([...part.keys()].some((k) => k && !["FREQ", "INTERVAL", "BYDAY", "BYHOUR", "BYMINUTE", "BYSECOND", "WKST"].includes(k))) return custom;
  const interval = Number(part.get("INTERVAL") ?? 1);
  const days = part.get("BYDAY")?.split(",").map((d) => RRULE_DAYS.indexOf(d)) ?? null;
  const one = (key: string) => (/^\d{1,2}$/.test(part.get(key) ?? "") ? Number(part.get(key)) : null);
  const hour = one("BYHOUR");
  const minute = part.has("BYMINUTE") ? one("BYMINUTE") : 0;
  if (!(interval >= 1) || days?.some((d) => d < 0) || minute === null || (part.has("BYHOUR") && hour === null)) return custom;
  const onDays = days && new Set(days).size < 7 ? ` on ${days.map((d) => DAYS[d]!.slice(0, 3)).join(", ")}` : "";
  const freq = part.get("FREQ");
  if (freq === "MINUTELY" && hour === null) return { words: `${everyWords(interval * 60_000)}${onDays}`, cron: null, zone };
  if (freq === "HOURLY" && hour === null) return { words: `${everyWords(interval * 3_600_000)}${minute ? ` at :${two(minute)}` : ""}${onDays}`, cron: null, zone };
  if ((freq !== "DAILY" && freq !== "WEEKLY") || interval !== 1 || hour === null || (freq === "WEEKLY" && !days)) return custom;
  return { words: atWords(hour, minute, days), cron: `${minute} ${hour} * * ${days ? days.join(",") : "*"}`, zone };
}

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
/** An id that is one folder name: it is joined into a path. */
export const safeId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_][A-Za-z0-9._ -]{0,127}$/.test(v);

/** An entry of Claude Code's scheduled-tasks.json. The prompt is in its SKILL.md, and a task without its own
 *  name takes that file's; times are this computer's. */
export function claudeSchedule(entry: unknown, now: Date): (Found & { named: boolean }) | null {
  if (!isFields(entry) || !safeId(entry.id) || typeof entry.enabled !== "boolean") return null;
  const { cronExpression: cron, fireAt } = entry;
  const at = typeof fireAt === "string" ? Date.parse(fireAt) : fireAt;
  if ((cron !== undefined && typeof cron !== "string") || (fireAt !== undefined && !Number.isFinite(at))) return null;
  const once = fireAt === undefined ? null : (at as number);
  const on = entry.enabled;
  return {
    id: entry.id,
    title: text(entry.displayName) ?? entry.id,
    named: !!text(entry.displayName),
    prompt: null,
    words: cron ? cronWords(cron) : once !== null ? onceWords(once) : "Only when run by hand",
    cron: cron || null,
    zone: null,
    on,
    nextRun: !on ? null : cron ? nextCron(cron, null, now) : once !== null && once > now.getTime() ? new Date(once).toISOString() : null,
  };
}

/** A Codex automation: a parsed automation.toml, or a row of its database. null: a form Dodd doesn't know;
 *  "deleted": no longer a schedule. `stored` is the next run the database holds, in milliseconds. */
export function codexSchedule(entry: Fields, stored: unknown, now: Date): Found | "deleted" | null {
  const { id, name, rrule, status, version } = entry;
  if (status === "DELETED") return "deleted";
  if (!safeId(id) || typeof rrule !== "string" || (version !== undefined && version !== null && version !== 1)) return null;
  if (status !== "ACTIVE" && status !== "PAUSED" && status !== "DISABLED") return null;
  const { words, cron, zone } = rruleWords(rrule);
  const on = status === "ACTIVE";
  const next = typeof stored === "number" && stored > 0 ? new Date(stored).toISOString() : cron ? nextCron(cron, zone, now) : null;
  return { id, title: text(name) ?? id, prompt: text(entry.prompt), words, cron: null, zone, on, nextRun: on ? next : null };
}

/** A row of T3 Code's scheduled_tasks. */
export function t3Schedule(row: Fields): Found | null {
  const id = text(row.task_id);
  let schedule: unknown;
  try {
    schedule = JSON.parse(String(row.schedule_json));
  } catch {
    return null;
  }
  if (!id || !isFields(schedule) || (row.enabled !== 0 && row.enabled !== 1)) return null;
  const { type, everyMs, timeOfDay, weekdays, runAt } = schedule;
  const time = typeof timeOfDay === "string" ? /^(\d{1,2}):(\d{2})$/.exec(timeOfDay) : null;
  const days = Array.isArray(weekdays) && weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? (weekdays as number[]) : null;
  const words = type === "interval" && typeof everyMs === "number" && everyMs > 0 ? everyWords(everyMs)
    : type === "fixed_time" && time && (weekdays === undefined || days) ? atWords(Number(time[1]), Number(time[2]), days)
    : type === "once" && typeof runAt === "string" && Number.isFinite(Date.parse(runAt)) ? onceWords(Date.parse(runAt))
    : type === "webhook" ? "When a webhook arrives" : null;
  if (!words) return null;
  const on = row.enabled === 1;
  return { id, title: text(row.title) ?? id, prompt: text(row.prompt), words, cron: null, zone: null, on, nextRun: on ? text(row.next_run_at) : null };
}

/** All that leaves of a prompt: its first line, cut at 200 characters. */
export function firstLine(prompt: string | null): string | null {
  const line = prompt?.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  return line ? Array.from(line).slice(0, 200).join("") : null;
}
