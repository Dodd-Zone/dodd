// Workspace config: <workspace>/dodd.config.yaml.
//
// The per-instance settings that used to be hardcoded or split across places:
// which jobs are on, who the user is, display settings, and each module's
// values (modules.<name>.config: e.g. the GitHub owner).
// Job definitions (config.yaml) and module manifests carry DEFAULTS; this file
// is what a given workspace actually runs.
//
// Enabled has exactly one source of truth: jobs.<name>.enabled here, falling
// back to the definition's `enabled` default. The run-state DB column that used
// to hold Pulse overrides is no longer read.
//
// Fail closed: if the file exists but cannot be parsed or validated (including
// an unknown top-level key, e.g. `job:` for `jobs:`), Claude jobs are treated as
// disabled — they spend tokens, and a typo must not switch them all back to
// their definition defaults. Node jobs keep their defaults. The error is
// returned so the dashboard can show it. Note that moduleRoots also lives here:
// a scheduler started while the file is broken does not load those modules.

import { existsSync, readFileSync, statSync } from "node:fs";
import { configFileOf, writeFileAtomic } from "@dodd/core-lib";
import { readToWrite } from "@dodd/core-lib/read-to-write";
import { join } from "node:path";
import { parseDocument, isMap } from "yaml";
import { z } from "zod";
import { formatZodError, parseYaml } from "./load.ts";
import type { JobConfig } from "./schema.ts";

export const WORKSPACE_CONFIG_FILE = "dodd.config.yaml";

export const WorkspaceConfigSchema = z
  .object({
    contentIndex: z.object({ ownerPrivateFolders: z.array(z.string().trim().min(1)).optional() }).strict().optional(),
    identity: z
      .object({
        name: z.string().optional(),
        initials: z.string().optional(),
        email: z.string().optional(),
      })
      .strict()
      .optional(),
    /** Retired 2026-10-21: say where its values went rather than "unrecognized key". */
    org: z
      .unknown()
      .optional()
      .refine((v) => v === undefined, {
        message:
          "org: moved into module config: org.github.owner -> modules.github.config.owner; org.teamcity.base/project -> modules.teamcity-ci.config.base/project (the core no longer ships TeamCity support: the teamcity-ci values are ignored)",
      }),
    display: z
      .object({
        acronyms: z.array(z.string()).optional(),
        /** Dashboard nav pages, in order (ids the dashboard defines; unknown ids are reported there). */
        pages: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    jobs: z
      .record(z.string(),
        z
          .object({
            enabled: z.boolean().optional(),
            /** Schedule override (5-field cron, read in `timezone` below); replaces the definition's schedule. Set from Pulse. */
            cron: z.string().optional(),
            /** IANA zone the schedule is read in (Europe/London), instead of the definition's. A `cron` without it
             *  is read in the definition's zone, so a schedule written before this key existed keeps its times. */
            timezone: z.string().optional(),
            /** Category override (display.category): the kind of work, a label and filter on System > Jobs. */
            category: z.string().optional(),
            /** Group override (display.group, else the module): the section System > Jobs files the job under here. */
            group: z.string().optional(),
            /** Why the job is set the way it is here, usually why it is switched off ("costs
             *  ~$3 a run; inbound-fetch replaces it"). Shown on System > Jobs; set there. */
            note: z.string().optional(),
            /** Names of environment variables this job needs that its module does not name (names only, never values). */
            secrets: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "the name of an environment variable")).optional(),
            agent: z.object({
              harness: z.enum(["claude-code", "codex"]),
              model: z.string().min(1).optional(),
              reasoningEffort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
              promptFile: z.string().min(1).refine(p => !/^([a-zA-Z]:[\\/]|[\\/])/.test(p) && !p.split(/[\\/]/).includes(".."), "promptFile must be workspace-relative").optional(),
            }).strict().optional(),
          })
          .passthrough(),
      )
      .optional(),
    /** paused: true stops every scheduled fire (each is recorded as skipped); Run now still works. Set from Pulse. */
    scheduler: z.object({ paused: z.boolean().optional() }).strict().optional(),
    /** Extra module roots (folders of module folders), relative to the workspace root. */
    moduleRoots: z.array(z.string()).optional(),
    launch: z.object({ strategy: z.string().regex(/^[a-z0-9][a-z0-9-]*$/) }).strict().optional(),
    /** Per-module settings: values for the module manifest's config fields. */
    modules: z
      .record(z.string(), z.object({ config: z.record(z.string(), z.unknown()).optional() }).strict())
      .optional(),
    /** Logical capability -> the tool ID this machine's Claude Code exposes. */
    capabilities: z.record(z.string(), z.string()).optional(),
    /** Retired in core 0.5.0. */
    metaMission: z
      .unknown()
      .optional()
      .refine((v) => v === undefined, {
        message:
          "metaMission was removed in core 0.5.0: delete the key",
      }),
    /** Settings for the install that cuts core releases (docs/shipping.md, "Publishing to a release repo"). */
    release: z
      .object({
        /** Release-only repos (owner/name, on the same host as the core's origin): `release.mjs --finish`
         *  and `publish-release.mjs` push a history-free snapshot of each release there. */
        publishRepos: z.array(z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "owner/name")).optional(),
      })
      .strict()
      .optional(),
    /** Which install this is, when one person runs several (docs/shipping.md). `kind`
     *  says what the install may hold and send: work installs keep org material. */
    instance: z
      .object({
        name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lower-case letters, digits and -").optional(),
        kind: z.enum(["work", "personal", "shared"]).optional(),
        /** A staging copy of a workspace (ops/scripts/staging.mjs refresh): the
         *  dashboard refuses what would reach outside the copy. */
        staging: z.boolean().optional(),
      })
      .strict()
      .optional(),
    /** `notFailures`: answers of a command that are no failure (docs/configuration.md). A broken entry is skipped and
     *  named by validate-cli.ts and doctor; it never fails the file. */
    lessons: z.object({ notFailures: z.unknown().optional() }).strict().nullish(),
    /** Model advisor overrides (docs/configuration.md, "advisor.models"). */
    advisor: z
      .object({
        models: z
          .object({
            /** Regular expressions are checked by doctor (a bad one is skipped, never fails the file). Aliases for "written by <alias>" in a review prompt, per vendor; added to the built-in ones. */
            authorVendors: z.record(z.string(), z.array(z.string().min(1))).optional(),
            harnesses: z
              .record(z.string(),
                z
                  .object({
                    models: z
                      .array(
                        z
                          .object({
                            match: z.string().min(1),
                            family: z.string().min(1),
                            vendor: z.string().min(1),
                            tier: z.number().int().min(1).max(4),
                            pool: z.enum(["5h", "7d", "5h+7d", "credits"]),
                            scarce: z.string().optional(),
                            effortTiers: z.record(z.string(), z.number().int().min(1).max(4)).optional(),
                          })
                          .strict(),
                      )
                      .optional(),
                    targets: z
                      .record(z.string(),
                        z
                          .object({
                            label: z.string().min(1),
                            model: z.string().optional(),
                            family: z.string().optional(),
                            effort: z.enum(["low", "medium", "high", "xhigh", "max"]).nullable().optional(),
                          })
                          .strict(),
                      )
                      .optional(),
                    authorOverrides: z
                      .record(z.string(),
                        z.record(z.string(),
                          z
                            .object({
                              label: z.string().min(1),
                              model: z.string().optional(),
                              family: z.string().optional(),
                              effort: z.enum(["low", "medium", "high", "xhigh", "max"]).nullable().optional(),
                            })
                            .strict(),
                        ),
                      )
                      .optional(),
                  })
                  .strict(),
              )
              .optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;

export interface LoadedWorkspaceConfig {
  path: string;
  exists: boolean;
  config: WorkspaceConfig;
  /** Set when the file exists but is unreadable, unparsable, or invalid. */
  error?: string;
}

// Keyed by mtime AND size: a write and a hand edit can land in the same mtime tick.
const cache = new Map<string, { stamp: string; loaded: LoadedWorkspaceConfig }>();

/** Load <workspaceRoot>/dodd.config.yaml, or an explicit file path, cached by mtime. */
export function loadWorkspaceConfig(workspaceRoot: string, filePath?: string): LoadedWorkspaceConfig {
  const path = filePath ?? configFileOf(workspaceRoot);
  if (!existsSync(path)) return { path, exists: false, config: {} };
  let stamp = "";
  try {
    const st = statSync(path);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    /* fall through to a fresh read */
  }
  const hit = cache.get(path);
  if (hit && stamp && hit.stamp === stamp) return hit.loaded;

  const unread = (e: unknown): LoadedWorkspaceConfig => ({ path, exists: true, config: {}, error: `Cannot read ${path}: ${(e as Error).message}` });
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    // Not kept: once the file can be read again it has the same date and size.
    return unread(e);
  }
  let loaded: LoadedWorkspaceConfig;
  try {
    const raw = parseYaml(text) ?? {};
    const result = WorkspaceConfigSchema.safeParse(raw);
    loaded = result.success
      ? { path, exists: true, config: result.data }
      : { path, exists: true, config: {}, error: `Invalid ${path}:\n${formatZodError(result.error)}` };
  } catch (e) {
    loaded = unread(e);
  }
  cache.set(path, { stamp, loaded });
  return loaded;
}

/**
 * A module's effective config: the manifest's field defaults, overlaid by
 * dodd.config.yaml modules.<name>.config. The scheduler (prompts, node jobs'
 * DODD_MODULE_CONFIG) and the dashboard both resolve module values this way.
 */
export function resolveModuleConfig(
  name: string,
  manifest: { config?: Record<string, { default?: unknown }> } | undefined,
  ws: LoadedWorkspaceConfig,
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const [k, field] of Object.entries(manifest?.config ?? {})) if (field.default !== undefined) defaults[k] = field.default;
  return { ...defaults, ...(ws.config.modules?.[name]?.config ?? {}) };
}

/** Effective enabled for one job: workspace override, else the definition default; fail closed for Claude jobs. */
export function effectiveEnabled(cfg: Pick<JobConfig, "name" | "runner" | "enabled">, ws: LoadedWorkspaceConfig): boolean {
  if (ws.error) return cfg.runner === "claude" ? false : cfg.enabled;
  const override = ws.config.jobs?.[cfg.name]?.enabled;
  return override ?? cfg.enabled;
}

/** Is the job in the lists here? One for the maintainers of Dodd is while it is on, so that nothing runs unseen, and once
 *  dodd.config.yaml says anything about it, also that it is off. Only the lists ask this: the scheduler goes by effectiveEnabled alone. */
export function isListedJob(cfg: Pick<JobConfig, "name" | "audience" | "runner" | "enabled">, ws: LoadedWorkspaceConfig): boolean {
  return cfg.audience !== "maintainer" || ws.config.jobs?.[cfg.name] !== undefined || effectiveEnabled(cfg, ws);
}

/** One text setting of a job (jobs.<name>.<key>), or null. Ignored when the file is broken. */
function jobText(name: string, ws: LoadedWorkspaceConfig, key: "cron" | "timezone" | "category" | "group" | "note", max?: number): string | null {
  const v = ws.error ? null : ws.config.jobs?.[name]?.[key];
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}
export const scheduleOverride = (name: string, ws: LoadedWorkspaceConfig) => jobText(name, ws, "cron");
export const timezoneOverride = (name: string, ws: LoadedWorkspaceConfig) => jobText(name, ws, "timezone");
export const categoryOverride = (name: string, ws: LoadedWorkspaceConfig) => jobText(name, ws, "category", 40);
export const groupOverride = (name: string, ws: LoadedWorkspaceConfig) => jobText(name, ws, "group", 40);
/** Why a job is off, say. */
export const jobNote = (name: string, ws: LoadedWorkspaceConfig) => jobText(name, ws, "note", 300);

/** scheduler.paused in dodd.config.yaml. A broken file does not pause (Claude jobs are off then anyway). */
export function isSchedulerPaused(ws: LoadedWorkspaceConfig): boolean {
  return !ws.error && ws.config.scheduler?.paused === true;
}

/** Parse dodd.config.yaml for an in-place edit, apply `edit`, write it back
 *  atomically with comments and layout kept. Refuses a file that does not parse or is not UTF-8,
 *  and any edit whose result fails WorkspaceConfigSchema. */
function editWorkspaceConfig(workspaceRoot: string, filePath: string | undefined, edit: (doc: ReturnType<typeof parseDocument>) => void): void {
  const path = filePath ?? configFileOf(workspaceRoot);
  const text = existsSync(path) ? readToWrite(path) : "";
  const doc = parseDocument(text, { logLevel: "error" }); // as in load.ts
  if (doc.errors.length) {
    throw new Error(`Refusing to edit ${path}: it does not parse (${doc.errors[0].message})`);
  }
  // An empty file has null contents, which setIn turns into a map; anything
  // else that is not a map (a bare scalar or list) is not ours to rewrite.
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new Error(`Refusing to edit ${path}: its top level is not a mapping`);
  }
  const wasValid = WorkspaceConfigSchema.safeParse(doc.toJS() ?? {}).success;
  edit(doc);
  // Validate before writing: a wrong-typed value (enabled: "false") would make the
  // next strict read fail, which un-pauses the scheduler and flips owner-disabled
  // jobs back on. A file that was already invalid may still be edited when the edit
  // repairs it (for example clearing a bad enabled).
  const checked = WorkspaceConfigSchema.safeParse(doc.toJS() ?? {});
  if (!checked.success) {
    throw new Error(
      wasValid
        ? `Refusing to write ${path}: the change would make it invalid:\n${formatZodError(checked.error)}`
        : `Refusing to edit ${path}: it is already invalid, and this change does not fix it. Fix the file by hand first:\n${formatZodError(checked.error)}`,
    );
  }
  // No re-wrapping and no padding inside [a, b], so a change only touches its own
  // line. (The writer always emits one space before an inline comment; files
  // written by hand converge on that after their first edit.)
  // Atomic: an edit that dies mid-write must not leave a broken file, which
  // would switch every Claude job off.
  writeFileAtomic(path, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
  cache.delete(path);
}

/** Delete a key, then each parent map it leaves empty, down to depth minDepth
 *  (jobs.<name> goes when empty; the jobs: map itself stays). */
function deleteAndPrune(doc: ReturnType<typeof parseDocument>, path: string[], minDepth: number): void {
  doc.deleteIn(path);
  for (let i = path.length - 1; i >= minDepth; i--) {
    const parent = doc.getIn(path.slice(0, i));
    if (isMap(parent) && parent.items.length === 0) doc.deleteIn(path.slice(0, i));
    else break;
  }
}

/** Set jobs.<name>.cron and the zone it is read in, or clear both (null). The caller validates them. */
export function writeJobSchedule(workspaceRoot: string, name: string, schedule: { cron: string; timezone: string } | null, filePath?: string): void {
  editWorkspaceConfig(workspaceRoot, filePath, (doc) => {
    if (schedule === null) {
      for (const key of ["cron", "timezone"]) if (doc.hasIn(["jobs", name, key])) deleteAndPrune(doc, ["jobs", name, key], 2);
    } else {
      doc.setIn(["jobs", name, "cron"], schedule.cron.trim());
      doc.setIn(["jobs", name, "timezone"], schedule.timezone);
    }
  });
}

/** Set or clear (null or "") jobs.<name>.note in dodd.config.yaml. */
export function writeJobNote(workspaceRoot: string, name: string, note: string | null, filePath?: string): void {
  editWorkspaceConfig(workspaceRoot, filePath, (doc) => {
    const v = note?.trim().slice(0, 300);
    if (!v) deleteAndPrune(doc, ["jobs", name, "note"], 2);
    else doc.setIn(["jobs", name, "note"], v);
  });
}

/** Pause (true) or resume (false) every scheduled job: scheduler.paused. Resuming removes the key. */
export function writeSchedulerPaused(workspaceRoot: string, paused: boolean, filePath?: string): void {
  editWorkspaceConfig(workspaceRoot, filePath, (doc) => {
    if (paused) doc.setIn(["scheduler", "paused"], true);
    else deleteAndPrune(doc, ["scheduler", "paused"], 1);
  });
}

/**
 * Set (true/false) or clear (null) jobs.<name>.enabled in dodd.config.yaml,
 * preserving comments and layout. Creates the file if it does not exist.
 * Refuses to write over a file that does not currently parse.
 */
export function writeJobEnabled(
  workspaceRoot: string,
  name: string,
  enabled: boolean | null,
  filePath?: string,
): void {
  editWorkspaceConfig(workspaceRoot, filePath, (doc) => {
    if (enabled === null) deleteAndPrune(doc, ["jobs", name, "enabled"], 2);
    else doc.setIn(["jobs", name, "enabled"], enabled);
  });
}
