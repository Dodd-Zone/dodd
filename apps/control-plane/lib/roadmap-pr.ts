// The pull request states a roadmap page shows, and how old they are. Reads only; the two caches and which of them wins are
// @dodd/roadmaps/pr-states. The page's Refresh (POST /api/roadmaps/pr-status) writes one of them.
// Pure of server imports so the selftest drives it.

import { readPrStates } from "@dodd/roadmaps/pr-states";
import type { PrStatusSnapshot, ResolvedRoadmap } from "@dodd/roadmaps/types";

export { prCacheFile, readPrCacheFile, type CachedPr } from "@dodd/roadmaps/pr-states";

export const PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i;

export function roadmapPrUrls(roadmap: ResolvedRoadmap): string[] {
  const urls = new Set<string>();
  for (const s of roadmap.streams) for (const p of s.phases) for (const it of p.items) for (const u of it.links ?? []) if (PR_URL_RE.test(u)) urls.add(u);
  return [...urls];
}

export interface PrFreshness {
  total: number;
  /** How many have a cached state. */
  known: number;
  /** The oldest check among states that can still change; for only merged ones, the newest check. */
  checkedAt: string | null;
  allMerged: boolean;
}

/**
 * The roadmap with the states as the caches hold them now, and their age: the roadmap itself is kept while its files are
 * unchanged, the caches are not. The given roadmap is not changed.
 */
export function withPrStates(stateDir: string, roadmap: ResolvedRoadmap): { roadmap: ResolvedRoadmap; prs: PrFreshness } {
  const urls = roadmapPrUrls(roadmap);
  const states = readPrStates(stateDir);
  const overlay = (links: string[]) => {
    const out: Record<string, PrStatusSnapshot> = {};
    for (const u of links) {
      const hit = states.get(u.toLowerCase());
      if (hit) out[u] = hit;
    }
    return Object.keys(out).length ? out : undefined;
  };
  const merged = {
    ...roadmap,
    streams: roadmap.streams.map((s) => ({
      ...s,
      phases: s.phases.map((p) => ({ ...p, items: p.items.map((it) => ({ ...it, linkStates: overlay(it.links ?? []) })) })),
    })),
  };
  const shown = urls.flatMap((u) => states.get(u.toLowerCase()) ?? []);
  const open = shown.filter((v) => v.state !== "merged");
  const times = (open.length ? open : shown).map((v) => Date.parse(v.checkedAt));
  const at = times.length ? (open.length ? Math.min(...times) : Math.max(...times)) : null;
  return {
    roadmap: merged,
    prs: { total: urls.length, known: shown.length, checkedAt: at === null ? null : new Date(at).toISOString(), allMerged: shown.length > 0 && !open.length },
  };
}

/** The line beside the page's Refresh button. */
export function prSummary(prs: PrFreshness, age: (iso: string) => string): string {
  if (!prs.known || !prs.checkedAt) return "Pull request states not checked yet";
  if (prs.known < prs.total) return `${prs.known} of ${prs.total} pull request states checked, ${age(prs.checkedAt)}`;
  return `${prs.allMerged ? "Pull requests merged, checked" : "Pull request states checked"} ${age(prs.checkedAt)}`;
}
