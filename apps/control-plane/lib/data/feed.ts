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
  FOLD_MS, buildFeed, capturedIn, feedAsOf, feedLogRows, feedReleaseRows, feedRunRows, feedSessionRows, feedSources, feedTaskStatus, feedWindows,
  isFeedReceipt, loadTaskSettings, projectResolver, readDecisions, sessionHref,
  type Feed, type FeedAbout, type FeedDraft, type FeedQuery, type FeedReceipt, type FeedRun, type FeedSession, type FeedUnread,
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
  let loaded: Settings | undefined;
  const settings = () => (loaded ??= loadTaskSettings(CONTENT_ROOT)); // read once for an answer
  let feed!: Feed;
  let sessions: Awaited<ReturnType<typeof sessionRows>> | undefined;
  for (const [step, lower] of windows.entries()) {
    // Listing sessions starts a reader for each agent: once for the first window, and once for all of
    // them when a page needs more (a rare filter), never once for every step.
    if (source.sessions && step < 2) sessions = await sessionRows(step ? new Date(0).toISOString() : lower, now);
    const unread = [...(sessions?.unread ?? [])];
    // Of two records of one event the first counts: the stores come before the log.
    let drafts = [...(sessions?.rows ?? []), ...(source.releases ? releaseRows(unread) : []), ...(source.runs ? runRows(lower, asOf, unread) : []), ...(source.log ? logRows(lower, unread).map(located).map(taskStatuses(settings, unread)).map(outcomes(unread)).map(ofNote(unread)) : [])];
    if (source.sessions) {
      const ofJobs = jobSessions(unread);
      drafts = drafts.filter((d) => !(d.about?.kind === "session" && ofJobs.has(d.about.ref)));
    }
    feed = buildFeed(drafts, unread, query, projects(settings, unread), now, lower);
    if (feed.next) break;
  }
  return feed;
}

type Settings = ReturnType<typeof loadTaskSettings>;
/** Loading never throws: a damaged settings.yaml comes back as the defaults with `error` beside them, a damaged
 *  project file with `identityError` (which `error` then repeats). */
function nameSettings(s: Settings, unread: FeedUnread[]): boolean {
  const own = !!s.error && s.error !== s.identityError;
  if (own) cannot(unread, "settings", "The task settings can't be read, so closed tasks and projects may show wrongly.");
  return own;
}

/** Says of a change of status that it closed or reopened the task. A line that stored the categories needs no
 *  settings; for an older one they are today's, and damaged ones say neither. */
function taskStatuses(settings: () => Settings, unread: FeedUnread[]): (d: FeedDraft) => FeedDraft {
  const stored = () => undefined;
  return (d) => {
    if (d.event !== "task.status") return d;
    if (d.categories) return feedTaskStatus(d, stored);
    if (nameSettings(settings(), unread)) return d;
    return feedTaskStatus(d, (status) => settings().statuses.find((s) => s.id === status)?.category);
  };
}

/** For a line that doesn't say whether a question was answered or withdrawn: the stored question tells,
 *  when it still holds that answer or that reason. */
function outcomes(unread: FeedUnread[]): (d: FeedDraft) => FeedDraft {
  let known: Map<string, ReturnType<typeof readDecisions>["decisions"][number]> | undefined;
  const questions = () => {
    let read: ReturnType<typeof readDecisions> | undefined;
    try {
      read = readDecisions(STATE_ROOT);
    } catch {
      /* named below */
    }
    if (!read || read.unread.length) cannot(unread, "questions", "A question can't be read, so some rows say less.");
    return new Map(read?.decisions.map((q) => [q.id, q]));
  };
  return (d) => {
    if (d.choice === undefined || !d.ref) return d;
    const q = (known ??= questions()).get(d.ref);
    if (q?.withdrawn) return q.withdrawn.reason === d.choice ? { ...d, event: "decision.withdrawn" } : d;
    return q?.answer?.choice === d.choice ? { ...d, event: "decision.answered" } : d;
  };
}

/** A note's file name can be used again, so a row keeps its ref and address only while the note of that name
 *  is the one the line was written about: the same capture time. */
function ofNote(unread: FeedUnread[]): (d: FeedDraft) => FeedDraft {
  const second = (at: string) => Math.floor(Date.parse(at) / 1000);
  return (d) => {
    if (d.type !== "inbox") return d;
    const nowhere = { ...d, ref: null, href: null };
    if (!d.ref || !/^inbox\/(?:triaged\/\d{4}-\d{2}\/)?[^/\\]+\.md$/.test(d.ref)) return nowhere;
    try {
      const captured = read(path.join(CONTENT_ROOT, d.ref), capturedIn);
      // An older line stored none: only a capture can be told, by its own time.
      const same = d.captured ? captured === d.captured : d.event === "inbox.captured" && !!captured && second(captured) === second(d.at);
      if (!same) return nowhere;
      // The Inbox opens only what is still in it.
      return d.ref.startsWith("inbox/triaged/") ? { ...d, href: null } : d;
    } catch (e) {
      if (!missing(e)) cannot(unread, "inbox", "A note can't be read, so its rows don't open it.");
      return nowhere;
    }
  };
}

const cannot = (unread: FeedUnread[], source: string, reason: string) => {
  if (!unread.some((u) => u.source === source)) unread.push({ source, reason });
};
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
/** There, or maybe there: a folder that refuses is not one that lacks the file. */
const refused = (file: string) => {
  try {
    fs.statSync(file);
    return false;
  } catch (e) {
    return !missing(e);
  }
};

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
      for (const row of read(path.join(dir, file), logFile)) out.push(row);
    } catch {
      cannot(unread, "activity", `The activity log of ${file.slice(0, 7)} can't be read.`);
    }
  }
  return out;
}

/** A torn line is left out; a file of which no line reads is a damaged one. */
function logFile(text: string): FeedDraft[] {
  const rows = feedLogRows(text);
  const reads = (line: string) => {
    try {
      return typeof JSON.parse(line) === "object";
    } catch {
      return false;
    }
  };
  if (!rows.length && text.trim() && !text.split("\n").some(reads)) throw new Error("No line of the log reads.");
  return rows;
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
function projects(settings: () => Settings, unread: FeedUnread[]): (about: FeedAbout) => string | null {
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
  const resolver = once("projects", () => {
    const s = settings();
    nameSettings(s, unread);
    if (s.identityError) cannot(unread, "projects", "A project file can't be used, so some rows have no project or the wrong one.");
    return projectResolver(s);
  });
  // The stores list what they can read and don't throw for the rest.
  const listed = once("tasks", () => {
    const list = taskStore().list();
    if (list.some((t) => t.broken)) cannot(unread, "tasks", "A task can't be read, so some rows have no project.");
    return list;
  });
  const tasks = once("tasks", () => new Map(listed()?.map((t) => [t.id, t.project])));
  const questions = once("questions", () => {
    const { decisions, unread: skipped } = readDecisions(STATE_ROOT);
    if (skipped.length) cannot(unread, "questions", "A question can't be read, so some rows have no project.");
    return new Map(decisions.map((d) => [d.id, d.task_id ?? (d.asked_by.kind === "task" ? d.asked_by.ref : null)]));
  });
  const tracking = once("sessions", () => {
    const found = sessionTracking(listed() ?? []);
    if (found.logsUnread) cannot(unread, "sessions", "A session log can't be read, so some rows have no project.");
    return found;
  });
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
      case "roadmap": {
        // getRoadmap doesn't throw for all it can't read: a damaged file comes back as `error`, on the roadmap or on a
        // stream, an unread mission as `projectUnread`, a refused folder as none.
        let roadmap: ReturnType<typeof getRoadmap> = null;
        let whole = false;
        try {
          roadmap = getRoadmap(CONTENT_ROOT, STATE_ROOT, ref);
          const dir = directChild(path.join(CONTENT_ROOT, "roadmaps"), ref);
          whole = !roadmap?.error && !roadmap?.projectUnread && !roadmap?.streams.some((s) => s.error)
            && !(dir && ["roadmap.yaml", "streams"].some((name) => refused(path.join(dir, name))));
        } catch {
          /* named below */
        }
        if (!whole) cannot(unread, "roadmaps", "A roadmap can't be read, so some rows have no project.");
        resolver(); // getRoadmap leaves a project out that the settings don't know: settings that can't be read are named here
        return canonical(roadmap?.project);
      }
      case "session": {
        const t = tracking();
        return ofTask(t?.tasks.get(ref)?.[0]?.id) ?? ofMission(t?.missions.get(ref)?.[0]?.id);
      }
    }
  };
}
