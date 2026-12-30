// Spawn claude -p, capture stdout/stderr to a per-run log, enforce the job's
// timeout, and interpret the --output-format json result. No run-state here —
// services/jobs' executeJob() calls startRun/finishRun around this and serializes
// via the lockfile.

import type { ChildProcess } from "node:child_process";
import { childEnv, type ChildEnv, type Needs, programOf, spawn, spawnSync, WITHHELD } from "@dodd/core-lib/child-process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as delay } from "node:timers/promises";
import { onOneLine } from "@dodd/core-lib/linear-text";
import { trackWindowsTree } from "@dodd/core-lib/windows-process-tree";
import type { JobConfig } from "@dodd/job-config";
import { buildClaudeInvocation, type RunContext } from "./build-args.ts";
import { spawnWindowsJob } from "./windows-job.ts";

export interface SpawnResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled?: boolean;
  cleanupError?: string;
  cleanupWarning?: string;
  spawnError?: string;
  /** The log could not be written: a note on the run, not its outcome. */
  logWarning?: string;
  logPath: string;
}

export interface RunResult {
  status: "success" | "failed";
  exitCode: number | null;
  durationMs: number;
  logPath: string;
  timedOut: boolean;
  isError: boolean | null; // from claude's --output-format json is_error
  tokensEstimate: number | null; // usage.input_tokens + output_tokens
  costUsd: number | null; // total_cost_usd
  // Tools claude tried but was denied (tool_name of each permission_denials entry).
  // CRITICAL: a denial does NOT set is_error — claude is told "denied", adapts, and
  // finishes (is_error:false, exit 0). So a scoped job whose Edit()/MCP write is
  // denied looks like SUCCESS while producing nothing. `degraded` surfaces that so
  // the scheduler can warn/alert; it does not by itself flip status.
  permissionDenials: string[];
  /** Claude's session id (its transcript under ~/.claude/projects); null for node runs or an unparsed envelope. */
  sessionId?: string | null;
  degraded: boolean;
  warning?: string; // human note, also available on a successful run
  error?: string; // failure reason (set only when status === 'failed')
  /** The run was cancelled (the scheduler stopping); set with or without a cleanup error. */
  cancelled?: boolean;
  /** The process tree could not be verified ended; also the `error` when set. */
  cleanupError?: string;
  outputText?: string;
}

export interface ClaudeJsonResult {
  isError: boolean | null;
  tokensEstimate: number | null;
  costUsd: number | null;
  denials: string[]; // tool_name of each permission_denials entry
  sessionId: string | null;
  // Did stdout parse as the expected --output-format json envelope? When false on
  // an exit-0 run, the denial/token signal is INVISIBLE (see interpretSpawnResult):
  // a job could have been denied or produced nothing and still look clean. We treat
  // that as degraded rather than trusting a silent success.
  parsed: boolean;
  finalText?: string;
}

/** Pure parse of claude's --output-format json result object. Safe on non-JSON. */
export function parseClaudeJson(stdout: string): ClaudeJsonResult {
  try {
    const j = JSON.parse(stdout) as {
      is_error?: boolean;
      total_cost_usd?: number;
      usage?: { input_tokens?: number; output_tokens?: number };
      permission_denials?: { tool_name?: string }[];
      session_id?: string;
    };
    // A bare JSON scalar (number/string/null) parses but is not the result
    // envelope — treat only a real object as a successful parse.
    if (j === null || typeof j !== "object" || Array.isArray(j)) {
      return { isError: null, tokensEstimate: null, costUsd: null, denials: [], sessionId: null, parsed: false };
    }
    return {
      isError: typeof j.is_error === "boolean" ? j.is_error : null,
      tokensEstimate: j.usage ? (j.usage.input_tokens ?? 0) + (j.usage.output_tokens ?? 0) : null,
      costUsd: typeof j.total_cost_usd === "number" ? j.total_cost_usd : null,
      denials: Array.isArray(j.permission_denials)
        ? j.permission_denials.map((d) => String(d?.tool_name ?? "?"))
        : [],
      sessionId: typeof j.session_id === "string" ? j.session_id : null,
      parsed: true,
      finalText: typeof (j as { result?: unknown }).result === "string" ? (j as { result: string }).result : undefined,
    };
  } catch {
    return { isError: null, tokensEstimate: null, costUsd: null, denials: [], sessionId: null, parsed: false };
  }
}

export interface SpawnOptions {
  cwd?: string;
  timeoutMs?: number;
  logPath?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  /** Which program it is, when `bin` does not say it ("claude", "codex"). */
  program?: string;
  /** Names of variables the program needs besides its own, and names that belong to others (docs/jobs.md, "What a job gets from the environment"). */
  needs?: string[] | Needs;
  secret?: string[];
  /** The job chose the program itself, so what it starts in turn finds its programs as without Dodd. */
  foreign?: boolean;
  /** Written to the log above the output. */
  note?: string;
  /** Gets the number of the started process on macOS and Linux, where it leads a group of its own and outlives this process. */
  onSpawn?: (pid: number) => void;
}

const namesIn = (list: string | undefined) => (list ?? "").split(",").filter(Boolean);

/** What the log says about the names that were kept back: a job that misses one must not have to guess. */
function withheldNote({ removed, opened, why }: ChildEnv, needs: string[], refused: string[] = []): string {
  const atStart = namesIn(process.env[WITHHELD]);
  const wanted = new Set(needs.map((n) => n.toUpperCase()));
  const restart = atStart.filter((n) => wanted.has(n.toUpperCase()));
  const all = [...new Set([...removed, ...atStart])].filter((n) => !restart.includes(n)).sort();
  return [
    opened.length ? `Handed to this job although nothing was found that names them, because ${why.join("; ")}: ${opened.join(", ")}.` : "",
    all.length ? `Not handed to this job, because it does not name them: ${all.join(", ")}. If it needs one, add the name to requires.secrets in the module's dodd.module.yaml, or to jobs.<job>.secrets in dodd.config.yaml.` : "",
    refused.length ? `Not handed to this job, although jobs.<job>.secrets in dodd.config.yaml lists it: ${refused.join(", ")}. Names of this kind are for Dodd itself; take it out of the list.` : "",
    restart.length ? `This job names it, but Dodd started without it: ${restart.join(", ")}. Close Dodd and start it again to hand it over.` : "",
  ].filter(Boolean).join("\n");
}

/** Writes a run's log, for its owner only: it holds all that the job printed. Returns what went wrong and never throws: a job that
 *  did its work must not count as failed, and run again, because the disk is full. */
export function writeRunLog(logPath: string, text: string): string | undefined {
  try {
    mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 });
    writeFileSync(logPath, text, { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return `the run's log could not be written${code ? ` (${code})` : ""}`;
  }
}

function writeLog({ logPath, note }: SpawnOptions, bin: string, args: string[], out: string, err: string): Pick<SpawnResult, "logPath" | "logWarning"> {
  if (!logPath) return { logPath: "" };
  const cmd = `$ ${bin} ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}\n\n`;
  return { logPath, logWarning: writeRunLog(logPath, `${cmd}${note ? `${note}\n\n` : ""}--- stdout ---\n${out}\n--- stderr ---\n${err}\n`) };
}

function signalGroup(pid: number, signal: 0 | "SIGKILL"): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

function groupAlive(pid: number): boolean {
  if (!signalGroup(pid, 0)) return false;
  // Orphans may be zombies until init reaps them (especially in containers).
  // They still answer kill(0), but cannot run or hold any handles.
  const snapshot = spawnSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8", timeout: 1000 });
  if (snapshot.status !== 0) return signalGroup(pid, 0);
  return snapshot.stdout.trim().split("\n").some((line) => {
    const [pgid, state] = line.trim().split(/\s+/);
    return Number(pgid) === pid && !state?.startsWith("Z");
  });
}

let windowsJobUnavailable = false;
/** The reason of a run the scheduler cancelled cleanly while stopping (no cleanup or spawn error). */
export const CANCELLED_AT_SHUTDOWN = "cancelled during scheduler shutdown";
const unverifiedCleanup = "could not verify Windows job process tree cleanup";
const guardianStopGraceMs = 250;
/** After the job's group was killed, its output has this long to end before the runner lets go of it. */
const leftGroupGraceMs = 1000;
/** Of each stream at most this many characters are kept. Beyond it the middle goes, never the end, where Codex prints its report.
 *  Without a limit a job that prints without end outgrows what one string can hold, and that error ends the whole scheduler. */
const MAX_OUTPUT = 32_000_000;

/** Low-level: spawn any binary, capture output, enforce timeout and cancellation. */
export async function spawnCapture(bin: string, args: string[], options: SpawnOptions = {}): Promise<SpawnResult> {
  const t0 = Date.now();
  const windows = process.platform === "win32";
  const made = childEnv({
    env: options.env, program: options.program ?? programOf(bin), needs: options.needs, secret: options.secret, cwd: options.cwd, foreign: options.foreign, inherited: process.env,
  });
  const { env } = made;
  delete env[WITHHELD];
  const opts = { ...options, note: Array.isArray(options.needs) ? withheldNote(made, options.needs) : withheldNote(made, options.needs?.names ?? [], options.needs?.refused) };
  if (windows && !windowsJobUnavailable && !opts.signal?.aborted) {
    const guardian = spawnWindowsJob(bin, args, opts.cwd, env);
    const result = await capture(guardian, "job-object", bin, args, opts, t0);
    if ((!result || result.spawnError) && !windowsJobUnavailable) {
      windowsJobUnavailable = true;
      console.warn("[jobs] Windows Job Object setup failed. Using direct job launches for this runner process.");
    }
    if (result) return result;
  }
  if (opts.signal?.aborted) {
    return { exitCode: null, stdout: "", stderr: "", durationMs: Date.now() - t0, timedOut: false, cancelled: true,
      ...writeLog(opts, bin, args, "", "") };
  }

  // Unattended jobs need EOF on stdin. Leaving the pipe open makes Claude wait
  // for input before proceeding.
  const beforeSpawn = Date.now();
  const child = spawn(bin, args, {
    cwd: opts.cwd, env, detached: !windows, windowsHide: windows, stdio: ["ignore", "pipe", "pipe"],
  });
  if (!windows && child.pid) opts.onSpawn?.(child.pid);
  const tree = windows ? trackWindowsTree(child, beforeSpawn) : undefined;
  return (await capture(child, windows ? "windows-direct" : "posix", bin, args, opts, t0, tree))!;
}

function capture(
  child: ChildProcess, mode: "job-object" | "windows-direct" | "posix",
  bin: string, args: string[], opts: SpawnOptions, t0: number, tree?: ReturnType<typeof trackWindowsTree>,
): Promise<SpawnResult | null> {
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder("utf8");
    let out = "";
    let err = "";
    let cut = false;
    const kept = (text: string, more: string) => {
      text += more;
      if (text.length <= MAX_OUTPUT) return text;
      cut = true;
      return `${text.slice(0, MAX_OUTPUT / 2)}\n[output cut]\n${text.slice(-MAX_OUTPUT / 4)}`;
    };
    let timedOut = false;
    let cancelled = false;
    let authorized = mode !== "job-object";
    let started = authorized;
    let commandSpawnFailed = false;
    let closed = false;
    let finishing = false;
    let cleanup: Promise<void> | undefined;
    let cleanupError: string | undefined;
    let cleanupWarning: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let guardianStopTimer: ReturnType<typeof setTimeout> | undefined;
    function armTimeout() {
      if (!timedOut && !cancelled && opts.timeoutMs && opts.timeoutMs > 0) {
        timer = setTimeout(() => terminate("timeout"), opts.timeoutMs);
      }
    }
    function terminate(reason: "timeout" | "cancelled"): void {
      if (timedOut || cancelled) return;
      timedOut = reason === "timeout";
      cancelled = reason === "cancelled";
      if (mode === "job-object") {
        if (authorized) {
          child.stdin?.end();
          guardianStopTimer = setTimeout(forceGuardianStop, guardianStopGraceMs);
        } else abandonSetup();
      }
      else if (tree) {
        cleanup = tree.stop().then(async (verified) => {
          if (!verified) cleanupError = unverifiedCleanup;
          if (!closed) await delay(100);
          if (!closed) {
            cleanupError = unverifiedCleanup;
            child.stdout?.destroy();
            child.stderr?.destroy();
            child.unref();
            void finish(child.exitCode);
          }
        });
      } else if (child.pid) {
        try {
          signalGroup(child.pid, "SIGKILL");
        } catch (error) {
          err += `\n[process group signal error] ${(error as Error).message}`;
        }
        // A process that left the group (setsid, a shared ssh connection) lives on, and as long as it holds the output
        // 'close' never comes. The run ends without it, or no other job would ever start.
        guardianStopTimer = setTimeout(() => {
          if (closed) return;
          cleanupError = `${timedOut ? "timed out; " : ""}a process that the job started left its group and may still run`;
          child.stdout?.destroy();
          child.stderr?.destroy();
        }, leftGroupGraceMs);
      }
    }
    function forceGuardianStop(): void {
      // An unresponsive guardian may never read EOF. Closing its last Job
      // Object handle on exit kills every process assigned to the job.
      const finishGuardian = () => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        void finish(child.exitCode);
      };
      if (child.exitCode !== null || child.signalCode !== null) {
        finishGuardian();
        return;
      }
      if (!started) cleanupError = unverifiedCleanup;
      try {
        if (child.kill()) {
          child.once("exit", finishGuardian);
          return;
        }
      } catch { /* Report unavailable cleanup below. */ }
      cleanupError = unverifiedCleanup;
      child.unref();
      finishGuardian();
    }
    const cancel = () => terminate("cancelled");
    // During process.exit() timers and promise continuations will never run.
    // Signal the group while we still own it; the Windows guardian also sees EOF.
    const onExit = () => {
      if (tree) {
        try { child.kill(); } catch { /* Only the direct handle is available here. */ }
      } else cancel();
    };
    process.once("exit", onExit);
    if (started) armTimeout();
    else timer = setTimeout(abandonSetup, 30_000);
    function abandonSetup(): void {
      // No acknowledgement was sent, so a stuck helper cannot start the job.
      try { child.kill(); } catch { /* No root was authorized. */ }
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      void finish(null);
    }
    async function finish(exitCode: number | null): Promise<void> {
      if (finishing) return;
      finishing = true;
      try {
        if (!authorized && !cancelled) {
          resolve(null); // Setup failed before the helper was allowed to start a root.
          return;
        }
        if (mode === "posix" && child.pid) {
          // 'close' alone is insufficient: a descendant can close its stdio and
          // keep running. Keep the deadline and cancellation armed until verified.
          while (groupAlive(child.pid)) await delay(25);
        }
        if (tree) {
          // Descendants can outlive the root and close their inherited streams.
          while (!cleanup) {
            const alive = await tree.alive();
            if (alive === undefined && !cleanup) cleanupWarning = unverifiedCleanup;
            if (!alive) break;
            await delay(100);
          }
          await cleanup;
        }
        const spawnError = authorized && !started && !commandSpawnFailed && !timedOut && !cancelled
          ? "Windows Job Object helper failed before confirming process assignment"
          : undefined;
        out += decoder.end();
        if (cut) err += `\n[output cut] the job printed more than ${MAX_OUTPUT / 1e6} million characters; the middle is left out\n`;
        if (cleanupError) err += `\n[cleanup error] ${cleanupError}\n`;
        if (cleanupWarning) err += `\n[cleanup warning] ${cleanupWarning}\n`;
        if (spawnError) err += `\n[spawn error] ${spawnError}\n`;
        resolve({ exitCode: started && child.pid ? exitCode : null, stdout: out, stderr: err, durationMs: Date.now() - t0,
          timedOut, cancelled, cleanupError, cleanupWarning, spawnError, ...writeLog(opts, bin, args, out, err) });
      } catch (error) {
        reject(error);
      } finally {
        clearTimeout(timer);
        clearTimeout(guardianStopTimer);
        opts.signal?.removeEventListener("abort", cancel);
        process.removeListener("exit", onExit);
      }
    }
    child.stdout?.on("data", (d: Buffer) => {
      if (!authorized && !finishing && !cancelled && d[0] === 1) {
        authorized = true;
        clearTimeout(timer);
        armTimeout();
        child.stdin?.write("1");
        d = d.subarray(1);
      }
      if (authorized && !started && d[0] === 2) {
        started = true;
        d = d.subarray(1);
      } else if (authorized && !started && d[0] === 3) {
        commandSpawnFailed = true;
      }
      if (started) out = kept(out, decoder.write(d));
    });
    child.stderr?.setEncoding("utf8").on("data", (d: string) => (err = kept(err, d)));
    child.on("error", (e) => {
      err += `\n[spawn error] ${e.message}`;
    });
    child.once("close", (code) => {
      closed = true;
      void finish(code);
    });
    opts.signal?.addEventListener("abort", cancel, { once: true });
    if (opts.signal?.aborted) cancel();
  });
}

export function interpretSpawnResult(res: SpawnResult, harness: "claude-code" | "codex" = "claude-code"): RunResult {
  const p = parseClaudeJson(res.stdout);
  if (harness === "codex") {
    const events = res.stdout.split(/\r?\n/).flatMap((line) => {
      try {
        return [JSON.parse(line) as { type?: string; item?: { type?: string; text?: string }; usage?: { input_tokens?: number; output_tokens?: number } }];
      } catch {
        return [];
      }
    });
    const message = [...events].reverse().find((event) => event.type === "item.completed" && event.item?.type === "agent_message");
    const turn = [...events].reverse().find((event) => event.type === "turn.completed");
    p.finalText = message?.item?.text;
    p.parsed = Boolean(turn);
    p.isError = events.some((event) => event.type === "turn.failed" || event.type === "error");
    p.tokensEstimate = turn?.usage ? (turn.usage.input_tokens ?? 0) + (turn.usage.output_tokens ?? 0) : null;
    if (onOneLine(res.stderr, "exec_command failed:", "Rejected(")) p.denials.push("exec_command");
  }
  const ok = !res.timedOut && !res.cancelled && !res.cleanupError && !res.spawnError && res.exitCode === 0 && p.isError !== true;
  // An exit-0 run whose stdout did NOT parse as the json envelope is degraded:
  // we never saw the denial/usage signal, so we cannot vouch for a clean success.
  // (A non-zero exit is already "failed" below, so this only flags the silent case.)
  const unparsedSuccess = ok && !p.parsed;
  const degraded = p.denials.length > 0 || unparsedSuccess;
  const warning = !degraded
    ? undefined
    : p.denials.length > 0
      ? `completed with ${p.denials.length} permission denial(s): ${[...new Set(p.denials)].join(", ")} — output may be incomplete`
      : `exit 0 but stdout was not parseable --output-format json — denial/usage signal unavailable; verify output`;
  return {
    status: ok ? "success" : "failed",
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    logPath: res.logPath,
    timedOut: res.timedOut,
    isError: p.isError,
    tokensEstimate: p.tokensEstimate,
    costUsd: p.costUsd,
    permissionDenials: p.denials,
    sessionId: p.sessionId,
    degraded,
    warning: [warning, res.cleanupWarning, res.logWarning].filter(Boolean).join("\n") || undefined,
    cancelled: res.cancelled === true,
    cleanupError: res.cleanupError,
    error: res.cleanupError ?? res.spawnError ?? (ok
      ? undefined
      : res.cancelled ? CANCELLED_AT_SHUTDOWN
      : res.timedOut
        ? "timed out"
        : p.isError === true
          ? "claude reported is_error"
          : `exit ${res.exitCode}`),
    outputText: p.finalText,
  };
}

export interface RunJobOptions {
  /** Where captured stdout+stderr is written. */
  logPath: string;
  /** Environment for a spawned node job (defaults to process.env). Claude jobs ignore it. */
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  /** Names of variables the job needs, and names that other modules declare. */
  needs?: string[] | Needs;
  secret?: string[];
  onSpawn?: SpawnOptions["onSpawn"];
}

/** Build the invocation for a claude job, spawn it, and interpret the result. */
export async function runClaudeJob(cfg: JobConfig, ctx: RunContext, opts: RunJobOptions): Promise<RunResult> {
  const inv = buildClaudeInvocation(cfg, ctx);
  const harness = (cfg as JobConfig & { agentHarness?: string }).agentHarness === "codex" ? "codex" : "claude-code";
  const res = await spawnCapture(inv.bin, inv.args, {
    cwd: inv.cwd,
    // An unattended run has nobody to answer the dodd plugin's end-of-session
    // reminder (docs/lessons.md), so its Stop hook stays quiet; lessons still apply.
    // Nobody reads model advice either (docs/lessons.md, "The model advisor").
    env: { ...process.env, DODD_LESSONS_STOP: "0", DODD_LESSONS_SELFCHECK: "0", DODD_MODEL_ADVICE: "0" },
    timeoutMs: inv.timeoutMs,
    logPath: opts.logPath,
    signal: opts.signal,
    program: harness === "codex" ? "codex" : "claude",
    needs: opts.needs,
    secret: opts.secret,
    onSpawn: opts.onSpawn,
  });
  return interpretSpawnResult(res, harness);
}
