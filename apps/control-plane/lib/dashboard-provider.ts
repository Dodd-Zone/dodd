import fs from "node:fs";
import path from "node:path";
import * as moduleBuiltin from "node:module";
import type { ModuleInfo } from "@dodd/jobs";
import type { SourceResult } from "./data/inbound";
import type { AttentionItem } from "./data/attention";
import { messageOf } from "./data/read-error";
import { parseDashboardTable, parseTaskChip, TASK_CHIPS_MAX } from "./dashboard-table";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";

/** One Needs-you row from a provider. `key` tells rows of one rule apart when it returns several. */
export type ProviderAttentionItem = Omit<AttentionItem, "id" | "source"> & { key?: string };

/** The task fields a provider sees when it is asked for chips. */
export interface TaskChipQuery {
  id: string;
  key?: string;
  repo?: string;
  branch?: string;
  worktree?: string;
  pr?: string;
  status: string;
}

/** The most items one attention call may return. ATTENTION_SHOWN of them are listed. */
export const ATTENTION_MAX_ITEMS = 200;
const ATTENTION_KEY = /^[A-Za-z0-9._:-]{1,80}$/;

export interface DashboardProvider {
  readSource?(id: string): Promise<SourceResult>;
  cachedSource?(id: string): SourceResult | null;
  presentRows?(id: string, source: SourceResult): SourceResult;
  /** One item, several (each with a distinct `key`), or none. */
  attention?(id: string, source: SourceResult | null): ProviderAttentionItem | ProviderAttentionItem[] | null;
  /** Chips for tasks, by task id: a cached, synchronous read (never a network call). */
  taskChips?(tasks: TaskChipQuery[]): Record<string, DashboardTaskChip[]>;
}

/** Optional as `worktree` on a row of a provider's source: facts, not words, about one git worktree. The core
 *  checks each value where it uses them (lib/project-worktrees.ts). */
export interface WorktreeFact {
  repo: string;
  /** The project the repository belongs to (its key, name or alias), null when the pack knows none. */
  project: string | null;
  branch: string | null;
  path: string;
  /** Uncommitted files, and commits on no remote; null when not known. */
  changed: number | null;
  unpushed: number | null;
  /** Nothing is left to land. */
  merged: boolean;
  /** The pack's cleanup rule would remove it. */
  removable: boolean;
  /** Its folder is gone. */
  missing: boolean;
  task: string | null;
  session: string | null;
  /** The last commit, null when the pack's scan does not know it. */
  changedAt: string | null;
}
/** Optional as `worktreeFacts` on a source result whose rows carry WorktreeFact: it tells a scan that is not there
 *  yet (no `fetchedAt`, nothing unread) from one that could not be read. `unread` holds sentences without paths. */
export interface WorktreeFactsNote {
  unread: string[];
}

export interface ProviderContext {
  workspace: string;
  cacheDir: string;
  config: Record<string, unknown>;
}

// Indirection keeps the dashboard bundler from rewriting installed package paths.
const requireProvider: NodeJS.Require = Reflect.get(moduleBuiltin, "createRequire")(import.meta.url);
const loaded = new Map<string, DashboardProvider>();
/** One that failed is not started again with every look at the packs, which pages take every few seconds: what it had begun before it failed
 *  would begin each time. It is tried again once its file has changed, and after a minute. */
const FAILED_MS = 60_000;
const failed = new Map<string, { stamp: string; at: number; error: unknown }>();
/** The longest `detail` a source result keeps (a failure message, not a log). */
const DETAIL_MAX = 4000;

/** Runs the pack's own code. */
function begin(file: string, context: ProviderContext): DashboardProvider {
  const exports = requireProvider(file);
  if (exports.version !== 1 || typeof exports.createDashboardProvider !== "function") {
    throw new Error("Dashboard provider must export version 1 and createDashboardProvider.");
  }
  const provider = exports.createDashboardProvider(context) as DashboardProvider;
  if (!provider ||
      (provider.readSource !== undefined && typeof provider.readSource !== "function") ||
      (provider.cachedSource !== undefined && typeof provider.cachedSource !== "function") ||
      (provider.presentRows !== undefined && typeof provider.presentRows !== "function") ||
      (provider.attention !== undefined && typeof provider.attention !== "function") ||
      (provider.taskChips !== undefined && typeof provider.taskChips !== "function") ||
      Boolean(provider.readSource) !== Boolean(provider.cachedSource) ||
      (!provider.readSource && !provider.presentRows)) {
    throw new Error("Dashboard provider must implement readSource and cachedSource together, or presentRows.");
  }
  return provider;
}

/** Installed providers run with the same trust as installed Node jobs. Restart to reload code. */
export function loadDashboardProvider(module: ModuleInfo, context: ProviderContext): DashboardProvider | null {
  const declaration = module.manifest.dashboardProvider;
  if (!declaration) return null;
  let packageRoot = module.dir;
  while (!fs.existsSync(path.join(packageRoot, "package.json"))) {
    const parent = path.dirname(packageRoot);
    if (parent === packageRoot) throw new Error("Dashboard provider needs a package.json root.");
    packageRoot = parent;
  }
  let file: string;
  try {
    file = fs.realpathSync(path.resolve(module.dir, declaration.entry));
  } catch (err) {
    throw new Error(`The file that dashboardProvider.entry names can't be opened (${(err as NodeJS.ErrnoException).code}).`);
  }
  const root = fs.realpathSync(packageRoot);
  if (!file.startsWith(root + path.sep) || path.extname(file) !== ".cjs") {
    throw new Error("Dashboard provider must be a .cjs file inside its package.");
  }
  const key = JSON.stringify([file, context]);
  const prior = loaded.get(key);
  if (prior) return prior;
  const { mtimeMs, size } = fs.statSync(file);
  const stamp = `${mtimeMs}/${size}`;
  const before = failed.get(key);
  if (before?.stamp === stamp && Math.abs(Date.now() - before.at) < FAILED_MS) throw before.error;
  let provider: DashboardProvider;
  try {
    provider = begin(file, context);
    failed.delete(key);
  } catch (error) {
    failed.set(key, { stamp, at: Date.now(), error });
    delete requireProvider.cache[file]; // nothing uses it, and the next try takes the file as it is then
    throw error;
  }
  const validateSource = (source: SourceResult): SourceResult => {
    if (!source || !Array.isArray(source.rows) || typeof source.cached !== "boolean" ||
        source.rows.some(row => !row || typeof row.key !== "string" || typeof row.type !== "string")) {
      throw new Error("Dashboard provider returned an invalid source result.");
    }
    // `detail` is the provider's raw message behind `error`: kept as bounded text, dropped when it is not text.
    if (source.detail !== undefined) source = { ...source, detail: typeof source.detail === "string" ? source.detail.slice(0, DETAIL_MAX) : undefined };
    // The same for `hint`. An `error` that is not text is still a failure, unless it says that there is none.
    if (source.hint !== undefined && typeof source.hint !== "string") source = { ...source, hint: undefined };
    if (source.error !== undefined && typeof source.error !== "string") source = { ...source, error: source.error ? messageOf(source.error) : undefined };
    if (source.table !== undefined) {
      source = { ...source, table: parseDashboardTable(source.table) };
      if (source.rows.some(row => !Object.hasOwn(source.table!.items, row.key))) {
        throw new Error("Dashboard table is missing a source row.");
      }
    }
    return source;
  };
  const checked: DashboardProvider = {
    readSource: provider.readSource ? async id => validateSource(await provider.readSource!(id)) : undefined,
    cachedSource: provider.cachedSource ? id => {
      const source = provider.cachedSource!(id);
      return source === null ? null : validateSource(source);
    } : undefined,
    presentRows: provider.presentRows
      ? (id, source) => validateSource(provider.presentRows!(id, source)) : undefined,
    attention: provider.attention ? (id, source) => {
      const result = provider.attention!(id, source);
      const items = Array.isArray(result) ? result : result ? [result] : [];
      if (items.length > ATTENTION_MAX_ITEMS) throw new Error(`Dashboard provider returned more than ${ATTENTION_MAX_ITEMS} attention items.`);
      const keys = new Set<string>();
      for (const item of items) {
        if (!item || !["critical", "attention", "notice"].includes(item.severity) ||
            typeof item.title !== "string" || typeof item.reason !== "string" || typeof item.href !== "string") {
          throw new Error("Dashboard provider returned an invalid attention item.");
        }
        if (Array.isArray(result) && (typeof item.key !== "string" || !ATTENTION_KEY.test(item.key) || keys.has(item.key))) {
          throw new Error("Each attention item in a list needs its own key (letters, digits, . _ : -).");
        }
        if (item.key !== undefined) keys.add(item.key);
      }
      return Array.isArray(result) ? items : result;
    } : undefined,
    taskChips: provider.taskChips ? tasks => {
      const asked = new Set(tasks.map(t => t.id));
      const result = provider.taskChips!(tasks);
      if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Dashboard provider returned invalid task chips.");
      const out: Record<string, DashboardTaskChip[]> = {};
      for (const [id, chips] of Object.entries(result)) {
        if (!asked.has(id)) continue;
        if (!Array.isArray(chips) || chips.length > TASK_CHIPS_MAX) throw new Error(`Task chips: at most ${TASK_CHIPS_MAX} per task.`);
        out[id] = chips.map(parseTaskChip);
      }
      return out;
    } : undefined,
  };
  loaded.set(key, checked);
  return checked;
}

