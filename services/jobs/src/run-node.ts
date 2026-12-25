// Node-runner dispatch: spawn a runner: node job's command directly from its
// `exec` block. No model, no tokens, no MCP — pure local code. Status is purely
// exit-code-driven; there is NO permission/degraded concept here (nothing is
// prompted, nothing can be denied), so unlike the claude path a clean exit is a
// real success. Reuses claude-runner's spawnCapture so all job-process plumbing
// (timeout, output capture, logging) lives in one place.

import { join } from "node:path";
import type { JobConfig } from "@dodd/job-config";
import {
  CANCELLED_AT_SHUTDOWN,
  spawnCapture,
  type RunResult,
  type SpawnResult,
  type RunContext,
  type RunJobOptions,
} from "@dodd/claude-runner";

export interface NodeInvocation {
  bin: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
}

/** Pure assembly of the spawn for a node job. cwd is resolved under its base:
 *  the code root (default) or the job's definition folder (exec.base: job).
 *  The schema guarantees exec.cwd is relative with no '..'. */
export function buildNodeInvocation(cfg: JobConfig, ctx: RunContext): NodeInvocation {
  if (cfg.runner !== "node") {
    throw new Error(
      `buildNodeInvocation: job '${cfg.name}' has runner: ${cfg.runner}; only 'node' jobs spawn a command directly (claude jobs run claude -p).`,
    );
  }
  if (!cfg.exec) {
    throw new Error(`buildNodeInvocation: node job '${cfg.name}' has no exec block (schema should have rejected this).`);
  }
  const base = cfg.exec.base === "job" ? cfg.defDir : ctx.repoRoot;
  return {
    bin: cfg.exec.command,
    args: cfg.exec.args,
    cwd: cfg.exec.cwd ? join(base, cfg.exec.cwd) : base,
    timeoutMs: cfg.timeoutMin * 60_000,
  };
}

/** Interpret a node job's spawn result. Exit 0 (and not timed out) is success;
 *  no token/denial/degraded signal applies to a pure-node run. */
export function interpretNodeResult(res: SpawnResult): RunResult {
  const ok = !res.timedOut && !res.cancelled && !res.cleanupError && !res.spawnError && res.exitCode === 0;
  return {
    status: ok ? "success" : "failed",
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    logPath: res.logPath,
    timedOut: res.timedOut,
    isError: null, // no claude --output-format json envelope
    tokensEstimate: 0, // pure node, no model
    costUsd: 0,
    permissionDenials: [], // nothing is prompted or denied
    degraded: false,
    warning: [res.cleanupWarning, res.logWarning].filter(Boolean).join("\n") || undefined,
    cancelled: res.cancelled === true,
    cleanupError: res.cleanupError,
    error: res.cleanupError ?? res.spawnError ?? (ok ? undefined : res.cancelled ? CANCELLED_AT_SHUTDOWN : res.timedOut ? "timed out" : `exit ${res.exitCode}`),
  };
}

/** Build the invocation for a node job, spawn it, and interpret the result. */
export async function runNodeJob(cfg: JobConfig, ctx: RunContext, opts: RunJobOptions): Promise<RunResult> {
  const inv = buildNodeInvocation(cfg, ctx);
  const res = await spawnCapture(inv.bin, inv.args, {
    cwd: inv.cwd,
    timeoutMs: inv.timeoutMs,
    logPath: opts.logPath,
    env: opts.env,
    signal: opts.signal,
    onSpawn: opts.onSpawn,
  });
  return interpretNodeResult(res);
}
