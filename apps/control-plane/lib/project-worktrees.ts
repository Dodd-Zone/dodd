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

function kindOf({ id, result }: WorktreeSource): "facts" | "failed" | "old" | null {
  if (!result) return id === REGISTER ? "failed" : null;
  const rows = result.rows.map(record);
  if (result.worktreeFacts !== undefined || rows.some((row) => row.worktree !== undefined)) return "facts";
  return id === REGISTER || rows.some((row) => row.type === "worktree") ? "old" : null;
}

/** The sources that are about worktrees; none means the answer is `off` and nothing else needs to be read. */
export const worktreeSources = (sources: readonly WorktreeSource[]) => sources.filter((source) => kindOf(source) !== null);

const text = (v: unknown, max = 4096): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const textOrNull = (v: unknown): v is string | null => v === null || text(v);
const countOrNull = (v: unknown): v is number | null => v === null || (Number.isSafeInteger(v) && (v as number) >= 0);

/** The facts of one row, only the known keys, or null when a value is of the wrong kind. */
export function worktreeFact(value: unknown): WorktreeFact | null {
  const f = record(value);
  const { repo, project, branch, path, changed, unpushed, merged, removable, missing, task, session, changedAt } = f;
  if (!text(repo, 200) || !text(path) || !textOrNull(project) || !textOrNull(branch) || !textOrNull(task) || !textOrNull(session)) return null;
  if (!countOrNull(changed) || !countOrNull(unpushed)) return null;
  if (typeof merged !== "boolean" || typeof removable !== "boolean" || typeof missing !== "boolean") return null;
  if (changedAt !== null && !(text(changedAt, 40) && Number.isFinite(Date.parse(changedAt)))) return null;
  return { repo, project, branch, path, changed, unpushed, merged, removable, missing, task, session, changedAt };
}

/** A provider's own reason, kept short; one that could hold a path is replaced. */
function reasonsOf(note: unknown): string[] {
  const listed = record(note).unread;
  return (Array.isArray(listed) ? listed : []).slice(0, 10).map((reason) =>
    (text(reason, 200) && !/[\\/]/.test(reason) ? reason : "Part of the scan could not be read."));
}

const samePlace = (p?: string | null) => {
  const slashed = trimTrailingSlashes((p ?? "").replace(/\\/g, "/"));
  return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed;
};

export interface ProjectWorktreesInput {
  key: string;
  limit: number;
  /** As worktreeSources keeps them, each with the pack page that lists it. */
  sources: readonly (WorktreeSource & { href: string | null })[];
  projectKey: (label: string) => string | null;
  /** Read only when the project has a worktree. */
  sessions: () => ReadList<SessionRecord>;
  /** Read only when a shown worktree names a task. */
  tasks: () => ReadList<Task>;
  unread?: readonly WorktreeUnread[];
}

export function buildProjectWorktrees(input: ProjectWorktreesInput): ProjectWorktrees {
  const sources = input.sources.map((source) => ({ ...source, kind: kindOf(source) })).filter((source) => source.kind !== null);
  if (!sources.length) return OFF;
  const unread: WorktreeUnread[] = [...(input.unread ?? [])];
  const facts: WorktreeFact[] = [];
  let scannedAt: string | null = null, stale = false, answered = false;

  for (const { kind, label, result } of sources) {
    if (kind === "failed") unread.push({ source: label, reason: "The pack's dashboard provider could not answer." });
    if (kind !== "facts" || !result) continue;
    const reasons = reasonsOf(result.worktreeFacts);
    if (result.error && !reasons.length && (result.fetchedAt || result.rows.length)) reasons.push("The last scan reported an error.");
    unread.push(...reasons.map((reason) => ({ source: label, reason })));
    let odd = 0;
    for (const row of result.rows) {
      const given = record(row).worktree;
      if (given === undefined) continue;
      const fact = worktreeFact(given);
      if (fact) facts.push(fact);
      else odd += 1;
    }
    if (odd) unread.push({ source: label, reason: `${odd} row${odd === 1 ? " does" : "s do"} not fit and ${odd === 1 ? "is" : "are"} left out.` });
    const at = result.fetchedAt && Number.isFinite(Date.parse(result.fetchedAt)) ? result.fetchedAt : null;
    // No time, no row and no reason: there is no scan yet.
    if (at || result.rows.length || reasons.length) answered = true;
    if (at && (!scannedAt || Date.parse(at) < Date.parse(scannedAt))) scannedAt = at;
    stale ||= result.stale === true;
  }

  const state = sources.some((s) => s.kind === "facts")
    ? (answered || sources.some((s) => s.kind === "failed") ? "ok" : "waiting")
    : sources.some((s) => s.kind === "failed") ? "ok" : "old";
  const mine = facts.filter((fact) => fact.project !== null && input.projectKey(fact.project) === input.key);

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
    if (!task) return null;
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
