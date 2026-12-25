// What waits for the owner and which agents work, per project, mission and roadmap step, for the pages that show
// "1 waiting" and "Agent working now" in their places (docs/dashboard/review.md). Pure and client-safe; the reads
// are in lib/data/ties.ts.
//
// Nothing is guessed from a title:
//   project: an item's own `project`, as the Review list gives it, and an agent's task's project. An agent without a
//     task goes to the projects whose repositories hold its checkout, else nowhere.
//   task: the one that asked a question. For what was found in a session's log, the tasks that name the session
//     (none when those are of different missions). For an agent, the task it names, else liveByTask.
//   mission: the task names it (`[[<slug>]]`, or the older `project: <slug>`), or the item was found in the
//     mission's own folder (each mission that holds a log of the session that asked).
//   step: a roadmap step that uses the task that asked, that the owner's action names or that an agent is on. What a session asked or left
//     behind is at no step: the session may have worked on many tasks, and nothing says which step waits for it.

import type { Task } from "@dodd/tasks";
import { slugsNamedBy } from "@dodd/tasks/derive";
import { liveByTask, type PresenceLike } from "@/lib/data/today-plan";
import { isCounted, type ReviewOwnerAction, type ReviewQueueItem, type WaitingKind } from "@/lib/review-queue";

export interface TieWaiting {
  id: string;
  kind: WaitingKind;
  title: string;
  href: string;
  /** ISO time; null when the store doesn't say. */
  since: string | null;
  /** What asked, in words. `task`: it is a task, which gets the answer. */
  askedBy: { label: string; task: boolean } | null;
}
export interface TieAgent {
  session: string;
  /** The harness the session runs in. */
  where: string;
  href: string;
  task: { id: string; key: string | null; title: string } | null;
  branch: string | null;
  /** When the session's record was first written, ISO 8601 in UTC; null: the record doesn't say. */
  startedAt: string | null;
}
export interface Tie {
  /** What the shared counter counts (waitingOf), oldest first, then the owner's actions of roadmaps: its length is the count. */
  waiting: TieWaiting[];
  working: TieAgent[];
}
export interface TieUnread { source: string; reason: string }
/** A key without anything is left out. */
export interface Ties {
  /** By canonical project key. */
  projects: Record<string, Tie>;
  /** By mission slug. */
  missions: Record<string, Tie>;
  /** By "<roadmap slug>/<stream id>:<step id>": a step's id is its own within its stream only. */
  steps: Record<string, Tie>;
  /** A source of waiting items or of working agents couldn't be read. */
  partial: boolean;
  unread: TieUnread[];
}

/** A presence record, as much of it as the ties need (@dodd/core-lib/presence). */
export type TieRecord = PresenceLike & { harness?: string; parent?: string; repo?: string | null; startedAt?: string };

export interface TiesInput {
  /** The Review list's items, oldest first. */
  items: Pick<ReviewQueueItem, "id" | "kind" | "title" | "project" | "askedBy" | "waitingSince" | "decidable" | "leftover">[];
  ownerActions: readonly ReviewOwnerAction[];
  /** By item id, the content paths the item was found in: a session may be logged in two missions. */
  foundIn: ReadonlyMap<string, readonly string[]>;
  tasks: readonly Task[];
  projectKey: (label: string | undefined) => string | null;
  /** The slugs of the missions there are. */
  missions: ReadonlySet<string>;
  homes: ReturnType<typeof missionHomes>;
  /** By task id, the steps that use it, as Ties.steps keys them. */
  steps: ReadonlyMap<string, readonly string[]>;
  /** By repository ("owner/name", lower case), the keys of the projects that list it. */
  repos: ReadonlyMap<string, readonly string[]>;
  /** Every record, not only the working ones: a child finds its parent through them. */
  presence: readonly TieRecord[];
  unread: readonly TieUnread[];
}

/** By the key of a task project, the mission it is about: the mission of its tasks that name none themselves. */
export const missionHomes = (projects: readonly { key: string; link?: string }[]): ReadonlyMap<string, string> =>
  new Map(projects.flatMap((p) => { const slug = /^\/?missions\/([^/]+)\/?$/.exec(p.link ?? "")?.[1]; return slug ? [[p.key, slug] as const] : []; }));

/** The other way round, for a mission whose file names no project: the project it belongs to. Two projects can have the same mission as their
 *  `link`; it is then the last one's, in every list and every number. */
export const projectsOfHomes = (homes: ReturnType<typeof missionHomes>): ReadonlyMap<string, string> => new Map([...homes].map(([key, slug]) => [slug, key]));

const line = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 200 ? `${t.slice(0, 199)}…` : t; };

/** Dodd writes the time as toISOString() does. A record is a file anybody can edit, so any other text is no time. */
const startOf = (value: unknown) => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? value : null;
};

export function buildTies(input: TiesInput): Ties {
  const { projectKey, missions, homes, steps, repos, presence } = input;
  const tasks = input.tasks.filter((t) => !t.broken);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const found = { projects: new Map<string, Tie>(), missions: new Map<string, Tie>(), steps: new Map<string, Tie>() };
  const missionsOf = (t: Task) => [...slugsNamedBy(t)].filter((s) => missions.has(s));
  const placesOf = (t: Task) => { const own = missionsOf(t); return own.length ? own : [homes.get(t.project ?? "") ?? []].flat().filter((s) => missions.has(s)); };

  /** Puts one thing at each of its places, once each. `stepsOf`: the tasks whose steps are among them. */
  function place(projects: readonly (string | null)[], of: readonly Task[], folders: readonly string[], add: (tie: Tie) => void, stepsOf = of) {
    const keys = {
      projects: projects.filter((k): k is string => !!k),
      missions: [...of.flatMap(placesOf), ...folders.filter((f) => missions.has(f))],
      steps: stepsOf.flatMap((t) => steps.get(t.id) ?? []),
    };
    for (const where of ["projects", "missions", "steps"] as const) {
      for (const key of new Set(keys[where])) {
        let tie = found[where].get(key);
        if (!tie) found[where].set(key, (tie = { waiting: [], working: [] }));
        add(tie);
      }
    }
  }

  function tasksOf(askedBy: ReviewQueueItem["askedBy"]): Task[] {
    if (askedBy?.kind === "task") {
      // The link names the task that was bound when it asked; `ref` may be a key that moved since.
      const task = byId.get(new URLSearchParams(askedBy.href?.split("?")[1]).get("task") ?? "");
      return task ? [task] : [];
    }
    if (askedBy?.kind !== "session") return [];
    const named = tasks.filter((t) => t.sessions?.includes(askedBy.ref) || t.worker?.session === askedBy.ref);
    const theirs = new Set(named.map((t) => missionsOf(t).sort().join("/")).filter(Boolean));
    return theirs.size > 1 ? [] : named;
  }

  for (const item of input.items) {
    if (!isCounted(item)) continue;
    const waiting: TieWaiting = { id: item.id, kind: item.kind, title: item.title, href: `/review?${new URLSearchParams({ item: item.id })}`, since: item.waitingSince, askedBy: item.askedBy && { label: item.askedBy.label, task: item.askedBy.kind === "task" } };
    const folders = (input.foundIn.get(item.id) ?? []).flatMap((file) => /^(?:content\/)?missions\/([^/]+)\//.exec(file)?.[1] ?? []);
    const of = tasksOf(item.askedBy);
    place([item.project], of, folders, (tie) => tie.waiting.push(waiting), item.askedBy?.kind === "task" ? of : []);
  }
  for (const { id, title, project, roadmap, task } of input.ownerActions) {
    const waiting: TieWaiting = { id, kind: "owner", title, href: task?.href ?? roadmap.href, since: null, askedBy: { label: roadmap.title, task: false } };
    place([project], task ? tasksOf({ kind: "task", ref: task.key, label: task.title, href: task.href }) : [], [], (tie) => tie.waiting.push(waiting));
  }

  const byKey = new Map(tasks.flatMap((t) => (t.key ? [[t.key, t] as const] : [])));
  /** The task a session is on. One it names, by id or key, open or closed, is the answer, also when it leads to none;
   *  only a session that names none is matched by worker session or worktree. */
  function on(p: TieRecord): { task: Task | null; named: boolean; branch: string | null } {
    const name = p.task?.trim().toUpperCase(), task = name ? byId.get(name) ?? byKey.get(name) : undefined;
    // As an open one: liveByTask takes no closed task, and its branch rule holds for a named one too. One record at
    // a time, as the whole list at once names only one session per task.
    const [hit] = !name ? liveByTask([p], tasks) : task ? liveByTask([{ ...p, task: task.id }], [{ ...task, category: "open" }]) : [];
    return {
      task: hit ? byId.get(hit[0])! : null,
      named: !!name,
      branch: (hit ? hit[1].branch : p.branch !== "main" ? p.branch : null) ?? null,
    };
  }

  const working = presence.filter((p) => p.state === "working");
  const live = new Map(working.map((p) => [p.session, on(p)]));
  const records = new Map(presence.map((p) => [p.session, p]));
  /** A parent, or its parent, works on the same task: that row stands for the child. Parents that lead back to the
   *  session stand for nobody, or each would hide the other. */
  function underParent(p: TieRecord): boolean {
    const task = live.get(p.session)?.task, seen = new Set<string>();
    let found = false;
    for (let up = p.parent; task && up && !seen.has(up); up = records.get(up)?.parent) {
      if (up === p.session) return false;
      seen.add(up);
      found ||= live.get(up)?.task === task;
    }
    return found;
  }

  for (const p of working) {
    if (underParent(p)) continue;
    const { task, named, branch } = live.get(p.session)!, where = p.harness ?? "claude-code";
    const agent: TieAgent = {
      session: p.session,
      where,
      href: `/sessions?${new URLSearchParams({ session: `${where}:${p.session}` })}`,
      task: task ? { id: task.id, key: task.key ?? null, title: line(task.title) } : null,
      branch,
      startedAt: startOf(p.startedAt),
    };
    const projects = task ? [projectKey(task.project)] : named ? [] : repos.get(p.repo?.toLowerCase() ?? "") ?? [];
    place(projects, task ? [task] : [], [], (tie) => tie.working.push(agent));
  }

  const unread = [...new Map(input.unread.map((u) => [`${u.source}\n${u.reason}`, u])).values()];
  return {
    projects: Object.fromEntries(found.projects),
    missions: Object.fromEntries(found.missions),
    steps: Object.fromEntries(found.steps),
    partial: unread.length > 0,
    unread,
  };
}

export interface TiesFilter { project?: string; mission?: string; roadmap?: string }

/** The part of the full answer a page asks for. What couldn't be read stays in it. */
export function filterTies(ties: Ties, { project, mission, roadmap }: TiesFilter): Ties {
  if (project === undefined && mission === undefined && roadmap === undefined) return ties;
  const pick = (from: Record<string, Tie>, keep: (key: string) => boolean) => Object.fromEntries(Object.entries(from).filter(([key]) => keep(key)));
  return {
    ...ties,
    projects: pick(ties.projects, (key) => key === project),
    missions: pick(ties.missions, (key) => key === mission),
    steps: pick(ties.steps, (key) => roadmap !== undefined && key.startsWith(`${roadmap}/`)),
  };
}
