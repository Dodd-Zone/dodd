// Prompt templating: fill a job's prompt.md from its module config and the
// workspace before Claude reads it, so org- and person-specific values live in
// dodd.config.yaml instead of in prompt text.
//
// Placeholders (exact forms only; any other brace is left alone):
//   {{config.<key>}}     modules.<module>.config.<key> in dodd.config.yaml,
//                        falling back to the manifest's config.<key>.default
//   {{workspace.<path>}} root, identity.name, identity.email, identity.initials
//   {{capability.<name>}} the tool ID this machine maps the capability to
//                        (dodd.config.yaml capabilities:), for prompts that
//                        name a tool
//   {{date}}             the run's date (YYYY-MM-DD, job timezone)
//
// A prompt with no placeholders is used as-is from its definition folder. One
// with placeholders is rendered to <workspace>/.dodd/jobs/prompts/<job>.md
// for each run, and Claude is pointed at that copy. Any value that cannot be
// resolved fails the run before Claude starts; literal braces never reach it.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadWorkspaceConfig, resolveModuleConfig, type JobConfig, type ModuleInfo } from "@dodd/job-config";

const PLACEHOLDER = /\{\{\s*(?:(config|workspace|capability)\.([A-Za-z0-9_.-]+)|(date))\s*\}\}/g;

export interface RenderContext {
  workspaceRoot: string;
  workspaceConfigPath?: string;
  /** <workspace>/.dodd/jobs; rendered prompts go in its prompts/ folder. */
  jobsDir: string;
  modules: ModuleInfo[];
  date: string;
}

export interface RenderedPrompt {
  /** Path to hand Claude: relative to the workspace when inside it, else absolute. */
  promptPath: string | null; // null = no placeholders, use the definition's prompt.md
  /** The text Claude will read. */
  text: string;
}

function lookup(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const part of dotted.split(".")) {
    if (cur === null || typeof cur !== "object" || !(part in (cur as Record<string, unknown>))) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function format(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** The module config a job sees: manifest defaults overlaid by dodd.config.yaml. */
export function moduleConfigFor(cfg: JobConfig, ctx: Pick<RenderContext, "workspaceRoot" | "workspaceConfigPath" | "modules">) {
  const manifest = ctx.modules.find((m) => m.name === cfg.module)?.manifest;
  return resolveModuleConfig(cfg.module, manifest, loadWorkspaceConfig(ctx.workspaceRoot, ctx.workspaceConfigPath));
}

/** Render a Claude job's prompt; throws with every missing value listed.
 *  `appendix` (answers to the job's earlier questions) is added at the end and
 *  forces a rendered copy even when the prompt has no placeholders. */
export function renderPrompt(cfg: JobConfig, ctx: RenderContext, appendix = ""): RenderedPrompt {
  const configured = typeof (cfg as JobConfig & { promptFile?: unknown }).promptFile === "string"
    ? (cfg as JobConfig & { promptFile: string }).promptFile
    : null;
  const source = configured ? join(ctx.workspaceRoot, configured) : join(cfg.defDir, "prompt.md");
  const template = readFileSync(source, "utf8");
  const manifest = ctx.modules.find((m) => m.name === cfg.module)?.manifest;
  const config = moduleConfigFor(cfg, ctx);
  const ws = loadWorkspaceConfig(ctx.workspaceRoot, ctx.workspaceConfigPath);
  const workspace = { root: ctx.workspaceRoot, identity: ws.config.identity ?? {} };

  const missing = new Set<string>();
  for (const [k, field] of Object.entries(manifest?.config ?? {})) {
    if (field.required && config[k] === undefined) missing.add(`config.${k}`);
  }
  // Multi-line values (a list of channels) take the template's line endings,
  // so a CRLF prompt does not end up with mixed endings.
  const eol = template.includes("\r\n") ? "\r\n" : "\n";
  let used = false;
  const text = template.replace(PLACEHOLDER, (whole, scope: string | undefined, key: string | undefined, date: string | undefined) => {
    used = true;
    if (date) return ctx.date;
    // Capability names contain dots (slack.read_channel), so they are a direct
    // key into the map, not a path.
    const value =
      scope === "capability"
        ? ws.config.capabilities?.[key as string]
        : lookup(scope === "config" ? config : workspace, key as string);
    if (value === undefined || value === null) {
      missing.add(`${scope}.${key}`);
      return whole;
    }
    return format(value).replace(/\r?\n/g, eol);
  });
  if (missing.size) {
    const hints = [...missing].map((m) =>
      m.startsWith("config.")
        ? `${m} (set modules.${cfg.module}.config.${m.slice(7)} in dodd.config.yaml)`
        : `${m} (set it in dodd.config.yaml)`,
    );
    throw new Error(`prompt for '${cfg.name}' has unresolved values: ${hints.join("; ")}`);
  }
  if (!used && !appendix) return { promptPath: configured ? source : null, text };

  const final = appendix ? `${text.replace(/\s+$/, "")}${appendix.replace(/\r?\n/g, eol)}` : text;
  const dir = join(ctx.jobsDir, "prompts");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const out = join(dir, `${cfg.name}.md`);
  writeFileSync(out, final);
  const rel = relative(ctx.workspaceRoot, out);
  return { promptPath: (rel.startsWith("..") ? out : rel).replace(/\\/g, "/"), text: final };
}
