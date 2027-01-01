import "server-only";

// The one list over the sessions of Claude Code, Codex, T3 and the jobs
// (GET /api/sessions/list). The readers in scripts/ find the sessions and their
// subagents, the workspace says what they belong to, and the search index
// (lib/data/session-index.ts) knows their words and lengths. The list works
// without the index: then nothing can be searched, and `search.reason` says why.
// The rows are chosen and ordered in lib/session-list.ts.

import fs from "node:fs";
import path from "node:path";
import { loadTaskSettings, projectResolver, tasksBySession, type SessionRef, type SessionTracking, type Task } from "@dodd/tasks";
import { CONTENT_ROOT, SESSIONS_INDEX_SCRIPT, STATE_ROOT } from "@/lib/config";
import { runsBySessionId } from "@/lib/jobs";
import { itemsList } from "@/lib/scan";
import { namedSessions, sessionIndex, type IndexFile } from "@/lib/data/session-index";
import { sessionDetail, SessionNotFoundError, sessionToolOf, sessionTreeHomes, sessionTrees, withRuns, withTracking, type SessionTree, type SessionTreeChild, type SessionTreeRow } from "@/lib/data/sessions";
import { homeUnreadable, TRANSCRIPT_DIR } from "@/lib/data/session-homes";
import { sessionTracking, taskStore } from "@/lib/data/tasks";
import { statOf } from "@/lib/data/ties";
import { firstNames } from "@/lib/pages/words";
import { buildSessionList, NO_INDEX, parseSessionAddress, sessionWhere, type FoundSession, type IndexFacts, type SessionList, type SessionListQuery } from "@/lib/session-list";
import type { SessionOrigin } from "@/lib/session-origin";
import { excerptOf, matchQuery, searchTerms } from "@/lib/session-search";

// Reading every session's beginning takes about two seconds on a machine with
// some 1500 of them, in child processes. Moments later the list is the same.
const FRESH_MS = 10_000;
/** The Feed follows every new line of the log, and only a new session makes a difference to it. */
const FEED_MS = 30_000;
/** While somebody types, a list this old is good enough: it is read again beside the answer. */
const TYPING_MS = 120_000;

// By the homes they were read from: a dashboard switched to its workspace's own sessions keeps none of the others.
// `crashed`: a reader ended with an error although its folder can be opened. The next question reads again, or Retry would change nothing.
// One that was only too slow is kept: sessionTrees asks it again without letting anybody wait.
let last: { key: string; at: number; trees: SessionTree[]; crashed: boolean } | null = null;
const reading = new Map<string, Promise<SessionTree[]>>();

async function trees(typing: boolean, fresh = FRESH_MS): Promise<SessionTree[]> {
  const homes = sessionTreeHomes();
  // With what can be opened now: a folder that was closed or repaired is read again at once.
  const closed = homes.map((h) => h.away || homeUnreadable(h.home, TRANSCRIPT_DIR[h.tool]));
  const key = JSON.stringify([homes, closed]);
  const read = () => {
    const now = reading.get(key) ?? sessionTrees(homes)
      .then((found) => {
        last = { key, at: Date.now(), trees: found, crashed: found.some((t, i) => t.failed && !t.slow && !closed[i]) };
        return found;
      })
      .finally(() => reading.delete(key));
    reading.set(key, now);
    return now;
  };
  const age = last?.key === key ? Date.now() - last.at : Infinity;
  if (last && !last.crashed && age < fresh) return last.trees;
  if (last && typing && age < TYPING_MS) {
    read().catch(() => { /* the next question reads again, and says what is wrong */ });
    return last.trees;
  }
  return read();
}

/** For the self-test: read the folders again with the next question. */
export function forgetSessions(): void {
  last = null;
}

/** What a session belongs to, from links that exist: the task that lists it, the mission whose log names it, and the project of either. */
export interface SessionLinks {
  project: string | null;
  task: string | null;
  /** What the owner calls the task: its key, where it has one. */
  taskKey: string | null;
  mission: string | null;
  /** The folder of the session log that names it, content-relative. */
  log: string | null;
}

/** `unread`: a session log can't be read, so a session without a mission may have one. `brokenTasks`: these task
 *  files (or their folder, then `noTasks`) can't be read, so the sessions they list show without them. */
function linkReader(): { linksOf: (sessionId: string) => SessionLinks; unread: boolean; brokenTasks: string[]; noTasks: boolean } {
  let list: Task[] = [];
  let noTasks = false;
  try {
    statOf(path.join(CONTENT_ROOT, "tasks")); // the store takes a folder it may not look at for none
    list = taskStore().list();
  } catch {
    noTasks = true;
  }
  const tasks = new Map(list.map((t) => [t.id, t]));
  let unread = false;
  let tracking: Pick<SessionTracking, "tasks" | "missions">;
  try {
    const found = sessionTracking([...tasks.values()]);
    unread = found.logsUnread;
    tracking = found;
  } catch {
    unread = true;
    tracking = { tasks: tasksBySession([...tasks.values()]), missions: new Map() };
  }
  const projectOf = projectResolver(loadTaskSettings(CONTENT_ROOT));
  const missionProject = new Map(itemsList().filter((i) => i.kind === "mission").map((i) => i as typeof i & { slug?: string; project?: string }).map((i) => [i.slug, i.project]));
  const linksOf = (sessionId: string) => {
    const own = tracking.tasks.get(sessionId) ?? [];
    // Several tasks can list a session: an open one says more than a closed one.
    const ref: SessionRef | undefined = own.find((r) => tasks.get(r.id)?.category !== "closed") ?? own[0];
    const log = tracking.missions.get(sessionId)?.[0];
    const project = (ref && tasks.get(ref.id)?.project) || (log && missionProject.get(log.id));
    return { project: projectOf(project || undefined) ?? null, task: ref?.id ?? null, taskKey: (ref && tasks.get(ref.id)?.key) || ref?.id || null, mission: log?.id ?? null, log: log?.path ?? null };
  };
  return { linksOf, unread, brokenTasks: noTasks ? ["content/tasks"] : list.filter((t) => t.broken).map((t) => `content/${t.path}`), noTasks };
}

/** What the readers give a session that has neither a name nor a message (scripts/claude-sessions.cjs, codex-sessions.cjs). */
const NO_TITLE = "(empty session)";

const TOOL_WHERE = { claude: "claude-code", codex: "codex" } as const;

/** A session or a subagent by its id: what the reader's --detail says, with where it ran and what it belongs to.
 *  The `where` of an old address may be another one now, so the id alone decides. */
export async function loadSessionDetail(id: string) {
  const tool = sessionToolOf(id);
  if (!tool) throw new SessionNotFoundError("Session not found.");
  const raw = await sessionDetail(id, ["--detail", id, "--tree"], tool);
  const { linksOf, unread: logsUnread, brokenTasks, noTasks } = linkReader();
  let runsUnread = false;
  const own = tool === "claude" ? withRuns(raw, () => { runsUnread = true; }) : raw;
  // withTracking reads the same session tracking and tasks: where that failed, it keeps no session from opening.
  const data = (tool === "claude" && !logsUnread && !noTasks ? withTracking(own) : own) as Record<string, unknown> & SessionOrigin;
  const job = !!data.job;
  return {
    ...data,
    where: sessionWhere(tool, data.ranIn, job),
    startedBy: job ? "agent" as const : data.startedBy,
    ...linksOf(id),
    /** A session log can't be read: a null `mission` or `log` says nothing, not "none". */
    logsUnread,
    /** A task file can't be read: a null `task` or `project` says nothing, not "none". */
    tasksUnread: brokenTasks.length > 0,
    /** The history of the job runs can't be read: a session without a `run` may be one. */
    runsUnread,
    parent: typeof data.parent === "string" ? `${TOOL_WHERE[tool]}:${data.parent}` : null,
  };
}

/** The sources that could not be read, each once, in words without a path. */
function unread(all: SessionTree[]): SessionList["sources"] {
  const out: SessionList["sources"] = [];
  for (const tool of ["claude", "codex"] as const) {
    const mine = all.filter((t) => t.tool === tool && t.home);
    const failed = mine.filter((t) => t.failed && !t.slow).length, slow = mine.filter((t) => t.slow).length;
    const parts = mine.reduce((n, t) => n + t.unreadable + t.broken, 0);
    const reasons = [
      all.some((t) => t.tool === tool && !t.home) && "The list of its further folders can't be read.",
      failed && (mine.length === 1 ? "Its folder can't be read." : `${failed} of its ${mine.length} folders can't be read.`),
      slow && (mine.length === 1 ? "Reading its folder took too long." : `Reading ${slow} of its ${mine.length} folders took too long.`),
      parts && `${parts} ${parts === 1 ? "file or folder" : "files or folders"} can't be read.`,
    ].filter(Boolean);
    if (reasons.length) out.push({ where: TOOL_WHERE[tool], reason: reasons.join(" ") });
  }
  return out;
}

interface Copy<T> { tree: SessionTree; of: T }

/** Every session once. One that lies in two folders (a copy, a link) is the file written last, and a subagent that
 *  only the other copy has stays; of equals the first folder's. */
function newestCopies(all: SessionTree[]) {
  const sessions = new Map<string, Copy<SessionTreeRow>>();
  const children = new Map<string, Map<string, Copy<SessionTreeChild>>>();
  const put = <T extends { mtimeMs: number }>(into: Map<string, Copy<T>>, key: string, tree: SessionTree, of: T) => {
    const other = into.get(key);
    if (!other || of.mtimeMs > other.of.mtimeMs) into.set(key, { tree, of });
  };
  for (const tree of all) {
    for (const row of tree.rows) {
      const key = `${tree.tool}:${row.sessionId}`;
      put(sessions, key, tree, row);
      const own = children.get(key) ?? new Map<string, Copy<SessionTreeChild>>();
      for (const child of row.children) put(own, child.id, tree, child);
      children.set(key, own);
    }
  }
  return { sessions, children };
}

const isMissing = (dir: string) => {
  try {
    fs.statSync(dir);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
};

/** Every session of Claude Code and Codex once, as the list has it, for the Feed. `unread`: the tools with something that can't be read,
 *  `slow`: those whose folder took too long, which says nothing about its files. A further folder that is only missing is not among it: the Sessions page and Providers say that. */
export async function everySession() {
  const all = await trees(false, FEED_MS);
  const lacks = (t: SessionTree) => (t.failed ? !t.slow && (!t.home || !isMissing(t.home)) : t.unreadable + t.broken > 0);
  const tools = (which: (t: SessionTree) => boolean) => new Set(all.filter(which).map((t) => t.tool));
  return { rows: [...newestCopies(all).sessions.values()].map(({ tree, of }) => ({ tool: tree.tool, ...of })), unread: tools(lacks), slow: tools((t) => t.slow) };
}

/** What the other sessions say of one: who started it (`parent`, an address), whom it started, and how long it was worked on.
 *  `found`: its transcript was. Whether one that was not is missing is not said from an older look at the folders. */
export async function sessionFamily(id: string, parent: string | null, found: boolean) {
  const tool = sessionToolOf(id);
  const all = await trees(found);
  const mine = all.filter((t) => !tool || t.tool === tool);
  const { sessions, children } = newestCopies(all);
  const idOf = (of: string) => parseSessionAddress(of)?.id;
  const own = [...(children.get(`${tool}:${id}`)?.values() ?? [])].map(({ of }) => of);
  /** A subagent by its id, under whichever session: one can have started another. */
  const subagent = (of: string | undefined) => {
    for (const [key, all] of children) if (of && key.startsWith(`${tool}:`) && all.has(of)) return all.get(of)!.of;
    return undefined;
  };
  const above = parent ? idOf(parent) : undefined;
  const self = parent ? subagent(id) : undefined;
  return {
    /** A folder of its tool (of any, where the session is not found) can't be read, so what is not here may be there. */
    unread: mine.some((t) => (t.failed && !t.slow) || !t.home || t.unreadable > 0),
    /** Reading one took too long: its sessions are the ones of the last time, if there was one. */
    slow: mine.some((t) => t.slow),
    /** The file of another session holds nothing that can be read. Its name still says which one it is, so it hides no session, only whose it was. */
    broken: mine.some((t) => t.broken > 0),
    subagents: own.sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? "")),
    /** What its row in the list is called: the list reads only a file's beginning, so the whole file can suggest another title. */
    title: titleOf(sessions.get(`${tool}:${id}`)?.of),
    /** The title of the session that started it. */
    parentTitle: titleOf(sessions.get(`${tool}:${above}`)?.of) ?? subagent(above)?.title ?? null,
    /** A subagent's: what its session calls it, and how it ended. */
    self: self ? { title: self.title, outcome: self.outcome } : null,
    activeMs: searchIndex().read((view) => view.sessions().get(`${tool}:${id}`)?.activeMs ?? null) ?? null,
  };
}

/** As in the list: a run of a job begins with the same prompt each time, so its job says more. */
function titleOf(row: SessionTreeRow | undefined): string | null {
  if (!row) return null;
  let run: string | undefined;
  try {
    run = runsBySessionId().get(row.sessionId)?.jobName;
  } catch { /* the open session says that the history can't be read */ }
  return row.job || run || row.label || null;
}

const searchIndex = () => sessionIndex(path.join(STATE_ROOT, "cache", "sessions-index"), SESSIONS_INDEX_SCRIPT);

/** `most`: how many rows it gives at the most, whatever the query says. */
export async function loadSessionList(query: SessionListQuery, most?: number): Promise<SessionList> {
  const all = await trees(!!query.q);
  const sources = unread(all);
  let runs: ReturnType<typeof runsBySessionId> | null = null;
  try {
    runs = runsBySessionId();
  } catch {
    sources.push({ where: "job", reason: "The history of the job runs can't be read, so some runs are listed under their tool." });
  }

  const { linksOf, unread: logsUnread, brokenTasks } = linkReader();
  if (brokenTasks.length) sources.push({ where: "tasks", reason: `${firstNames(brokenTasks)} can't be read, so sessions can miss their task and project.` });
  if (logsUnread) sources.push({ where: "logs", reason: "A session log can't be read, so missions can be missing." });
  const { sessions, children } = newestCopies(all);
  const found = new Map<string, FoundSession>();
  const files: IndexFile[] = [];
  const seen = new Set<string>();
  const offer = ({ tool, home, failed }: SessionTree, id: string, child: boolean, f: { file: string; bytes: number; mtimeMs: number }) => {
    const key = `${tool}:${id}`;
    // A home that is away right now is not offered: its files would count as deleted.
    if (!seen.has(key) && !failed) files.push({ key, tool, home, child, file: f.file, bytes: f.bytes, mtimeMs: f.mtimeMs });
    seen.add(key);
    return key;
  };
  for (const [key, { tree, of: r }] of sessions) {
    const { tool } = tree;
    const run = runs?.get(r.sessionId);
    const job = r.job || run?.jobName;
    const { log: _log, ...links } = linksOf(r.sessionId);
    found.set(key, {
      key: offer(tree, r.sessionId, false, r),
      sessionId: r.sessionId,
      where: sessionWhere(tool, r.ranIn, !!job),
      tool,
      // A run of a job begins with the same prompt each time: its job says more.
      title: job || r.label,
      // Nobody typed a scheduled run's prompt.
      startedBy: job ? "agent" : r.startedBy,
      startedAt: r.startTime,
      lastAt: r.mtime,
      outcome: run?.status === "failed" ? "failed" : null,
      ...links,
      children: [...children.get(key)!.values()]
        .sort((a, b) => (a.of.startedAt ?? "").localeCompare(b.of.startedAt ?? ""))
        .map(({ tree: home, of: c }) => ({ key: offer(home, c.id, true, c), id: c.id, title: c.title, startedAt: c.startedAt, lastAt: c.lastAt, outcome: c.outcome })),
    });
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const index = searchIndex();
  const terms = searchTerms(query.q ?? "");
  // By what the list calls them, also before the index has read them.
  const named = terms.length ? namedSessions([...found.values()].filter((s) => s.title !== NO_TITLE).map((s) => [s.key, s.title]), matchQuery(terms)) : new Set<string>();
  const page = (facts: IndexFacts) => buildSessionList([...found.values()], query, { ...facts, named: (key) => named.has(key) }, Date.now(), most);
  const answer = index.read((view) => {
    const known = view.sessions();
    const hits = terms.length ? view.hits(matchQuery(terms)) : new Map<string, { matches: number; newest: number }>();
    return {
      known,
      list: page({
        done: (key) => known.get(key)?.done === true,
        activeMs: (key) => known.get(key)?.activeMs ?? null,
        matches: (key) => hits.get(key)?.matches,
        excerpt: (key) => (hits.has(key) ? excerptOf(view.text(hits.get(key)!.newest), terms) : null),
      }),
    };
  });
  const keep = new Set(all.filter((t) => t.failed || t.unreadable).map((t) => t.home));
  // The list of the further homes can't be read: what the index holds of a home that is not known now stays.
  if (all.some((t) => !t.home)) for (const { home } of answer?.known.values() ?? []) if (!all.some((t) => t.home === home)) keep.add(home);
  index.update(files, [...keep], answer?.known ?? null);

  const { searched, of, ...list } = answer?.list ?? page(NO_INDEX);
  const reason = index.reason() ?? (terms.length ? null : "Type a letter or a number to search for.");
  const building = index.building();
  // Another Node or other words help there, and what is being prepared goes on by itself.
  const retry = index.possible() && terms.length > 0 && !(building && !reason);
  return { ...list, sources, search: query.q ? { searched, of, building, reason, retry } : null };
}
