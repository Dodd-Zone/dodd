// What is known about pull requests, from the two caches that hold it: `.dodd/cache/roadmap-prs.json` (written by the
// roadmap page's Refresh) and `.dodd/cache/github-inbound.json` (the GitHub pack's search, which Inbound shows). Reads only.
// This is the one reader of both, so a roadmap never says two things about one pull request.
//
// Another module's file and a file anybody can edit: an entry without a state and a readable time of its own is one that was
// never checked, and so is one that claims a time in the future. The file's own time would make a copied file look fresh.

import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface CachedPr {
  state: string;
  draft?: boolean;
  /** ISO 8601: when this state was asked for. */
  checkedAt: string;
}

/** A clock that runs a little ahead is not a reason to forget what it said. */
const AHEAD_MS = 5 * 60_000;

export const prCacheFile = (stateDir: string) => join(stateDir, "cache", "roadmap-prs.json");

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const known = (at: unknown, now: number): at is string => typeof at === "string" && Date.parse(at) <= now + AHEAD_MS;

/** What the roadmap page's own Refresh has asked for, by lower case address. */
export function readPrCacheFile(stateDir: string, now = Date.now()): Record<string, CachedPr> {
  const doc = readJson(prCacheFile(stateDir));
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return {};
  return Object.fromEntries(Object.entries(doc as Record<string, CachedPr | null>).flatMap(([url, v]) =>
    typeof v?.state === "string" && known(v.checkedAt, now) ? [[url.toLowerCase(), { state: v.state.toLowerCase(), draft: v.draft === true, checkedAt: v.checkedAt }]] : []));
}

/** The rows of the GitHub pack: { key, data: { fetchedAt, rows } }, a row's type `pr-mine` or `pr-review`. */
function readInbound(stateDir: string, now: number): Record<string, CachedPr> {
  const data = (readJson(join(stateDir, "cache", "github-inbound.json")) as { data?: { fetchedAt?: unknown; rows?: unknown } } | null)?.data;
  const at = data?.fetchedAt;
  if (!known(at, now) || !Array.isArray(data?.rows)) return {};
  const out: Record<string, CachedPr> = {};
  for (const row of data.rows as ({ type?: unknown; url?: unknown; meta?: { state?: unknown; draft?: unknown } | null } | null)[]) {
    if (typeof row?.type !== "string" || !/^pr(-|$)/.test(row.type) || typeof row.url !== "string" || typeof row.meta?.state !== "string") continue;
    out[row.url.toLowerCase()] = { state: row.meta.state.toLowerCase(), draft: row.meta.draft === true, checkedAt: at };
  }
  return out;
}

/**
 * The state of each pull request, by lower case address: the newer of the two caches. Merged is final: a search that
 * began before the merge does not reopen it.
 */
export function readPrStates(stateDir: string, now = Date.now()): Map<string, CachedPr> {
  const states = new Map(Object.entries(readPrCacheFile(stateDir, now)));
  for (const [url, hit] of Object.entries(readInbound(stateDir, now))) {
    const own = states.get(url);
    if (!own || hit.state === "merged" || (own.state !== "merged" && Date.parse(hit.checkedAt) > Date.parse(own.checkedAt))) states.set(url, hit);
  }
  return states;
}
