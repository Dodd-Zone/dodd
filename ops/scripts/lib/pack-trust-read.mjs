// Read a pack repository on GitHub before the owner trusts it (`dodd packs trust`): which repository it is, the
// newest release this core can run, and what that release adds and asks for.
//
// Reading runs nothing from the repository. Git fetches it into a scratch store; the release's files are written
// without this machine's Git configuration (so none of its filters or hooks see them) and with links as plain
// files; then they are read as data. No package manager starts and nothing is imported. The scratch folder is
// removed at the end. The files are checked by verifyRelease, the same check a Dodd-Zone release passes.
//
// Private repositories use the owner's own sign-in: Git's for the files, gh's (or GH_TOKEN) for GitHub's API. No
// token is stored, and `clean` takes one out of any text that is shown.
//
// Selftest: node ops/scripts/pack-trust.selftest.mjs

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ghEnvFor } from '../../../packages/core-lib/src/gh-accounts.mjs';
import { HOST_CAPABILITIES } from '../../../packages/core-lib/src/pack-gate.mjs';
import { checkHostCompatibility, parsePackManifest } from '../../../packages/core-lib/src/pack-host.mjs';
import { parseToolDescriptor } from '../../../packages/core-lib/src/pack-tools.mjs';
import { replaceTokens } from '../../../packages/core-lib/src/token-shapes.mjs';
import { compareVersions } from '../../../packages/core-lib/src/version.mjs';
import { upgradeSteps } from './changelog.mjs';
import { yamlLib } from './migrations.mjs';
import { defaultExec, trustedOrigin, verifyRelease } from './pack-provenance.mjs';
import { communitySource, isRepository } from './pack-trust.mjs';
import { GITHUB_API, GITHUB_HOST, assetNames, findGh, resolveToken } from './release-fetch.mjs';
import { MAIN_REF } from './releases.mjs';
import { createScratch } from './scratch.mjs';

const FETCH_TIMEOUT_MS = 5 * 60_000;
/** Releases looked at, newest first, for one this core can run. */
const MAX_RELEASES = 50;
const MAX_TEXT = 1024 * 1024;
const MAX_LOCK = 16 * 1024 * 1024;
const MAX_ASSET = 64 * 1024 * 1024;
/** No configuration of this machine: a filter or hook set there must not run on the repository's files. */
const NO_CONFIG = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_COUNT: '0', GIT_CONFIG_PARAMETERS: '' };

class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const refuse = (code, message) => { throw new Refusal(code, message); };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/**
 * Text from outside (the repository, git, gh, GitHub) as one short line that is safe to print: no user info in an
 * address, no token, no control or invisible character that could rewrite the terminal.
 */
export function clean(text, max = 160) {
  const masked = replaceTokens(String(text ?? '').slice(0, 4000).replace(/(:\/\/)[^\s'"]*@/g, '$1'), () => '***', { loose: true });
  const line = masked.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

/** The line of a failed git or gh run that says why. */
function reasonOf(e) {
  const lines = String(e.stderr || e.message || '').split(/\r?\n/).filter((l) => l.trim());
  return clean(lines.find((l) => /^(fatal|error|remote error)\b/i.test(l.trim())) ?? lines[0] ?? 'no reason given');
}

// ------------------------------------------------------------------ GitHub

/** GET from GitHub's API: the JSON, or null for 404. A redirect means the repository has another name now. */
async function get({ fetchImpl, token }, what, repository) {
  let res;
  try {
    res = await fetchImpl(`${GITHUB_API}/${what}`, {
      redirect: 'manual', signal: AbortSignal.timeout(30_000),
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'dodd', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
  } catch (e) {
    refuse('github-unreachable', `GitHub could not be reached (${clean(e.cause?.code ?? e.name)})`);
  }
  if (res.status === 404) return null;
  if (res.status >= 300 && res.status < 400) refuse('repository-moved', `${repository} has another name on GitHub now. Open its page and use the name you see there`);
  if (!res.ok) refuse('github-refused', `GitHub answered HTTP ${res.status}${[403, 429].includes(res.status) ? ': too many requests, or a sign-in without access' : res.status === 401 ? ': check gh auth status or GH_TOKEN' : ''}`);
  return res.json();
}

/**
 * Whether GitHub Actions of this repository built the release's file from exactly this commit:
 * { state: verified | missing | not-checked, reason }. `missing` covers a release without a file and a
 * check that fails; `not-checked` means this machine cannot ask.
 */
export function attestationOf({ repository, version, commit, assets, dir, token, env = process.env, gh = findGh({ env }), run = spawnSync }) {
  const name = assetNames({ name: repository.split('/')[1], version }).tarball;
  const asset = assets.find((a) => a?.name === name);
  if (!asset) return { state: 'missing', reason: `the release has no file ${name}` };
  if (!(asset.size > 0 && asset.size <= MAX_ASSET)) return { state: 'missing', reason: `${name} is empty or too large to check` };
  if (!gh || !token) return { state: 'not-checked', reason: gh ? 'gh is not signed in: run gh auth login' : 'the GitHub command gh is not installed' };
  const opts = { encoding: 'utf8', windowsHide: true, timeout: 180_000, maxBuffer: 16 * 1024 * 1024, env: { ...env, GH_HOST: GITHUB_HOST, GH_PROMPT_DISABLED: '1', GH_TOKEN: token } };
  const got = run(gh, ['release', 'download', `v${version}`, '--repo', repository, '--pattern', name, '--dir', dir], opts);
  if (got.error || got.status !== 0) return { state: 'not-checked', reason: `${name} could not be downloaded: ${reasonOf(got.error ?? got)}` };
  const r = run(gh, ['attestation', 'verify', path.join(dir, name), '--repo', repository, '--source-digest', commit, '--deny-self-hosted-runners', '--format', 'json'], opts);
  if (r.error || /unknown (command|flag)/i.test(r.stderr ?? '')) return { state: 'not-checked', reason: `gh cannot check attestations: ${reasonOf(r.error ?? r)}` };
  try {
    if (r.status === 0 && JSON.parse(r.stdout).length > 0) return { state: 'verified', reason: null };
  } catch { /* not a verified answer */ }
  return { state: 'missing', reason: reasonOf(r) };
}

// ------------------------------------------------------------------ the packages a pack runs with

/**
 * The npm packages the pack runs with, from its own pnpm-lock.yaml: { count }, or a refusal. Dodd installs a
 * community pack's packages without install scripts, since a script would run code before the owner says yes. So a
 * pack that needs one is refused here: a script of its own, a pnpm hook file, or a package that its settings
 * allow to build or its lock file marks. Tools for its author (devDependencies) are not installed and do not
 * count. A lock file of pnpm 9 or later no longer marks such packages, so the install must still switch scripts off.
 */
export function runtimePackages({ pkg, files, lock, workspace }) {
  const own = ['preinstall', 'install', 'postinstall'].filter((s) => pkg.scripts?.[s]);
  const hook = files.find((f) => /^\.pnpmfile\.[cm]?js$/.test(f));
  const settings = [isObject(pkg.pnpm) ? pkg.pnpm : {}, isObject(workspace) ? workspace : {}];
  const scripts = (what) => refuse('install-scripts', `${what}. Such a script runs code before you can say yes, so Dodd never runs one and cannot use this pack`);
  if (own.length) scripts(`its package.json has an install script of its own (${own.join(', ')})`);
  if (files.includes('binding.gyp')) scripts('its binding.gyp starts a build during the install');
  if (hook) scripts(`its ${hook} runs during the install`);
  if (settings.some((s) => s.configDependencies)) scripts('its configDependencies run during the install');

  const wanted = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies });
  if (!wanted.length) return { count: 0 };
  if (settings.some((s) => s.dangerouslyAllowAllBuilds || s.onlyBuiltDependenciesFile)) scripts('its pnpm settings let every package run install scripts');
  const allowed = settings.flatMap((s) => [...strings(s.onlyBuiltDependencies), ...Object.entries(isObject(s.allowBuilds) ? s.allowBuilds : {}).filter(([, on]) => on === true).map(([k]) => k)])
    .map((p) => new RegExp(`^${p.replace(/(?!^)@.*$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`));

  const unlocked = (why) => refuse('packages-not-locked', `${why}. Dodd installs only what a pack's own pnpm-lock.yaml pins by hash`);
  if (!isObject(lock)) unlocked('it needs npm packages and has no pnpm-lock.yaml that can be read');
  const importer = isObject(lock.importers) ? lock.importers['.'] : lock;
  const nodes = lock.snapshots ?? lock.packages ?? {};
  const todo = [importer?.dependencies, importer?.optionalDependencies].flatMap((d) => Object.entries(d ?? {}));
  const missing = wanted.find((name) => !todo.some(([n]) => n === name));
  if (missing) unlocked(`its pnpm-lock.yaml does not have ${clean(missing, 80)}`);
  const seen = new Set();
  while (todo.length) {
    const [name, v] = todo.pop();
    const version = String(isObject(v) ? v.version : v);
    const key = [`${name}@${version}`, version, `/${name}@${version}`].find((k) => Object.hasOwn(nodes, k));
    if (!key) unlocked(`its pnpm-lock.yaml does not have ${clean(name, 80)} ${clean(version, 80)}`);
    if (seen.has(key)) continue;
    seen.add(key);
    const node = nodes[key] ?? {};
    const about = lock.snapshots ? lock.packages?.[key.replace(/\(.*$/, '')] : node;
    const real = key.replace(/^\//, '').replace(/(?!^)@.*$/, '');
    if (typeof about?.resolution?.integrity !== 'string') unlocked(`its pnpm-lock.yaml has no hash for ${clean(real, 80)}`);
    if (about.requiresBuild === true || node.requiresBuild === true || allowed.some((re) => re.test(real))) scripts(`its package ${clean(real, 80)} needs an install script`);
    todo.push(...Object.entries({ ...node.dependencies, ...node.optionalDependencies }));
  }
  return { count: seen.size };
}

// ------------------------------------------------------------------ what the release holds

const KINDS = { job: 'jobs', command: 'commands', tool: 'agent tools', service: 'services', page: 'pages', provider: 'dashboard providers', startup: 'startup code', route: 'routes' };

/** What the release adds and asks for, from its manifest, its module manifests and its tool descriptors. */
function contents({ manifest, files, text, yaml }) {
  const named = new Map();
  const asks = { secrets: new Set(manifest.requires.secrets), capabilities: new Set(manifest.requires.capabilities), tasks: new Set() };
  const add = (kind, name) => named.set(kind, [...(named.get(kind) ?? []), clean(name, 64)]);
  for (const f of files.filter((x) => /(^|\/)dodd\.module\.yaml$/.test(x))) {
    let m = null;
    try { m = yaml.parse(text(f)); } catch { /* the gate reports it once the pack is installed */ }
    add('modules', typeof m?.name === 'string' ? m.name : `${f} (cannot be read)`);
    // A launch adapter has no contribution type, so only the module manifest shows it. It starts the dashboard.
    if (m?.launchAdapter) add('launch adapters', m.name ?? f);
    for (const k of ['inbound', 'overview', 'attention']) if (m?.contributes?.[k]?.length) add('dashboard sources', `${m.name ?? f} (${k})`);
    for (const s of strings(m?.requires?.secrets)) asks.secrets.add(s);
    for (const c of strings(m?.requires?.capabilities)) asks.capabilities.add(c);
  }
  for (const c of manifest.contributions) {
    const tool = c.type === 'tool' && c.entry ? parseToolDescriptor(text(c.entry) ?? '') : null;
    add(KINDS[c.type], tool?.descriptor?.name ?? c.id);
    for (const g of tool?.descriptor?.grants ?? []) asks.tasks.add(g);
  }
  const list = (label, xs) => (xs.length ? [`${label}: ${xs.map((x) => clean(x, 80)).join(', ')}`] : []);
  return {
    adds: [...named].map(([kind, xs]) => `${kind}: ${xs.join(', ')}`),
    asks: [
      ...list('secrets', [...asks.secrets]), ...list('capabilities', [...asks.capabilities]), ...list('your tasks', [...asks.tasks]),
      ...list('other packs', Object.entries(manifest.dependencies.required).map(([id, range]) => `${id} ${range}`)),
    ],
  };
}

/** The newest release this core can run: { version, manifest, skipped }. */
function pickRelease({ repository, releases, branch, show, host }) {
  const versions = Object.keys(releases).sort(compareVersions).reverse();
  if (!versions.length) refuse('no-release', `${repository} has no release. A release is a tag such as v1.0.0 on its branch ${branch}`);
  const skipped = [];
  for (const version of versions.slice(0, MAX_RELEASES)) {
    const p = parsePackManifest(show(`${releases[version]}:dodd.pack.yaml`) ?? '');
    const why = p.ok ? checkHostCompatibility(p.manifest, host).reasons.map((r) => r.message) : p.errors.map((e) => `dodd.pack.yaml ${e.path}: ${e.message}`);
    if (!why.length) return { version, manifest: p.manifest, skipped };
    skipped.push(`v${version} (${clean(why[0], 120)})`);
  }
  return refuse('no-compatible-release', `no release of ${repository} runs on core ${host.coreVersion}: ${skipped.slice(0, 3).join('; ')}`);
}

/**
 * Read `<owner>/<repo>`. Returns { ok: true, facts } or { ok: false, code, message }. `facts` holds everything
 * the owner is shown and everything a trust record keeps (pack-trust.mjs). `url` is a clone address for a
 * machine that reaches GitHub another way, such as an SSH alias. `exec`, `fetchImpl` and `attest` are for tests.
 */
export async function readRepository({ repository, url = null, coreRoot, coreVersion, env = process.env, exec = defaultExec, fetchImpl = globalThis.fetch, attest = attestationOf, token }) {
  let scratch = null;
  try {
    if (!isRepository(repository)) refuse('not-a-repository', 'name a GitHub repository as <owner>/<repo>');
    if (url !== null) checkUrl(url, repository, exec);
    const ghEnv = ghEnvFor(['--repo', repository], env);
    const api = { fetchImpl, token: token === undefined ? resolveToken({ env: ghEnv }) : token };

    const info = await get(api, `repos/${repository}`, repository);
    if (!info) refuse('repository-not-found', `GitHub has no repository ${repository}, or the account signed in here cannot see it. For a private repository run gh auth login first`);
    const branch = info.default_branch;
    if (!Number.isSafeInteger(info.id) || info.id < 1 || !isRepository(info.full_name) || typeof branch !== 'string' || !/^(?!-)[^\s:*?[\\^~]+$/.test(branch)) refuse('github-refused', 'GitHub gave an answer about the repository that Dodd cannot use');
    if (info.full_name.toLowerCase() !== repository.toLowerCase()) refuse('repository-moved', `${repository} is ${info.full_name} on GitHub now: use that name`);
    const name = info.full_name;
    const source = communitySource(name);

    scratch = createScratch('pack-trust');
    const store = path.join(scratch.dir, 'store.git');
    const git = (args, more = {}, config = []) => exec('git', ['-c', 'core.fsmonitor=false', ...config, '--git-dir', store, ...args], { env: { ...env, ...NO_CONFIG, ...more } });
    const tryGit = (...args) => { try { return String(git(args)); } catch { return null; } };
    const https = `https://${GITHUB_HOST}/${name}.git`;
    exec('git', ['init', '--quiet', '--bare', '--template=', store], { env: { ...env, ...NO_CONFIG } });
    git(['config', 'remote.origin.url', https]);
    fetchReleases({ exec, env, store, branch, name, from: url ? [url] : info.private ? [https, `git@${GITHUB_HOST}:${name}.git`] : [https] });

    const tagsIn = (...only) => Object.fromEntries(String(git(['for-each-ref', '--format=%(refname:strip=2)%09%(objecttype)%09%(objectname)%09%(*objecttype)%09%(*objectname)', ...only, 'refs/tags/v*'])).split(/\r?\n/)
      .map((l) => l.split('\t')).filter(([tag]) => /^v\d+\.\d+\.\d+$/.test(tag))
      .flatMap(([tag, type, oid, peeledType, peeled]) => (type === 'commit' ? [[tag.slice(1), oid]] : peeledType === 'commit' ? [[tag.slice(1), peeled]] : [])));
    const releases = tagsIn(`--merged=${MAIN_REF}`);
    const host = { coreVersion, platform: process.platform, capabilities: HOST_CAPABILITIES };
    const { version, manifest, skipped } = pickRelease({ repository: name, releases, branch, show: (what) => tryGit('show', what), host });
    const commit = releases[version];

    // The release's files, as an install would write them, except that a link becomes a plain file.
    const dir = path.join(scratch.dir, 'files');
    const indexFile = path.join(scratch.dir, 'index');
    fs.mkdirSync(dir);
    const plain = ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-c', 'core.symlinks=false', '-c', 'core.longpaths=true', '--work-tree', dir];
    try {
      git(['read-tree', commit], { GIT_INDEX_FILE: indexFile }, plain);
      git(['checkout-index', '--all', `--prefix=${dir.split(path.sep).join('/')}/`], { GIT_INDEX_FILE: indexFile }, plain);
    } catch (e) {
      refuse('tree-dirty', `the files of v${version} cannot be written: ${reasonOf(e)}`);
    }
    const checked = verifyRelease({ dir, id: manifest.id, version, sources: source, planned: { gitDir: store, indexFile, revision: commit },
      exec: (file, args, o = {}) => exec(file, args, { ...o, env: { ...(o.env ?? env), ...NO_CONFIG } }) });
    if (!checked.ok) refuse(checked.code, `v${version} of ${name} is not a release Dodd can use: ${clean(checked.message, 300)}`);

    const files = String(git(['ls-tree', '-r', '-z', '--name-only', commit])).split('\0').filter(Boolean);
    const text = (rel, max = MAX_TEXT) => {
      const file = path.join(dir, rel);
      return files.includes(rel) && fs.statSync(file).size <= max ? fs.readFileSync(file, 'utf8') : null;
    };
    const yaml = yamlLib(coreRoot);
    const read = (rel, parse, max) => { try { return parse(text(rel, max) ?? ''); } catch { return null; } };
    // pnpm may write two documents into one lock file; the project's own is always the last.
    const lastDocument = (t) => { const d = yaml.parseAllDocuments(t).at(-1); return d && !d.errors.length ? d.toJS() : null; };
    const pkg = JSON.parse(text('package.json'));
    const packages = runtimePackages({ pkg, files, lock: read('pnpm-lock.yaml', lastDocument, MAX_LOCK), workspace: read('pnpm-workspace.yaml', yaml.parse) }).count;
    const notes = text(`changelog/${version}.md`);

    const assets = (await get(api, `repos/${name}/releases/tags/v${version}`, name))?.assets;
    const attestation = await attest({ repository: name, version, commit, assets: Array.isArray(assets) ? assets : [], dir: scratch.dir, token: api.token, env: ghEnv });
    let account = null;
    if (api.token) try { account = (await get(api, 'user', name))?.login ?? null; } catch { /* an app's token has no user */ }

    return { ok: true, facts: {
      repository: name, repositoryId: info.id, account, id: manifest.id, version, commit, releases, tags: tagsIn(), attestation,
      about: {
        private: !!info.private, author: clean(info.owner?.login, 60), label: clean(manifest.label, 60), description: clean(manifest.description), skipped,
        ...contents({ manifest, files, text, yaml }), packages,
        licence: clean(info.license?.spdx_id && info.license.spdx_id !== 'NOASSERTION' ? info.license.spdx_id : typeof pkg.license === 'string' ? pkg.license : '', 60) || null,
        changelog: notes === null ? 'missing' : upgradeSteps(notes) === null ? 'no-steps' : 'steps',
      },
    } };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, code: e.code, message: e.message };
    throw e;
  } finally {
    scratch?.remove();
  }
}

/** A clone address the owner gives: of this repository, and with no sign-in data in it. It is never repeated. */
function checkUrl(url, repository, exec) {
  const user = /^(\w+):\/\/([^/]*)@/.exec(url);
  if ((user && (user[1].toLowerCase() !== 'ssh' || user[2].includes(':'))) || replaceTokens(url, () => '', { loose: true }) !== url) {
    refuse('url-credentials', 'the --url holds a user name, password or token. Leave it out: Dodd uses the sign-in Git already has. If it was a real token, replace it on GitHub, because it is in your shell history');
  }
  const o = trustedOrigin(url, { sources: communitySource(repository), exec });
  if (!o.ok) refuse('url-mismatch', `the --url is ${clean(o.where)}, not ${repository} on ${GITHUB_HOST}`);
}

/** The tags and the default branch, from the first address that answers. Only this call uses the owner's Git configuration (their sign-in). */
function fetchReleases({ exec, env, store, branch, name, from }) {
  const failed = [];
  for (const address of from) {
    try {
      exec('git', ['-c', 'core.fsmonitor=false', '--git-dir', store, 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', address, `+refs/heads/${branch}:${MAIN_REF}`, '+refs/tags/v*:refs/tags/v*'],
        { env: { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeout: FETCH_TIMEOUT_MS });
      return;
    } catch (e) {
      failed.push(reasonOf(e));
    }
  }
  refuse('fetch-failed', `Git could not read ${name}: ${failed.join('; then with SSH: ')}`);
}
