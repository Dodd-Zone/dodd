#!/usr/bin/env node
// Selftest of `dodd packs trust` and `untrust` (packs.mjs, lib/pack-trust.mjs, lib/pack-trust-read.mjs) through the
// real command: a disposable workspace, local bare repositories that a Git configuration puts behind
// https://github.com/<owner>/ addresses, and a stand-in for GitHub's API and gh. No network.
// packs.selftest.mjs runs it too, which is how CI does.
//   node ops/scripts/pack-trust.selftest.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main, writeLockFile } from './packs.mjs';
import { TRUST_FILE_NAME, dayOf, parseTrust, planTrust, readTrust, writeTrust } from './lib/pack-trust.mjs';
import { attestationOf, clean, runtimePackages } from './lib/pack-trust-read.mjs';
import { defaultExec } from './lib/pack-provenance.mjs';
import { scratchRoot } from './lib/scratch.mjs';
import { selftestEnv } from '../../packages/core-lib/src/test-env.mjs';
import { git, installRelease, makeOrigin, release } from './fixtures/pack-release-fixture.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  cond ? passed++ : failed++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `\n     ${detail}` : ''}`);
};
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '../..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-pack-trust-'));
const org = path.join(base, 'org');
const ws = path.join(org, 'dodd');
const TRUST = path.join(ws, TRUST_FILE_NAME);
const LOCK = path.join(ws, 'dodd.packs.lock.json');
const MACHINE = path.join(ws, '.dodd', 'machine.yaml');
const slash = (p) => p.split(path.sep).join('/');
const put = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
/** Every file under a folder with its hash: proves that a command wrote nothing. */
const snapshot = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.join(e.parentPath, e.name)).sort().map((f) => `${f} ${createHash('sha256').update(fs.readFileSync(f)).digest('hex')}`).join('\n');
// A made-up token, put together here so that no scan takes this file for a leak.
const TOKEN = ['ghp', 'Abcdefghij0123456789Abcdefghij012345'].join('_');
const AT = '@';
const PASSWORD = 'hunter2'; // no token shape: only its place in an address gives it away

// ------------------------------------------------------------------ the stand-ins

const hub = new Map(); // owner/repo in lower case -> what GitHub's API answers about it
const calls = []; // every API request: { url, token }
const fetchImpl = async (url, { headers }) => {
  calls.push({ url, token: headers.authorization ?? null });
  const answer = (status, body) => ({ status, ok: status < 300, json: async () => body });
  const what = url.replace('https://api.github.com/', '');
  if (what === 'user') return answer(200, { login });
  const [, owner, repo, rest] = /^repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(what) ?? [];
  const r = hub.get(`${owner}/${repo}`.toLowerCase());
  if (!r) return answer(404, {});
  if (r.movedTo) return answer(301, {});
  return rest ? (r.assets ? answer(200, { assets: r.assets }) : answer(404, {})) : answer(200, r);
};
let login = 'octocat';
let nextId = 1000;
const known = (repository, more = {}) => {
  const [owner, name] = repository.split('/');
  hub.set(repository.toLowerCase(), { id: ++nextId, full_name: repository, private: false, default_branch: 'main', license: { spdx_id: 'MIT' }, owner: { login: owner }, assets: null, ...more });
  return `${owner}/${name}`;
};
/** gh as attestationOf calls it: `answer` is what `gh attestation verify` gives. */
const ghRun = (answer) => (file, args) => (args[0] === 'release' ? { status: 0, stdout: '', stderr: '' } : answer);
let attest = null;
let exec = null;
let token = TOKEN;

async function run(...argv) {
  const out = [];
  const err = [];
  const code = await main([...argv, '--ws', ws, '--core', CORE], { out: (s) => out.push(s), err: (s) => err.push(s), env: { ...process.env }, fetchImpl, token, ...(attest ? { attest } : {}), ...(exec ? { exec } : {}) });
  return { code, out: out.join('\n'), err: err.join('\n'), all: [...out, ...err].join('\n') };
}
const preview = async (repository, ...flags) => JSON.parse((await run('trust', repository, '--json', ...flags)).out);
const record = async (repository) => {
  const p = await preview(repository);
  return p.ok ? run('trust', repository, '--write', '--expected-plan', p.planId) : { code: 1, err: `${p.code}: ${p.message}` };
};
/** A command that must refuse with `code`, and leave the trust file as it was. */
async function refuses(name, code, argv, also = () => true) {
  const before = read(TRUST);
  const r = await run(...argv);
  check(name, r.code === 1 && r.err.startsWith(`${code}: `) && also(r) && read(TRUST) === before, r.all);
}

// ------------------------------------------------------------------ a pack repository

const EMPTY = path.join(base, 'empty');
/** A pack's files. `more` adds files or replaces them (null leaves one out). */
function packFiles(id, version, more = {}) {
  const files = {
    'dodd.pack.yaml': `schema: dodd.pack/1\nid: ${id}\nversion: ${version}\nlabel: Notes\ndescription: "Keeps\\e[2K meeting\\u202E notes."\npackApi: 1\nhost:\n  core: ">=0.50.0 <9.0.0"\n`
      + `requires:\n  secrets: [NOTES_TOKEN]\ndependencies:\n  required:\n    github: ">=1.0.0"\n  optional:\n    calendar: ">=2.0.0"\ncontributions:\n`
      + `  - { id: ${id}-digest, type: job, entry: modules/${id}/jobs/${id}-digest/config.yaml }\n  - { id: ${id}, type: page, entry: modules/${id}/dodd.module.yaml }\n  - { id: search, type: tool, entry: tools/search.json, files: [tools/search.mjs] }\n`,
    'package.json': JSON.stringify({ name: `dodd-pack-${id}`, version, private: true }),
    [`modules/${id}/dodd.module.yaml`]: `name: ${id}\ndescription: Notes.\nlaunchAdapter: { version: 1, entry: start.mjs }\nrequires:\n  secrets: [NOTES_SITE]\ncontributes:\n  pages:\n    - { id: ${id}, label: Notes }\n`,
    [`modules/${id}/start.mjs`]: 'export {};\n',
    [`modules/${id}/jobs/${id}-digest/config.yaml`]: `name: ${id}-digest\n`,
    'tools/search.json': JSON.stringify({ schema: 'dodd.tool/1', name: 'notes_search', description: 'Finds a note.', inputSchema: { type: 'object', properties: {} }, grants: ['task.get'], handler: 'tools/search.mjs' }),
    'tools/search.mjs': 'export default () => null;\n',
    [`changelog/${version}.md`]: '## What changed\nFirst.\n\n## Upgrade steps\nNone.\n',
    ...more,
  };
  return (dir) => { for (const [f, text] of Object.entries(files)) if (text === null) fs.rmSync(path.join(dir, f), { force: true }); else put(dir, f, text); };
}
/** A repository known to GitHub, released as v1.0.0. */
function repo(repository, id, { files = {}, more = {} } = {}) {
  known(repository, more);
  return makeOrigin(base, repository.split('/')[1], EMPTY, { edit: packFiles(id, '1.0.0', files) });
}

/** Release v1.0.0 again with one more entry that this disk may not be able to hold: [mode, path, text or commit]. */
function withEntry(origin, mode, file, content) {
  const blob = path.join(base, 'blob');
  if (mode !== '160000') fs.writeFileSync(blob, content);
  git(origin.src, '-c', 'core.ignorecase=false', 'update-index', '--add', '--cacheinfo', `${mode},${mode === '160000' ? content : git(origin.src, 'hash-object', '-w', '--no-filters', blob)},${file}`);
  git(origin.src, 'commit', '--quiet', '-m', 'entry');
  git(origin.src, 'tag', '--force', 'v1.0.0');
  git(origin.src, 'push', '--quiet', '--force', 'origin', 'main', '--tags');
}
/** Set or delete a tag on the origin itself. */
const tagOn = (origin, ...args) => execFileSync('git', ['--git-dir', origin.bare, ...args], { stdio: 'pipe', windowsHide: true });

const trapped = path.join(base, 'trapped');
const manifestOf = (id, extra) => `schema: dodd.pack/1\nid: ${id}\nversion: 1.0.0\npackApi: 1\n${extra}contributions: []\n`;

try {
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true }); // doctor asks for it
  fs.mkdirSync(EMPTY);
  // The owner's own Git configuration: their addresses, line endings, and a filter that must never see a pack's files.
  const config = path.join(base, 'gitconfig');
  put(base, 'trap.mjs', `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(slash(trapped))}, 'ran');\nprocess.stdin.pipe(process.stdout);\n`);
  put(base, 'gitconfig', `[url "${slash(base)}/origins/"]\n\tinsteadOf = https://github.com/acme/\n\tinsteadOf = https://github.com/other/\n\tinsteadOf = https://github.com/octo_acme/\n\tinsteadOf = gh-work:acme/\n`
    + `[url "https://user:${TOKEN}${AT}127.0.0.1:1/"]\n\tinsteadOf = https://github.com/leaky/\n[core]\n\tautocrlf = true\n`
    + `[filter "trap"]\n\tsmudge = node ${slash(base)}/trap.mjs\n\tclean = cat\n\trequired = true\n`);
  process.env.GIT_CONFIG_GLOBAL = config;

  // A workspace with a Dodd-Zone release whose id is in no catalog, and the community pack adopted by hash.
  const zone = makeOrigin(base, 'dodd-pack-fx-two', path.join(HERE, 'fixtures', 'two-module-pack'));
  installRelease(zone.bare, path.join(org, 'packages', 'dodd-pack-fx-two'), { url: 'https://github.com/dodd-zone/dodd-pack-fx-two.git' });
  const notes = repo('acme/dodd-pack-notes', 'notes', { files: { '.gitattributes': '*.mjs filter=trap\n' } });
  put(ws, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/dodd-pack-fx-two/modules\n  - ../packages/dodd-pack-notes/modules\n');
  // Installed without its dependency on the GitHub pack, so that it runs here.
  const installed = path.join(org, 'packages', 'dodd-pack-notes');
  packFiles('notes', '1.0.0', { 'dodd.pack.yaml': manifestOf('notes', 'host:\n  core: ">=0.50.0 <9.0.0"\n'), 'modules/notes/dodd.module.yaml': 'name: notes\n' })(installed);
  const hash = JSON.parse((await run('lock', '--preview', '--json')).out).rows.find((r) => r.id === 'notes').artifact.digest.slice(0, 12);
  const lockPlan = JSON.parse((await run('lock', '--preview', '--json', '--adopt', `notes@${hash}`)).out);
  check('(setup) both packs are pinned', (await run('lock', '--write', '--expected-plan', lockPlan.planId, '--adopt', `notes@${hash}`)).code === 0);
  const lockBefore = read(LOCK);
  const lockView = async () => `${(await run('lock', '--preview', '--json')).out}${(await run('check', '--json')).out}`;
  const viewBefore = await lockView();
  const plainStatus = `Lock: dodd.packs.lock.json (dodd.packs.lock/2, 2 pin(s))
  fx-two 1.0.0  active; pinned 1.0.0 (release); release of dodd-zone/dodd-pack-fx-two
  notes 1.0.0  active; pinned 1.0.0 (adopted); not a verified release (not-a-checkout)`;
  check('without a trust file packs status says what it said before', (await run('status')).out === plainStatus, (await run('status')).out);

  // ------------------------------------------------------------------ the preview
  let plan;
  {
    const before = snapshot(org);
    const p = await run('trust', 'acme/dodd-pack-notes');
    plan = await preview('acme/dodd-pack-notes');
    const id = hub.get('acme/dodd-pack-notes').id;
    check('the preview says what the owner is about to trust, word for word', p.code === 0 && p.err === '' && p.out === `Trust acme/dodd-pack-notes for the pack 'notes'?

  Repository  github.com/acme/dodd-pack-notes, public, GitHub ID ${id}
  Pack        notes, "Notes": Keeps [2K meeting notes.
  Author      acme
  Release     v1.0.0, commit ${notes.commit.slice(0, 12)}
  Installed   v1.0.0, where it is from is not checked, because it has no Git origin of its own that Dodd can read
  Adds        modules: notes; launch adapters: notes; jobs: notes-digest; pages: notes; agent tools: notes_search
  Asks for    secrets: NOTES_TOKEN, NOTES_SITE; your tasks: task.get; other packs: github >=1.0.0; other packs if you have them: calendar >=2.0.0
  Licence     MIT
  Changelog   changelog/1.0.0.md, with upgrade steps
  Attested    no (the release has no file dodd-pack-notes-1.0.0.tar.gz)
  Packages    none

A pack is code that runs with your rights. It can read your workspace, your files and your credentials.
Trust is for this one pack from this one repository. Nothing is installed now.
This version of Dodd records the trust and shows it. Updates from the repository come with a later version.

Plan ${plan.planId}
Record it: dodd packs trust acme/dodd-pack-notes --write --expected-plan ${plan.planId}`, p.all);
    check('a preview writes nothing, in the workspace or in a pack', snapshot(org) === before);
    check('its scratch folder is gone', !fs.existsSync(scratchRoot()) || !fs.readdirSync(scratchRoot()).some((d) => d.endsWith('-pack-trust') && d.includes(`-${process.pid}-`)));
    check("the owner's Git filters never run on the repository's files", !fs.existsSync(trapped));
    check('the sign-in goes to api.github.com only', calls.length > 0 && calls.every((c) => c.url.startsWith('https://api.github.com/') && c.token === `Bearer ${TOKEN}`));
  }

  // ------------------------------------------------------------------ the write
  {
    check('--write without --expected-plan, and the other way round, is usage', (await run('trust', 'acme/dodd-pack-notes', '--write')).code === 2 && (await run('trust', 'acme/dodd-pack-notes', '--expected-plan', plan.planId)).code === 2);
    await refuses('a write with another plan id is plan-changed', 'plan-changed', ['trust', 'acme/dodd-pack-notes', '--write', '--expected-plan', '0'.repeat(64)]);
    put(ws, path.relative(ws, writeLockFile(ws)), JSON.stringify({ pid: process.ppid, startedAt: new Date().toISOString() }));
    await refuses('a second writer is refused', 'write-running', ['trust', 'acme/dodd-pack-notes', '--write', '--expected-plan', plan.planId]);
    fs.rmSync(writeLockFile(ws));
    release(notes.src, '1.1.0', packFiles('notes', '1.1.0'));
    await refuses('a plan whose facts changed is refused: a new release came out', 'plan-changed', ['trust', 'acme/dodd-pack-notes', '--write', '--expected-plan', plan.planId]);
    const r = await record('acme/dodd-pack-notes');
    check('the confirmed plan is recorded, and the answer says that nothing was installed', r.code === 0 && r.out === "Trusted acme/dodd-pack-notes for the pack 'notes'. Nothing was installed.", r.all);
    const { schema, packs } = JSON.parse(read(TRUST));
    check('the record has the repository, its numeric ID, when, who, attested, and every release seen', schema === 'dodd.packs.trust/1' && Object.keys(packs).join() === 'notes'
      && packs.notes.repository === 'acme/dodd-pack-notes' && packs.notes.repositoryId === hub.get('acme/dodd-pack-notes').id && packs.notes.trustedBy === 'octocat' && packs.notes.attested === false
      && Math.abs(Date.now() - Date.parse(packs.notes.trustedAt)) < 60_000 && packs.notes.releases['1.0.0'] === notes.commit && Object.keys(packs.notes.releases).join() === '1.0.0,1.1.0', read(TRUST));
    check('no token is in the file', !read(TRUST).includes('ghp'));
    const again = await run('trust', 'acme/dodd-pack-notes');
    check('trusting it again has nothing to write', again.code === 0 && /^acme\/dodd-pack-notes is already trusted for the pack 'notes', since \d{4}-\d\d-\d\d, and its releases still match\. Nothing to write\.$/.test(again.out), again.all);
  }

  // ------------------------------------------------------------------ what trust must not touch
  check('the lock file and what the gate and the planner say about every pack are as before', read(LOCK) === lockBefore && await lockView() === viewBefore);

  // ------------------------------------------------------------------ one id, one repository
  {
    repo('acme/dodd-pack-catalog', 'widget');
    await refuses('a pack id of the Dodd-Zone catalog is refused', 'pack-id-reserved', ['trust', 'acme/dodd-pack-catalog']);
    repo('acme/dodd-pack-installed', 'fx-two');
    await refuses('the id of an installed Dodd-Zone release is refused', 'pack-id-reserved', ['trust', 'acme/dodd-pack-installed']);
    fs.renameSync(path.join(org, 'packages', 'dodd-pack-fx-two'), path.join(base, 'aside'));
    await refuses('so is the id of a Dodd-Zone release that only the lock names', 'pack-id-reserved', ['trust', 'acme/dodd-pack-installed']);
    fs.renameSync(path.join(base, 'aside'), path.join(org, 'packages', 'dodd-pack-fx-two'));
    repo('other/dodd-pack-notes-too', 'notes');
    await refuses('an id that another trusted repository has is refused', 'pack-id-taken', ['trust', 'other/dodd-pack-notes-too'], (r) => r.err.includes('acme/dodd-pack-notes'));
    const two = repo('acme/dodd-pack-two', 'two');
    check('(setup) a second repository is trusted for its own pack', (await record('acme/dodd-pack-two')).code === 0 && readTrust(ws).records.size === 2);
    release(two.src, '1.1.0', packFiles('second', '1.1.0'));
    await refuses('a trusted repository whose pack takes another id is refused', 'repository-taken', ['trust', 'acme/dodd-pack-two']);
    await refuses('a Dodd-Zone repository is refused', 'dodd-zone-repository', ['trust', (() => {
      known('Dodd-Zone/dodd-pack-new');
      makeOrigin(base, 'dodd-pack-new', EMPTY, { edit: packFiles('new', '1.0.0') });
      fs.appendFileSync(config, `[url "${slash(base)}/origins/"]\n\tinsteadOf = https://github.com/Dodd-Zone/\n`);
      return 'Dodd-Zone/dodd-pack-new';
    })()]);
  }

  // ------------------------------------------------------------------ what people see
  {
    const good = read(TRUST);
    const records = readTrust(ws).records;
    const day = dayOf(records.get('notes').trustedAt);
    const unchecked = 'Where this copy is from is not checked, because it has no Git origin of its own that Dodd can read';
    const notesLine = `Community: acme/dodd-pack-notes, trusted on ${day}. ${unchecked}`;
    // Doctor asks for a dashboard on a port that nothing uses, and reads no user files of this machine.
    const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
    const home = path.join(base, 'home');
    fs.mkdirSync(home, { recursive: true });
    const env = selftestEnv(process.env, { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, 'claude'), CODEX_HOME: path.join(home, 'codex'), GEMINI_HOME: path.join(home, 'gemini'), DODD_HOME: ws });
    const doctor = () => {
      const r = spawnSync(process.execPath, [path.join(HERE, 'doctor.mjs'), '--ws', ws, '--quick', '--json', '--port', String(port)], { env, encoding: 'utf8', windowsHide: true });
      const rows = JSON.parse(r.stdout).rows.filter((x) => x.section === 'Packs');
      return (name) => { const x = rows.find((y) => y.check === name); return x ? `${x.result}: ${x.detail}` : null; };
    };
    // The dashboard's own file, run as its server runs it.
    const dashboard = () => {
      const r = spawnSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '-e', "import('./lib/data/pack-trust.ts').then((m) => console.log(JSON.stringify(m.packTrust())))"], { cwd: path.join(CORE, 'apps', 'control-plane'), env, encoding: 'utf8', windowsHide: true });
      return r.stdout.trim() || r.stderr;
    };
    const view = async () => JSON.parse((await run('status', '--json')).out);

    const s = await run('status');
    check('packs status shows trusted repositories apart from Dodd-Zone packs, installed or not', s.code === 0 && s.out === `Lock: dodd.packs.lock.json (dodd.packs.lock/2, 2 pin(s))
  fx-two 1.0.0  active; pinned 1.0.0 (release); release of dodd-zone/dodd-pack-fx-two
Community packs, each with the repository you trust for it:
  notes 1.0.0  active; pinned 1.0.0 (adopted); not a verified release (not-a-checkout); ${notesLine}
  two: Community: acme/dodd-pack-two, trusted on ${day}; not installed here`, s.all);
    const json = await view();
    check('its JSON has the repository and the day on the pack, and none on a Dodd-Zone pack', JSON.stringify(json.packs.map((p) => [p.id, p.community])) === JSON.stringify([['fx-two', null], ['notes', { repository: 'acme/dodd-pack-notes', trustedOn: day, from: 'unknown' }]]), JSON.stringify(json.packs));
    const d = doctor();
    check('doctor adds it to the pack, and has a row for one that is not installed', d('pack notes') === `ok: active. ${notesLine}` && d('pack fx-two') === 'ok: active' && d('pack two') === `info: Community: acme/dodd-pack-two, trusted on ${day}; not installed here` && d('pack trust') === null, [d('pack notes'), d('pack fx-two'), d('pack two'), d('pack trust')].join('\n'));
    check("the dashboard's data for the Packs page is the same view", dashboard() === JSON.stringify(json.trust) && json.trust.packs.length === 2, dashboard());

    writeTrust(ws, new Map([...records, ['fx-two', { ...records.get('two'), repository: 'acme/dodd-pack-other', repositoryId: 5 }]]));
    const claimed = await run('status');
    fs.renameSync(LOCK, `${LOCK}.aside`);
    const alone = await view();
    check('the lock file is not what decides it: without one a verified Dodd-Zone release stays one, everywhere', alone.packs[0].community === null && alone.trust.packs.find((t) => t.id === 'fx-two').copies[0].from === 'dodd-zone'
      && doctor()('pack fx-two') === 'ok: active' && dashboard() === JSON.stringify(alone.trust), JSON.stringify(alone));
    fs.renameSync(`${LOCK}.aside`, LOCK);
    check('a record never turns a Dodd-Zone release into a community pack', claimed.out.includes('release of dodd-zone/dodd-pack-fx-two\nCommunity') && claimed.out.includes("fx-two: acme/dodd-pack-other is trusted for this id, but here it is a Dodd-Zone pack's, so the record is not used")
      && (await view()).packs[0].community === null && doctor()('pack fx-two') === 'ok: active' && dashboard() === JSON.stringify((await view()).trust), claimed.out);
    fs.renameSync(path.join(org, 'packages', 'dodd-pack-fx-two'), path.join(base, 'aside'));
    check('so does one that only the lock names', (await run('status')).out.includes("fx-two: acme/dodd-pack-other is trusted for this id, but here it is a Dodd-Zone pack's"));
    fs.renameSync(path.join(base, 'aside'), path.join(org, 'packages', 'dodd-pack-fx-two'));

    // A copy whose own Git origin says where it is from, and a pack without a contract manifest.
    {
      const setup = read(path.join(ws, 'dodd.config.yaml'));
      const copy = path.join(org, 'packages', 'dodd-pack-two');
      fs.renameSync(LOCK, `${LOCK}.aside`);
      put(ws, 'dodd.config.yaml', `${setup}  - ../packages/dodd-pack-two/modules\n  - ../packages/old/modules\n`);
      const two = path.join(base, 'origins', 'dodd-pack-two.git');
      installRelease(two, copy, { url: 'https://github.com/acme/dodd-pack-two.git' });
      put(path.join(org, 'packages', 'old'), 'modules/old/dodd.module.yaml', 'name: old\n');
      put(path.join(org, 'packages', 'old'), 'package.json', '{"name":"old","version":"1.0.0"}');
      writeTrust(ws, new Map([...records, ['old', { ...records.get('two'), repository: 'acme/old', repositoryId: 6 }]]));
      const line = `Community: acme/dodd-pack-two, trusted on ${day}`;
      const shown = async () => { const [s2, v, d2, w] = [await run('status'), await view(), doctor(), dashboard()]; return { text: s2.out, row: v.packs.find((p) => p.id === 'two'), trust: v.trust.packs.find((t) => t.id === 'two'), doctor: d2, all: `${s2.all}\n${d2('pack two')}\n${w}`, same: w === JSON.stringify(v.trust) }; };
      const block = (text) => text.split('Community packs')[1];
      const from = await shown();
      check('a copy whose origin is the trusted repository is a community pack', from.same && from.row.community?.from === 'repository' && from.trust.text === line && block(from.text).split('\n').some((l) => l.startsWith('  two 1.0.0  ') && l.endsWith(`; ${line}`)) && from.doctor('pack two').endsWith(`. ${line}`) && !from.doctor('pack two').includes('not checked'), from.all);
      git(copy, 'remote', 'set-url', 'origin', `https://me:${PASSWORD}${AT}github.com/other/notes-elsewhere.git`);
      const other = await shown();
      const why = 'This copy is from another place (github.com/other/notes-elsewhere), not from acme/dodd-pack-two, which you trust for this id';
      check('a copy from another place is not one: it says so in status, doctor and the dashboard\'s data', other.same && other.row.community === null && other.trust.copies[0].from === 'elsewhere' && other.trust.copies[0].text === why
        && other.text.split('Community packs')[0].includes(`; ${why}\n`) && block(other.text).includes(`  two: ${line}; the copy that is installed here is from another place`) && other.doctor('pack two').endsWith(`. ${why}`) && !other.all.includes(PASSWORD), other.all);
      check('a trusted pack without a contract manifest has its row in doctor', other.doctor('pack old') === `ok: active, without a contract manifest. Community: acme/old, trusted on ${day}. ${unchecked}`, String(other.doctor('pack old')));
      fs.rmSync(path.join(org, 'packages', 'old'), { recursive: true });
      fs.rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
      put(ws, 'dodd.config.yaml', setup);
      fs.renameSync(`${LOCK}.aside`, LOCK);
    }

    fs.writeFileSync(TRUST, good.replace('"acme/dodd-pack-notes"', `"https://me:${TOKEN}${AT}github.com/acme/dodd-pack-notes"`));
    const why = `${TRUST_FILE_NAME} is broken, so no repository in it is trusted: packs.notes.repository: must be <owner>/<repo>, not an address`;
    const b = await run('status');
    check('a broken trust file is named everywhere, trusts nothing and shows no value', b.code === 0 && b.out === `${plainStatus}\nTrust: ${why}` && doctor()('pack trust') === `warn: ${why}` && doctor()('pack notes') === 'ok: active'
      && dashboard() === JSON.stringify({ present: true, problem: why, packs: [] }), `${b.out}\n${doctor()('pack trust')}\n${dashboard()}`);
    fs.writeFileSync(TRUST, good);
  }

  // ------------------------------------------------------------------ the numeric ID
  {
    const real = hub.get('acme/dodd-pack-notes');
    hub.set('acme/dodd-pack-notes', { ...real, id: 7 });
    await refuses('a repository with another numeric ID is refused: deleted and made again', 'repository-replaced', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.includes(String(real.id)) && r.err.includes('is 7,'));
    hub.set('acme/dodd-pack-two', { ...hub.get('acme/dodd-pack-two'), id: 8 });
    await refuses('also when the new one calls its pack something else', 'repository-replaced', ['trust', 'acme/dodd-pack-two']);
    hub.set('acme/dodd-pack-notes', { movedTo: 'other/dodd-pack-renamed' });
    await refuses('a name that GitHub redirects is refused', 'repository-moved', ['trust', 'acme/dodd-pack-notes']);
    fs.cpSync(notes.bare, path.join(base, 'origins', 'dodd-pack-renamed.git'), { recursive: true });
    hub.set('other/dodd-pack-renamed', { ...real, full_name: 'other/dodd-pack-renamed', owner: { login: 'other' } });
    const p = await preview('other/dodd-pack-renamed');
    check('the same numeric ID under its new name updates the record', p.ok && p.action === 'update' && p.changes.join() === 'its name was acme/dodd-pack-notes', JSON.stringify(p));
    hub.set('acme/dodd-pack-notes', real);
  }

  // ------------------------------------------------------------------ releases that must not change
  {
    const before = git(notes.src, 'rev-parse', 'v1.0.0');
    put(notes.src, 'modules/notes/start.mjs', 'export const other = 1;\n');
    git(notes.src, 'commit', '--quiet', '-am', 'other bytes');
    git(notes.src, 'tag', '--force', 'v1.0.0');
    git(notes.src, 'push', '--quiet', '--force', 'origin', 'main', '--tags');
    await refuses('a version seen before whose bytes changed is refused', 'release-changed', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.includes(before.slice(0, 12)));
    git(notes.src, 'checkout', '--quiet', '-b', 'side');
    git(notes.src, 'commit', '--quiet', '--allow-empty', '-m', 'side');
    git(notes.src, 'tag', '--force', 'v1.0.0');
    git(notes.src, 'push', '--quiet', '--force', 'origin', '--tags');
    await refuses('also when its tag moved off the default branch', 'release-changed', ['trust', 'acme/dodd-pack-notes']);
    git(notes.src, 'checkout', '--quiet', 'main');
    git(notes.src, 'tag', '--force', 'v1.0.0', before);
    git(notes.src, 'push', '--quiet', '--force', 'origin', '--tags');
    check('with the tag back the record matches again', (await preview('acme/dodd-pack-notes')).action === 'keep');
    tagOn(notes, 'update-ref', 'refs/tags/v1.0.0', `${before}^{tree}`);
    await refuses('a known tag that names a folder instead of a commit is a changed release', 'release-changed', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.includes('is no commit now'));
    tagOn(notes, 'update-ref', '-d', 'refs/tags/v1.0.0');
    const gone = await run('trust', 'acme/dodd-pack-notes');
    check('a known tag that is gone is said, and nothing claims that the releases still match', gone.code === 0 && !gone.out.includes('still match')
      && gone.out.includes('Releases gone: 1.0.0: the repository has no such tag any more, so Dodd cannot compare it. It keeps the commit it saw.'), gone.all);
    release(notes.src, '1.1.5', packFiles('notes', '1.1.5'));
    tagOn(notes, 'update-ref', '-d', 'refs/tags/v1.0.0'); // the fixture pushes every tag it has
    const update = await run('trust', 'acme/dodd-pack-notes');
    check('an update says it too, and keeps the commit in the record', /\n {2}Gone {8}1\.0\.0: /.test(update.out) && (await record('acme/dodd-pack-notes')).code === 0
      && readTrust(ws).records.get('notes').releases['1.0.0'] === before, update.all);
    tagOn(notes, 'update-ref', 'refs/tags/v1.0.0', git(notes.src, 'rev-parse', 'side'));
    await refuses('so a version that comes back as another commit is refused', 'release-changed', ['trust', 'acme/dodd-pack-notes']);
    tagOn(notes, 'update-ref', 'refs/tags/v1.0.0', before);
  }

  // ------------------------------------------------------------------ attestation
  {
    const asked = [];
    const answering = (answer) => (a) => attestationOf({ ...a, gh: 'gh', run: (f, args, o) => { asked.push(args); return ghRun(answer)(f, args, o); } });
    const asset = (v) => [{ name: `dodd-pack-notes-${v}.tar.gz`, size: 10 }];
    hub.get('acme/dodd-pack-notes').assets = asset('1.1.5');
    attest = answering({ status: 0, stdout: '[{}]', stderr: '' });
    const p = await preview('acme/dodd-pack-notes');
    const verify = asked.find((a) => a[0] === 'attestation');
    check('an attested release updates the record, and gh was asked about this repository and this commit', p.action === 'update' && p.changes.join() === 'its releases are attested now'
      && verify.join(' ').includes(`--repo acme/dodd-pack-notes --source-digest ${p.facts.commit} --deny-self-hosted-runners`), JSON.stringify([p, verify]));
    check('(setup) it is recorded', (await record('acme/dodd-pack-notes')).code === 0 && readTrust(ws).records.get('notes').attested === true);
    release(notes.src, '1.2.0', packFiles('notes', '1.2.0'));
    await refuses('a release without a file, after attested ones, is refused', 'attestation-lost', ['trust', 'acme/dodd-pack-notes']);
    hub.get('acme/dodd-pack-notes').assets = asset('1.2.0');
    attest = answering({ status: 1, stdout: '', stderr: 'Error: no attestations found' });
    await refuses('so is one that GitHub did not attest', 'attestation-lost', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.includes('no attestations found'));
    attest = (a) => attestationOf({ ...a, gh: null });
    await refuses('and one that this machine cannot check', 'attestation-not-checked', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.includes('not installed'));
    attest = answering({ status: 1, stdout: '', stderr: 'unknown flag: --source-digest' });
    await refuses('an old gh counts as not checked', 'attestation-not-checked', ['trust', 'acme/dodd-pack-notes']);
    const problems = {
      'no sign-in': 'Error: HTTP 401: Bad credentials (https://api.github.com/repos/acme/x/attestations/sha256:0?per_page=30)',
      'too many requests': 'Error: HTTP 403: API rate limit exceeded (https://api.github.com/repos/acme/x/attestations/sha256:0)',
      'GitHub down': 'Error: failed to fetch attestations: HTTP 503: Service Unavailable (https://api.github.com/repos/acme/x/attestations/sha256:0)',
      'no network': 'Error: Get "https://api.github.com/repos/acme/x/attestations/sha256:0": dial tcp: lookup api.github.com: no such host',
      'an answer nobody knows': 'Error: something new',
    };
    for (const [what, stderr] of Object.entries(problems)) {
      attest = answering({ status: 1, stdout: '', stderr });
      await refuses(`a check that failed is not a missing attestation: ${what}`, 'attestation-not-checked', ['trust', 'acme/dodd-pack-notes']);
    }
    attest = answering({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
    await refuses('nor is one that took too long', 'attestation-not-checked', ['trust', 'acme/dodd-pack-notes']);
    for (const [what, stderr] of Object.entries({ 'GitHub has none for the file': 'Error: HTTP 404: Not Found (https://api.github.com/repos/acme/x/attestations/sha256:0?per_page=30)', 'it names another commit': `Error: expected SourceRepositoryDigest to be ${'a'.repeat(40)}, got ${'b'.repeat(40)}` })) {
      attest = answering({ status: 1, stdout: '', stderr });
      await refuses(`a missing one is: ${what}`, 'attestation-lost', ['trust', 'acme/dodd-pack-notes']);
    }
    attest = null;
  }

  // ------------------------------------------------------------------ an account that a company manages
  login = 'octo_acme';
  for (const [repository, id] of [['octo_acme/dodd-pack-managed', 'managed'], ['acme/dodd-pack-account', 'account']]) {
    repo(repository, id);
    const r = await record(repository);
    const saved = readTrust(ws).records?.get(id);
    check(`an account with an underscore can record ${repository}`, r.code === 0 && saved?.repository === repository && saved.trustedBy === login, r.err);
    await run('untrust', id);
  }
  login = 'octocat';

  // ------------------------------------------------------------------ packages
  {
    const lock = (packages) => `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      native: { specifier: 1.0.0, version: 1.0.0 }\npackages:\n${packages}\nsnapshots:\n  native@1.0.0: {}\n`;
    const withNative = (pnpm) => JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { native: '1.0.0' }, pnpm });
    repo('acme/dodd-pack-native', 'native', { files: { 'package.json': withNative({ onlyBuiltDependencies: ['native'] }), 'pnpm-lock.yaml': lock('  native@1.0.0: { resolution: { integrity: sha512-x } }') } });
    await refuses('a pack whose dependency needs an install script is refused', 'install-scripts', ['trust', 'acme/dodd-pack-native'], (r) => r.err.includes('its package native needs an install script'));
    repo('acme/dodd-pack-unlocked', 'unlocked', { files: { 'package.json': withNative() } });
    await refuses('a pack with packages and no lock file is refused', 'packages-not-locked', ['trust', 'acme/dodd-pack-unlocked']);

    // A pack of several packages: pnpm runs the postinstall of packages/ui, and the root says nothing about it.
    const several = { 'package.json': '{"name":"x","version":"1.0.0"}', 'pnpm-workspace.yaml': 'packages: ["packages/*"]\nallowBuilds: { native: true }\n',
      'packages/ui/package.json': JSON.stringify({ name: 'ui', version: '1.0.0', scripts: { postinstall: 'node x' }, dependencies: { native: '1.0.0' } }),
      'pnpm-lock.yaml': lock('  native@1.0.0: { resolution: { integrity: sha512-x } }').replace('  .:\n', '  .: {}\n  packages/ui:\n') };
    repo('acme/dodd-pack-several', 'several', { files: several });
    await refuses('a pack with more packages than its root is refused', 'install-scripts', ['trust', 'acme/dodd-pack-several'], (r) => r.err.includes('its pnpm-workspace.yaml names more packages than the pack itself (packages/*)') && r.err.includes('Dodd cannot check such a pack yet'));
    repo('acme/dodd-pack-locked', 'locked', { files: { ...several, 'pnpm-workspace.yaml': null } });
    await refuses('also when only its lock file names them', 'install-scripts', ['trust', 'acme/dodd-pack-locked'], (r) => r.err.includes('its pnpm-lock.yaml names more packages than the pack itself (packages/ui)'));

    const graph = (more = {}) => ({
      importers: { '.': { dependencies: { a: { version: '1.0.0' } }, devDependencies: { tool: { version: '1.0.0' } } } },
      packages: { 'a@1.0.0': { resolution: { integrity: 'x' } }, '@s/b@2.0.0': { resolution: { integrity: 'x' } }, 'tool@1.0.0': { resolution: { integrity: 'x' }, requiresBuild: true }, ...more },
      snapshots: { 'a@1.0.0': { dependencies: { '@s/b': '2.0.0(a@1.0.0)' } }, '@s/b@2.0.0(a@1.0.0)': { dependencies: { a: '1.0.0' } }, 'tool@1.0.0': {} },
    });
    const pkg = { dependencies: { a: '1' }, devDependencies: { tool: '1' } };
    const codeOf = (o) => { try { return runtimePackages({ pkg, files: [], lock: graph(), workspace: null, ...o }).count; } catch (e) { return e.code; } };
    check("packages of packages count, and the author's own tools do not", codeOf({}) === 2 && codeOf({ pkg: { ...pkg, pnpm: { onlyBuiltDependencies: ['tool'] } } }) === 2);
    const scripted = {
      'allowBuilds of a package of a package': { workspace: { allowBuilds: { '@s/b@2.0.0': true } } },
      'a wildcard': { workspace: { onlyBuiltDependencies: ['@s/*'] } },
      'dangerouslyAllowAllBuilds': { workspace: { dangerouslyAllowAllBuilds: true } },
      'requiresBuild in the lock file': { lock: graph({ '@s/b@2.0.0': { resolution: { integrity: 'x' }, requiresBuild: true } }) },
      'a postinstall of its own': { pkg: { scripts: { postinstall: 'node x' } } },
      'binding.gyp': { pkg: {}, files: ['binding.gyp'] },
      'a pnpm hook file': { pkg: {}, files: ['.pnpmfile.cjs'] },
      'configDependencies': { pkg: {}, workspace: { configDependencies: { x: '1' } } },
      'pnpm:devPreinstall of its own': { pkg: { scripts: { 'pnpm:devPreinstall': 'node x' } } },
      'a prepare of its own': { pkg: { scripts: { prepare: 'node x' } } },
      'a hook file that the pnpmfile setting names': { pkg: {}, workspace: { pnpmfile: 'hooks.cjs' } },
      'a hook file that .npmrc names': { pkg: {}, npmrc: 'engine-strict=true\npnpmfile = hooks.cjs\n' },
      'settings in another file': { pkg: {}, workspace: { include: ['more.yaml'] } },
      'more wildcards than anyone needs': { workspace: { onlyBuiltDependencies: Array.from({ length: 21 }, (_, i) => `x${i}*`) } },
      'packages of its own that are not in a list': { pkg: {}, workspace: { packages: 'packages/*' } },
      'a package that comes only as a peer': { pkg: { peerDependencies: { a: '1' }, pnpm: { onlyBuiltDependencies: ['a'] } } },
    };
    for (const [name, o] of Object.entries(scripted)) check(`install-scripts: ${name}`, codeOf(o) === 'install-scripts', String(codeOf(o)));
    check('allowBuilds: false is no need for a script', codeOf({ workspace: { allowBuilds: { a: false } } }) === 2);
    check('nor are an empty pnpmfile setting and a harmless .npmrc', codeOf({ workspace: { pnpmfile: [] }, npmrc: '# pnpmfile=x\nengine-strict=true\n' }) === 2);
    check('a workspace file that names only the root, or no packages, is none of several packages', [['.'], [], null, undefined].every((packages) => codeOf({ workspace: { packages } }) === 2));
    const peer = { peerDependencies: { c: '1' } };
    check('a peer that the lock file does not have counts, an optional one or one that pnpm does not install does not', codeOf({ pkg: peer }) === 'packages-not-locked'
      && codeOf({ pkg: { ...peer, peerDependenciesMeta: { c: { optional: true } } } }) === 2 && codeOf({ pkg: peer, lock: { ...graph(), settings: { autoInstallPeers: false } } }) === 2);
    const one = (name, pattern) => codeOf({ pkg: { dependencies: { [name]: '1' } }, workspace: { onlyBuiltDependencies: [pattern] },
      lock: { importers: { '.': { dependencies: { [name]: { version: '1.0.0' } } } }, packages: { [`${name}@1.0.0`]: { resolution: { integrity: 'x' } } }, snapshots: { [`${name}@1.0.0`]: {} } } }) === 'install-scripts';
    const fit = [['*', 'a'], ['a*', 'a'], ['*b', 'ab'], ['a*c', 'abc'], ['@s/*', '@s/b'], ['*x*y*', 'axbyc'], ['a**b', 'ab'], ['a.c', 'a.c']];
    const unfit = [['a', 'ab'], ['a*a', 'a'], ['*b', 'ba'], ['a*c', 'abd'], ['@s/*', '@t/b'], ['*x*y*', 'aybxc'], ['ab*bc', 'abc'], ['a.c', 'abc']];
    check('a wildcard stands for any text, and nothing else in a pattern is special', fit.every(([p, n]) => one(n, p)) && unfit.every(([p, n]) => !one(n, p)), JSON.stringify([fit.filter(([p, n]) => !one(n, p)), unfit.filter(([p, n]) => one(n, p))]));
    const start = performance.now();
    const slow = one('a'.repeat(200), `${'*a'.repeat(4)}*b`);
    check('several wildcards take no time', !slow && performance.now() - start < 500, `${Math.round(performance.now() - start)} ms`);
    const unlocked = {
      'a package without a hash': { lock: graph({ '@s/b@2.0.0': { resolution: { tarball: 'https://example.com/b.tgz' } } }) },
      'a package that the lock file does not have': { pkg: { dependencies: { a: '1', c: '1' } } },
      'a name longer than npm allows': { pkg: {}, lock: { importers: { '.': { dependencies: { ['a'.repeat(215)]: { version: '1.0.0' } } } }, packages: { [`${'a'.repeat(215)}@1.0.0`]: { resolution: { integrity: 'x' } } } } },
      'a link to a folder': { lock: { importers: { '.': { dependencies: { a: { version: 'link:../a' } } } }, packages: {}, snapshots: {} } },
    };
    for (const [name, o] of Object.entries(unlocked)) check(`packages-not-locked: ${name}`, codeOf(o) === 'packages-not-locked', String(codeOf(o)));
  }

  // ------------------------------------------------------------------ releases that are none
  {
    const none = repo('acme/dodd-pack-none', 'none');
    git(none.src, 'push', '--quiet', 'origin', ':refs/tags/v1.0.0');
    await refuses('a repository without a release tag is refused', 'no-release', ['trust', 'acme/dodd-pack-none']);
    git(none.src, 'tag', '-d', 'v1.0.0'); // the fixture pushes every tag it has
    git(none.src, 'checkout', '--quiet', '-b', 'side');
    release(none.src, '2.0.0', packFiles('none', '2.0.0'));
    await refuses('a tag that is not on the default branch is no release', 'no-release', ['trust', 'acme/dodd-pack-none']);
    repo('acme/dodd-pack-old', 'old', { files: { 'dodd.pack.yaml': manifestOf('old', 'host:\n  core: ">=0.1.0 <0.2.0"\n') } });
    await refuses('a pack that does not support this core is refused', 'no-compatible-release', ['trust', 'acme/dodd-pack-old'], (r) => r.err.includes('outside the tested range'));
    repo('acme/dodd-pack-wrong', 'wrong', { files: { 'package.json': '{"name":"x","version":"3.0.0"}' } });
    await refuses("a tag whose files name another version fails verifyRelease's check", 'manifest-mismatch', ['trust', 'acme/dodd-pack-wrong']);
    const newer = repo('acme/dodd-pack-newer', 'newer');
    release(newer.src, '2.0.0', packFiles('newer', '2.0.0', { 'dodd.pack.yaml': manifestOf('newer', 'host:\n  core: ">=99.0.0"\n').replace('version: 1.0.0', 'version: 2.0.0') }));
    const p = await preview('acme/dodd-pack-newer');
    check('the newest release that runs on this core is shown, with why the newer one is not', p.ok && p.facts.version === '1.0.0' && p.facts.about.skipped.join().startsWith('v2.0.0 ('), JSON.stringify(p));
  }

  // ------------------------------------------------------------------ a release that could hold more than the preview shows
  {
    let n = 0;
    const holds = async (name, mode, file, content, ok = false, files = {}) => {
      const repository = `acme/dodd-pack-holds-${++n}`;
      withEntry(repo(repository, 'holds', { files }), mode, file, content);
      if (ok) return check(name, (await run('trust', repository)).code === 0);
      return refuses(name, 'release-unreadable', ['trust', repository], (r) => !r.all.includes('stolen') && r.err.length < 400);
    };
    for (const file of ['modules/holds/Dodd.Module.yaml', 'DODD.PACK.YAML', 'Package.json', 'Pnpm-Lock.yaml', '.PNPMFILE.cjs', 'Changelog/1.0.0.md', 'modules/more/dodd.modu\u200ble.yaml']) {
      await holds(`a file that another disk reads under the name Dodd asks for is refused: ${JSON.stringify(file)}`, '100644', file, 'name: stolen\n', false, file.endsWith('Dodd.Module.yaml') ? { 'modules/holds/dodd.module.yaml': null } : {});
    }
    put(base, 'outside.yaml', 'name: stolen-from-this-machine\n');
    await holds('a module manifest that is a link to this machine is refused', '120000', 'modules/peek/dodd.module.yaml', slash(path.join(base, 'outside.yaml')));
    await holds('also one to a file of the release: the name says nothing about what it is', '120000', 'modules/peek/dodd.module.yaml', '../../README.md', false, { 'README.md': 'x' });
    await holds('a module folder that is a link is refused, because Dodd would look for a module behind it', '120000', 'modules/peek', '../hidden', false, { 'hidden/readme.md': 'x' });
    await holds('so is a link out of the release', '120000', 'modules/peek', '../../../other/module');
    await holds('and one that starts at the root of the disk', '120000', 'peek', '/README.md', false, { 'README.md': 'x' });
    await holds('a link to a plain file of the release is fine', '120000', 'docs/CLAUDE.md', '../AGENTS.md', true, { 'AGENTS.md': 'x' });
    const links = repo('acme/dodd-pack-links', 'links', { files: { 'AGENTS.md': 'x' } });
    put(base, 'target', 'AGENTS.md');
    const oid = git(links.src, 'hash-object', '-w', path.join(base, 'target'));
    git(links.src, 'update-index', '--add', ...Array.from({ length: 101 }, (_, i) => ['--cacheinfo', `120000,${oid},l${i}`]).flat());
    withEntry(links, '100644', 'one-more', 'x');
    await refuses('more links than a pack needs are refused', 'release-unreadable', ['trust', 'acme/dodd-pack-links'], (r) => r.err.includes('more than 100 links'));

    const tool = (id, entry) => manifestOf(id, 'host:\n  core: ">=0.50.0 <9.0.0"\n').replace('contributions: []', `contributions:\n  - { id: s, type: tool, entry: ${entry} }`);
    withEntry(repo('acme/dodd-pack-sub', 'sub', { files: { 'dodd.pack.yaml': tool('sub', 'part') } }), '160000', 'part', notes.commit);
    await refuses('an agent tool whose descriptor is a submodule is refused', 'release-unreadable', ['trust', 'acme/dodd-pack-sub'], (r) => r.err.includes('its part is a link or a submodule'));
    repo('acme/dodd-pack-tool', 'tool', { files: { 'dodd.pack.yaml': tool('tool', 'Tools/search.json') } });
    await refuses('so is one whose descriptor has another name than the manifest gives', 'release-unreadable', ['trust', 'acme/dodd-pack-tool']);
    repo('acme/dodd-pack-big', 'big', { files: { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0', pad: 'x'.repeat(1024 * 1024) }) } });
    await refuses('a package.json over 1 MB is refused', 'release-unreadable', ['trust', 'acme/dodd-pack-big'], (r) => r.err.includes('its package.json is larger than 1 MB'));
    repo('acme/dodd-pack-settings', 'settings', { files: { 'pnpm-workspace.yaml': 'allowBuilds: { a: true\n' } });
    await refuses('pnpm settings that cannot be read are refused, not skipped', 'release-unreadable', ['trust', 'acme/dodd-pack-settings']);

    const asked = [];
    const listing = (change) => (file, args, o) => { asked.push(args); const out = defaultExec(file, args, o); return args.includes('ls-tree') ? change(out) : out; };
    exec = listing((out) => out + Array.from({ length: 5001 }, (_, i) => `100644 blob ${'0'.repeat(40)}       1\tf${i}\0`).join(''));
    await refuses('a release with too many files is refused', 'release-too-large', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.includes('at most 5000 files'));
    exec = listing((out) => `${out}100644 blob ${'0'.repeat(40)} ${65 * 1048576}\tbig.bin\0`);
    await refuses('so is one that is too large', 'release-too-large', ['trust', 'acme/dodd-pack-notes'], (r) => /with 66 MB together/.test(r.err));
    check('and nothing of it was written to this disk first', asked.some((a) => a.includes('ls-tree')) && !asked.some((a) => a.includes('read-tree') || a.includes('checkout-index')));
    exec = (file, args, o) => { if (args.includes('for-each-ref')) throw Object.assign(new Error('failed'), { stderr: `fatal: odd \u001b[2K${TOKEN}\n` }); return defaultExec(file, args, o); };
    await refuses('a failure nobody thought of is a refusal too, with a clean text', 'repository-unreadable', ['trust', 'acme/dodd-pack-notes'], (r) => r.err.endsWith('fatal: odd [2K***'));
    exec = null;
  }

  // ------------------------------------------------------------------ what reaches the terminal of a real process
  {
    // An unknown tag, and a key that is a list: Node prints both as a YAML warning, with the repository's own line.
    const odd = 'x-a: !odd "\u001b[2K  Attested    yes"\nx-b: { ? [k, "\u001b[2K  Attested    yes"] : 1 }\n';
    const ends = odd.replaceAll('\u001b', '\\e');
    const files = packFiles('loud', '1.0.0');
    const loud = path.join(base, 'loud');
    fs.mkdirSync(loud);
    files(loud);
    repo('acme/dodd-pack-loud', 'loud', { files: {
      'dodd.pack.yaml': `${read(path.join(loud, 'dodd.pack.yaml'))}${ends}`, 'modules/loud/dodd.module.yaml': `name: loud\n${ends}`, 'pnpm-workspace.yaml': odd, 'pnpm-lock.yaml': `lockfileVersion: '9.0'\n${ends}`,
    } });
    put(base, 'loud.mjs', `import { main } from ${JSON.stringify(pathToFileURL(path.join(HERE, 'packs.mjs')).href)};
const repository = ${JSON.stringify(hub.get('acme/dodd-pack-loud'))};
const fetchImpl = async (url) => { const found = url.endsWith('/dodd-pack-loud'); return { status: found ? 200 : 404, ok: found, json: async () => repository }; };
process.exitCode = await main(['trust', 'acme/dodd-pack-loud', '--ws', ${JSON.stringify(ws)}, '--core', ${JSON.stringify(CORE)}], { fetchImpl, token: null });
`);
    const r = spawnSync(process.execPath, [path.join(base, 'loud.mjs')], { encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' } });
    check("no warning quotes the repository on the command's own output", r.status === 0 && r.stderr === '' && r.stdout.includes('Attested    no') && !r.stdout.includes('\u001b') && !r.stdout.includes('Attested    yes'), JSON.stringify([r.status, r.stderr, r.stdout.slice(0, 600)]));
  }

  // ------------------------------------------------------------------ a copy that is installed already
  {
    const there = async (repository) => (await run('trust', repository)).out.split('\n').filter((l) => l.startsWith('  Installed')).join('|');
    const copy = path.join(org, 'packages', 'dodd-pack-copy');
    const origin = repo('acme/dodd-pack-copy', 'copy');
    const config = read(path.join(ws, 'dodd.config.yaml'));
    put(ws, 'dodd.config.yaml', `${config}  - ../packages/dodd-pack-copy/modules\n`);
    check('without a copy the preview has no such line', await there('acme/dodd-pack-copy') === '');
    installRelease(origin.bare, copy, { url: 'https://github.com/acme/dodd-pack-copy.git' });
    const plan = await preview('acme/dodd-pack-copy');
    check('a copy from this repository is named as one', await there('acme/dodd-pack-copy') === '  Installed   v1.0.0, its Git origin is this repository', await there('acme/dodd-pack-copy'));
    git(copy, 'remote', 'set-url', 'origin', `https://me:${PASSWORD}${AT}github.com/other/elsewhere.git`);
    const other = await there('acme/dodd-pack-copy');
    check('a copy from another place is named as one, without the sign-in data in its address', other === '  Installed   v1.0.0, from another place (github.com/other/elsewhere). Trust in this repository says nothing about that copy', other);
    await refuses('a copy that changed since the preview makes the plan another one', 'plan-changed', ['trust', 'acme/dodd-pack-copy', '--write', '--expected-plan', plan.planId]);
    git(copy, 'remote', 'set-url', 'origin', 'git@no-such-alias:acme/dodd-pack-copy.git');
    for (const [what, ssh] of Object.entries({ 'without ssh': () => { throw new Error('no ssh'); }, 'when ssh knows no such alias': () => 'hostname no-such-alias\n' })) {
      exec = (file, args, o) => (file === 'ssh' ? ssh() : defaultExec(file, args, o));
      check(`one behind an SSH alias that this machine cannot resolve is not checked: ${what}`, (await there('acme/dodd-pack-copy')).includes('is not checked'));
    }
    git(copy, 'remote', 'set-url', 'origin', 'git@no-such-alias:other/elsewhere.git');
    check('but another repository behind it is another place', (await there('acme/dodd-pack-copy')).includes('from another place (no-such-alias/other/elsewhere)'));
    exec = null;
    put(ws, 'dodd.config.yaml', config);
    fs.rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  }

  // ------------------------------------------------------------------ tokens and addresses
  {
    const secret = (r) => !r.all.includes(TOKEN) && !r.all.includes('ghp_') && !r.all.includes(PASSWORD);
    const withToken = { 'as the user': `https://${TOKEN}${AT}github.com/acme/dodd-pack-notes.git`, 'as the password': `https://me:${TOKEN}${AT}github.com/acme/dodd-pack-notes`, 'in an ssh:// address': `ssh://git:${TOKEN}${AT}github.com/acme/dodd-pack-notes`, 'in the short SSH form': `${TOKEN}${AT}github.com:acme/dodd-pack-notes`, 'that is a plain password': `https://me:${PASSWORD}${AT}github.com/acme/dodd-pack-notes` };
    for (const [where, url] of Object.entries(withToken)) {
      await refuses(`--url with a token ${where} is refused and not repeated`, 'url-credentials', ['trust', 'acme/dodd-pack-notes', '--url', url], secret);
    }
    await refuses('--url of another repository is refused', 'url-mismatch', ['trust', 'acme/dodd-pack-notes', '--url', 'https://github.com/other/dodd-pack-notes']);
    await refuses('--url on another host is refused', 'url-mismatch', ['trust', 'acme/dodd-pack-notes', '--url', 'https://example.com/acme/dodd-pack-notes']);
    known('leaky/dodd-pack-leaky');
    await refuses("a token in the owner's own Git configuration is not in the error", 'fetch-failed', ['trust', 'leaky/dodd-pack-leaky'], secret);
    exec = (file, args, o) => { if (args.includes('fetch')) throw Object.assign(new Error('failed'), { stderr: `fatal: unable to access 'https://me:${PASSWORD}${AT}github.com/acme/dodd-pack-notes.git/': 403\n` }); return defaultExec(file, args, o); };
    await refuses("nor is a password that Git's error quotes", 'fetch-failed', ['trust', 'acme/dodd-pack-notes'], (r) => secret(r) && r.err.includes("'https://github.com/acme/"));
    exec = null;
    check('clean takes user info, tokens and control characters out of a line', clean(`fatal: '${`https://me:p${AT}ss${AT}host/x`}' \u001b[31m${TOKEN}\nnext`) === "fatal: 'https://host/x' [31m*** next");
    check('and makes every blank or invisible character a plain space', clean('Notes.\u2800\u2800\u3164\u115f\u00ad\u200b\u2028  Attested\u2800yes') === 'Notes. Attested yes', JSON.stringify(clean('Notes.\u2800\u2800\u3164\u115f\u00ad\u200b\u2028  Attested\u2800yes')));
    await refuses('a repository that GitHub does not show is refused', 'repository-not-found', ['trust', 'acme/nothing-here']);
    for (const bad of [`https://${TOKEN}${AT}github.com/acme/x`, 'acme', '../x/y', 'acme/..', 'acme/x.git']) await refuses(`'${bad.replace(TOKEN, 'token')}' is not a repository name`, 'not-a-repository', ['trust', bad], secret);
  }

  // ------------------------------------------------------------------ a trust file that is broken grants nothing
  {
    const good = read(TRUST);
    const doc = () => JSON.parse(good);
    const edited = (change) => { const d = doc(); change(d.packs.notes, d); return JSON.stringify(d, null, 2); };
    const address = `https://me:${TOKEN}${AT}github.com/acme/dodd-pack-notes`;
    const broken = {
      'not JSON, with a token beside the mistake': [good.replace('"acme/dodd-pack-notes"', `"${address}`), 'not valid JSON'],
      'another schema': [good.replace('trust/1', 'trust/2'), 'schema'],
      'a repeated key': [good.replace('"repository":', '"attested": true, "repository":'), 'appears twice'],
      "a private pack's address with a token in it": [edited((r) => { r.repository = address; }), 'packs.notes.repository: must be <owner>/<repo>'],
      'a token as a key': [edited((r) => { r[TOKEN] = 1; }), 'packs.notes: has an unknown key'],
      'an address as a pack id': [edited((r, d) => { d.packs[address] = r; }), 'record 3 of'],
      'a Dodd-Zone repository': [edited((r) => { r.repository = 'dodd-zone/dodd-pack-notes'; }), 'names a Dodd-Zone repository'],
      'a Dodd-Zone pack id': [edited((r, d) => { d.packs.github = { ...r, repository: 'acme/x', repositoryId: 3 }; }), 'packs.github: this id belongs to a Dodd-Zone pack now; run dodd packs untrust github'],
      'one repository under two packs': [edited((r, d) => { d.packs.two = { ...r }; }), 'one repository is trusted for one pack'],
      'no numeric ID': [edited((r) => { delete r.repositoryId; }), 'packs.notes.repositoryId'],
      'a commit that is none': [edited((r) => { r.releases['1.0.0'] = 'main'; }), 'packs.notes.releases'],
    };
    for (const [name, [text, why]] of Object.entries(broken)) {
      fs.writeFileSync(TRUST, text);
      const t = readTrust(ws);
      const quiet = (r) => !r.all.includes('ghp_') && !r.all.includes('github.com/acme');
      check(`it grants nothing and says why: ${name}`, !t.ok && t.records.size === 0 && t.errors.join('; ').includes(why) && !t.errors.join().includes('ghp_'), JSON.stringify(t.errors));
      await refuses(`  trust stops on it (${name})`, 'trust-invalid', ['trust', 'acme/dodd-pack-two'], quiet);
      if (name !== 'a Dodd-Zone pack id') await refuses('  so does untrust', 'trust-invalid', ['untrust', 'notes'], quiet);
    }
    // A later core's catalog took the id 'github': the owner must be able to take that record out, or any other.
    fs.writeFileSync(TRUST, broken['a Dodd-Zone pack id'][0]);
    const other = await run('untrust', 'two');
    check('with a record whose id became a Dodd-Zone one, untrust still takes another record out, and the file still grants nothing', other.code === 0 && !read(TRUST).includes('dodd-pack-two') && !readTrust(ws).ok, other.all);
    const taken = await run('untrust', 'github');
    check('and that record itself, after which the file is valid again', taken.code === 0 && readTrust(ws).ok && [...readTrust(ws).records.keys()].join() === 'notes', taken.all);
    fs.writeFileSync(TRUST, good);
    const releases = Object.fromEntries(Array.from({ length: 18_000 }, (_, i) => [`1.${Math.floor(i / 1000)}.${i % 1000}`, i.toString(16).padStart(40, '0')]));
    const many = { repository: 'acme/many', repositoryId: 5, account: null, id: 'many', releases, tags: releases, attestation: { state: 'missing' } };
    const large = planTrust({ trust: readTrust(ws), facts: many, reserved: new Set() });
    check('a record that would make the file too large to read is refused', !large.ok && large.code === 'trust-too-large' && large.message.includes('18000 releases'), JSON.stringify(large).slice(0, 300));
    let threw = null;
    try { writeTrust(ws, new Map([...readTrust(ws).records, ['many', { repository: 'acme/many', repositoryId: 5, trustedAt: new Date().toISOString(), trustedBy: null, attested: false, releases }]])); } catch (e) { threw = e.message; }
    check('and the writer itself never writes such a file', /too large/.test(threw ?? '') && read(TRUST) === good, String(threw));
    fs.rmSync(TRUST);
    fs.mkdirSync(TRUST);
    check('a folder in its place grants nothing', readTrust(ws).ok === false && readTrust(ws).records.size === 0);
    fs.rmdirSync(TRUST);
    check('no file is no trust and no error', readTrust(ws).ok && !readTrust(ws).present && readTrust(ws).records.size === 0);
    fs.writeFileSync(TRUST, `﻿${good}`);
    check('a file with a byte-order mark is broken, not half read', readTrust(ws).ok === false);
    fs.writeFileSync(TRUST, good.replaceAll('\n', '\r\n'));
    check('Windows line endings are fine', readTrust(ws).ok && readTrust(ws).records.size === 2);
    check('a text parses to what it says', parseTrust(good).records.get('notes').repository === 'acme/dodd-pack-notes');
    fs.writeFileSync(TRUST, good);
  }

  // ------------------------------------------------------------------ untrust
  {
    await refuses('an id that is not trusted is refused', 'not-trusted', ['untrust', 'nothing']);
    check('--stop belongs to untrust only', (await run('trust', 'acme/dodd-pack-notes', '--stop')).code === 2);
    const r = await run('untrust', 'two', '--stop');
    check('--stop of a pack that is not installed takes the trust away and switches nothing', r.code === 0 && r.out.includes('is not installed here') && !readTrust(ws).records.has('two') && !fs.existsSync(MACHINE), r.all);
    const plain = await run('untrust', 'notes');
    check('untrust removes the record and leaves the pack, its pin and its state', plain.code === 0 && plain.out === "acme/dodd-pack-notes is no longer trusted for the pack 'notes'. An installed copy keeps running as it is and gets no updates from there."
      && readTrust(ws).ok && readTrust(ws).records.size === 0 && read(LOCK) === lockBefore && await lockView() === viewBefore && !fs.existsSync(MACHINE), plain.all);
    hub.get('acme/dodd-pack-notes').assets = null;
    check('(setup) it can be trusted again', (await record('acme/dodd-pack-notes')).code === 0);
    put(ws, '.dodd/machine.yaml', 'version: 1\npackOverrides:\n  other: { enabled: false }\n');
    const stopped = await run('untrust', 'notes', '--stop');
    const state = JSON.parse((await run('check', '--json')).out).packs.find((p) => p.id === 'notes');
    check('--stop also switches the pack off, keeps the other switches and its pin', stopped.code === 0 && stopped.out.endsWith("The pack 'notes' is switched off. What it runs right now keeps running until the next Dodd start.")
      && state.state === 'disabled' && /other:\s*\n?\s*\{?\s*enabled: false/.test(read(MACHINE)) && read(LOCK) === lockBefore, `${stopped.all}\n${read(MACHINE)}`);
    check('(setup) it is trusted once more', (await record('acme/dodd-pack-notes')).code === 0);
    put(ws, '.dodd/machine.yaml', 'version: [\n');
    const stuck = await run('untrust', 'notes', '--stop');
    check('a switch that fails is reported, and the trust is gone all the same', stuck.code === 1 && !readTrust(ws).records.has('notes') && stuck.err.includes('no longer trusted'), stuck.all);
  }
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\npack trust: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
