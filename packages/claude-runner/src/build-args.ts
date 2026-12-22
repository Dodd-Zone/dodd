// Pure assembly of the `claude -p` invocation for a job. No spawning here — this
// is the testable heart of the runner. The scheduler feeds it a validated
// JobConfig (from @dodd/job-config) plus run context.
//
// Permission posture — empirically verified on Windows 2026-06-10 (see the
// claude-runner selftest + the build-5 commit message):
//   - scoped jobs  -> --permission-mode dontAsk : allowlisted tools run,
//     everything else is DENIED (not prompted -> never hangs unattended).
//   - the Write tool is authorized via Edit(<path>) rules; bare Write(<path>)
//     rules do NOT match (job-config configs were corrected to Edit()).
//   - trustedFixedPrompt jobs (a fixed in-repo prompt) ->
//     --permission-mode bypassPermissions (they need Bash for their own scripts).

import { existsSync } from "node:fs";
import { delimiter, join, relative } from "node:path";
import type { JobConfig } from "@dodd/job-config";
import { localDate } from "@dodd/core-lib/local-date";

export interface RunContext {
  /** Code root — where job definitions (prompt.md) live. */
  repoRoot: string;
  /**
   * Workspace root (content/, .dodd/) — becomes cwd so the prompt's
   * workspace-root-relative paths and Edit() grants resolve. Defaults to repoRoot.
   */
  workspaceRoot?: string;
  /**
   * Prompt file to hand Claude, as it should appear in the preamble (relative to
   * the workspace cwd, or absolute). Set when the jobs service rendered a
   * templated prompt; defaults to the definition's prompt.md.
   */
  promptPath?: string;
  /** Tool IDs added to cfg.allowedTools: the job's capabilities, mapped by the jobs service. */
  extraAllowedTools?: string[];
  /** YYYY-MM-DD passed to the prompt for <today> substitution; defaults to today. */
  date?: string;
  /** Override the claude binary; defaults to $DODD_CLAUDE_BIN or "claude". */
  claudeBin?: string;
}

export type PermissionMode = "bypassPermissions" | "dontAsk";

export interface ClaudeInvocation {
  bin: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  permissionMode: PermissionMode;
}

const DEFAULT_BIN = process.env.DODD_CLAUDE_BIN || "claude";

export function buildClaudeInvocation(cfg: JobConfig, ctx: RunContext): ClaudeInvocation {
  if (cfg.runner !== "claude") {
    throw new Error(
      `buildClaudeInvocation: job '${cfg.name}' has runner: ${cfg.runner}; only 'claude' jobs spawn claude -p (node jobs run their script directly).`,
    );
  }
  const date = ctx.date ?? localDate();
  const workspaceRoot = ctx.workspaceRoot ?? ctx.repoRoot;
  // The prompt lives in the job's definition folder, wherever its module sits.
  // Relative to the code root when code and workspace are one folder (today's
  // default); absolute otherwise, since cwd is the workspace.
  const absPrompt = join(cfg.defDir, "prompt.md");
  const promptPath =
    ctx.promptPath ??
    (workspaceRoot === ctx.repoRoot && !relative(ctx.repoRoot, absPrompt).startsWith("..")
      ? relative(ctx.repoRoot, absPrompt)
      : absPrompt
    ).replace(/\\/g, "/");
  const harness = (cfg as JobConfig & { agentHarness?: string }).agentHarness ?? "claude-code";
  const prompt =
    `Read the file ${promptPath} and follow all instructions in it exactly. ` +
    `Today's date is ${date} (use it wherever the prompt says <today> or YYYY-MM-DD). ` +
    `This is an unattended run: do not ask questions, make reasonable choices, and if any step ` +
    `fails, record it in the output and exit rather than waiting for input.` +
    (harness === "codex" ? ` Use simple read-only commands, separately without pipes or shell scripts. Return the complete Markdown report as your final response. Do not write files yourself.` : "");

  const permissionMode: PermissionMode = cfg.trustedFixedPrompt ? "bypassPermissions" : "dontAsk";

  const args: string[] = harness === "codex"
    ? ["-a", "never", "exec", "--sandbox", "read-only", "--skip-git-repo-check", "--ignore-user-config", "--json", prompt]
    : ["-p", prompt, "--permission-mode", permissionMode];
  const tools = [...cfg.allowedTools, ...(ctx.extraAllowedTools ?? [])];
  if (harness === "claude-code" && tools.length) args.push("--allowedTools", tools.join(","));
  if (cfg.model && cfg.model !== "default" && cfg.model !== "none") {
    args.push(harness === "codex" ? "-m" : "--model", cfg.model);
  }
  if (harness === "codex") {
    const effort = (cfg as JobConfig & { reasoningEffort?: string }).reasoningEffort;
    if (effort) args.push("-c", `model_reasoning_effort=${effort}`);
  } else {
    const effort = (cfg as JobConfig & { reasoningEffort?: string }).reasoningEffort;
    if (effort) args.push("--effort", effort);
  }
  if (harness === "claude-code") {
    args.push("--add-dir", workspaceRoot);
    if (workspaceRoot !== ctx.repoRoot) args.push("--add-dir", ctx.repoRoot);
  }
  if (harness === "claude-code") args.push("--output-format", "json");

  let bin = harness === "codex" ? (process.env.DODD_CODEX_BIN || "codex") : (ctx.claudeBin ?? DEFAULT_BIN);
  if (process.platform === "win32" && (bin === "codex" || bin === "claude")) {
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
      const cli = bin === "codex"
        ? join(dir, "node_modules", "@openai", "codex", "bin", "codex.js")
        : join(dir, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
      if (!existsSync(cli)) continue;
      if (bin === "codex") {
        bin = process.execPath;
        args.unshift(cli);
      } else {
        bin = cli;
      }
      break;
    }
  }
  return {
    bin,
    args,
    cwd: workspaceRoot,
    timeoutMs: cfg.timeoutMin * 60_000,
    permissionMode,
  };
}
