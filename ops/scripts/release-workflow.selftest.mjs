#!/usr/bin/env node
// Self-test for .github/workflows/release-artifacts.yml: a mistake there shows only at a real
// release. It reads the workflow and runs its jobs in order, on made-up repositories: each `if:`
// and `${{ }}` is worked out, each `run:` goes through bash as it stands, and stand-ins take the
// place of the actions, of the builds and of gh (which keeps the releases of a made-up GitHub, and
// lets only a job with `contents: write` see a draft or change a release). No network.
//
//   node ops/scripts/release-workflow.selftest.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { yamlLib } from './lib/migrations.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEXT = fs.readFileSync(process.env.RELEASE_WORKFLOW_UNDER_TEST || path.join(ROOT, '.github', 'workflows', 'release-artifacts.yml'), 'utf8');
const flow = yamlLib(ROOT).parse(TEXT, { merge: true });

// The steps are written for GitHub's Linux runner: bash, jq and GNU's sort and sha256sum.
if (process.platform !== 'linux' || spawnSync('jq', ['--version']).status !== 0) {
  console.log('release-workflow selftest: skipped (its steps need Linux with jq)');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-workflow-'));
const REPO = 'o/r';
const VERSION = '1.2.3';
const TAG = `v${VERSION}`;
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const put = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode ? { mode } : undefined);
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const gitEnv = {
  ...process.env, GIT_AUTHOR_NAME: 'Self Test', GIT_AUTHOR_EMAIL: 'selftest@example.com', GIT_COMMITTER_NAME: 'Self Test',
  GIT_COMMITTER_EMAIL: 'selftest@example.com', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
};
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ------------------------------------------------------------------ the stand-in for gh

const ghFile = path.join(tmp, 'gh.mjs');
put(ghFile, `
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2), world = process.env.FAKE_WORLD, file = path.join(world, 'releases.json');
const releases = JSON.parse(fs.readFileSync(file, 'utf8'));
const writer = process.env.GH_TOKEN === 'may-write';
const keep = () => fs.writeFileSync(file, JSON.stringify(releases, null, 1));
const die = (m) => { process.stderr.write(m + '\\n'); process.exit(1); };
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
fs.appendFileSync(path.join(world, 'calls.txt'), args.join(' ') + '\\n');
if (!process.env.GH_TOKEN) die('gh: no GH_TOKEN');
const git = (...a) => { try { return execFileSync('git', ['--git-dir', path.join(world, 'origin.git'), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return die('gh: Not Found (HTTP 404)'); } };
const seen = releases.filter((r) => writer || !r.draft);
const need = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
if (args[0] === 'api' && args.length === 2) {
  const p = args[1];
  let m;
  if (p === 'repos/${REPO}/releases?per_page=100') out(seen);
  if ((m = /^repos\\/o\\/r\\/releases\\/(\\d+)\\/assets\\?per_page=100$/.exec(p))) out((seen.find((r) => r.id === Number(m[1])) ?? die('gh: Not Found (HTTP 404)')).assets);
  if ((m = /^repos\\/o\\/r\\/git\\/ref\\/tags\\/(.+)$/.exec(p))) { const sha = git('rev-parse', '--verify', 'refs/tags/' + m[1]); out({ object: { type: git('cat-file', '-t', sha), sha } }); }
  if ((m = /^repos\\/o\\/r\\/git\\/tags\\/([0-9a-f]{40})$/.exec(p))) out({ object: { type: 'commit', sha: git('rev-parse', m[1] + '^{commit}') } });
}
if (args[0] === 'release' && need('--repo') === '${REPO}') {
  if (!writer) die('gh: Resource not accessible by integration (HTTP 403)');
  const rel = releases.find((r) => r.tag_name === args[2]) ?? die('release not found');
  if (args[1] === 'delete-asset' && args.includes('--yes')) {
    if (!rel.assets.some((a) => a.name === args[3])) die('asset not found');
    rel.assets = rel.assets.filter((a) => a.name !== args[3]);
    keep(); process.exit(0);
  }
  if (args[1] === 'upload' && args.includes('--clobber')) {
    for (const f of args.slice(3, args.indexOf('--repo'))) {
      if (process.env.FAKE_CUT_UPLOAD === f) die('gh: connection reset');
      const digest = 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      rel.assets = rel.assets.filter((a) => a.name !== f).concat({ name: f, state: 'uploaded', digest: process.env.FAKE_DAMAGE === f ? 'sha256:0' : digest });
      fs.mkdirSync(path.join(world, 'files'), { recursive: true });
      fs.copyFileSync(f, path.join(world, 'files', f));
    }
    keep(); process.exit(0);
  }
  if (args[1] === 'edit' && args.includes('--verify-tag')) {
    const known = (a) => ['--repo', '${REPO}', '--verify-tag', '--notes-file', need('--notes-file')].includes(a) || /^--(draft=false|latest=(true|false))$/.test(a);
    const odd = args.slice(3).find((a) => !known(a));
    if (odd) die('unknown flag: ' + odd);
    git('rev-parse', '--verify', 'refs/tags/' + args[2]);
    if (args.includes('--draft=false')) rel.draft = false;
    if (args.includes('--latest=true')) for (const r of releases) r.latest = r === rel;
    if (need('--notes-file')) rel.body = fs.readFileSync(need('--notes-file'), 'utf8');
    keep(); process.exit(0);
  }
}
die('the stand-in for gh does not know: ' + args.join(' '));
`);
const bin = path.join(tmp, 'bin');
put(path.join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${ghFile}" "$@"\n`, 0o755);

// ------------------------------------------------------------------ expressions

/** GitHub's expression as JavaScript: only what this workflow uses. A name it does not know stops the test. */
function evaluate(expr, ctx) {
  const names = Object.keys(ctx);
  const js = expr.replace(/'(?:[^']|'')*'|[!=]=|[A-Za-z_][\w.-]*/g, (t) => {
    if (t[0] === "'") return JSON.stringify(t.slice(1, -1).replaceAll("''", "'"));
    if (t === '==') return '===';
    if (t === '!=') return '!==';
    if (['true', 'false', 'null'].includes(t)) return t;
    const [head, ...rest] = t.split('.');
    if (!names.includes(head)) throw new Error(`an expression names ${t}, which this test does not know: ${expr}`);
    return [head, ...rest.map((k) => `?.[${JSON.stringify(k)}]`)].join('');
  });
  return new Function(...names, `return (${js});`)(...names.map((n) => ctx[n]));
}
const fill = (value, ctx) => (typeof value !== 'string' ? value : value.replace(/\$\{\{(.*?)\}\}/gs, (_, e) => String(evaluate(e.trim(), ctx) ?? '')));
const holds = (cond, ctx) => !!evaluate(String(cond).replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, '$1').trim() || 'false', ctx);
const ifOf = (cond, ctx, ok) => (cond === undefined ? ok : /\b(cancelled|always|failure)\(\)/.test(String(cond)) ? holds(cond, ctx) : ok && holds(cond, ctx));

// ------------------------------------------------------------------ a made-up GitHub, and its runner

let worlds = 0;
/** A repository whose main has a tagged release, and a draft for that tag unless `releases` says otherwise. */
function world({ off = false, releases } = {}) {
  const dir = path.join(tmp, `world-${++worlds}`);
  const seed = path.join(dir, 'seed');
  fs.mkdirSync(seed, { recursive: true });
  git(seed, 'init', '-q', '-b', 'main');
  put(path.join(seed, 'package.json'), JSON.stringify({ version: VERSION }));
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'one');
  if (off) git(seed, 'switch', '-q', '-c', 'side');
  git(seed, 'commit', '-q', '--allow-empty', '-m', 'the release');
  git(seed, 'tag', '-a', TAG, '-m', TAG);
  git(dir, 'clone', '-q', '--bare', seed, 'origin.git');
  const w = { dir, commit: git(seed, 'rev-parse', 'HEAD'), store: path.join(dir, 'kept'), attested: [] };
  put(path.join(dir, 'releases.json'), JSON.stringify(releases ?? [draft(), { ...draft(), id: 1, tag_name: 'v1.2.2', draft: false, latest: true }]));
  put(path.join(dir, 'calls.txt'), '');
  return w;
}
const draft = (more = {}) => ({ id: 5, tag_name: TAG, draft: true, prerelease: false, latest: false, body: 'What changed.\n', assets: [], ...more });
const releaseOf = (w) => readJson(path.join(w.dir, 'releases.json')).find((r) => r.tag_name === TAG);
const isPublic = (w) => releaseOf(w)?.draft === false;
const filesOf = (w) => releaseOf(w).assets.map((a) => a.name).sort();
const wanted = (...platforms) => ['SHA256SUMS', ...platforms.flatMap((p) => [`dodd-core-${VERSION}-${p}.dodd-release.json`, `dodd-core-${VERSION}-${p}.tar.gz`])].sort();
const ALL = ['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64'];

/**
 * One run of the workflow. `broken`: platforms whose build fails. `stop`: the name of a step before which
 * the run is cancelled. `again`: an earlier run to go on from, with only its red and skipped jobs
 * ("Re-run failed jobs"). `before`: called before a named step. Returns { results, log, ended }.
 */
function run(w, { event = 'push', ref = `refs/tags/${TAG}`, inputs = {}, broken = [], stop = null, again = null, before = {}, env = {} } = {}) {
  const github = { event_name: event, ref, sha: w.commit, repository: REPO, run_id: '1', event: {} };
  const needs = {};
  const out = { results: {}, needs, log: '', order: [], ended: null };
  const cancelled = () => out.ended !== null;
  for (const [id, job] of Object.entries(flow.jobs)) {
    if (again?.results[id] === 'success') {
      needs[id] = again.needs[id];
      out.results[id] = 'success';
      continue;
    }
    const list = [job.needs ?? []].flat();
    const mine = { github, inputs, needs: Object.fromEntries(list.map((n) => [n, needs[n]])), cancelled };
    const start = ifOf(job.if, mine, list.every((n) => needs[n].result === 'success'));
    if (!start || cancelled()) {
      out.results[id] = 'skipped';
      needs[id] = { result: 'skipped', outputs: {} };
      continue;
    }
    const legs = (job.strategy?.matrix?.include ?? [{}]).map((matrix) => leg(w, { id, job, ctx: { ...mine, matrix }, broken, stop, before, env, out }));
    const ok = legs.every((l) => l.ok);
    out.results[id] = ok ? 'success' : 'failure';
    // `continue-on-error` of a job: the jobs that need it see a success.
    const forgiven = holds(fill(String(job['continue-on-error'] ?? 'false'), { ...mine, matrix: {} }), {});
    needs[id] = { result: ok || forgiven ? 'success' : 'failure', outputs: legs[0].outputs };
  }
  return out;
}

function leg(w, { id, job, ctx, broken, stop, before, env, out }) {
  const temp = fs.mkdtempSync(path.join(w.dir, `${id}-`));
  const cwd = path.join(temp, 'work');
  fs.mkdirSync(cwd);
  const platform = ctx.matrix.platform;
  const token = job.permissions?.contents === 'write' ? 'may-write' : 'may-read';
  const c = { ...ctx, github: { ...ctx.github, token }, runner: { temp }, steps: {} };
  const jobEnv = Object.fromEntries(Object.entries(job.env ?? {}).map(([k, v]) => [k, fill(v, c)]));
  let ok = true;
  for (const step of job.steps) {
    const name = step.name ?? step.uses?.split('@')[0] ?? 'run';
    if (stop && name === stop) out.ended = `before ${name}`;
    if (out.ended || !ifOf(step.if, { ...c, cancelled: () => out.ended !== null }, ok)) continue;
    before[name]?.();
    out.order.push(`${id}${platform ? ` ${platform}` : ''}: ${name}`);
    const withs = Object.fromEntries(Object.entries(step.with ?? {}).map(([k, v]) => [k, fill(v, c)]));
    let good = true;
    if (step.uses?.startsWith('actions/checkout@')) git(temp, 'clone', '-q', path.join(w.dir, 'origin.git'), cwd);
    else if (step.uses?.startsWith('actions/download-artifact@')) {
      const kept = path.join(w.store, withs.name);
      good = fs.existsSync(kept);
      if (good) fs.cpSync(kept, path.join(cwd, withs.path), { recursive: true });
    } else if (step.uses?.startsWith('actions/upload-artifact@')) {
      const kept = path.join(w.store, withs.name);
      fs.rmSync(kept, { recursive: true, force: true });
      for (const p of withs.path.split('\n').map((x) => x.trim()).filter(Boolean)) fs.cpSync(path.resolve(cwd, p), p.endsWith('/') ? kept : path.join(kept, path.basename(p)), { recursive: true });
    } else if (step.uses?.startsWith('actions/attest-build-provenance@')) {
      w.attested.push({ event: ctx.github.event_name, ref: ctx.github.ref, sha: ctx.github.sha, job: id, may: job.permissions, sums: fs.readFileSync(path.join(cwd, withs['subject-checksums']), 'utf8') });
    } else if (step.uses) {
      if (!/^(actions\/setup-node|pnpm\/action-setup)@/.test(step.uses)) throw new Error(`this test does not know the action ${step.uses}`);
    } else if (/^node ops\/scripts\/build-artifact\.mjs /.test(step.run)) {
      good = !broken.includes(platform);
      if (good) madeUp(path.join(temp, 'dist'), platform, w.commit);
    } else if (/^node (ops\/scripts\/artifact-check|"\$RUNNER_TEMP\/core\/ops\/scripts\/core-only-smoke)\.mjs/.test(step.run)) {
      good = fs.existsSync(path.join(temp, 'dist'));
    } else {
      const output = path.join(temp, 'output');
      put(output, '');
      const stepEnv = Object.fromEntries(Object.entries(step.env ?? {}).map(([k, v]) => [k, fill(v, c)]));
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', fill(step.run, c)], {
        cwd: path.join(cwd, step['working-directory'] ?? ''), encoding: 'utf8',
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: temp, LANG: 'C.UTF-8', FAKE_WORLD: w.dir, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, GITHUB_ENV: path.join(temp, 'env'), ...env, ...jobEnv, ...stepEnv },
      });
      out.log += `\n== ${id}: ${name}\n${r.stdout}${r.stderr}`;
      good = r.status === 0;
      if (step.id) c.steps[step.id] = { outputs: Object.fromEntries(fs.readFileSync(output, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) };
    }
    if (!good && !holds(fill(String(step['continue-on-error'] ?? 'false'), c), {})) ok = false;
  }
  return { ok: ok && !out.ended, outputs: Object.fromEntries(Object.entries(job.outputs ?? {}).map(([k, v]) => [k, fill(v, c)])) };
}

let builds = 0;
/** A platform's three files, as build-artifact.mjs names them. Two builds differ, as real ones do. */
function madeUp(dir, platform, commit) {
  const stem = path.join(dir, `dodd-core-${VERSION}-${platform}`);
  put(`${stem}.tar.gz`, `${platform} build ${++builds}\n`);
  put(`${stem}.dodd-release.json`, JSON.stringify({ tag: TAG, commit, platform }));
  put(`${stem}.tar.gz.sha256`, ['.tar.gz', '.dodd-release.json'].map((e) => `${sha256(stem + e)}  ${path.basename(stem + e)}\n`).join(''));
}

// ------------------------------------------------------------------ the cases

try {
  // ---------- all good
  let w = world();
  let r = run(w);
  check('all good: every job passes and the release is published, as Latest', Object.values(r.results).every((x) => x === 'success') && isPublic(w) && releaseOf(w).latest, [r.results, r.log]);
  check('all good: it has the files of all four platforms and SHA256SUMS', filesOf(w).join() === wanted(...ALL).join(), filesOf(w));
  check('all good: publishing is the very last step, and the last call to GitHub', r.order.at(-1) === 'publish: Publish the draft' && /^release edit .*--draft=false/.test(fs.readFileSync(path.join(w.dir, 'calls.txt'), 'utf8').trim().split('\n').at(-1)), r.order.slice(-3));
  check('all good: the text stays as it was', releaseOf(w).body === 'What changed.\n', releaseOf(w).body);
  check('all good: attested once, for the tag, by the job that may', w.attested.length === 1 && w.attested[0].ref === `refs/tags/${TAG}` && w.attested[0].sha === w.commit && w.attested[0].may['id-token'] === 'write', w.attested);
  const files = JSON.stringify(releaseOf(w));

  // ---------- started twice
  r = run(w);
  check('started twice: the second run ends green and changes nothing of the published release', r.results.publish === 'success' && JSON.stringify(releaseOf(w)) === files && /published already/.test(r.log) && w.attested.length === 1, [r.results, r.log.slice(-600)]);
  r = run(w, { event: 'workflow_dispatch', inputs: { what: 'publish without Mac', tag: '' } });
  check('started again without the Mac: the published release keeps its Mac files', JSON.stringify(releaseOf(w)) === files, r.log.slice(-600));

  // ---------- Windows is broken
  w = world();
  r = run(w, { broken: ['win32-x64'] });
  check('Windows broken: nothing is published or uploaded, publish never starts', !isPublic(w) && !filesOf(w).length && r.results.build === 'failure' && r.results.mac === 'success' && r.results.publish === 'skipped' && !w.attested.length, r.results);
  r = run(w, { again: r });
  check('Windows repaired by "Re-run failed jobs": published, and the Macs are not built again', isPublic(w) && !r.order.some((o) => o.startsWith('mac')) && filesOf(w).join() === wanted(...ALL).join(), r.order);
  w = world();
  r = run(w, { broken: ['win32-x64'], event: 'workflow_dispatch', inputs: { what: 'publish without Mac', tag: '' } });
  check('Windows broken, without the Mac: nothing is published', !isPublic(w) && r.results.publish === 'skipped', r.results);

  // ---------- no Mac
  for (const mac of ['darwin-arm64', 'darwin-x64']) {
    w = world();
    r = run(w, { broken: [mac] });
    check(`no ${mac}: stops before publishing, only the job mac is red`, !isPublic(w) && !filesOf(w).length && Object.entries(r.results).filter(([, x]) => x === 'failure').map(([k]) => k).join() === 'mac' && r.results.publish === 'skipped', r.results);
  }
  const waiting = r;
  r = run(w, { event: 'workflow_dispatch', inputs: { what: 'publish without Mac', tag: '' } });
  check('without the Mac, by hand on the tag: published for Windows and Linux, attested for the tag', isPublic(w) && filesOf(w).join() === wanted('win32-x64', 'linux-x64').join() && r.results.mac === 'skipped' && w.attested[0].ref === `refs/tags/${TAG}`, [r.results, r.log.slice(-900)]);
  check('without the Mac: the release text says so, below what it said', /^What changed\.\n\n+\*\*No files for Macs in this release\.\*\*/.test(releaseOf(w).body), releaseOf(w).body);
  r = run(w, { again: waiting });
  check('the run that waited for the Mac ends later: green, the published release stays as it is', r.results.publish === 'success' && filesOf(w).length === 5, r.results);

  // ---------- tags that are no release
  w = world({ off: true });
  r = run(w);
  check('a tag that is not on main: stops in the first job, nothing is built', !isPublic(w) && r.results.tag === 'failure' && r.results.build === 'skipped' && /not on main/.test(r.log), [r.results, r.log]);
  r = run(w, { event: 'workflow_dispatch', inputs: { what: 'publish', tag: '' } });
  check('a tag that is not on main, by hand: the same', !isPublic(w) && r.results.tag === 'failure', r.results);
  w = world();
  r = run(w, { before: { 'Publish the draft': () => git(path.join(w.dir, 'origin.git'), 'tag', '-f', TAG, 'main~1') } });
  check('a tag that moved while it was built: not published', !isPublic(w) && r.results.publish === 'failure' && /it moved; nothing is published/.test(r.log), r.log.slice(-600));

  // ---------- stopped before the last step
  w = world();
  r = run(w, { stop: 'Publish the draft' });
  check('stopped before the last step: the files are there, the release is still a draft', !isPublic(w) && filesOf(w).join() === wanted(...ALL).join() && r.results.publish === 'failure', [r.results, filesOf(w)]);
  r = run(w, { again: r });
  check('and "Re-run failed jobs" then publishes it', isPublic(w) && r.order.every((o) => o.startsWith('publish')), r.order);
  w = world();
  r = run(w, { env: { FAKE_CUT_UPLOAD: `dodd-core-${VERSION}-linux-x64.tar.gz` } });
  check('an upload that breaks off: still a draft', !isPublic(w) && r.results.publish === 'failure', r.log.slice(-500));
  // A new run builds other bytes, and this time without the Mac: nothing of the first one may stay.
  r = run(w, { event: 'workflow_dispatch', inputs: { what: 'publish without Mac', tag: '' } });
  check('a later run removes what the broken upload left', isPublic(w) && filesOf(w).join() === wanted('win32-x64', 'linux-x64').join(), [filesOf(w), r.log.slice(-500)]);
  w = world();
  r = run(w, { env: { FAKE_DAMAGE: `dodd-core-${VERSION}-win32-x64.tar.gz` } });
  check('GitHub has other bytes than were built: not published', !isPublic(w) && /does not hold exactly the built files/.test(r.log), r.log.slice(-900));

  // ---------- drafts
  w = world({ releases: [] });
  r = run(w);
  check('no draft: red, and says who makes it', r.results.publish === 'failure' && /--finish again/.test(r.log) && !w.attested.length, r.log.slice(-500));
  w = world({ releases: [draft(), draft({ id: 6 })] });
  r = run(w);
  check('two drafts of one tag: red, neither is filled or published', r.results.publish === 'failure' && readJson(path.join(w.dir, 'releases.json')).every((x) => x.draft && !x.assets.length), r.log.slice(-500));
  w = world({ releases: [draft({ draft: false })] });
  r = run(w);
  check('public without files (an older release.mjs): red, says how to take it back, changes nothing', r.results.publish === 'failure' && /public without files/.test(r.log) && !filesOf(w).length, r.log.slice(-500));
  w = world({ releases: [draft(), { ...draft(), id: 9, tag_name: 'v1.10.0', draft: false, latest: true }] });
  r = run(w);
  check('a newer version came out meanwhile: published, but the newer one stays Latest', isPublic(w) && !releaseOf(w).latest, r.log.slice(-500));

  // ---------- dry runs, and by hand in the wrong place
  for (const [name, o] of [
    ['a pull request', { event: 'pull_request', ref: 'refs/pull/7/merge' }],
    ['by hand on a branch', { event: 'workflow_dispatch', ref: 'refs/heads/stage', inputs: { what: 'dry run', tag: '' } }],
    ['by hand on the tag', { event: 'workflow_dispatch', inputs: { what: 'dry run', tag: '' } }],
    ['by hand with a tag named', { event: 'workflow_dispatch', ref: 'refs/heads/stage', inputs: { what: 'dry run', tag: TAG } }],
  ]) {
    w = world();
    r = run(w, { ...o, broken: ['darwin-x64'] });
    check(`dry run, ${name}: builds all, a missing Mac is only a warning, publishes nothing`, !isPublic(w) && r.results.sums === 'success' && r.results.publish === 'skipped' && /::warning::no darwin-x64 build/.test(r.log) && fs.readdirSync(w.store).every((n) => n.startsWith('dryrun-')), [r.results, r.log.slice(-500)]);
  }
  for (const [name, o] of [
    ['on a branch', { ref: 'refs/heads/main', inputs: { what: 'publish', tag: '' } }],
    ['on a branch, with the tag named', { ref: 'refs/heads/main', inputs: { what: 'publish without Mac', tag: TAG } }],
    ['with a word it does not know', { inputs: { what: 'publish it', tag: '' } }],
  ]) {
    w = world();
    r = run(w, { event: 'workflow_dispatch', ...o });
    check(`to publish by hand ${name}: refused in the first job`, !isPublic(w) && r.results.tag === 'failure' && r.results.build === 'skipped', [r.results, r.log]);
  }

  // ---------- what the runs above cannot show
  check('it starts on a release tag, on a pull request and by hand, on nothing else', Object.keys(flow.on).sort().join() === 'pull_request,push,workflow_dispatch' && Object.keys(flow.on.push).join() === 'tags' && flow.on.push.tags.join() === 'v[0-9]+.[0-9]+.[0-9]+', flow.on);
  check('nothing asks for the event "release" any more', !/github\.event\.release|=\s*release\b|== 'release'/.test(TEXT.replace(/^\s*#.*$/gm, '')));
  const writers = Object.entries(flow.jobs).filter(([, j]) => Object.values(j.permissions ?? { all: 'write' }).includes('write')).map(([n]) => n);
  check('only the last job may write; the workflow itself has no rights', JSON.stringify(flow.permissions) === '{}' && writers.join() === 'publish' && Object.keys(flow.jobs).at(-1) === 'publish', writers);
  check('the job that may write runs no code of the repository', !flow.jobs.publish.steps.some((s) => /checkout@/.test(s.uses ?? '') || /\b(node|pnpm|npm|npx)\b/.test(s.run ?? '')));
  check('only publish waits for another publish: a run without the Mac need not wait for one that waits for it', flow.concurrency.group.includes('github.run_id') && flow.jobs.publish.concurrency['cancel-in-progress'] === false && /needs\.tag\.outputs\.tag/.test(flow.jobs.publish.concurrency.group), flow.concurrency);
} finally {
  if (!process.env.RELEASE_WORKFLOW_KEEP) fs.rmSync(tmp, { recursive: true, force: true });
  else console.log(tmp);
}
console.log(`release-workflow selftest: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
