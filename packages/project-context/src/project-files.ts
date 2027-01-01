// Files inside one project folder (content/projects/<slug>/), for the project hub:
// widget data, saves and mounted documents. One rule for every path: lstat each
// component, refuse a link, and keep the real path inside the project folder.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "@dodd/core-lib/child-process";
import { removeRetrying, writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { readProjectDocuments, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";

export class ProjectFileError extends Error {
  constructor(readonly code: "missing" | "linked" | "outside" | "too-large" | "invalid" | "not-ignored") { super(code); }
}

const within = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
};

/**
 * One project's manifest, read leniently: another project's invalid `project.yaml` does not block
 * it. `invalid` when its own manifest (or one that names its key) cannot be read, or two claim it.
 */
export function readProjectRecord(workspaceRoot: string, key: string): { status: "ok"; record: ManifestRecord } | { status: "missing" | "invalid" } {
  const invalid: InvalidProjectManifest[] = [];
  let canonical: ManifestRecord[];
  try { canonical = readProjectDocuments(workspaceRoot, (m) => invalid.push(m)).canonical; } catch { return { status: "invalid" }; }
  if (invalid.some((m) => m.keys.includes(key))) return { status: "invalid" };
  const record = canonical.find((r) => r.manifest.key === key);
  return record ? { status: "ok", record } : { status: "missing" };
}

/** The folder of a project with a canonical manifest, or null. The folder itself must not be a link. */
export function projectFolder(workspaceRoot: string, key: string): { dir: string; directory: string } | null {
  const read = readProjectRecord(workspaceRoot, key);
  if (read.status !== "ok") return null;
  const record = read.record;
  const root = fs.realpathSync(workspaceRoot);
  try { return { dir: projectPath(root, record.directory), directory: record.directory }; } catch { return null; }
}

/**
 * The absolute path of `relative` under `root`, refusing a link in any component that
 * exists and a real path outside `root`. Components that do not exist yet are allowed
 * (a write creates them); `mustExist` refuses them.
 */
export function projectPath(root: string, relative: string, mustExist = true): string {
  const parts = relative.split("/");
  if (!relative || path.isAbsolute(relative) || /[:\\\0]/.test(relative) || parts.some((p) => !p || p === "." || p === "..")) throw new ProjectFileError("invalid");
  const realRoot = fs.realpathSync(root);
  let cursor = root;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(cursor); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ProjectFileError("invalid");
      if (mustExist) throw new ProjectFileError("missing");
      return path.join(root, ...parts);
    }
    if (stat.isSymbolicLink()) throw new ProjectFileError("linked");
    if (!within(realRoot, fs.realpathSync(cursor))) throw new ProjectFileError("outside");
  }
  return cursor;
}

/** Read a regular file of at most `max` bytes, without following a final link. */
export function readProjectFile(root: string, relative: string, max: number): { bytes: Buffer; modifiedAt: string } {
  const file = projectPath(root, relative);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    // No link: a save replaced the file since the open. What was opened is still the whole file of a moment ago.
    if (!stat.isFile() || stat.nlink > 1) throw new ProjectFileError("invalid");
    if (stat.size > max) throw new ProjectFileError("too-large");
    const bytes = Buffer.alloc(stat.size);
    let read = 0;
    while (read < bytes.length) { const n = fs.readSync(fd, bytes, read, bytes.length - read, null); if (!n) break; read += n; }
    if (read !== stat.size) throw new ProjectFileError("invalid");
    return { bytes, modifiedAt: stat.mtime.toISOString() };
  } finally { fs.closeSync(fd); }
}

/** True when Git ignores `relative` (workspace-relative), or the workspace is not a Git repository. */
export function ignoredByGit(workspaceRoot: string, relative: string): boolean {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("GIT_")));
  const r = spawnSync("git", ["-C", workspaceRoot, "check-ignore", "-q", "--", relative], { encoding: "utf8", windowsHide: true, env: { ...env, LC_ALL: "C" } as unknown as NodeJS.ProcessEnv });
  return r.status === 0 || (r.status === 128 && /not a git repository/.test(r.stderr ?? ""));
}

/**
 * Remove the temporary files of unfinished writes (writeFileAtomic) of JSON files in `folder`. For the holder of the lock of
 * all its writers: one that lost the lock while it was paused then can't finish, because the file it would rename is gone.
 */
export function dropUnfinished(root: string, folder: string): void {
  const dir = projectPath(root, folder, false);
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) if (/\.json\.\d+\.\d+\.tmp$/.test(name)) removeRetrying(path.join(dir, name));
}

/** Write a file under the project folder atomically, creating missing folders, refusing links. `check` runs right before the rename and may throw. */
export function writeProjectFile(root: string, relative: string, text: string, check?: () => void): void {
  const parts = relative.split("/");
  for (let i = 1; i < parts.length; i++) {
    const dir = projectPath(root, parts.slice(0, i).join("/"), false);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    projectPath(root, parts.slice(0, i).join("/"));
  }
  const file = projectPath(root, relative, false);
  if (fs.existsSync(file)) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new ProjectFileError("invalid");
  }
  writeFileAtomic(file, text, "utf8", undefined, check);
}
