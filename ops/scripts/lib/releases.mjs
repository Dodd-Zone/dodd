// Releases of the core and of the packs. Two sources: git (below) for checkouts, and for a
// core installed from a release artifact, GitHub Releases (releaseSource, artifactRepoState).
// From git: which version a checkout
// is at (its package.json), which v* tags exist, and whether the checkout is a
// clean release (prod) or work in progress, and what the release branch (stage)
// has that no release has yet. upgrade.mjs, doctor.mjs, the release-check job and
// the dashboard's Dodd status page all read it from here.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { collectUpgradeNotes, compareVersions, releaseFile, sectionsBetween } from './changelog.mjs';
import { gitStatusFailure } from './git-status.mjs';
import { CORE_NAME, CORE_REPO, readManifest } from './release-artifact.mjs';
import { listReleases } from './release-fetch.mjs';
import { coreDist } from '../../../packages/core-lib/src/core-dist.mjs';

const run = (dir, a, env = process.env) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env }).trim();
const git = (dir, ...a) => run(dir, a);
/** For commands that only read. Without the variable `git status` writes .git/index anew, and can stand in the way of a git command that runs in that folder. */
const tryGit = (dir, ...a) => {
  try {
    return run(dir, a, { ...process.env, GIT_OPTIONAL_LOCKS: '0' });
  } catch {
    return null;
  }
};

/** The private ref the release check keeps origin's main in. Like releaseBranchRef,
 *  not refs/remotes/*: a release folder fetches only what it is told and gains no branch. */
export const MAIN_REF = 'refs/dodd/release-check/main';

const hasOrigin = (dir) => (tryGit(dir, 'remote') ?? '').split('\n').includes('origin');

function existingMainRefs(dir) {
  const out = tryGit(dir, 'for-each-ref', '--format=%(refname)%09%(objecttype)%09%(*objecttype)', MAIN_REF, 'refs/remotes/origin/main', 'refs/heads/main');
  const set = new Set();
  if (out) {
    for (const line of out.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, type, peeled] = line.split('\t');
      if (type === 'commit' || (type === 'tag' && peeled === 'commit')) set.add(refname);
    }
  }
  return set;
}

/**
 * The refs a release tag may be checked against: the release check's private copy
 * of origin's main, then a dev clone's origin/main, then (only in a repo with no
 * origin at all) its own main. Return only the first existing ref: a stale
 * fallback must not override the authoritative private ref.
 */
export function mainRefs(dir) {
  const present = existingMainRefs(dir);
  if (present.has(MAIN_REF)) return [MAIN_REF];
  if (present.has('refs/remotes/origin/main')) return ['refs/remotes/origin/main'];
  if (present.has('refs/heads/main') && !hasOrigin(dir)) return ['refs/heads/main'];
  return [];
}

/**
 * The repo's releases: its v<X.Y.Z> tags whose commit is reachable from origin's main
 * (S-15). A release is cut by merging stage into main and tagging that merge, so a
 * tag pushed on a side branch or on stage alone is not one, and is never offered.
 * Returns { tags, rejected }: tags are the versions, oldest first; rejected lists
 * { version, reason } for each v* tag that failed the check. With an origin remote
 * but no main ref fetched yet nothing is verifiable, so nothing is offered (fetchTags
 * fetches it); a repo with no origin and no main branch has no main to check against
 * and keeps every tag. Local git only.
 */
export function releaseTagState(dir) {
  const out = tryGit(dir, 'for-each-ref', '--format=%(refname)%09%(objecttype)%09%(*objecttype)', 'refs/tags/v*', MAIN_REF, 'refs/remotes/origin/main', 'refs/heads/main');
  const all = [];
  const present = new Set();
  if (out) {
    for (const line of out.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, type, peeled] = line.split('\t');
      if (refname.startsWith('refs/tags/')) {
        const t = refname.slice('refs/tags/'.length);
        if (/^v\d+\.\d+\.\d+$/.test(t)) all.push(t.slice(1));
      } else if (type === 'commit' || (type === 'tag' && peeled === 'commit')) {
        present.add(refname);
      }
    }
  }
  all.sort(compareVersions);
  let mainRef = null;
  let originKnown = null;
  if (present.has(MAIN_REF)) mainRef = MAIN_REF;
  else if (present.has('refs/remotes/origin/main')) mainRef = 'refs/remotes/origin/main';
  else if (present.has('refs/heads/main')) {
    originKnown = hasOrigin(dir);
    if (!originKnown) mainRef = 'refs/heads/main';
  }
  if (!mainRef && !(originKnown ?? hasOrigin(dir))) return { tags: all, rejected: [], mainRef: null };
  const tags = [];
  const rejected = [];
  if (!mainRef) {
    for (const v of all) rejected.push({ version: v, reason: "origin's main has not been fetched, so the tag cannot be checked: run the release check or git fetch origin main" });
    return { tags, rejected, mainRef: null };
  }
  const listed = all.length ? tryGit(dir, 'tag', '--merged', mainRef, '-l', 'v*') : '';
  // Not listed is not "none is on main".
  if (out === null || listed === null) return { tags: [], rejected: [], mainRef, unread: true };
  const merged = new Set(listed.split(/\r?\n/).filter(Boolean));
  for (const v of all) {
    if (merged.has(`v${v}`)) tags.push(v);
    else rejected.push({ version: v, reason: `v${v} is not on origin/main (a release tag must point at a commit on main)` });
  }
  return { tags, rejected, mainRef };
}

/** Release versions from the repo's v* tags that are on main, oldest first. */
export function releaseTags(dir) {
  return releaseTagState(dir).tags;
}

/** Fetch the release tags and origin's main (the tags' reference) from origin: refs only, safe while the checkout is in use. */
export function fetchTags(dir) {
  if (!hasOrigin(dir)) return { ok: false, error: 'no origin remote' };
  // Fast path: fetch tags and origin/main in one git invocation.
  try {
    git(dir, 'fetch', '--quiet', '--tags', 'origin', `+refs/heads/main:${MAIN_REF}`);
    return { ok: true };
  } catch {
    /* fall through for exact per-step diagnostics */
  }
  try {
    git(dir, 'fetch', '--quiet', '--tags', 'origin');
  } catch (e) {
    return { ok: false, error: String(e.stderr || e.message).split('\n')[0] };
  }
  try {
    git(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/main:${MAIN_REF}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `main: ${String(e.stderr || e.message).split('\n')[0]}` };
  }
}

const firstLine = (e) => String(e.stderr || e.message).split('\n').map((l) => l.trim()).find(Boolean) ?? 'git failed';

/** The private ref the release check keeps a repo's release branch in. Not
 *  refs/remotes/origin/*: a release folder fetches only tags and gains no branch. */
export const releaseBranchRef = (branch) => `refs/dodd/release-check/${branch}`;

/**
 * Fetch the branch releases are cut from into releaseBranchRef (refs only, like
 * fetchTags): `stage` (docs/shipping.md), else the remote's default branch. A
 * separate fetch from the tags, so a repo without the branch keeps its tag check.
 */
export function fetchReleaseBranch(dir) {
  if (!(tryGit(dir, 'remote') ?? '').split('\n').includes('origin')) return { ok: false, error: 'no origin remote' };
  const fetchBranch = (branch) => {
    try {
      git(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${releaseBranchRef(branch)}`);
      return { ok: true, branch, ref: releaseBranchRef(branch) };
    } catch (e) {
      return { ok: false, error: firstLine(e) };
    }
  };
  const stage = fetchBranch('stage');
  if (stage.ok || !/couldn't find remote ref/i.test(stage.error)) return stage;
  const head = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(tryGit(dir, 'ls-remote', '--symref', 'origin', 'HEAD') ?? '');
  return head ? fetchBranch(head[1]) : { ok: false, error: 'the remote has no stage branch and no default branch' };
}

/**
 * What the release branch has that the newest release lacks: the first-parent
 * history of v<latest>..<ref>, so each merged PR counts once, by its number and
 * title (GitHub writes the title into the merge commit's body); a direct commit
 * by its subject. A `Release <version>` commit is not a change: when the branch's
 * package.json is past the newest tag, that release is prepared and not finished.
 * Local git only; fetchReleaseBranch moves the ref. Null when the ref is missing.
 */
export function unreleasedChanges(dir, { ref, branch, latest, limit = 50 }) {
  const tip = tryGit(dir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  if (!tip) return null;
  const log = tryGit(dir, 'log', '--first-parent', '--format=%H%x1f%P%x1f%s%x1f%b%x1e', latest ? `v${latest}..${tip}` : tip) ?? '';
  const changes = [];
  for (const rec of log.split('\x1e')) {
    const [sha, parents = '', subject = '', body = ''] = rec.replace(/^\s+/, '').split('\x1f');
    if (!sha) continue;
    if (/^Release \d+\.\d+\.\d+$/.test(subject)) continue;
    const merged = parents.trim().split(/\s+/).slice(1);
    // Main merged back into stage (--finish says to when stage moved during a
    // release): every side it brings is in the release already, so it is no change.
    if (latest && merged.length && merged.every((p) => tryGit(dir, 'merge-base', '--is-ancestor', p, `v${latest}`) !== null)) continue;
    const pr = merged.length ? /^Merge pull request #(\d+) from (\S+)/.exec(subject) : null;
    const bodyTitle = body.split('\n').map((l) => l.trim()).find(Boolean);
    changes.push(pr ? { sha, pr: Number(pr[1]), title: bodyTitle || pr[2] } : { sha, pr: null, title: subject });
  }
  let prepared = null;
  try {
    const v = JSON.parse(tryGit(dir, 'show', `${tip}:package.json`) ?? '{}').version;
    if (/^\d+\.\d+\.\d+$/.test(v ?? '') && (!latest || compareVersions(v, latest) > 0)) prepared = v;
  } catch {
    /* no package.json on the branch */
  }
  return { branch, base: latest ?? null, tip, count: changes.length, changes: changes.slice(0, limit), prepared };
}

/** The web page comparing the newest release with the branch, for a GitHub origin
 *  (an SSH host alias such as github-<account> is github.com); null otherwise.
 *  Built from host, owner and repo only, never the URL's credentials. */
export function compareUrl(dir, base, branch) {
  const url = tryGit(dir, 'remote', 'get-url', 'origin') ?? '';
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url);
  if (!m || !/github/i.test(m[1])) return null;
  const host = m[1].includes('.') ? m[1] : 'github.com';
  const at = encodeURIComponent(branch);
  return `https://${host}/${m[2]}/${m[3]}/${base ? `compare/v${base}...${at}` : `commits/${at}`}`;
}

/** One checkout: its version, the releases, and whether it is a clean release. */
export function repoState(dir, { name } = {}) {
  let current = null;
  try {
    current = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version ?? null;
  } catch {
    /* no package.json */
  }
  const { tags, rejected, unread } = releaseTagState(dir);
  const latest = tags[tags.length - 1] ?? null;
  const status = tryGit(dir, 'status', '--porcelain');
  const dirty = (status ?? '').split('\n').filter(Boolean);
  return {
    name: name ?? path.basename(dir),
    dir,
    current,
    latest,
    tags,
    /** The tags could not be listed, so `latest` and `newer` say nothing. */
    tagsUnread: Boolean(unread),
    /** v* tags that are not on main, with why: never offered as releases (S-15). */
    rejected,
    /** Releases newer than this checkout. */
    newer: current ? tags.filter((t) => compareVersions(t, current) > 0) : [],
    branch: tryGit(dir, 'branch', '--show-current') || null,
    head: tryGit(dir, 'rev-parse', '--short', 'HEAD'),
    /** The release tag HEAD is exactly at, or null. */
    atTag: (tryGit(dir, 'describe', '--tags', '--exact-match', 'HEAD') ?? '').replace(/^v/, '') || null,
    dirty,
    hasOrigin: (tryGit(dir, 'remote') ?? '').split('\n').includes('origin'),
  };
}

// ------------------------------------------------------------------ the artifact source

/**
 * Where a core's releases come from: 'git' (its v* tags on main, fetched from origin) or
 * 'artifact' (GitHub Releases that carry this platform's artifact, lib/release-fetch.mjs) for a
 * core installed from a release artifact. upgrade.mjs, the release-check job and the dashboard
 * ask this first, then read repoState or artifactRepoState.
 */
export const releaseSource = (dir) => (coreDist(dir) === 'artifact' ? 'artifact' : 'git');

/**
 * repoState for the artifact source: the version installed (its package.json), the releases with
 * this platform's artifact, and `commits` (version -> tag commit, checked to be on main; offline,
 * from the manifest asset). Only the newest release above `current` (or `want`) is checked and
 * offered. A failed listing is `fetchError`, not a throw. `from`: a folder of downloaded files.
 */
export async function artifactRepoState(dir, { name, repo = CORE_REPO, artifact = CORE_NAME, from = null, want = null, ...fetchOpts } = {}) {
  let current = null;
  try {
    current = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version ?? null;
  } catch { /* no package.json */ }
  let manifest = null;
  try {
    manifest = readManifest(dir);
  } catch { /* a git core moving to artifacts */ }
  const base = { name: name ?? path.basename(dir), dir, current, source: 'artifact', branch: null, head: manifest?.commit?.slice(0, 7) ?? null, atTag: manifest ? current : null, dirty: [], hasOrigin: false };
  let listed;
  try {
    listed = await listReleases({ repo, name: artifact, current, from, want, ...fetchOpts });
  } catch (e) {
    return { ...base, latest: null, tags: [], newer: [], rejected: [], commits: {}, fetchError: e.message };
  }
  const tags = listed.releases.map((r) => r.version).sort(compareVersions);
  const commits = Object.fromEntries(listed.releases.filter((r) => r.commit).map((r) => [r.version, r.commit]));
  return {
    ...base, latest: tags[tags.length - 1] ?? null, tags, rejected: listed.rejected, commits, fetchError: null,
    newer: current ? Object.keys(commits).filter((t) => compareVersions(t, current) > 0).sort(compareVersions) : [],
  };
}

/** upgradeNotesBetween from an installed release folder's own files (an artifact has no tags to read). */
export function upgradeNotesFromFolder(dir, from, to, { name } = {}) {
  const read = (rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch { return null; } };
  const text = read('CHANGELOG.md');
  const sections = text ? sectionsBetween(text, from, to) : [];
  return { sections, notes: collectUpgradeNotes(sections, { label: (v) => `${name ?? path.basename(dir)} ${v}`, readFile: (v) => read(releaseFile(v)) }) };
}

/** The changelog sections between two versions, from the target tag's CHANGELOG.md. */
export function changelogBetween(dir, from, to) {
  const text = tryGit(dir, 'show', `v${to}:CHANGELOG.md`);
  return text ? sectionsBetween(text, from, to) : [];
}

/**
 * What an install must do by hand for each release after `from` up to `to`, read
 * at tag v<to>: each version's changelog/<v>.md "## Upgrade steps", else the
 * CHANGELOG section's "### Upgrade notes" (releases made before the files
 * existed). Labelled "<name> <version>"; versions with nothing to do are left out.
 */
export function upgradeNotesBetween(dir, from, to, { name, sections } = {}) {
  const between = sections ?? changelogBetween(dir, from, to);
  return collectUpgradeNotes(between, { label: (v) => `${name ?? path.basename(dir)} ${v}`, readFile: (v) => tryGit(dir, 'show', `v${to}:${releaseFile(v)}`) });
}

/** Why the parsed settings can't name the packs, or null. An empty file (null) names none. */
export function settingsProblem(cfg) {
  if (cfg != null && (typeof cfg !== 'object' || Array.isArray(cfg))) return 'it holds no settings (saved as UTF-16, or a word or a list alone)';
  const roots = cfg?.moduleRoots ?? [];
  if (!Array.isArray(roots)) return 'moduleRoots is not a list';
  return roots.every((r) => typeof r === 'string') ? null : 'moduleRoots has an entry that is not a path';
}

/** The workspace's packs: each moduleRoots folder's git checkout that has a
 *  package.json (its version) and release tags or an origin. `yaml` parses the config; a config that is
 *  there and can't be read is an error, never "no packs". */
export function packRepos(ws, yaml) {
  const cfg = path.join(ws, 'dodd.config.yaml');
  if (!yaml || !fs.existsSync(cfg)) return [];
  let roots = [];
  try {
    const parsed = yaml.parse(fs.readFileSync(cfg, 'utf8'));
    const problem = settingsProblem(parsed);
    if (problem) throw new Error(problem);
    roots = parsed?.moduleRoots ?? [];
  } catch (e) {
    throw new Error(`${cfg} can't be read, so its packs aren't known: ${e.message.split('\n')[0]}`);
  }
  const seen = new Map();
  for (const r of roots) {
    const top = tryGit(path.resolve(ws, r), 'rev-parse', '--show-toplevel');
    if (!top) continue;
    const dir = path.resolve(top);
    if (!fs.existsSync(path.join(dir, 'package.json'))) continue;
    seen.set(dir.toLowerCase(), dir);
  }
  // In the versions layout a pack runs from versions/<name>@<version>: its name is <name>.
  return [...seen.values()].map((dir) => ({ dir, name: path.basename(dir).replace(/@\d+\.\d+\.\d+(-legacy)?$/, '') }));
}

/** Why a checkout cannot fast-forward to v<target>, or [] when it can. */
export function upgradeProblems(state, target) {
  const problems = [];
  const unknown = gitStatusFailure(state.dir);
  if (unknown) problems.push(`whether ${state.dir} has uncommitted changes is not known: git status failed (${unknown}). Run git status there, repair what it says, then try again`);
  if (state.dirty.length) problems.push(`uncommitted changes in ${state.dir}:\n${state.dirty.join('\n')}`);
  if (state.branch !== 'main') problems.push(`${state.dir} is on ${state.branch ?? 'a detached HEAD'}, not main`);
  if (tryGit(state.dir, 'merge-base', '--is-ancestor', 'HEAD', `v${target}`) === null) {
    problems.push(`${state.dir} has commits that v${target} does not contain: push them as a branch, open a PR, and upgrade after the release`);
  }
  return problems;
}

/** Fast-forward a checkout to a release tag. */
export function fastForward(dir, target, revision = `v${target}`) {
  git(dir, 'merge', '--quiet', '--ff-only', revision);
}
