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
import { readMachineRegistry } from "@dodd/core-lib/project-identity";
import { loadWorkspaceConfig } from "@dodd/jobs";
import type { SessionRef } from "@dodd/tasks";
import { AGY_SESSIONS_SCRIPT, CODEX_SESSIONS_SCRIPT, HOME_SCRIPT, SESSIONS_SCRIPT, WORKSPACE_ROOT } from "@/lib/config";
import { SESSION_AGENTS, type SessionAgentId, type SessionAgentTab } from "@/lib/session-agents";
import { runsBySessionId } from "@/lib/jobs";
import { sessionTracking } from "@/lib/data/tasks";
import { isStaging } from "@/lib/staging";
import { furtherHomes, homeUnreadable, NONE_FURTHER, nothing, sameDir, sessionFiles, TRANSCRIPT_DIR, usedHomes, type FurtherHomes, type HomeRead } from "@/lib/data/session-homes";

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
  try {
    return usedHomes(agent, listedHomes(agent, primary, workspaceScoped).listed);
  } catch {
    return [];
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
  /** A variable such as CLAUDE_CONFIG_DIR puts the default home at another place than the tool's own. */
  moved: boolean;
}

/** `workspace`: the homes are the workspace's own. `unread`: the private file cannot be read, so further homes are not known. */
export function allAgentHomes(): { agents: AgentHomes[]; workspace: string | null; unread: boolean } {
  const scoped = workspaceSessionMode();
  let unread = false;
  const agents = SESSION_AGENTS.map(({ id: agent }) => {
    const primary = sessionHome(agent, scoped);
    let further = NONE_FURTHER;
    try {
      further = listedHomes(agent, primary, scoped);
    } catch {
      unread = true;
    }
    return { agent, homes: [primary, ...further.listed], moved: !scoped && !sameDir(primary, standardHome(agent)), skipped: further.skipped };
  });
  return { agents, workspace: scoped ? WORKSPACE_ROOT : null, unread };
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
      reject(new Error(`session reader timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    // First: a process that could not start for want of handles has no stdout, and the next line throws.
    child.on("error", (err) => { clearTimeout(timer); gone?.(); reject(err); });
    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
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
    .then((data) => data as HomeRead, () => nothing("unreadable"));
  homeReads.set(key, read);
  return read;
}

/** Attach the run-state row of a scheduled run, joined on claude's session id,
 *  so a job session shows what it cost and which calls were blocked. Best
 *  effort: a cold run-state store leaves the rows as the script returned them. */
export function withRuns(data: ScriptResult): ScriptResult {
  let runs: ReturnType<typeof runsBySessionId>;
  try {
    runs = runsBySessionId();
  } catch {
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

/** The fast list (no --filter / --detail), cached for 30 s per agent and argument set.
 *  Only Claude Code sessions can be scheduled runs. */
export async function cachedSessionList(args: string[], timeoutMs = SCRIPT_TIMEOUT_MS, agent: SessionAgentId = "claude"): Promise<ScriptResult> {
  const workspaceScoped = workspaceSessionMode();
  const homes = sessionHomes(agent, workspaceScoped);
  const key = JSON.stringify([agent, workspaceScoped, homes.length === 1 ? homes[0] : homes, args]);
  const hit = fastCache.get(key);
  if (hit && Date.now() - hit.at < FAST_CACHE_MS) return hit.data;
  let raw: ScriptResult;
  if (homes.length === 1) {
    raw = await runSessionsScript(args, timeoutMs, agent, homes[0], workspaceScoped);
  } else {
    // One reader per root. A root that fails is left out unless every root fails.
    const settled = await Promise.allSettled(homes.map((home) => runSessionsScript(args, timeoutMs, agent, home, workspaceScoped)));
    const ok = settled.flatMap((r, i) => (r.status === "fulfilled" ? [{ home: homes[i], rows: r.value }] : []));
    if (!ok.length) throw (settled[0] as PromiseRejectedResult).reason;
    raw = mergeLists(ok, args);
  }
  const data = agent === "claude" ? withRuns(raw) : raw;
  fastCache.set(key, { at: Date.now(), data });
  return data;
}

// ---- One session's detail, reused until its transcript changes ----
//
// The deep read of a long transcript takes ~0.7 s (a child process streaming
// tens of MB). Opening the same session again, or switching back to it, now
// costs nothing while the file's size and mtime are unchanged. A live session
// keeps changing, so it is simply read again.

const DETAIL_KEEP = 8;
const detailCache = new Map<string, { stamp: string; data: ScriptResult }>();

function transcriptFile(sessionId: string, agent: SessionAgentId, home: string): string | null {
  if (!/^[\w-]{8,80}$/.test(sessionId)) return null;
  if (agent === "codex") return sessionFiles("codex", home).files.find((f) => path.basename(f, ".jsonl").endsWith(`-${sessionId}`)) ?? null;
  if (agent === "antigravity") {
    const f = path.join(home, "antigravity", "brain", sessionId, ".system_generated", "logs", "transcript.jsonl");
    return fs.existsSync(f) ? f : null;
  }
  const projects = path.join(home, "projects");
  let dirs: string[];
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return null;
  }
  for (const d of dirs) {
    const f = path.join(projects, d, `${sessionId}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** The reader's --detail output for one session, cached by the transcript's size and mtime. */
export async function sessionDetail(sessionId: string, args: string[], agent: SessionAgentId = "claude"): Promise<ScriptResult> {
  const workspaceScoped = workspaceSessionMode();
  const homes = sessionHomes(agent, workspaceScoped);
  // The first root that holds the transcript; none: the primary one answers (and says not found).
  let home = homes[0];
  let file: string | null = null;
  for (const candidate of homes) {
    file = transcriptFile(sessionId, agent, candidate);
    if (file) { home = candidate; break; }
  }
  let stamp = "";
  if (file) {
    try {
      const st = fs.statSync(file);
      stamp = `${args.join(" ")}|${st.size}|${st.mtimeMs}`;
    } catch {
      /* gone between the lookup and the stat: read it the slow way */
    }
  }
  const key = JSON.stringify([agent, workspaceScoped, home, sessionId]);
  const hit = stamp ? detailCache.get(key) : undefined;
  if (hit && hit.stamp === stamp) return hit.data;
  let data = await runSessionsScript(args, SCRIPT_TIMEOUT_MS, agent, home, workspaceScoped);
  if (homes.length > 1 && data && typeof data === "object" && !Array.isArray(data)) data = { ...data, root: home };
  if (stamp) {
    detailCache.delete(key);
    detailCache.set(key, { stamp, data });
    while (detailCache.size > DETAIL_KEEP) detailCache.delete(detailCache.keys().next().value as string);
  }
  return data;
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

/** Interactive sessions from the last UNTRACKED_DAYS days that nothing
 *  accounts for. timeoutMs is short for the Overview, which must not wait on
 *  the reader. */
export async function untrackedSessions(timeoutMs = SCRIPT_TIMEOUT_MS): Promise<UntrackedSession[]> {
  const rows = withTracking(await cachedSessionList(["--since", `${UNTRACKED_DAYS}d`, "--limit", "200"], timeoutMs));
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
 *  (the same `cwd` and `cwdExists` the Sessions page gives CopyResume, because it is the same reader's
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
