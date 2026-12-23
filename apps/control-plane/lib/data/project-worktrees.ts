import "server-only";

// The reads behind GET /api/projects/<key>/worktrees (lib/project-worktrees.ts puts them together). It asks each
// installed provider for its cached source only: nothing is started and no git runs. A source that can't be read is
// named by a fixed sentence (an error text may hold a path). Only "not there" counts as empty.

import fs from "node:fs";
import path from "node:path";
import { loadTaskSettings, projectResolver, type Task } from "@dodd/tasks";
import { presenceDir, presenceState, readPresence, WORKING_MS } from "@dodd/core-lib/presence";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { contributions } from "@/lib/data/contributions";
import { packPageOfSource } from "@/lib/data/packs";
import { taskStore } from "@/lib/data/tasks";
import { buildProjectWorktrees, OFF, worktreeSources, type ProjectWorktrees, type ReadList, type SessionRecord, type WorktreeSource, type WorktreeUnread } from "@/lib/project-worktrees";

/** A path's facts, none when it isn't there (or lies below a file); any other failure is thrown: what isn't
 *  allowed isn't missing. */
function thereIs(file: string): fs.Stats | undefined {
  try {
    return fs.statSync(file);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

/** A folder the answer needs: not there is fine, a file in its place is damage. */
function folder(dir: string) {
  if (thereIs(dir)?.isDirectory() === false) throw new Error("A file stands where a folder belongs.");
}

/** Every provider source, from what its provider has cached. */
function providerSources(): WorktreeSource[] {
  const { inbound, providers } = contributions();
  return inbound.filter((s) => s.reader === "provider" || s.reader === "gh-search").map((s) => {
    let result: WorktreeSource["result"] = null;
    try {
      const provider = providers[s.module];
      // No cached answer yet is not a failure.
      if (provider?.cachedSource) result = provider.cachedSource(s.id) ?? { rows: [] };
    } catch {
      /* named by buildProjectWorktrees when it is the register */
    }
    return { id: s.id, label: s.label, result };
  });
}

/** The records that may be of a working session: only a file written in the last 10 minutes can be one. */
function sessions(): ReadList<SessionRecord> {
  const dir = presenceDir(STATE_ROOT), now = Date.now(), list: SessionRecord[] = [];
  let skipped = 0;
  try {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        if ((thereIs(path.join(dir, name))?.mtimeMs ?? 0) <= now - WORKING_MS) continue;
        const record = readPresence(STATE_ROOT, name.slice(0, -5));
        if (record) list.push({ ...record, state: presenceState(record, now) });
        else skipped += 1;
      } catch {
        skipped += 1;
      }
    }
  } catch {
    return { list: [], unread: [{ source: "presence", reason: "The working agents can't be read." }] };
  }
  const unread = skipped ? [{ source: "presence", reason: `${skipped} record${skipped === 1 ? "" : "s"} of working agents can't be read.` }] : [];
  return { list, unread };
}

function tasks(): ReadList<Task> {
  try {
    folder(path.join(CONTENT_ROOT, "tasks")); // the store takes a folder it may not look at for none
    return { list: taskStore().list(), unread: [] };
  } catch {
    return { list: [], unread: [{ source: "tasks", reason: "The tasks can't be read." }] };
  }
}

/** The answer for one project, or null when there is no project with this key. */
export function loadProjectWorktrees(key: string, limit: number): ProjectWorktrees | null {
  const found = worktreeSources(providerSources());
  if (!found.length) return OFF;

  const unread: WorktreeUnread[] = [];
  const noSettings = { source: "project", reason: "The projects can't be read in full, so a worktree filed under another name may be missing." };
  let resolve: (label: string) => string | null = (label) => label;
  let unknown = false;
  try {
    folder(path.join(CONTENT_ROOT, "tasks")); // with a file there the settings would read as none
    thereIs(path.join(CONTENT_ROOT, "tasks", "settings.yaml"));
    const settings = loadTaskSettings(CONTENT_ROOT);
    if (settings.error || settings.identityError) unread.push(noSettings);
    else unknown = !settings.projects.some((project) => project.key === key);
    resolve = projectResolver(settings);
  } catch {
    unread.push(noSettings);
  }
  if (unknown) return null;

  return buildProjectWorktrees({
    key,
    limit,
    sources: found.map((source) => ({ ...source, href: packPageOfSource(source.id)?.href ?? null })),
    projectKey: resolve,
    sessions,
    tasks,
    unread,
  });
}
