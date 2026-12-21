// System > Jobs grouping: by source (the core, then each pack by name), and
// inside each source by group: the context, the jobs that belong together
// (jobs.<name>.group in dodd.config.yaml, else display.group, else the job's
// module; @dodd/jobs fills display.group). "Other" without one. Category (the
// kind of work) stays a label and a filter; it does not group. Pure, so the
// selftest drives it.
//
// The source comes from where the job definition was found: a defDir inside a
// pack's folder (lib/data/packs.ts: the nearest folder above a module root with
// a dodd.pack.yaml or package.json) belongs to that pack; everything else is the
// core's. A pack added later becomes its own section with no code change.

export interface JobSource {
  /** "core", or the pack's id (its /packs/<id> segment). */
  id: string;
  /** What the section heading says. */
  label: string;
  kind: "core" | "pack";
}

import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";

export const CORE_SOURCE: JobSource = { id: "core", label: "Dodd core", kind: "core" };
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

export interface SourceSection<T> {
  source: JobSource;
  /** Every job of this source before filtering (for the heading's "n of m"). */
  total: number;
  groups: { name: string; jobs: T[] }[];
}

/**
 * Jobs as sections: the core first, then packs by label; inside each, groups by
 * name with "Other" last. `keep` is the filter; a group with no kept job is
 * dropped, and so is a source with no group left. Job order inside a group is
 * the input order (the caller sorts by health).
 */
export function groupJobs<T>(
  jobs: T[],
  by: { source: (j: T) => JobSource; group: (j: T) => string | null | undefined; keep?: (j: T) => boolean },
): SourceSection<T>[] {
  const sections = new Map<string, { source: JobSource; total: number; groups: Map<string, T[]> }>();
  for (const j of jobs) {
    const src = by.source(j);
    let s = sections.get(src.id);
    if (!s) sections.set(src.id, (s = { source: src, total: 0, groups: new Map() }));
    s.total += 1;
    if (by.keep && !by.keep(j)) continue;
    const g = groupName(by.group(j));
    const list = s.groups.get(g);
    if (list) list.push(j);
    else s.groups.set(g, [j]);
  }
  const byName = (a: string, b: string) => Number(a === OTHER_GROUP) - Number(b === OTHER_GROUP) || a.localeCompare(b);
  return [...sections.values()]
    .filter((s) => s.groups.size > 0)
    .sort((a, b) => Number(b.source.kind === "core") - Number(a.source.kind === "core") || a.source.label.localeCompare(b.source.label))
    .map((s) => ({
      source: s.source,
      total: s.total,
      groups: [...s.groups.keys()].sort(byName).map((name) => ({ name, jobs: s.groups.get(name)! })),
    }));
}
