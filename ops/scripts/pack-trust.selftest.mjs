#!/usr/bin/env node
// Selftest of `dodd packs trust` and `untrust` (packs.mjs, lib/pack-trust.mjs, lib/pack-trust-read.mjs) through the
// real command: a disposable workspace, local bare repositories that a Git configuration puts behind
// https://github.com/<owner>/ addresses, and a stand-in for GitHub's API and gh. No network.
// packs.selftest.mjs runs it too, which is how CI does.
//   node ops/scripts/pack-trust.selftest.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, writeLockFile } from './packs.mjs';
import { TRUST_FILE_NAME, dayOf, parseTrust, readTrust, writeTrust } from './lib/pack-trust.mjs';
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
  if (what === 'user') return answer(200, { login: 'octocat' });
  const [, owner, repo, rest] = /^repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(what) ?? [];
  const r = hub.get(`${owner}/${repo}`.toLowerCase());
  if (!r) return answer(404, {});
  if (r.movedTo) return answer(301, {});
  return rest ? (r.assets ? answer(200, { assets: r.assets }) : answer(404, {})) : answer(200, r);
};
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
      + `requires:\n  secrets: [NOTES_TOKEN]\ndependencies:\n  required:\n    github: ">=1.0.0"\ncontributions:\n`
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

const trapped = path.join(base, 'trapped');
const manifestOf = (id, extra) => `schema: dodd.pack/1\nid: ${id}\nversion: 1.0.0\npackApi: 1\n${extra}contributions: []\n`;

try {
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true }); // doctor asks for it
  fs.mkdirSync(EMPTY);
  // The owner's own Git configuration: their addresses, line endings, and a filter that must never see a pack's files.
  const config = path.join(base, 'gitconfig');
  put(base, 'trap.mjs', `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(slash(trapped))}, 'ran');\nprocess.stdin.pipe(process.stdout);\n`);
  put(base, 'gitconfig', `[url "${slash(base)}/origins/"]\n\tinsteadOf = https://github.com/acme/\n\tinsteadOf = https://github.com/other/\n\tinsteadOf = gh-work:acme/\n`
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
  Adds        modules: notes; launch adapters: notes; jobs: notes-digest; pages: notes; agent tools: notes_search
  Asks for    secrets: NOTES_TOKEN, NOTES_SITE; your tasks: task.get; other packs: github >=1.0.0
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
    const notesLine = `Community: acme/dodd-pack-notes, trusted on ${day}`;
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
Community packs, from repositories you trust:
  notes 1.0.0  active; pinned 1.0.0 (adopted); not a verified release (not-a-checkout); ${notesLine}
  two: Community: acme/dodd-pack-two, trusted on ${day}; not installed here`, s.all);
    const json = await view();
    check('its JSON has the repository and the day on the pack, and none on a Dodd-Zone pack', JSON.stringify(json.packs.map((p) => [p.id, p.community])) === JSON.stringify([['fx-two', null], ['notes', { repository: 'acme/dodd-pack-notes', trustedOn: day }]]), JSON.stringify(json.packs));
    const d = doctor();
    check('doctor adds it to the pack, and has a row for one that is not installed', d('pack notes') === `ok: active. ${notesLine}` && d('pack fx-two') === 'ok: active' && d('pack two') === `info: Community: acme/dodd-pack-two, trusted on ${day}; not installed here` && d('pack trust') === null, [d('pack notes'), d('pack fx-two'), d('pack two'), d('pack trust')].join('\n'));
    check("the dashboard's data for the Packs page is the same view", dashboard() === JSON.stringify(json.trust) && json.trust.packs.length === 2, dashboard());

    writeTrust(ws, new Map([...records, ['fx-two', { ...records.get('two'), repository: 'acme/dodd-pack-other', repositoryId: 5 }]]));
    const claimed = await run('status');
    check('a record never turns a Dodd-Zone release into a community pack', claimed.out.includes('release of dodd-zone/dodd-pack-fx-two\nCommunity') && claimed.out.includes("fx-two: acme/dodd-pack-other is trusted for this id, but here it is a Dodd-Zone pack's, so the record is not used")
      && (await view()).packs[0].community === null && doctor()('pack fx-two') === 'ok: active' && dashboard() === JSON.stringify((await view()).trust), claimed.out);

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
  }

  // ------------------------------------------------------------------ attestation
  {
    const asked = [];
    const answering = (answer) => (a) => attestationOf({ ...a, gh: 'gh', run: (f, args, o) => { asked.push(args); return ghRun(answer)(f, args, o); } });
    const asset = (v) => [{ name: `dodd-pack-notes-${v}.tar.gz`, size: 10 }];
    hub.get('acme/dodd-pack-notes').assets = asset('1.1.0');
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
    attest = null;
  }

  // ------------------------------------------------------------------ packages
  {
    const lock = (packages) => `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      native: { specifier: 1.0.0, version: 1.0.0 }\npackages:\n${packages}\nsnapshots:\n  native@1.0.0: {}\n`;
    const withNative = (pnpm) => JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { native: '1.0.0' }, pnpm });
    repo('acme/dodd-pack-native', 'native', { files: { 'package.json': withNative({ onlyBuiltDependencies: ['native'] }), 'pnpm-lock.yaml': lock('  native@1.0.0: { resolution: { integrity: sha512-x } }') } });
    await refuses('a pack whose dependency needs an install script is refused', 'install-scripts', ['trust', 'acme/dodd-pack-native'], (r) => r.err.includes('its package native needs an install script'));
    repo('acme/dodd-pack-unlocked', 'unlocked', { files: { 'package.json': withNative() } });
    await refuses('a pack with packages and no lock file is refused', 'packages-not-locked', ['trust', 'acme/dodd-pack-unlocked']);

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
    };
    for (const [name, o] of Object.entries(scripted)) check(`install-scripts: ${name}`, codeOf(o) === 'install-scripts', String(codeOf(o)));
    check('allowBuilds: false is no need for a script', codeOf({ workspace: { allowBuilds: { a: false } } }) === 2);
    const unlocked = {
      'a package without a hash': { lock: graph({ '@s/b@2.0.0': { resolution: { tarball: 'https://example.com/b.tgz' } } }) },
      'a package that the lock file does not have': { pkg: { dependencies: { a: '1', c: '1' } } },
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

  // ------------------------------------------------------------------ a link in the repository is never followed
  {
    put(base, 'outside.yaml', 'name: stolen-from-this-machine\n');
    const linked = repo('acme/dodd-pack-linked', 'linked');
    const target = path.join(base, 'target');
    fs.writeFileSync(target, slash(path.join(base, 'outside.yaml')));
    git(linked.src, 'update-index', '--add', '--cacheinfo', `120000,${git(linked.src, 'hash-object', '-w', target)},modules/peek/dodd.module.yaml`);
    git(linked.src, 'commit', '--quiet', '-m', 'link');
    git(linked.src, 'tag', '--force', 'v1.0.0');
    git(linked.src, 'push', '--quiet', '--force', 'origin', 'main', '--tags');
    const p = await run('trust', 'acme/dodd-pack-linked');
    check('a link to a file of this machine is not read', p.code === 0 && p.out.includes('modules/peek/dodd.module.yaml (cannot be read)') && !p.all.includes('stolen'), p.all);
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
      'a Dodd-Zone pack id': [edited((r, d) => { d.packs.github = r; delete d.packs.notes; }), 'belongs to a Dodd-Zone pack'],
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
      await refuses('  so does untrust', 'trust-invalid', ['untrust', 'notes'], quiet);
    }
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
