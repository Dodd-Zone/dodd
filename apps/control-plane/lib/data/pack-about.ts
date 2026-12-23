import "server-only";

// What the side panel of System > Versions and updates says about each pack: its pages, its modules with their jobs, their config
// and the names of the secrets they need. Secret values never reach the page; even their presence is not checked, since each pack
// script loads its own env file (docs/modules-and-packs.md). Every store is read once for all packs.

import { discoverJobDefinitions } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import type { PackRelease } from "@/lib/data/install";
import { listPacks, type PackInfo } from "@/lib/data/packs";
import { contributions } from "@/lib/data/contributions";
import { jobsWithState } from "@/lib/jobs";
import type { PackStateRow } from "@/lib/pack-state";
import type { PackFacts } from "@/lib/version-rows";

export interface PackJob {
  name: string;
  enabled: boolean | null;
  cron: string | null;
  last: { status: string; at: string } | null;
}

export type PackAboutData =
  | {
      kind: "pack";
      pack: PackInfo;
      /** By module; null when the jobs could not be read. */
      jobs: Record<string, PackJob[]> | null;
      config: Record<string, Record<string, unknown>>;
      release: { newer: string | null; atTag: string | null; uncommitted: number | null } | null;
    }
  | { kind: "unavailable"; row: PackStateRow }
  /** It is installed and none of its parts is loaded, though nothing holds the pack itself. */
  | { kind: "unread"; dir: string; version: string | null; why: string[] }
  | { kind: "missing"; id: string };

export interface LoadedPacks {
  packs: PackInfo[];
  about: (releases: PackRelease[]) => Record<string, PackAboutData>;
  facts: Record<string, PackFacts>;
  /** Why the jobs could not be read; the pages and the settings are there all the same. */
  jobsError: string | null;
  /** Every module and job that is not loaded because its file is not right, with the file. */
  problems: { module: string; message: string; file: string }[];
}

/** The packs that are loaded, with what each panel shows, and the numbers of its row. */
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
  const { config } = contributions();
  const jobsOf = new Map(packs.map((pack) => {
    const jobs: Record<string, PackJob[]> = {};
    for (const { name } of pack.modules) {
      const own = (defs?.jobs ?? []).filter((d) => d.module === name).map((d) => {
        const s = state.get(d.name);
        return { name: d.name, enabled: s ? s.enabled : null, cron: s?.cron ?? null, last: s?.lastRun ? { status: s.lastRun.status, at: s.lastRun.startedAt } : null };
      });
      if (own.length) jobs[name] = own;
    }
    return [pack.id, jobs];
  }));
  return {
    packs,
    jobsError,
    problems: (defs?.errors ?? []).map((e) => ({ module: e.job.replace(/^(module|packs?):/, ""), message: e.message, file: e.configPath })),
    facts: Object.fromEntries(packs.map((pack) => {
      const jobs = Object.values(jobsOf.get(pack.id)!).flat();
      return [pack.id, { pages: pack.pages.length, jobs: jobsError ? null : jobs.length, jobsOn: jobs.filter((j) => j.enabled).length }];
    })),
    about: (releases) => Object.fromEntries(packs.map((pack) => {
      const r = releases.find((x) => x.dir.toLowerCase() === pack.dir.toLowerCase());
      return [pack.id, {
        kind: "pack",
        pack,
        jobs: jobsError ? null : jobsOf.get(pack.id)!,
        // Only this pack's: the config of another module has no place in the page.
        config: Object.fromEntries(pack.modules.flatMap(({ name }) => (config[name] ? [[name, config[name]]] : []))),
        release: r ? { newer: r.newerRelease, atTag: r.atTag, uncommitted: r.uncommitted } : null,
      }];
    })),
  };
}
