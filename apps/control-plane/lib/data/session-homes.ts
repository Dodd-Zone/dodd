// A harness home that is there but cannot be read, told apart from one that is
// not there. The first must show as "could not read", never as an empty week;
// the second is just a harness the owner does not use.
//
// Also what the Sessions and the Providers page share: where each harness keeps its sessions, which further homes the owner listed, and
// which session files a home holds; and for Providers the state of each home and the short name and folder that may leave the server.
//
// Plain fs, no "server-only": the selftests drive it with temp folders (scripts/providers-homes.selftest.ts).

import fs from "node:fs";
import path from "node:path";
import type { SessionAgentId } from "@dodd/tasks/session-agents";
import { isMachinePath } from "@dodd/core-lib/project-identity";

/** The session folder of each harness, inside its home. */
export const TRANSCRIPT_DIR: Record<SessionAgentId, string> = {
  claude: "projects",
  codex: "sessions",
  antigravity: path.join("antigravity", "brain"),
};

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException)?.code ?? "unknown";
const isGone = (code: string) => code === "ENOENT" || code === "ENOTDIR";

/** `home` exists and its transcript folder (`sub`, relative) cannot be listed: not a folder, a transcript folder that is a file, or one the process may not read. */
export function homeUnreadable(home: string, sub: string): boolean {
  let st: fs.Stats;
  try {
    st = fs.statSync(home);
  } catch {
    return false;
  }
  if (!st.isDirectory()) return true;
  const dir = path.join(home, sub);
  if (!fs.existsSync(dir)) return false;
  try {
    fs.readdirSync(dir);
    return false;
  } catch {
    return true;
  }
}

// ---- The further homes the owner listed ----

const FURTHER_MAX = 10;
const sameDir = (a: string, b: string) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/** Why entries of the list are no home: not an absolute path, an earlier home again, past the limit, or no list at all. */
export type SkipReason = "notAbsolute" | "repeated" | "overLimit" | "noList";
export interface FurtherHomes {
  /** Every home of the list, in its order, also one that is missing or holds no sessions. */
  listed: string[];
  /** Those that hold the harness's session folder: what the Sessions page reads. */
  used: string[];
  skipped: Partial<Record<SkipReason, number>>;
}
export const NONE_FURTHER: FurtherHomes = { listed: [], used: [], skipped: {} };

/** The `extraHomes` value of a harness, sorted out. `primary` is its default home. */
export function furtherHomes(agent: SessionAgentId, value: unknown, primary: string): FurtherHomes {
  if (value === undefined || value === null) return NONE_FURTHER;
  if (!Array.isArray(value)) return { ...NONE_FURTHER, skipped: { noList: 1 } };
  const out: FurtherHomes = { listed: [], used: [], skipped: {} };
  const skip = (why: SkipReason) => { out.skipped[why] = (out.skipped[why] ?? 0) + 1; };
  for (const entry of value) {
    if (typeof entry !== "string" || !isMachinePath(entry)) { skip("notAbsolute"); continue; }
    const dir = path.resolve(entry);
    if ([primary, ...out.listed].some((h) => sameDir(h, dir))) { skip("repeated"); continue; }
    if (out.used.length >= FURTHER_MAX) { skip("overLimit"); continue; }
    out.listed.push(dir);
    if (fs.existsSync(path.join(dir, TRANSCRIPT_DIR[agent]))) out.used.push(dir);
  }
  return out;
}

// ---- What a home holds ----

export interface SessionFiles {
  files: string[];
  /** Why the session folder itself could not be listed: an error code. */
  fault?: string;
  /** How many folders inside it could not be read. */
  unread: number;
}

/** The session files of a home, by listing folders only: Claude Code's projects/<project>/<id>.jsonl, Codex's
 *  sessions/YYYY/MM/DD/rollout-*.jsonl, Antigravity's brain/<id>/.system_generated/logs/transcript.jsonl. */
export function sessionFiles(agent: SessionAgentId, home: string): SessionFiles {
  const out: SessionFiles = { files: [], unread: 0 };
  const root = path.join(home, TRANSCRIPT_DIR[agent]);
  const list = (dir: string): fs.Dirent[] => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (dir === root) out.fault = codeOf(err);
      else if (!isGone(codeOf(err))) out.unread++;
      return [];
    }
  };
  const walkCodex = (dir: string, depth: number) => {
    for (const e of list(dir)) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) walkCodex(p, depth + 1);
      else if (e.isFile() && e.name.startsWith("rollout-") && e.name.endsWith(".jsonl")) out.files.push(p);
    }
  };
  if (agent === "codex") {
    walkCodex(root, 0);
    return out;
  }
  for (const d of list(root)) {
    if (!d.isDirectory()) continue;
    const dir = path.join(root, d.name);
    if (agent === "claude") {
      for (const f of list(dir)) if (f.name.endsWith(".jsonl")) out.files.push(path.join(dir, f.name));
      continue;
    }
    const file = path.join(dir, ".system_generated", "logs", "transcript.jsonl");
    try {
      fs.statSync(file);
      out.files.push(file);
    } catch (err) {
      if (!isGone(codeOf(err))) out.unread++;
    }
  }
  return out;
}

export type HomeState = "readable" | "missing" | "noSessionFolder" | "unreadable";
export interface HomeRead {
  state: HomeState;
  /** null: not known. */
  sessions: number | null;
  /** The newest change of a session file, in ms. */
  last: number | null;
  unread: number;
}

/** What a home is and holds. Each folder is listed once and no file is opened. */
export async function readHome(agent: SessionAgentId, home: string): Promise<HomeRead> {
  const nothing = (state: HomeState): HomeRead => ({ state, sessions: null, last: null, unread: 0 });
  try {
    if (!fs.statSync(home).isDirectory()) return nothing("unreadable");
  } catch (err) {
    return nothing(isGone(codeOf(err)) ? "missing" : "unreadable");
  }
  const { files, fault, unread } = sessionFiles(agent, home);
  if (fault) return nothing(fault === "ENOENT" ? "noSessionFolder" : "unreadable");
  if (!files.length && unread) return nothing("unreadable");
  return { state: "readable", sessions: files.length, last: await newestChange(files), unread };
}

const SLICE = 500;
/** A session can be taken up again in an old file, and neither its name nor its folder's time says so: every file is asked for its time,
 *  once. This process also runs the scheduler, so others get their turn after each slice. */
async function newestChange(files: readonly string[]): Promise<number | null> {
  let newest: number | null = null;
  for (let i = 0; i < files.length; i++) {
    if (i && i % SLICE === 0) await new Promise((go) => setImmediate(go));
    try {
      newest = Math.max(newest ?? 0, fs.statSync(files[i]!).mtimeMs);
    } catch {
      /* gone since it was listed */
    }
  }
  return newest;
}

// ---- What may be shown of a folder: never its full path ----

/** `home`: the user's home folder, "~". `workspace`: folders inside it are shown from there. */
export interface ShownFrom {
  home: string;
  workspace?: string | null;
}
type Paths = Pick<path.PlatformPath, "relative" | "resolve" | "isAbsolute" | "dirname" | "sep">;

/** The parts of a folder, and how many of its last ones may be shown: outside the home folder never all of them. A drive is a part, too. */
function partsOf(dir: string, { home, workspace }: ShownFrom, p: Paths): { parts: string[]; most: number; whole: boolean } {
  const within = (base: string) => {
    const parts = p.relative(base, dir).split(p.sep).filter(Boolean);
    return parts[0] === ".." || p.isAbsolute(p.relative(base, dir)) ? null : parts;
  };
  const own = workspace ? within(workspace) : null;
  if (own?.length) return { parts: own, most: own.length, whole: true };
  const under = p.dirname(home) === home ? null : within(home);
  if (under) return { parts: ["~", ...under], most: under.length + 1, whole: true };
  const parts = p.resolve(dir).split(p.sep).filter(Boolean);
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
