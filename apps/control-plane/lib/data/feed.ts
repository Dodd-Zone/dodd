import "server-only";

// The reads behind the feed (packages/tasks/src/feed.ts says what a row holds). It only reads. The activity
// log is read one month at a time and a month again only after its file changed; job runs, sessions and
// installed releases are merged in from the stores that already keep them. A store that can't be read is
// named in `unread` by a fixed sentence, and the others are still listed.

import fs from "node:fs";
import path from "node:path";
import { isSeedRecord } from "@dodd/jobs";
import { getRoadmap } from "@dodd/roadmaps";
import {
  FOLD_MS, buildFeed, feedAsOf, feedLogRows, feedReleaseRows, feedRunRows, feedSessionRows, feedSources, feedTaskStatus, feedWindows,
  isFeedReceipt, listDecisions, loadTaskSettings, projectResolver, sessionHref,
  type Feed, type FeedAbout, type FeedDraft, type FeedQuery, type FeedReceipt, type FeedRow, type FeedRun, type FeedSession, type FeedUnread,
} from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { getJobsService, runsBySessionId } from "@/lib/jobs";
import { directChild } from "@/lib/safe-slug";
import { cachedSessionList, sessionAgentOf, unreadableAgents } from "@/lib/data/sessions";
import { sessionTracking, taskStore } from "@/lib/data/tasks";
import { SESSION_AGENTS } from "@/lib/session-agents";

export type { Feed, FeedQuery, FeedRow } from "@dodd/tasks";

const DAY = 86_400_000;
/** The session lists are asked for a few fixed spans only: each is kept on its own, and a later page finds it. */
const SINCE_DAYS = [8, 32, 400];

/** One page of the feed. `limit` up to 500: "Show more" raises it, and a reload brings the same rows. */
export async function loadFeed(query: FeedQuery = {}): Promise<Feed> {
  const now = new Date();
  const source = feedSources(query);
  const asOf = feedAsOf(query, now);
  const windows = feedWindows(query, now);
  let feed!: Feed;
  let sessions: Awaited<ReturnType<typeof sessionRows>> | undefined;
  for (const [step, lower] of windows.entries()) {
    // Listing sessions starts a reader for each agent: once for the first window, and once for all of
    // them when a page needs more (a rare filter), never once for every step.
    if (source.sessions && step < 2) sessions = await sessionRows(step ? new Date(0).toISOString() : lower, now);
    const unread = [...(sessions?.unread ?? [])];
    // Of two records of one event the first counts: the stores come before the log.
    let drafts = [...(sessions?.rows ?? []), ...(source.releases ? releaseRows(unread) : []), ...(source.runs ? runRows(lower, asOf, unread) : []), ...(source.log ? logRows(lower, unread).map(located).map(taskStatuses(unread)) : [])];
    if (source.sessions) {
      const ofJobs = jobSessions(unread);
      drafts = drafts.filter((d) => !(d.about?.kind === "session" && ofJobs.has(d.about.ref)));
    }
    feed = buildFeed(drafts, unread, query, projects(unread), now, lower);
    if (feed.next) break;
  }
  return { ...feed, rows: feed.rows.map(notReused) };
}

/** Says of a change of status that it closed or reopened the task. The settings are read only for such a line. */
function taskStatuses(unread: FeedUnread[]): (d: FeedDraft) => FeedDraft {
  let closed: Set<string> | undefined;
  return (d) => {
    if (d.event !== "task.status") return d;
    if (!closed) {
      try {
        closed = new Set(loadTaskSettings(CONTENT_ROOT).statuses.filter((s) => s.category === "closed").map((s) => s.id));
      } catch {
        cannot(unread, "tasks", "The task settings can't be read, so a closed task shows as a change of status.");
        closed = new Set();
      }
    }
    return feedTaskStatus(d, closed);
  };
}

/** A note's file name can be used again. A row from before the note that has it now was made gets no address. */
function notReused(row: FeedRow): FeedRow {
  if (!row.ref || !row.href?.startsWith("/inbox?note=") || !/^inbox\/(?:triaged\/\d{4}-\d{2}\/)?[^/\\]+\.md$/.test(row.ref)) return row;
  try {
    const captured = read(path.join(CONTENT_ROOT, row.ref), (text) => new Date(parseFrontmatter(text).data.captured as string).getTime());
    return captured > Date.parse(row.at) ? { ...row, href: null } : row;
  } catch {
    return row; // gone, or not readable: nothing tells
  }
}

const cannot = (unread: FeedUnread[], source: string, reason: string) => {
  if (!unread.some((u) => u.source === source)) unread.push({ source, reason });
};
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

/** A file's parsed value, kept until the file changes. */
const kept = new Map<string, { stamp: string; value: unknown }>();
function read<T>(file: string, parse: (text: string) => T): T {
  const stat = fs.statSync(file);
  const stamp = `${stat.mtimeMs}:${stat.size}`;
  const hit = kept.get(file);
  if (hit?.stamp === stamp) return hit.value as T;
  const value = parse(fs.readFileSync(file, "utf8"));
  kept.set(file, { stamp, value });
  return value;
}

function listed(dir: string, name: RegExp, unread: FeedUnread[], source: string, reason: string): string[] {
  try {
    return fs.readdirSync(dir).filter((f) => name.test(f)).sort();
  } catch (e) {
    if (!missing(e)) cannot(unread, source, reason);
    return [];
  }
}

function logRows(lower: string, unread: FeedUnread[]): FeedDraft[] {
  const dir = path.join(STATE_ROOT, "activity");
  const out: FeedDraft[] = [];
  for (const file of listed(dir, /^\d{4}-\d{2}\.jsonl$/, unread, "activity", "The activity log can't be read.")) {
    if (file.slice(0, 7) < lower.slice(0, 7)) continue;
    try {
      for (const row of read(path.join(dir, file), feedLogRows)) out.push(row);
    } catch {
      cannot(unread, "activity", `The activity log of ${file.slice(0, 7)} can't be read.`);
    }
  }
  return out;
}

/** The sessions jobs ran, by the whole run store: the log still names one whose transcript is gone. */
function jobSessions(unread: FeedUnread[]): Set<string> {
  try {
    return new Set(runsBySessionId().keys());
  } catch {
    cannot(unread, "jobs", "The record of job runs can't be read.");
    return new Set();
  }
}

/** A line about a session other than its start doesn't name the agent; the transcript's folder does. */
function located(d: FeedDraft): FeedDraft {
  if (d.type !== "session" || d.href || !d.about) return d;
  const agent = sessionAgentOf(d.about.ref);
  return { ...d, href: agent ? sessionHref(agent, d.about.ref) : "/sessions" };
}

function runRows(lower: string, asOf: string, unread: FeedUnread[]): FeedDraft[] {
  const runs: FeedRun[] = [];
  try {
    const svc = getJobsService();
    // A day more than asked: a folded row needs every run of its span, and a run counts from its end.
    const since = new Date(Math.max(0, Date.parse(lower) - DAY - FOLD_MS)).toISOString();
    for (const cfg of svc.jobs) {
      for (const r of svc.store.runsSince(cfg.name, since)) {
        if (r.status === "running" || isSeedRecord(r)) continue;
        runs.push({ id: r.id, job: cfg.name, name: cfg.display?.name || cfg.name, status: r.status, degraded: r.degraded, trigger: r.trigger, error: r.error, at: r.endedAt ?? r.startedAt });
      }
    }
  } catch {
    cannot(unread, "jobs", "The record of job runs can't be read.");
  }
  return feedRunRows(runs, asOf);
}

interface ListedSession { sessionId?: string; startTime?: string | null; mtime?: string; label?: string | null; job?: unknown; isJunk?: boolean }

async function sessionRows(lower: string, now: Date): Promise<{ rows: FeedDraft[]; unread: FeedUnread[] }> {
  const unread: FeedUnread[] = [];
  const days = Math.ceil((now.getTime() - Date.parse(lower)) / DAY) + 1;
  // The reader narrows by the transcript's last change, which is never before the session's start.
  const since = SINCE_DAYS.find((d) => d >= days);
  const args = [...(since ? ["--since", `${since}d`] : []), "--limit", "100000"];
  const rows: FeedSession[] = [];
  const failed = new Set<string>();
  let damaged: string[] = [];
  try {
    damaged = unreadableAgents();
  } catch {
    cannot(unread, "sessions", "The sessions can't be read.");
  }
  await Promise.all(SESSION_AGENTS.map(async (agent) => {
    if (damaged.includes(agent.id)) failed.add(agent.label);
    try {
      const list = await cachedSessionList(args, undefined, agent.id);
      for (const s of (Array.isArray(list) ? list : []) as ListedSession[]) {
        const at = s.startTime || s.mtime;
        if (s.sessionId && at) rows.push({ sessionId: s.sessionId, agent: agent.id, at, label: s.label, hidden: !!s.job || !!s.isJunk });
      }
    } catch {
      failed.add(agent.label);
    }
  }));
  if (failed.size) {
    const names = SESSION_AGENTS.map((a) => a.label).filter((label) => failed.has(label));
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    cannot(unread, "sessions", `The sessions of ${list} can't be read.`);
  }
  return { rows: feedSessionRows(rows), unread };
}

function releaseRows(unread: FeedUnread[]): FeedDraft[] {
  const receipts: FeedReceipt[] = [];
  for (const [folder, source] of [["updates/history", "updater"], ["upgrades", "cli"]] as const) {
    const dir = path.join(STATE_ROOT, folder);
    for (const file of listed(dir, /\.json$/, unread, "releases", "The update receipts can't be read.")) {
      try {
        const receipt = read(path.join(dir, file), (text) => JSON.parse(text) as unknown);
        if (!isFeedReceipt(receipt)) cannot(unread, "releases", "An update receipt can't be read.");
        else if (receipt.source === source) receipts.push(receipt);
      } catch {
        cannot(unread, "releases", "An update receipt can't be read.");
      }
    }
  }
  return feedReleaseRows(receipts);
}

/** The project of what a row names, as it is now; null when nothing says it. Each store is read only when a row needs it. */
function projects(unread: FeedUnread[]): (about: FeedAbout) => string | null {
  const once = <T>(source: string, load: () => T) => {
    let value: T | null | undefined;
    return () => {
      if (value !== undefined) return value;
      try {
        return (value = load());
      } catch {
        cannot(unread, source, `The ${source} can't be read, so some rows have no project.`);
        return (value = null);
      }
    };
  };
  const resolver = once("projects", () => projectResolver(loadTaskSettings(CONTENT_ROOT)));
  const tasks = once("tasks", () => new Map(taskStore().list().map((t) => [t.id, t.project])));
  const questions = once("questions", () => new Map(listDecisions(STATE_ROOT).map((d) => [d.id, d.task_id ?? (d.asked_by.kind === "task" ? d.asked_by.ref : null)])));
  const tracking = once("sessions", () => sessionTracking());
  const canonical = (value: unknown) => (typeof value === "string" && value.trim() ? resolver()?.(value) ?? null : null);
  const ofTask = (id: string | null | undefined) => (id ? canonical(tasks()?.get(id)) : null);
  const ofMission = (slug: string | undefined) => {
    const dir = slug ? directChild(path.join(CONTENT_ROOT, "missions"), slug) : null;
    if (!dir) return null;
    try {
      return canonical(read(path.join(dir, "README.md"), (text) => parseFrontmatter(text).data.project));
    } catch (e) {
      if (!missing(e)) cannot(unread, "missions", "A mission can't be read, so some rows have no project.");
      return null;
    }
  };
  return ({ kind, ref }) => {
    switch (kind) {
      case "task": return ofTask(ref);
      case "mission": return ofMission(ref);
      case "question": return ofTask(questions()?.get(ref));
      case "project": return canonical(ref);
      case "roadmap":
        try {
          return canonical(getRoadmap(CONTENT_ROOT, STATE_ROOT, ref)?.project);
        } catch {
          cannot(unread, "roadmaps", "A roadmap can't be read, so some rows have no project.");
          return null;
        }
      case "session": {
        const t = tracking();
        return ofTask(t?.tasks.get(ref)?.[0]?.id) ?? ofMission(t?.missions.get(ref)?.[0]?.id);
      }
    }
  };
}
