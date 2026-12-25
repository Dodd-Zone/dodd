import "server-only";

// What the packs hold that are loaded: their pages, their modules with their jobs, their config and the names of the secrets they need.
// Secret values never reach the page; even their presence is not checked, since each pack script loads its own env file
// (docs/modules-and-packs.md). Every store is read once for all packs.

import path from "node:path";
import { discoverJobDefinitions } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks, type PackInfo } from "@/lib/data/packs";
import { contributions } from "@/lib/data/contributions";
import { inside, real } from "@/lib/data/version-sources";
import { withShownId } from "@/lib/format/invalid-file";
import { jobsWithState } from "@/lib/jobs";
import type { JobState } from "@/lib/types";
import type { PackFacts } from "@/lib/version-rows";

export interface PackJob extends Pick<JobState, "cron" | "nextDueAt"> {
  name: string;
  timezone?: string;
  /** Null: the scheduler doesn't know it yet. */
  enabled: boolean | null;
  last: { status: string; at: string } | null;
}

export interface LoadedPacks {
  /** Each with the folder where it really is: moduleRoots may name a link to it. */
  packs: PackInfo[];
  /** By the pack's folder: two packs without a manifest can have one id. */
  jobs: Record<string, PackJob[]>;
  /** By the module's name. */
  config: Record<string, Record<string, unknown>>;
  /** By the pack's folder. */
  facts: Record<string, PackFacts>;
  /** By the pack's folder: the titles of its cards for the start page that Overview replaced. They are accepted, and drawn nowhere. */
  cards: Record<string, string[]>;
  /** Why the jobs could not be read; the pages and the settings are there all the same. */
  jobsError: string | null;
  /** Every module and job that is not loaded because its file is not right, with the file. */
  problems: { module: string; message: string; file: string; /** The check of the packs holds a whole pack, in its own words. */ held: boolean }[];
}

export function loadedPacks(): LoadedPacks {
  const packs = listPacks().map((p) => ({ ...p, dir: path.normalize(real(p.dir)) }));
  let jobsError: string | null = null;
  let defs: ReturnType<typeof discoverJobDefinitions> | null = null;
  let state = new Map<string, ReturnType<typeof jobsWithState>[number]>();
  try {
    defs = discoverJobDefinitions(ROOT, WORKSPACE_ROOT);
    state = new Map(packs.length ? jobsWithState().map((j) => [j.name, j]) : []);
  } catch (err) {
    jobsError = err instanceof Error ? err.message : String(err);
  }
  const { config, overview } = contributions();
  const cardsOf = (pack: PackInfo) => [...overview.filter((card) => pack.modules.some((m) => m.name === card.module)).map((card) => card.title), ...pack.pages.filter((p) => p.today).map((p) => p.label)];
  const jobs = Object.fromEntries(packs.map((pack) => [pack.dir, (defs?.jobs ?? []).filter((d) => pack.modules.some((m) => m.name === d.module)).map(({ name }): PackJob => {
    const s = state.get(name);
    return { name, enabled: s ? s.enabled : null, cron: s?.cron ?? null, timezone: s?.timezone, nextDueAt: s?.nextDueAt ?? null, last: s?.lastRun ? { status: s.lastRun.status, at: s.lastRun.startedAt } : null };
  })]));
  const unread = (dir: string) => (defs?.errors ?? []).filter((e) => path.basename(e.configPath) === "config.yaml" && inside(dir, real(e.configPath))).length;
  return {
    packs,
    jobs,
    config,
    cards: Object.fromEntries(packs.map((pack) => [pack.dir, cardsOf(pack)])),
    jobsError,
    problems: (defs?.errors ?? []).map(withShownId).map((e) => ({ module: e.job.replace(/^(module|packs?):/, ""), message: e.message, file: e.configPath, held: /^packs?:/.test(e.job) })),
    facts: Object.fromEntries(packs.map((pack) => [pack.dir, { pages: pack.pages.length, jobs: jobsError ? null : jobs[pack.dir]!.length, jobsOn: jobs[pack.dir]!.filter((j) => j.enabled).length, jobsUnread: unread(pack.dir) }])),
  };
}
