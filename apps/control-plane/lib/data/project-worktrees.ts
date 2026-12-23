import "server-only";

// The reads behind GET /api/projects/<key>/worktrees (lib/project-worktrees.ts puts them together). It asks each
// installed provider for its cached source only: nothing is started and no git runs. A source that can't be read is
// named by a fixed sentence (an error text may hold a path). Only "not there" counts as empty.

import fs from "node:fs";
import path from "node:path";
import { configFileOf, isVolumeFolder } from "@dodd/core-lib";
import { presenceDir, presenceState, readPresence, WORKING_MS, type PresenceRecord } from "@dodd/core-lib/presence";
import { projectMatches } from "@dodd/core-lib/project-identity";
import { jobSources, loadWorkspaceConfig } from "@dodd/jobs";
import { loadTaskSettings, projectResolver, type Task } from "@dodd/tasks";
import { CONTENT_ROOT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { contributions } from "@/lib/data/contributions";
import { packPageOfSource } from "@/lib/data/packs";
import { taskStore } from "@/lib/data/tasks";
import { buildProjectWorktrees, givesFacts, OFF, offLines, worktreeSources, type ProjectWorktrees, type ReadList, type SessionRecord, type WorktreeSource, type WorktreeUnread } from "@/lib/project-worktrees";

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

/** The packs (by module folder) that have given worktree facts in this process. */
const gaveFacts = new Set<string>();

/** Every provider source, from what its provider has cached. */
function providerSources(): WorktreeSource[] {
  const { inbound, providers, modules } = contributions();
  const read = inbound.filter((s) => s.reader === "provider" || s.reader === "gh-search").map((s) => {
    const provider = providers[s.module];
    // A source the core reads itself has no provider to fail; one whose provider didn't load did fail.
    let result: WorktreeSource["result"] = s.reader === "provider" && !provider ? null : { rows: [] };
    try {
      // No cached answer yet is not a failure.
      if (provider?.cachedSource) result = provider.cachedSource(s.id) ?? { rows: [] };
    } catch {
      result = null; // named by buildProjectWorktrees
    }
    const source: WorktreeSource = { id: s.id, label: s.label, result };
    return { source, pack: modules.find((m) => m.name === s.module)?.root ?? s.module };
  });
  for (const { source, pack } of read) if (givesFacts(source)) gaveFacts.add(pack);
  return read.map(({ source, pack }) => ({ ...source, gaveFacts: gaveFacts.has(pack) }));
}

/** Whether the installed packs were read in full. If not, "no source" may only mean that one wasn't seen. */
function packsRead(): boolean {
  try {
    thereIs(configFileOf(WORKSPACE_ROOT)); // to the loader a file it may not look at is no file
    if (loadWorkspaceConfig(WORKSPACE_ROOT).error || contributions().problems.inbound.length) return false;
    for (const root of jobSources(ROOT, WORKSPACE_ROOT).moduleRoots) {
      if (!thereIs(root)) continue;
      // The same for a module's manifest.
      for (const name of fs.readdirSync(root)) if (!isVolumeFolder(name)) thereIs(path.join(root, name, "dodd.module.yaml"));
    }
    return true;
  } catch {
    return false;
  }
}

const textOrNone = (v: unknown) => v === undefined || v === null || typeof v === "string";
/** The form "who uses it" needs. A record of another form is skipped and counted, not read. */
const fits = ({ lastSeen, harness, worktree, targets }: PresenceRecord) =>
  typeof lastSeen === "string" && textOrNone(harness) && textOrNone(worktree)
  && (targets === undefined || targets === null
    || (Array.isArray(targets) && targets.every((t) => t !== null && typeof t === "object" && textOrNone(t.worktree))));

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
        if (record && fits(record)) list.push({ ...record, state: presenceState(record, now) });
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
  let found: WorktreeSource[] = [], whole = true;
  try {
    found = worktreeSources(providerSources());
  } catch {
    whole = false; // a module folder that can't be listed stops the whole look
  }
  const off = offLines(found);
  if (off) {
    const packs = { source: "packs", reason: "Not every pack could be read, so a list of worktrees may be missing." };
    return { ...OFF, unread: whole && packsRead() ? off : [...off, packs] };
  }

  const unread: WorktreeUnread[] = [];
  const noSettings = { source: "project", reason: "The projects can't be read in full, so a worktree filed under another name may be missing." };
  let resolve: (label: string) => string | null = (label) => label;
  let shared = (_label: string) => false;
  let unknown = false;
  try {
    folder(path.join(CONTENT_ROOT, "tasks")); // with a file there the settings would read as none
    thereIs(path.join(CONTENT_ROOT, "tasks", "settings.yaml"));
    const settings = loadTaskSettings(CONTENT_ROOT);
    if (settings.error || settings.identityError) unread.push(noSettings);
    else unknown = !settings.projects.some((project) => project.key === key);
    resolve = projectResolver(settings);
    shared = (label) => {
      const matches = projectMatches(settings.projects, label);
      return matches.length > 1 && matches.some((project) => project.key === key);
    };
  } catch {
    unread.push(noSettings);
  }
  if (unknown) return null;

  return buildProjectWorktrees({
    key,
    limit,
    sources: found.map((source) => ({ ...source, href: packPageOfSource(source.id)?.href ?? null })),
    projectKey: resolve,
    sharedName: shared,
    sessions,
    tasks,
    unread,
  });
}
