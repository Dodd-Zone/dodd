// Modules: the unit Dodd is assembled from.
//
//   <root>/<module>/dodd.module.yaml     manifest (name, config schema, requirements)
//   <root>/<module>/jobs/<job>/config.yaml one folder per scheduled job (+ prompt.md / scripts)
//
// A module root is any folder of module folders. The core ships one under the
// code root (modules/); a workspace adds others in dodd.config.yaml
// (moduleRoots:), e.g. an org pack checked out beside the core. Discovery is
// path-only here: which roots to scan is the caller's decision, so nothing in
// this package names a particular org.
//
// Installed = present in a scanned root. Whether a job RUNS is still decided
// only by dodd.config.yaml jobs.<name>.enabled (see workspace-config.ts).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { coreVersion, manifestFileOf, satisfiesRange } from "@dodd/core-lib";
import { folderKey } from "@dodd/core-lib/pack-gate";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { discoverJobs, formatZodError, type JobConfigError } from "./load.ts";
import { applyContributionGate, gateCandidates, moduleNamesOfFolder, type GateCandidate, type PackNote, type PackStatus } from "./pack-gate.ts";
import type { JobConfig } from "./schema.ts";

export const MODULE_MANIFEST_FILE = "dodd.module.yaml";

export const ModuleConfigFieldSchema = z
  .object({
    description: z.string().optional(),
    required: z.boolean().default(false),
    default: z.unknown().optional(),
  })
  .strict();

export const ModuleManifestSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    version: z.string().optional(),
    dashboardProvider: z.object({
      version: z.literal(1),
      entry: z.string().min(1),
    }).strict().optional(),
    dashboardStartup: z.object({
      version: z.literal(1),
      entry: z.string().min(1),
      stopEntry: z.string().min(1).optional(),
    }).strict().optional(),
    launchAdapter: z.object({
      version: z.literal(1),
      entry: z.string().min(1),
      buildEntry: z.string().min(1).optional(),
    }).strict().optional(),
    /** Values the module's jobs read; supplied by dodd.config.yaml modules.<name>.config. */
    config: z.record(z.string(), ModuleConfigFieldSchema).default({}),
    requires: z
      .object({
        /** Env keys (names only) the module's scripts expect in the workspace .env files. */
        secrets: z.array(z.string()).default([]),
        /** Logical capabilities (e.g. slack.read_channel) the module's Claude jobs use. */
        capabilities: z.array(z.string()).default([]),
        /**
         * The core versions the module works with, e.g. ">=0.3.0" or ">=0.3.0 <0.5.0".
         * A core outside the range skips the module and reports it. Cores before
         * 0.3.0 reject the key, so packs add it only once every install is on 0.3.0.
         */
        core: z.string().optional(),
      })
      .strict()
      .prefault({}),
    /**
     * What the module adds to the dashboard (see moduleContributions). Accepted
     * as-is here and validated separately, so a mistake in a dashboard
     * declaration is reported for that declaration and never stops the
     * module's jobs from being discovered.
     */
    contributes: z.unknown().optional(),
  })
  .strict();

export type ModuleManifest = z.infer<typeof ModuleManifestSchema>;

/**
 * One Inbound source a module declares. Structure only: which reader and
 * renderer names exist is the dashboard's knowledge, so it checks those.
 * `cache` is relative to the workspace's .dodd/cache.
 */
export const InboundContributionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/, "lower-case letters, digits and '-', starting with a letter"),
    label: z.string().min(1),
    order: z.number().optional(),
    reader: z.string().min(1),
    cache: z.string().min(1).optional(),
    renderer: z.string().min(1),
    feed: z.boolean().optional(),
    producer: z.string().min(1).optional(),
    staleAfterHours: z.number().positive().optional(),
    // Where the source renders: an Inbound tab (default), or on Pulse under
    // the job table for health data such as CI builds, which is not mail.
    page: z.enum(["inbound", "pulse"]).optional(),
  })
  .strict();

export type InboundContribution = z.infer<typeof InboundContributionSchema>;

/**
 * One Overview tile. `tile` names one of the dashboard's tile renderers;
 * `source` is an Inbound source id the tile reads. `cache` is still accepted so
 * an old module that declares it parses, but no tile reads it.
 */
export const OverviewContributionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/, "lower-case letters, digits and '-', starting with a letter"),
    title: z.string().min(1),
    order: z.number().optional(),
    tile: z.string().min(1),
    source: z.string().min(1).optional(),
    cache: z.string().min(1).optional(),
    emptyText: z.string().min(1).optional(),
    action: z.object({ label: z.string().min(1), href: z.string().min(1) }).strict().optional(),
  })
  .strict();

export type OverviewContribution = z.infer<typeof OverviewContributionSchema>;

/** One "Needs you" rule. `rule` names one of the dashboard's attention rules. */
export const AttentionContributionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/, "lower-case letters, digits and '-', starting with a letter"),
    rule: z.string().min(1),
    source: z.string().min(1).optional(),
  })
  .strict();

export type AttentionContribution = z.infer<typeof AttentionContributionSchema>;

/**
 * One page of a pack, in the rail's Packs section (/packs/<pack>/<id>). It
 * shows the sources it lists: ids of `inbound` sources, which then leave the
 * page they would otherwise render on (an Inbound tab, or System). A core
 * that does not know `pages` reports it and keeps those sources where they were.
 */
export const PageContributionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/, "lower-case letters, digits and '-', starting with a letter"),
    label: z.string().min(1),
    order: z.number().optional(),
    description: z.string().min(1).optional(),
    sources: z.array(z.string().min(1)).default([]),
    snapshot: z.boolean().optional(),
    today: z.boolean().optional(),
  })
  .strict()
  .refine(p => p.snapshot ? p.sources.length === 0 : p.sources.length > 0,
    "Choose a snapshot page or a nonempty list of sources")
  .refine(p => !p.today || p.snapshot, "A Today summary requires a snapshot page");

export type PageContribution = z.infer<typeof PageContributionSchema>;

/**
 * A background service or launcher a module registers (e.g. a tunnel or gateway).
 * `check`, `prepare`, and `start` expand {{workspace}}, {{core}}, {{module}}, {{port}}.
 */
export const ServiceContributionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/, "lower-case letters, digits and '-', starting with a letter"),
    label: z.string().min(1),
    order: z.number().optional(),
    check: z.string().min(1).optional(),
    prepare: z.string().min(1).optional(),
    start: z.string().min(1),
    cwd: z.enum(["module", "workspace"]).optional(),
  })
  .strict();

export type ServiceContribution = z.infer<typeof ServiceContributionSchema>;

export interface ModuleContributions {
  inbound: InboundContribution[];
  overview: OverviewContribution[];
  attention: AttentionContribution[];
  pages: PageContribution[];
  services: ServiceContribution[];
  /** One line per rejected declaration or unknown key, by kind ("module" for the block itself). */
  problems: { kind: ContributionKind | "module"; message: string }[];
}

const CONTRIBUTION_SCHEMAS = {
  inbound: InboundContributionSchema,
  overview: OverviewContributionSchema,
  attention: AttentionContributionSchema,
  pages: PageContributionSchema,
  services: ServiceContributionSchema,
} as const;
export type ContributionKind = keyof typeof CONTRIBUTION_SCHEMAS;
const CONTRIBUTION_KINDS = Object.keys(CONTRIBUTION_SCHEMAS) as ContributionKind[];

/** Parse a module's `contributes:` block, keeping every valid declaration. */
export function moduleContributions(info: Pick<ModuleInfo, "name" | "manifest">): ModuleContributions {
  const out: ModuleContributions = { inbound: [], overview: [], attention: [], pages: [], services: [], problems: [] };
  const raw = info.manifest.contributes;
  if (raw === undefined || raw === null) return out;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    out.problems.push({ kind: "module", message: `${info.name}: contributes must be a mapping (e.g. contributes: { inbound: [...] })` });
    return out;
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(CONTRIBUTION_KINDS as string[]).includes(key)) {
      out.problems.push({ kind: "module", message: `${info.name}: unknown contribution '${key}' (known: ${CONTRIBUTION_KINDS.join(", ")})` });
      continue;
    }
    const kind = key as ContributionKind;
    if (!Array.isArray(value)) {
      out.problems.push({ kind, message: `${info.name}: contributes.${kind} must be a list` });
      continue;
    }
    value.forEach((item, i) => {
      const r = CONTRIBUTION_SCHEMAS[kind].safeParse(item);
      if (r.success) (out[kind] as unknown[]).push(r.data);
      else out.problems.push({ kind, message: `${info.name}: contributes.${kind}[${i}]: ${formatZodError(r.error).replace(/\n/g, "; ")}` });
    });
  }
  return out;
}

export interface ModuleInfo {
  name: string;
  dir: string;
  root: string;
  manifest: ModuleManifest;
  /** In a contract pack: the job folders its manifest declares as active `job` contributions. Unset: every job folder. */
  jobs?: string[];
}

export interface ModuleDiscovery {
  modules: ModuleInfo[];
  jobs: JobConfig[];
  errors: JobConfigError[];
  /** Not errors: packs not installed here, and leftover "off" overrides (`kind: "stale-override"`). */
  notes: PackNote[];
}

export interface DiscoverModulesOptions {
  /** Folders of module folders, scanned in order. Missing folders are skipped. */
  moduleRoots: string[];
  /** Folders of bare job folders with no manifest (module name "legacy"). */
  legacyJobDirs?: string[];
  /** Code root, for exec paths with base: code. */
  codeRoot: string;
  /** The workspace, for the pack host gate (see ListModulesOptions.workspaceRoot). */
  workspaceRoot?: string;
}

function loadManifest(dir: string): ModuleManifest {
  const { path } = manifestFileOf(dir);
  const result = ModuleManifestSchema.safeParse(parseYaml(readFileSync(path, "utf8")) ?? {});
  if (!result.success) throw new Error(`Invalid module manifest at ${path}:\n${formatZodError(result.error)}`);
  return result.data;
}

export interface ListModulesOptions {
  /** This core's version, checked against each manifest's requires.core. Null or unset: not checked. */
  coreVersion?: string | null;
  /**
   * The workspace. When set, modules in a contract pack (a dodd.pack.yaml with `schema: dodd.pack/1`)
   * are listed only while the pack host resolves the pack active (pack-gate.ts). Unset: no gate.
   */
  workspaceRoot?: string;
  /** The core checkout. Its own modules are never a pack. Unset: the core folder is treated like any other folder. */
  coreRoot?: string;
  /** A pack lock read instead of the workspace's: the updater's candidate lock. Unset: the workspace's lock. */
  lockFile?: string | null;
}

/**
 * Every installed module under the given roots, manifests only (no job
 * configs are read). Cheap enough for the dashboard to call per request.
 */
export function listModules(moduleRoots: string[], opts: ListModulesOptions = {}): { modules: ModuleInfo[]; errors: JobConfigError[]; packs: PackStatus[]; notes: PackNote[]; packErrors: JobConfigError[] } {
  const modules: ModuleInfo[] = [];
  const errors: JobConfigError[] = [];
  // Every module folder first. The pack gate decides on all of them before any is dropped for requires.core, a parse
  // error or a name mismatch, so it sees the modules a lock records even when discovery would skip them.
  const found: { root: string; entry: string; dir: string; mf: ReturnType<typeof manifestFileOf> }[] = [];
  for (const root of moduleRoots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root).sort()) {
      const dir = join(root, entry);
      if (!statSync(dir).isDirectory()) continue;
      // dodd.module.yaml, or the pre-rename jarvis.module.yaml (packs not yet renamed).
      const mf = manifestFileOf(dir);
      if (mf.exists) found.push({ root, entry, dir, mf });
    }
  }
  const gate = opts.workspaceRoot
    ? gateCandidates(
      found.map(({ root, entry, dir }): GateCandidate => {
        const [name, ...aliases] = moduleNamesOfFolder(dir);
        return { name, root, dir, aliases: aliases.filter((a) => a !== name) };
      }),
      { workspaceRoot: opts.workspaceRoot, coreRoot: opts.coreRoot, coreVersion: opts.coreVersion, lockFile: opts.lockFile },
    )
    : null;
  for (const { root, entry, dir, mf } of found) {
    if (gate?.byDir.get(folderKey(dir))?.held) continue;
    if (mf.both) {
      errors.push({
        job: `module:${entry}`,
        configPath: mf.path,
        message: `module folder '${entry}' has both dodd.module.yaml and jarvis.module.yaml; delete the old one`,
      });
      continue;
    }
    let manifest: ModuleManifest;
    try {
      manifest = loadManifest(dir);
    } catch (e) {
      errors.push({ job: `module:${entry}`, configPath: mf.path, message: (e as Error).message });
      continue;
    }
    if (manifest.name !== entry) {
      errors.push({
        job: `module:${entry}`,
        configPath: mf.path,
        message: `module folder '${entry}' does not match its manifest name '${manifest.name}'`,
      });
      continue;
    }
    const range = manifest.requires.core;
    if (range && opts.coreVersion) {
      let ok: boolean;
      try {
        ok = satisfiesRange(opts.coreVersion, range);
      } catch (e) {
        errors.push({ job: `module:${entry}`, configPath: mf.path, message: `module '${entry}': requires.core: ${(e as Error).message}` });
        continue;
      }
      if (!ok) {
        errors.push({
          job: `module:${entry}`,
          configPath: mf.path,
          message: `module '${entry}' needs core ${range}, this core is ${opts.coreVersion}: skipped (upgrade the core, docs/shipping.md)`,
        });
        continue;
      }
    }
    modules.push({ name: manifest.name, dir, root, manifest });
  }
  const providers = gate ? applyContributionGate(modules, gate) : { modules, errors: [] as JobConfigError[], notes: [] as PackNote[] };
  const gateErrors = gate ? [...gate.errors, ...providers.errors] : [];
  const unique: ModuleInfo[] = [];
  for (const m of providers.modules) {
    const dup = unique.find((u) => u.name === m.name);
    if (dup) {
      errors.push({
        job: `module:${m.name}`,
        configPath: manifestFileOf(m.dir).path,
        message: `module '${m.name}' is also installed at ${dup.dir}; the first one wins`,
      });
      continue;
    }
    unique.push(m);
  }
  return { modules: unique, errors: [...errors, ...gateErrors], packs: gate?.packs ?? [], notes: [...(gate?.notes ?? []), ...providers.notes], packErrors: gateErrors };
}

/** Discover every module under the given roots and every job inside them. */
export function discoverModules(opts: DiscoverModulesOptions): ModuleDiscovery {
  const jobs: JobConfig[] = [];
  const { modules, errors, notes } = listModules(opts.moduleRoots, { coreVersion: coreVersion(opts.codeRoot), workspaceRoot: opts.workspaceRoot, coreRoot: opts.codeRoot });

  for (const { manifest, dir, jobs: allowedJobs } of modules) {
    const found = discoverJobs(join(dir, "jobs"), { module: manifest.name, codeRoot: opts.codeRoot });
    // A contract pack's undeclared or switched-off job folders are left out (the contribution gate reports them).
    if (allowedJobs) {
      const allowed = new Set(allowedJobs);
      found.jobs = found.jobs.filter((j) => allowed.has(basename(j.defDir)));
      found.errors = found.errors.filter((e) => allowed.has(basename(dirname(e.configPath))));
    }
    // A job may only use capabilities its module declares, so the manifest
    // is an honest list of what installing the module requires.
    const declared = new Set(manifest.requires.capabilities);
    for (const job of found.jobs) {
      const undeclared = job.capabilities.filter((c) => !declared.has(c));
      if (undeclared.length) {
        errors.push({
          job: job.name,
          configPath: join(job.defDir, "config.yaml"),
          message: `job '${job.name}' uses capabilities its module '${manifest.name}' does not declare in requires.capabilities: ${undeclared.join(", ")}`,
        });
      } else {
        jobs.push(job);
      }
    }
    errors.push(...found.errors);
  }

  for (const dir of opts.legacyJobDirs ?? []) {
    const found = discoverJobs(dir, { module: "legacy", codeRoot: opts.codeRoot });
    jobs.push(...found.jobs);
    errors.push(...found.errors);
  }

  // Job names are the key for run-state, dodd.config.yaml and content/ops-runs:
  // a second definition with the same name would silently shadow the first.
  const seen = new Map<string, JobConfig>();
  const unique: JobConfig[] = [];
  for (const j of jobs) {
    const prev = seen.get(j.name);
    if (prev) {
      errors.push({
        job: j.name,
        configPath: join(j.defDir, "config.yaml"),
        message: `job '${j.name}' is also defined at ${prev.defDir}; the first one wins`,
      });
      continue;
    }
    seen.set(j.name, j);
    unique.push(j);
  }
  unique.sort((a, b) => a.name.localeCompare(b.name));
  return { modules, jobs: unique, errors, notes };
}
