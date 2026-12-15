#!/usr/bin/env node
// Publish a release of the core to a release-only repo: a repo that holds one
// history-free snapshot per release, so a reader with access to it can install and
// update Dodd without seeing the core's development history (docs/shipping.md,
// "Publishing to a release repo").
//
//   node ops/scripts/publish-release.mjs <version> [--repo <owner/name|url|path>]... [--ws <workspace>]
//        [--dir <core checkout>] [--remote <name>] [--dry-run]
//
// Where it publishes comes from config, never from code: --repo (repeatable), else
// the env var DODD_RELEASE_PUBLISH_REPOS (separated by ; or ,), else `release.publishRepos`
// in the workspace's dodd.config.yaml (--ws, else DODD_HOME). `owner/name` is the same
// host as this checkout's origin with that path; a URL or a local path is used as is.
//
// For each target repo it:
//   1. refuses unless v<version> is a release of this checkout: a tag on origin's main
//      (releaseTagState, S-15), and the target is not this checkout's own origin;
//   2. exports the tree of v<version> (git archive), without .github/workflows (the
//      release repo runs no CI: the core's workflows need secrets and mean nothing there);
//   3. scans the exported files with leak-scan.mjs --require-denylist, and the commit and
//      tag messages with the outward-text rules: a finding refuses, before anything is pushed;
//   4. commits the whole tree as ONE commit on the target's main, on top of the previous
//      snapshot (the first is a root commit; a file deleted since the last release is
//      gone), with a neutral author, and tags it v<version> (annotated, the CHANGELOG
//      section as the message);
//   5. pushes main and the tag together (no force). With --dry-run it stops before.
// Re-running for a version that is already published with the same tree changes nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { compareVersions, sections } from './lib/changelog.mjs';
import { denylistSources, scanOutward } from './lib/leak-rules.mjs';
import { fetchTags, releaseTagState } from './lib/releases.mjs';
import { yamlLib } from './lib/migrations.mjs';

const SELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCAN = path.join(SELF, 'ops', 'scripts', 'leak-scan.mjs');

/** The neutral identity every snapshot commit and tag carries (never the local git config). */
export const AUTHOR = { name: 'Dodd release', email: 'noreply@users.noreply.github.com' };
/** Paths left out of a snapshot. */
export const EXCLUDE = ['.github/workflows'];

const SPEC = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const gitOut = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...opts }).trim();
const gitTry = (cwd, args, opts) => {
  try {
    return gitOut(cwd, args, opts);
  } catch {
    return null;
  }
};
const firstLine = (e) => String(e.stderr || e.message).split('\n').map((l) => l.trim()).find(Boolean) ?? 'git failed';
class Refusal extends Error {}
const refuse = (msg) => {
  throw new Refusal(msg);
};

/** `release.publishRepos` from <ws>/dodd.config.yaml: a list of owner/name, [] when unset. Throws on a bad value. */
export function configuredRepos(ws, yaml) {
  if (!ws) return [];
  const file = ['dodd.config.yaml', 'jarvis.config.yaml'].map((f) => path.join(ws, f)).find((f) => fs.existsSync(f));
  if (!file) return [];
  const list = yaml.parse(fs.readFileSync(file, 'utf8'))?.release?.publishRepos ?? [];
  if (!Array.isArray(list) || list.some((s) => typeof s !== 'string' || !SPEC.test(s))) throw new Error(`${file}: release.publishRepos must be a list of owner/name`);
  return list;
}

/** The target specs: --repo flags, else the env var, else the workspace config. */
export function targetSpecs({ flags = [], env = process.env, ws = null, yaml = null } = {}) {
  if (flags.length) return flags;
  const fromEnv = (env.DODD_RELEASE_PUBLISH_REPOS ?? '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  if (fromEnv.length) return fromEnv;
  return configuredRepos(ws, yaml ?? yamlLib(SELF));
}

/** The remote URL for a spec: owner/name takes origin's host and style; a URL or path is used as is. */
export function targetUrl(spec, originUrl) {
  if (!SPEC.test(spec) || fs.existsSync(spec)) return spec;
  const hosted = /^(?:(?!file:)[A-Za-z][A-Za-z0-9+.-]*:\/\/|[^/\\:@]+@[^/\\:]+:)/.test(originUrl ?? '');
  const m = /^(.*[:/])([^/:]+)\/([^/]+?)(\.git)?\/?$/.exec(originUrl ?? '');
  if (!hosted || !m) refuse(`cannot turn "${spec}" into a URL: this checkout's origin is not a hosted remote. Pass a URL or a path with --repo`);
  return `${m[1]}${spec}${m[4] ?? ''}`;
}

const norm = (u) => String(u).trim().replace(/\\/g, '/').replace(/\.git\/?$/i, '').replace(/\/+$/, '').toLowerCase();

/** Every tag-less snapshot step in one place so the dry run and the real run share it. */
function exportTree({ dir, version, work }) {
  const tarFile = path.join(path.dirname(work), 'export.tar');
  gitOut(dir, ['archive', '--format=tar', `--output=${tarFile}`, `v${version}`]);
  // Relative names only (cwd = work): a drive letter in a tar argument reads as a remote host.
  const r = spawnSync('tar', ['-xf', '../export.tar'], { cwd: work, encoding: 'utf8' });
  if (r.status !== 0) refuse(`could not unpack the export: ${(r.stderr || r.error?.message || 'tar failed').split('\n')[0]}`);
  for (const x of EXCLUDE) fs.rmSync(path.join(work, x), { recursive: true, force: true });
}

/** Publish v<version> of the checkout `dir` to one target. Returns { action, ... }; throws Refusal when it must not go. */
export function publishTo({ dir, version, target, remote = 'origin', dryRun = false, log = console.log, env = process.env }) {
  const tag = `v${version}`;
  const originUrl = gitTry(dir, ['remote', 'get-url', remote]);
  const url = targetUrl(target, originUrl);
  if (originUrl && norm(url) === norm(originUrl)) refuse(`${target} is this checkout's own ${remote}: the release repo must be a different repository`);

  // 1. only a real release
  if (originUrl) {
    const f = fetchTags(dir);
    if (!f.ok) refuse(`could not fetch the releases from ${remote}: ${f.error}`);
  }
  const state = releaseTagState(dir);
  if (!state.tags.includes(version)) {
    const bad = state.rejected.find((r) => r.version === version);
    refuse(bad ? `${tag} is not a release: ${bad.reason}` : `no release ${tag} in the checkout (releases on main: ${state.tags.slice(-5).join(', ') || 'none'})`);
  }
  const section = sections(gitOut(dir, ['show', `${tag}:CHANGELOG.md`])).find((s) => s.version === version && !s.unreleased);
  if (!section) refuse(`CHANGELOG.md at ${tag} has no "## ${version}" section`);
  const tagMessage = `Dodd core ${version}${section.date ? ` (${section.date})` : ''}\n\n${section.body.trim()}\n`;
  const commitMessage = `Dodd core ${version}\n\nRelease snapshot of ${tag}: the whole tree of the release, without history.\n`;
  for (const [what, text] of [['tag message', tagMessage], ['commit message', commitMessage]]) {
    const hits = scanOutward(text, dir, { env });
    if (hits.length) refuse(`the leak scan refuses the ${what}: ${hits.length} finding(s), nothing was pushed:\n${hits.slice(0, 10).map((h) => `  line ${h.line}  ${h.rule}  ${h.shown}`).join('\n')}`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-publish-'));
  const work = path.join(tmp, 'work');
  try {
    fs.mkdirSync(work);
    // Commits and tags are made in an isolated config (no signing, hooks, templates or identity of the user);
    // fetch and push use the normal one (credentials).
    const emptyConfig = path.join(tmp, 'empty.gitconfig');
    fs.writeFileSync(emptyConfig, '');
    const iso = { ...env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_SYSTEM: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' };
    const when = `${Math.floor(Date.now() / 1000)} +0000`;
    const ident = { GIT_AUTHOR_NAME: AUTHOR.name, GIT_AUTHOR_EMAIL: AUTHOR.email, GIT_COMMITTER_NAME: AUTHOR.name, GIT_COMMITTER_EMAIL: AUTHOR.email, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
    const w = (args, extra = {}) => gitOut(work, args, { env: { ...iso, ...extra } });
    const wNet = (args) => gitOut(work, args, { env });
    w(['init', '-q', '-b', 'main']);
    w(['config', 'core.autocrlf', 'false']);
    w(['config', 'core.safecrlf', 'false']);
    w(['config', 'commit.gpgsign', 'false']);
    w(['config', 'tag.gpgsign', 'false']);
    w(['remote', 'add', 'origin', url]);

    // 2. the target's current state
    let heads;
    try {
      heads = wNet(['ls-remote', '--heads', '--tags', 'origin']);
    } catch (e) {
      refuse(`cannot read the release repo: ${firstLine(e)}`);
    }
    const refs = new Map(heads.split('\n').filter(Boolean).map((l) => l.split(/\s+/).reverse()));
    const published = [...refs.keys()].map((r) => /^refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(r)?.[1]).filter(Boolean).sort(compareVersions);
    const newer = published.filter((v) => compareVersions(v, version) > 0);
    const hasTag = refs.has(`refs/tags/${tag}`);
    if (newer.length && !hasTag) refuse(`the release repo already has newer releases (${newer.join(', ')}): snapshots are published in order`);
    const hasMain = refs.has('refs/heads/main');
    if (hasMain) {
      wNet(['fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
      w(['checkout', '-q', '-B', 'main', 'origin/main']);
    }
    if (hasTag) wNet(['fetch', '-q', '--no-tags', 'origin', `+refs/tags/${tag}:refs/tags/${tag}`]);

    // 3. the snapshot
    for (const e of fs.readdirSync(work)) if (e !== '.git') fs.rmSync(path.join(work, e), { recursive: true, force: true });
    exportTree({ dir, version, work });
    w(['add', '-A', '-f']);
    // The tree must be the tag's tree: same files, same bytes, same modes (minus the excluded paths).
    const expected = gitOut(dir, ['ls-tree', '-r', '-z', tag]).split('\0').filter(Boolean).map((l) => {
      const [meta, p] = l.split('\t');
      const [mode, , sha] = meta.split(' ');
      return { mode, sha, p };
    });
    if (expected.some((e) => e.mode === '120000' || e.mode === '160000')) refuse(`${tag} holds a symlink or a submodule: a snapshot cannot carry them`);
    const wantExec = expected.filter((e) => e.mode === '100755' && !EXCLUDE.some((x) => e.p === x || e.p.startsWith(`${x}/`))).map((e) => e.p);
    if (wantExec.length) execFileSync('git', ['update-index', '--chmod=+x', '-z', '--stdin'], { cwd: work, input: wantExec.join('\0') + '\0', env: iso });
    const actual = new Map(w(['ls-files', '-s', '-z']).split('\0').filter(Boolean).map((l) => {
      const [meta, p] = l.split('\t');
      const [mode, sha] = meta.split(' ');
      return [p, `${mode} ${sha}`];
    }));
    const want = expected.filter((e) => !EXCLUDE.some((x) => e.p === x || e.p.startsWith(`${x}/`)));
    const wrong = want.filter((e) => actual.get(e.p) !== `${e.mode} ${e.sha}`);
    if (wrong.length || actual.size !== want.length) refuse(`the snapshot differs from ${tag} (${wrong.length} file(s) changed, ${actual.size} against ${want.length} files): ${wrong.slice(0, 5).map((e) => e.p).join(', ')}`);
    const tree = w(['write-tree']);
    log(`  ${tag}: ${want.length} files (excluded: ${EXCLUDE.join(', ')}), tree ${tree.slice(0, 10)}`);

    // 4. already published?
    if (hasTag) {
      const tagTree = gitTry(work, ['rev-parse', `${tag}^{tree}`]);
      if (tagTree === tree) return { action: 'already-published', tree };
      refuse(`${tag} is already in the release repo with a different tree: a published tag is never moved`);
    }

    // 5. the leak scan over exactly what will be pushed
    const deny = denylistSources(dir, env).map(([, text]) => text).join('\n');
    const scan = spawnSync(process.execPath, [SCAN, '--root', work, '--require-denylist'], { encoding: 'utf8', env: { ...env, LEAK_SCAN_DENYLIST: deny } });
    if (scan.status !== 0) refuse(`the leak scan found something in the ${tag} snapshot, nothing was pushed:\n${`${scan.stdout}${scan.stderr}`.split('\n').filter((l) => l.trim() && !/^\[leak-scan\] denylist/.test(l)).slice(0, 25).join('\n')}`);
    log('  leak scan over the snapshot: clean');

    // 6. commit and tag
    const parent = hasMain ? w(['rev-parse', 'HEAD']) : null;
    const parentTree = parent ? w(['rev-parse', 'HEAD^{tree}']) : null;
    let commit = parent;
    if (parentTree === tree) log(`  the tree equals the latest snapshot: tagging it, no new commit`);
    else {
      const msgFile = path.join(tmp, 'commit.txt');
      fs.writeFileSync(msgFile, commitMessage);
      commit = w(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', msgFile], ident);
      w(['update-ref', '-m', `release ${version}`, 'refs/heads/main', commit]);
    }
    const tagFile = path.join(tmp, 'tag.txt');
    fs.writeFileSync(tagFile, tagMessage);
    w(['tag', '-a', tag, commit, '-F', tagFile], ident);
    // The author really is the neutral one, whatever the local config says.
    const who = w(['log', '-1', '--format=%an <%ae> | %cn <%ce>', commit]);
    if (who !== `${AUTHOR.name} <${AUTHOR.email}> | ${AUTHOR.name} <${AUTHOR.email}>`) refuse(`the commit identity is not the neutral one (${who})`);
    log(`  ${parent ? `commit on top of ${parent.slice(0, 7)}` : 'root commit'} ${commit.slice(0, 7)}, annotated tag ${tag}`);

    if (dryRun) return { action: 'dry-run', tree, commit, root: !parent };
    try {
      wNet(['push', '--atomic', 'origin', 'refs/heads/main:refs/heads/main', `refs/tags/${tag}:refs/tags/${tag}`]);
    } catch (e) {
      refuse(`the push was refused (${firstLine(e)}). Nothing was forced.`);
    }
    return { action: 'published', tree, commit, root: !parent };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function usage(msg) {
  console.error(`${msg ? `publish-release: ${msg}\n` : ''}usage: publish-release.mjs <version> [--repo <owner/name|url|path>]... [--ws <workspace>] [--dir <core checkout>] [--remote <name>] [--dry-run]`);
  process.exit(2);
}

async function main(argv) {
  const flags = [];
  let version = null;
  let dir = SELF;
  let remote = 'origin';
  let ws = (process.env.DODD_HOME ?? process.env.JARVIS_HOME)?.trim() || null;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') flags.push(argv[++i] ?? usage('--repo needs a value'));
    else if (a === '--dir') dir = path.resolve(argv[++i] ?? usage('--dir needs a value'));
    else if (a === '--ws') ws = path.resolve(argv[++i] ?? usage('--ws needs a value'));
    else if (a === '--remote') remote = argv[++i] ?? usage('--remote needs a value');
    else if (a === '--dry-run') dryRun = true;
    else if (/^v?\d+\.\d+\.\d+$/.test(a) && !version) version = a.replace(/^v/, '');
    else usage(`unknown argument ${a}`);
  }
  if (!version) usage('a version is required');
  let specs;
  try {
    specs = targetSpecs({ flags, ws });
  } catch (e) {
    usage(e.message);
  }
  if (!specs.length) usage('no release repo configured: pass --repo, set DODD_RELEASE_PUBLISH_REPOS, or set release.publishRepos in the workspace config (docs/configuration.md)');
  if (gitTry(dir, ['rev-parse', '--show-toplevel']) === null) usage(`${dir} is not a git checkout`);
  let failed = 0;
  for (const spec of specs) {
    console.log(`\n== v${version} -> ${SPEC.test(spec) ? spec : 'the given repo'}${dryRun ? ' (dry run)' : ''}`);
    try {
      const r = publishTo({ dir, version, target: spec, remote, dryRun });
      console.log(r.action === 'already-published' ? `  already published with the same tree: nothing to do` : r.action === 'dry-run' ? `  dry run: would push main (${r.commit.slice(0, 7)}) and tag v${version}` : `  pushed main and tag v${version}`);
    } catch (e) {
      failed++;
      console.error(`publish-release: ${e instanceof Refusal ? e.message : e.stack || e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (isMainModule(import.meta.url)) await main(process.argv.slice(2));
