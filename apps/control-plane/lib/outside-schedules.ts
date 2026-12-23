// What the agent tools keep about their own schedules, turned into one row each. Pure: lib/data/outside-schedules.ts
// reads the files. Each parser answers null for an entry in a form it doesn't know, never a guess. The forms are the
// ones the tools' own apps write: Claude Code's desktop scheduled tasks, Codex's automations, T3 Code's scheduled tasks.
// Pinned by scripts/outside-schedules.selftest.ts.

import { cronError, nextFireIso, type JobDefinition } from "@dodd/jobs";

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

/** A moment still to come, from a number or a date's text; null for anything else. A stored text never passes. */
function ahead(value: unknown, now: Date): string | null {
  const at = new Date(typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN);
  return at.getTime() > now.getTime() ? at.toISOString() : null;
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

/** DTSTART's line: its clock time, zone and moment; null when it holds anything that isn't understood. */
function startOf(line: string): { hour: number; minute: number; zone: string | null; at: number } | null {
  const m = /^DTSTART((?:;[^;:]*)*):(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)\d\d(Z?)$/i.exec(line);
  if (!m) return null;
  let zone: string | null = m[7] ? "UTC" : null;
  for (const param of m[1]!.split(";").slice(1)) {
    const named = /^TZID=(.+)$/i.exec(param)?.[1];
    if (named && !zone) zone = named;
    else if (!/^VALUE=DATE-TIME$/i.test(param)) return null;
  }
  const [year, month, day, hour, minute] = m.slice(2, 7).map(Number) as [number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  try {
    const clock = new Intl.DateTimeFormat("en-US", { timeZone: zone ?? localZone(), hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    const wall = Date.UTC(year, month - 1, day, hour, minute);
    const shown = Object.fromEntries(clock.formatToParts(wall).map((p) => [p.type, Number(p.value)])) as Record<string, number>;
    const offset = Date.UTC(shown.year!, shown.month! - 1, shown.day, shown.hour, shown.minute) - wall;
    return { hour, minute, zone, at: wall - offset };
  } catch {
    return null; // a zone this runtime doesn't know
  }
}

const RRULE_DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const RRULE_KEYS = ["FREQ", "INTERVAL", "BYDAY", "BYHOUR", "BYMINUTE", "BYSECOND", "WKST"];

/** A recurrence rule in words, only when the whole text is understood: one rule, at most one start, which has been
 *  reached. `cron` is set where the rule is a time of day, to plan the next run with. */
export function rruleWords(rrule: string, now: Date): { words: string; cron: string | null; zone: string | null } {
  const lines = rrule.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  const starts = lines.filter((l) => /^DTSTART/i.test(l));
  const rules = lines.filter((l) => !/^DTSTART/i.test(l));
  const start = starts.length === 1 ? startOf(starts[0]!) : null;
  const zone = start?.zone ?? null;
  const custom = { words: "Custom schedule", cron: null, zone };
  if (rules.length !== 1 || (starts.length > 0 && (!start || start.at > now.getTime()))) return custom;
  const part = new Map<string, string>();
  for (const one of rules[0]!.replace(/^RRULE:/i, "").toUpperCase().split(";").filter(Boolean)) {
    const [key = "", value, ...rest] = one.split("=");
    if (value === undefined || rest.length || part.has(key) || !RRULE_KEYS.includes(key)) return custom;
    part.set(key, value);
  }
  /** undefined: left out; null: not a number that is understood. */
  const number = (key: string, max: number) => {
    const value = part.get(key);
    return value === undefined ? undefined : /^\d{1,4}$/.test(value) && Number(value) <= max ? Number(value) : null;
  };
  const hour = number("BYHOUR", 23);
  const minute = number("BYMINUTE", 59);
  const interval = number("INTERVAL", 9999);
  const days = part.get("BYDAY")?.split(",").map((d) => RRULE_DAYS.indexOf(d)) ?? null;
  if (hour === null || minute === null || interval === null || interval === 0 || number("BYSECOND", 0) === null
    || days?.some((d) => d < 0) || (part.has("WKST") && !RRULE_DAYS.includes(part.get("WKST")!))) return custom;
  const every = interval ?? 1;
  const onDays = days && new Set(days).size < 7 ? ` on ${days.map((d) => DAYS[d]!.slice(0, 3)).join(", ")}` : "";
  const freq = part.get("FREQ");
  if (freq === "MINUTELY" && hour === undefined && minute === undefined) return { words: `${everyWords(every * 60_000)}${onDays}`, cron: null, zone };
  if (freq === "HOURLY" && hour === undefined) {
    const past = minute ?? start?.minute;
    return { words: `${everyWords(every * 3_600_000)}${past ? ` at :${two(past)}` : ""}${onDays}`, cron: null, zone };
  }
  // What BYHOUR and BYMINUTE leave out comes from the start.
  const atHour = hour ?? start?.hour;
  const atMinute = minute ?? start?.minute;
  if ((freq !== "DAILY" && freq !== "WEEKLY") || every !== 1 || atHour === undefined || atMinute === undefined || (freq === "WEEKLY" && !days)) return custom;
  return { words: atWords(atHour, atMinute, days), cron: `${atMinute} ${atHour} * * ${days ? days.join(",") : "*"}`, zone };
}

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);

/** All that leaves of a text, a prompt included: its first line that says something, cut at 200 characters. */
export function firstLine(value: unknown): string | null {
  const line = typeof value === "string" ? value.split(/[\n\v\f\r\u0085\u2028\u2029]/).map((l) => l.trim()).find(Boolean) : undefined;
  return line ? Array.from(line).slice(0, 200).join("") : null;
}

/** An id that names one folder and nothing else: it is joined into a path. */
export const safeId = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 255 && !/^[. ]*$/.test(v) && !/[\\/\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);

/** An entry of Claude Code's scheduled-tasks.json. The prompt is in its SKILL.md, and a task without its own
 *  name takes that file's; times are this computer's. With a time and a rule the app goes by the time. */
export function claudeSchedule(entry: unknown, now: Date): (Found & { named: boolean }) | null {
  if (!isFields(entry) || !safeId(entry.id) || typeof entry.enabled !== "boolean") return null;
  const { cronExpression, fireAt } = entry;
  const once = fireAt === undefined ? null : new Date(typeof fireAt === "string" ? Date.parse(fireAt) : typeof fireAt === "number" ? fireAt : NaN).getTime();
  if (once !== null && Number.isNaN(once)) return null;
  if (cronExpression !== undefined && typeof cronExpression !== "string") return null;
  const cron = once === null ? cronExpression?.trim().split(/\s+/).join(" ") || null : null;
  if (cron && cronError(cron, localZone())) return null;
  const on = entry.enabled;
  const name = firstLine(entry.displayName);
  return {
    id: entry.id,
    title: name ?? entry.id,
    named: !!name,
    prompt: null,
    words: cron ? cronWords(cron) : once !== null ? onceWords(once) : "Only when run by hand",
    cron,
    zone: null,
    on,
    nextRun: !on ? null : cron ? nextCron(cron, null, now) : ahead(once, now),
  };
}

/** A Codex automation: a parsed automation.toml, or a row of its database. null: a form Dodd doesn't know;
 *  "deleted": no longer a schedule. `stored` is the next run the database holds, in milliseconds. */
export function codexSchedule(entry: Fields, stored: unknown, now: Date): Found | "deleted" | null {
  const { id, name, rrule, status, version } = entry;
  if (status === "DELETED") return "deleted";
  if (!safeId(id) || typeof rrule !== "string" || (version !== undefined && version !== null && version !== 1)) return null;
  if (status !== "ACTIVE" && status !== "PAUSED" && status !== "DISABLED") return null;
  const { words, cron, zone } = rruleWords(rrule, now);
  const on = status === "ACTIVE";
  // The database's own next run, when it has one; else the rule's, when the rule is understood.
  const next = stored === null || stored === undefined ? (cron ? nextCron(cron, zone, now) : null) : ahead(stored, now);
  return { id, title: firstLine(name) ?? id, prompt: typeof entry.prompt === "string" ? entry.prompt : null, words, cron: null, zone, on, nextRun: on ? next : null };
}

/** A row of T3 Code's scheduled_tasks. */
export function t3Schedule(row: Fields, now: Date): Found | null {
  const id = typeof row.task_id === "string" && row.task_id === firstLine(row.task_id) ? row.task_id : null;
  let schedule: unknown;
  try {
    schedule = JSON.parse(String(row.schedule_json));
  } catch {
    return null;
  }
  if (!id || !isFields(schedule) || (row.enabled !== 0 && row.enabled !== 1)) return null;
  const { type, everyMs, timeOfDay, weekdays, runAt } = schedule;
  const time = typeof timeOfDay === "string" ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeOfDay) : null;
  const days = Array.isArray(weekdays) && weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? (weekdays as number[]) : null;
  const words = type === "interval" && typeof everyMs === "number" && Number.isFinite(everyMs) && everyMs > 0 ? everyWords(everyMs)
    : type === "fixed_time" && time && (weekdays === undefined || days) ? atWords(Number(time[1]), Number(time[2]), days)
    : type === "once" && typeof runAt === "string" && Number.isFinite(Date.parse(runAt)) ? onceWords(Date.parse(runAt))
    : type === "webhook" ? "When a webhook arrives" : null;
  if (!words) return null;
  const on = row.enabled === 1;
  return { id, title: firstLine(row.title) ?? id, prompt: typeof row.prompt === "string" ? row.prompt : null, words, cron: null, zone: null, on, nextRun: on ? ahead(row.next_run_at, now) : null };
}
