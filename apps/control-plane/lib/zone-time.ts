// Dates and times in the workspace's time zone: the zone of the machine that holds the workspace, the one
// workspaceToday() counts days in (lib/data/tasks.ts). The browser may be in another zone; every "today",
// overdue check, capture time and day group goes through these helpers with that zone, so the server render
// and the browser agree. Pure and client-safe; pinned by scripts/zone-time.selftest.ts.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The zone if Intl can use it, else undefined. Node reports an unreadable TZ ("garbage", "UTC+4") as
 *  "Etc/Unknown", which Intl then refuses with a RangeError. */
export function validZone(timeZone: string | undefined): string | undefined {
  if (!timeZone || timeZone === "Etc/Unknown") return undefined;
  let ok = usable.get(timeZone);
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      ok = true;
    } catch {
      ok = false;
    }
    usable.set(timeZone, ok);
  }
  return ok ? timeZone : undefined;
}
const usable = new Map<string, boolean>();

// The server's offset for a zone this runtime does not know (a browser older than the server's zone data):
// its times are counted at that offset rather than in the browser's own zone. Set by WorkspaceClock.
const serverOffsets = new Map<string, number>();

/** Count `timeZone` at the server's offset (minutes east of UTC) where this runtime lacks the zone. */
export function rememberZoneOffset(timeZone: string, minutes: number): void {
  if (!validZone(timeZone) && Number.isFinite(minutes)) serverOffsets.set(timeZone, minutes);
}

/** The offset a runtime-unknown zone is counted at, if the server sent one. */
const fallbackOffset = (timeZone: string | undefined) => (timeZone !== undefined && !validZone(timeZone) ? serverOffsets.get(timeZone) : undefined);

/** A zone's offset from UTC at an instant, in minutes east (Asia/Yerevan: 240). */
export function zoneOffsetMinutes(at: Date, timeZone?: string): number {
  const p = parts(at, timeZone);
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

const formats = new Map<string, Intl.DateTimeFormat>();
function format(timeZone: string | undefined, zoneName: boolean): Intl.DateTimeFormat {
  const key = `${timeZone ?? ""}|${zoneName}`;
  let f = formats.get(key);
  if (!f) {
    // A zone this runtime does not know (a browser older than the server's zone data) falls back to its own
    // zone rather than failing the page.
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: validZone(timeZone),
      ...(zoneName
        ? { timeZoneName: "shortOffset" }
        : { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    });
    formats.set(key, f);
  }
  return f;
}

function parts(at: Date, timeZone?: string): Record<string, string> {
  const off = fallbackOffset(timeZone);
  const [when, zone] = off === undefined ? [at, timeZone] : [new Date(at.getTime() + off * 60_000), "UTC"];
  return Object.fromEntries(format(zone, false).formatToParts(when).map((p) => [p.type, p.value]));
}

const toDate = (at: Date | string | number) => (at instanceof Date ? at : new Date(at));

/** The calendar date (YYYY-MM-DD) of an instant in a zone (undefined: the zone this code runs in). */
export function dateInZone(at: Date | string | number, timeZone?: string): string {
  const p = parts(toDate(at), timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** "2026-12-15 18:16": an instant as wall-clock time in a zone. "" for an unreadable instant. */
export function stampInZone(at: Date | string | number, timeZone?: string): string {
  const d = toDate(at);
  if (Number.isNaN(d.getTime())) return "";
  const p = parts(d, timeZone);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** The zone's offset at that instant, as people read it: "GMT+4", "GMT-7", "UTC". */
export function zoneLabel(at: Date | string | number, timeZone?: string): string {
  const d = toDate(at);
  if (Number.isNaN(d.getTime())) return "";
  const off = fallbackOffset(timeZone);
  if (off !== undefined) {
    const m = Math.abs(off) % 60;
    return off === 0 ? "UTC" : `GMT${off < 0 ? "-" : "+"}${Math.floor(Math.abs(off) / 60)}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
  }
  const name = format(timeZone, true).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";
  return name === "GMT" || name === "GMT+0" ? "UTC" : name;
}

/** "15 Dec", "15 Dec 2025" outside the year `today` is in. */
export function shortDay(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${day.slice(0, 4) !== today.slice(0, 4) ? ` ${y}` : ""}`;
}

/** "08:14" today, else "6 Dec, 19:40": an instant on a zone's clock, the one format Sessions uses for a time (its list and
 *  its detail pane alike; design review S7). "" for a missing or unreadable instant. */
export function whenInZone(at: Date | string | number | null | undefined, timeZone?: string): string {
  const stamp = at == null || at === "" ? "" : stampInZone(at, timeZone);
  if (!stamp) return "";
  const today = dateInZone(new Date(), timeZone);
  return stamp.slice(0, 10) === today ? stamp.slice(11) : `${shortDay(stamp.slice(0, 10), today)}, ${stamp.slice(11)}`;
}

/** A list group for the day an item belongs to, counted in the workspace's days: "Today · 15 Dec",
 *  "Yesterday · 14 Dec", "Sat 13 Dec" within a week (or ahead of today), then the month ("November", "December 2025"). The key
 *  sorts newest first as a string. */
export function dayGroup(day: string, today: string): { key: string; label: string } {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  if (Number.isNaN(days)) return { key: "0000", label: "Date unknown" };
  if (days === 0) return { key: day, label: `Today · ${shortDay(day, today)}` };
  if (days === 1) return { key: day, label: `Yesterday · ${shortDay(day, today)}` };
  // Within the past week, or after today (a clock that ran fast): its weekday and date, never a month group.
  if (days < 7) return { key: day, label: `${DAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${shortDay(day, today)}` };
  const month = MONTHS_LONG[Number(day.slice(5, 7)) - 1];
  return { key: day.slice(0, 7), label: day.slice(0, 4) === today.slice(0, 4) ? month : `${month} ${day.slice(0, 4)}` };
}

/** Rows grouped by the workspace day of their own instant (`at`), newest group first, rows in their given
 *  order: a session resumed today that started on the 10th sits under the 10th (V60-68). */
export function groupByDay<R>(rows: R[], at: (row: R) => string | undefined, today: string, timeZone?: string): { key: string; label: string; rows: R[] }[] {
  const groups = new Map<string, { key: string; label: string; rows: R[] }>();
  for (const row of rows) {
    const when = at(row);
    const g = when && !Number.isNaN(Date.parse(when)) ? dayGroup(dateInZone(when, timeZone), today) : { key: "0000", label: "Date unknown" };
    if (!groups.has(g.key)) groups.set(g.key, { ...g, rows: [] });
    groups.get(g.key)!.rows.push(row);
  }
  return [...groups.values()].sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
}
