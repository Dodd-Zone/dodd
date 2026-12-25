// The loader of one session, for the panel beside the Sessions list: what was said and done, where it ran and what it belongs to. What can't be
// read of that is named in `partial`; only a session without a transcript on this computer is missing.
// Pinned by scripts/session-page.selftest.ts and e2e/specs/43-session.spec.mjs.

import path from "node:path";
import type { StatusKind, TranscriptEntry } from "@dodd/ui";
import { loadSessionDetail, sessionFamily } from "@/lib/data/session-list";
import { SessionNotFoundError, SessionReaderTimeout } from "@/lib/data/sessions";
import { readMission, readmeOf } from "@/lib/data/missions";
import { taskStore } from "@/lib/data/tasks";
import { tiesOfTask } from "@/lib/data/ties";
import { itemsList } from "@/lib/scan";
import { LIVE_MS, parseSessionAddress, type SessionWhere } from "@/lib/session-list";
import type { SessionDetail } from "@/lib/types";
import type { TieUnread } from "@/lib/ties";
import type { PageError } from "./page-view";
import { recordLoader } from "./record-view";
import { entriesOf } from "./session-entries";
import { sessionAddress, titled } from "./session-fields";

export interface SessionRecord {
  /** "<where>:<id>", as its row has it. */
  id: string;
  where: SessionWhere;
  tool: "claude" | "codex";
  title: string;
  live: boolean;
  /** How it ended, for a subagent and the run of a job. */
  outcome: "done" | "failed" | null;
  /** The name of the folder it ran in. */
  folder: string | null;
  model: string | null;
  startedAt: string | null;
  /** The time between messages, pauses over 30 minutes left out; null: not known (yet). */
  activeMs: number | null;
  tokens: number | null;
  /** In dollars, for the run of a job. */
  cost: number | null;
  project: string | null;
  task: { id: string; key: string } | null;
  mission: { slug: string; title: string } | null;
  /** The ones that its task is a step of. */
  roadmaps: { slug: string; title: string }[];
  /** The session that started it. */
  parent: { id: string; title: string } | null;
  /** Its session log, in the Library. */
  log: string | null;
  /** The times are moments, and a subagent's `href` is its address: see drawnEntries. */
  entries: TranscriptEntry[];
}

type Read = SessionDetail & { where: SessionWhere; mtime?: string; tokens?: { total?: number } };

const statusOf = (live: boolean, outcome: "done" | "failed" | null): StatusKind => (live ? "running" : outcome ?? "todo");

export const loadSession = recordLoader<SessionRecord>("Session", async (asked) => {
  const address = parseSessionAddress(sessionAddress(asked));
  if (!address) return null;
  const read = await loadSessionDetail(address.id).catch((err: unknown) => {
    if (err instanceof SessionNotFoundError) return null;
    // What fails may name a folder of the user's home, which is nothing for a page or a log.
    throw new Error(err instanceof SessionReaderTimeout ? "Reading its transcript took too long" : "Its transcript can't be read");
  }) as Read | null;
  const family = await sessionFamily(address.id, read?.parent ?? null, read !== null).catch(() => null);
  const unsure = !family || family.unread;
  if (!read) {
    if (unsure) throw new Error("Not every folder of sessions can be read, and it may lie in one of them");
    if (family.slow) throw new Error("Reading the folders of sessions takes too long, and it may lie in one of them");
    return null;
  }

  const partial: PageError[] = [];
  const { where, parent = null } = read;
  const isLive = (at: string | null | undefined) => Boolean(at) && Date.now() - Date.parse(at!) < LIVE_MS;
  if (unsure || family.broken) partial.push({ name: "Other sessions", reason: "Not all of them can be read, so its subagents or the session that started it may be missing." });
  else if (family.slow) partial.push({ name: "Other sessions", reason: "Reading them takes too long, so its subagents or the session that started it may be missing." });
  const subagents = (family?.subagents ?? []).map((s) => ({ id: `${where}:${s.id}`, title: titled(s.title), startedAt: s.startedAt, live: s.outcome === null && isLive(s.lastAt), outcome: s.outcome }));
  const outcome = family?.self?.outcome ?? (read.run?.status === "failed" ? "failed" : null);

  if (read.runsUnread && !parent) partial.push({ name: "Jobs", reason: "The history of the job runs can't be read, so whether it is a run, how that ended and its cost may be missing." });
  if (read.tasksUnread && !read.task) partial.push({ name: "Tasks", reason: "Not all of them can be read, so its task and its project may be missing." });
  if (read.logsUnread && !read.log) partial.push({ name: "Session logs", reason: "Not all of them can be read, so its mission and its log may be missing." });
  const mission = read.mission ? readMission(read.mission) : null;
  if (mission && "unread" in mission) partial.push({ name: `content/${readmeOf(read.mission!)}`, reason: mission.unread });
  const unread: TieUnread[] = [];
  const steps = read.task ? tiesOfTask(read.task, taskStore().list(), unread).steps : [];
  partial.push(...unread.filter((u) => u.source === "roadmap").map(({ reason }) => ({ name: "Roadmaps", reason })));

  return {
    id: `${where}:${address.id}`,
    where,
    // Only Codex says what started a session.
    tool: read.originator === undefined ? "claude" : "codex",
    title: titled(read.job || family?.self?.title || family?.title || read.label || "") || "Untitled session",
    live: outcome === null && (isLive(read.mtime) || subagents.some((s) => s.live)),
    outcome,
    folder: read.cwd ? path.win32.basename(read.cwd) : null,
    model: read.model || null,
    startedAt: read.startTime ?? null,
    activeMs: family?.activeMs ?? null,
    tokens: read.tokens?.total || null,
    cost: read.run?.costUsd ?? null,
    project: read.project ?? null,
    task: read.task ? { id: read.task, key: read.taskKey ?? read.task } : null,
    mission: read.mission && mission ? { slug: read.mission, title: "unread" in mission ? read.mission : mission.title } : null,
    roadmaps: [...new Map(steps.map((s) => [s.roadmap, s.roadmapTitle]))].map(([slug, title]) => ({ slug, title })),
    parent: parent ? { id: parent, title: titled(family?.parentTitle || "") || "Untitled session" } : null,
    log: read.log ? itemsList().find((i) => i.id.startsWith(`${read.log}/`))?.id ?? null : null,
    entries: entriesOf(read.messages ?? [], subagents.map(({ live, outcome: ended, ...s }) => ({ ...s, status: statusOf(live, ended) })), parent ? "parent" : where === "job" ? "job" : read.startedBy === "agent" ? "agent" : "me"),
    partial,
  };
});
