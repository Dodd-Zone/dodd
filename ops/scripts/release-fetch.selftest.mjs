#!/usr/bin/env node
// Self-test for lib/release-fetch.mjs and fetch-release.mjs. No network: two local HTTP
// servers on ephemeral ports stand in for api.github.com and github.com (downloads
// redirect to a third path, as GitHub's do). Fixture artifacts are built with
// assembleArtifact. Covers a good release, wrong digests, a tag off main, missing assets,
// the wrong platform, a truncated download and resume, an offline folder, the rate-limit
// message, an oversized gzip, the attestation policy, and a run twice for the same receipt.
//
//   node ops/scripts/release-fetch.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CORE_REPO, MANIFEST_FILE, assembleArtifact, manifestJson, removeTree, writeTarGz } from './lib/release-artifact.mjs';
import {
  FETCH_LIMITS, RECEIPT_NAME, RELEASE_WORKFLOW, TRUSTED_OWNER, assetNames, attestationArgs, fetchRelease, ghAttest, parseSums, resolveToken,
} from './lib/release-fetch.mjs';
import { parseArgs } from './fetch-release.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  }
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
/** true when `fn` throws a FetchError with `code` and a message matching `re`; else prints what happened (before the FAIL line) and returns false. */
async function rejects(fn, code, re = /./) {
  try {
    await fn();
    console.log('     (resolved instead of throwing)');
    return false;
  } catch (e) {
    if (e.code === code && re.test(e.message)) return true;
    console.log(`     (threw ${e.code}: ${e.message})`);
    return false;
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-fetch-selftest-'));
const REPO = CORE_REPO;
const NAME = 'dodd-core';
const COMMIT = 'c0ffee'.padEnd(40, '0');
const TAGSHA = 'beef'.padEnd(40, '1');

// ------------------------------------------------------------------ fixture artifacts

async function buildArtifact(platform, arch, label) {
  const root = path.join(tmp, `tree-${label}`);
  const files = { 'package.json': '{"name":"fixture","version":"9.8.7"}\n', 'ops/run.mjs': 'console.log(1)\n', 'docs/café.md': 'x\n', 'big.bin': crypto.randomBytes(300_000) };
  for (const [p, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), c);
  }
  const release = { kind: 'core', name: NAME, repo: REPO, version: '9.8.7', commit: COMMIT, sourceDateEpoch: 1_700_000_000, platform, arch, node: { version: 'v24.0.0', abi: '137' } };
  const res = await assembleArtifact({ root, outDir: path.join(tmp, `out-${label}`), release });
  return { tarball: fs.readFileSync(res.tarball), manifest: fs.readFileSync(res.manifestFile), names: assetNames({ name: NAME, version: '9.8.7', platform, arch }), m: res.manifest };
}
const A = await buildArtifact('linux', 'x64', 'linux');
const D = await buildArtifact('darwin', 'arm64', 'darwin');
const sumsOf = (pairs) => Buffer.from(pairs.map(([n, b]) => `${sha(b)}  ${n}\n`).join(''));
const goodAssets = () => new Map([
  [A.names.tarball, A.tarball], [A.names.manifest, A.manifest], ['SHA256SUMS', sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, A.manifest]])],
]);

// ------------------------------------------------------------------ fixture servers

let S;
const log = [];
function reset(over = {}) {
  S = { tag: 'v9.8.7', compare: 'behind', assets: goodAssets(), digests: {}, api: null, faults: {}, ...over };
  log.length = 0;
}
const json = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const api = http.createServer((req, res) => {
  log.push({ to: 'api', url: req.url, auth: req.headers.authorization ?? null });
  if (S.api) return S.api(req, res);
  const base = `/repos/${REPO}`;
  const u = req.url;
  if (u === `${base}/releases/latest` || u === `${base}/releases/tags/${S.tag}`) {
    return json(res, 200, {
      tag_name: S.tag, draft: false, prerelease: false,
      assets: [...S.assets].map(([name, buf]) => ({
        name, size: buf.length, state: 'uploaded', digest: S.digests[name] ?? `sha256:${sha(buf)}`,
        browser_download_url: `${WEB}/${REPO}/releases/download/${S.tag}/${encodeURIComponent(name)}`,
      })),
    });
  }
  if (u === `${base}/git/ref/tags/${S.tag}`) return json(res, 200, { ref: `refs/tags/${S.tag}`, object: { type: 'tag', sha: TAGSHA } });
  if (u === `${base}/git/tags/${TAGSHA}`) return json(res, 200, { tag: S.tag, object: { type: 'commit', sha: COMMIT } });
  if (u === `${base}/compare/main...${COMMIT}?per_page=1`) return json(res, 200, { status: S.compare, merge_base_commit: { sha: S.compare === 'ahead' ? 'f'.repeat(40) : COMMIT } });
  json(res, 404, { message: 'Not Found' });
});
const web = http.createServer((req, res) => {
  const range = req.headers.range ?? null;
  log.push({ to: 'web', url: req.url, auth: req.headers.authorization ?? null, range });
  const dl = `/${REPO}/releases/download/${S.tag}/`;
  if (req.url.startsWith(dl)) {
    res.writeHead(302, { location: `/objects/${req.url.slice(dl.length)}` });
    return res.end();
  }
  const name = decodeURIComponent(req.url.replace(/^\/objects\//, ''));
  const buf = S.assets.get(name);
  if (!buf) return json(res, 404, {});
  const f = S.faults[name] ?? {};
  if (f.stall) return; // never answers
  const m = /^bytes=(\d+)-$/.exec(range ?? '');
  const start = m && !f.ignoreRange ? Number(m[1]) : 0;
  const body = (f.serve ?? buf).subarray(start);
  res.writeHead(start ? 206 : 200, { 'content-length': body.length, ...(start ? { 'content-range': `bytes ${start}-${buf.length - 1}/${buf.length}` } : {}) });
  if (f.cutAt && !f.cut) {
    f.cut = true;
    res.write(body.subarray(0, f.cutAt), () => res.destroy());
    return;
  }
  res.end(body);
});
await Promise.all([api, web].map((s) => new Promise((ok) => s.listen(0, '127.0.0.1', ok))));
const API = `http://127.0.0.1:${api.address().port}`;
const WEB = `http://127.0.0.1:${web.address().port}`;

let attestCalls = [];
const attestOk = async (a) => {
  attestCalls.push(a);
  return { result: 'verified' };
};
let cacheN = 0;
const freshCache = () => path.join(tmp, `cache ${++cacheN} é`); // a space and a non-ASCII letter in the path
const NOW = () => new Date('2026-12-16T00:00:00Z');
const opts = (over = {}) => ({ repo: REPO, name: NAME, platform: 'linux', arch: 'x64', cacheDir: freshCache(), token: 'test-token', attest: attestOk, api: API, web: WEB, now: NOW, idleMs: 2000, ...over });
const downloads = (name) => log.filter((l) => l.to === 'web' && l.url === `/objects/${encodeURIComponent(name)}`);

try {
  // ---------------------------------------------------------------- pure helpers
  {
    // Read as text: pack-host.mjs needs the yaml package, and this test runs without an install.
    const host = fs.readFileSync(path.join(HERE, '..', '..', 'packages', 'core-lib', 'src', 'pack-host.mjs'), 'utf8');
    check('trusted owner matches the pack host', host.includes(`"dodd-zone": Object.freeze({ kind: "github", host: "github.com", owner: "${TRUSTED_OWNER}" })`));
    const s = parseSums(`${'a'.repeat(64)}  x.tar.gz\r\n${'B'.repeat(64)} *y.json\n\n`);
    check('sums: both formats', s.get('x.tar.gz') === 'a'.repeat(64) && s.get('y.json') === 'b'.repeat(64));
    check('sums: malformed line', await rejects(() => parseSums('abc  x\n'), 'sums'));
    check('sums: two digests for one name', await rejects(() => parseSums(`${'a'.repeat(64)}  x\n${'c'.repeat(64)}  x\n`), 'sums'));
    check('sums: a path is refused', await rejects(() => parseSums(`${'a'.repeat(64)}  ../x\n`), 'sums'));
    const args = attestationArgs({ file: 'f.tar.gz', repo: REPO, tag: 'v9.8.7' });
    check('attestation args', args.join(' ').includes(`--signer-workflow ${REPO}/${RELEASE_WORKFLOW}`) && args.includes('refs/tags/v9.8.7') && args.includes('--deny-self-hosted-runners'), args);
    check('no gh: not-checked', ghAttest({ file: 'x', repo: REPO, tag: 'v1.0.0', token: 't', gh: path.join(tmp, 'no-such-gh') }).result === 'not-checked');
    check('token from env, gh not asked', resolveToken({ env: { GH_TOKEN: ' t1 ' }, gh: null }) === 't1' && resolveToken({ env: {}, gh: null }) === null);
    check('names', eqNames(assetNames({ name: NAME, version: '1.2.3', platform: 'win32', arch: 'x64' })));
    const o = parseArgs(['--org', path.join(tmp, 'org'), '--platform', 'win32-x64', '--tag', 'v1.2.3']);
    check('cli args: --org gives versions/cache', o.cache === path.join(tmp, 'org', 'versions', 'cache') && o.platform === 'win32' && o.arch === 'x64');
    check('cli args: --org or --cache required', await rejects(() => parseArgs(['--tag', 'v1.2.3']), 'usage'));
  }

  // ---------------------------------------------------------------- good release
  {
    reset();
    attestCalls = [];
    const o = opts();
    const r = await fetchRelease(o);
    const rc = r.receipt;
    check('good: receipt', rc.tag === 'v9.8.7' && rc.commit === COMMIT && rc.onMain === 'verified' && rc.source === 'github'
      && rc.attestation.result === 'verified' && rc.attestation.policy === 'advisory' && rc.assets.tarball.sha256 === sha(A.tarball)
      && rc.assets.manifest.sha256 === sha(A.manifest) && rc.verifiedAt === '2026-12-16T00:00:00.000Z', rc);
    check('good: receipt on disk', JSON.stringify(JSON.parse(fs.readFileSync(path.join(r.dir, RECEIPT_NAME), 'utf8'))) === JSON.stringify(rc));
    check('good: entries are the manifest plus itself', r.entries.length === A.m.files.length + 1 && r.entries.some((e) => e.path === MANIFEST_FILE));
    check('good: cache folder', path.basename(r.dir) === 'dodd-core-9.8.7-linux-x64' && fs.readdirSync(r.dir).sort().join(',') === [A.names.manifest, A.names.tarball, RECEIPT_NAME, 'SHA256SUMS'].sort().join(','), fs.readdirSync(r.dir));
    check('good: attestation asked for the cached tarball and tag', attestCalls.length === 1 && attestCalls[0].file === r.tarball && attestCalls[0].tag === 'v9.8.7');
    check('good: token sent to the API only', log.filter((l) => l.to === 'api').every((l) => l.auth === 'Bearer test-token') && log.filter((l) => l.to === 'web').every((l) => !l.auth));
    check('good: download went through the redirect', downloads(A.names.tarball).length === 1);
    // Again into the same cache: the tarball is reused, not downloaded.
    log.length = 0;
    const again = await fetchRelease({ ...o });
    check('good: second run reuses the cached tarball', downloads(A.names.tarball).length === 0 && again.receipt.assets.tarball.sha256 === rc.assets.tarball.sha256);
    // Run twice into fresh caches: the same receipt bytes.
    const r2 = await fetchRelease(opts());
    check('good: deterministic receipt', fs.readFileSync(path.join(r.dir, RECEIPT_NAME), 'utf8') === fs.readFileSync(path.join(r2.dir, RECEIPT_NAME), 'utf8'));
    const latest = await fetchRelease(opts({ tag: 'v9.8.7' }));
    check('good: an explicit tag', latest.receipt.tag === 'v9.8.7');
  }

  // ---------------------------------------------------------------- wrong digest
  {
    reset();
    const bad = Buffer.from(A.tarball);
    bad[bad.length - 40] ^= 1;
    S.assets.set(A.names.tarball, bad);
    S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, A.manifest]])); // sums of the real one
    attestCalls = [];
    const o = opts();
    check('digest: tarball refused', await rejects(() => fetchRelease(o), 'digest', /SHA256SUMS says/));
    const dir = path.join(o.cacheDir, 'dodd-core-9.8.7-linux-x64');
    check('digest: nothing kept or read', !fs.existsSync(path.join(dir, A.names.tarball)) && !fs.existsSync(path.join(dir, `${A.names.tarball}.part`))
      && !fs.existsSync(path.join(dir, RECEIPT_NAME)) && attestCalls.length === 0, fs.readdirSync(dir));
    check('digest: one download only (no resume to retry)', downloads(A.names.tarball).length === 1);

    reset();
    S.assets.set(A.names.manifest, Buffer.concat([A.manifest, Buffer.from(' ')]));
    check('digest: manifest asset refused', await rejects(() => fetchRelease(opts()), 'digest'));
    check('digest: tarball not downloaded after a bad manifest', downloads(A.names.tarball).length === 0);

    reset({ digests: { [A.names.tarball]: `sha256:${'0'.repeat(64)}` } });
    check('digest: the Releases API digest must agree', await rejects(() => fetchRelease(opts()), 'digest', /Releases API/));

    reset();
    S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, A.tarball]]));
    check('sums: no line for the manifest', await rejects(() => fetchRelease(opts()), 'sums', /no line/));
  }

  // ---------------------------------------------------------------- tag off main
  for (const status of ['ahead', 'diverged']) {
    reset({ compare: status });
    check(`off main (${status})`, await rejects(() => fetchRelease(opts()), 'off-main', /not on .* main/));
    check(`off main (${status}): nothing downloaded`, !log.some((l) => l.to === 'web'));
  }
  reset({ compare: 'identical' });
  check('identical to main is on main', (await fetchRelease(opts())).receipt.onMain === 'verified');

  // ---------------------------------------------------------------- missing asset, wrong platform
  {
    reset();
    S.assets.delete(A.names.tarball);
    check('missing: tarball', await rejects(() => fetchRelease(opts()), 'no-asset'));
    reset();
    S.assets.delete(A.names.manifest);
    check('missing: manifest asset', await rejects(() => fetchRelease(opts()), 'no-asset'));
    reset();
    S.assets.delete('SHA256SUMS');
    check('missing: SHA256SUMS', await rejects(() => fetchRelease(opts()), 'sums'));
    reset();
    S.assets.delete('SHA256SUMS');
    S.assets.set(`${A.names.tarball}.sha256`, sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, A.manifest]]));
    check('sums: the per-tarball .sha256 is accepted', (await fetchRelease(opts())).receipt.assets.sums.name === `${A.names.tarball}.sha256`);
    reset({ api: (req, res) => json(res, 404, { message: 'Not Found' }) });
    check('missing: no release', await rejects(() => fetchRelease(opts()), 'not-found'));

    reset();
    check('platform: no asset for win32-x64 names what there is', await rejects(() => fetchRelease(opts({ platform: 'win32', arch: 'x64' })), 'no-asset', /it has: 9\.8\.7-linux-x64/));
    // The linux asset names carry the darwin build's manifest: refused before the tarball downloads.
    reset();
    S.assets.set(A.names.manifest, D.manifest);
    S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, D.manifest]]));
    check('platform: a manifest for another platform', await rejects(() => fetchRelease(opts()), 'manifest', /platform "darwin"/));
    check('platform: tarball not downloaded', downloads(A.names.tarball).length === 0);
  }

  // ---------------------------------------------------------------- inner manifest
  {
    reset();
    const edited = Buffer.from(manifestJson({ ...JSON.parse(A.manifest), extra: 1 }));
    S.assets.set(A.names.manifest, edited);
    S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, edited]]));
    check('inner: the manifest asset must equal the copy in the tarball', await rejects(() => fetchRelease(opts()), 'manifest', /inside/));

    // A self-consistent tarball and manifest whose file lists differ: one more, or one fewer, file listed than packed.
    const repack = async (files, label) => {
      const m = { ...A.m, files, totals: { files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) } };
      const mj = Buffer.from(manifestJson(m));
      const root = path.join(tmp, 'tree-linux');
      fs.writeFileSync(path.join(root, MANIFEST_FILE), mj);
      const out = path.join(tmp, `repack-${label}.tar.gz`);
      await writeTarGz(root, [...A.m.files, { path: MANIFEST_FILE, mode: '0644', size: mj.length, sha256: sha(mj) }], out, { mtime: 0 });
      reset();
      const tb = fs.readFileSync(out);
      S.assets.set(A.names.tarball, tb);
      S.assets.set(A.names.manifest, mj);
      S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, tb], [A.names.manifest, mj]]));
    };
    const ghost = { path: 'zz-not-packed.txt', mode: '0644', size: 1, sha256: sha(Buffer.from('x')) };
    await repack([...A.m.files, ghost], 'more');
    check('files: the tarball lacks a listed file', await rejects(() => fetchRelease(opts()), 'manifest', /lacks 1 file/));
    await repack(A.m.files.filter((f) => f.path !== 'ops/run.mjs'), 'fewer');
    check('files: the tarball has an unlisted file', await rejects(() => fetchRelease(opts()), 'manifest', /ops\/run\.mjs .*does not match/));
  }

  // ---------------------------------------------------------------- truncated download and resume
  {
    reset();
    const cutAt = 100_000;
    S.faults[A.names.tarball] = { cutAt };
    const r = await fetchRelease(opts());
    const dl = downloads(A.names.tarball);
    check('resume: an interrupted download resumes in the same run', r.receipt.assets.tarball.sha256 === sha(A.tarball) && dl.length === 2 && !dl[0].range && dl[1].range?.startsWith('bytes='), dl);

    // A part from an earlier run: only the rest is downloaded.
    reset();
    const o = opts();
    const dir = path.join(o.cacheDir, 'dodd-core-9.8.7-linux-x64');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${A.names.tarball}.part`), A.tarball.subarray(0, 5000));
    await fetchRelease(o);
    check('resume: a part from an earlier run', downloads(A.names.tarball).map((l) => l.range).join() === 'bytes=5000-');

    // A part with bad bytes: the digest fails, then one fresh download succeeds.
    reset();
    const o2 = opts();
    const dir2 = path.join(o2.cacheDir, 'dodd-core-9.8.7-linux-x64');
    fs.mkdirSync(dir2, { recursive: true });
    fs.writeFileSync(path.join(dir2, `${A.names.tarball}.part`), Buffer.alloc(5000, 7));
    const r2 = await fetchRelease(o2);
    check('resume: a corrupt part is replaced', r2.receipt.assets.tarball.sha256 === sha(A.tarball) && downloads(A.names.tarball).map((l) => l.range ?? 'full').join() === 'bytes=5000-,full');

    // A server that ignores Range sends the whole file again.
    reset();
    S.faults[A.names.tarball] = { cutAt, ignoreRange: true };
    check('resume: a server without Range support', (await fetchRelease(opts())).receipt.assets.tarball.sha256 === sha(A.tarball));

    reset();
    S.faults[A.names.tarball] = { stall: true };
    check('network: a stalled download times out', await rejects(() => fetchRelease(opts({ idleMs: 200 })), 'network'));

    reset();
    S.faults[A.names.tarball] = { serve: Buffer.concat([A.tarball, Buffer.alloc(10)]) };
    check('oversize: more bytes than the release lists', await rejects(() => fetchRelease(opts()), 'oversize'));
  }

  // ---------------------------------------------------------------- rate limit, auth
  {
    const reset1 = 1_797_403_961;
    reset({ api: (req, res) => json(res, 403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset1) }) });
    check('rate limit: message without a token', await rejects(() => fetchRelease(opts({ token: null })), 'rate-limit',
      new RegExp(`60 requests an hour.*${new Date(reset1 * 1000).toISOString().replace(/[.]/g, '\\.')}.*gh auth login.*--from`)));
    check('rate limit: no "without a token" when one was sent', await rejects(() => fetchRelease(opts()), 'rate-limit', /^(?!.*without a token)/));
    reset({ api: (req, res) => json(res, 429, {}, { 'retry-after': '30' }) });
    check('rate limit: secondary limit', await rejects(() => fetchRelease(opts()), 'rate-limit', /Retry in 30 s/));
    reset({ api: (req, res) => json(res, 401, {}) });
    check('auth: a refused token', await rejects(() => fetchRelease(opts()), 'auth', /GH_TOKEN/));
  }

  // ---------------------------------------------------------------- oversized gzip
  {
    reset();
    const bomb = zlib.gzipSync(Buffer.alloc(64 * 2 ** 20)); // 64 MiB of zeros, about 64 KB packed
    S.assets.set(A.names.tarball, bomb);
    S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, bomb], [A.names.manifest, A.manifest]]));
    attestCalls = [];
    const t0 = Date.now();
    check('gzip: refused at the manifest bound', await rejects(() => fetchRelease(opts()), 'oversize', /unpacks to more/));
    check('gzip: digests and attestation ran first', attestCalls.length === 1 && Date.now() - t0 < 30_000);
    reset();
    S.assets.set(A.names.tarball, zlib.gzipSync(Buffer.from('not a tar')));
    S.assets.set('SHA256SUMS', sumsOf([[A.names.tarball, S.assets.get(A.names.tarball)], [A.names.manifest, A.manifest]]));
    check('gzip: not a tar', await rejects(() => fetchRelease(opts()), 'manifest', /not a valid archive/));
    check('limits: a gunzip cap exists', FETCH_LIMITS.unpackedBytes > 0);
  }

  // ---------------------------------------------------------------- attestation policy
  {
    reset();
    const o = opts({ attest: async () => ({ result: 'failed', reason: 'no attestations found' }) });
    check('attestation: failed stops the fetch', await rejects(() => fetchRelease(o), 'attestation', /no attestations found/));
    check('attestation: no receipt after a failure', !fs.existsSync(path.join(o.cacheDir, 'dodd-core-9.8.7-linux-x64', RECEIPT_NAME)));
    const nc = async () => ({ result: 'not-checked', reason: 'gh is not installed' });
    const adv = await fetchRelease(opts({ attest: nc }));
    check('attestation: advisory records not-checked', adv.receipt.attestation.result === 'not-checked' && adv.receipt.attestation.reason === 'gh is not installed');
    check('attestation: required refuses not-checked', await rejects(() => fetchRelease(opts({ attest: nc, policy: 'required' })), 'attestation'));
  }

  // ---------------------------------------------------------------- trust
  {
    reset();
    check('trust: another owner', await rejects(() => fetchRelease(opts({ repo: 'Someone/dodd' })), 'untrusted'));
    check('usage: a name that could leave the cache', await rejects(() => fetchRelease(opts({ name: '../x' })), 'usage'));
    check('usage: a bad arch', await rejects(() => fetchRelease(opts({ arch: 'x64/..' })), 'usage'));
    check('usage: platform without arch', await rejects(() => fetchRelease(opts({ arch: null })), 'usage'));
    check('trust: assets served from elsewhere', await rejects(() => fetchRelease(opts({ web: 'http://127.0.0.1:9' })), 'untrusted'));
  }

  // ---------------------------------------------------------------- offline folder
  {
    const folder = path.join(tmp, 'offline files');
    fs.mkdirSync(folder);
    for (const [n, b] of goodAssets()) fs.writeFileSync(path.join(folder, n), b);
    reset();
    const r = await fetchRelease(opts({ from: folder, token: undefined, attest: () => assert(false) }));
    check('offline: verified from the folder', r.receipt.source === 'folder' && r.receipt.onMain === 'not-checked-offline'
      && r.receipt.attestation.result === 'not-checked' && r.receipt.commit === COMMIT && r.entries.length === A.m.files.length + 1, r.receipt);
    check('offline: no request made', log.length === 0, log);

    // The CLI, as a user runs it.
    const cache = path.join(tmp, 'cli cache');
    const cli = spawnSync(process.execPath, [path.join(HERE, 'fetch-release.mjs'), '--from', folder, '--cache', cache, '--platform', 'linux-x64', '--json'], { encoding: 'utf8' });
    const out = cli.status === 0 ? JSON.parse(cli.stdout) : null;
    check('offline: the CLI', out?.receipt?.source === 'folder' && fs.existsSync(path.join(cache, 'dodd-core-9.8.7-linux-x64', RECEIPT_NAME)), cli.stderr || cli.stdout);
    const cliBad = spawnSync(process.execPath, [path.join(HERE, 'fetch-release.mjs'), '--from', folder, '--cache', cache, '--platform', 'win32-x64'], { encoding: 'utf8' });
    check('offline: the CLI refuses the wrong platform', cliBad.status === 1 && /refused \(no-asset\)/.test(cliBad.stderr), cliBad.stderr);

    const tampered = path.join(tmp, 'offline tampered');
    fs.cpSync(folder, tampered, { recursive: true });
    const t = fs.readFileSync(path.join(tampered, A.names.tarball));
    t[200] ^= 1;
    fs.writeFileSync(path.join(tampered, A.names.tarball), t);
    check('offline: a tampered tarball', await rejects(() => fetchRelease(opts({ from: tampered })), 'digest'));
    fs.writeFileSync(path.join(tampered, 'dodd-core-9.9.0-linux-x64.tar.gz'), 'x');
    check('offline: two versions need --tag', await rejects(() => fetchRelease(opts({ from: tampered })), 'ambiguous'));
    check('offline: --tag picks one', await rejects(() => fetchRelease(opts({ from: tampered, tag: 'v9.9.0' })), 'no-asset'));
    fs.rmSync(path.join(tampered, 'SHA256SUMS'));
    check('offline: sums required', await rejects(() => fetchRelease(opts({ from: tampered, tag: 'v9.8.7' })), 'sums'));
  }
} finally {
  api.close();
  web.close();
  api.closeAllConnections?.();
  web.closeAllConnections?.();
  removeTree(tmp);
}

function eqNames(n) {
  return n.tarball === 'dodd-core-1.2.3-win32-x64.tar.gz' && n.manifest === 'dodd-core-1.2.3-win32-x64.dodd-release.json' && n.sums[0] === 'SHA256SUMS';
}
function assert(ok) {
  if (!ok) throw new Error('should not be called');
}

console.log(`\nrelease-fetch selftest: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
