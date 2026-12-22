// Where a job comes from and what it is for: System > Jobs groups by the source (the core, then each pack by name) and inside
// it by the purpose, the job's category (jobs.<name>.category in dodd.config.yaml, else display.category), "Other" without
// one. Pure, so the selftest drives it.
//
// The source comes from where the job definition was found: a defDir inside a
// pack's folder (lib/data/packs.ts: the nearest folder above a module root with
// a dodd.pack.yaml or package.json) belongs to that pack; everything else is the
// core's. A pack added later becomes its own section with no code change.

import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";

export interface JobSource {
  /** "core", or the pack's id (its /packs/<id> segment). */
  id: string;
  /** What the section heading says. */
  label: string;
  kind: "core" | "pack";
}

export const CORE_SOURCE: JobSource = { id: "core", label: "Core", kind: "core" };
export const OTHER_GROUP = "Other";

// No node:path: System > Jobs imports this file in the browser. Both paths are
// absolute (from the jobs service and the pack list); compare them with one
// separator and without case (Windows paths are case-insensitive).
const norm = (p: string) => trimTrailingSlashes(p.replace(/\\/g, "/")).toLowerCase();
const inside = (p: string, base: string) => p === base || p.startsWith(base + "/");

/** The source of a job whose definition is in `defDir`: the pack whose folder holds it (the deepest one), else the core. */
export function sourceForDir(defDir: string | null | undefined, packs: { id: string; label: string; dir: string }[]): JobSource {
  if (!defDir) return CORE_SOURCE;
  const d = norm(defDir);
  let best: { id: string; label: string; len: number } | null = null;
  for (const p of packs) {
    const base = norm(p.dir);
    if (inside(d, base) && (!best || base.length > best.len)) best = { id: p.id, label: p.label, len: base.length };
  }
  return best ? { id: best.id, label: best.label, kind: "pack" } : CORE_SOURCE;
}

/** A group's name: the given one trimmed, else "Other". */
export function groupName(group: string | null | undefined): string {
  return group?.trim() || OTHER_GROUP;
}

interface Placed {
  name: string;
  source: JobSource;
  about: { display: { category?: string } } | null;
}

/** What a job is for: its category. */
export const purposeOf = (job: Pick<Placed, "about">): string => groupName(job.about?.display.category);

/** Core first, then the packs by name; inside each the purposes by name, "Other" last; then the jobs by name. */
export function inJobOrder<T extends Placed>(jobs: readonly T[]): T[] {
  const places = (job: T) => [Number(job.source.kind !== "core"), job.source.label, job.source.id, Number(purposeOf(job) === OTHER_GROUP), purposeOf(job), job.name].map(String);
  return jobs.map((job) => ({ job, at: places(job) })).sort((a, b) => a.at.map((x, n) => x.localeCompare(b.at[n]!)).find(Boolean) ?? 0).map(({ job }) => job);
}
