// The worktrees of one project, for GET /api/projects/<key>/worktrees (docs/modules-and-packs.md, "Worktree facts").
// Pure; the reads are in lib/data/project-worktrees.ts. The core knows no pack by name: it takes the rows of any
// provider source that carry `worktree`, and checks each value. A row belongs to the project its `project` names,
// never to one guessed from its path.

import { sessionHref } from "@dodd/tasks";
import type { Task } from "@dodd/tasks";
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import type { WorktreeFact } from "@/lib/dashboard-provider";

export interface WorktreeRow extends Pick<WorktreeFact, "repo" | "branch" | "path" | "changed" | "unpushed" | "merged" | "removable" | "missing" | "changedAt"> {
  task: { id: string; key: string | null; title: string; href: string } | null;
  /** A session that works in it now. */
  usedBy: { session: string; where: string; href: string } | null;
}
export interface WorktreeUnread { source: string; reason: string }
export interface ProjectWorktrees {
  /** off: no pack gives worktrees; old: its pack gives no facts yet; waiting: there is no scan yet. */
  state: "ok" | "off" | "old" | "waiting";
  rows: WorktreeRow[];
  /** Every worktree of the project; `rows` holds at most the limit. */
  total: number;
  scannedAt: string | null;
  stale: boolean;
  /** The pack's page. */
  more: { href: string } | null;
  unread: WorktreeUnread[];
}

/** One provider source as it answered; `result` null when its provider failed or did not load. */
export interface WorktreeSource {
  id: string;
  label: string;
  result: { rows: readonly unknown[]; fetchedAt?: string; stale?: boolean; error?: string; worktreeFacts?: unknown } | null;
  /** Its pack has given worktree facts before in this process, so its failure is one of the list. */
  gaveFacts?: boolean;
}
/** A presence record, as much of it as "who uses it" needs, with its state already worked out. */
export interface SessionRecord {
  session: string;
  state: string;
  lastSeen: string;
  harness?: string;
  worktree?: string | null;
  targets?: readonly { worktree?: string | null }[];
}
export interface ReadList<T> { list: T[]; unread: WorktreeUnread[] }

export const OFF: ProjectWorktrees = { state: "off", rows: [], total: 0, scannedAt: null, stale: false, more: null, unread: [] };

/** The source id a worktrees register is declared with: how a pack without facts, or one that fails, is still known. */
const REGISTER = "worktrees";
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});

/** unanswered: a source that failed and isn't known to be about worktrees. */
function kindOf({ id, result, gaveFacts }: WorktreeSource): "facts" | "failed" | "unanswered" | "old" | null {
  if (!result) return id === REGISTER || gaveFacts ? "failed" : "unanswered";
  const rows = result.rows.map(record);
  if (result.worktreeFacts !== undefined || rows.some((row) => row.worktree !== undefined)) return "facts";
  return id === REGISTER || rows.some((row) => row.type === "worktree") ? "old" : null;
}

/** The sources that are, or may be, about worktrees. */
export const worktreeSources = (sources: readonly WorktreeSource[]) => sources.filter((source) => kindOf(source) !== null);
export const givesFacts = (source: WorktreeSource) => kindOf(source) === "facts";

const unanswered = ({ label }: WorktreeSource): WorktreeUnread => ({ source: label, reason: `${label} didn't answer; if it lists worktrees, they are missing here.` });
/** When no source is known to be about worktrees the answer is `off`, with these lines; else null. */
export const offLines = (sources: readonly WorktreeSource[]) =>
  (sources.every((source) => kindOf(source) === "unanswered") ? sources.map(unanswered) : null);

const text = (v: unknown, max = 4096): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const textOrNull = (v: unknown): v is string | null => v === null || text(v);
const countOrNull = (v: unknown): v is number | null => v === null || (Number.isSafeInteger(v) && (v as number) >= 0);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** An ISO time and nothing around it: Date.parse alone also takes text with more in it. */
const isoTime = (v: unknown): v is string => typeof v === "string" && ISO.test(v) && Number.isFinite(Date.parse(v));

/** The facts of one row, only the known keys, or null when a value is of the wrong kind. Never throws. */
export function worktreeFact(value: unknown): WorktreeFact | null {
  try {
    return factIn(record(value));
  } catch {
    return null;
  }
}

function factIn(f: Record<string, unknown>): WorktreeFact | null {
  const { repo, project, branch, path, changed, unpushed, merged, removable, missing, task, session, changedAt } = f;
  if (!text(repo, 200) || !text(path) || !textOrNull(project) || !textOrNull(branch) || !textOrNull(task) || !textOrNull(session)) return null;
  if (!countOrNull(changed) || !countOrNull(unpushed)) return null;
  if (typeof merged !== "boolean" || typeof removable !== "boolean" || typeof missing !== "boolean") return null;
  if (changedAt !== null && !isoTime(changedAt)) return null;
  return { repo, project, branch, path, changed, unpushed, merged, removable, missing, task, session, changedAt };
}

/** What one row gives: its facts, "odd" for a worktree row whose facts don't fit or are not there, null for another. */
function readRow(row: unknown): WorktreeFact | "odd" | null {
  try {
    const { worktree, type } = record(row);
    if (worktree === undefined) return type === "worktree" ? "odd" : null;
    return worktreeFact(worktree) ?? "odd";
  } catch {
    return "odd";
  }
}

const PART = "Part of the scan could not be read.";

/** A provider's own reasons, kept short; one that could hold a path is replaced. Never throws. */
function reasonsOf(note: unknown): string[] {
  if (note === undefined) return [];
  try {
    const listed = record(note).unread;
    if (!Array.isArray(listed)) return [PART];
    const shown = listed.slice(0, 10).map((reason) => (text(reason, 200) && !/[\\/]/.test(reason) ? reason : PART));
    return listed.length > 10 ? [...shown, `and ${listed.length - 10} more`] : shown;
  } catch {
    return [PART];
  }
}

/** One checkout however it is written, from the text alone: Windows' long-path prefix says nothing, and a drive or
 *  network path ignores case. */
const samePlace = (p?: string | null) => {
  const slashed = trimTrailingSlashes((p ?? "").replace(/\\/g, "/").replace(/^\/\/\?\/(unc\/)?/i, (_, unc) => (unc ? "//" : "")));
  return /^([a-z]:|\/\/)/i.test(slashed) ? slashed.toLowerCase() : slashed;
};

export interface ProjectWorktreesInput {
  key: string;
  limit: number;
  /** As worktreeSources keeps them, each with the pack page that lists it. */
  sources: readonly (WorktreeSource & { href: string | null })[];
  projectKey: (label: string) => string | null;
  /** Whether a name fits this project and another one too: then it is given to neither. */
  sharedName?: (label: string) => boolean;
  /** Read only when the project has a worktree. */
  sessions: () => ReadList<SessionRecord>;
  /** Read only when a shown worktree names a task. */
  tasks: () => ReadList<Task>;
  unread?: readonly WorktreeUnread[];
}

export function buildProjectWorktrees(input: ProjectWorktreesInput): ProjectWorktrees {
  const sources = input.sources.map((source) => ({ ...source, kind: kindOf(source) })).filter((source) => source.kind !== null);
  const off = offLines(sources);
  if (off) return { ...OFF, unread: off };
  const unread: WorktreeUnread[] = [...(input.unread ?? [])];
  const facts: WorktreeFact[] = [];
  let scannedAt: string | null = null, stale = false, answered = false;
  const waiting: string[] = [];
  const withFacts = sources.some((s) => s.kind === "facts");

  for (const source of sources) {
    const { kind, label, result } = source;
    if (kind === "failed") unread.push({ source: label, reason: "The pack's dashboard provider could not answer." });
    if (kind === "unanswered") unread.push(unanswered(source));
    if (kind === "old" && withFacts) unread.push({ source: label, reason: `${label} gives no facts yet; its worktrees are missing here.` });
    if (kind !== "facts" || !result) continue;
    const reasons = reasonsOf(result.worktreeFacts);
    if (result.error && !reasons.length && (result.fetchedAt || result.rows.length)) reasons.push("The last scan reported an error.");
    const at = isoTime(result.fetchedAt) ? result.fetchedAt : null;
    if (result.fetchedAt !== undefined && !at) reasons.push("The time of the scan can't be read.");
    unread.push(...reasons.map((reason) => ({ source: label, reason })));
    let odd = 0;
    for (const row of result.rows) {
      const fact = readRow(row);
      if (fact === "odd") odd += 1;
      else if (fact) facts.push(fact);
    }
    if (odd) unread.push({ source: label, reason: `${odd} row${odd === 1 ? " does" : "s do"} not fit and ${odd === 1 ? "is" : "are"} left out.` });
    // No time, no row and no reason: there is no scan yet.
    if (at || result.rows.length || reasons.length) answered = true;
    else waiting.push(label);
    if (at && (!scannedAt || Date.parse(at) < Date.parse(scannedAt))) scannedAt = at;
    stale ||= result.stale === true;
  }

  const state = sources.some((s) => s.kind === "facts")
    ? (answered || sources.some((s) => s.kind === "failed") ? "ok" : "waiting")
    : sources.some((s) => s.kind === "failed") ? "ok" : "old";
  // Beside a source that answered, one without a scan would otherwise be missing without a word.
  if (state === "ok") unread.push(...waiting.map((label) => ({ source: label, reason: `${label} has no scan yet; its worktrees are missing here.` })));
  const mine: WorktreeFact[] = [];
  let shared = 0;
  for (const fact of facts) {
    if (fact.project === null) continue;
    if (input.sharedName?.(fact.project)) shared += 1;
    else if (input.projectKey(fact.project) === input.key) mine.push(fact);
  }
  if (shared) unread.push({ source: "project", reason: `${shared} worktree${shared === 1 ? " names" : "s name"} a project that isn't the only one of that name.` });

  let working: SessionRecord[] = [];
  if (mine.length) {
    const read = input.sessions();
    unread.push(...read.unread);
    working = read.list.filter((s) => s.state === "working").sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
  }
  const checkouts = new Set(facts.map((fact) => samePlace(fact.path)));
  /** A session in this checkout, else one that pushed from it, else the one that made it, unless that one is in another worktree. */
  const userOf = (fact: WorktreeFact) => {
    const here = samePlace(fact.path);
    return working.find((s) => samePlace(s.worktree) === here)
      ?? working.find((s) => s.targets?.some((t) => samePlace(t.worktree) === here))
      ?? working.find((s) => s.session === fact.session && !checkouts.has(samePlace(s.worktree)));
  };

  const users = new Map(mine.map((fact) => [fact, userOf(fact)]));
  // In use first, then with changed files, then the rest; removable ones last. Within each, the latest change first.
  const rank = (f: WorktreeFact) => (users.get(f) ? 0 : f.removable ? 3 : f.changed ? 1 : 2);
  const when = (f: WorktreeFact) => (f.changedAt ? Date.parse(f.changedAt) : 0);
  const shown = [...mine].sort((a, b) => rank(a) - rank(b) || when(b) - when(a)
    || a.repo.localeCompare(b.repo) || (a.branch ?? a.path).localeCompare(b.branch ?? b.path)).slice(0, input.limit);

  let tasks: Task[] = [];
  if (shown.some((fact) => fact.task)) {
    const read = input.tasks();
    unread.push(...read.unread);
    tasks = read.list;
  }
  const taskOf = (name: string | null): WorktreeRow["task"] => {
    if (!name) return null;
    const wanted = name.toUpperCase();
    const task = tasks.find((t) => t.id === wanted) ?? tasks.find((t) => t.key === wanted);
    if (!task) {
      // A key stands inside the file, so a file that can't be read may be the one that is wanted.
      const broken = tasks.filter((t) => t.broken).length;
      if (broken && !/^T-\d+$/.test(wanted) && /^[A-Z][A-Z0-9_]{0,15}-\d{1,9}$/.test(wanted)) {
        unread.push({ source: "tasks", reason: `The task ${wanted} wasn't found, and ${broken} task${broken === 1 ? "" : "s"} can't be read.` });
      }
      return null;
    }
    if (task.broken) {
      unread.push({ source: "tasks", reason: `The task ${task.id} can't be read.` });
      return null;
    }
    const title = task.title.replace(/\s+/g, " ").trim();
    return { id: task.id, key: task.key ?? null, title: title.length > 200 ? `${title.slice(0, 199)}…` : title, href: `/tasks?${new URLSearchParams({ task: task.id })}` };
  };

  const rows = shown.map((fact): WorktreeRow => {
    const user = users.get(fact), where = user?.harness ?? "claude-code";
    const { repo, branch, path, changed, unpushed, merged, removable, missing, changedAt } = fact;
    return {
      repo, branch, path, changed, unpushed, merged, removable, missing, changedAt,
      task: taskOf(fact.task),
      usedBy: user ? { session: user.session, where, href: sessionHref(where, user.session) } : null,
    };
  });
  const href = sources.find((s) => s.href)?.href;
  return {
    state, rows, total: mine.length, scannedAt, stale,
    more: href ? { href } : null,
    unread: [...new Map(unread.map((u) => [`${u.source}\n${u.reason}`, u])).values()],
  };
}
