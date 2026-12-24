import "server-only";

// What the packs hold that are loaded: their pages, their modules with their jobs, their config and the names of the secrets they need.
// Secret values never reach the page; even their presence is not checked, since each pack script loads its own env file
// (docs/modules-and-packs.md). Every store is read once for all packs.

import { discoverJobDefinitions } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks, type PackInfo } from "@/lib/data/packs";
import { contributions } from "@/lib/data/contributions";
import { jobsWithState } from "@/lib/jobs";
import type { JobState } from "@/lib/types";
import type { PackFacts } from "@/lib/version-rows";

export interface PackJob extends Pick<JobState, "cron" | "timezone" | "nextDueAt"> {
  name: string;
  /** Null: the scheduler doesn't know it yet. */
  enabled: boolean | null;
  last: { status: string; at: string } | null;
}

export interface LoadedPacks {
  packs: PackInfo[];
  /** By the pack's id. */
  jobs: Record<string, PackJob[]>;
  /** By the module's name. */
  config: Record<string, Record<string, unknown>>;
  facts: Record<string, PackFacts>;
  /** Why the jobs could not be read; the pages and the settings are there all the same. */
  jobsError: string | null;
  /** Every module and job that is not loaded because its file is not right, with the file. */
  problems: { module: string; message: string; file: string }[];
}

export function loadedPacks(): LoadedPacks {
  const packs = listPacks();
  let jobsError: string | null = null;
  let defs: ReturnType<typeof discoverJobDefinitions> | null = null;
  let state = new Map<string, ReturnType<typeof jobsWithState>[number]>();
  try {
    defs = discoverJobDefinitions(ROOT, WORKSPACE_ROOT);
    state = new Map(packs.length ? jobsWithState().map((j) => [j.name, j]) : []);
  } catch (err) {
    jobsError = err instanceof Error ? err.message : String(err);
  }
  const jobs = Object.fromEntries(packs.map((pack) => [pack.id, (defs?.jobs ?? []).filter((d) => pack.modules.some((m) => m.name === d.module)).map(({ name }): PackJob => {
    const s = state.get(name);
    return { name, enabled: s ? s.enabled : null, cron: s?.cron ?? null, timezone: s?.timezone, nextDueAt: s?.nextDueAt ?? null, last: s?.lastRun ? { status: s.lastRun.status, at: s.lastRun.startedAt } : null };
  })]));
  return {
    packs,
    jobs,
    config: contributions().config,
    jobsError,
    problems: (defs?.errors ?? []).map((e) => ({ module: e.job.replace(/^(module|packs?):/, ""), message: e.message, file: e.configPath })),
    facts: Object.fromEntries(packs.map((pack) => [pack.id, { pages: pack.pages.length, jobs: jobsError ? null : jobs[pack.id]!.length, jobsOn: jobs[pack.id]!.filter((j) => j.enabled).length }])),
  };
}
