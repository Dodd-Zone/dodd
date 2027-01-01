// Execute one job and record it to run-state. Dispatches by runner type:
// claude -> claude -p (runClaudeJob), node -> the exec command (runNodeJob).
// The runner is injectable so tests can exercise the record path — including the
// degraded carry-forward — without spending a token or hitting MCP.
//
// Serialization: acquire the global lock FIRST. If it's held, return null (busy)
// and nothing runs — the scheduler serializes, this is the cross-process backstop.
// The refusal leaves one distinct record (RUN_LOCK_BUSY: outcome "refused", once per
// scheduled slot) that failure streaks and the sweep ignore, so the slot is still retried.

import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { writeFileAtomic } from "@dodd/core-lib";
import { maskSecrets } from "@dodd/core-lib/mask-secrets";
import { andNames, moduleNeeds, reserved, WITHHELD, type Needs } from "@dodd/core-lib/child-process";
import { loadWorkspaceConfig, MODULE_MANIFEST_FILE, type JobConfig } from "@dodd/job-config";
import { INTERRUPTED_CLEANUP_NOT_VERIFIED, INTERRUPTED_SCHEDULED_RUN, type RunStore, type Trigger } from "@dodd/run-state";
import {
  CANCELLED_AT_SHUTDOWN,
  runClaudeJob,
  acquireLock,
  releaseLock,
  noteChild,
  writeRunLog,
  type RunContext,
  type RunResult,
  type RunJobOptions,
} from "@dodd/claude-runner";
import { runNodeJob } from "./run-node.ts";
import { moduleConfigFor, renderPrompt, type RenderContext } from "./render.ts";
import { resolveCapabilities } from "./capabilities.ts";
import { answersForPrompt, listDecisions, markDelivered } from "@dodd/tasks";

export type JobRunner = (cfg: JobConfig, ctx: RunContext, opts: RunJobOptions) => Promise<RunResult>;

function saveCodexReport(cfg: JobConfig, result: RunResult, workspaceRoot: string, date: string): string | null {
  const harness = (cfg as JobConfig & { agentHarness?: string }).agentHarness;
  if (harness !== "codex") return null;
  if (result.degraded || !result.outputText || !cfg.output) throw new Error("Codex did not return a completed report.");
  const relative = cfg.output.replaceAll("YYYY-MM-DD", date).replaceAll("YYYY-MM", date.slice(0, 7));
  const target = resolve(workspaceRoot, relative);
  if (!target.startsWith(resolve(workspaceRoot) + sep)) throw new Error("Job output must remain inside the workspace.");
  const text = result.outputText.trim();
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
  if (!frontmatter || !/^job:\s*["']?dodd-improve-weekly["']?\s*$/m.test(frontmatter) || !new RegExp(`^date:\\s*["']?${date}["']?\\s*$`, "m").test(frontmatter)) {
    throw new Error("Codex returned text without the required Dodd Improve report frontmatter.");
  }
  writeFileAtomic(target, text.endsWith("\n") ? text : `${text}\n`);
  return target;
}

/** Today's date (YYYY-MM-DD) in the given IANA timezone — so a job's <today> is
 *  its LOCAL day, not the UTC day (which can differ near midnight). Locale-safe. */
export function localDateInTz(tz: string, when: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(when);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export interface ExecuteDeps {
  store: RunStore;
  repoRoot: string;
  workspaceRoot?: string; // cwd for claude jobs; defaults to repoRoot
  /** name -> definition folder for every discovered job; handed to node jobs as DODD_JOB_DIRS. */
  jobDirs?: Record<string, string>;
  /** Prompt templating context for Claude jobs (omit to use prompt.md as-is, e.g. in tests). */
  render?: Omit<RenderContext, "date">;
  logDir: string;
  lockPath: string;
  runner?: JobRunner; // override the dispatched runner (injected in tests); default dispatches by cfg.runner
  signal?: AbortSignal;
  scheduledAt?: string;
  /** The caller holds the scheduler lease: a scheduled run that `signal` (the
   *  scheduler stopping) cuts short is recorded as interrupted, which counts as
   *  handled, so it is never re-run automatically. */
  interruptOnAbort?: boolean;
  onRunStarted?: (id: number) => void;
  date?: string; // YYYY-MM-DD for the prompt's <today>
}

/**
 * The interrupted reason for a lease-owned scheduled run that the stopping scheduler
 * aborted (graceful stop, Ctrl-C, a lost lease), or null to keep the runner's own.
 *   cancelled cleanly                 INTERRUPTED_SCHEDULED_RUN
 *   cancelled, cleanup not verified   INTERRUPTED_CLEANUP_NOT_VERIFIED (owner decision:
 *                                     handled, never re-run, shown with a warning; a
 *                                     re-run could overlap leftover processes)
 * A run that failed on its own, a spawn error, or any of these outside a stop keeps
 * its reason and stays failed. A crash or kill is reconciled at the next start.
 */
function stopReason(deps: ExecuteDeps, result: RunResult): string | null {
  if (!(deps.interruptOnAbort === true && !!deps.scheduledAt && deps.signal?.aborted === true)) return null;
  if (result.error === CANCELLED_AT_SHUTDOWN) return INTERRUPTED_SCHEDULED_RUN;
  if (result.cancelled === true && result.cleanupError) return INTERRUPTED_CLEANUP_NOT_VERIFIED;
  return null;
}

/**
 * The names of variables this job needs, and those that other modules declare (docs/jobs.md, "What a job gets
 * from the environment"): what its module's files, its script and its settings name, and `jobs.<job>.secrets`.
 */
function jobSecrets(cfg: JobConfig, deps: ExecuteDeps, moduleConfig: string): { needs: Needs; secret: string[] } {
  const moduleDir = dirname(dirname(cfg.defDir));
  const base = cfg.exec?.base === "job" ? cfg.defDir : deps.repoRoot;
  const cwd = join(base, cfg.exec?.cwd ?? "");
  const { promptFile } = cfg as JobConfig & { promptFile?: string };
  const workspace = deps.render ? loadWorkspaceConfig(deps.render.workspaceRoot, deps.render.workspaceConfigPath) : null;
  const secret = (deps.render?.modules ?? []).filter((m) => m.name !== cfg.module).flatMap((m) => m.manifest.requires?.secrets ?? []);
  const needs = moduleNeeds(existsSync(join(moduleDir, MODULE_MANIFEST_FILE)) ? moduleDir : cfg.defDir, {
    names: [...secret, ...(process.env[WITHHELD] ?? "").split(",").filter(Boolean)],
    files: (cfg.exec?.args ?? []).map((arg) => resolve(cwd, arg)).filter((file) => existsSync(file) && statSync(file).isFile()),
    // The workspace's own prompt in place of the job's (`agent.promptFile`).
    prompts: promptFile ? [join(deps.render?.workspaceRoot ?? deps.workspaceRoot ?? deps.repoRoot, promptFile)] : [],
    // Where the programs that the job calls look for their settings.
    cwds: [...new Set([cwd, deps.workspaceRoot ?? deps.repoRoot])],
    // The release check and its like call git in the core and in the packs.
    repositories: [...new Set([deps.repoRoot, ...(deps.render?.modules ?? []).map((m) => dirname(m.dir))])],
    unsure: workspace?.error ? [`${workspace.path} can't be read, and it can list this job's secrets`] : [],
    texts: [moduleConfig, ...(cfg.exec ? [[cfg.exec.command, ...cfg.exec.args].map((a) => JSON.stringify(a)).join(" ")] : [])],
  });
  const listed = workspace?.config.jobs?.[cfg.name]?.secrets ?? [];
  return { needs: { ...andNames(needs, listed.filter((name) => !reserved(name))), refused: listed.filter(reserved) }, secret };
}

/** The error prefix of a run whose preparation refused before anything was spawned (outcome "refused"). */
export const REFUSED_PREFIX = "refused: ";

/** After its limit a run still stops its process tree, checks that and records the outcome, all under the lock. */
const AFTER_LIMIT_MS = 10 * 60_000;

/** Returns the RunResult, or null if the global lock was busy (nothing ran; the refusal is recorded once). */
export async function executeJob(cfg: JobConfig, trigger: Trigger, deps: ExecuteDeps): Promise<RunResult | null> {
  if (!acquireLock(deps.lockPath, cfg.name, undefined, cfg.timeoutMin * 60_000 + AFTER_LIMIT_MS)) {
    // busy -> serialized elsewhere. A history write that fails must not turn a refusal into a crash.
    try {
      deps.store.recordBusyRefusal({ jobName: cfg.name, trigger, scheduledAt: deps.scheduledAt });
    } catch { /* the refusal still returns null and the slot is retried */ }
    return null;
  }

  let runId: number;
  try {
    runId = deps.store.startRun({ jobName: cfg.name, trigger, scheduledAt: deps.scheduledAt });
  } catch (e) {
    // The run was never recorded (run history locked, full or broken), so nothing below will release the
    // lock: kept, it would refuse every other job until it goes stale.
    try {
      releaseLock(deps.lockPath);
    } catch { /* the start's own error says more */ }
    throw e;
  }
  const logPath = join(deps.logDir, cfg.name, `${runId}.log`);
  try {
    deps.onRunStarted?.(runId);
    // Dispatch by runner type unless a test injects an explicit runner.
    const runner = deps.runner ?? (cfg.runner === "node" ? runNodeJob : runClaudeJob);
    const date = deps.date ?? localDateInTz(cfg.timezone);
    // Node jobs learn where they live instead of guessing a path: their own
    // definition folder (scripts, data files like a watchlist), their module,
    // and every job's folder (e.g. the digest maps report folders to names).
    const moduleConfig = JSON.stringify(deps.render ? moduleConfigFor(cfg, deps.render) : {});
    const env =
      cfg.runner === "node"
        ? {
            ...process.env,
            // The resolved workspace root: scripts that live in a module (possibly
            // outside this code root) cannot derive it from their own path.
            DODD_WORKSPACE_ROOT: deps.workspaceRoot ?? deps.repoRoot,
            // Installed jobs can call shared core utilities without guessing checkout paths.
            DODD_CORE_ROOT: deps.repoRoot,
            DODD_JOB_NAME: cfg.name,
            DODD_ACTOR: "scheduler", // the activity log's name for what a script job changes
            DODD_JOB_DIR: cfg.defDir,
            DODD_MODULE: cfg.module,
            DODD_JOB_DIRS: JSON.stringify(deps.jobDirs ?? { [cfg.name]: cfg.defDir }),
            // The module's config (manifest defaults + dodd.config.yaml), for
            // scripts that need workspace data such as a watchlist path.
            DODD_MODULE_CONFIG: moduleConfig,
          }
        : undefined;
    // Claude jobs: map capabilities to this machine's tool IDs and fill prompt
    // placeholders from module + workspace config first. Anything that cannot
    // be resolved is a failed run with the reason, recorded before anything is
    // spawned (no tokens, no ungranted tools, no literal braces sent to Claude).
    let promptPath: string | undefined;
    let extraAllowedTools: string[] | undefined;
    // Answers to questions this job asked earlier (the decisions queue). They
    // are appended to this run's prompt and marked delivered only if the run
    // succeeds, so a failed run hands them to the next one again.
    const stateDir = deps.render ? dirname(deps.render.jobsDir) : null;
    let answered: ReturnType<typeof listDecisions> = [];
    if (cfg.runner === "claude" && stateDir) {
      try {
        answered = listDecisions(stateDir, { undelivered: true, asked_by: { kind: "job", ref: cfg.name } }).reverse();
      } catch {
        answered = []; // a bad decisions folder must not stop the job
      }
    }
    if (cfg.runner === "claude" && deps.render) {
      try {
        extraAllowedTools = resolveCapabilities(cfg, deps.render.workspaceRoot, deps.render.workspaceConfigPath);
        promptPath = renderPrompt(cfg, { ...deps.render, date }, answersForPrompt(answered)).promptPath ?? undefined;
      } catch (e) {
        const error = maskSecrets(REFUSED_PREFIX + (e as Error).message);
        writeRunLog(logPath, `run preparation failed, nothing was spawned:\n${error}\n`);
        const failed: RunResult = {
          status: "failed",
          exitCode: null,
          durationMs: 0,
          logPath,
          timedOut: false,
          isError: null,
          tokensEstimate: 0,
          costUsd: 0,
          permissionDenials: [],
          degraded: false,
          error,
        };
        deps.store.finishRun(runId, { status: "failed", error, logPath, durationMs: 0, costUsd: 0, deniedTools: [] });
        return failed;
      }
    }
    const result = await runner(
      cfg,
      { repoRoot: deps.repoRoot, workspaceRoot: deps.workspaceRoot, date, promptPath, extraAllowedTools },
      { logPath, env, signal: deps.signal, onSpawn: (pid) => noteChild(deps.lockPath, pid), ...jobSecrets(cfg, deps, moduleConfig) },
    );
    if (result.status === "success" && (cfg as JobConfig & { agentHarness?: string }).agentHarness === "codex") {
      try {
        saveCodexReport(cfg, result, deps.workspaceRoot ?? deps.repoRoot, date);
      } catch (error) {
        result.status = "failed";
        result.error = (error as Error).message;
      }
    }
    const cut = result.status !== "success" ? stopReason(deps, result) : null;
    if (cut) result.error = cut;
    // Hidden at writing: the history's reason is shown in many places (the job, the feed, alerts, agents), and the run's log keeps the whole.
    if (result.error) result.error = maskSecrets(result.error);
    deps.store.finishRun(runId, {
      status: result.status,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      logPath: result.logPath || logPath,
      tokensEstimate: result.tokensEstimate,
      degraded: result.degraded,
      costUsd: result.costUsd,
      deniedTools: result.permissionDenials,
      sessionId: result.sessionId ?? null,
      error: result.error ?? result.warning ?? null,
    });
    if (result.status === "success" && answered.length && stateDir) {
      try {
        markDelivered(stateDir, answered);
      } catch {
        /* delivered again next run; better than lost */
      }
    }
    return result;
  } catch (e) {
    deps.store.finishRun(runId, { status: "failed", error: maskSecrets((e as Error).message), logPath });
    throw e;
  } finally {
    releaseLock(deps.lockPath);
  }
}
