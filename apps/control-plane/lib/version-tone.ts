// The health of a version row on System > Versions and updates: the core's and each
// pack's. Pure (no fs, no git) so the selftest drives it with fixtures; the
// facts come from lib/data/install.ts.
//
//   ok      the last release check is recent and fetched cleanly, it found no
//           newer release, and the checkout sits on a release tag on main with
//           no local commits or uncommitted changes (in the versions layout: a
//           release folder detached at its tag, with no uncommitted changes);
//   warn    a newer release is out, the check is missing, failed to fetch or is
//           older than CHECK_STALE_MS, or the checkout is off its release tag,
//           off main (a release folder: on any branch), ahead of origin/main or
//           dirty;
//   danger  the last update (one-click or CLI) failed or rolled back, also in
//           part, for this repo and nothing later superseded it. A restart that
//           failed is not about any repo.
//
// Staging (the dev clone) is not held to the release-tag, branch, ahead or
// dirty rules: a dev clone is meant to be between releases.

import type { InstallStatus, PackRelease } from "@/lib/data/install";

export type VersionTone = "ok" | "warn" | "danger";

/** About two days: a daily check that missed one run is still fine. */
export const CHECK_STALE_MS = 50 * 3600 * 1000;

export interface VersionFacts {
  /** "core" for the core, else the pack's name (as in the updater's `what` lines). */
  name: string;
  staging: boolean;
  version: string | null;
  newerRelease: string | null;
  /** Its releases could not be listed, so `newerRelease` says nothing. */
  tagsUnread?: boolean;
  /** The release HEAD sits exactly on, or null. */
  atTag: string | null;
  /** Its tags could not be listed, so `atTag` says nothing. */
  headUnread?: boolean;
  /** The checked-out branch, null when detached; undefined when not known (packs). */
  branch?: string | null;
  /** "versions": a release folder (versions/<name>@<version>), detached at its tag by design. */
  layout?: "versions" | "single";
  /** Local commits origin/main lacks; undefined when not known. */
  ahead?: number | null;
  /** Null: not known, which is not the same as none. */
  uncommitted: number | null;
  /** The last release-check run: when, and this repo's fetch error. Null before the first. */
  check: { checkedAt: string; fetchError: string | null; found: boolean } | null;
  /** The last one-click update, when it failed or rolled back and nothing superseded it. */
  failedUpdate: { state: string; what?: string[]; error?: string } | null;
  /** The last CLI upgrade, when it failed and nothing superseded it. */
  failedCli: { names: string[]; error?: string | null } | null;
}

export interface VersionHealth {
  tone: VersionTone;
  /** Why it is not ok, most serious first; empty when ok. */
  reasons: string[];
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Does an updater `what` line ("core 0.23.0 -> 0.24.0", "dodd-acme 0.5.0 -> 0.6.0") name this repo? A restart names none, and an update
 *  that failed before it had a plan changed none: those belong to no row, only to the alert above the list. */
const touches = (what: string[] | undefined, name: string): boolean => Boolean(what?.some((w) => w === name || w.startsWith(`${name} `)));

const FAILED: Record<string, string> = { failed: "failed", "rolled-back": "failed and was rolled back", "rollback-incomplete": "failed, and going back did not finish" };

export function versionHealth(f: VersionFacts, now: number = Date.now()): VersionHealth {
  const danger: string[] = [];
  const warn: string[] = [];

  if (f.failedUpdate && touches(f.failedUpdate.what, f.name)) {
    danger.push(`the last update ${FAILED[f.failedUpdate.state] ?? "failed"}${f.failedUpdate.error ? `: ${f.failedUpdate.error}` : ""}`);
  }
  if (f.failedCli && (f.failedCli.names.length === 0 || f.failedCli.names.includes(f.name))) {
    danger.push(`the last command-line upgrade failed${f.failedCli.error ? `: ${f.failedCli.error}` : ""}`);
  }

  if (f.newerRelease) warn.push(`${f.newerRelease} is out`);
  else if (f.tagsUnread) warn.push("git could not list its releases");
  if (!f.check) warn.push("releases not checked yet");
  else {
    const at = Date.parse(f.check.checkedAt);
    if (f.check.fetchError) warn.push(`the release check could not fetch: ${f.check.fetchError}`);
    else if (!f.check.found) warn.push("the last release check did not cover it");
    if (!Number.isFinite(at)) warn.push("the release check has no valid time");
    else if (now - at > CHECK_STALE_MS) warn.push(`releases last checked ${Math.floor((now - at) / 86_400_000)} days ago`);
  }
  if (!f.staging) {
    if (!f.atTag) warn.push(f.headUnread ? "its release tag could not be read" : "not at a release tag");
    if (f.layout === "versions") {
      if (f.branch) warn.push(`a release folder on branch ${f.branch}, not detached at its tag`);
    } else if (f.branch !== undefined && f.branch !== "main") warn.push(`on branch ${f.branch ?? "(detached)"}, not main`);
    if (f.ahead) warn.push(`${plural(f.ahead, "local commit")} not on origin/main`);
    if (f.uncommitted === null) warn.push("local changes could not be checked");
    else if (f.uncommitted) warn.push(plural(f.uncommitted, "local change"));
  }

  if (danger.length) return { tone: "danger", reasons: [...danger, ...warn] };
  if (warn.length) return { tone: "warn", reasons: warn };
  return { tone: "ok", reasons: [] };
}

/** The release check's name for a repo: "dodd-core" for the core, the checkout folder for a pack. */
const CHECK_NAME_CORE = "dodd-core";

/** The facts for the core's row ("core") or a pack's row, from the install status. */
export function versionFactsOf(s: InstallStatus, repo: "core" | PackRelease): VersionFacts {
  const name = repo === "core" ? "core" : repo.name;
  const checkName = repo === "core" ? CHECK_NAME_CORE : repo.name;
  const hit = s.lastCheck?.repos.find((r) => r.name === checkName);
  // "updated" as the upgrade's own end: the versions are in place, and only the restart after it failed. The alert has the updater's words.
  const failedUpdate =
    s.lastUpdate && !s.lastUpdateSuperseded && s.lastUpdate.state in FAILED && s.lastUpdate.upgradeState !== "updated"
      ? { state: s.lastUpdate.state, what: s.lastUpdate.what }
      : null;
  const cli = s.lastCliUpgrade;
  const failedCli =
    cli && cli.state === "failed" && !s.lastCliUpgradeSuperseded
      ? { names: [...cli.before, ...cli.after].map((r) => (r.name === "core" || r.name === CHECK_NAME_CORE ? "core" : r.name)), error: cli.error }
      : null;
  const base = {
    name,
    staging: s.staging,
    check: s.lastCheck ? { checkedAt: s.lastCheck.checkedAt, fetchError: hit?.fetchError ?? null, found: Boolean(hit) } : null,
    failedUpdate,
    failedCli,
  };
  if (repo === "core") return { ...base, version: s.version, newerRelease: s.newerRelease, tagsUnread: s.tagsUnread, atTag: s.atTag, headUnread: s.headUnread, branch: s.branch, layout: s.layout, ahead: s.ahead, uncommitted: s.uncommitted };
  return { ...base, version: repo.version, newerRelease: repo.newerRelease, tagsUnread: repo.tagsUnread, atTag: repo.atTag, headUnread: repo.headUnread, uncommitted: repo.uncommitted };
}
