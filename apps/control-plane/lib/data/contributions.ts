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

import { coreVersion, isVolumeFolder } from "@dodd/core-lib";
import { LOCK_FILE_NAME, readPacksLockFile } from "@dodd/core-lib/pack-host";
import { jobSources, listModules, loadWorkspaceConfig, moduleContributions, packGateFiles, resolveModuleConfig, type PageContribution } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT, CACHE_ROOT } from "@/lib/config";
import { codeOf, messageOf } from "@/lib/data/read-error";
import { bare, withoutFolders } from "@/lib/data/version-sources";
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
  /** A module, a pack or a declaration could not be used, so a source that isn't here may be in it. */
  sourcesUnread: boolean;
  /** One line each, already prefixed with the module (and declaration) it came from. */
  problems: { inbound: string[]; overview: string[] };
}

/** `stamp`: null when a module or its provider couldn't be read. Its file can be readable again with the same date, so the next check reads anew. */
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

/** A link whose target is gone. */
const leadsNowhere = (file: string): boolean => {
  try {
    return fs.lstatSync(file).isSymbolicLink() && !fs.existsSync(file);
  } catch {
    return false;
  }
};
/** Whether a pack isn't there because this PC never had it: the list that computers share names it, and no link leads to it. It is no fault,
 *  and Versions and updates has a note about it (lib/data/version-sources.ts). */
function neverHere(root: string): boolean {
  const pack = path.basename(root) === "modules" ? path.dirname(root) : root, list = readPacksLockFile(path.join(WORKSPACE_ROOT, LOCK_FILE_NAME));
  return Boolean(list.ok && list.lock?.packs.has(path.basename(pack))) && ![root, pack].some(leadsNowhere);
}

/** Whether the folder of a pack that the settings name isn't there, or a module's folder or file can't be read or is a link to nowhere: the
 *  readers of modules take such a folder for none. */
export function shutModules(): boolean {
  const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes(codeOf(error) ?? "");
  return jobSources(ROOT, WORKSPACE_ROOT).moduleRoots.some((root, i) => {
    try {
      return fs.readdirSync(root).filter((entry) => !isVolumeFolder(entry)).some((entry) => {
        try {
          fs.accessSync(path.join(root, entry, "dodd.module.yaml"), fs.constants.R_OK);
          return false;
        } catch (error) {
          return !missing(error) || (i > 0 && leadsNowhere(path.join(root, entry)));
        }
      });
    } catch (error) {
      // The first is the core's own.
      return !missing(error) || (i > 0 && !neverHere(root));
    }
  });
}

/** Is the file there and closed to us, or does a file stand where one of its folders belongs? "Make a task" (app/api/inbound/promote/route.ts) has the same rule of its own. */
export function closed(file: string): boolean {
  try {
    fs.statSync(file);
    return false;
  } catch (error) {
    // Windows says "not there" for a path below a file, so the folders are asked, up to the first that is there.
    if (!["ENOENT", "ENOTDIR"].includes(codeOf(error) ?? "")) return true;
  }
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    try {
      fs.readdirSync(dir);
      return false;
    } catch (error) {
      if (codeOf(error) !== "ENOENT") return true;
    }
  }
  return false;
}

/** Why sources may be missing although the feed names no problem: the settings say where the packs are, and a folder that may not be opened
 *  reads as none. Without this Inbound with no sources looks like one that never had any, and Review as if nothing waited. The loader of the
 *  settings answers a damaged file with an error, a closed one with silence. */
export function sourcesShut(): string | null {
  const settings = loadWorkspaceConfig(WORKSPACE_ROOT);
  return settings.error || closed(settings.path) ? SOURCE_GAPS.settings : shutModules() ? SOURCE_GAPS.folder : null;
}

/** Why whole sources of Inbound may be missing, so that none of them can be named. */
export const SOURCE_GAPS = {
  settings: "dodd.config.yaml can't be used, so the sources of the packs aren't known. Correct the file, then retry.",
  folder: "The folder or file of a pack or module isn't there or can't be read, so its sources may be missing. Put it back or allow Dodd to read it, then retry.",
  module: "A module doesn't load as it should, so requests may be missing.",
};

const line = (p: { module: string; source?: string; id?: string; message: string }) =>
  `${p.module}${p.source || p.id ? ` / ${p.source ?? p.id}` : ""}: ${p.message}`;

/** How long a checked stamp is trusted. One page asks for contributions()
 *  several times (the feed, each source's module config, the Overview), and
 *  each check reads the workspace config and stats every module manifest:
 *  about 25 ms a time on Windows. A manifest edit shows within this window. */
const RECHECK_MS = 2_000;
let checkedAt = 0;
/** What was shut when the list was checked. Once that changes the list isn't trusted any more: otherwise the reason would be gone before
 *  the sources are back, and a page would take the short list for a whole one. */
let shutThen: string | null = null;

/** Re-check the stamp on the next call. For a change this process just made (a pack switched on or off),
 *  so the page it re-renders already shows it. */
export function recheckContributions(): void {
  checkedAt = 0;
}

export function contributions(): Contributions {
  if (cached && Date.now() - checkedAt < RECHECK_MS && (!shutThen || shutThen === sourcesShut())) return cached.value;
  shutThen = sourcesShut();
  const named = jobSources(ROOT, WORKSPACE_ROOT).moduleRoots;
  const moduleRoots = readableRoots(named);
  const stamp = stampOf(moduleRoots);
  checkedAt = Date.now();
  if (cached?.stamp === stamp) return cached.value;

  const { modules, errors } = listModules(moduleRoots, { coreVersion: coreVersion(ROOT), workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT });
  const said = (list: typeof errors) => list.map(definitionProblem).map((p) => `${p.job.replace(/^module:/, "")}: ${withoutFolders(p.words)}`);
  const both = [...said(errors.filter((e) => !e.part)), ...named.filter((r) => !moduleRoots.includes(r)).map((r) => `${path.basename(path.dirname(r))}: its folder can't be opened`)];
  // A refused job, page or service of a pack hides no source: its module is loaded. The pack's open row under Versions and updates names it.
  const problems = { inbound: [...both], overview: [...both, ...said(errors.filter((e) => e.part))] };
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
  const sourcesUnread = problems.inbound.length > 0; // the problems that come after this hide none
  problems.overview.push(...tiles.problems.map(line), ...rules.problems.map(line));

  const ws = loadWorkspaceConfig(WORKSPACE_ROOT);
  const config = Object.fromEntries(modules.map((m) => [m.name, resolveModuleConfig(m.name, m.manifest, ws)]));
  const providers: Record<string, DashboardProvider> = {};
  let unloaded = false;
  for (const module of modules) {
    try {
      const provider = loadDashboardProvider(module, {
        workspace: WORKSPACE_ROOT, cacheDir: CACHE_ROOT, config: config[module.name],
      });
      if (provider) providers[module.name] = provider;
    } catch (err) {
      unloaded = true;
      const message = `${module.name}: dashboard provider could not load: ${bare(messageOf(err))}`;
      problems.inbound.push(message);
      problems.overview.push(message);
    }
  }

  // A page source that no module declares is reported where the sources are.
  for (const p of pages) {
    for (const s of p.decl.sources) {
      if (!ids.includes(s)) problems.inbound.push(`${p.module} / page ${p.decl.id}: unknown source (known: ${ids.join(", ") || "none"})`);
    }
  }
  const mods = modules.map((m) => ({ name: m.name, root: m.root, secrets: m.manifest.requires?.secrets ?? [] }));

  const value: Contributions = { inbound: inbound.sources, overview: tiles.tiles, attention: rules.rules, providers, pages, modules: mods, config, sourcesUnread, problems };
  cached = { stamp: errors.length || unloaded ? null : stamp, value };
  return value;
}
