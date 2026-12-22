#!/usr/bin/env node
// Selftest of verifyRelease (lib/pack-provenance.mjs), contract tests P1-P6 and every step's code, against
// local bare origins: the two-module fixture pack released as v1.0.0, installed as a clone whose origin URL
// names a GitHub repository. No network; ssh is replaced where an alias is resolved.
//   node ops/scripts/pack-provenance.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultExec, parseOriginUrl, trustedOrigin, verifyRelease } from './lib/pack-provenance.mjs';
import { git, installRelease, makeOrigin, release } from './fixtures/pack-release-fixture.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  cond ? passed++ : failed++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `\n     ${detail}` : ''}`);
};
const FIXTURE = fileURLToPath(new URL('./fixtures/two-module-pack/', import.meta.url));
const AT = '@'; // credentials in URLs are built here so the source holds no address-like text
const URL_OK = 'https://github.com/dodd-zone/dodd-pack-fx-two.git';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-provenance-'));
const verify = (dir, extra = {}) => verifyRelease({ dir, id: 'fx-two', version: '1.0.0', ...extra });
const codeOf = (r) => (r.ok ? 'ok' : r.code);
let n = 0;
let templateClone = null;
const fresh = (opts = {}) => {
  const dest = path.join(base, 'packages', `fx-two-${++n}`);
  if (opts.autocrlf || (opts.version && opts.version !== '1.0.0')) {
    return installRelease(origin.bare, dest, { url: URL_OK, ...opts });
  }
  if (!templateClone) {
    templateClone = installRelease(origin.bare, path.join(base, 'packages', `_template-fx-two-${++n}`), { url: URL_OK });
  }
  fs.cpSync(templateClone, dest, { recursive: true });
  if (opts.url && opts.url !== URL_OK) git(dest, 'remote', 'set-url', 'origin', opts.url);
  return dest;
};

const origin = makeOrigin(base, 'dodd-pack-fx-two', FIXTURE);

try {
  // ------------------------------------------------------------------ a release verifies
  {
    const dir = fresh();
    const r = verify(dir);
    check('a clean checkout at its tag with a dodd-zone origin is a release', r.ok && r.source === 'dodd-zone' && r.repo === 'dodd-pack-fx-two' && r.commit === origin.commit, JSON.stringify(r));
    fs.mkdirSync(path.join(dir, 'node_modules', 'dep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
    check('the root node_modules/ folder the install step makes is allowed', verify(dir).ok, JSON.stringify(verify(dir)));
    for (const url of ['git@github.com:dodd-zone/dodd-pack-fx-two.git', 'ssh://git@github.com/dodd-zone/dodd-pack-fx-two', 'https://github.com/Dodd-Zone/dodd-pack-fx-two']) {
      git(dir, 'remote', 'set-url', 'origin', url);
      check(`origin form ${url.split(':')[0]} with any owner case is trusted`, verify(dir).ok, JSON.stringify(verify(dir)));
    }
  }

  // ------------------------------------------------------------------ P1 a fork or another owner
  {
    const dir = fresh({ url: 'https://github.com/someone-else/dodd-pack-fx-two.git' });
    const r = verify(dir);
    check('P1 a fork with the same tag is untrusted-origin', codeOf(r) === 'untrusted-origin' && r.message.includes('someone-else'), JSON.stringify(r));
    git(dir, 'remote', 'set-url', 'origin', 'https://gitlab.com/dodd-zone/dodd-pack-fx-two.git');
    check('P1 the right owner on another host is untrusted-origin', codeOf(verify(dir)) === 'untrusted-origin');
    git(dir, 'remote', 'set-url', 'origin', 'https://github.com/test-org/dodd-pack-fx-two.git');
    const table = { 'test-org': { kind: 'github', host: 'github.com', owner: 'test-org' } };
    const t = verify(dir, { sources: table });
    check('P1 a test passes its own trusted-source table', t.ok && t.source === 'test-org', JSON.stringify(t));
    check('P1 the default table does not trust it', codeOf(verify(dir)) === 'untrusted-origin');
    const one = (repo) => ({ community: { kind: 'github', host: 'github.com', owner: 'someone-else', repo } });
    const url = 'https://github.com/someone-else/dodd-pack-fx-two.git';
    check('P1 a source with a repo trusts that repository, in any letter case', trustedOrigin(url, { sources: one('Dodd-Pack-FX-Two') }).source === 'community');
    const next = trustedOrigin(url, { sources: one('dodd-pack-fx') });
    check('P1 and no other repository of its owner', !next.ok && next.where === 'github.com/someone-else/dodd-pack-fx-two', JSON.stringify(next));
    check('P1 nor a repository of the same name elsewhere', !trustedOrigin('https://github.com/dodd-zone/dodd-pack-fx-two', { sources: one('dodd-pack-fx-two') }).ok);
  }

  // ------------------------------------------------------------------ P2 SSH aliases
  {
    const dir = fresh({ url: 'gh-work:dodd-zone/dodd-pack-fx-two.git' });
    const sshSays = (hostname) => (file, args, opts) => (file === 'ssh' ? (hostname === null ? (() => { throw new Error('ssh: not found'); })() : `user git\nhostname ${hostname}\nport 22\n`) : defaultExec(file, args, opts));
    check('P2 a dotless alias that ssh -G resolves to github.com counts', verify(dir, { exec: sshSays('github.com') }).ok);
    const other = verify(dir, { exec: sshSays('example.com') });
    check('P2 an alias resolving elsewhere is untrusted-origin', codeOf(other) === 'untrusted-origin' && other.message.includes('example.com'), JSON.stringify(other));
    check('P2 an alias when ssh cannot be run is untrusted-origin', codeOf(verify(dir, { exec: sshSays(null) })) === 'untrusted-origin');
    git(dir, 'remote', 'set-url', 'origin', 'ssh://git@gh-work/dodd-zone/dodd-pack-fx-two.git');
    check('P2 the ssh:// form resolves its alias too', verify(dir, { exec: sshSays('github.com') }).ok);
    let asked = false;
    const spy = (file, args, opts) => { if (file === 'ssh') asked = true; return defaultExec(file, args, opts); };
    git(dir, 'remote', 'set-url', 'origin', 'https://gh-work/dodd-zone/dodd-pack-fx-two.git');
    check('P2 an https URL is never resolved as an SSH alias', codeOf(verify(dir, { exec: spy })) === 'untrusted-origin' && !asked);
  }

  // ------------------------------------------------------------------ P3 a tag not on main
  {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'side.txt'), 'side\n');
    git(dir, 'add', 'side.txt');
    git(dir, 'commit', '--quiet', '-m', 'side');
    git(dir, 'tag', 'v1.0.1');
    const r = verifyRelease({ dir, id: 'fx-two', version: '1.0.1' });
    check('P3 a tag that is not on origin main is tag-not-on-main', codeOf(r) === 'tag-not-on-main', JSON.stringify(r));
    const dir2 = fresh();
    git(dir2, 'update-ref', '-d', 'refs/remotes/origin/main');
    const r2 = verify(dir2);
    check('P3 with origin main not fetched nothing is a release', codeOf(r2) === 'tag-not-on-main' && r2.message.includes('fetched'), JSON.stringify(r2));
  }

  // ------------------------------------------------------------------ P4 the folder differs from the tag
  {
    const dir = fresh();
    const job = path.join(dir, 'modules/fx-alpha/jobs/alpha-digest/run.mjs');
    fs.appendFileSync(job, '// edited\n');
    check('P4 an edited tracked file is tree-dirty', codeOf(verify(dir)) === 'tree-dirty');
    git(dir, 'checkout', '--quiet', '--', '.');
    fs.writeFileSync(path.join(dir, 'modules/fx-alpha/extra.mjs'), 'export {};\n');
    const extra = verify(dir);
    check('P4 an added file is tree-dirty and named', codeOf(extra) === 'tree-dirty' && extra.message.includes('modules/fx-alpha/extra.mjs'), JSON.stringify(extra));
    fs.rmSync(path.join(dir, 'modules/fx-alpha/extra.mjs'));
    fs.rmSync(job);
    check('P4 a removed file is tree-dirty', codeOf(verify(dir)) === 'tree-dirty');
    const crlf = fresh({ autocrlf: true });
    const bytes = fs.readFileSync(path.join(crlf, 'dodd.pack.yaml'), 'utf8');
    check('P4 (setup) an autocrlf checkout has CRLF bytes and a clean git status', bytes.includes('\r\n') && git(crlf, '-c', 'core.autocrlf=true', 'status', '--porcelain') === '');
    const r = verify(crlf, { exec: (file, args, opts) => defaultExec(file, file === 'git' ? ['-c', 'core.autocrlf=true', ...args] : args, opts) });
    check('P4 a CRLF checkout is tree-dirty although git status is clean', codeOf(r) === 'tree-dirty' && /line endings/.test(r.message), JSON.stringify(r));
  }

  // ------------------------------------------------------------------ P4 ignored and staged files
  {
    const o = makeOrigin(base, 'ignoring-pack', FIXTURE, { edit: (src) => fs.writeFileSync(path.join(src, '.gitignore'), '*.local.mjs\nnode_modules/\nbuild/\n') });
    const dir = installRelease(o.bare, path.join(base, 'packages', 'ignoring-pack'), { url: 'https://github.com/dodd-zone/ignoring-pack' });
    fs.mkdirSync(path.join(dir, 'node_modules', 'dep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
    check('P4 (setup) a release whose .gitignore covers node_modules/ verifies with it installed', verify(dir).ok, JSON.stringify(verify(dir)));
    fs.writeFileSync(path.join(dir, 'modules/fx-alpha/jobs/alpha-digest/evil.local.mjs'), 'export {};\n');
    const r = verify(dir);
    check('P4 a gitignored file added inside a job folder is tree-dirty and named', codeOf(r) === 'tree-dirty' && r.message.includes('evil.local.mjs'), JSON.stringify(r));
    fs.rmSync(path.join(dir, 'modules/fx-alpha/jobs/alpha-digest/evil.local.mjs'));
    fs.mkdirSync(path.join(dir, 'build'));
    fs.writeFileSync(path.join(dir, 'build', 'out.js'), 'x\n');
    check('P4 an ignored folder other than the root node_modules/ is tree-dirty', codeOf(verify(dir)) === 'tree-dirty');
    fs.rmSync(path.join(dir, 'build'), { recursive: true });
    const staged = fresh();
    fs.writeFileSync(path.join(staged, 'added.mjs'), 'export {};\n');
    git(staged, 'add', 'added.mjs');
    const st = verify(staged);
    check('P4 a file staged in the index but not in the tag is tree-dirty', codeOf(st) === 'tree-dirty' && st.message.includes('added.mjs'), JSON.stringify(st));
  }

  // ------------------------------------------------------------------ verifying writes nothing and runs nothing from the folder's config
  {
    const dir = fresh();
    const marker = path.join(base, 'ran-from-pack-config');
    const script = path.join(base, 'mark.cjs');
    fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(marker)}, 'ran\\n');\n`);
    const cmd = `"${process.execPath.replace(/\\/g, '/')}" "${script.replace(/\\/g, '/')}"`;
    git(dir, 'config', 'core.fsmonitor', cmd);
    git(dir, 'config', 'filter.evil.clean', cmd);
    fs.writeFileSync(path.join(dir, '.git', 'info', 'attributes'), '* filter=evil\n');
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(dir, 'dodd.pack.yaml'), later, later); // the index's stat data is now stale
    const index = path.join(dir, '.git', 'index');
    const before = [fs.readFileSync(index).toString('hex'), fs.statSync(index).mtimeMs];
    const r = verify(dir);
    const after = [fs.readFileSync(index).toString('hex'), fs.statSync(index).mtimeMs];
    check('verifying a checkout with stale stat data does not rewrite its index', r.ok && before[0] === after[0] && before[1] === after[1], JSON.stringify(r));
    check("verifying never runs the folder's core.fsmonitor or clean filter", !fs.existsSync(marker));
  }

  // ------------------------------------------------------------------ P5 a moved tag
  {
    const dir = fresh();
    const before = verify(dir);
    // Re-tag v1.0.0 on a later commit of main, as a force-pushed tag would.
    const moved = release(origin.src, '1.0.9', (src) => fs.writeFileSync(path.join(src, 'NOTES.md'), 'later\n'));
    templateClone = null; // origin.bare's main has moved past v1.0.0
    git(dir, 'fetch', '--quiet', origin.bare, '+refs/heads/main:refs/remotes/origin/main'); // the local bare, never the URL
    git(dir, 'tag', '-f', 'v1.0.0', moved);
    git(dir, 'checkout', '--quiet', 'v1.0.0');
    const after = verify(dir);
    check('P5 after the tag moved, the release commit differs from the pinned one', before.ok && after.ok && before.commit !== after.commit && after.commit === moved, `${JSON.stringify(before)} ${JSON.stringify(after)}`);
  }

  // ------------------------------------------------------------------ P6 credentials in the origin URL
  {
    const dir = fresh({ url: `https://someone:s3cr3t-token${AT}github.com/someone-else/dodd-pack-fx-two.git` });
    const r = verify(dir);
    check('P6 an untrusted URL with credentials is reported without them', codeOf(r) === 'untrusted-origin' && !JSON.stringify(r).includes('s3cr3t') && !JSON.stringify(r).includes('someone:'), JSON.stringify(r));
    git(dir, 'remote', 'set-url', 'origin', `https://x-access-token:s3cr3t-token${AT}github.com/dodd-zone/dodd-pack-fx-two.git`);
    const ok = verify(dir);
    check('P6 a trusted URL with credentials verifies and returns no URL', ok.ok && !JSON.stringify(ok).includes('s3cr3t'), JSON.stringify(ok));
    const t = trustedOrigin(`https://u:p4ss${AT}github.com/evil/x.git`);
    check('P6 trustedOrigin drops user info from what it returns', !JSON.stringify(t).includes('p4ss') && t.where === 'github.com/evil/x');
    check('P6 an unparseable URL is not echoed', !JSON.stringify(trustedOrigin(`https://p4ss${AT}host.example/a`)).includes('p4ss'));
  }

  // ------------------------------------------------------------------ the other steps
  {
    const plain = path.join(base, 'plain-copy');
    fs.cpSync(FIXTURE, plain, { recursive: true });
    check('step 1 a folder that is not a checkout is not-a-checkout', codeOf(verify(plain)) === 'not-a-checkout');
    const dir = fresh();
    check('step 1 a folder inside a checkout is not-a-checkout', codeOf(verifyRelease({ dir: path.join(dir, 'modules'), id: 'fx-two', version: '1.0.0' })) === 'not-a-checkout');
    git(dir, 'remote', 'remove', 'origin');
    check('step 2 a checkout without origin is no-origin', codeOf(verify(dir)) === 'no-origin');
    check('step 3 a version without its tag is tag-missing', codeOf(verifyRelease({ dir: fresh(), id: 'fx-two', version: '9.9.9' })) === 'tag-missing');
    const ahead = fresh();
    git(ahead, 'checkout', '--quiet', 'main');
    check('step 5 a checkout past its tag is head-not-at-tag', codeOf(verify(ahead)) === 'head-not-at-tag');
    const wrongId = verifyRelease({ dir: fresh(), id: 'fx-other', version: '1.0.0' });
    check('step 7 a manifest with another id is manifest-mismatch', codeOf(wrongId) === 'manifest-mismatch' && wrongId.message.includes("'fx-two'"));
    check('step 7 a version that is not x.y.z is refused', codeOf(verifyRelease({ dir: fresh(), id: 'fx-two', version: '1.0' })) === 'manifest-mismatch');

    // Releases whose manifest or package.json is wrong at the tag.
    const bad = (name, version, edit) => {
      const o = makeOrigin(base, name, FIXTURE, { version, edit });
      return verifyRelease({ dir: installRelease(o.bare, path.join(base, 'packages', name), { version, url: `https://github.com/dodd-zone/${name}` }), id: 'fx-two', version });
    };
    const pkg = bad('pkg-mismatch', '1.0.0', (src) => fs.writeFileSync(path.join(src, 'package.json'), '{ "name": "fx-two", "version": "0.9.0" }\n'));
    check('step 7 package.json with another version is manifest-mismatch', codeOf(pkg) === 'manifest-mismatch' && pkg.message.includes('package.json'), JSON.stringify(pkg));
    const ver = bad('ver-mismatch', '1.1.0', () => {});
    check('step 7 a tag whose manifest says another version is manifest-mismatch', codeOf(ver) === 'manifest-mismatch' && ver.message.includes('1.0.0'), JSON.stringify(ver));
    const art = bad('artifact-key', '1.0.0', (src) => fs.appendFileSync(path.join(src, 'dodd.pack.yaml'), `artifact: { algorithm: sha256, digest: ${'0'.repeat(64)}, bytes: 1 }\n`));
    check('step 7 a manifest with an artifact key is manifest-mismatch', codeOf(art) === 'manifest-mismatch' && art.message.includes('artifact'), JSON.stringify(art));
    const nopkg = bad('no-package-json', '1.0.0', (src) => fs.rmSync(path.join(src, 'package.json')));
    check('step 7 a release without package.json is manifest-mismatch', codeOf(nopkg) === 'manifest-mismatch');
  }

  // ------------------------------------------------------------------ a worktree of a bare store (the versions layout)
  {
    const store = path.join(base, 'versions', 'dodd-pack-fx-two.git');
    git(base, 'clone', '--quiet', '--bare', origin.bare, store);
    git(store, 'fetch', '--quiet', origin.bare, '+refs/heads/main:refs/dodd/release-check/main');
    git(store, 'remote', 'set-url', 'origin', URL_OK);
    const wt = path.join(base, 'versions', 'dodd-pack-fx-two@1.0.0');
    git(store, 'worktree', 'add', '--quiet', '--detach', wt, 'v1.0.0');
    const r = verify(wt);
    check('a detached worktree of a bare store at the tag is a release', r.ok && r.commit === origin.commit, JSON.stringify(r));

    // The updater's preflight reads a planned copy: the tag's files written through a scratch index, no checkout.
    const slot = path.join(base, 'planned');
    const copy = path.join(slot, 'dodd-pack-fx-two@1.0.0');
    fs.mkdirSync(copy, { recursive: true });
    const indexFile = path.join(slot, 'index');
    const env = { ...process.env, GIT_INDEX_FILE: indexFile };
    defaultExec('git', ['--git-dir', store, '--work-tree', copy, 'read-tree', origin.commit], { env });
    defaultExec('git', ['--git-dir', store, '--work-tree', copy, 'checkout-index', '--all', `--prefix=${copy.split(path.sep).join('/')}/`], { env });
    const planned = { gitDir: store, indexFile, revision: origin.commit };
    const p = verify(copy, { planned });
    check('a planned copy of the tag, read through its scratch index, is a release', p.ok && p.commit === origin.commit && p.repo === 'dodd-pack-fx-two', JSON.stringify(p));
    check('a planned copy without `planned` is not a checkout', codeOf(verify(copy)) === 'not-a-checkout');
    check('a planned copy of another revision is head-not-at-tag', codeOf(verify(copy, { planned: { ...planned, revision: '0'.repeat(40) } })) === 'head-not-at-tag');
    fs.appendFileSync(path.join(copy, 'dodd.pack.yaml'), '# edited\n');
    check('a planned copy whose bytes differ from the tag is tree-dirty', codeOf(verify(copy, { planned })) === 'tree-dirty');
  }

  // ------------------------------------------------------------------ URL parsing
  {
    const p = (u) => JSON.stringify(parseOriginUrl(u));
    check('parse: https with .git and a trailing slash', p('https://github.com/o/r.git/') === JSON.stringify({ scheme: 'https', host: 'github.com', owner: 'o', repo: 'r' }));
    check('parse: scp form without user', parseOriginUrl('github.com:o/r')?.repo === 'r');
    check('parse: an owner with an underscore, as in an account that a company manages', parseOriginUrl('https://github.com/octo_acme/r')?.owner === 'octo_acme' && parseOriginUrl('https://github.com/_octo/r') === null);
    check('parse: a host starting with - is refused (it would read as an ssh option)', parseOriginUrl('-oProxyCommand=x:dodd-zone/r') === null && parseOriginUrl('git@-x:dodd-zone/r') === null);
    check('parse: a port, a deeper path or a query is refused', [
      'https://github.com:443/o/r', 'https://github.com/o/r/extra', 'https://github.com/o/r?x=1', 'file:///tmp/r.git', '/tmp/r.git', 'C:/tmp/r.git',
    ].every((u) => parseOriginUrl(u) === null));
  }
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
