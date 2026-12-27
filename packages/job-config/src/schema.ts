// Zod schema for a scheduled-job definition (<module>/jobs/<job>/config.yaml).
//
// The schema is a superset of today's display+schedule config plus the
// execution contract from architecture sec.4. It also encodes the sec.5 security
// model directly so a misconfigured job fails to load rather than running with
// unsafe permissions:
//   - runner: claude requires a non-empty, scoped allowedTools (no blanket bypass)
//   - runner: node must set model: none (pure-node jobs never spawn a model)
//   - a content-ingesting job may not allow Bash or unscoped Write/Edit
//   - the one escape hatch is trustedFixedPrompt (sec.5 control 2): a fixed,
//     in-repo prompt (a trusted fixed prompt) may use Bash + bypass; everything else may not.

import { z } from "zod";

export const RunnerSchema = z.enum(["claude", "node"]);
export const JobTypeSchema = z.enum(["report", "cache-writer"]);

// runner: node dispatch — the command the jobs service spawns directly (no model,
// no tokens, no MCP). `cwd` is relative to `base`: the code root (default) or
// the job's own definition folder (base: job), so a module can carry its scripts. claude jobs do NOT use this (they read their prompt.md); the superRefine
// below enforces exec <-> runner pairing.
export const ExecSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  cwd: z.string().optional(),
  base: z.enum(["code", "job"]).default("code"),
});

export const DisplaySchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  color: z.string().min(1),
  /** One plain sentence on what the job does for the user, shown under its name on Pulse.
   *  The longer `description` (how it works) is shown in the job's detail panel. */
  summary: z.string().min(1).max(200).optional(),
  /** The kind of work the job does ("Learning loop", "Inbound", "CI & monitoring"):
   *  a label and a filter on System > Jobs. A workspace can override it with
   *  jobs.<name>.category in dodd.config.yaml. */
  category: z.string().trim().min(1).max(40).optional(),
  /** The context: the jobs that belong together ("Lessons", "Inbound", "Worktrees").
   *  System > Jobs groups by it inside each source. Without it the job's module is
   *  its group (defaultJobGroup), so set it only when the module is not the right
   *  context. A workspace can override it with jobs.<name>.group. */
  group: z.string().trim().min(1).max(40).optional(),
});

const GROUP_WORDS: Record<string, string> = { github: "GitHub", ci: "CI", sso: "SSO", api: "API", mcp: "MCP", ui: "UI" };

/** A job's group when display.group is not set: its module folder, as words ("teamcity-ci" -> "Teamcity CI"). Null for the legacy folder. */
export function defaultJobGroup(module: string | null | undefined): string | null {
  if (!module || module === "legacy") return null;
  const words = module.split(/[-_\s]+/).filter(Boolean).map((w) => GROUP_WORDS[w.toLowerCase()] ?? w.toLowerCase());
  if (!words.length) return null;
  const [first, ...rest] = words;
  return [GROUP_WORDS[first.toLowerCase()] ? first : first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ").slice(0, 40);
}

export const JobConfigSchema = z
  .object({
    // --- identity / display ---
    name: z.string().min(1),
    description: z.string().optional(),
    type: JobTypeSchema.default("report"),
    display: DisplaySchema,

    // --- schedule (kept as-authored; cron derivation is the scheduler's job) ---
    frequency: z.string().min(1),
    time: z.string().optional(),
    day_of_week: z.string().optional(),
    cron: z.string().optional(),
    // Biweekly cadence: a weekly cron fires every week, but a job with
    // runIsoWeeks only RUNS every other week (services/jobs/src/week-rules.ts);
    // the off-weeks are recorded as deliberate skips.
    runIsoWeeks: z.enum(["even", "odd"]).optional(),
    timezone: z.string().min(1),
    // How long past its scheduled fire a switched-on job may go without a run
    // before Pulse calls it late. The scheduler looks for missed fires every
    // minute, so the default leaves room for a queue wait; raise it for a
    // job that routinely waits behind long runs.
    graceMin: z.number().int().positive().default(30),

    // --- outputs ---
    output: z.string().optional(),
    outputs: z.array(z.string()).optional(),

    // --- execution contract (architecture sec.4) ---
    runner: RunnerSchema,
    model: z.string().min(1),
    exec: ExecSchema.optional(), // required for runner: node, forbidden for runner: claude
    allowedTools: z.array(z.string()).default([]),
    // Logical MCP capabilities (e.g. slack.read_channel). Each machine maps them
    // to real tool IDs in dodd.config.yaml capabilities:, and the runner adds
    // the mapped IDs to allowedTools; an unmapped one fails the run before it
    // starts. allowedTools keeps the built-in tools (Read, Edit(path), Grep, ...).
    capabilities: z.array(z.string()).default([]),
    timeoutMin: z.number().int().positive().default(20),
    enabled: z.boolean().default(true),
    /** maintainer: only the people who develop Dodd need it. It stays out of the lists while it is off and dodd.config.yaml
     *  has no jobs.<name> entry (isListedJob). It is discovered, scheduled and started by name like any other job. */
    audience: z.literal("maintainer").optional(),
    ingestsExternalContent: z.boolean().default(false),
    // sec.5 control 2 escape hatch: a fixed in-repo prompt (trustedFixedPrompt) may use
    // Bash + bypassPermissions because the prompt is trusted and read-only-output.
    trustedFixedPrompt: z.boolean().default(false),
    // Which scheduler owns this job's LOCAL execution. The services/jobs daemon
    // only auto-schedules managedBy: jobs — so it never double-fires jobs that
    // Cowork or another scheduler (e.g. an org pack's own) still runs. Migration = flip it to jobs.
    // (Manual `jobs trigger <name>` ignores this; the gate is daemon-only.)
    // Any other value names the scheduler that owns the job; only "jobs" is run here.
    managedBy: z.string().regex(/^[a-z][a-z0-9-]*$/, "lower-case name of the owning scheduler, e.g. jobs").default("cowork"),
  })
  .passthrough() // allow job-specific extras (board_url, filter_id, channel_id, ...)
  .superRefine((cfg, ctx) => {
    // runner: claude must carry a scoped allowlist (no blanket bypass).
    if (cfg.runner === "claude" && cfg.allowedTools.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["allowedTools"],
        message: "runner: claude requires a non-empty allowedTools (scoped allowlist; no blanket bypass)",
      });
    }
    // runner: node never spawns a model.
    if (cfg.runner === "node" && cfg.model !== "none") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["model"],
        message: 'runner: node must set model: none (pure-node jobs never spawn a model)',
      });
    }
    // runner: node dispatches `exec`; runner: claude reads its prompt.md. Each
    // requires its own mechanism and must not borrow the other's.
    if (cfg.runner === "node" && !cfg.exec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["exec"],
        message: "runner: node requires an exec: { command, args, cwd? } block (the command the jobs service spawns)",
      });
    }
    if (cfg.runner === "claude" && cfg.exec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["exec"],
        message: "runner: claude must not set exec (claude jobs run their prompt.md, not a spawned command)",
      });
    }
    // exec.cwd stays inside the workspace: relative, no parent-dir traversal.
    if (cfg.exec?.cwd && (/^([a-zA-Z]:[\\/]|[\\/])/.test(cfg.exec.cwd) || cfg.exec.cwd.split(/[\\/]/).includes(".."))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["exec", "cwd"],
        message: "exec.cwd must be relative to its base (no absolute path, no '..' traversal)",
      });
    }
    if (cfg.runner === "claude" && cfg.model === "none") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["model"],
        message: 'runner: claude needs a real model (or "default"), not "none"',
      });
    }
    // Content-ingesting jobs: no Bash, no unscoped Write/Edit — unless trusted.
    const hasBash = cfg.allowedTools.some((t) => t === "Bash" || t.startsWith("Bash("));
    const hasUnscopedWrite = cfg.allowedTools.some((t) => t === "Write" || t === "Edit" || t === "MultiEdit");
    if (cfg.ingestsExternalContent && !cfg.trustedFixedPrompt) {
      if (hasBash) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["allowedTools"],
          message:
            "content-ingesting job may not allow Bash (prompt-injection surface). Set trustedFixedPrompt: true only for a fixed in-repo prompt.",
        });
      }
      if (hasUnscopedWrite) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["allowedTools"],
          message:
            "content-ingesting job may not allow unscoped Write/Edit. Use a scoped Edit(<path>/**) to a single target (Edit() governs the Write tool; bare Write() rules silently fail to match on Windows — see claude-runner/src/build-args.ts).",
        });
      }
    }
    // trustedFixedPrompt only applies to claude runs.
    if (cfg.trustedFixedPrompt && cfg.runner !== "claude") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["trustedFixedPrompt"],
        message: "trustedFixedPrompt only applies to runner: claude",
      });
    }
    // Every job must declare where it writes.
    if (!cfg.output && (!cfg.outputs || cfg.outputs.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["output"],
        message: "a job must declare output: <path> or outputs: [<path>, ...]",
      });
    }
  });

/** A validated definition plus where discovery found it (set by the loader, not authored). */
export type JobConfig = z.infer<typeof JobConfigSchema> & {
  /** Absolute path of the job's definition folder (config.yaml, prompt.md, scripts). */
  defDir: string;
  /** Module the job came from ("legacy" for a bare definitions folder). */
  module: string;
};
export type ExecConfig = z.infer<typeof ExecSchema>;
export type Runner = z.infer<typeof RunnerSchema>;
export type JobType = z.infer<typeof JobTypeSchema>;
/** "jobs" = run by services/jobs; anything else names an external scheduler (e.g. "cowork"). */
export type ManagedBy = string;
