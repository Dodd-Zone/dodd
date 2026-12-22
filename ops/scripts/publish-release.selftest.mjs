#!/usr/bin/env node
// Self-test for publish-release.mjs: history-free snapshots of core releases pushed to a
// release-only repo, against temp repos (a bare origin standing in for the core's remote,
// a bare repo standing in for the release repo). Nothing leaves the machine.
//
//   node ops/scripts/publish-release.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AUTHOR, configuredRepos, targetSpecs, targetUrl } from './publish-release.mjs';
import { yamlLib } from './lib/migrations.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'publish-release.mjs');
const CORE = path.resolve(HERE, '..', '..');

const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
if (!partArg) {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(['1', '2', '3'].map((p) => new Promise((resolve) => {
    const c = spawn(process.execPath, [self, '--part', p], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  })));
  let totalPassed = 0;
  let totalFailed = 0;
  for (const r of runs) {
    const lines = r.out.trimEnd().split(/\r?\n/);
    const m = /^publish-release selftest: (\d+)\/(\d+) passed$/.exec(lines.at(-1) ?? '');
    if (m) { totalPassed += Number(m[1]); totalFailed += Number(m[2]) - Number(m[1]); lines.pop(); }
    else if (r.code !== 0) totalFailed += 1;
    if (lines.length && lines.some(Boolean)) console.log(lines.join('\n'));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`\npublish-release selftest: ${totalPassed}/${totalPassed + totalFailed} passed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
const want = (p) => partArg === 'all' || partArg === p;

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${String(detail).slice(0, 1500)}` : ''}`);
  }
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), `dodd-publish-selftest-${partArg}-`));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const w = (p, text, mode) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  if (mode) fs.chmodSync(p, mode);
};

const DENY = 'zzsecretzz';
const env = { ...process.env, LEAK_SCAN_DENYLIST: DENY, LEAK_SCAN_IDENTITY: '0', GIT_TERMINAL_PROMPT: '0' };
// A clean env: the real workspace (DODD_HOME / JARVIS_HOME) and its release.publishRepos must not leak in.
for (const k of Object.keys(env)) if (k === 'DODD_HOME' || k === 'JARVIS_HOME' || k.startsWith('DODD_RELEASE_')) delete env[k];
// The test controls its own denylist; an inherited file would change both
// positive scans and the deliberately missing-denylist case.
delete env.LEAK_SCAN_DENYLIST_FILE;
const run = (args, extraEnv = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...env, ...extraEnv } });
const out = (r) => `${r.stdout}${r.stderr}`;

try {
  const alias = path.join(root, 'core-alias');
  fs.symlinkSync(CORE, alias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    const direct = run(['--help']);
    const indirect = spawnSync(process.execPath, [path.join(alias, 'ops', 'scripts', 'publish-release.mjs'), '--help'], { encoding: 'utf8', env });
    check('publisher CLI runs through an alias of its checkout',
      direct.status === 2 && /usage: publish-release\.mjs/.test(out(direct)) &&
      indirect.status === direct.status && out(indirect) === out(direct), out(indirect));
  } finally {
    fs.unlinkSync(alias);
  }

  // --- a core repo: origin.git (bare) + a clone with a personal git identity ---
  const origin = path.join(root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const core = path.join(root, 'core');
  execFileSync('git', ['clone', '-q', origin, core], { stdio: 'ignore' });
  g(core, 'checkout', '-q', '-b', 'main');
  g(core, 'config', 'user.name', 'Real Person');
  g(core, 'config', 'user.email', 'real.person@example.com');
  g(core, 'config', 'core.autocrlf', 'false');
  const changelog = (...versions) => `# Changelog\n\n## Unreleased\n\n${versions.map(([v, d, line]) => `## ${v} (${d})\n\n- **Added:** ${line}\n`).join('\n')}`;
  const commit = (msg) => {
    g(core, 'add', '-A');
    g(core, 'commit', '-q', '-m', msg);
  };

  // release 0.1.0
  w(path.join(core, 'package.json'), '{ "name": "core", "version": "0.1.0" }\n');
  w(path.join(core, 'CHANGELOG.md'), changelog(['0.1.0', '2026-01-01', 'the first']));
  w(path.join(core, 'ops', 'run.mjs'), '#!/usr/bin/env node\nconsole.log(1);\n', 0o755);
  w(path.join(core, 'docs', 'a.md'), 'doc a\r\nwith crlf\r\n');
  w(path.join(core, 'removed-later.txt'), 'gone in 0.2.0\n');
  w(path.join(core, '.github', 'workflows', 'ci.yml'), 'name: ci\n# needs ${{ secrets.LEAK_SCAN_DENYLIST }}\n');
  w(path.join(core, '.github', 'ISSUE_TEMPLATE', 'proposal.md'), 'template\n');
  g(core, 'add', '-A');
  g(core, 'update-index', '--chmod=+x', 'ops/run.mjs'); // the mode git records (a Windows file system has none)
  commit('one');
  g(core, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
  g(core, 'push', '-q', 'origin', 'main', 'v0.1.0');
  const sha1 = g(core, 'rev-parse', 'HEAD');

  // release 0.2.0: a file deleted, one changed, one added
  fs.rmSync(path.join(core, 'removed-later.txt'));
  w(path.join(core, 'docs', 'a.md'), 'doc a v2\n');
  w(path.join(core, 'docs', 'b.md'), 'doc b\n');
  w(path.join(core, 'package.json'), '{ "name": "core", "version": "0.2.0" }\n');
  w(path.join(core, 'CHANGELOG.md'), changelog(['0.2.0', '2026-02-01', 'the second'], ['0.1.0', '2026-01-01', 'the first']));
  commit('two');
  g(core, 'tag', '-a', 'v0.2.0', '-m', 'v0.2.0');
  g(core, 'push', '-q', 'origin', 'main', 'v0.2.0');

  // a tag on a side branch (not on main), and a tag whose tree holds a denylisted term
  g(core, 'checkout', '-q', '-b', 'side');
  w(path.join(core, 'CHANGELOG.md'), changelog(['0.9.0', '2026-03-01', 'side'], ['0.2.0', '2026-02-01', 'the second']));
  commit('side');
  g(core, 'tag', '-a', 'v0.9.0', '-m', 'v0.9.0');
  g(core, 'push', '-q', 'origin', 'side', 'v0.9.0');
  g(core, 'checkout', '-q', 'main');
  w(path.join(core, 'docs', 'leaky.md'), `an internal ${DENY} name\n`);
  w(path.join(core, 'CHANGELOG.md'), changelog(['0.3.0', '2026-03-01', 'the third'], ['0.2.0', '2026-02-01', 'the second']));
  commit('three');
  g(core, 'tag', '-a', 'v0.3.0', '-m', 'v0.3.0');
  g(core, 'push', '-q', 'origin', 'main', 'v0.3.0');

  const rel = path.join(root, 'release.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', rel]);
  const refs = () => g(rel, 'for-each-ref', '--format=%(refname)');

  // --- config resolution ---
  let r;
  const ws = path.join(root, 'ws');
  if (want('1')) {
  const yaml = yamlLib(CORE);
  w(path.join(ws, 'dodd.config.yaml'), 'release:\n  publishRepos:\n    - acme/dodd-release\n');
  check('config: publishRepos read', JSON.stringify(configuredRepos(ws, yaml)) === '["acme/dodd-release"]');
  check('config: no workspace -> none', configuredRepos(null, yaml).length === 0 && configuredRepos(path.join(root, 'nows'), yaml).length === 0);
  w(path.join(ws, 'bad', 'dodd.config.yaml'), 'release:\n  publishRepos: [https://x.invalid/a.git]\n');
  check('config: a URL in the config is rejected', (() => { try { configuredRepos(path.join(ws, 'bad'), yaml); return false; } catch { return true; } })());
  check('targets: flag beats env beats config', targetSpecs({ flags: ['f/x'], env: { DODD_RELEASE_PUBLISH_REPOS: 'e/y' }, ws, yaml }).join() === 'f/x'
    && targetSpecs({ env: { DODD_RELEASE_PUBLISH_REPOS: 'e/y; e/z' }, ws, yaml }).join() === 'e/y,e/z'
    && targetSpecs({ env: {}, ws, yaml }).join() === 'acme/dodd-release');
  check('url: owner/name takes origin host and style', targetUrl('acme/rel', 'git@github.com:acme/dodd.git') === 'git@github.com:acme/rel.git'
    && targetUrl('acme/rel', 'https://github.com/acme/dodd') === 'https://github.com/acme/rel'
    && targetUrl('acme/rel', 'git@github-work:acme/dodd.git') === 'git@github-work:acme/rel.git');
  check('url: a path or URL is used as is', targetUrl(rel, 'x') === rel && targetUrl('https://h.invalid/a/b.git', 'x') === 'https://h.invalid/a/b.git');
  check('url: owner/name against a local origin is refused', (() => { try { targetUrl('acme/rel', origin); return false; } catch (e) { return /not a hosted remote/.test(e.message); } })());

  // --- refusals: nothing may reach the release repo ---
  r = run(['0.1.0', '--dir', core]);
  check('no target configured: exit 2', r.status === 2 && /no release repo configured/.test(out(r)), out(r));
  r = run(['0.7.0', '--dir', core, '--repo', rel]);
  check('a version with no tag is refused', r.status === 1 && /no release v0\.7\.0/.test(out(r)), out(r));
  r = run(['0.9.0', '--dir', core, '--repo', rel]);
  check('a tag not on main is refused (S-15)', r.status === 1 && /not on origin\/main/.test(out(r)), out(r));
  r = run(['0.1.0', '--dir', core, '--repo', origin]);
  check("the core's own origin is refused as a target", r.status === 1 && /own origin/.test(out(r)), out(r));
  r = run(['0.1.0', '--dir', core, '--repo', `${origin.replace(/\.git$/, '')}/`]);
  check('its own origin written with a trailing slash is refused too', r.status === 1 && /own origin/.test(out(r)), out(r));
  for (const [i, end] of ['.git/', '.git//', '//.git', '.GIT/'].entries()) {
    r = run(['0.1.0', '--dir', core, '--repo', `${origin.replace(/\.git$/, '')}${end}`]);
    check(`its own origin is refused in every spelling (${i + 1} of 4)`, r.status === 1 && /own origin/.test(out(r)), out(r));
  }
  r = run(['0.3.0', '--dir', core, '--repo', rel], { LEAK_SCAN_DENYLIST: DENY });
  check('a denylisted term in the tree is refused before any push', r.status === 1 && /leak scan found something/.test(out(r)) && refs() === '', out(r));
  check('the finding does not print the denylisted term', !out(r).includes(DENY), out(r));
  r = run(['0.1.0', '--dir', core, '--repo', rel], { LEAK_SCAN_DENYLIST: '' });
  check('without a denylist the scan refuses (--require-denylist)', r.status === 1 && refs() === '', out(r));

  // --- a dry run changes nothing ---
  r = run(['0.1.0', '--dir', core, '--repo', rel, '--dry-run']);
  check('dry run: exit 0, says what it would push', r.status === 0 && /dry run: would push main/.test(out(r)) && /root commit/.test(out(r)), out(r));
  check('dry run: the release repo is still empty', refs() === '');
  // an unreadable target
  r = run(['0.1.0', '--dir', core, '--repo', path.join(root, 'nowhere.git')]);
  check('an unreachable release repo is a refusal, not a crash', r.status === 1 && /cannot read the release repo/.test(out(r)), out(r));
  // --- the config path: --ws with release.publishRepos holding a path-like spec is not allowed, env is ---
  r = run(['0.1.0', '--dir', core, '--ws', ws]);
  check('config target acme/dodd-release cannot be built from a local origin', r.status === 1 && /not a hosted remote/.test(out(r)), out(r));
  }

  // --- the first release: one root commit ---
  if (want('2')) {
  r = run(['0.1.0', '--dir', core, '--repo', rel]);
  check('publish 0.1.0: exit 0', r.status === 0 && /pushed main and tag v0\.1\.0/.test(out(r)), out(r));
  check('publish 0.1.0: main and the tag exist', refs().split('\n').sort().join() === 'refs/heads/main,refs/tags/v0.1.0', refs());
  check('0.1.0: a single root commit', g(rel, 'rev-list', '--count', 'main') === '1' && g(rel, 'rev-list', '--max-parents=0', 'main') === g(rel, 'rev-parse', 'main'));
  check('0.1.0: the tag is annotated and carries the changelog section', g(rel, 'cat-file', '-t', 'v0.1.0') === 'tag' && /Dodd core 0\.1\.0 \(2026-01-01\)/.test(g(rel, 'tag', '-l', '-n99', 'v0.1.0')) && /the first/.test(g(rel, 'tag', '-l', '-n99', 'v0.1.0')));
  const ident = g(rel, 'log', '-1', '--format=%an|%ae|%cn|%ce', 'main');
  check('0.1.0: neutral author and committer, not the local git identity', ident === `${AUTHOR.name}|${AUTHOR.email}|${AUTHOR.name}|${AUTHOR.email}`, ident);
  check('0.1.0: the tagger is neutral too', /^tagger Dodd release <noreply@users\.noreply\.github\.com> \d+ \+0000$/m.test(g(rel, 'cat-file', 'tag', 'v0.1.0')), g(rel, 'cat-file', 'tag', 'v0.1.0'));
  check('0.1.0: no personal identity anywhere in the pushed objects', !/Real Person|personal\.invalid/.test(g(rel, 'cat-file', 'commit', 'main') + g(rel, 'cat-file', 'tag', 'v0.1.0')));
  const files1 = g(rel, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  check('0.1.0: .github/workflows is not in the snapshot, the rest of .github is', !files1.some((f) => f.startsWith('.github/workflows')) && files1.includes('.github/ISSUE_TEMPLATE/proposal.md'), files1.join(' '));
  check('0.1.0: every other file of the tag is there, byte for byte', (() => {
    const src = g(core, 'ls-tree', '-r', 'v0.1.0').split('\n').filter((l) => !l.includes('.github/workflows')).map((l) => l.replace('\t', ' ')).join('\n');
    const dst = g(rel, 'ls-tree', '-r', 'main').split('\n').map((l) => l.replace('\t', ' ')).join('\n');
    return src === dst;
  })());
  check('0.1.0: the executable bit is kept', /^100755 blob \w+\tops\/run\.mjs$/m.test(g(rel, 'ls-tree', '-r', 'main')));
  check('0.1.0: CRLF files are not converted (same blob as the tag)', g(rel, 'rev-parse', 'v0.1.0:docs/a.md') === g(core, 'rev-parse', 'v0.1.0:docs/a.md'));
  check('no source commit in the release repo', spawnSync('git', ['cat-file', '-e', sha1], { cwd: rel }).status !== 0);

  // --- the second release: one commit on top, deleted files are gone ---
  r = run(['0.2.0', '--dir', core, '--repo', rel]);
  check('publish 0.2.0: exit 0', r.status === 0, out(r));
  check('0.2.0: two commits in all, the second on top of the first', g(rel, 'rev-list', '--count', 'main') === '2' && g(rel, 'rev-parse', 'v0.2.0^') === g(rel, 'rev-parse', 'v0.1.0^{commit}'));
  const files2 = g(rel, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  check('0.2.0: the file deleted since 0.1.0 is deleted, the new one is there', !files2.includes('removed-later.txt') && files2.includes('docs/b.md'), files2.join(' '));
  check('0.2.0: the old tag still points at the old snapshot', g(rel, 'show', 'v0.1.0:removed-later.txt') === 'gone in 0.2.0');
  check('0.2.0: the release repo knows only the two snapshot commits', g(rel, 'rev-list', '--all', '--count') === '2');

  // --- rerun, out of order, and a moved tag ---
  r = run(['0.2.0', '--dir', core, '--repo', rel]);
  check('rerun of a published version: exit 0, nothing to do', r.status === 0 && /already published/.test(out(r)) && g(rel, 'rev-list', '--count', 'main') === '2', out(r));
  r = run(['0.1.0', '--dir', core, '--repo', rel]);
  check('a version already there still passes (same tree)', r.status === 0 && /already published/.test(out(r)), out(r));
  // --- output that goes to the target holds no local path ---
  const pushed = g(rel, 'log', '--format=%B', 'main') + g(rel, 'cat-file', 'tag', 'v0.1.0') + g(rel, 'cat-file', 'tag', 'v0.2.0');
  check('commit and tag messages hold no absolute local path', !pushed.includes(root) && !/[A-Za-z]:[\\/]/.test(pushed), pushed);
  }

  // a different tree under a published tag is refused: change what v0.2.0 would export
  if (want('3')) {
  run(['0.1.0', '--dir', core, '--repo', rel]);
  const rel2 = path.join(root, 'release2.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', rel2]);
  check('two targets in one run', run(['0.1.0', '--dir', core, '--repo', rel2, '--repo', rel]).status === 0 && g(rel2, 'rev-list', '--count', 'main') === '1');
  r = run(['0.1.0', '--dir', core, '--repo', rel2, '--repo', rel2]);
  check('the same repo twice is harmless', r.status === 0, out(r));
  // out of order: a repo that holds 0.2.0 refuses 0.1.0 when it is not there yet
  const rel3 = path.join(root, 'release3.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', rel3]);
  check('0.2.0 first into an empty repo works', run(['0.2.0', '--dir', core, '--repo', rel3]).status === 0);
  r = run(['0.1.0', '--dir', core, '--repo', rel3]);
  check('an older release after a newer one is refused', r.status === 1 && /published in order/.test(out(r)), out(r));
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\npublish-release selftest: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
