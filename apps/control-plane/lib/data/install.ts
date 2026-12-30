import "server-only";

// Install status for System > Versions and updates: this core's version and how it
// stands against the remote, the workspace migrations it still needs, and the
// packs whose requires.core it does not meet. The same facts ops/scripts/doctor.mjs
// reports, which checks much more and is the full check.
//
// No network: "behind the remote" is from the local origin/main ref (as of the
// last fetch, which upgrade.mjs --check or doctor.mjs --fetch refresh). Migration
// states come from ops/scripts/migrate.mjs --json, so the dashboard and the CLI
// read the same detect() code.

import { execFile } from "@dodd/core-lib/child-process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { compareVersions, coreVersion } from "@dodd/core-lib";
import { jobSources, listModules, loadWorkspaceConfig } from "@dodd/jobs";
import { ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { withShownId } from "@/lib/format/invalid-file";
import { readTogether } from "@/lib/read-together";
import { readableRoots } from "@/lib/readable-roots";
import { isStaging } from "@/lib/staging";
import { isReleaseCheck, isUpdateStatus } from "@/lib/update-steps";
import { installedRevision, updateOutcome, type CliUpgradeReceipt } from "../../../../ops/scripts/lib/update-receipts.mjs";
import { repoName, versionInfo } from "../../../../ops/scripts/lib/versions.mjs";

const run = promisify(execFile);

export type MigrationState = "done" | "pending" | "consent" | "manual" | "skipped" | "error";

export interface MigrationRow {
  id: string;
  title: string;
  state: MigrationState;
  detail: string;
}

/** "versions": the core runs from a release folder behind a junction (versions.mjs adopt); "single": a plain checkout. */
export type InstallLayout = "versions" | "single";

/** `unknown`: the receipt is gone, can't be read or says something newer than this version knows. */
export interface ReleaseProof {
  result: "verified" | "listed" | "not-checked" | "unknown";
  /** Why it is not checked: it came from files on this computer, GitHub answered in a form not known here, or `gh` could not check it. */
  why?: "folder" | "form" | "gh";
}

export interface InstallStatus {
  version: string | null;
  instance: { name?: string; kind?: string } | null;
  layout: InstallLayout;
  /** How the installer checked who built this release, from its receipt. Absent for a checkout: it came through git. */
  proof?: ReleaseProof;
  /** The checked-out branch; null when detached (a release folder's normal state) or unknown. */
  branch: string | null;
  /** Commits on origin/main this checkout lacks, and local ones origin/main lacks. Null: no remote ref. */
  behind: number | null;
  ahead: number | null;
  /** The newest release above this version, if git has one locally: a v* tag on main, which is what the updater takes. */
  newerRelease: string | null;
  /** The release tags could not be listed, so nobody knows if a newer one is out. */
  tagsUnread?: true;
  /** Files `git status` lists. Null: it failed or took too long, so nobody knows; 0 only when it answered. */
  uncommitted: number | null;
  migrations: MigrationRow[];
  migrationsError: string | null;
  /** Modules skipped for their requires.core, or with a malformed range. */
  packProblems: { module: string; message: string }[];
  /** Lock entries for packs that are not installed on this machine. Informational, not a problem. */
  packNotes: { pack: string; message: string; /** The pack is gone and its "off" is still remembered. */ stale?: boolean }[];
  /** Modules that declare requires.core and fit. */
  packsChecked: number;
  /** Each pack repo behind moduleRoots: its version and the newest release git knows. */
  packs: PackRelease[];
  /** HEAD is exactly at this release tag (prod takes only releases). */
  atTag: string | null;
  /** The tags of HEAD could not be listed, so `atTag` says nothing. */
  headUnread?: true;
  /** HEAD is at this version's tag, and the tag is not on main: no release. */
  offMain?: string;
  /** Origin's main was never fetched, so no tag of HEAD can be checked. */
  noMain?: true;
  /** The last release-check run (it fetches the tags and the release branch), or null before the first. */
  lastCheck: { checkedAt: string; errors: string[]; repos: ReleaseCheckRepo[] } | null;
  /** The last one-click update (ops/scripts/update.mjs), or null. */
  lastUpdate: UpdateStatus | null;
  /** CLI completion is independent of the one-click updater's restart outcome. */
  lastCliUpgrade: CliUpgradeReceipt | null;
  /** Older failed attempt retained as history after a verified independent CLI run. */
  lastUpdateSuperseded: boolean;
  lastCliUpgradeSuperseded: boolean;
  /** This dashboard serves a staging copy: updating is for prod. */
  staging: boolean;
}

export interface PackRelease {
  name: string;
  dir: string;
  version: string | null;
  /** A release newer than `version`, or null. */
  newerRelease: string | null;
  /** Its tags could not be listed, so `newerRelease` says nothing. */
  tagsUnread?: true;
  /** HEAD is exactly at this release tag (prod takes only releases). */
  atTag: string | null;
  /** The tags of HEAD could not be listed, so `atTag` says nothing. */
  headUnread?: true;
  /** As for the core. */
  offMain?: string;
  noMain?: true;
  /** As for the core: null is not known. */
  uncommitted: number | null;
  revision: string | null;
}

/** One repo in release-check.json (modules/updates/jobs/release-check/check.mjs). */
export interface ReleaseCheckRepo {
  kind?: "core" | "pack";
  /** "dodd-core" for the core, else the pack checkout's folder name. */
  name: string;
  /** Where its releases come from: git tags, or GitHub Releases with this platform's artifact. Absent in older checks. */
  source?: "git" | "artifact";
  current?: string | null;
  latest?: string | null;
  newer?: string[];
  atTag?: string | null;
  fetchError: string | null;
  /** What the release branch has that the newest release lacks. Null when it could
   *  not be read (unreleasedError says why); absent in a check an older core wrote. */
  unreleased?: UnreleasedOnBranch | null;
  unreleasedError?: string | null;
}

/** release-check's view of a repo's release branch (ops/scripts/lib/releases.mjs, unreleasedChanges). */
export interface UnreleasedOnBranch {
  /** "stage", else the remote's default branch. */
  branch: string;
  /** The newest release tag's version, or null when the repo has none. */
  base: string | null;
  tip: string;
  /** First-parent changes since the base: each merged PR once, direct commits by subject. */
  count: number;
  /** Newest first, at most 50. `pr` is null for a direct commit. */
  changes: { sha: string; pr: number | null; title: string }[];
  /** The branch's package.json is past the newest tag: a release prepared, not finished. */
  prepared: string | null;
  /** The compare page on GitHub, or null for another host. */
  url?: string | null;
}

/** <state>/updates/status.json, as ops/scripts/update.mjs writes it. */
export interface UpdateStatus {
  /** update.mjs's states; a newer updater may write one this dashboard does not know, which is shown as text. */
  state: "preparing" | "stopping" | "upgrading" | "starting" | "rolling-back" | "updated" | "restarted" | "rolled-back" | "rollback-incomplete" | "failed" | "blocked" | "up-to-date" | (string & {});
  at: string;
  log?: string;
  what?: string[];
  error?: string;
  blockers?: string[];
  /** After an update: what of Codex's settings no longer fits the installed core, as doctor says it. */
  codex?: string[];
  /** The attempt id (a CLI receipt's parentAttempt points at it). */
  attempt?: string;
  startedAt?: string;
  /** When the restart failed after the upgrade: what the upgrade itself ended as. */
  upgradeState?: string;
  /** "prepare": it failed while the dashboard still ran, before anything was stopped or changed. */
  phase?: string;
  port?: number;
}

/** For git commands that only read. Without the variable `git status` writes .git/index anew, and can stand in the way of a git command that runs in that folder. It does not keep `git diff` and `git describe --dirty` from that: don't use them here. */
const gitEnv = () => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0" });
async function gitIn(dir: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await run("git", args, { cwd: dir, windowsHide: true, timeout: 5000, env: gitEnv() });
    return stdout.trim();
  } catch {
    return null;
  }
}

/** How many files `git status --porcelain` lists; null when there is no answer. */
const changesIn = (status: string | null): number | null => (status === null ? null : status.split("\n").filter(Boolean).length);

const versionsOf = (tags: string | null) =>
  (tags ?? "")
    .split("\n")
    .map((t) => t.trim().replace(/^v/, ""))
    .filter((t) => /^\d+\.\d+\.\d+$/.test(t))
    .sort(compareVersions);

type Ask = (args: string[]) => Promise<string | null>;
/** Where a release tag has to be, the first that is there: the release check's own copy of origin's main, then that of a clone. */
const MAINS = ["refs/dodd/release-check/main", "refs/remotes/origin/main"];
/**
 * The releases of a checkout, oldest first: its v* tags on main. A tag on a side branch, or on stage alone, is no release, and the updater
 * refuses it. The rule is releaseTagState in ops/scripts/lib/releases.mjs, which would hold up this process while git works.
 * Null: they could not be listed. Undefined: there are tags, and origin's main was never fetched, so none can be checked.
 */
async function releasesOf(ask: Ask): Promise<string[] | null | undefined> {
  const refs = await ask(["for-each-ref", "--format=%(refname)", "refs/tags/v*", ...MAINS, "refs/heads/main"]);
  if (refs === null) return null;
  const all = refs.split("\n").map((ref) => ref.trim());
  const tags = versionsOf(all.map((ref) => ref.replace(/^refs\/tags\//, "")).join("\n"));
  if (!tags.length) return tags;
  let main = MAINS.find((ref) => all.includes(ref));
  if (!main) {
    const remotes = await ask(["remote"]);
    if (remotes === null) return null;
    if (remotes.split("\n").some((name) => name.trim() === "origin")) return undefined; // its main was never fetched
    if (!all.includes("refs/heads/main")) return tags;
    main = "refs/heads/main";
  }
  const merged = await ask(["tag", "--merged", main, "-l", "v*"]);
  return merged === null ? null : versionsOf(merged);
}
/**
 * The releases, with the tag of HEAD where only the release check's copy of main lacks it: origin's main holds it, and that copy is behind
 * HEAD. So it was released after the last check, as a `git pull` brings it, and the check is what is old.
 */
async function sinceTheCheck(ask: Ask, at: string | null | undefined, releases: string[] | null | undefined): Promise<string[] | null | undefined> {
  if (!at || !releases || releases.includes(at)) return releases;
  const [onOrigin, behind] = await Promise.all([ask(["tag", "--merged", MAINS[1]!, "-l", `v${at}`]), ask(["merge-base", "--is-ancestor", MAINS[0]!, "HEAD"])]);
  return onOrigin && behind !== null ? [...releases, at].sort(compareVersions) : releases;
}
/** How the tag that HEAD is at stands against the releases (releasesOf). A tag that is not among them is no release. */
function standing(at: string | null | undefined, releases: string[] | null | undefined): { atTag: string | null; headUnread?: true; offMain?: string; noMain?: true } {
  if (at === undefined || releases === null) return { atTag: null, headUnread: true };
  if (at === null) return { atTag: null };
  if (releases === undefined) return { atTag: null, headUnread: true, noMain: true };
  return releases.includes(at) ? { atTag: at } : { atTag: null, offMain: at };
}
/** The release that HEAD is at; undefined when its tags could not be listed. */
async function releaseAt(ask: Ask): Promise<string | null | undefined> {
  const tags = await ask(["tag", "--points-at", "HEAD"]);
  return tags === null ? undefined : versionsOf(tags).at(-1) ?? null;
}

/** The pack repos behind the workspace's moduleRoots (git checkouts with a package.json). */
export async function packReleases(moduleRoots: string[]): Promise<PackRelease[]> {
  const tops = new Map<string, string>();
  for (const root of moduleRoots) {
    const top = await gitIn(root, ["rev-parse", "--show-toplevel"]);
    if (!top) continue;
    const dir = path.resolve(top);
    if (path.resolve(dir).toLowerCase() === path.resolve(ROOT).toLowerCase()) continue; // the core's own modules
    if (fs.existsSync(path.join(dir, "package.json"))) tops.set(dir.toLowerCase(), dir);
  }
  return Promise.all(
    [...tops.values()].map(async (dir) => {
      let version: string | null = null;
      try {
        version = (JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { version?: string }).version ?? null;
      } catch {
        /* unreadable */
      }
      const ask: Ask = (args) => gitIn(dir, args);
      const [releases, at, dirty, revision] = await Promise.all([releasesOf(ask), releaseAt(ask), ask(["status", "--porcelain"]), ask(["rev-parse", "HEAD"])]);
      const known = await sinceTheCheck(ask, at, releases);
      const latest = known?.at(-1);
      return {
        // dodd-acme, also for its release folder versions/dodd-acme@0.8.0: the name the
        // release check and the updater's receipts use.
        name: repoName(dir),
        dir,
        version,
        newerRelease: version && latest && compareVersions(latest, version) > 0 ? latest : null,
        ...(releases === null ? { tagsUnread: true as const } : {}),
        ...standing(at, known),
        ...(releases === undefined ? { noMain: true as const } : {}),
        uncommitted: changesIn(dirty),
        revision,
      };
    }),
  );
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

const git: Ask = (args) => gitIn(ROOT, args);

async function migrations(): Promise<{ rows: MigrationRow[]; error: string | null }> {
  try {
    const { stdout } = await run(process.execPath, [path.join(ROOT, "ops", "scripts", "migrate.mjs"), "--ws", WORKSPACE_ROOT, "--json"], {
      cwd: ROOT,
      windowsHide: true,
      timeout: 15000,
    });
    const parsed = JSON.parse(stdout) as { migrations: MigrationRow[] };
    return { rows: parsed.migrations, error: null };
  } catch (e) {
    // What migrate.mjs says itself; the message of the call is only its command line.
    const { stderr, message } = e as Error & { stderr?: string };
    return { rows: [], error: (stderr?.trim() || message).split("\n")[0] };
  }
}

/** Lock entries whose pack is not installed here (the lock is shared between machines). Not problems. */
export function installPackNotes(notes: { id: string; message: string; kind?: string }[]): InstallStatus["packNotes"] {
  return notes.map((n) => ({ pack: n.id, message: n.message, ...(n.kind === "stale-override" ? { stale: true } : {}) }));
}

/** Modules a core update skipped, and packs the pack host holds (damaged, incompatible, duplicate, uncertain identity), as install problems. */
export function installPackProblems(errors: { job: string; message: string }[], packErrors: { job: string; message: string }[]): { module: string; message: string }[] {
  const name = (job: string) => job.replace(/^(module|packs?):/, "");
  // The doubles go first: two parts whose ids can't be shown read the same, and are two.
  return [...errors.filter((e) => !packErrors.includes(e) && /needs core|requires\.core/.test(e.message)), ...packErrors]
    .filter((p, i, all) => all.findIndex((q) => name(q.job) === name(p.job) && q.message === p.message) === i)
    .map(withShownId)
    .map((e) => ({ module: name(e.job), message: e.message }));
}

/** This core is a release artifact (packages/core-lib/src/core-dist.mjs): a manifest at its root and no .git. */
function artifactCore(): boolean {
  return fs.existsSync(path.join(ROOT, "dodd-release.json")) && !fs.existsSync(path.join(ROOT, ".git"));
}

/** What the installer wrote down about the origin of this release (ops/scripts/lib/release-fetch.mjs, ATTESTATION_POLICY). */
export function releaseProof(root: string): ReleaseProof {
  const receipt = readJson<{ source?: unknown; attestation?: { result?: unknown; reason?: unknown } }>(path.join(root, ".dodd-release-receipt.json"));
  const result = (["verified", "listed", "not-checked"] as const).find((r) => r === receipt?.attestation?.result) ?? "unknown";
  if (result !== "not-checked") return { result };
  // The words of release-fetch.mjs. One without gh names both, and the last question decided. Its text itself is not shown.
  const reason = typeof receipt?.attestation?.reason === "string" ? receipt.attestation.reason : "";
  const why = receipt?.source === "folder" ? "folder" : reason.endsWith("in a form not known here") ? "form" : /^gh (?:was not found on PATH|is too old|is not signed in)/.test(reason) ? "gh" : null;
  return { result, ...(why ? { why } : {}) };
}

/** The newest core release the release check listed (modules/updates/jobs/release-check: GitHub Releases for an artifact core). */
function artifactLatest(): string | undefined {
  const check = readJson<{ repos?: ReleaseCheckRepo[] }>(path.join(STATE_ROOT, "cache", "updates", "release-check.json"));
  const core = Array.isArray(check?.repos) ? check.repos.find((r) => r?.kind === "core") : undefined;
  return typeof core?.latest === "string" ? core.latest : undefined;
}

// Ten packs are some thirty git calls, and two windows or six open rows ask at once.
const readInstall = { full: readTogether(() => installStatus(true)), versions: readTogether(() => installStatus(false)) };
/** `withMigrations: false` starts no program for them, and names none: for who needs the versions only. */
export const getInstallStatus = ({ withMigrations = true } = {}): Promise<InstallStatus> => (withMigrations ? readInstall.full() : readInstall.versions());

async function installStatus(withMigrations: boolean): Promise<InstallStatus> {
  const version = coreVersion(ROOT);
  // A release folder (versions/<name>@<version>, ops/scripts/lib/versions.mjs) is detached
  // at its tag and fetches only tags; a -legacy folder is the checkout from before.
  const folder = versionInfo(ROOT);
  const layout: InstallLayout = folder && !folder.legacy ? "versions" : "single";
  // A release artifact has no git, and git would answer for a repository around its folder: its
  // revision is the commit its manifest names (as installedRevision reads it for the CLI receipt).
  const artifact = artifactCore();
  const noGit = () => Promise.resolve(null);
  const [branch, counts, releases, status, mig, revision, at, tagCommit] = await Promise.all([
    artifact ? noGit() : git(["branch", "--show-current"]),
    artifact ? noGit() : git(["rev-list", "--left-right", "--count", "HEAD...origin/main"]),
    artifact ? noGit() : releasesOf(git),
    artifact ? noGit() : git(["status", "--porcelain"]),
    withMigrations ? migrations() : { rows: [], error: null },
    artifact ? Promise.resolve(installedRevision(ROOT).revision) : git(["rev-parse", "HEAD"]),
    artifact || layout === "versions" ? noGit() : releaseAt(git),
    // Peeled: release tags are annotated, so the tag object itself is not HEAD.
    layout === "versions" && version && !artifact ? git(["rev-parse", "--verify", "--quiet", `refs/tags/v${version}^{commit}`]) : noGit(),
  ]);
  // In the versions layout the tag is looked up by its name: no answer means "none" only when git answers at all.
  const tagOfHead = layout === "versions" ? (version && revision && tagCommit === revision ? version : tagCommit === null && revision === null ? undefined : null) : at;
  // A release artifact is a release (its manifest names the commit); a git folder must sit on its tag.
  const known = artifact ? releases : await sinceTheCheck(git, tagOfHead, releases);
  const head = artifact ? { atTag: version && revision ? version : null } : { ...standing(tagOfHead, known), ...(releases === undefined ? { noMain: true as const } : {}) };
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [null, null];
  // A release artifact core has no tags: its newest release is the release check's (GitHub Releases).
  const latest = artifact ? artifactLatest() : known?.at(-1);
  const newerRelease = version && latest && compareVersions(latest, version) > 0 ? latest : null;

  const moduleRoots = readableRoots(jobSources(ROOT, WORKSPACE_ROOT).moduleRoots);
  const { modules, errors, packErrors, notes } = listModules(moduleRoots, { coreVersion: version, workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT });
  const packProblems = installPackProblems(errors, packErrors);
  const packNotes = installPackNotes(notes);
  const packsChecked = modules.filter((m) => m.manifest.requires.core).length;

  let instance: InstallStatus["instance"] = null;
  try {
    instance = loadWorkspaceConfig(WORKSPACE_ROOT).config.instance ?? null;
  } catch {
    /* a broken config is Pulse's banner to show */
  }

  const packs = await packReleases(moduleRoots);
  // A file with a value of another kind is as good as none here, and lib/data/version-sources.ts names it.
  const read = readJson<{ checkedAt: string; repos: ReleaseCheckRepo[] }>(path.join(STATE_ROOT, "cache", "updates", "release-check.json"));
  const check = read && isReleaseCheck(read as unknown as Record<string, unknown>) ? read : null;
  const installed = [{ name: "core", dir: ROOT, version, revision }, ...packs.map((p) => ({ name: p.name, dir: p.dir, version: p.version, revision: p.revision }))];
  const outcome = updateOutcome(STATE_ROOT, installed);

  return {
    packs,
    layout,
    ...head,
    // A core folder without git has no tags to list.
    ...(!artifact && releases === null && fs.existsSync(path.join(ROOT, ".git")) ? { tagsUnread: true as const } : {}),
    lastCheck: check && { checkedAt: check.checkedAt, errors: check.repos.filter((r) => r.fetchError).map((r) => `${r.name}: ${r.fetchError}`), repos: check.repos },
    lastUpdate: outcome.update && isUpdateStatus(outcome.update) ? (outcome.update as unknown as UpdateStatus) : null,
    lastCliUpgrade: outcome.cli,
    lastUpdateSuperseded: outcome.updateSuperseded,
    lastCliUpgradeSuperseded: outcome.cliSuperseded,
    staging: isStaging(),
    version,
    instance,
    // Detached, `git branch --show-current` prints nothing: null, as for no git at all.
    branch: branch || null,
    behind: behind ?? null,
    ahead: ahead ?? null,
    newerRelease,
    ...(artifact ? { proof: releaseProof(ROOT) } : {}),
    // A release artifact has no git and nothing to change.
    uncommitted: artifact ? 0 : changesIn(status),
    migrations: mig.rows,
    migrationsError: mig.error,
    packProblems,
    packNotes,
    packsChecked,
  };
}

/** Releases waiting for this install, from local tags only (release-check fetches
 *  them): what Needs you shows. Cheap: no migrate.mjs run. Staging gets none.
 *  Throws when the releases of a checkout can't be listed, also where origin's main was never fetched: "none waits" is then not known. */
export async function releasesWaiting(): Promise<{ name: string; from: string; to: string }[]> {
  if (isStaging()) return [];
  const out: { name: string; from: string; to: string }[] = [];
  const version = coreVersion(ROOT);
  const artifact = artifactCore();
  const releases = artifact ? null : await releasesOf(git);
  const latest = artifact ? artifactLatest() : releases?.at(-1);
  if (version && latest && compareVersions(latest, version) > 0) out.push({ name: "Dodd core", from: version, to: latest });
  const { moduleRoots } = jobSources(ROOT, WORKSPACE_ROOT);
  const packs = await packReleases(moduleRoots);
  // A core folder without git has no tags to list.
  if ((!artifact && !releases && fs.existsSync(path.join(ROOT, ".git"))) || packs.some((p) => p.tagsUnread || p.noMain)) throw new Error("The releases of a checkout can't be listed.");
  for (const p of packs) if (p.newerRelease && p.version) out.push({ name: p.name, from: p.version, to: p.newerRelease });
  return out;
}
