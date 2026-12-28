import "server-only";

// The reads behind the feed (packages/tasks/src/feed.ts says what a row holds). It only reads. The activity
// log is read one month at a time and a month again only after its file changed; job runs, sessions and
// installed releases are merged in from the stores that already keep them. A store that can't be read is
// named in `unread` by a fixed sentence, and the others are still listed.

import fs from "node:fs";
import path from "node:path";
import { isSeedRecord } from "@dodd/jobs";
import type { ResolvedRoadmap } from "@dodd/roadmaps";
import {
  FOLD_MS, buildFeed, capturedIn, feedAsOf, feedLogRows, feedReleaseRows, feedRunRows, feedSessionRows, feedSources, feedTaskStatus, feedWindows,
  isFeedReceipt, loadTaskSettings, noteTitleIn, projectResolver, readDecisions, sessionHref, statusWord,
  type Feed, type FeedAbout, type FeedDraft, type FeedNames, type FeedQuery, type FeedReceipt, type FeedRun, type FeedSays, type FeedSession, type FeedUnread,
} from "@dodd/tasks";
import { readRounds } from "@dodd/tasks/rounds";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { deriveCard } from "@/lib/fs-utils";
import { displayTitle } from "@/lib/format/display";
import { getJobsService, runsBySessionId } from "@/lib/jobs";
import { directChild } from "@/lib/safe-slug";
import { everySession } from "@/lib/data/session-list";
import { roadmapsNow } from "@/lib/data/roadmaps";
import { cachedSessionList, sessionAgentOf, SessionReaderTimeout, unreadableAgents } from "@/lib/data/sessions";
import { sessionTracking, taskStore } from "@/lib/data/tasks";
import { SESSION_AGENTS, type SessionAgentId } from "@/lib/session-agents";

export type { Feed, FeedQuery, FeedRow } from "@dodd/tasks";

const DAY = 86_400_000;

/** One page of the feed. `limit` up to 500: "Show more" raises it, and a reload brings the same rows. `saidOf`: the page's own words for a row, which `q` finds, too. */
export async function loadFeed(query: FeedQuery = {}, saidOf?: FeedSays): Promise<Feed> {
  const now = new Date();
  const source = feedSources(query);
  const asOf = feedAsOf(query, now);
  const windows = feedWindows(query, now);
  let loaded: Settings | undefined;
  const settings = () => (loaded ??= loadTaskSettings(CONTENT_ROOT)); // read once for an answer
  const readOnce = oneRead();
  const roadmaps = roadmapsNow();
  let feed!: Feed;
  let sessions: Awaited<ReturnType<typeof sessionRows>> | undefined;
  for (const lower of windows) {
    if (source.sessions) sessions ??= await sessionRows();
    const unread = [...(sessions?.unread ?? [])];
    // Of two records of one event the first counts: the stores come before the log.
    let drafts = [...(sessions?.rows ?? []), ...(source.releases ? releaseRows(unread) : []), ...(source.runs ? runRows(lower, asOf, unread) : []), ...(source.log ? logRows(lower, unread).map(located(sessions?.rows)).map(taskStatuses(settings, unread)).map(outcomes(unread)).map(ofNote(unread, readOnce)) : [])];
    if (source.sessions) {
      const ofJobs = jobSessions(unread);
      drafts = drafts.filter((d) => !(d.about?.kind === "session" && ofJobs.has(d.about.ref)));
    }
    const { project, name } = records(settings, unread, readOnce, roadmaps);
    feed = buildFeed(drafts, unread, query, project, now, lower, name, saidOf);
    if (feed.next) break;
  }
  return feed;
}

type Settings = ReturnType<typeof loadTaskSettings>;
/** Loading never throws: a damaged settings.yaml comes back as the defaults with `error` beside them, a damaged
 *  project file with `identityError` (which `error` then repeats). */
function nameSettings(s: Settings, unread: FeedUnread[]): boolean {
  const own = !!s.error && s.error !== s.identityError;
  if (own) cannot(unread, "settings", "The task settings can't be read, so closed tasks, states and projects may show wrongly.");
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

const noteIn = (ref: string) => (text: string) => ({ captured: capturedIn(text), title: noteTitleIn(text, path.basename(ref)) });
/** A note's file name can be used again, so a row keeps its ref and address only while the note of that name
 *  is the one the line was written about: the same capture time. */
function ofNote(unread: FeedUnread[], read: Read): (d: FeedDraft) => FeedDraft {
  const second = (at: string) => Math.floor(Date.parse(at) / 1000);
  return (d) => {
    if (d.type !== "inbox") return d;
    const nowhere = { ...d, ref: null, href: null };
    if (!d.ref || !/^inbox\/(?:triaged\/\d{4}-\d{2}\/)?[^/\\]+\.md$/.test(d.ref)) return nowhere;
    try {
      const { captured, title } = read(path.join(CONTENT_ROOT, d.ref), noteIn(d.ref));
      // An older line stored none: only a capture can be told, by its own time.
      const same = d.captured ? captured === d.captured : d.event === "inbox.captured" && !!captured && second(captured) === second(d.at);
      if (!same) return nowhere;
      // The Inbox opens only what is still in it.
      return { ...d, title, ...(d.ref.startsWith("inbox/triaged/") ? { href: null } : {}) };
    } catch (e) {
      if (!missing(e)) cannot(unread, "inbox", "A note can't be read, so its rows may have an old name and don't open it.");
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

type Read = typeof read;
/** For one answer: a file that could not be read is not tried again for each of its rows. */
function oneRead(): Read {
  const failed = new Map<string, unknown>();
  return (file, parse) => {
    if (failed.has(file)) throw failed.get(file);
    try {
      return read(file, parse);
    } catch (e) {
      failed.set(file, e);
      throw e;
    }
  };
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
  // A row for several sessions needs every start of its span.
  const from = new Date(Math.max(0, Date.parse(lower) - FOLD_MS)).toISOString().slice(0, 7);
  const out: FeedDraft[] = [];
  for (const file of listed(dir, /^\d{4}-\d{2}\.jsonl$/, unread, "activity", "The activity log can't be read.")) {
    if (file.slice(0, 7) < from) continue;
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

/** The page of a session, and its title: `listed` are the agents' own. A start without a transcript there has no page. A line other
 *  than the start doesn't name the agent; the transcript's folder does. */
function located(listed: FeedDraft[] = []): (d: FeedDraft) => FeedDraft {
  const own = new Map(listed.map((s) => [s.ref, s]));
  // Their list is kept for half a minute, so a new one may not be in it: it is looked for.
  const soon = Date.now() - 3600_000;
  return (d) => {
    if (d.type !== "session" || !d.about) return d;
    const session = own.get(d.about.ref);
    if (d.event === "session.started" && (session || Date.parse(d.at) < soon)) return session ? d : { ...d, href: null };
    const agent = sessionAgentOf(d.about.ref);
    if (d.event === "session.started") return { ...d, href: agent && sessionHref(agent, d.about.ref) };
    return { ...d, ...(session && !session.untitled ? { title: session.title } : {}), href: agent ? sessionHref(agent, d.about.ref) : "/sessions" };
  };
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

/** Every session, whatever the page's range is: the list of them is read once and kept for a moment. */
async function sessionRows(): Promise<{ rows: FeedDraft[]; unread: FeedUnread[] }> {
  const unread: FeedUnread[] = [];
  const rows: FeedSession[] = [];
  // Agents with something that can't be read, and those with sessions all the same.
  const [short, some, slow] = [new Set<SessionAgentId>(), new Set<SessionAgentId>(), new Set<SessionAgentId>()];
  const add = (agent: SessionAgentId, s: ListedSession) => {
    const at = s.startTime || s.mtime;
    if (!s.sessionId || !at) return;
    some.add(agent);
    rows.push({ sessionId: s.sessionId, agent, at, label: s.label, hidden: !!s.job, unlisted: !!s.isJunk });
  };
  await Promise.all([
    // As the Sessions page has them: the same ones, with the same titles.
    everySession().then((found) => {
      for (const s of found.rows) add(s.tool, s);
      for (const tool of found.unread) short.add(tool);
      for (const tool of found.slow) slow.add(tool);
    }).catch(() => { short.add("claude").add("codex"); }),
    // That page has none of these. With the short ones, which are left out: they still name a start in the log.
    cachedSessionList(["--limit", "100000", "--all"], undefined, "antigravity").then((list) => {
      for (const s of (Array.isArray(list) ? list : []) as ListedSession[]) add("antigravity", s);
      if (unreadableAgents().includes("antigravity")) short.add("antigravity");
    }).catch((err: unknown) => { (err instanceof SessionReaderTimeout ? slow : short).add("antigravity"); }),
  ]);
  const of = (which: (agent: SessionAgentId) => boolean) => {
    const names = SESSION_AGENTS.filter((a) => which(a.id)).map((a) => a.label);
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  };
  const [all, part, late] = [of((a) => short.has(a) && !some.has(a)), of((a) => short.has(a) && some.has(a)), of((a) => slow.has(a))];
  const said = [
    all && `The sessions of ${all} can't be read.`, part && `Some sessions of ${part} can't be read.`,
    late && `Reading the sessions of ${late} takes too long, so some may be missing.`,
  ].filter(Boolean).join(" ");
  if (said) cannot(unread, "sessions", said);
  return { rows: feedSessionRows(rows), unread };
}

function releaseRows(unread: FeedUnread[]): FeedDraft[] {
  const receipts: FeedReceipt[] = [];
  for (const [folder, source] of [["updates/history", "updater"], ["upgrades", "cli"]] as const) {
    const dir = path.join(STATE_ROOT, folder);
    for (const file of listed(dir, /\.json$/, unread, "releases", "The records of the updates can't be read.")) {
      try {
        const receipt = read(path.join(dir, file), (text) => JSON.parse(text) as unknown);
        if (!isFeedReceipt(receipt)) cannot(unread, "releases", "The record of an update can't be read.");
        else if (receipt.source === source) receipts.push(receipt);
      } catch {
        cannot(unread, "releases", "The record of an update can't be read.");
      }
    }
  }
  return feedReleaseRows(receipts);
}

/** The title a mission's or a session log's file gives it: the one its page and the Library show. */
const titled = (text: string) => {
  const { data, content } = parseFrontmatter(text);
  return { project: data.project, title: (typeof data.title === "string" && data.title) || deriveCard(content).h1 || "" };
};

const NAMES = "an old name or no project";
const TITLES = "no title or no project";

/** What the record of a row says now: its project (null when nothing says it), and its name. A record that is gone keeps the name the
 *  log has. Each store is read only when a row needs it, and once for both. */
function records(settings: () => Settings, unread: FeedUnread[], read: Read, roadmaps: ReturnType<typeof roadmapsNow>): { project: (about: FeedAbout) => string | null; name: FeedNames } {
  const once = <T>(source: string, load: () => T, lack = "no project") => {
    let value: T | null | undefined;
    return () => {
      if (value !== undefined) return value;
      try {
        return (value = load());
      } catch {
        cannot(unread, source, `The ${source} can't be read, so some rows have ${lack}.`);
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
    if (list.some((t) => t.broken)) cannot(unread, "tasks", `A task can't be read, so some rows have ${NAMES}.`);
    return list;
  }, NAMES);
  const tasks = once("tasks", () => new Map(listed()?.map((t) => [t.id, t])));
  const questions = once("questions", () => {
    const { decisions, unread: skipped } = readDecisions(STATE_ROOT);
    const rounds = readRounds(STATE_ROOT);
    if (skipped.length || rounds.unread.length) cannot(unread, "questions", "A question can't be read, so some rows have no project.");
    // A round can name its project itself.
    const byTask = ({ asked_by: by }: { asked_by: { kind: string; ref: string } }) => (by.kind === "task" ? by.ref : null);
    return new Map<string, { task: string | null; project?: string }>([
      ...decisions.map((d) => [d.id, { task: d.task_id ?? byTask(d) }] as const),
      ...rounds.rounds.map((r) => [r.id, { task: byTask(r), project: r.project }] as const),
    ]);
  });
  const tracking = once("sessions", () => {
    const found = sessionTracking(listed() ?? []);
    if (found.logsUnread) cannot(unread, "sessions", `A session log can't be read, so some rows have ${TITLES}.`);
    return found;
  }, TITLES);
  const canonical = (value: unknown) => (typeof value === "string" && value.trim() ? resolver()?.(value) ?? null : null);
  const ofTask = (id: string | null | undefined) => (id ? canonical(tasks()?.get(id)?.project) : null);
  const mission = (slug: string | undefined) => {
    const dir = slug ? directChild(path.join(CONTENT_ROOT, "missions"), slug) : null;
    if (!dir) return null;
    try {
      return read(path.join(dir, "README.md"), titled);
    } catch (e) {
      if (!missing(e)) cannot(unread, "missions", `A mission can't be read, so some rows have ${NAMES}.`);
      return null;
    }
  };
  const ofMission = (slug: string | undefined) => canonical(mission(slug)?.project);
  const project = ({ kind, ref }: FeedAbout) => {
    switch (kind) {
      case "task": return ofTask(ref);
      case "mission": return ofMission(ref);
      case "question": {
        const asked = questions()?.get(ref);
        return asked?.project ? canonical(asked.project) : ofTask(asked?.task);
      }
      case "project": return canonical(ref);
      case "roadmap": {
        // The reader doesn't throw for all it can't read: a damaged file comes back as `error`, on the roadmap or on a
        // stream, an unread mission as `projectUnread`, a refused folder as none.
        let roadmap: ResolvedRoadmap | null = null;
        let whole = false;
        try {
          roadmap = roadmaps.read(ref);
          const dir = directChild(path.join(CONTENT_ROOT, "roadmaps"), ref);
          whole = !roadmap?.error && !roadmap?.projectUnread && !roadmap?.streams.some((s) => s.error)
            && !(dir && ["roadmap.yaml", "streams"].some((name) => refused(path.join(dir, name))));
        } catch {
          /* named below */
        }
        if (!whole) cannot(unread, "roadmaps", "A roadmap can't be read, so some rows have no project.");
        resolver(); // the reader leaves a project out that the settings don't know: settings that can't be read are named here
        return canonical(roadmap?.project);
      }
      case "session": {
        const t = tracking();
        return ofTask(t?.tasks.get(ref)?.[0]?.id) ?? ofMission(t?.missions.get(ref)?.[0]?.id);
      }
    }
  };
  const keyed = (id: string) => tasks()?.get(id)?.key ?? id;
  /** The log somebody wrote of a session: its title, and its page in the Library. */
  const ofLog = (id: string) => {
    const log = tracking()?.missions.get(id)?.at(-1);
    if (!log?.path || !log.detail) return null;
    const file = `${log.path}/summary.md`;
    try {
      return { title: displayTitle({ title: read(path.join(CONTENT_ROOT, file), titled).title, slug: log.detail }), href: `/library?item=${encodeURIComponent(file)}` };
    } catch (e) {
      if (!missing(e)) cannot(unread, "sessions", `A session log can't be read, so some rows have ${TITLES}.`);
      return { title: displayTitle({ slug: log.detail }), href: null };
    }
  };
  const name: FeedNames = (d) => {
    const ref = d.about?.ref ?? "";
    // The settings name the statuses of tasks and of a roadmap's steps; a mission has its own few.
    const words = d.change && "to" in d.change ? { detail: [d.change.from, d.change.to].map((id) => statusWord(id, d.type === "mission" ? [] : settings().statuses)).join(" -> ") } : {};
    switch (d.about?.kind) {
      case "task": {
        const t = tasks()?.get(ref);
        return { ...d, ...words, ...(t && !t.broken ? { title: `${t.key ?? t.id} ${t.title}` } : {}) };
      }
      case "mission": {
        const now = mission(ref);
        return { ...d, ...words, ...(now ? { title: displayTitle({ title: now.title, slug: ref }) } : {}) };
      }
      case "session": {
        const log = d.untitled ? ofLog(ref) : null;
        return log ? { ...d, title: log.title, href: d.href ?? log.href, untitled: false } : d;
      }
    }
    return { ...d, ...words, ...(d.event === "inbox.triaged" && d.detail ? { detail: d.detail.replace(/\bT-\d{4,}\b/g, keyed) } : {}) };
  };
  return { project, name };
}
