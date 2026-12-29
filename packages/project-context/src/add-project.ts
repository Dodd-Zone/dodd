// A new project for the task settings, from the dashboard's "Add project" (POST /api/tasks/projects) and from an agent
// (the MCP tool project_add): one function, so that both refuse the same. It only adds; nothing here changes or removes a project.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMachinePath, projectMatches } from "@dodd/core-lib/project-identity";
import { TaskSettingsInvalidError, type TaskProject, type TaskStore } from "@dodd/tasks";
import { createProjectContextService } from "./index.ts";

/** The longest path the machine registry holds. */
const MAX_PATH = 1000;

/** A Windows network or device path in either slash style. Asking the file system about one can open a network
 *  connection with the user's login, so nobody may. Textual, so it behaves the same on every platform. */
export const isNetworkOrDevicePath = (p: string): boolean => /^[\\/]{2}/.test(p) || /^\\\?\?\\/.test(p);

/** A typed folder as the whole path of a folder that is there, on this computer, or the sentence that says why not. */
export function folderAt(typed: string): { folder: string } | { refused: string } {
  const text = typed.trim().replace(/^"([^"]*)"$/, "$1");
  if (/[\r\n\u0085\u2028\u2029]/.test(text)) return { refused: "A path with a line break in it can't be set." };
  if (text.length > MAX_PATH) return { refused: `A path longer than ${MAX_PATH} characters can't be set.` };
  if (isNetworkOrDevicePath(text)) return { refused: "A folder on a network share or a device path can't be set." };
  if (!isMachinePath(text)) return { refused: "Write the whole path of a folder on this computer." };
  let there = false;
  try {
    there = fs.statSync(text).isDirectory();
  } catch {
    // no such path, or one that can't be read
  }
  return there ? { folder: path.resolve(text) } : { refused: "There is no folder there." };
}

/** The folder behind a path, as the lookup by path compares it; null when it isn't there. */
export function folderBehind(dir: string): string | null {
  try {
    const real = fs.realpathSync.native(dir);
    return process.platform === "win32" ? real.toLowerCase() : real;
  } catch {
    return null;
  }
}

const within = (outer: string, inner: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

/** How a folder meets one of another project, or null. A path in a folder of two projects finds neither. */
export function folderMeets(mine: string, theirs: string): "is a folder of" | "lies inside a folder of" | "has inside it a folder of" | null {
  return theirs === mine ? "is a folder of" : within(theirs, mine) ? "lies inside a folder of" : within(mine, theirs) ? "has inside it a folder of" : null;
}

export interface AddProjectOptions {
  /** See saveTaskSettings. */
  dropComments?: boolean;
  ifMtime?: number;
  /** The folder must be there, and no folder of another project may lie inside it or around it. For an agent: it can't
   *  correct a project afterwards. The dashboard's form shows a folder that isn't there and lets the person decide. */
  strictFolder?: boolean;
}

const refuse = (...issues: { field: string; message: string }[]) => new TaskSettingsInvalidError(issues);

function checkedFolder(workspaceRoot: string, typed: string, strict: boolean): string {
  const at = strict ? folderAt(typed) : { folder: typed.trim() };
  if ("refused" in at) throw refuse({ field: "dir", message: at.refused });
  const mine = isMachinePath(at.folder) && !isNetworkOrDevicePath(at.folder) ? folderBehind(at.folder) : null;
  if (mine === null) return at.folder;
  const service = createProjectContextService({ workspaceRoot });
  let roots: { key: string; name: string; dir: string }[] = [];
  try {
    roots = service.localRoots();
  } catch {
    if (strict) throw refuse({ field: "dir", message: "The folders of the other projects can't be read now, so nothing was saved." });
  }
  for (const other of roots) {
    const theirs = isNetworkOrDevicePath(other.dir) ? null : folderBehind(other.dir);
    const how = theirs && folderMeets(mine, theirs);
    if (how && (strict || theirs === mine)) throw refuse({ field: "dir", message: `This folder ${how} the project ${other.name} (${other.key}). A session there could belong to either, so nothing was saved.` });
  }
  if (strict) {
    // No comparison of folders shows this: a linked worktree of another project's repository is found as that project.
    const seen = service.resolveTarget({ localPath: at.folder });
    const found = seen.status === "resolved" ? seen.project : seen.candidates[0];
    if (found) throw refuse({ field: "dir", message: `This folder is a worktree of a repository of the project ${found.name} (${found.key}). A session there is that project's, so nothing was saved.` });
    // "/", the home folder or a folder around the workspace: every folder in it would count as this project.
    const holds = (dir: string) => {
      const inner = folderBehind(dir);
      return inner !== null && within(mine, inner);
    };
    if (path.dirname(mine) === mine || holds(os.homedir()) || holds(workspaceRoot)) throw refuse({ field: "dir", message: "This folder is a whole drive, or is or holds the home folder or Dodd's workspace, so everything in it would count as this project. Name a narrower folder or, if this one is meant, ask the user to add it on the dashboard (Projects, Add project). Nothing was saved." });
  }
  return at.folder;
}

/** Adds a project. Throws TaskSettingsInvalidError with the field (key, name, description, dir) of each fault, and what saveTaskSettings throws. */
export function addProject(store: Pick<TaskStore, "settings" | "addProject">, workspaceRoot: string, fields: Record<string, unknown>, options: AddProjectOptions = {}): TaskProject {
  const input = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== "" && v !== null && v !== undefined));
  if (typeof input.key === "string") input.key = input.key.trim().toUpperCase();
  const check = () => {
    // Neither may be a key, a name or another name of a project that is there, or a task filed under it would have two.
    const { projects, error, identityError } = store.settings();
    const taken = ["key", "name"].flatMap((field) => {
      const value = input[field];
      const other = typeof value === "string" && value.trim() ? projectMatches(projects, value)[0] : undefined;
      return other ? [{ field, message: `${(value as string).trim()} already names the project ${other.key}` }] : [];
    });
    if (taken.length) throw refuse(...taken);
    // With settings or project files that can't be read the store refuses afterwards, and says which.
    if (!error && !identityError && typeof input.dir === "string" && input.dir.trim()) input.dir = checkedFolder(workspaceRoot, input.dir, options.strictFolder === true);
  };
  try {
    return store.addProject(input, options.dropComments === true, options.ifMtime, check);
  } catch (e) {
    // "projects.3.key" -> "key": the caller sent one project.
    if (e instanceof TaskSettingsInvalidError) throw refuse(...e.issues.map((i) => ({ field: i.field.replace(/^projects\.\d+\.?/, "") || "project", message: i.message })));
    throw e;
  }
}
