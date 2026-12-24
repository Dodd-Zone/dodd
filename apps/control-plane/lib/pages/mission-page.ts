// The loader of a mission's own page (/missions/<slug>): the mission as its panel has it, and what only the page shows: when it started and
// last changed, the finished tasks, and its README.
// Pinned by scripts/mission-page.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { splitFrontmatter } from "@dodd/tasks";
import { isOpen } from "@dodd/tasks/derive";
import type { CleanHtml } from "@dodd/ui/document/html";
import { CONTENT_ROOT } from "@/lib/config";
import { readmeOf, sessionLogs } from "@/lib/data/missions";
import { renderMarkdown } from "@/lib/markdown";
import { lastActivityOf } from "@/lib/mission-activity";
import { readRecord, type MissionRecord, type MissionTask } from "./missions";
import { recordLoader } from "./record-view";

export interface MissionPageTask extends MissionTask {
  /** "P1". */
  priority?: string;
}
export interface MissionReadme {
  html: CleanHtml;
  /** What its frontmatter says. */
  fields: { name: string; value: unknown }[];
}
export interface MissionPageRecord extends MissionRecord {
  tasks: MissionPageTask[];
  /** The finished and dropped ones, the last closed first. */
  closed: MissionPageTask[];
  /** The day, as its file or its folder says it. */
  started: string | null;
  lastActivity: string | null;
  /** `null`: its file can't be read. */
  readme: MissionReadme | null;
}

/** The day at the start of a date, a time or a folder name. */
const day = (value: unknown): string | null =>
  value instanceof Date ? (Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10)) : /^\d{4}-\d{2}-\d{2}/.exec(typeof value === "string" ? value.trim() : "")?.[0] ?? null;

/** The README as the page shows it. The page's title stands over it already, so its own first heading goes. */
function readReadme(slug: string): { readme: MissionReadme; started: string | null } | null {
  try {
    const { data, body } = splitFrontmatter(fs.readFileSync(path.join(CONTENT_ROOT, readmeOf(slug)), "utf8"));
    return {
      readme: {
        html: renderMarkdown(body.replace(/^\s*#[ \t][^\n]*(\n|$)/, ""), { itemHref: (id) => `/library?item=${encodeURIComponent(id)}` }),
        fields: Object.entries(data).map(([name, value]) => ({ name, value: value instanceof Date ? day(value) : value })),
      },
      started: day(data.started) ?? day(data.created) ?? day(slug),
    };
  } catch {
    return null; // readRecord() names it
  }
}

export const loadMissionPage = recordLoader<MissionPageRecord>("Mission", async (slug) => {
  const found = readRecord(slug);
  if (!found) return null;
  const { record, tasks, row, recorded } = found;
  const read = recorded === null ? null : readReadme(slug);
  const partial = [...record.partial];
  const logs = sessionLogs(slug, partial);
  const priority = new Map(tasks.map((t) => [t.id, t.priority?.toUpperCase()]));
  const withPriority = (t: MissionTask): MissionPageTask => ({ ...t, priority: priority.get(t.id) });
  const closedAt = (t: (typeof tasks)[number]) => t.done_at ?? t.updated ?? "";
  return {
    ...record,
    partial,
    tasks: record.tasks.map(withPriority),
    closed: tasks.filter((t) => !isOpen(t)).sort((a, b) => closedAt(b).localeCompare(closedAt(a))).map((t) => withPriority(row(t))),
    started: read?.started ?? null,
    lastActivity: recorded === null ? null : new Date(lastActivityOf(recorded, logs, tasks)).toISOString(),
    readme: read?.readme ?? null,
  };
});
