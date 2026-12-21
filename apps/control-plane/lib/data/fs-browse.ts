import "server-only";

// The path picker's view of this machine's file system: the starting places,
// one folder's entries, and whether saved paths still exist. Names and kinds
// only: no file is read. The routes using it are POST, so the API's write guard
// (middleware.ts: loopback host, same origin) applies to them too.

import { spawn } from "node:child_process";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import fs from "node:fs";
import path from "node:path";
import { memoryDirFor } from "@dodd/lessons";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";

export interface FsEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
}

export interface FsPlace {
  label: string;
  path: string;
}

const MAX_ENTRIES = 2000;

const isWin = process.platform === "win32";
const norm = (p: string) => (isWin ? p.toLowerCase() : p);

/**
 * True for a Windows network or device path in either slash style: UNC (`\\server\share`,
 * `//server/share`), the `\\?\` and `\\.\` device namespaces and the NT `\??\` prefix. Asking
 * the file system about one can make the host open a network connection (an SMB login leaks
 * credentials), so the picker never does. Textual, so it behaves the same on every platform.
 */
export function isNetworkOrDevicePath(p: string): boolean {
  return /^[\\/]{2}/.test(p) || /^\\\?\?\\/.test(p);
}

/** True when the picker must refuse `p` before touching the file system: a NUL, or a network or
 *  device path as given or as resolved. Off Windows only a leading "//" counts (a backslash is
 *  a file name there). */
function refusedPath(p: string): boolean {
  if (p.includes("\0")) return true;
  if (!isWin) return p.startsWith("//");
  return isNetworkOrDevicePath(p) || isNetworkOrDevicePath(path.resolve(p));
}

/**
 * True when following the links on the way to `p` would reach a network or device path (or the
 * chain of links is too long to trust). Only `lstat` and `readlink` are used, which look at the
 * link itself and never open its target, so asking costs no network access.
 */
function reachesNetwork(p: string, depth = 0): boolean {
  if (depth > 40) return true;
  const abs = path.resolve(p);
  const root = path.parse(abs).root;
  const parts = abs.slice(root.length).split(path.sep).filter(Boolean);
  let cur = root;
  for (let i = 0; i < parts.length; i++) {
    const next = path.join(cur, parts[i]);
    let target: string;
    try {
      const st = fs.lstatSync(next);
      if (!st.isSymbolicLink()) {
        cur = next;
        continue;
      }
      const raw = fs.readlinkSync(next);
      // Judge the target as written first: resolving `\??\GLOBALROOT\...` or `//host/share` against
      // the current folder would turn it into an ordinary-looking local path.
      if (refusedPath(raw)) return true;
      target = path.resolve(cur, raw);
    } catch {
      return false; // nothing here (or unreadable): there is no link further down to follow
    }
    if (refusedPath(target)) return true;
    return reachesNetwork(path.join(target, ...parts.slice(i + 1)), depth + 1);
  }
  return false;
}

/** The canonical form of a path: links and junctions followed. For a path that does not
 *  exist, its nearest existing ancestor is resolved and the rest appended. A network or
 *  device path is returned as resolved, without asking the file system anything. */
function canonical(p: string): string {
  const abs = path.resolve(p);
  if (refusedPath(p) || refusedPath(abs) || reachesNetwork(abs)) return abs;
  try {
    return fs.realpathSync.native(abs);
  } catch {
    const parent = path.dirname(abs);
    return parent === abs ? abs : path.join(canonical(parent), path.basename(abs));
  }
}

/** Whether `real` is `root` or lies under it. `fold` compares without case on Windows: right for
 *  text a person typed, wrong for real paths, where only the exact on-disk name is the folder
 *  (a Unicode case variant such as the Kelvin sign is a different folder that folds onto it). */
function within(real: string, root: string, fold = true): boolean {
  const a = fold ? norm(real) : real;
  const r = fold ? norm(root) : root;
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

/** The folder the repos beside the org folder live in (the workspace's grandparent). */
function reposFolder(): string {
  return path.dirname(path.dirname(WORKSPACE_ROOT));
}

/** Whole trees the picker may browse: the workspace, the org folder around it, the core,
 *  the workspace's Claude memory folder, and DODD_FS_ROOTS (extra folders, separated by
 *  the platform's path delimiter). S-24: this used to be every folder on the machine. */
export function browseRoots(): string[] {
  const seen = new Set<string>();
  return configuredRoots().filter((r) => !refusedPath(r)).map(canonical).filter((r) => !seen.has(norm(r)) && seen.add(norm(r)));
}

/** The browse roots as configured, before links are followed (a network root is never browsed). */
function configuredRoots(): string[] {
  const extra = (process.env.DODD_FS_ROOTS ?? "").split(path.delimiter).map((x) => x.trim()).filter(Boolean);
  return [WORKSPACE_ROOT, path.dirname(WORKSPACE_ROOT), ROOT, memoryDirFor(WORKSPACE_ROOT), ...extra];
}

/**
 * Whether the picker may show `p`: inside a browse root, or the folder holding the repos
 * beside the org folder (that folder itself, and any git repository directly in it).
 * Judged on the real path, so a link or junction cannot lead out, and ".." is resolved first.
 */
export function isBrowsable(p: string): boolean {
  // Refuse before the file system is asked anything (a network path must not be opened), then
  // check where the path lies as written, and only then follow links: a request that is not
  // under a root by its text never reaches realpath.
  if (refusedPath(p)) return false;
  const abs = path.resolve(p);
  if (refusedPath(abs)) return false;
  const lexicalRoots = [...configuredRoots().filter((r) => !refusedPath(r)).map((r) => path.resolve(r)), reposFolder()];
  if (!lexicalRoots.some((r) => within(abs, r)) && !browseRoots().some((r) => within(abs, r))) return false;
  if (reachesNetwork(abs)) return false;
  // From here both sides are real paths (links followed, on-disk case): compare them exactly.
  const real = canonical(abs);
  if (browseRoots().some((r) => within(real, r, false))) return true;
  const repos = canonical(reposFolder());
  if (real === repos) return true;
  if (!within(real, repos, false)) return false;
  const top = path.join(repos, path.relative(repos, real).split(path.sep)[0]);
  return fs.existsSync(path.join(top, ".git")) && within(real, canonical(top), false);
}

/** Where browsing can start: the workspace, the org folder, the repos beside it, the core. */
export function places(): FsPlace[] {
  const out: FsPlace[] = [
    { label: "Workspace", path: WORKSPACE_ROOT },
    { label: "Org folder", path: path.dirname(WORKSPACE_ROOT) },
    { label: "Repos beside the org folder", path: reposFolder() },
    { label: "Dodd core", path: ROOT },
    ...(process.env.DODD_FS_ROOTS ?? "").split(path.delimiter).map((x) => x.trim()).filter(Boolean).map((x) => ({ label: path.basename(x) || x, path: x })),
  ];
  const seen = new Set<string>();
  // isBrowsable first: a network or device entry is dropped before the file system is asked about it.
  return out.filter((p) => !seen.has(norm(p.path)) && seen.add(norm(p.path)) && isBrowsable(p.path) && fs.existsSync(p.path));
}

export class FsBrowseError extends Error {}

/** A path the picker may not show (route answer: 403). */
export class FsForbiddenError extends FsBrowseError {}

/** One folder: its sub-folders first, then its files, each by name. */
export function listDir(dir: string): { path: string; parent: string | null; entries: FsEntry[]; truncated: boolean } {
  const abs = path.resolve(dir);
  if (!isBrowsable(abs)) throw new FsForbiddenError("that folder is outside the workspace and the repos beside it");
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    throw new FsBrowseError(`${abs} does not exist`);
  }
  if (!st.isDirectory()) throw new FsBrowseError(`${abs} is not a folder`);
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(abs, { withFileTypes: true });
  } catch (e) {
    throw new FsBrowseError(`${abs} cannot be read: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
  }
  const entries: FsEntry[] = [];
  for (const d of dirents) {
    let kind: FsEntry["kind"] | null = d.isDirectory() ? "dir" : d.isFile() ? "file" : null;
    if (d.isSymbolicLink()) {
      try {
        if (reachesNetwork(path.join(abs, d.name))) throw new Error("a link to a network path is not followed");
        kind = fs.statSync(path.join(abs, d.name)).isDirectory() ? "dir" : "file";
      } catch {
        kind = null; // a broken link
      }
    }
    if (kind) entries.push({ name: d.name, path: path.join(abs, d.name), kind });
  }
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) : a.kind === "dir" ? -1 : 1));
  const up = path.dirname(abs);
  const parent = up === abs || !isBrowsable(up) ? null : up;
  return { path: abs, parent, entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES };
}

/**
 * Show a file in the system file manager (Explorer selects it; macOS Finder reveals it;
 * elsewhere its folder opens). Only paths inside the workspace or its Claude memory
 * folder, and only ones that exist: the Lessons and Proposals pages use it for a
 * lesson's or an idea's source. Nothing is opened or run, only shown.
 */
export function revealPath(p: string): void {
  const abs = path.resolve(p);
  const inside = (root: string) => {
    const rel = path.relative(path.resolve(root), abs);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  };
  if (![WORKSPACE_ROOT, memoryDirFor(WORKSPACE_ROOT)].some(inside) || !isBrowsable(abs)) throw new FsBrowseError("only files in the workspace or its memory folder can be shown");
  let isDir: boolean;
  try {
    isDir = fs.statSync(abs).isDirectory();
  } catch {
    throw new FsBrowseError(`not found: ${abs}`);
  }
  const [cmd, args] =
    process.platform === "win32"
      ? ["explorer.exe", isDir ? [abs] : [`/select,${abs}`]]
      : process.platform === "darwin"
        ? ["open", isDir ? [abs] : ["-R", abs]]
        : ["xdg-open", [isDir ? abs : path.dirname(abs)]];
  // Explorer exits 1 even when it worked, so the exit code is not checked.
  spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: false, env: withoutMcpBridgeCredentials(process.env) }).on("error", () => undefined).unref();
}

/** What each path is now: a folder, a file, or missing. A path outside the browsable places
 *  is "outside": it is not looked at, so the answer says nothing about it. */
export function statPaths(paths: string[]): Record<string, "dir" | "file" | "missing" | "outside"> {
  const out: Record<string, "dir" | "file" | "missing" | "outside"> = {};
  for (const p of paths.slice(0, 200)) {
    if (!isBrowsable(p)) {
      out[p] = "outside";
      continue;
    }
    try {
      out[p] = fs.statSync(p).isDirectory() ? "dir" : "file";
    } catch {
      out[p] = "missing";
    }
  }
  return out;
}
