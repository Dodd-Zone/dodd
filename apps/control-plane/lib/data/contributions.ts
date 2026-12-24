import "server-only";

// What the installed modules add to the dashboard: whatever they declare under
// `contributes:` in their dodd.module.yaml. The module roots are the
// scheduler's (core modules/ plus dodd.config.yaml moduleRoots), so the
// dashboard and the scheduler agree on what is installed. Declarations are
// validated by lib/inbound-registry.ts and lib/overview-registry.ts.
//
// This runs for the nav badge on every page, so it reads manifests only (never
// job configs) and re-parses them only when one of them, or the workspace
// config that names the roots, has changed.
//
// Problems are kept per page: a bad Overview tile is reported on Overview, not
// on Inbound. A manifest that does not parse at all is reported on both.

import fs from "node:fs";
import path from "node:path";

import { coreVersion } from "@dodd/core-lib";
import { jobSources, listModules, loadWorkspaceConfig, moduleContributions, packGateFiles, resolveModuleConfig, type PageContribution } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT, CACHE_ROOT } from "@/lib/config";
import { loadDashboardProvider, type DashboardProvider } from "@/lib/dashboard-provider";
import { definitionProblem, withoutContent } from "@/lib/format/invalid-file";
import { resolveInboundSources, type InboundSource } from "@/lib/inbound-registry";
import { readableRoots } from "@/lib/readable-roots";
import { resolveAttentionRules, resolveOverviewTiles, type AttentionRule, type OverviewTile } from "@/lib/overview-registry";

export interface Contributions {
  inbound: InboundSource[];
  overview: OverviewTile[];
  attention: AttentionRule[];
  providers: Record<string, DashboardProvider>;
  /** Pack pages (contributes.pages), with the module and module root each came from. */
  pages: { module: string; root: string; decl: PageContribution }[];
  /** Every installed module, the module root it was found in, and the secrets it names. */
  modules: { name: string; root: string; secrets: string[] }[];
  /** Each installed module's effective config (manifest defaults + dodd.config.yaml modules.<name>.config). */
  config: Record<string, Record<string, unknown>>;
  /** One line each, already prefixed with the module (and declaration) it came from. */
  problems: { inbound: string[]; overview: string[] };
}

/** `stamp`: null when a module couldn't be read. Its file can be readable again with the same date, so the next check reads anew. */
let cached: { stamp: string | null; value: Contributions } | null = null;

/** Also when its rights changed, which leaves the time of its content as it was. */
const mtime = (p: string): string => {
  try {
    const { mtimeMs, ctimeMs } = fs.statSync(p);
    return `${mtimeMs}/${ctimeMs}`;
  } catch {
    return "-";
  }
};

function stampOf(moduleRoots: string[]): string {
  const parts = [mtime(path.join(WORKSPACE_ROOT, "dodd.config.yaml"))];
  for (const root of moduleRoots) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(root);
    } catch {
      /* missing root: nothing installed there */
    }
    for (const e of entries.sort()) parts.push(`${e}:${mtime(path.join(root, e, "dodd.module.yaml"))}`);
  }
  // The pack host's inputs: pack manifests, dodd.packs.lock.json and .dodd/machine.yaml (packOverrides).
  for (const f of packGateFiles(WORKSPACE_ROOT, moduleRoots)) {
    let size = "-";
    try { size = String(fs.statSync(f).size); } catch { /* absent */ }
    parts.push(`${mtime(f)}:${size}`);
  }
  return parts.join("|");
}

const line = (p: { module: string; source?: string; id?: string; message: string }) =>
  `${p.module}${p.source || p.id ? ` / ${p.source ?? p.id}` : ""}: ${p.message}`;

/** How long a checked stamp is trusted. One page asks for contributions()
 *  several times (the feed, each source's module config, the Overview), and
 *  each check reads the workspace config and stats every module manifest:
 *  about 25 ms a time on Windows. A manifest edit shows within this window. */
const RECHECK_MS = 2_000;
let checkedAt = 0;

/** Re-check the stamp on the next call. For a change this process just made (a pack switched on or off),
 *  so the page it re-renders already shows it. */
export function recheckContributions(): void {
  checkedAt = 0;
}

export function contributions(): Contributions {
  if (cached && Date.now() - checkedAt < RECHECK_MS) return cached.value;
  const named = jobSources(ROOT, WORKSPACE_ROOT).moduleRoots;
  const moduleRoots = readableRoots(named);
  const stamp = stampOf(moduleRoots);
  checkedAt = Date.now();
  if (cached?.stamp === stamp) return cached.value;

  const { modules, errors } = listModules(moduleRoots, { coreVersion: coreVersion(ROOT), workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT });
  const both = [...errors.map((e) => `${e.job.replace(/^module:/, "")}: ${definitionProblem(e).words}`), ...named.filter((r) => !moduleRoots.includes(r)).map((r) => `${path.basename(path.dirname(r))}: its folder can't be opened`)];
  const problems = { inbound: [...both], overview: [...both] };
  const inboundDecls = [];
  const tileDecls = [];
  const ruleDecls = [];
  const pages: Contributions["pages"] = [];
  for (const m of modules) {
    const c = moduleContributions(m);
    for (const p of c.problems) {
      // A problem with the contributes block itself belongs to every page.
      const words = withoutContent(p.message);
      if (p.kind === "inbound" || p.kind === "module") problems.inbound.push(words);
      if (p.kind === "overview" || p.kind === "attention" || p.kind === "pages" || p.kind === "module") problems.overview.push(words);
    }
    inboundDecls.push(...c.inbound.map((decl) => ({ module: m.name, decl })));
    tileDecls.push(...c.overview.map((decl) => ({ module: m.name, decl })));
    ruleDecls.push(...c.attention.map((decl) => ({ module: m.name, decl })));
    pages.push(...c.pages.map((decl) => ({ module: m.name, root: m.root, decl })));
  }
  const inbound = resolveInboundSources(inboundDecls);
  const ids = inbound.sources.map((s) => s.id);
  const tiles = resolveOverviewTiles(tileDecls, ids);
  const rules = resolveAttentionRules(ruleDecls, ids);
  problems.inbound.push(...inbound.problems.map(line));
  problems.overview.push(...tiles.problems.map(line), ...rules.problems.map(line));

  const ws = loadWorkspaceConfig(WORKSPACE_ROOT);
  const config = Object.fromEntries(modules.map((m) => [m.name, resolveModuleConfig(m.name, m.manifest, ws)]));
  const providers: Record<string, DashboardProvider> = {};
  for (const module of modules) {
    try {
      const provider = loadDashboardProvider(module, {
        workspace: WORKSPACE_ROOT, cacheDir: CACHE_ROOT, config: config[module.name],
      });
      if (provider) providers[module.name] = provider;
    } catch (err) {
      const message = `${module.name}: dashboard provider could not load: ${withoutContent((err as Error).message)}`;
      problems.inbound.push(message);
      problems.overview.push(message);
    }
  }

  // A page source that no module declares is reported where the sources are.
  for (const p of pages) {
    for (const s of p.decl.sources) {
      if (!ids.includes(s)) problems.inbound.push(`${p.module} / page ${p.decl.id}: unknown source '${s}' (known: ${ids.join(", ") || "none"})`);
    }
  }
  const mods = modules.map((m) => ({ name: m.name, root: m.root, secrets: m.manifest.requires?.secrets ?? [] }));

  const value: Contributions = { inbound: inbound.sources, overview: tiles.tiles, attention: rules.rules, providers, pages, modules: mods, config, problems };
  cached = { stamp: errors.length ? null : stamp, value };
  return value;
}

/** One installed module's effective config ({} when the module is not installed). */
export function moduleConfig(name: string): Record<string, unknown> {
  return contributions().config[name] ?? {};
}

/** A config value as a non-empty string, else null. */
export function configString(cfg: Record<string, unknown>, key: string): string | null {
  const v = cfg[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
