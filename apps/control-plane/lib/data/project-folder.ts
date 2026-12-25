// Where a project with a project.yaml lies on this computer (the project's Settings tab): its repositories' folders
// (`projects.<KEY>.repos.<id>.base`) and its further ones (`projects.<KEY>.dirs`) in the private `.dodd/machine.yaml`,
// written by the registry's own writer, which touches the lines that change and no others. One change at a time, bound
// to the file as the page read it. Only the route of the dashboard's own page calls this; there is no tool or CLI.

import "server-only";
import fs from "node:fs";
import path from "node:path";
import { isMachinePath, readMachineRegistry, readProjectDocuments, writeMachineRegistry, type MachineRegistry } from "@dodd/core-lib/project-identity";
import { createProjectContextService } from "@dodd/project-context";
import { WORKSPACE_ROOT } from "@/lib/config";
import { isNetworkOrDevicePath } from "@/lib/data/fs-browse";
import { invalid, ProjectSettingsError } from "@/lib/project-settings-form";

/** `repo`: a repository of project.yaml, or null for the project's further folders. One of `add` and `remove`. */
export interface FolderChange { revision: string | null; repo: string | null; add: string | null; remove: string | null }

const MAX_FOLDERS = 100;
/** The longest path the registry holds. */
const MAX_PATH = 1000;
const changed = () => new ProjectSettingsError(409, "The settings of this computer changed since this page was read. Reload it.", undefined, "changed");
const refuse = (message: string) => invalid([{ field: "folder", message }]);

export function readFolderChange(body: unknown): FolderChange {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  const known = Object.keys(b).every((k) => ["revision", "repo", "add", "remove"].includes(k));
  const add = text(b.add), remove = text(b.remove);
  if (!known || (b.revision !== null && typeof b.revision !== "string") || (b.repo !== null && typeof b.repo !== "string") || !add === !remove) {
    throw invalid([{ field: "(body)", message: "send { revision, repo, add or remove }" }]);
  }
  return { revision: b.revision as string | null, repo: b.repo as string | null, add, remove };
}

/** A typed folder as the whole path of a folder that is there, on this computer. */
function folderAt(typed: string): string {
  const text = typed.trim().replace(/^"([^"]*)"$/, "$1");
  if (/[\r\n\u0085\u2028\u2029]/.test(text)) throw refuse("A path with a line break in it can't be set.");
  if (text.length > MAX_PATH) throw refuse(`A path longer than ${MAX_PATH} characters can't be set.`);
  if (isNetworkOrDevicePath(text)) throw refuse("A folder on a network share or a device path can't be set.");
  if (!isMachinePath(text)) throw refuse("Write the whole path of a folder on this computer.");
  let there = false;
  try {
    there = fs.statSync(text).isDirectory();
  } catch {
    // no such path, or one that can't be read
  }
  if (!there) throw refuse("There is no folder there.");
  return path.resolve(text);
}

const same = (a: string, b: string) => {
  const fold = (p: string) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
  return fold(a) === fold(b);
};

/** The folder behind a path, as the lookup by path compares it; null when it isn't there. */
function behind(dir: string): string | null {
  try {
    const real = fs.realpathSync.native(dir);
    return process.platform === "win32" ? real.toLowerCase() : real;
  } catch {
    return null;
  }
}
const within = (outer: string, inner: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

/**
 * A path in a folder of two projects, or of two repositories, finds neither. So a new folder is refused when it is the
 * folder of another project, lies inside one or lies around one, and when another repository of this project has
 * exactly it. A repository inside another one's folder of the same project stays as it was.
 */
function free(key: string, repo: string | null, folder: string): void {
  let roots: ReturnType<ReturnType<typeof createProjectContextService>["localRoots"]>;
  try {
    roots = createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).localRoots();
  } catch {
    throw refuse("The folders of the other projects can't be read now, so nothing was saved.");
  }
  const mine = behind(folder)!;
  for (const other of roots) {
    const theirs = behind(other.dir);
    if (!theirs) continue;
    if (other.key === key) {
      if (repo !== null && other.repoId && other.repoId !== repo && theirs === mine) throw refuse(`The repository ${other.repoId} has this folder already. Each repository needs its own.`);
      continue;
    }
    const how = theirs === mine ? "is a folder of" : within(theirs, mine) ? "lies inside a folder of" : within(mine, theirs) ? "has inside it a folder of" : null;
    if (how) throw refuse(`This folder ${how} the project ${other.name} (${other.key}). A session there could belong to either, so nothing was saved.`);
  }
}

export function setProjectFolder(key: string, change: FolderChange): void {
  const record = readProjectDocuments(WORKSPACE_ROOT, () => {}).canonical.find(({ manifest }) => manifest.key === key);
  if (!record) throw new ProjectSettingsError(404, `No project ${key} with a file of its own.`);
  if (change.repo !== null && !record.manifest.repos?.some((r) => r.id === change.repo)) throw refuse("project.yaml names no repository of that name.");
  let snapshot: ReturnType<typeof readMachineRegistry>;
  try {
    snapshot = readMachineRegistry(WORKSPACE_ROOT);
  } catch {
    throw refuse("The settings of this computer can't be read. Correct .dodd/machine.yaml first.");
  }
  if (snapshot.revision !== change.revision) throw changed();
  const registry = structuredClone(snapshot.registry) as MachineRegistry;
  const projects = (registry.projects ??= {});
  const project = (projects[key] ??= {});
  const repo = change.repo;
  const folder = change.add === null ? null : folderAt(change.add);
  if (folder !== null) free(key, repo, folder);
  if (repo !== null) {
    // An id such as "constructor" is a name of every object: only what the file itself holds counts.
    const repos = (project.repos ??= {});
    if (!Object.hasOwn(repos, repo)) repos[repo] = {};
    const binding = repos[repo]!;
    if (folder !== null) binding.base = folder;
    else if (binding.base !== undefined && same(binding.base, change.remove!)) delete binding.base;
    else throw changed();
    if (!Object.keys(binding).length) delete repos[repo];
    if (!Object.keys(repos).length) delete project.repos;
  } else {
    const dirs = project.dirs ?? [];
    if (folder !== null) {
      if (dirs.some((d) => same(d, folder))) return;
      if (dirs.length >= MAX_FOLDERS) throw refuse(`${MAX_FOLDERS} folders are the limit for one project.`);
      project.dirs = [...dirs, folder];
    } else {
      const next = dirs.filter((d) => !same(d, change.remove!));
      if (next.length === dirs.length) throw changed();
      if (next.length) project.dirs = next;
      else delete project.dirs;
    }
  }
  if (!Object.keys(project).length) delete projects[key];
  if (!Object.keys(projects).length) delete registry.projects;
  // The patch names the one value that changed, and where nothing is left of a part, that whole part.
  const before = snapshot.registry.projects?.[key];
  const after = registry.projects?.[key];
  const value = repo !== null
    ? !after?.repos ? (after ? { repos: null } : null) : !Object.hasOwn(after.repos, repo) ? { repos: { [repo]: null } } : { repos: { [repo]: { base: after.repos[repo]!.base ?? null } } }
    : after ? { dirs: after.dirs ?? null } : null;
  const patch = !registry.projects ? { projects: null } : value === null && !before ? null : { projects: { [key]: value } };
  if (!patch) return;
  try {
    writeMachineRegistry(WORKSPACE_ROOT, registry, snapshot.revision, [patch]);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "busy") throw new ProjectSettingsError(503, "Another writer holds the project files. Retry.");
    if (code === "conflict") throw changed();
    // The system's words name the file's full path.
    throw refuse(code === "invalid" ? (err as Error).message : "The settings of this computer can't be written. Check .dodd/machine.yaml, then try again.");
  }
}
