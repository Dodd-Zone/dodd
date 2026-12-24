import "server-only";

// The sources of System > Versions and updates that say nothing when they can't be read: their readers answer "nothing there", as for a
// file that was never written. Only a file or folder that is missing counts as that. One that is damaged, or that may not be read, is
// named on the page, and nothing on the page then says "none" or "not checked yet" in its place.
// Pinned by scripts/versions-sources.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { isVolumeFolder } from "@dodd/core-lib";
import { readPackOverrides } from "@dodd/core-lib/pack-gate";
import { LOCK_FILE_NAME, readPacksLockFile } from "@dodd/core-lib/pack-host";
import { jobSources, loadWorkspaceConfig } from "@dodd/jobs";
import yaml from "js-yaml";
import { ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import type { InstallStatus } from "@/lib/data/install";
import { invalidInWords, NO_JSON, withoutContent } from "@/lib/format/invalid-file";
import type { PageError } from "@/lib/pages/page-view";
import { entriesOf } from "@/lib/readable-roots";
import { isReleaseCheck, isUpdateStatus } from "@/lib/update-steps";

/** The folder of the pack that a line of moduleRoots names. */
const packOf = (root: string) => (path.basename(root) === "modules" ? path.dirname(root) : root);

/** An error message without what a parser quotes from a file, and without the folders of this PC: one line. */
export const bare = (text: string): string => withoutFolders(withoutContent(text)).split("\n")[0]!;

/**
 * A text without the folders of this PC, which are in the text of every failed command. A pack can stand anywhere, mostly beside the workspace, so its own folder is one of them. The longest comes first: the state folder is inside the workspace.
 */
export function withoutFolders(text: string): string {
  const packs = jobSources(ROOT, WORKSPACE_ROOT).moduleRoots.slice(1).map(packOf); // the first is the core's own
  const folders = [[STATE_ROOT, "the state folder"], [WORKSPACE_ROOT, "the workspace"], [ROOT, "the core"], ...packs.flatMap((dir) => [[dir, `the pack ${path.basename(dir)}`], [real(dir), `the pack ${path.basename(dir)}`]])] as [string, string][];
  return folders
    .sort(([a], [b]) => b.length - a.length)
    .flatMap(([dir, name]) => [[dir, name], [dir.replaceAll("\\", "/"), name], [dir.replaceAll("\\", "\\\\"), name]] as const) // the last as JSON writes it
    // Only the whole folder: "ws" is not the beginning of "ws-packs".
    .reduce((t, [dir, name]) => t.replace(new RegExp(`${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`, process.platform === "win32" ? "gi" : "g"), () => name), text);
}

/** Said by Dodd, and not by the system. */
const FOREIGN = "Its content is not what Dodd writes there.";
/** Why a file of the state folder can't be used; null when it can, or was never written. */
function broken(rel: string, fits: (v: Record<string, unknown>) => boolean): string | null {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(STATE_ROOT, rel), "utf8")) as Record<string, unknown> | null;
    return v && typeof v === "object" && !Array.isArray(v) && fits(v) ? null : FOREIGN;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? null : bare((err as Error).message);
  }
}
/** Why a file can't be read; null when it can, or is not there. */
function unreadable(file: string): string | null {
  try {
    fs.readFileSync(file);
    return null;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? null : bare((err as Error).message);
  }
}
/** Whether a YAML file holds keys, or is empty or not there. */
function mapping(file: string): boolean {
  try {
    const v: unknown = yaml.load(fs.readFileSync(file, "utf8"));
    return v == null || (typeof v === "object" && !Array.isArray(v));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}
/** Whether a module's folder is there and can't be opened. */
function shut(dir: string): boolean {
  try {
    fs.readdirSync(dir);
    return false;
  } catch (err) {
    return !["ENOTDIR", "ENOENT"].includes((err as NodeJS.ErrnoException).code ?? "");
  }
}
/** Where a folder really is: moduleRoots may name a link to the folder of a release. */
export const real = (dir: string): string => {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
};
const same = (dir: string) => real(dir).toLowerCase();
export const inside = (dir: string, file: string): boolean => !path.relative(dir, file).startsWith("..") && !path.isAbsolute(path.relative(dir, file));
/** Whether two paths lead to one folder. */
export const sameFolder = (a: string, b: string): boolean => same(a) === same(b);

/** Whom a source that can't be read concerns: the core and every pack, the core, every pack, those that aren't off or held, only what stands under the list, or the pack in a folder. */
export type Concerns = "all" | "core" | "packs" | "running" | "list" | { dir: string };
export interface UnreadSource extends PageError {
  of: Concerns;
}

/** `dirs`: the folders of the packs that the page lists. */
export function versionSources(s: InstallStatus | null, dirs: string[]) {
  const errors: UnreadSource[] = [];
  const say = (of: Concerns, name: string, reason: string, system?: string | null) => errors.push({ name, reason: [reason, system && ![FOREIGN, NO_JSON].includes(system) ? `The system says: ${system}` : system].filter(Boolean).join(" "), of });

  // Settings that are not valid name no pack, and that must not look like "no pack is installed".
  const { path: file, error } = loadWorkspaceConfig(WORKSPACE_ROOT);
  const denied = unreadable(file);
  const settings = error ?? denied;
  // What was read is kept until the file is saved again, and its rights are no part of that (packages/job-config).
  if (denied && !error) say("packs", "dodd.config.yaml", "The settings of this workspace can't be read any more. What stands here is from the last time they could. Allow this user to read the file, then retry.", denied);
  else if (settings) say("packs", "dodd.config.yaml", `The settings of this workspace are not valid, so its packs are not loaded.${denied ? "" : ` ${invalidInWords(settings) ?? "It is not valid YAML."}`} Correct the file, then retry.`, denied && bare(denied));
  const roots = jobSources(ROOT, WORKSPACE_ROOT).moduleRoots.slice(1); // the first is the core's own
  const missing = roots.filter((dir) => !entriesOf(dir));
  for (const dir of missing) {
    const pack = path.basename(packOf(dir));
    // A pack that the shared list names and this PC never had has its note already.
    if (!fs.existsSync(dir) && s?.packNotes.some((n) => n.pack === pack && !n.stale)) continue;
    say({ dir: packOf(dir) }, `the folder of ${pack}`, "dodd.config.yaml names this folder, and it is not there or can't be opened. Put it back, or take its line out of moduleRoots, then retry.");
  }
  const hiding = [...errors];
  for (const root of roots) {
    for (const name of entriesOf(root) ?? []) if (!isVolumeFolder(name) && shut(path.join(root, name))) say({ dir: packOf(root) }, `the folder of the module ${name}`, "It can't be opened, so nothing of it is loaded. Allow this user to read it, then retry.");
  }

  const overrides = readPackOverrides(WORKSPACE_ROOT);
  if (!overrides.ok) say("packs", ".dodd/machine.yaml", "It says which packs are off on this computer, so no pack is loaded until it can be read. Correct the file, then retry.", bare(overrides.message ?? ""));
  // The pack host reads such a file as "no pack is named", since it does not have the word for it.
  else if (!mapping(path.join(WORKSPACE_ROOT, ".dodd", "machine.yaml"))) say("packs", ".dodd/machine.yaml", "It says which packs are off on this computer, and its content is damaged, so every pack counts as on. Correct the file, then retry.");
  const lock = readPacksLockFile(path.join(WORKSPACE_ROOT, LOCK_FILE_NAME));
  if (!lock.ok) say("packs", LOCK_FILE_NAME, "It is the shared list of packs, and no pack is loaded until it can be read. Correct the file, then retry.", bare(lock.errors[0]?.message ?? ""));

  for (const p of s?.packs ?? []) if (!p.version) say({ dir: p.dir }, `the version of ${p.name}`, "Its package.json is damaged or does not say a version, so nobody can say if a newer release is out.");
  const known = new Set((s?.packs ?? []).map((p) => same(p.dir)));
  const gitUnread = [...(s ? new Map(dirs.map((d) => [same(d), d])).values() : [])].filter((dir) => fs.existsSync(path.join(dir, ".git")) && !known.has(same(dir)) && fs.existsSync(path.join(dir, "package.json")));
  for (const dir of gitUnread) say({ dir }, `the folder of ${path.basename(dir)}`, "Git can't read it, so its releases are not known.");

  const unread = {
    check: broken("cache/updates/release-check.json", isReleaseCheck),
    update: broken("updates/status.json", isUpdateStatus),
    cli: broken("updates/cli-status.json", () => !s || Boolean(s.lastCliUpgrade)),
    migrations: broken("migrations.json", () => true),
  };
  if (unread.check) say("all", "the last release check", "Which releases are out is not known. Check for releases writes it anew.", unread.check);
  if (unread.update) say("list", "the last update", "How it ended is not known. The next update or restart writes it anew.", unread.update);
  if (unread.cli) say("list", "the last command-line upgrade", "How it ended is not known. The next upgrade writes it anew.", unread.cli);
  if (unread.migrations) say("list", "the record of the migrations", "Which ones ran or were skipped is not known, so one that is done can stand here as waiting.", unread.migrations);

  return {
    errors,
    /** Those of the errors for which a pack that is installed can be missing in the list. */
    hiding,
    roots,
    /** The folders of the packs whose checkout git can't read, in lower case. */
    gitUnread: gitUnread.map((dir) => dir.toLowerCase()),
    unread,
    /** The settings, or a folder that they name, could not be read: a pack that is installed can then look as if it were gone. */
    packsKnown: !settings && !missing.length,
    settingsRead: !settings,
    /** Every pack is held for this, and the page says so once. */
    allHeld: !overrides.ok || !lock.ok,
  };
}
