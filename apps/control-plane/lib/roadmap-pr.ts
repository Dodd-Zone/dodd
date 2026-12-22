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
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return {};
  // An entry someone or something else damaged is one that was never checked.
  return Object.fromEntries(Object.entries(doc as Record<string, CachedPr | null>).filter((e): e is [string, CachedPr] => typeof e[1]?.state === "string" && typeof e[1].checkedAt === "string"));
}

/**
 * The pull requests of the Inbound cache as the GitHub pack writes it: { key, data: { fetchedAt, rows } }, a row's type
 * `pr-mine` or `pr-review`. Another module's file, so nothing in it is trusted; without its own time no row counts
 * (the file's modified time would make a copied file look fresh).
 */
function readInbound(stateDir: string): Record<string, CachedPr & { ci?: string }> {
  const data = (readJson(path.join(stateDir, "cache", "github-inbound.json")) as { data?: { fetchedAt?: unknown; rows?: unknown } } | null)?.data;
  const at = data?.fetchedAt;
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at)) || !Array.isArray(data?.rows)) return {};
  const out: Record<string, CachedPr & { ci?: string }> = {};
  for (const row of data.rows as ({ type?: unknown; url?: unknown; meta?: { state?: unknown; ci?: unknown; draft?: unknown } | null } | null)[]) {
    if (typeof row?.type !== "string" || !/^pr(-|$)/.test(row.type) || typeof row.url !== "string" || typeof row.meta?.state !== "string") continue;
    out[row.url.toLowerCase()] = { state: row.meta.state.toLowerCase(), draft: row.meta.draft === true, checkedAt: at, ...(typeof row.meta.ci === "string" ? { ci: row.meta.ci } : {}) };
  }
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
 * The roadmap with the newer of the two cached states on each link, and the age of what it shows. Merged is final:
 * an Inbound search that began before the merge does not reopen it, and Refresh would not ask for it again.
 * Only the Inbound cache knows the CI result, so its word stays while both agree on the state.
 * The roadmap store knows neither the times nor the pack's row types, so it can't choose.
 * The given roadmap is not changed (it is memoized).
 */
export function withPrStates(stateDir: string, roadmap: ResolvedRoadmap): { roadmap: ResolvedRoadmap; prs: PrFreshness } {
  const urls = roadmapPrUrls(roadmap);
  const cache = readPrCacheFile(stateDir);
  const inbound = readInbound(stateDir);
  const newer = new Map<string, CachedPr & { ci?: string }>();
  for (const url of urls) {
    const own = cache[url.toLowerCase()];
    const other = inbound[url.toLowerCase()];
    const both = [own, other].filter((v) => v !== undefined).sort((a, b) => (Date.parse(b.checkedAt) || 0) - (Date.parse(a.checkedAt) || 0));
    const hit = both.find((v) => v.state === "merged") ?? both[0];
    if (hit) newer.set(url, { ...hit, ci: other?.state === hit.state ? other.ci : undefined });
  }
  const overlay = (states: Record<string, PrStatusSnapshot> | undefined, links: string[]) => {
    const out = { ...states };
    for (const u of links) {
      const hit = newer.get(u);
      if (hit) out[u] = { state: hit.state, draft: hit.draft, ci: hit.ci ?? (states?.[u]?.state === hit.state ? states[u].ci : undefined) };
      // The GitHub pack's word for a pull request without checks: nothing to show.
      if (out[u]?.ci === "none") out[u] = { ...out[u], ci: undefined };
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
  const shown = [...newer.values()].filter((v) => Number.isFinite(Date.parse(v.checkedAt)));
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
  const rest = prs.total - prs.known;
  return `${prs.allMerged ? "Pull requests merged, checked" : "Pull request states checked"} ${age(prs.checkedAt)}${rest > 0 ? ` · ${rest} not checked yet` : ""}`;
}
