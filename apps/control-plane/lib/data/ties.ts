import "server-only";

// The reads behind GET /api/ties (lib/ties.ts puts them together). It writes nothing of its own. A source that can't
// be read is named by a fixed sentence (a store's own error may hold a path), so an empty answer is never read as
// "nothing waiting, nobody working". Only "not there" counts as empty: a path that isn't allowed is named too.
//
// Four pages ask for this, so what is slow is kept until a file it came from changes: the waiting items are the shared
// counter's own kept read (lib/data/counts.ts), and the roadmaps' steps are kept here. Who works is never kept.

import fs from "node:fs";
import path from "node:path";
import { projectResolver, type Task } from "@dodd/tasks";
import { repoFromRemoteUrl } from "@dodd/core-lib/gh-accounts";
import { presenceDir, presenceState, readPresence, WORKING_MS } from "@dodd/core-lib/presence";
import { readProjectDocuments } from "@dodd/core-lib/project-identity";
import { roadmapReader } from "@dodd/roadmaps";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadOpenItems, someRefused } from "@/lib/data/counts";
import { taskStore } from "@/lib/data/tasks";
import { buildTies, missionHomes, type TieAgent, type TieRecord, type Ties, type TieUnread } from "@/lib/ties";

/** The date and kind of a path, none when it isn't there (on Linux also a file on the way to it); any other failure
 *  is thrown: what isn't allowed isn't missing. */
export function statOf(file: string): fs.Stats | undefined {
  try {
    return fs.statSync(file);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || (code === "ENOTDIR" && process.platform !== "win32")) return undefined;
    throw error;
  }
}

/** What is in a folder, nothing when there is no folder; any other failure is thrown. */
export function entriesIn(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Files with their dates, as one key, and the youngest of the dates. */
interface Stamp { lines: string[]; newest: number }
function stamp(file: string, into: Stamp) {
  const at = statOf(file)?.mtimeMs ?? 0;
  into.lines.push(`${file}:${at}`);
  into.newest = Math.max(into.newest, at);
}
/** A linked folder is followed, as the roadmap's reader does, but no link inside it, so links that lead in a circle
 *  end. */
function stampUnder(dir: string, into: Stamp, linked = false) {
  for (const entry of entriesIn(dir)) {
    const file = path.join(dir, entry.name);
    stamp(file, into);
    if (entry.isDirectory()) stampUnder(file, into, linked);
    else if (entry.isSymbolicLink() && !linked && statOf(file)?.isDirectory()) stampUnder(file, into, true);
  }
}

/** A roadmap step that uses a task. `key`: as Ties.steps has it. */
export interface StepOfTask { key: string; title: string; roadmap: string; stream: string; roadmapTitle: string }
interface Steps { byTask: Map<string, StepOfTask[]>; unread: TieUnread[] }
/** By roadmap, each of its steps that uses a task, with that task. */
const keptSteps = new Map<string, { key: string; uses: [string, StepOfTask][] }>();
/** A file written this shortly before a read may change again under the same date, as in lib/data/counts.ts. */
const SETTLE_MS = 2_000;

/** By task id, the roadmap steps that use it. A roadmap is kept until a file of it or of a task changes, and never
 *  when it or a task file couldn't be read (`refused`): a right to read can come back without a new date. Not the
 *  roadmaps' own kept read (lib/data/roadmaps.ts): each write of an agent's presence drops that one, and resolving
 *  them again takes about a second. */
function roadmapSteps(refused: boolean): Steps {
  const root = path.join(CONTENT_ROOT, "roadmaps"), tasks = path.join(CONTENT_ROOT, "tasks"), started = Date.now();
  const ofTasks: Stamp = { lines: [], newest: 0 };
  for (const { name } of entriesIn(tasks)) stamp(path.join(tasks, name), ofTasks);

  const byTask: Steps["byTask"] = new Map(), unread: TieUnread[] = [];
  // Its own, not the page's: what is kept below must not be older than the stamps.
  const read = roadmapReader(CONTENT_ROOT, STATE_ROOT);
  // The folders listRoadmaps takes for roadmaps: a link is none, so a dangling one costs no other its steps.
  for (const slug of entriesIn(root).filter((e) => e.isDirectory() && !/^[_.]/.test(e.name)).map((e) => e.name).sort()) {
    const own: Stamp = { lines: [], newest: 0 };
    let whole = true;
    try {
      stampUnder(path.join(root, slug), own);
    } catch {
      whole = false;
    }
    const key = [...own.lines, ...ofTasks.lines].join("|"), kept = keptSteps.get(slug);
    let uses = whole && kept?.key === key ? kept.uses : undefined;
    if (!uses) {
      let roadmap: ReturnType<typeof read> = null;
      try {
        roadmap = read(slug);
      } catch { /* named below */ }
      if (!roadmap || roadmap.error || roadmap.streams.some((s) => s.error)) whole = false;
      uses = (roadmap?.streams ?? []).flatMap((stream) => stream.phases.flatMap((p) => p.items).flatMap((it): [string, StepOfTask][] => {
        const id = it.id ?? it.step, task = it.linkedTask?.id;
        return id && task ? [[task, { key: `${slug}/${stream.id}:${id}`, title: it.title, roadmap: slug, stream: stream.id, roadmapTitle: roadmap!.title }]] : [];
      }));
      if (whole && !refused && Math.max(own.newest, ofTasks.newest) < started - SETTLE_MS) keptSteps.set(slug, { key, uses });
      else keptSteps.delete(slug);
    }
    if (!whole) unread.push({ source: "roadmap", reason: `The roadmap ${slug} can't be read in full.` });
    for (const [task, step] of uses) byTask.set(task, [...(byTask.get(task) ?? []), step]);
  }
  return { byTask, unread };
}

/** What the ties use of a record; each is a text or not there. */
const TEXTS = ["task", "parent", "branch", "repo", "harness", "worktree"];

/** The records an answer needs, read on every request: those that may be of a working session, and their parents.
 *  Only a file written in the last 10 minutes can be one, as a record is written when its session is seen; the
 *  hundreds of older ones aren't opened. */
function presenceNow(): { rows: TieRecord[]; skipped: number } {
  const dir = presenceDir(STATE_ROOT), now = Date.now(), rows = new Map<string, TieRecord>();
  const add = (session: string) => {
    const found = readPresence(STATE_ROOT, session) as Record<string, unknown> | null;
    // A value of the wrong kind: the record can't be read.
    const record = found && TEXTS.every((name) => found[name] == null || typeof found[name] === "string") ? found as ReturnType<typeof readPresence> : null;
    if (record) rows.set(session, { ...record, state: presenceState(record, now) });
    return record;
  };
  let skipped = 0;
  for (const { name } of entriesIn(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      if ((statOf(path.join(dir, name))?.mtimeMs ?? 0) > now - WORKING_MS && !add(name.slice(0, -5))) skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  for (const row of [...rows.values()]) {
    for (let up = row.parent; up && !rows.has(up); ) up = add(up)?.parent;
  }
  return { rows: [...rows.values()], skipped };
}

/** owner/name in lower case, as a presence record holds it, of a remote as a project file may write it: a GitHub
 *  address, or that already. */
function repoName(remote: string): string | undefined {
  return (repoFromRemoteUrl(remote) ?? /^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim())?.[1])?.toLowerCase();
}

export async function loadTies(): Promise<Ties> {
  const unread: TieUnread[] = [];
  const read = <T>(source: string, reason: string, without: T, run: () => T): T => {
    try {
      return run();
    } catch {
      unread.push({ source, reason });
      return without;
    }
  };

  // The one read that is awaited comes first. What follows is read in one go, so a task and the agent that names it
  // are of the same moment. The shared counter's read never waits for Inbound: a request of it has no project, task or
  // mission anyway.
  let open: Awaited<ReturnType<typeof loadOpenItems>> = { items: [], ownerActions: [], foundIn: new Map(), unread: [] };
  try {
    open = await loadOpenItems();
    unread.push(...open.unread);
  } catch {
    unread.push({ source: "review", reason: "What waits for you can't be read." });
  }

  const store = taskStore(), tasksDir = path.join(CONTENT_ROOT, "tasks");
  const listed = read<Task[] | undefined>("tasks", "The tasks can't be read.", undefined, () => {
    statOf(tasksDir); // the store takes a folder it may not look at for none
    return store.list();
  });
  const broken = (listed ?? []).filter((t) => t.broken).length;
  if (broken) unread.push({ source: "tasks", reason: `${broken} task file${broken === 1 ? "" : "s"} can't be read.` });
  // The settings' reader answers a damaged file with the defaults and takes one it may not look at for none.
  const noSettings = "The task settings can't be read.";
  read("tasks", noSettings, undefined, () => statOf(path.join(tasksDir, "settings.yaml")));
  let homes: ReturnType<typeof missionHomes> = new Map();
  const projectKey = read<(label: string | undefined) => string | null>("tasks", noSettings, () => null, () => {
    const settings = store.settings(), resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    if (settings.error) unread.push({ source: "tasks", reason: noSettings });
    homes = missionHomes(settings.projects);
    // projectResolver gives back a label it doesn't know; here that is no project.
    return (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
  });

  const missions = read("mission", "The missions can't be read.", new Set<string>(), () => {
    const dir = path.join(CONTENT_ROOT, "missions"), found = new Set<string>();
    for (const { name } of entriesIn(dir)) {
      read("mission", `The mission ${name} can't be read.`, undefined, () => {
        if (statOf(path.join(dir, name, "README.md"))) found.add(name);
      });
    }
    return found;
  });

  const steps = read("roadmap", "The roadmaps can't be read.", { byTask: new Map(), unread: [] } as Steps, () => roadmapSteps(someRefused(listed ?? [])));
  unread.push(...steps.unread);

  const repos = new Map<string, string[]>();
  read("project", "The projects' files can't be read.", undefined, () => {
    let invalid = 0;
    const { canonical, legacy } = readProjectDocuments(WORKSPACE_ROOT, () => { invalid += 1; });
    const add = (key: string, remote: unknown) => {
      const repo = typeof remote === "string" ? repoName(remote) : undefined;
      if (!repo) return;
      const keys = repos.get(repo) ?? [];
      if (!keys.includes(key)) repos.set(repo, [...keys, key]);
    };
    for (const { manifest } of canonical) for (const { remote } of manifest.repos ?? []) add(manifest.key, remote);
    // An older Worktrees profile names its project by `project`, and no schema has checked it: a value of the wrong
    // kind would hide repositories without a word, so its file counts as unreadable. None at all is normal.
    for (const { data } of legacy) {
      const { project, repos: listed } = data as { project?: unknown; repos?: unknown };
      const rows = (Array.isArray(listed) ? listed : []) as ({ remote?: unknown } | null)[];
      const odd = (value: unknown) => value != null && typeof value !== "string";
      if (odd(project) || (listed != null && !Array.isArray(listed)) || rows.some((row) => row != null && (typeof row !== "object" || odd(row.remote)))) invalid += 1;
      const key = typeof project === "string" ? projectKey(project) : null;
      if (key) for (const row of rows) add(key, row?.remote);
    }
    if (invalid) unread.push({ source: "project", reason: `${invalid} project file${invalid === 1 ? "" : "s"} can't be read.` });
  });

  const presence = read<TieRecord[]>("presence", "The working agents can't be read.", [], () => {
    const { rows, skipped } = presenceNow();
    if (skipped) unread.push({ source: "presence", reason: `${skipped} record${skipped === 1 ? "" : "s"} of working agents can't be read.` });
    return rows;
  });

  return buildTies({ items: open.items, ownerActions: open.ownerActions, foundIn: open.foundIn, tasks: listed ?? [], projectKey, missions, homes, steps: new Map([...steps.byTask].map(([task, uses]) => [task, uses.map((step) => step.key)])), repos, presence, unread });
}

/** One task's part of it, for the task's own panel: the steps that use it, and the agents that work on it. `tasks`: every one, as an agent
 *  that names none is matched with all of them. What can't be read goes into `unread`. */
export function tiesOfTask(id: string, tasks: readonly Task[], unread: TieUnread[]): { steps: StepOfTask[]; working: TieAgent[] } {
  let steps: StepOfTask[] = [], presence: TieRecord[] = [];
  try {
    const all = roadmapSteps(someRefused([...tasks]));
    steps = all.byTask.get(id) ?? [];
    unread.push(...all.unread);
  } catch {
    unread.push({ source: "roadmap", reason: "The roadmaps can't be read." });
  }
  try {
    const { rows, skipped } = presenceNow();
    presence = rows;
    if (skipped) unread.push({ source: "presence", reason: `${skipped} record${skipped === 1 ? "" : "s"} of working agents can't be read.` });
  } catch {
    unread.push({ source: "presence", reason: "The working agents can't be read." });
  }
  // The task is its own one place here, so the answer holds only what is on it.
  const nothing = { items: [], ownerActions: [], foundIn: new Map(), projectKey: () => null, missions: new Set<string>(), homes: new Map(), repos: new Map(), unread: [] };
  return { steps, working: buildTies({ ...nothing, tasks, steps: new Map([[id, [id]]]), presence }).steps[id]?.working ?? [] };
}
