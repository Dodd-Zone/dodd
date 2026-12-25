import "server-only";

// The agents' session transcripts: Claude Code's (~/.claude/projects, or
// CLAUDE_CONFIG_DIR), read by scripts/claude-sessions.cjs, and Codex's
// (~/.codex/sessions, or CODEX_HOME), read by scripts/codex-sessions.cjs with
// the same flags and output. A machine can add more Claude config dirs or Codex
// homes (agentHomes in .dodd/machine.yaml; see extraHomes below). For Claude Code's, also what Dodd knows about each session: the scheduled run it was (run-state), and whether
// it is accounted for (a task lists it, a mission log records it, or it was
// dismissed). Used by /api/sessions and the Overview's Needs you.
//
// The reader runs as a child process on purpose: a ?filter= search parses
// every transcript (hundreds of MB), and this process also hosts the scheduler.
// The plain list is cached briefly; tracking is attached after the cache, so a
// link or a dismissal shows on the next request.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import { isMachinePath, readMachineRegistry, writeMachineRegistry } from "@dodd/core-lib/project-identity";
import { loadWorkspaceConfig } from "@dodd/jobs";
import type { SessionRef } from "@dodd/tasks";
import { AGY_SESSIONS_SCRIPT, CODEX_SESSIONS_SCRIPT, HOME_SCRIPT, SESSIONS_SCRIPT, WORKSPACE_ROOT } from "@/lib/config";
import { SESSION_AGENTS, type SessionAgentId, type SessionAgentTab } from "@/lib/session-agents";
import { runsBySessionId } from "@/lib/jobs";
import { sessionTracking } from "@/lib/data/tasks";
import { isStaging } from "@/lib/staging";
import type { SessionOrigin } from "@/lib/session-origin";
import { FURTHER_MAX, furtherHomes, givenName, homeId, homeNames, homeUnreadable, nameFault, NONE_FURTHER, nothing, sameDir, sessionFiles, TRANSCRIPT_DIR, usedHomes, type FurtherHomes, type HomeRead } from "@/lib/data/session-homes";

const SCRIPT_TIMEOUT_MS = 20_000;
const FAST_CACHE_MS = 30_000;
/** How far back an unaccounted-for session counts as untracked. Older ones
 *  predate session linking and would only be noise. */
export const UNTRACKED_DAYS = 7;

// The script returns an array of session rows (fast list) or a single detail
// object (--detail). It is forwarded verbatim, so it stays the parsed-JSON
// unknown shape rather than a fixed type.
type ScriptResult = unknown;

// Keyed by argument set: the Sessions page and the Overview ask for different lists.
const fastCache = new Map<string, { at: number; data: ScriptResult }>();

/** Where a tool keeps its home when no variable says otherwise. */
const standardHome = (agent: SessionAgentId) => path.join(os.homedir(), { claude: ".claude", codex: ".codex", antigravity: ".gemini" }[agent]);
const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || standardHome("claude");
const codexHome = () => process.env.CODEX_HOME || standardHome("codex");
const agyHome = () => process.env.AGY_HOME || process.env.ANTIGRAVITY_HOME || standardHome("antigravity");

const HOME_VARIABLE: Record<SessionAgentId, string> = {
  claude: "CLAUDE_CONFIG_DIR",
  codex: "CODEX_HOME",
  antigravity: "AGY_HOME",
};

function workspaceSessionMode(): boolean {
  if (process.env.DODD_SESSION_SOURCE === "workspace" || isStaging()) return true;
  const workspace = loadWorkspaceConfig(WORKSPACE_ROOT);
  return !!workspace.error || workspace.config.instance?.kind === "shared";
}

/** Native provider homes for a disposable workspace, when the dashboard is
 * explicitly running in workspace-scoped session mode. */
function sessionHome(agent: SessionAgentId, workspaceScoped: boolean): string {
  if (workspaceScoped) {
    return path.join(WORKSPACE_ROOT, ".dodd", "provider-homes", agent);
  }
  if (agent === "claude") return claudeHome();
  if (agent === "codex") return codexHome();
  return agyHome();
}

function providerEnvironment(agent: SessionAgentId, home: string, workspaceScoped: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...withoutMcpBridgeCredentials(process.env) };
  if (workspaceScoped) {
    for (const key of [...Object.values(HOME_VARIABLE), "ANTIGRAVITY_HOME"]) delete env[key];
  }
  env[HOME_VARIABLE[agent]] = home;
  return env;
}

/** Further transcript roots of this machine for Claude Code and Codex: the
 *  `extraHomes` list under `agentHomes.<agent>` in the private
 *  `.dodd/machine.yaml` (T3 Code keeps one Claude config dir per profile), with
 *  what is wrong in it. Throws when that file cannot be read. */
function listedHomes(agent: SessionAgentId, primary: string, workspaceScoped: boolean): FurtherHomes {
  if (workspaceScoped || agent === "antigravity") return NONE_FURTHER;
  const homes = readMachineRegistry(WORKSPACE_ROOT).registry.agentHomes as Record<string, Record<string, unknown>> | undefined;
  return furtherHomes(homes?.[agent]?.extraHomes, primary);
}

/** Those that are read: absolute folders that hold the agent's transcript
 *  folder. The primary home and repeats are dropped. Unset, unreadable or invalid: none. */
function extraHomes(agent: SessionAgentId, primary: string, workspaceScoped: boolean): string[] {
  return usedHomes(agent, configuredHomes(agent, primary, workspaceScoped) ?? []);
}

/** The same before looking at the disk: also a folder that is not there right now. Null: the list itself cannot be read. */
function configuredHomes(agent: SessionAgentId, primary: string, workspaceScoped: boolean): string[] | null {
  try {
    const { listed, skipped } = listedHomes(agent, primary, workspaceScoped);
    return skipped.noList ? null : listed;
  } catch {
    return null;
  }
}

/** The agent's primary home first, then the extra roots. */
function sessionHomes(agent: SessionAgentId, workspaceScoped: boolean): string[] {
  const primary = sessionHome(agent, workspaceScoped);
  return [primary, ...extraHomes(agent, primary, workspaceScoped)];
}

/** The homes of an agent as the owner set them up, for the Providers page, without a look at any of them. */
export interface AgentHomes extends Pick<FurtherHomes, "skipped"> {
  agent: SessionAgentId;
  /** Full paths, the default home first. They stay on the server. */
  homes: string[];
  /** The owner's name for the home at the same place in `homes`, or null. */
  given: (string | null)[];
  /** A variable such as CLAUDE_CONFIG_DIR puts the default home at another place than the tool's own. */
  moved: boolean;
}

/** `workspace`: the homes are the workspace's own. `unread`: the private file cannot be read, so further homes are not known.
 *  `revision`: of that file, for the next change; null where there is none yet. */
export function allAgentHomes(): { agents: AgentHomes[]; workspace: string | null; unread: boolean; revision: string | null } {
  const scoped = workspaceSessionMode();
  let unread = false;
  let revision: string | null = null;
  let names: Record<string, Record<string, unknown>> | undefined;
  if (!scoped) {
    try {
      const snapshot = readMachineRegistry(WORKSPACE_ROOT);
      revision = snapshot.revision;
      names = snapshot.registry.agentHomes as typeof names;
    } catch {
      unread = true;
    }
  }
  const agents = SESSION_AGENTS.map(({ id: agent }) => {
    const primary = sessionHome(agent, scoped);
    let further = NONE_FURTHER;
    try {
      further = listedHomes(agent, primary, scoped);
    } catch {
      unread = true;
    }
    const homes = [primary, ...further.listed];
    const given = homes.map((dir, i) => (i ? givenName(names?.[agent]?.names, dir) : null));
    return { agent, homes, given, moved: !scoped && !sameDir(primary, standardHome(agent)), skipped: further.skipped };
  });
  return { agents, workspace: scoped ? WORKSPACE_ROOT : null, unread, revision };
}

// ---- Adding, naming and removing a home ----

/** The tools whose further homes are read, so only these can be added. */
export type HomeTool = "claude" | "codex";
export type HomeChange = { agent: HomeTool; revision: string | null } & (
  | { action: "add"; name: string; folder: string }
  | { action: "rename"; id: string; name: string }
  | { action: "remove"; id: string }
);

/** `status`: the answer's. The words are for the owner and name no folder. */
export class HomeChangeError extends Error {
  constructor(public readonly status: 403 | 404 | 409 | 422, message: string) {
    super(message);
    this.name = "HomeChangeError";
  }
}
const refuse = (message: string, status: HomeChangeError["status"] = 422) => new HomeChangeError(status, message);
const CHANGED = "The list was changed elsewhere in the meantime. Look at it, then try again.";

/** The folder somebody typed, as it goes into the list: a whole path of this computer, "~" for the home folder. A network share or a
 *  device path is refused before anything looks at it: Windows would sign in there. */
export function typedFolder(text: string): string {
  const typed = text.trim().replace(/^"([^"]*)"$/, "$1");
  const whole = typed === "~" || /^~[/\\]/.test(typed) ? path.join(os.homedir(), typed.slice(1)) : typed;
  if (/^[/\\]{2}/.test(whole)) throw refuse("A folder on a network share or a device path can't be added.");
  if (!isMachinePath(whole)) throw refuse("Write the whole path of a folder on this computer.");
  return path.resolve(whole);
}

/** Where a folder leads. One that does not answer within a second, as a network drive that is gone, stands for itself. */
const realOf = (dir: string): Promise<string> => Promise.race([
  fs.promises.realpath(dir).catch(() => path.resolve(dir)),
  new Promise<string>((resolve) => setTimeout(() => resolve(path.resolve(dir)), 1_000).unref()),
]);

/** Changes the owner's list of further homes in `.dodd/machine.yaml`. Only the entry and its name change: nothing in any home is
 *  touched. Refused when the file is another than the one the page showed. */
export async function changeAgentHome(change: HomeChange): Promise<{ id: string; revision: string | null }> {
  if (workspaceSessionMode()) throw refuse("This dashboard reads only its workspace's own sessions, so its homes can't be changed.", 403);
  let snapshot: ReturnType<typeof readMachineRegistry>;
  try {
    snapshot = readMachineRegistry(WORKSPACE_ROOT);
  } catch {
    throw refuse("The settings of this computer can't be read. Correct .dodd/machine.yaml first.");
  }
  if (snapshot.revision !== change.revision) throw refuse(CHANGED, 409);
  const { agent } = change;
  const tools = (snapshot.registry.agentHomes ?? {}) as Record<string, Record<string, unknown>>;
  const { extraHomes: list = null, names: named = null, ...rest } = tools[agent] ?? {};
  if ((list !== null && !Array.isArray(list)) || (named !== null && (typeof named !== "object" || Array.isArray(named)))) {
    throw refuse("The list of this tool in .dodd/machine.yaml isn't in the form Dodd knows. Correct the file first.");
  }
  const entries = (list ?? []) as unknown[];
  const names = { ...((named ?? {}) as Record<string, unknown>) };
  const primary = sessionHome(agent, false);
  const further = furtherHomes(entries, primary).listed;
  const all = [primary, ...further];
  const shown = ["Default", ...homeNames(further, { home: os.homedir() }).map((auto, i) => givenName(names, further[i]!) ?? auto)];

  /** A name no other home of this tool is called by. */
  const freeName = (text: string, own: number) => {
    const fault = nameFault(text);
    if (fault) throw refuse(fault);
    const name = text.trim();
    if (shown.some((other, i) => i !== own && other.toLocaleLowerCase("en-US") === name.toLocaleLowerCase("en-US"))) throw refuse(`Another home of this tool is called “${name}”.`);
    return name;
  };
  /** The place of a home in the list, by its mark. */
  const placeOf = (id: string) => {
    const at = all.findIndex((dir, i) => homeId(agent, dir, i === 0) === id);
    if (at < 0) throw refuse("That home isn't in the list any more.", 404);
    if (at === 0) throw refuse("The default home is where the tool itself keeps its sessions. It can't be named or removed here.");
    return at;
  };
  const dropNames = (dir: string) => {
    for (const folder of Object.keys(names)) if (isMachinePath(folder) && sameDir(folder, dir)) delete names[folder];
  };

  let next: unknown[] = entries;
  let id: string;
  if (change.action === "add") {
    const folder = typedFolder(change.folder);
    const name = freeName(change.name, -1);
    if (further.length >= FURTHER_MAX) throw refuse(`${FURTHER_MAX} further homes are the limit for one tool.`);
    // In a process of its own, as the page reads it: a drive that does not answer holds up nothing else.
    const { state, silent } = await readHomeApart(agent, folder, false);
    if (silent) throw refuse("Dodd got no answer from that folder.");
    if (state === "missing") throw refuse("There is no folder there.");
    if (state === "unreadable") throw refuse("Dodd can't open that folder, or it is a file.");
    const real = await realOf(folder);
    for (const [i, dir] of all.entries()) {
      if (sameDir(dir, folder) || sameDir(await realOf(dir), real)) throw refuse(`This folder is already the home “${shown[i]}”.`);
    }
    dropNames(folder);
    names[folder] = name;
    next = [...entries, folder];
    id = homeId(agent, folder, false);
  } else {
    const at = placeOf(change.id);
    const dir = all[at]!;
    id = change.id;
    if (change.action === "rename") {
      const name = freeName(change.name, at);
      const listed = entries.find((e): e is string => typeof e === "string" && isMachinePath(e) && sameDir(e, dir))!;
      dropNames(dir);
      names[listed] = name;
    } else {
      // Also the same folder written a second time: else it would come back at once.
      next = entries.filter((e) => !(typeof e === "string" && isMachinePath(e) && sameDir(e, dir)));
      dropNames(dir);
    }
  }

  const tool = { ...rest, ...(next.length ? { extraHomes: next } : {}), ...(Object.keys(names).length ? { names } : {}) };
  const homes = { ...tools, [agent]: tool };
  if (!Object.keys(tool).length) delete homes[agent];
  const registry: Record<string, unknown> = { ...snapshot.registry, agentHomes: homes };
  if (!Object.keys(homes).length) delete registry.agentHomes;
  const gone = Object.keys((named ?? {}) as object).filter((folder) => !(folder in names));
  // Only the names that differ: a key that is not patched keeps its own bytes.
  const changed = Object.entries(names).filter(([folder, name]) => (named as Record<string, unknown> | null)?.[folder] !== name);
  // One key at a time: a list that grows and a new key under it would land in each other's place.
  // A list that doesn't change is not patched at all: a rename leaves it byte for byte.
  const patches = [
    ...(next === entries ? [] : [{ extraHomes: next.length ? next : null }]),
    ...(gone.length || changed.length ? [{ names: Object.fromEntries([...gone.map((folder) => [folder, null]), ...changed]) }] : []),
  ].map((of) => ({ agentHomes: { [agent]: of } }));
  try {
    return { id, revision: writeMachineRegistry(WORKSPACE_ROOT, registry, snapshot.revision, patches).revision };
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "conflict" || code === "busy") throw refuse(code === "busy" ? "Something else is writing the settings. Try again." : CHANGED, 409);
    // The system's words name the file's full path.
    throw refuse(code === "invalid" ? (err as Error).message : "The settings of this computer can't be written. Check .dodd/machine.yaml, then try again.");
  }
}

/** Rows of several roots as one list: each row says which root it came from,
 *  a session id found twice keeps its first root (the primary one), and the
 *  merged list is ordered and capped like a single reader's. */
function mergeLists(lists: { home: string; rows: ScriptResult }[], args: string[]): ScriptResult {
  const seen = new Set<string>();
  const merged: Record<string, unknown>[] = [];
  for (const { home, rows } of lists) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const id = row && typeof row === "object" ? (row as { sessionId?: unknown }).sessionId : undefined;
      if (typeof id !== "string" || seen.has(id)) continue;
      seen.add(id);
      merged.push({ ...(row as object), root: home });
    }
  }
  const num = (row: Record<string, unknown>, key: string) => (typeof row[key] === "number" ? (row[key] as number) : 0);
  const text = (row: Record<string, unknown>) => (typeof row.mtime === "string" ? row.mtime : "");
  const deep = args.includes("--filter");
  merged.sort((a, b) => (deep && num(b, "matchScore") !== num(a, "matchScore") ? num(b, "matchScore") - num(a, "matchScore") : text(b).localeCompare(text(a))));
  const at = args.indexOf("--limit");
  return merged.slice(0, (at >= 0 ? parseInt(args[at + 1], 10) : 0) || 50);
}

export class SessionNotFoundError extends Error {}

/** A reader that was stopped at its time limit: it is slow, which says nothing about its files. */
export class SessionReaderTimeout extends Error {}

/** A reader that ran into its time limit is not waited for again so long: it is asked beside the answer, at most twice a minute. */
const SLOW_MS = 10 * 60_000;
const SLOW_AGAIN_MS = 30_000;
const slowReaders = new Map<string, { at: number; asked: boolean }>();
/** What each list of one agent said last, by the home and the arguments: for while its reader is slow. */
const lastLists = new Map<string, ScriptResult>();
/** Arguments can be the words of a search, so only the newest few are kept. */
const KEPT = 20;
function keep<T>(kept: Map<string, T>, key: string, value: T): void {
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}
/** `read`, or at once SessionReaderTimeout while the last one with this key was too slow. */
async function unlessSlow<T>(key: string, read: () => Promise<T>): Promise<T> {
  const run = () => read().then(
    (found) => { slowReaders.delete(key); return found; },
    (err) => {
      if (err instanceof SessionReaderTimeout) keep(slowReaders, key, { at: Date.now(), asked: false });
      else slowReaders.delete(key);
      throw err;
    });
  const slow = slowReaders.get(key), age = slow ? Date.now() - slow.at : Infinity;
  if (!slow || age >= SLOW_MS) return run();
  if (!slow.asked && age >= SLOW_AGAIN_MS) {
    slow.asked = true;
    run().catch(() => { /* the next question says it */ });
  }
  throw new SessionReaderTimeout("the session reader was too slow a moment ago");
}

/** The reader script of each agent. */
const READERS: Record<SessionAgentId, string> = { claude: SESSIONS_SCRIPT, codex: CODEX_SESSIONS_SCRIPT, antigravity: AGY_SESSIONS_SCRIPT };

function runSessionsScript(args: string[], timeoutMs: number, agent: SessionAgentId, home: string, workspaceScoped: boolean): Promise<ScriptResult> {
  // A home with no transcript folder (a machine where the agent never ran) has no sessions;
  // the reader script would exit 1 on it.
  if (!fs.existsSync(path.join(home, TRANSCRIPT_DIR[agent]))) {
    if (args.includes("--detail")) return Promise.reject(new SessionNotFoundError("Session not found."));
    return Promise.resolve([]);
  }
  return runReader(READERS[agent], args, timeoutMs, providerEnvironment(agent, home, workspaceScoped), args.includes("--detail"));
}

/** Runs a reader script and gives what it prints. `gone`: the process has ended, which can be long after the time limit. */
function runReader(script: string, args: string[], timeoutMs: number, env: NodeJS.ProcessEnv, detail = false, gone?: () => void): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      if (!fs.existsSync(script)) throw new Error(`session reader not found at ${script}`);
      child = spawn(process.execPath, [script, ...args], { windowsHide: true, env });
    } catch (err) {
      gone?.();
      return reject(err);
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new SessionReaderTimeout(`session reader timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    // First: a process that could not start for want of handles has no stdout, and the next line throws.
    child.on("error", (err) => { clearTimeout(timer); gone?.(); reject(err); });
    // Decoded across the pieces: a character can lie in two of them.
    child.stdout.setEncoding("utf8").on("data", (d: string) => { stdout += d; });
    child.stderr.setEncoding("utf8").on("data", (d: string) => { stderr += d; });
    child.on("close", (code) => {
      clearTimeout(timer);
      gone?.();
      if (code !== 0) {
        if (code === 2 && detail && /^(?:Session not found: |Session [\w-]+ not found under )/.test(stderr)) {
          return reject(new SessionNotFoundError("Session not found."));
        }
        return reject(new Error(`session reader exit ${code}: ${stderr.trim() || stdout.trim() || "no output"}`));
      }
      try {
        resolve(JSON.parse(stdout) as ScriptResult);
      } catch (err) {
        reject(new Error(`session reader produced invalid JSON: ${(err as Error).message}`));
      }
    });
  });
}

/** With the start of the process, which takes a while on a busy computer. */
const HOME_TIMEOUT_MS = 5_000;
/** So many homes are read at once, over all requests. */
const HOMES_AT_ONCE = 4;
let reading = 0;
const waiting: (() => void)[] = [];
/** Never starts `work` before it returns. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  await new Promise<void>((go) => {
    if (reading >= HOMES_AT_ONCE) return void waiting.push(go);
    reading++;
    go();
  });
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else reading--;
  }
}

/** By home, also one that waits for its turn. One that hangs stays here until its process has ended, so asking again starts no second one. */
const homeReads = new Map<string, Promise<HomeRead>>();

/** What a home is and holds, for the Providers page, read in a process of its own: a home that does not answer (a dead network folder)
 *  can't be read, and nothing else waits for it longer than the time limit, which counts from the start of its process. */
export function readHomeApart(agent: SessionAgentId, home: string, workspaceScoped: boolean): Promise<HomeRead> {
  const key = JSON.stringify([agent, home]);
  const running = homeReads.get(key);
  if (running) return running;
  const env = providerEnvironment(agent, home, workspaceScoped);
  const read = inTurn(() => runReader(HOME_SCRIPT, [agent, home], HOME_TIMEOUT_MS, env, false, () => homeReads.delete(key)))
    .then((data) => data as HomeRead, (err) => ({ ...nothing("unreadable"), silent: err instanceof SessionReaderTimeout }));
  homeReads.set(key, read);
  return read;
}

/** Attach the run-state row of a scheduled run, joined on claude's session id,
 *  so a job session shows what it cost and which calls were blocked. Best
 *  effort: a run-state store that can't be read leaves the rows as the script
 *  returned them, and calls `unread`. */
export function withRuns(data: ScriptResult, unread?: () => void): ScriptResult {
  let runs: ReturnType<typeof runsBySessionId>;
  try {
    runs = runsBySessionId();
  } catch {
    unread?.();
    return data;
  }
  const attach = (row: unknown) => {
    if (!row || typeof row !== "object") return row;
    const r = runs.get(String((row as { sessionId?: unknown }).sessionId ?? ""));
    if (!r) return row;
    return {
      ...row,
      job: (row as { job?: unknown }).job ?? r.jobName,
      run: {
        id: r.id,
        job: r.jobName,
        status: r.status,
        degraded: r.degraded,
        trigger: r.trigger,
        costUsd: r.costUsd,
        deniedTools: r.deniedTools,
      },
    };
  };
  return Array.isArray(data) ? data.map(attach) : attach(data);
}

/** Whether a folder is there; null: no answer within a second. A network share that is away must not hold up the dashboard. */
const folderThere = (dir: string): Promise<boolean | null> => Promise.race([
  fs.promises.access(dir).then(() => true, () => false),
  new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_000).unref()),
]);

/** The fast list (no --filter / --detail), cached for 30 s per agent and argument set.
 *  Only Claude Code sessions can be scheduled runs. */
export async function cachedSessionList(args: string[], timeoutMs = SCRIPT_TIMEOUT_MS, agent: SessionAgentId = "claude"): Promise<ScriptResult> {
  const workspaceScoped = workspaceSessionMode();
  const homes = sessionHomes(agent, workspaceScoped);
  const key = JSON.stringify([agent, workspaceScoped, homes.length === 1 ? homes[0] : homes, args]);
  const hit = fastCache.get(key);
  if (hit && Date.now() - hit.at < FAST_CACHE_MS) return hit.data;
  let raw: ScriptResult;
  // Who sets a shorter limit waits no longer than that anyway, and says nothing about the reader.
  const read = async (home: string) => {
    if (timeoutMs < SCRIPT_TIMEOUT_MS) return runSessionsScript(args, timeoutMs, agent, home, workspaceScoped);
    const own = JSON.stringify([agent, home, workspaceScoped, args]);
    try {
      return await unlessSlow(own, async () => {
        const rows = await runSessionsScript(args, timeoutMs, agent, home, workspaceScoped);
        keep(lastLists, own, rows);
        return rows;
      });
    } catch (err) {
      const before = err instanceof SessionReaderTimeout ? lastLists.get(own) : undefined;
      if (!before) throw err;
      return before;
    }
  };
  if (homes.length === 1) {
    raw = await read(homes[0]);
  } else {
    // One reader per root. A root that fails is left out unless every root fails.
    const settled = await Promise.allSettled(homes.map(read));
    const ok = settled.flatMap((r, i) => (r.status === "fulfilled" ? [{ home: homes[i], rows: r.value }] : []));
    if (!ok.length) {
      // A reader that failed says more than one that was only slow.
      const reasons = (settled as PromiseRejectedResult[]).map((r) => r.reason);
      throw reasons.find((reason) => !(reason instanceof SessionReaderTimeout)) ?? reasons[0];
    }
    raw = mergeLists(ok, args);
  }
  const data = agent === "claude" ? withRuns(raw) : raw;
  fastCache.set(key, { at: Date.now(), data });
  return data;
}

// ---- Every session with its subagents, for the list over all agents (lib/data/session-list.ts) ----

interface TreeFile { file: string; bytes: number; mtimeMs: number }
export interface SessionTreeChild extends TreeFile {
  id: string;
  title: string;
  startedAt: string | null;
  lastAt: string | null;
  outcome: "done" | "failed" | null;
}
export interface SessionTreeRow extends TreeFile, SessionOrigin {
  sessionId: string;
  label: string;
  job: string | null;
  startTime: string | null;
  mtime: string;
  children: SessionTreeChild[];
}
/** One transcript home as the readers' --tree gives it. */
export interface SessionTree {
  tool: "claude" | "codex";
  /** "" stands for the further homes when their list (machine.yaml) cannot be read: which ones they are is not known. */
  home: string;
  rows: SessionTreeRow[];
  /** Files and folders in it that could not be read. */
  unreadable: number;
  /** Files that were read and hold no session that can be told. */
  broken: number;
  /** The home could not be read at all: `rows` are the ones of the last time. */
  failed: boolean;
  /** It failed because its reader ran into the time limit, which says nothing about its files. */
  slow: boolean;
}

const lastTree = new Map<string, SessionTreeRow[]>();

/** Claude Code's and Codex's homes, the primary one first. */
export function sessionTreeHomes() {
  const scoped = workspaceSessionMode();
  return (["claude", "codex"] as const).flatMap((tool) => {
    const primary = sessionHome(tool, scoped);
    const listed = configuredHomes(tool, primary, scoped) ?? [""];
    // The ones that Providers and the tabs count, too. A listed home that is missing or can't be looked into takes no place among them, but it should be there, so it is named.
    const used = new Set(usedHomes(tool, listed.filter(Boolean)));
    const isAway = (home: string) => !home || !fs.existsSync(home) || homeUnreadable(home, TRANSCRIPT_DIR[tool]);
    return [
      // No primary home: this agent was never used here.
      { tool, home: primary, away: false, scoped },
      ...listed.map((home) => ({ tool, home, away: !used.has(home) && isAway(home), scoped })).filter(({ home, away }) => away || used.has(home)),
    ];
  });
}

/** All sessions of these homes. A home that cannot be read is in the answer, marked; it stops nothing. */
export async function sessionTrees(homes: ReturnType<typeof sessionTreeHomes>): Promise<SessionTree[]> {
  return Promise.all(homes.map(async ({ tool, home, away, scoped }) => {
    const key = `${tool}:${home}`;
    try {
      if (away || homeUnreadable(home, TRANSCRIPT_DIR[tool])) throw new Error("unreadable");
      const { rows, unreadable, broken } = await unlessSlow(JSON.stringify([key, scoped]), async () => {
        const read = await runSessionsScript(["--tree"], SCRIPT_TIMEOUT_MS, tool, home, scoped);
        // No transcript folder yet answers with an empty list.
        const found = Array.isArray(read) ? { rows: [], unreadable: 0, broken: 0 } : (read as Pick<SessionTree, "rows" | "unreadable" | "broken">);
        lastTree.set(key, found.rows);
        return found;
      });
      return { tool, home, rows, unreadable, broken, failed: false, slow: false };
    } catch (err) {
      return { tool, home, rows: lastTree.get(key) ?? [], unreadable: 0, broken: 0, failed: true, slow: err instanceof SessionReaderTimeout };
    }
  }));
}

// ---- One session's detail, reused until its transcript changes ----
//
// The deep read of a long transcript takes ~0.7 s (a child process streaming
// tens of MB). Opening the same session again, or switching back to it, now
// costs nothing while the file's size and mtime are unchanged. A live session
// keeps changing, so it is simply read again.

const DETAIL_KEEP = 8;
const detailCache = new Map<string, { stamp: string; data: ScriptResult }>();

const transcriptFile = (sessionId: string, agent: SessionAgentId, home: string): string | null => transcriptFiles(sessionId, agent, home)[0] ?? null;

/** The session's file, and its copies in other folders of the same home. */
function transcriptFiles(sessionId: string, agent: SessionAgentId, home: string): string[] {
  if (!/^[\w-]{8,80}$/.test(sessionId)) return [];
  if (agent === "codex") return sessionFiles("codex", home).files.filter((f) => path.basename(f, ".jsonl").endsWith(`-${sessionId}`));
  if (agent === "antigravity") {
    const f = path.join(home, "antigravity", "brain", sessionId, ".system_generated", "logs", "transcript.jsonl");
    return fs.existsSync(f) ? [f] : [];
  }
  const projects = path.join(home, "projects");
  try {
    return fs.readdirSync(projects).map((d) => path.join(projects, d, `${sessionId}.jsonl`)).filter((f) => fs.existsSync(f));
  } catch {
    return [];
  }
}

/** The file of a Claude Code subagent (agent-<id>): below <project>/<session>/subagents, in any folder. */
function subagentFile(id: string, agent: SessionAgentId, home: string): string | null {
  if (agent !== "claude" || !/^agent-[\w-]{1,80}$/.test(id)) return null;
  const folders = (dir: string): string[] => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
    } catch {
      return [];
    }
  };
  const find = (dir: string, depth: number): string | null => {
    const file = path.join(dir, `${id}.jsonl`);
    if (fs.existsSync(file)) return file;
    if (depth < 4) for (const sub of folders(dir)) { const found = find(sub, depth + 1); if (found) return found; }
    return null;
  };
  for (const project of folders(path.join(home, "projects"))) {
    for (const session of folders(project)) { const found = find(path.join(session, "subagents"), 0); if (found) return found; }
  }
  return null;
}

/** Whose session or subagent this is, or null when neither Claude Code nor Codex has it. */
export function sessionToolOf(id: string): "claude" | "codex" | null {
  const scoped = workspaceSessionMode();
  return (["claude", "codex"] as const).find((tool) => sessionHomes(tool, scoped).some((home) => transcriptFile(id, tool, home) ?? subagentFile(id, tool, home))) ?? null;
}

/** Whether the session's folder is there is not a property of its transcript: it is looked at on every request. */
async function withFolder(data: ScriptResult, transcripts: string[]): Promise<ScriptResult> {
  const d = data as { cwd?: unknown; cwdExists?: unknown } | null;
  // Without a folder of its own a reader names the transcript's, which is not one to resume in.
  if (!d || typeof d.cwd !== "string" || typeof d.cwdExists !== "boolean" || transcripts.some((f) => path.dirname(f) === d.cwd)) return data;
  return { ...d, cwdExists: (await folderThere(d.cwd)) ?? d.cwdExists };
}

/** The reader's --detail output for one session, cached by the transcript's size and mtime (`cwdExists` is not). */
export async function sessionDetail(sessionId: string, args: string[], agent: SessionAgentId = "claude"): Promise<ScriptResult> {
  const workspaceScoped = workspaceSessionMode();
  const homes = sessionHomes(agent, workspaceScoped);
  // The first root that holds the transcript; none: the primary one answers (and says not found).
  let home = homes[0];
  let stamp = "";
  let newest = -1;
  let transcripts: string[] = [];
  const tree = args.includes("--tree");
  for (const candidate of homes) {
    const files = transcriptFiles(sessionId, agent, candidate);
    const sub = tree && !files.length ? subagentFile(sessionId, agent, candidate) : null;
    if (sub) files.push(sub);
    if (!files.length) continue;
    try {
      const stats = files.map((f) => fs.statSync(f));
      const time = Math.max(...stats.map((s) => s.mtimeMs));
      // The list over all agents shows the copy that was written last, so that one opens.
      if (time <= newest) continue;
      newest = time;
      home = candidate;
      transcripts = files;
      stamp = [args.join(" "), ...stats.flatMap((s) => [s.size, s.mtimeMs])].join("|");
    } catch {
      /* gone between the lookup and the stat: read it the slow way */
      home = candidate;
      stamp = "";
    }
    if (!tree) break;
  }
  const key = JSON.stringify([agent, workspaceScoped, home, sessionId]);
  const hit = stamp ? detailCache.get(key) : undefined;
  if (hit && hit.stamp === stamp) return withFolder(hit.data, transcripts);
  // A slow one is read on beside the answer, so what it finds is kept in there.
  const data = await unlessSlow(JSON.stringify(["detail", key, args]), async () => {
    let read = await runSessionsScript(args, SCRIPT_TIMEOUT_MS, agent, home, workspaceScoped);
    if (homes.length > 1 && read && typeof read === "object" && !Array.isArray(read)) read = { ...read, root: home };
    if (stamp) {
      detailCache.delete(key);
      detailCache.set(key, { stamp, data: read });
      while (detailCache.size > DETAIL_KEEP) detailCache.delete(detailCache.keys().next().value as string);
    }
    return read;
  });
  return withFolder(data, transcripts);
}

// ---- Which agents have sessions (the page's tabs) ----

/** The agents with at least one transcript on this machine, with how many
 *  (files, before the readers hide empty and subagent ones). Claude Code's tab
 *  stays when no agent has any, so the page has something to say. Counting is
 *  a directory listing; no transcript is opened. */
export function sessionAgentTabs(): SessionAgentTab[] {
  const workspaceScoped = workspaceSessionMode();
  const tabs = SESSION_AGENTS.map((a) => ({ id: a.id, label: a.label, count: sessionHomes(a.id, workspaceScoped).reduce((n, home) => n + sessionFiles(a.id, home).files.length, 0) })).filter((t) => t.count > 0);
  return tabs.length ? tabs : [{ id: "claude", label: SESSION_AGENTS[0].label, count: 0 }];
}

/** Harnesses with a home on this machine whose transcripts cannot be listed. sessionAgentTabs() counts such a home as no files, which would read as an empty week. */
export function unreadableAgents(): SessionAgentId[] {
  const scoped = workspaceSessionMode();
  return SESSION_AGENTS.filter((a) => sessionHomes(a.id, scoped).some((home) => homeUnreadable(home, TRANSCRIPT_DIR[a.id]))).map((a) => a.id);
}

export interface SessionTrackingFields {
  /** Tasks that list this session. */
  tasks: SessionRef[];
  /** Session logs that record it (id = mission slug;
   *  detail = log folder; path = the folder, content-relative). */
  missions: SessionRef[];
  dismissed: boolean;
  /** A task, a mission log, a scheduled job or a dismissal accounts for it. */
  tracked: boolean;
}

/** Add tracking fields to session rows (a list or one detail object). Reads
 *  the task files and mission logs each call; both are small. */
export function withTracking(data: ScriptResult): ScriptResult {
  const t = sessionTracking();
  const attach = (row: unknown) => {
    if (!row || typeof row !== "object") return row;
    const r = row as { sessionId?: unknown; job?: unknown };
    const id = String(r.sessionId ?? "");
    const tasks = t.tasks.get(id) ?? [];
    const missions = t.missions.get(id) ?? [];
    const dismissed = t.dismissed.has(id);
    const fields: SessionTrackingFields = { tasks, missions, dismissed, tracked: !!r.job || dismissed || tasks.length > 0 || missions.length > 0 };
    return { ...row, ...fields };
  };
  return Array.isArray(data) ? data.map(attach) : attach(data);
}

export interface UntrackedSession {
  sessionId: string;
  label?: string;
  cwd?: string;
  mtime?: string;
}

/** The sessions that the owner started in the last UNTRACKED_DAYS days and that nothing
 *  accounts for. An agent's belongs to the one that started it. timeoutMs is short for the Overview, which must not wait on
 *  the reader. */
export async function untrackedSessions(timeoutMs = SCRIPT_TIMEOUT_MS): Promise<UntrackedSession[]> {
  const rows = withTracking(await cachedSessionList(["--since", `${UNTRACKED_DAYS}d`, "--limit", "200", "--by", "me"], timeoutMs));
  if (!Array.isArray(rows)) return [];
  return (rows as (UntrackedSession & SessionTrackingFields)[])
    .filter((r) => !r.tracked)
    .map(({ sessionId, label, cwd, mtime }) => ({ sessionId, label, cwd, mtime }));
}

// ---- Which harness a session belongs to, and where to resume it (a task lists session ids only) ----

/** The agent whose transcript folder holds this session id, or null when none does
 *  (the transcript was removed or the id is not one an agent made). A directory
 *  lookup per agent; no transcript is opened. */
export function sessionAgentOf(sessionId: string): SessionAgentId | null {
  const scoped = workspaceSessionMode();
  for (const a of SESSION_AGENTS) {
    for (const home of sessionHomes(a.id, scoped)) {
      if (transcriptFile(sessionId, a.id, home)) return a.id;
    }
  }
  return null;
}

/** What a task's session needs for a resume command: its agent, and the folder the reader found for it
 *  (the same `cwd` and `cwdExists` the Sessions page has, because it is the same reader's
 *  --detail answer, reused until the transcript changes). Null when no agent has the transcript. A reader
 *  that fails leaves the folder out: the command is then copied without a `cd`. */
export async function sessionResumeInfo(sessionId: string): Promise<{ agent: SessionAgentId; cwd?: string; cwdExists?: boolean } | null> {
  const agent = sessionAgentOf(sessionId);
  if (!agent) return null;
  try {
    const d = (await sessionDetail(sessionId, ["--detail", sessionId], agent)) as { cwd?: unknown; cwdExists?: unknown } | null;
    return {
      agent,
      ...(typeof d?.cwd === "string" && d.cwd ? { cwd: d.cwd } : {}),
      ...(typeof d?.cwdExists === "boolean" ? { cwdExists: d.cwdExists } : {}),
    };
  } catch {
    return { agent };
  }
}
