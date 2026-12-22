import "server-only";

// The reads behind GET /api/ties (lib/ties.ts puts them together). It writes nothing of its own. A source that can't
// be read is named by a fixed sentence (a store's own error may hold a path), so an empty answer is never read as
// "nothing waiting, nobody working".
//
// Four pages ask for this, so what is slow is kept until a file it came from changes: the waiting items are the shared
// counter's own kept read (lib/data/counts.ts), and the roadmaps' steps are kept here. Who works is never kept.

import fs from "node:fs";
import path from "node:path";
import { projectResolver, type Task } from "@dodd/tasks";
import { presenceDir, presenceState, readPresence, WORKING_MS } from "@dodd/core-lib/presence";
import { readProjectDocuments } from "@dodd/core-lib/project-identity";
import { getRoadmap } from "@dodd/roadmaps";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadOpenItems } from "@/lib/data/counts";
import { taskStore } from "@/lib/data/tasks";
import { buildTies, type TieRecord, type Ties, type TieUnread } from "@/lib/ties";

/** The names in a folder, none when there is no folder; any other failure is thrown. */
function namesIn(dir: string, recursive = false): string[] {
  try {
    return fs.readdirSync(dir, { encoding: "utf8", recursive });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

const mtime = (file: string) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

interface Steps { byTask: Map<string, string[]>; unread: TieUnread[] }
let keptSteps: { key: string; steps: Steps } | null = null;
/** A file written this shortly before a read may change again under the same date, as in lib/data/counts.ts. */
const SETTLE_MS = 2_000;

/** By task id, the roadmap steps that use it, kept until a file of a roadmap or a task changes. Not the roadmaps' own
 *  kept read (lib/data/roadmaps.ts): each write of an agent's presence drops that one, and resolving them again takes
 *  about a second. */
function roadmapSteps(): Steps {
  const root = path.join(CONTENT_ROOT, "roadmaps"), tasks = path.join(CONTENT_ROOT, "tasks");
  const files = [...namesIn(root, true).map((n) => path.join(root, n)), ...namesIn(tasks).map((n) => path.join(tasks, n))];
  const times = files.map(mtime), key = `${files.join("|")}|${times.join(",")}`, started = Date.now();
  if (keptSteps?.key === key) return keptSteps.steps;

  const byTask = new Map<string, string[]>(), unread: TieUnread[] = [];
  let failed = false;
  // The folders listRoadmaps takes for roadmaps; resolving each once is half of what listing and loading them costs.
  for (const slug of namesIn(root).filter((n) => !/^[_.]/.test(n) && fs.statSync(path.join(root, n)).isDirectory()).sort()) {
    let roadmap: ReturnType<typeof getRoadmap> = null;
    try {
      roadmap = getRoadmap(CONTENT_ROOT, STATE_ROOT, slug);
    } catch {
      failed = true;
    }
    if (!roadmap || roadmap.error || roadmap.streams.some((s) => s.error)) unread.push({ source: "roadmap", reason: `The roadmap ${slug} can't be read in full.` });
    for (const it of (roadmap?.streams ?? []).flatMap((stream) => stream.phases.flatMap((p) => p.items))) {
      const id = it.id ?? it.step, task = it.linkedTask?.id;
      if (id && task) byTask.set(task, [...(byTask.get(task) ?? []), `${slug}/${id}`]);
    }
  }
  const steps = { byTask, unread };
  keptSteps = !failed && times.every((t) => t < started - SETTLE_MS) ? { key, steps } : null;
  return steps;
}

/** The records an answer needs, read on every request: those that may be of a working session, and their parents.
 *  Only a file written in the last 10 minutes can be one, as a record is written when its session is seen; the
 *  hundreds of older ones aren't opened. */
function presenceNow(): { rows: TieRecord[]; skipped: number } {
  const dir = presenceDir(STATE_ROOT), now = Date.now(), rows = new Map<string, TieRecord>();
  const add = (session: string) => {
    const record = readPresence(STATE_ROOT, session);
    if (record) rows.set(session, { ...record, state: presenceState(record, now) });
    return record;
  };
  let skipped = 0;
  for (const name of namesIn(dir)) {
    if (name.endsWith(".json") && mtime(path.join(dir, name)) > now - WORKING_MS && !add(name.slice(0, -5))) skipped += 1;
  }
  for (const row of [...rows.values()]) {
    for (let up = row.parent; up && !rows.has(up); ) up = add(up)?.parent;
  }
  return { rows: [...rows.values()], skipped };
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

  const store = taskStore();
  const listed = read<Task[] | undefined>("tasks", "The tasks can't be read.", undefined, () => store.list());
  const broken = (listed ?? []).filter((t) => t.broken).length;
  if (broken) unread.push({ source: "tasks", reason: `${broken} task file${broken === 1 ? "" : "s"} can't be read.` });
  const projectKey = read<(label: string | undefined) => string | null>("tasks", "The task settings can't be read.", () => null, () => {
    const settings = store.settings(), resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    // projectResolver gives back a label it doesn't know; here that is no project.
    return (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
  });

  // The shared counter's read never waits for Inbound: a request of it has no project, task or mission anyway.
  let open: Awaited<ReturnType<typeof loadOpenItems>> = { items: [], foundIn: new Map(), unread: [] };
  try {
    open = await loadOpenItems();
    unread.push(...open.unread);
  } catch {
    unread.push({ source: "review", reason: "What waits for you can't be read." });
  }

  const missions = read("mission", "The missions can't be read.", new Set<string>(), () => {
    const dir = path.join(CONTENT_ROOT, "missions");
    return new Set(namesIn(dir).filter((name) => fs.existsSync(path.join(dir, name, "README.md"))));
  });

  const steps = read("roadmap", "The roadmaps can't be read.", { byTask: new Map<string, string[]>(), unread: [] }, roadmapSteps);
  unread.push(...steps.unread);

  const repos = new Map<string, string[]>();
  read("project", "The projects' files can't be read.", undefined, () => {
    let invalid = 0;
    const { canonical, legacy } = readProjectDocuments(WORKSPACE_ROOT, () => { invalid += 1; });
    if (invalid) unread.push({ source: "project", reason: `${invalid} project file${invalid === 1 ? "" : "s"} can't be read.` });
    const add = (key: string, remote: unknown) => {
      const repo = typeof remote === "string" ? remote.toLowerCase() : "", keys = repos.get(repo) ?? [];
      if (repo && !keys.includes(key)) repos.set(repo, [...keys, key]);
    };
    for (const { manifest } of canonical) for (const { remote } of manifest.repos ?? []) add(manifest.key, remote);
    // An older Worktrees profile names its project by `project` and isn't checked by a schema here.
    for (const { data } of legacy) {
      const { project, repos: listed } = data as { project?: unknown; repos?: unknown }, key = typeof project === "string" ? projectKey(project) : null;
      if (key && Array.isArray(listed)) for (const repo of listed) add(key, (repo as { remote?: unknown } | null)?.remote);
    }
  });

  const presence = read<TieRecord[]>("presence", "The working agents can't be read.", [], () => {
    const { rows, skipped } = presenceNow();
    if (skipped) unread.push({ source: "presence", reason: `${skipped} record${skipped === 1 ? "" : "s"} of working agents can't be read.` });
    return rows;
  });

  return buildTies({ items: open.items, foundIn: open.foundIn, tasks: listed ?? [], projectKey, missions, steps: steps.byTask, repos, presence, unread });
}
