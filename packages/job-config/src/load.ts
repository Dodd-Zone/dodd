// Loader + discovery for scheduled-job definitions.
//
// loadJobConfig(path)   — parse + validate one config.yaml (throws on invalid);
//                         records the definition folder and module on the result.
// discoverJobs(dir)     — load every <dir>/<job>/config.yaml, return the valid jobs
//                         plus a per-job error list so the scheduler can run the
//                         good jobs and surface the bad ones. Module-level
//                         discovery across roots lives in modules.ts.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isVolumeFolder } from "@dodd/core-lib";
import { parse } from "yaml";
import { ZodError } from "zod";
import { JobConfigSchema, type JobConfig } from "./schema.ts";

export function formatZodError(err: ZodError): string {
  return err.issues
    .map((i) => `  - ${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`)
    .join("\n");
}

/** Every file of a job, a module or the workspace. Errors only, and never "silent": a damaged file would then be accepted. */
export const parseYaml = (text: string): unknown => parse(text, { logLevel: "error" });

export function loadJobConfig(configPath: string, module = ""): JobConfig {
  const raw = parseYaml(readFileSync(configPath, "utf8"));
  const result = JobConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid job config at ${configPath}:\n${formatZodError(result.error)}`);
  }
  return { ...result.data, defDir: dirname(configPath), module } as JobConfig;
}

export interface JobConfigError {
  job: string;
  configPath: string;
  message: string;
  /** Only one part of a module is refused, such as a job or a page: the module itself is loaded. */
  part?: true;
}

export interface DiscoveryResult {
  jobs: JobConfig[];
  errors: JobConfigError[];
}

export interface DiscoverJobsOptions {
  /** Module name recorded on each job (default ""). */
  module?: string;
  /** Code root, for checking exec paths with base: code. Those checks are skipped without it. */
  codeRoot?: string;
}

// Node flags whose next argument is a value, not the script.
const NODE_VALUE_FLAGS = new Set(["--import", "--require", "-r", "--loader", "--experimental-loader"]);

/**
 * Problems a schema-valid definition can still have once it sits in a folder:
 * the folder name must be the job name (run-state, dodd.config.yaml and
 * content/ops-runs are keyed by it), a Claude job needs its prompt.md, and a
 * node job's cwd and script must exist. Catching these at discovery turns a
 * broken move into an invalid card instead of a failed run hours later.
 */
function placementProblems(cfg: JobConfig, folder: string, codeRoot?: string): string[] {
  const out: string[] = [];
  if (cfg.name !== folder) out.push(`folder '${folder}' does not match the job name '${cfg.name}'`);
  if (cfg.runner === "claude" && !existsSync(join(cfg.defDir, "prompt.md"))) {
    out.push(`runner: claude needs ${join(cfg.defDir, "prompt.md")}`);
  }
  if (cfg.runner === "node" && cfg.exec && (cfg.exec.base === "job" || codeRoot)) {
    const base = cfg.exec.base === "job" ? cfg.defDir : (codeRoot as string);
    const cwd = cfg.exec.cwd ? join(base, cfg.exec.cwd) : base;
    if (!existsSync(cwd)) {
      out.push(`exec cwd does not exist: ${cwd}`);
    } else if (cfg.exec.command === "node") {
      const args = cfg.exec.args;
      let script: string | undefined;
      for (let i = 0; i < args.length; i++) {
        if (NODE_VALUE_FLAGS.has(args[i])) {
          i++;
          continue;
        }
        if (args[i].startsWith("-")) continue;
        script = args[i];
        break;
      }
      if (script && !existsSync(join(cwd, script))) out.push(`exec script does not exist: ${join(cwd, script)}`);
    }
  }
  return out;
}

/** Discover every <job>/config.yaml directly under `definitionsDir`. */
export function discoverJobs(definitionsDir: string, opts: DiscoverJobsOptions = {}): DiscoveryResult {
  const jobs: JobConfig[] = [];
  const errors: JobConfigError[] = [];
  if (!existsSync(definitionsDir)) return { jobs, errors };
  for (const entry of readdirSync(definitionsDir)) {
    if (isVolumeFolder(entry)) continue;
    const dir = join(definitionsDir, entry);
    // As in module discovery, only a readable definition is a candidate.
    const configPath = join(dir, "config.yaml");
    if (!existsSync(configPath)) continue;
    try {
      const cfg = loadJobConfig(configPath, opts.module ?? "");
      const problems = placementProblems(cfg, entry, opts.codeRoot);
      if (problems.length) {
        errors.push({ job: entry, configPath, message: `Invalid job definition at ${configPath}:\n  - ${problems.join("\n  - ")}` });
        continue;
      }
      jobs.push(cfg);
    } catch (e) {
      errors.push({ job: entry, configPath, message: (e as Error).message });
    }
  }
  jobs.sort((a, b) => a.name.localeCompare(b.name));
  return { jobs, errors };
}
