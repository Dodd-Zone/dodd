// The schedules that Claude Code, Codex and T3 Code keep themselves (lib/data/outside-schedules.ts), as the Jobs list and its panel show them: the
// rows, their words, and what a tool that can't be read means for a number. Pure; pinned by scripts/jobs-outside.selftest.ts.

import type { OutsideSchedule, OutsideSchedules, OutsideTool } from "@/lib/jobs-data-types";
import { wouldRun } from "@/lib/job-schedule";
import { matching, type ListFields, type ListValues } from "@/lib/pages/list-spec";
import { validZone, zoneOffsetMinutes } from "@/lib/zone-time";

/** In the order of their groups. */
export const TOOL_NAMES: Record<OutsideTool, string> = { "claude-code": "Claude Code", codex: "Codex", t3: "T3 Code" };
export const OUTSIDE_TOOLS = Object.keys(TOOL_NAMES) as OutsideTool[];

/** One schedule. Its id is its address: "codex:nightly". */
export interface OutsideRow extends Omit<OutsideSchedule, "title"> {
  tool: OutsideTool;
  name: string;
}
/** A tool of which something could not be read, so it may hold more schedules than there are rows. `whole`: only a prompt, so it holds no more. */
export interface UnreadTool {
  tool: OutsideTool;
  reason: string;
  whole?: true;
}
export interface OutsideRows {
  outside: OutsideRow[];
  unread: UnreadTool[];
}

export const isOutside = (row: object): row is OutsideRow => "tool" in row;

/** The tool that an address names, "t3:a1b2", or null for a job of Dodd. */
export const toolOf = (id: string | null | undefined): OutsideTool | null => OUTSIDE_TOOLS.find((tool) => id?.startsWith(`${tool}:`)) ?? null;

export function outsideRows({ tools }: OutsideSchedules): OutsideRows {
  const inOrder = OUTSIDE_TOOLS.flatMap((tool) => tools.filter((t) => t.tool === tool));
  return {
    // One without a title is called by the id that its tool gave it.
    outside: inOrder.flatMap(({ tool, schedules }) => schedules.map(({ title, ...s }) => ({ ...s, tool, name: title.trim() || s.id.slice(tool.length + 1) }))),
    unread: inOrder.flatMap(({ tool, state, whole, reason }) => (state === "unreadable" ? [{ tool, reason: reason?.trim() || "The reason is not known.", ...(whole ? { whole } : {}) }] : [])),
  };
}

/** What Dodd knows of none of the three. */
export const allUnread = (reason: string): OutsideRows => ({ outside: [], unread: OUTSIDE_TOOLS.map((tool) => ({ tool, reason })) });

/** The id of its group: a pack may have the name of a tool. */
export const groupOfTool = (tool: OutsideTool): string => `outside:${tool}`;
export const groupLabel = (tool: OutsideTool): string => `Scheduled in ${TOOL_NAMES[tool]}`;

/** Whether there may be more than was found. */
export const mayBeMore = (unread: UnreadTool | undefined): boolean => Boolean(unread && !unread.whole);

/** The count of a tool's group: "2+" where some could not be read, and never 0 then, but "–". */
export const groupCount = (found: number, unread: boolean): { count: number | null; atLeast: boolean } => ({ count: unread && !found ? null : found, atLeast: unread });

/** Above the rows of a tool that could not be read as a whole. */
export const unreadWords = ({ tool, reason, whole }: UnreadTool): string => whole ? `${reason} All that is scheduled in ${TOOL_NAMES[tool]} is shown here.` : `More may be scheduled in ${TOOL_NAMES[tool]} than is shown here. ${reason}`;

/** What the filters of the list find a row by. Each of these tools runs an agent. */
export const outsideAnswers = (row: Pick<OutsideRow, "tool" | "on">) => ({ status: row.on ? "on" : "off", source: row.tool, runner: "agent" }) as const;
export const outsideSearch = (row: OutsideRow) => [row.name, row.id, row.firstLine, TOOL_NAMES[row.tool]];

/** Whether the filters leave room for a schedule of this tool that could not be read. What the search would say of it nobody knows. */
export function mayHoldMore(tool: OutsideTool, fields: ListFields<OutsideRow>, values: ListValues): boolean {
  const filters = Object.fromEntries(Object.entries(fields).filter(([, field]) => field.kind !== "search"));
  const any: OutsideRow = { id: `${tool}:`, tool, name: "", firstLine: null, words: "", cron: null, zone: null, on: true, nextRun: null, editIn: "" };
  return matching(filters, values, [any, { ...any, on: false }]).length > 0;
}

/** "Daily at 07:00", and "Would run daily at 07:00" where it is off. The times are those of the schedule's own zone, which is named where the
 *  clock of the workspace says another time. */
export function outsideWhen({ words, zone, on, nextRun }: Pick<OutsideRow, "words" | "zone" | "on" | "nextRun">, clock: { now: number; timeZone: string }): string {
  if (!words.trim()) return "Schedule unknown";
  const own = validZone(zone ?? undefined);
  const due = Date.parse(nextRun ?? "");
  const at = new Date(due > clock.now ? due : clock.now);
  const apart = own ? zoneOffsetMinutes(at, own) - zoneOffsetMinutes(at, clock.timeZone) : NaN;
  // "Every hour at :05" is the same minute everywhere but in the zones that are half an hour or a quarter off. On some days only, those begin at another hour.
  const elsewhere = zone !== null && (/\d:\d\d|^Cron | on /.test(words) ? apart !== 0 : / at :\d\d/.test(words) && apart % 60 !== 0);
  const said = elsewhere ? `${words} (${zone})` : words;
  // The others, such as "Once on …" or "Custom schedule", are no words to go on with.
  return on || /^(Once|Only|When|Custom|Cron)\b/.test(words) ? said : wouldRun(said);
}

/** When it runs next: a moment still to come, or words. Null for one that is off. The tool may not say it, and one that waits for a webhook has none. */
export function outsideNext({ on, nextRun }: Pick<OutsideRow, "on" | "nextRun">, now: number): number | "due now" | "none known" | null {
  if (!on) return null;
  const due = Date.parse(nextRun ?? "");
  return Number.isNaN(due) ? "none known" : due > now ? due : "due now";
}

/** For an address that names a schedule which is not there. */
export const noSchedule = (id: string, tool: OutsideTool): string => `There is no job ${id} in this workspace. It may have been renamed or deleted in ${TOOL_NAMES[tool]}.`;
/** For one that goes while it is open. */
export const goneSchedule = (tool: OutsideTool): string => `${TOOL_NAMES[tool]} no longer has this schedule. What you see is from before.`;
