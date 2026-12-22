import "server-only";

// The reads behind GET /api/ties (lib/ties.ts puts them together). It only reads; listPresence drops the records of
// sessions that are long gone, as it does for every reader. A source that can't be read is named by a fixed sentence
// (a store's own error may hold a path), so an empty answer is never read as "nothing waiting, nobody working".

import fs from "node:fs";
import path from "node:path";
import { projectResolver, type Task } from "@dodd/tasks";
import { listPresence, presenceDir } from "@dodd/core-lib/presence";
import { readProjectDocuments } from "@dodd/core-lib/project-identity";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadReviewQueue } from "@/lib/data/review-queue";
import { loadRoadmap, loadRoadmaps } from "@/lib/data/roadmaps";
import { taskStore } from "@/lib/data/tasks";
import { buildTies, type TieRecord, type Ties, type TieUnread } from "@/lib/ties";

/** The names in a folder, none when there is no folder; any other failure is thrown. */
function namesIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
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

  // Never waits for Inbound: a request of it has no project, task or mission, so it can't be at any place here.
  const foundIn = new Map<string, string>();
  let items: Awaited<ReturnType<typeof loadReviewQueue>>["items"] = [];
  try {
    const queue = await loadReviewQueue({ inbound: "cached", tasks: listed, onSource: (id, file) => foundIn.set(id, file.replaceAll("\\", "/")) });
    items = queue.items;
    unread.push(...queue.unread);
  } catch {
    unread.push({ source: "review", reason: "What waits for you can't be read." });
  }

  const missions = read("mission", "The missions can't be read.", new Set<string>(), () => {
    const dir = path.join(CONTENT_ROOT, "missions");
    return new Set(namesIn(dir).filter((name) => fs.existsSync(path.join(dir, name, "README.md"))));
  });

  const steps = new Map<string, string[]>();
  read("roadmap", "The roadmaps can't be read.", undefined, () => {
    for (const s of loadRoadmaps()) {
      let roadmap: ReturnType<typeof loadRoadmap> = null;
      try {
        roadmap = loadRoadmap(s.slug);
      } catch { /* named below */ }
      if (!roadmap || roadmap.error || s.error || s.streamErrors?.length) unread.push({ source: "roadmap", reason: `The roadmap ${s.slug} can't be read in full.` });
      for (const it of (roadmap?.streams ?? []).flatMap((stream) => stream.phases.flatMap((p) => p.items))) {
        const id = it.id ?? it.step, task = it.linkedTask?.id;
        if (id && task) steps.set(task, [...(steps.get(task) ?? []), `${s.slug}/${id}`]);
      }
    }
  });

  const repos = new Map<string, string[]>();
  read("project", "The projects' files can't be read.", undefined, () => {
    let invalid = 0;
    const { canonical } = readProjectDocuments(WORKSPACE_ROOT, () => { invalid += 1; });
    if (invalid) unread.push({ source: "project", reason: `${invalid} project file${invalid === 1 ? "" : "s"} can't be read.` });
    for (const { manifest } of canonical) {
      for (const { remote } of manifest.repos ?? []) repos.set(remote.toLowerCase(), [...(repos.get(remote.toLowerCase()) ?? []), manifest.key]);
    }
  });

  const presence = read<TieRecord[]>("presence", "The working agents can't be read.", [], () => {
    const dir = presenceDir(STATE_ROOT);
    const files = () => namesIn(dir).filter((n) => n.endsWith(".json")).length;
    files(); // listPresence takes a folder it can't read for an empty one
    const rows = listPresence(STATE_ROOT, { includeStale: true });
    const skipped = files() - rows.length;
    if (skipped > 0) unread.push({ source: "presence", reason: `${skipped} record${skipped === 1 ? "" : "s"} of working agents can't be read.` });
    return rows;
  });

  return buildTies({ items, foundIn, tasks: listed ?? [], projectKey, missions, steps, repos, presence, unread });
}
