// A harness home that is there but cannot be read, told apart from one that is
// not there. The first must show as "could not read", never as an empty week;
// the second is just a harness the owner does not use.
//
// Also what the Sessions and the Providers page share: which further homes the owner listed, and what a home holds
// (scripts/home-files.cjs); and for Providers the short name and folder that may leave the server.
//
// Plain fs, no "server-only": the selftests drive it with temp folders (scripts/providers-homes.selftest.ts).

import fs from "node:fs";
import path from "node:path";
import type { SessionAgentId } from "@dodd/tasks/session-agents";
import { isMachinePath } from "@dodd/core-lib/project-identity";
import { holdsSessions } from "../../scripts/home-files.cjs";

export { nothing, sessionFiles, TRANSCRIPT_DIR, type HomeRead, type HomeState } from "../../scripts/home-files.cjs";

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException)?.code;

/** `home` exists and its transcript folder (`sub`, relative) cannot be listed: not a folder, a transcript folder that is a file, or one the process may not read. Only what is not there is no failure. */
export function homeUnreadable(home: string, sub: string): boolean {
  try {
    if (!fs.statSync(home).isDirectory()) return true;
  } catch (err) {
    return codeOf(err) !== "ENOENT" && codeOf(err) !== "ENOTDIR";
  }
  try {
    fs.readdirSync(path.join(home, sub));
    return false;
  } catch (err) {
    return codeOf(err) !== "ENOENT";
  }
}

// ---- The further homes the owner listed ----

/** So many homes with a session folder are read; the others of the list are not. */
export const FURTHER_MAX = 10;
/** The same folder: Windows does not tell upper and lower case apart. */
export const sameDir = (a: string, b: string) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/** Why entries of the list are no home: not an absolute path, an earlier home again, past the limit, or no list at all. */
export type SkipReason = "notAbsolute" | "repeated" | "overLimit" | "noList";
export interface FurtherHomes {
  /** Every home of the list, in its order, also one that is missing or holds no sessions. */
  listed: string[];
  skipped: Partial<Record<SkipReason, number>>;
}
export const NONE_FURTHER: FurtherHomes = { listed: [], skipped: {} };

/** The `extraHomes` value of a harness, sorted out by its text alone: no home is looked at. `primary` is its default home. */
export function furtherHomes(value: unknown, primary: string): FurtherHomes {
  if (value === undefined || value === null) return NONE_FURTHER;
  if (!Array.isArray(value)) return { ...NONE_FURTHER, skipped: { noList: 1 } };
  const out: FurtherHomes = { listed: [], skipped: {} };
  const skip = (why: SkipReason) => { out.skipped[why] = (out.skipped[why] ?? 0) + 1; };
  for (const entry of value) {
    if (typeof entry !== "string" || !isMachinePath(entry)) { skip("notAbsolute"); continue; }
    const dir = path.resolve(entry);
    if ([primary, ...out.listed].some((h) => sameDir(h, dir))) { skip("repeated"); continue; }
    out.listed.push(dir);
  }
  return out;
}

/** Those that hold the harness's session folder: what the Sessions page reads. */
export function usedHomes(agent: SessionAgentId, listed: readonly string[]): string[] {
  const used: string[] = [];
  for (const dir of listed) {
    if (used.length >= FURTHER_MAX) break;
    if (holdsSessions(agent, dir)) used.push(dir);
  }
  return used;
}

// ---- What may be shown of a folder: never its full path ----

/** `home`: the user's home folder, "~". `workspace`: folders inside it are shown from there. */
export interface ShownFrom {
  home: string;
  workspace?: string | null;
}
type Paths = Pick<path.PlatformPath, "relative" | "resolve" | "isAbsolute" | "dirname" | "sep">;

/** Windows can write a folder with a prefix that names no part of it: \\?\C:\claude, \\.\C:\claude, \\?\UNC\server\share\claude. */
function withoutPrefix(dir: string, p: Paths): string {
  const full = p.resolve(dir);
  return p.sep === "\\" ? full.replace(/^\\\\[?.]\\UNC\\/i, "\\\\").replace(/^\\\\[?.]\\/, "") : full;
}

/** The parts of a folder, and how many of its last ones may be shown: outside the home folder never all of them. A drive is a part, too. */
function partsOf(folder: string, { home, workspace }: ShownFrom, p: Paths): { parts: string[]; most: number; whole: boolean } {
  const dir = withoutPrefix(folder, p);
  const within = (base: string) => {
    const way = p.relative(withoutPrefix(base, p), dir);
    const parts = way.split(p.sep).filter(Boolean);
    return parts[0] === ".." || p.isAbsolute(way) ? null : parts;
  };
  const own = workspace ? within(workspace) : null;
  if (own?.length) return { parts: own, most: own.length, whole: true };
  const under = p.dirname(home) === home ? null : within(home);
  if (under) return { parts: ["~", ...under], most: under.length + 1, whole: true };
  const parts = dir.split(p.sep).filter(Boolean);
  return { parts, most: Math.max(1, parts.length - 1), whole: false };
}

/** "~/.claude"; outside the home folder the last three parts: "…/profiles/t3/claude". */
export function shortFolder(dir: string, from: ShownFrom, p: Paths = path): string {
  const { parts, most, whole } = partsOf(dir, from, p);
  return whole ? parts.join("/") : `…/${parts.slice(-Math.min(3, most)).join("/")}`;
}

/** The names of further homes: the last two parts of each folder, "t3/claude", and one part more for those that would share a name. Where no part is left, a number tells them apart. */
export function homeNames(dirs: readonly string[], from: ShownFrom, p: Paths = path): string[] {
  const all = dirs.map((dir) => ({ ...partsOf(dir, from, p), shown: 2 }));
  for (;;) {
    const names = all.map(({ parts, most, shown }) => parts.slice(-Math.min(shown, most)).join("/"));
    const longer = all.filter(({ most, shown }, i) => shown < most && names.some((name, j) => j !== i && name === names[i]));
    if (!longer.length) return names.map((name, i) => { const nth = names.slice(0, i + 1).filter((n) => n === name).length; return nth > 1 ? `${name} (${nth})` : name; });
    for (const one of longer) one.shown++;
  }
}
