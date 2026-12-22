// The pull request states a roadmap page shows, and how old they are. Reads only:
// .dodd/cache/roadmap-prs.json (written by POST /api/roadmaps/pr-status, the page's
// Refresh) and .dodd/cache/github-inbound.json (the Inbound page's GitHub search).
// Pure of server imports so the selftest drives it.

import fs from "node:fs";
import path from "node:path";
import type { PrStatusSnapshot, ResolvedRoadmap } from "@dodd/roadmaps/types";

export const PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i;

export interface CachedPr {
  state: string;
  draft?: boolean;
  checkedAt: string;
}

export const prCacheFile = (stateDir: string) => path.join(stateDir, "cache", "roadmap-prs.json");

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function readPrCacheFile(stateDir: string): Record<string, CachedPr> {
  const doc = readJson(prCacheFile(stateDir));
  return doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Record<string, CachedPr>) : {};
}

/** When each pull request of the Inbound GitHub cache was fetched. */
function inboundTimes(stateDir: string): Map<string, string> {
  const file = path.join(stateDir, "cache", "github-inbound.json");
  const doc = readJson(file) as { fetchedAt?: unknown; data?: { rows?: { type?: string; url?: string }[] } } | null;
  const out = new Map<string, string>();
  if (!doc?.data?.rows) return out;
  let at = typeof doc.fetchedAt === "string" ? doc.fetchedAt : "";
  if (!at) {
    try {
      at = fs.statSync(file).mtime.toISOString();
    } catch {
      return out;
    }
  }
  for (const row of doc.data.rows) if (row?.type === "pr" && row.url) out.set(row.url.toLowerCase(), at);
  return out;
}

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
 * The roadmap with the newer of the two cached states on each link, and the age of what it shows.
 * The roadmap store prefers the Inbound cache, so a later Refresh would not show without this.
 * The given roadmap is not changed (it is memoized).
 */
export function withPrStates(stateDir: string, roadmap: ResolvedRoadmap): { roadmap: ResolvedRoadmap; prs: PrFreshness } {
  const urls = roadmapPrUrls(roadmap);
  const cache = readPrCacheFile(stateDir);
  const inbound = inboundTimes(stateDir);
  const newer = new Map<string, CachedPr>();
  const shownAt = new Map<string, { at: string; state: string }>();
  const linked = new Map<string, PrStatusSnapshot>();
  for (const s of roadmap.streams) for (const p of s.phases) for (const it of p.items) for (const [u, v] of Object.entries(it.linkStates ?? {})) linked.set(u, v);
  for (const url of urls) {
    const own = cache[url.toLowerCase()];
    const inboundAt = inbound.get(url.toLowerCase());
    if (own?.state && (!inboundAt || Date.parse(own.checkedAt) > Date.parse(inboundAt))) {
      newer.set(url, own);
      shownAt.set(url, { at: own.checkedAt, state: own.state });
    } else {
      const state = linked.get(url)?.state;
      if (inboundAt && state) shownAt.set(url, { at: inboundAt, state });
    }
  }
  const overlay = (states: Record<string, PrStatusSnapshot> | undefined, links: string[]) => {
    const out = { ...states };
    for (const u of links) {
      const hit = newer.get(u);
      if (hit) out[u] = { state: hit.state, draft: hit.draft, ci: states?.[u]?.state === hit.state ? states[u].ci : undefined };
    }
    return Object.keys(out).length ? out : undefined;
  };
  const merged = {
    ...roadmap,
    streams: roadmap.streams.map((s) => ({
      ...s,
      phases: s.phases.map((p) => ({ ...p, items: p.items.map((it) => ({ ...it, linkStates: overlay(it.linkStates, it.links ?? []) })) })),
    })),
  };
  const shown = [...shownAt.values()].filter((v) => Number.isFinite(Date.parse(v.at)));
  const open = shown.filter((v) => v.state !== "merged");
  const times = (open.length ? open : shown).map((v) => Date.parse(v.at));
  const at = times.length ? (open.length ? Math.min(...times) : Math.max(...times)) : null;
  return {
    roadmap: merged,
    prs: { total: urls.length, known: shownAt.size, checkedAt: at === null ? null : new Date(at).toISOString(), allMerged: shown.length > 0 && !open.length },
  };
}

/** The line beside the page's Refresh button. */
export function prSummary(prs: PrFreshness, age: (iso: string) => string): string {
  if (!prs.known || !prs.checkedAt) return "Pull request states not checked yet";
  const rest = prs.total - prs.known;
  return `${prs.allMerged ? "Pull requests merged, checked" : "Pull request states checked"} ${age(prs.checkedAt)}${rest > 0 ? ` · ${rest} not checked yet` : ""}`;
}
