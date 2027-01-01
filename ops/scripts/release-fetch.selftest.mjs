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
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CORE_REPO, MANIFEST_FILE, assembleArtifact, manifestJson, removeTree, tarHeaders, writeTarGz } from './lib/release-artifact.mjs';
import {
  FETCH_LIMITS, RECEIPT_NAME, findGh, lockFileFor, RELEASE_WORKFLOW, TRUSTED_OWNER, assetNames, attestationArgs, fetchRelease, ghAttest, listReleases, parseSums, resolveToken,
} from './lib/release-fetch.mjs';
import { parseArgs } from './fetch-release.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';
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
const B = await buildArtifact('linux', 'x64', 'linux-b'); // the same release, re-uploaded with other bytes
const sumsOf = (pairs) => Buffer.from(pairs.map(([n, b]) => `${sha(b)}  ${n}\n`).join(''));
const goodAssets = () => new Map([
  [A.names.tarball, A.tarball], [A.names.manifest, A.manifest], ['SHA256SUMS', sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, A.manifest]])],
]);

// ------------------------------------------------------------------ fixture servers

/** What GitHub's list holds for the release: a statement, wrapped as GitHub wraps it. `change` makes it a wrong one. */
function statement(change = () => {}) {
  const [home, ref] = [`https://github.com/${REPO}`, 'refs/tags/v9.8.7'];
  const s = {
    predicateType: 'https://slsa.dev/provenance/v1',
    subject: [A.names.manifest, A.names.tarball].map((name) => ({ name, digest: { sha256: sha(goodAssets().get(name)) } })),
    predicate: { buildDefinition: {
      externalParameters: { workflow: { ref, repository: home, path: RELEASE_WORKFLOW } }, internalParameters: { github: { runner_environment: 'github-hosted' } },
      resolvedDependencies: [{ uri: `git+${home}@${ref}`, digest: { gitCommit: COMMIT } }],
    } },
  };
  change(s, s.predicate.buildDefinition);
  return { bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(s)).toString('base64') } } };
}
let S;
const log = [];
function reset(over = {}) {
  S = { tag: 'v9.8.7', commit: COMMIT, compare: 'behind', mergeBase: null, release: {}, assets: goodAssets(), digests: {}, api: null, faults: {}, errors5xx: 0, attestations: [statement()], listBreaks: 0, ...over };
  log.length = 0;
}
const json = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const api = http.createServer((req, res) => {
  log.push({ to: 'api', url: req.url, auth: req.headers.authorization ?? null });
  if (S.api) return S.api(req, res);
  if (S.errors5xx > 0) {
    S.errors5xx--;
    return json(res, 502, {});
  }
  const base = `/repos/${REPO}`;
  const u = req.url;
  if (u === `${base}/releases/latest` || u === `${base}/releases/tags/${S.tag}`) {
    return json(res, 200, {
      tag_name: S.tag, draft: false, prerelease: false,
      assets: [...S.assets].map(([name, buf]) => ({
        name, size: buf.length, state: 'uploaded', digest: S.digests[name] ?? `sha256:${sha(buf)}`,
        browser_download_url: `${S.webBase ?? WEB}/${REPO}/releases/download/${S.tag}/${encodeURIComponent(name)}`,
      })),
      ...S.release,
    });
  }
  if (u === `${base}/git/ref/tags/${S.tag}`) return json(res, 200, { ref: `refs/tags/${S.tag}`, object: { type: 'tag', sha: TAGSHA } });
  if (u === `${base}/git/tags/${TAGSHA}`) return json(res, 200, { tag: S.tag, object: { type: 'commit', sha: S.commit } });
  // Only the fully qualified branch ref: a bare `main` could name a tag.
  if (u === `${base}/compare/refs/heads/main...${S.commit}?per_page=1`) {
    return json(res, 200, { status: S.compare, merge_base_commit: { sha: S.mergeBase ?? (S.compare === 'ahead' ? 'f'.repeat(40) : S.commit) } });
  }
  const [asked, query] = u.split('?');
  if (asked === `${base}/attestations/sha256:${sha(A.tarball)}` && S.attestations) {
    const kind = new URLSearchParams(query).get('predicate_type');
    if (S.listNeedsNoToken && req.headers.authorization) return json(res, S.listNeedsNoToken, { message: 'Resource not accessible by personal access token' });
    if (S.listBreaks-- > 0) return req.socket.destroy();
    return typeof S.attestations === 'number' ? json(res, S.attestations, {}, S.attestations === 403 ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } : {}) : json(res, 200, { attestations: Array.isArray(S.attestations) ? S.attestations.filter((a) => !kind || !a.kind || a.kind === kind) : S.attestations });
  }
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
  if (m && f.status416 && !f.done416) {
    f.done416 = true;
    res.writeHead(416, {});
    return res.end();
  }
  if (f.status503 && !f.done503) {
    f.done503 = true;
    res.writeHead(503, {});
    return res.end();
  }
  const start = m && !f.ignoreRange ? Number(m[1]) : 0;
  const body = (f.serve ?? buf).subarray(start);
  // badRange: answer 206 for the requested start, but name another start in Content-Range.
  const cr = start ? `bytes ${f.badRange ? 0 : start}-${buf.length - 1}/${buf.length}` : null;
  res.writeHead(start ? 206 : 200, { 'content-length': body.length, ...(cr ? { 'content-range': cr } : {}) });
  if (f.cutAt && !f.cut) {
    f.cut = true;
    res.write(body.subarray(0, f.cutAt), () => res.destroy());
    return;
  }
  if (f.stallAfter && !f.stalled) {
    f.stalled = true;
    res.write(body.subarray(0, f.stallAfter)); // then nothing more, connection left open
    return;
  }
  if (f.drip) {
    // Steady but slow: every chunk within the idle timeout, the whole body well past it.
    let off = 0;
    const step = Math.ceil(body.length / f.drip.chunks);
    const tick = () => {
      if (off >= body.length) return res.end();
      res.write(body.subarray(off, off + step));
      off += step;
      setTimeout(tick, f.drip.everyMs);
    };
    return tick();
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
const opts = (over = {}) => ({ repo: REPO, name: NAME, platform: 'linux', arch: 'x64', cacheDir: freshCache(), token: 'test-token', attest: attestOk, api: API, web: WEB, now: NOW, idleMs: 15_000, ...over });
/** fetchRelease, but a throw prints and returns an empty result, so the checks after it FAIL instead of the run crashing. */
const got = (o) => fetchRelease(o).catch((e) => {
  console.log(`     (threw ${e.code}: ${e.message})`);
  return { receipt: { assets: { tarball: {}, manifest: {}, sums: {} }, attestation: {} }, entries: [], dir: path.join(tmp, 'none'), tarball: '' };
});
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
    const r = await got(o);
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
    const again = await got({ ...o });
    check('good: second run reuses the cached tarball', downloads(A.names.tarball).length === 0 && again.receipt.assets.tarball.sha256 === rc.assets.tarball.sha256);
    // Run twice into fresh caches: the same receipt bytes.
    const r2 = await got(opts());
    check('good: deterministic receipt', fs.readFileSync(path.join(r.dir, RECEIPT_NAME), 'utf8') === fs.readFileSync(path.join(r2.dir, RECEIPT_NAME), 'utf8'));
    const latest = await got(opts({ tag: 'v9.8.7' }));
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
  check('identical to main is on main', (await got(opts())).receipt.onMain === 'verified');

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
    check('sums: the per-tarball .sha256 is accepted', (await got(opts())).receipt.assets.sums.name === `${A.names.tarball}.sha256`);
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
    const r = await got(opts());
    const dl = downloads(A.names.tarball);
    check('resume: an interrupted download resumes in the same run', r.receipt.assets.tarball.sha256 === sha(A.tarball) && dl.length === 2 && !dl[0].range && dl[1].range?.startsWith('bytes='), dl);

    // A part from an earlier run: only the rest is downloaded.
    reset();
    const o = opts();
    const dir = path.join(o.cacheDir, 'dodd-core-9.8.7-linux-x64');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${A.names.tarball}.part`), A.tarball.subarray(0, 5000));
    await got(o);
    check('resume: a part from an earlier run', downloads(A.names.tarball).map((l) => l.range).join() === 'bytes=5000-');

    // A part with bad bytes: the digest fails, then one fresh download succeeds.
    reset();
    const o2 = opts();
    const dir2 = path.join(o2.cacheDir, 'dodd-core-9.8.7-linux-x64');
    fs.mkdirSync(dir2, { recursive: true });
    fs.writeFileSync(path.join(dir2, `${A.names.tarball}.part`), Buffer.alloc(5000, 7));
    const r2 = await got(o2);
    check('resume: a corrupt part is replaced', r2.receipt.assets.tarball.sha256 === sha(A.tarball) && downloads(A.names.tarball).map((l) => l.range ?? 'full').join() === 'bytes=5000-,full');

    // A server that ignores Range sends the whole file again.
    reset();
    S.faults[A.names.tarball] = { cutAt, ignoreRange: true };
    check('resume: a server without Range support', (await got(opts())).receipt.assets.tarball.sha256 === sha(A.tarball));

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
    check('limits: the caps are pinned (1 GiB download, 2 GiB unpacked in memory)', FETCH_LIMITS.tarballBytes === 2 ** 30 && FETCH_LIMITS.unpackedBytes === 2 * 2 ** 30);
  }

  // ---------------------------------------------------------------- attestation policy
  {
    reset();
    const o = opts({ attest: async () => ({ result: 'failed', reason: 'no attestations found' }) });
    check('attestation: failed stops the fetch', await rejects(() => fetchRelease(o), 'attestation', /no attestations found/));
    check('attestation: no receipt after a failure', !fs.existsSync(path.join(o.cacheDir, 'dodd-core-9.8.7-linux-x64', RECEIPT_NAME)));
    const nc = async () => ({ result: 'not-checked', reason: 'gh is not installed' });
    const adv = await got(opts({ attest: nc }));
    check('attestation: without gh the public list names the file, and the receipt says why', adv.receipt.attestation.result === 'listed' && /^gh is not installed; GitHub lists this file .*not checked$/.test(adv.receipt.attestation.reason), adv.receipt.attestation);
    await got(opts());
    check('attestation: with gh the list is not asked', log.filter((l) => l.url.includes('/attestations/')).length === 1);
    // Each of these is no entry of this release, whoever made it.
    const wrong = {
      'another repository': (s, d) => { d.externalParameters.workflow.repository = 'https://github.com/someone/dodd'; },
      'another workflow': (s, d) => { d.externalParameters.workflow.path = '.github/workflows/ci.yml'; },
      'another tag': (s, d) => { d.externalParameters.workflow.ref = 'refs/tags/v9.8.6'; },
      'a branch': (s, d) => { d.externalParameters.workflow.ref = 'refs/heads/v9.8.7'; },
      'another commit': (s, d) => { d.resolvedDependencies[0].digest.gitCommit = 'd'.repeat(40); },
      'the commit of another source': (s, d) => { d.resolvedDependencies[0].uri = 'git+https://github.com/someone/dodd@refs/tags/v9.8.7'; },
      'no commit': (s, d) => { delete d.resolvedDependencies; },
      'a machine of its own': (s, d) => { d.internalParameters.github.runner_environment = 'self-hosted'; },
      'another file': (s) => { s.subject = [{ name: A.names.tarball, digest: { sha256: 'e'.repeat(64) } }]; },
      'another name': (s) => { s.subject[1].name = 'dodd-core-9.8.7-darwin-arm64.tar.gz'; },
    };
    for (const [what, change] of Object.entries(wrong)) {
      reset({ attestations: [statement(change)] });
      const w = opts({ attest: nc });
      check(`list: ${what} stops the fetch`, await rejects(() => fetchRelease(w), 'attestation', /gh is not installed; GitHub lists it as built by another workflow, tag or commit than v9\.8\.7/)
        && !fs.existsSync(path.join(w.cacheDir, 'dodd-core-9.8.7-linux-x64', A.names.tarball)));
    }
    reset({ attestations: [statement(wrong['another tag']), statement()] });
    check('list: the right one of several counts', (await got(opts({ attest: nc }))).receipt.attestation.result === 'listed');
    for (const none of [[], null]) {
      reset({ attestations: none });
      check('list: no entry stops the fetch', await rejects(() => fetchRelease(opts({ attest: nc })), 'attestation', /GitHub lists no build attestation for this file/));
    }
    // GitHub lists other kinds too: they neither prove a build nor excuse a missing proof.
    const release = statement((s) => { s.predicateType = 'https://in-toto.io/attestation/release/v0.1'; s.predicate = { repository: REPO, tag: 'v9.8.7' }; });
    const alike = statement((s) => { s.predicateType = 'https://example.org/notes/v1'; });
    // As GitHub gives it for each file of an immutable release (`kind` is for the stand-in's filter only).
    const own = { kind: 'release', repository_id: 1, bundle_url: 'https://example.org/1.json.sn', initiator: 'github', bundle: null };
    for (const [what, entries, why] of [["GitHub's own release entry", [own], /no build attestation/], ['a release entry', [release], /no build attestation/], ['another kind with the fields of a build', [alike], /no build attestation/],
      ['a wrong build beside a release entry', [statement(wrong['another tag']), release], /built by another workflow, tag or commit/]]) {
      reset({ attestations: entries });
      check(`list: ${what} stops the fetch`, await rejects(() => fetchRelease(opts({ attest: nc })), 'attestation', why));
    }
    reset({ attestations: [release, statement()] });
    check('list: the right one beside a release entry counts', (await got(opts({ attest: nc }))).receipt.attestation.result === 'listed');
    for (const unknown of [statement((s) => { s.predicateType = 'https://slsa.dev/provenance/v2'; }), statement((s) => { delete s.predicateType; })].map((s) => [s]).concat([{}, [{ bundle_url: 'https://example.org/x' }], [{ bundle: { dsseEnvelope: { payload: 'e30=' } } }]])) {
      reset({ attestations: unknown });
      const u = await got(opts({ attest: nc }));
      check('list: a form not known here is not-checked, and the fetch goes on', u.receipt.attestation.result === 'not-checked' && /form not known here/.test(u.receipt.attestation.reason), u.receipt.attestation);
    }
    for (const [status, code] of [[403, 'rate-limit'], [500, 'http'], [401, 'auth']]) {
      reset({ attestations: status });
      const w = opts({ attest: nc });
      check(`list: no answer (${status}) stops the fetch and keeps the download`, await rejects(() => fetchRelease(w), code, /The download is kept/) && fs.existsSync(path.join(w.cacheDir, 'dodd-core-9.8.7-linux-x64', A.names.tarball))
        && !fs.existsSync(path.join(w.cacheDir, 'dodd-core-9.8.7-linux-x64', RECEIPT_NAME)));
      Object.assign(S, { attestations: [statement()] });
      log.length = 0;
      check('list: the next run needs no second download', (await got(w)).receipt.attestation.result === 'listed' && !log.some((l) => l.to === 'web' && l.url.includes(A.names.tarball)), log);
    }
    for (const status of [401, 403, 404]) {
      reset({ listNeedsNoToken: status });
      check(`list: a token without the right to it (${status}) is not in the way`, (await got(opts({ attest: nc }))).receipt.attestation.result === 'listed');
    }
    reset({ attestations: 401 });
    check('list: 401 without a token does not blame a token', await rejects(() => fetchRelease(opts({ attest: nc, token: null })), 'auth', /wants a sign-in/));
    reset({ listBreaks: 1 });
    check('list: a connection that broke once is asked again', (await got(opts({ attest: nc }))).receipt.attestation.result === 'listed');
    reset({ listBreaks: 2 });
    check('list: one that breaks twice stops the fetch', await rejects(() => fetchRelease(opts({ attest: nc })), 'network', /could not reach/));
    reset({ attestations: [] });
    log.length = 0;
    check('attestation: required refuses not-checked and asks no list', await rejects(() => fetchRelease(opts({ attest: nc, policy: 'required' })), 'attestation', /is not-checked/)
      && !log.some((l) => l.url.includes('/attestations/')));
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
    const r = await got(opts({ from: folder, token: undefined, attest: () => assert(false) }));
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

  const dirOf = (o) => path.join(o.cacheDir, 'dodd-core-9.8.7-linux-x64');
  const assetsOf = (X) => new Map([[X.names.tarball, X.tarball], [X.names.manifest, X.manifest], ['SHA256SUMS', sumsOf([[X.names.tarball, X.tarball], [X.names.manifest, X.manifest]])]]);
  const failAttest = async () => ({ result: 'failed', reason: 'no attestations found' });

  // ---------------------------------------------------------------- stale receipt
  {
    // A success, then the release is re-uploaded with other bytes and the rerun is refused:
    // no receipt is left, and no file that failed a check stays under its final name.
    reset();
    const o = opts();
    await got(o);
    check('stale: receipt after a success', fs.existsSync(path.join(dirOf(o), RECEIPT_NAME)));
    S.assets = assetsOf(B);
    check('stale: the rerun fails its attestation', await rejects(() => fetchRelease({ ...o, attest: failAttest }), 'attestation'));
    let left = fs.readdirSync(dirOf(o));
    check('stale: no receipt, tarball or manifest left after an attestation failure', !left.includes(RECEIPT_NAME) && !left.includes(A.names.tarball) && !left.includes(A.names.manifest), left);

    reset();
    await got(o);
    const edited = Buffer.from(manifestJson({ ...JSON.parse(B.manifest), extra: 1 }));
    S.assets = new Map([[B.names.tarball, B.tarball], [B.names.manifest, edited], ['SHA256SUMS', sumsOf([[B.names.tarball, B.tarball], [B.names.manifest, edited]])]]);
    check('stale: the rerun fails reading the tarball', await rejects(() => fetchRelease(o), 'manifest', /inside/));
    left = fs.readdirSync(dirOf(o));
    check('stale: nothing left after a tarball check fails', !left.includes(RECEIPT_NAME) && !left.includes(A.names.tarball) && !left.includes(A.names.manifest), left);

    reset();
    await got(o);
    let seen = null;
    await got({ ...o, attest: async () => ((seen = fs.existsSync(path.join(dirOf(o), RECEIPT_NAME))), { result: 'verified' }) });
    check('stale: the old receipt is gone while a rerun runs', seen === false);
    S.compare = 'ahead';
    check('stale: the rerun is refused at the on-main check', await rejects(() => fetchRelease(o), 'off-main'));
    check('stale: the receipt goes before the ref and compare calls', !fs.existsSync(path.join(dirOf(o), RECEIPT_NAME)));

    reset();
    await got(o);
    S.assets = new Map([[A.names.tarball, A.tarball], [A.names.manifest, D.manifest], ['SHA256SUMS', sumsOf([[A.names.tarball, A.tarball], [A.names.manifest, D.manifest]])]]);
    check('stale: the rerun gets a manifest for another platform', await rejects(() => fetchRelease(o), 'manifest'));
    check('stale: that manifest is not kept', !fs.readdirSync(dirOf(o)).includes(A.names.manifest) && !fs.existsSync(path.join(dirOf(o), RECEIPT_NAME)));
  }

  // ---------------------------------------------------------------- lock (packages/core-lib/src/locks.mjs)
  {
    reset();
    const o = opts();
    const lockFile = lockFileFor(o.cacheDir, 'dodd-core-9.8.7-linux-x64');
    const putLock = (text, ageMs = 0) => {
      fs.mkdirSync(path.dirname(lockFile), { recursive: true });
      fs.writeFileSync(lockFile, text);
      if (ageMs) fs.utimesSync(lockFile, (Date.now() - ageMs) / 1000, (Date.now() - ageMs) / 1000);
    };
    const liveLocks = () => (fs.existsSync(path.dirname(lockFile)) ? fs.readdirSync(path.dirname(lockFile)).filter((n) => n !== 'old') : []);
    putLock(JSON.stringify({ pid: process.pid }));
    check('lock: a live holder refuses with busy, naming the file to delete', await rejects(() => fetchRelease(o), 'busy', new RegExp(`delete .*${path.basename(lockFile).replace(/[.]/g, '\\.')}`)));
    check('lock: busy leaves the holder\'s lock alone', fs.existsSync(lockFile));
    putLock(JSON.stringify({ pid: process.pid }), 3 * 3600_000);
    check('lock: no age limit (a live pid stays busy however old its lock)', await rejects(() => fetchRelease(o), 'busy'));
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    putLock(JSON.stringify({ pid: dead }));
    check('lock: a dead holder\'s lock is taken over and released', (await got(o)).receipt.tag === 'v9.8.7' && liveLocks().length === 0, liveLocks());
    check('lock: kept outside the artifact folder', !fs.readdirSync(dirOf(o)).some((n) => /lock|old/.test(n)), fs.readdirSync(dirOf(o)));
    putLock('');
    check('lock: an empty lock is being written: busy', await rejects(() => fetchRelease(o), 'busy', /being written/));
    putLock('', 2 * 60_000);
    check('lock: an empty lock past the grace period is stale (no wedge)', (await got(o)).receipt.tag === 'v9.8.7' && liveLocks().length === 0, liveLocks());
    // The clock here differs from the folder's: a lock that is being written right now is still new.
    const { lockArtifact } = await import('./lib/release-fetch.mjs'), clock = Date.now, wrong = [];
    for (const off of [120_000, -120_000]) {
      fs.writeFileSync(lockFile, '');
      Date.now = () => clock() + off;
      try { lockArtifact(lockFile); wrong.push(off); } catch (e) { if (e.code !== 'busy') wrong.push(e.message); } finally { Date.now = clock; }
      fs.rmSync(lockFile, { force: true });
    }
    check('lock: a new one that is being written stays, also when the clock here is wrong', wrong.length === 0, wrong);
    putLock(JSON.stringify({ pid: dead }));
    fs.writeFileSync(`${lockFile}.takeover`, 'x');
    const past = (Date.now() - 60_000) / 1000;
    fs.utimesSync(`${lockFile}.takeover`, past, past);
    check('lock: a takeover guard left by a crashed run is cleared', (await got(o)).receipt.tag === 'v9.8.7' && liveLocks().length === 0, liveLocks());
    fs.rmSync(lockFile, { force: true });
    fs.mkdirSync(lockFile); // a folder where the lock file goes
    check('lock: a file-system error is a coded io error', await rejects(() => fetchRelease(o), 'io', /E[A-Z]+/));
    fs.rmSync(lockFile, { recursive: true });

    // old/ can't take a released lock (here: it is a plain file): the lock still goes.
    const { releaseLock, takeLock } = await import('../../packages/core-lib/src/locks.mjs');
    const held = path.join(o.cacheDir, 'release', 'x.lock'), oldDir = path.join(path.dirname(held), 'old');
    takeLock(held, { pid: process.pid });
    fs.writeFileSync(oldDir, '');
    let said;
    try { said = releaseLock(held); } catch (e) { said = e.code; }
    check('lock: released also when old/ cannot take it', said === true && !fs.existsSync(held), said);
    check('lock: and can be taken again', takeLock(held, { pid: process.pid }).ok);
    // Another lock that appeared while the move was tried stays, and so does the error.
    const { renameSync } = fs;
    fs.rmSync(oldDir);
    fs.renameSync = () => {
      fs.writeFileSync(held, 'another');
      throw Object.assign(new Error('refused'), { code: 'EXDEV' });
    };
    try { said = releaseLock(held); } catch (e) { said = e.code; } finally { fs.renameSync = renameSync; }
    check('lock: a lock that is another one by now stays', said === 'EXDEV' && fs.readFileSync(held, 'utf8') === 'another', said);
    // The lock was gone when it was to be moved, and another one is there since: nothing of ours to release, no error.
    fs.renameSync = () => {
      fs.writeFileSync(held, 'the next');
      throw Object.assign(new Error('gone'), { code: 'ENOENT', syscall: 'rename' });
    };
    try { said = releaseLock(held); } catch (e) { said = e.code; } finally { fs.renameSync = renameSync; }
    check('lock: gone at the move, another one since: false, and that one stays', said === false && fs.readFileSync(held, 'utf8') === 'the next', said);

    reset();
    S.faults[A.names.tarball] = { drip: { chunks: 10, everyMs: 150 } }; // holds the lock for about 1.5 s
    const o2 = opts();
    const both = await Promise.allSettled([fetchRelease(o2), fetchRelease({ ...o2 })]);
    check('lock: two runs at once: one completes, one is busy', both.filter((r) => r.status === 'fulfilled').length === 1 && both.some((r) => r.reason?.code === 'busy'),
      both.map((r) => r.status + (r.reason ? ` ${r.reason.code}: ${r.reason.message}` : '')));

    // Six processes take over one dead lock at the same moment, three times: never two holders.
    // A holder claims `inside` exclusively for 400 ms; a second holder at once finds it taken.
    const child = `
      const [lib, file, inside, start, holdMs] = process.argv.slice(1);
      const { lockArtifact } = await import(lib);
      const fs = await import('node:fs');
      while (Date.now() < Number(start)) {}
      let release;
      try { release = lockArtifact(file); } catch (e) { console.log(e.code === 'busy' ? 'busy' : 'error ' + e.message); process.exit(0); }
      let out = 'held';
      try { fs.writeFileSync(inside, 'x', { flag: 'wx' }); } catch { out = 'overlap'; }
      const until = Date.now() + Number(holdMs);
      while (Date.now() < until) {}
      if (out === 'held') fs.rmSync(inside);
      release();
      console.log(out);`;
    const lib = pathToFileURL(path.join(HERE, 'lib', 'release-fetch.mjs')).href;
    const results = [];
    for (let round = 0; round < 3; round++) {
      const ldir = path.join(tmp, `lock race ${round}`);
      const lf = lockFileFor(ldir, 'x');
      fs.mkdirSync(path.dirname(lf), { recursive: true });
      fs.writeFileSync(lf, JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid }));
      const start = Date.now() + 2500; // time for six Node processes to start
      const outs = await Promise.all(Array.from({ length: 6 }, () => new Promise((ok) => {
        const p = spawn(process.execPath, ['--input-type=module', '-e', child, lib, lf, path.join(ldir, 'inside'), String(start), '400'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let s = '';
        p.stdout.on('data', (d) => (s += d));
        p.stderr.on('data', (d) => (s += d));
        p.on('close', () => ok(s.trim()));
      })));
      results.push(outs);
      const left = fs.readdirSync(path.dirname(lf)).filter((n) => n !== 'old');
      check(`lock race ${round}: no lock, guard or temp file left`, left.length === 0 && !fs.existsSync(path.join(ldir, 'inside')), left);
    }
    const flat = results.flat();
    check('lock race: never two holders at once', !flat.some((r) => r !== 'held' && r !== 'busy'), results);
    check('lock race: a dead lock is taken over each round', results.every((outs) => outs.includes('held')), results);
  }

  // ---------------------------------------------------------------- release, tag and compare guards
  {
    reset({ commit: 'd'.repeat(40) });
    check('tag: the manifest must name the tag\'s commit', await rejects(() => fetchRelease(opts()), 'manifest', /commit/));
    reset({ release: { tag_name: 'v9.8.8' } });
    check('tag: an explicit tag must be the release\'s tag', await rejects(() => fetchRelease(opts({ tag: 'v9.8.7' })), 'not-found'));
    reset({ release: { draft: true } });
    check('tag: a draft is not a release', await rejects(() => fetchRelease(opts()), 'not-found'));
    reset({ release: { tag_name: 'release-9' } });
    check('tag: a tag that is not v<X.Y.Z>', await rejects(() => fetchRelease(opts()), 'not-found'));
    reset({ release: { prerelease: true } });
    check('tag: "latest" skips a prerelease', await rejects(() => fetchRelease(opts()), 'not-found'));
    check('tag: an explicit prerelease tag is allowed', (await got(opts({ tag: 'v9.8.7' }))).receipt.tag === 'v9.8.7');
    reset({ mergeBase: 'e'.repeat(40) });
    check('main: "behind" with another merge base is off main', await rejects(() => fetchRelease(opts()), 'off-main'));
    reset();
    await got(opts());
    check('main: compared against refs/heads/main', log.some((l) => l.url.startsWith(`/repos/${REPO}/compare/refs/heads/main...`)) && !log.some((l) => l.url.includes('/compare/main...')));
    reset({ errors5xx: 1 });
    check('api: a 5xx is retried once', (await got(opts())).receipt.onMain === 'verified');
    reset({ errors5xx: 2 });
    check('api: a second 5xx is an error', await rejects(() => fetchRelease(opts()), 'http', /502/));
  }

  // ---------------------------------------------------------------- download guards
  {
    // HTTPS that redirects to HTTP: an https download origin, served by a fetch that answers the redirect.
    reset({ webBase: 'https://downloads.test' });
    const fakeFetch = (url, init) => (new URL(url).host === 'downloads.test'
      ? Promise.resolve(new Response(null, { status: 302, headers: { location: `${WEB}/objects/x` } }))
      : fetch(url, init));
    check('redirect: never from HTTPS to HTTP', await rejects(() => fetchRelease(opts({ web: 'https://downloads.test', fetch: fakeFetch })), 'untrusted', /away from HTTPS/));

    const withPart = (bytes) => {
      const o = opts();
      fs.mkdirSync(dirOf(o), { recursive: true });
      fs.writeFileSync(path.join(dirOf(o), `${A.names.tarball}.part`), bytes);
      return o;
    };
    const ranges = () => downloads(A.names.tarball).map((l) => l.range ?? 'full').join();
    reset();
    S.faults[A.names.tarball] = { badRange: true };
    const r1 = await got(withPart(A.tarball.subarray(0, 5000)));
    check('range: a 206 at the wrong place starts over', r1.receipt.assets.tarball.sha256 === sha(A.tarball) && ranges() === 'bytes=5000-,full', ranges());
    reset();
    S.faults[A.names.tarball] = { status416: true };
    const r2 = await got(withPart(A.tarball.subarray(0, 5000)));
    check('range: a 416 starts over', r2.receipt.assets.tarball.sha256 === sha(A.tarball) && ranges() === 'bytes=5000-,full', ranges());
    reset();
    S.faults[A.names.tarball] = { status503: true };
    check('download: a 503 is retried', (await got(opts())).receipt.assets.tarball.sha256 === sha(A.tarball) && downloads(A.names.tarball).length === 2);

    reset();
    S.faults[A.names.tarball] = { stallAfter: 50_000 };
    const r3 = await got(opts({ idleMs: 1000 }));
    check('idle: a stall mid-body times out and resumes', r3.receipt.assets.tarball.sha256 === sha(A.tarball) && ranges() === 'full,bytes=50000-', ranges());
    reset();
    S.faults[A.names.tarball] = { drip: { chunks: 20, everyMs: 200 } }; // 4 s in all, a chunk every 0.2 s
    check('idle: a slow, steady download is not cut (the timer restarts per chunk)', (await got(opts({ idleMs: 2000 }))).receipt.assets.tarball.sha256 === sha(A.tarball) && downloads(A.names.tarball).length === 1);
    reset();
    S.faults[A.names.tarball] = { drip: { chunks: 10, everyMs: 100 } };
    check('deadline: an overall time limit', await rejects(() => fetchRelease(opts({ deadlineMs: 300 })), 'network', /took longer/));

    reset({ digests: { SHA256SUMS: `sha256:${'0'.repeat(64)}` } });
    check('digest: SHA256SUMS against its API digest', await rejects(() => fetchRelease(opts()), 'digest', /SHA256SUMS/));
    reset({ digests: { [A.names.tarball]: `sha256:${sha(A.tarball).toUpperCase()}` } });
    check('digest: an upper-case API digest is accepted', (await got(opts())).receipt.assets.tarball.sha256 === sha(A.tarball));
    reset({ digests: { [A.names.tarball]: `sha256:${'AB'.repeat(32)}` } });
    check('digest: a wrong upper-case API digest is refused', await rejects(() => fetchRelease(opts()), 'digest', /Releases API/));
    reset();
    S.assets.set('SHA256SUMS', Buffer.alloc(0));
    check('empty: a zero-byte asset is a coded error', await rejects(() => fetchRelease(opts()), 'no-asset', /empty/));
    reset();
    const rc = (await got(opts())).receipt;
    check('receipt: sizes from the bytes checked', rc.assets.tarball.size === A.tarball.length && rc.assets.sums.size === S.assets.get('SHA256SUMS').length
      && rc.assets.sums.sha256 === sha(S.assets.get('SHA256SUMS')));
  }

  // ---------------------------------------------------------------- archive and folder guards
  {
    // A symlink entry where the manifest lists an empty file: refused, not taken as the file.
    const tarOf = (entries) => {
      const blocks = [];
      for (const e of entries) {
        const hs = tarHeaders(e.path, e.data.length, 0o644, 0);
        if (e.linkname) {
          const h = hs[hs.length - 1];
          h[156] = 0x32; // '2', a symlink
          h.write(e.linkname, 157, 100, 'utf8');
          h.fill(0x20, 148, 156);
          let s = 0;
          for (const b of h) s += b;
          h.write(`${s.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
        }
        blocks.push(...hs, e.data, Buffer.alloc((512 - (e.data.length % 512)) % 512));
      }
      blocks.push(Buffer.alloc(1024));
      return zlib.gzipSync(Buffer.concat(blocks));
    };
    const link = { path: 'link.txt', mode: '0644', size: 0, sha256: sha(Buffer.alloc(0)) };
    const files = [...A.m.files, link].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
    const mj = Buffer.from(manifestJson({ ...A.m, files, totals: { files: files.length, bytes: A.m.totals.bytes } }));
    const tree = path.join(tmp, 'tree-linux');
    const tb = tarOf([...A.m.files.map((f) => ({ path: f.path, data: fs.readFileSync(path.join(tree, ...f.path.split('/'))) })),
      { path: MANIFEST_FILE, data: mj }, { path: 'link.txt', data: Buffer.alloc(0), linkname: 'package.json' }]);
    reset();
    S.assets = new Map([[A.names.tarball, tb], [A.names.manifest, mj], ['SHA256SUMS', sumsOf([[A.names.tarball, tb], [A.names.manifest, mj]])]]);
    check('archive: a symlink entry is refused', await rejects(() => fetchRelease(opts()), 'manifest', /link\.txt .*does not match/));

    // --from: a symlinked asset is not taken (lstat), and the cache folder itself is refused.
    const lf = path.join(tmp, 'offline link');
    fs.mkdirSync(lf);
    for (const [n, b] of goodAssets()) if (n !== A.names.tarball) fs.writeFileSync(path.join(lf, n), b);
    fs.writeFileSync(path.join(tmp, 'real.tar.gz'), A.tarball);
    let linked = true;
    try {
      fs.symlinkSync(path.join(tmp, 'real.tar.gz'), path.join(lf, A.names.tarball), 'file');
    } catch (e) {
      if (e.code !== 'EPERM') throw e;
      linked = false;
      console.log('     (skipped: offline symlinked asset, no symlink permission on this machine)');
    }
    if (linked) check('offline: a symlinked tarball is not taken', await rejects(() => fetchRelease(opts({ from: lf })), 'no-asset'));
    reset();
    const o = opts();
    fs.mkdirSync(dirOf(o), { recursive: true });
    for (const [n, b] of goodAssets()) fs.writeFileSync(path.join(dirOf(o), n), b);
    check('offline: --from the cache folder itself is refused', await rejects(() => fetchRelease({ ...o, from: dirOf(o) }), 'usage', /cache folder/));
    check('offline: its files are left alone', [...goodAssets().keys()].every((n) => fs.existsSync(path.join(dirOf(o), n))));
  }

  // ---------------------------------------------------------------- gh classification
  {
    const fake = (help, verify) => {
      const calls = [];
      // An unexpected call answers as a failure, so a broken guard shows as a FAIL, not a crash.
      return { calls, run: (cmd, args, o) => (calls.push({ cmd, args, env: o.env }), args.includes('--help') ? help : verify ?? { status: 1, stdout: '', stderr: 'unexpected call' }) };
    };
    const HELP = { status: 0, stdout: '  --source-ref string   Enforce …\n', stderr: '' };
    const at = (f, token = 't') => ghAttest({ file: 'x.tar.gz', repo: REPO, tag: 'v9.8.7', token, gh: '/abs/gh', env: { GH_HOST: 'ghe.example.test' }, run: f.run });
    let f = fake({ error: { code: 'ENOENT' } });
    check('gh: missing is not-checked', at(f).result === 'not-checked');
    f = fake({ status: 0, stdout: 'Usage: gh attestation verify', stderr: '' });
    check('gh: too old for --source-ref is not-checked', /too old/.test(at(f).reason) && at(f).result === 'not-checked');
    f = fake({ status: 1, stdout: '', stderr: 'unknown command "attestation" for "gh"\n' });
    check('gh: an unknown command is too old, not-checked', at(f).result === 'not-checked' && /too old/.test(at(f).reason));
    f = fake({ status: 1, stdout: '', stderr: 'failed to read configuration: open config.yml: permission denied\n' });
    check('gh: --help failing for another reason is failed', at(f).result === 'failed' && /permission denied/.test(at(f).reason));
    f = fake({ error: { code: 'ETIMEDOUT' } });
    check('gh: --help timing out is failed', at(f).result === 'failed' && /ETIMEDOUT/.test(at(f).reason));
    f = fake(HELP);
    check('gh: no token is not-checked', at(f, null).result === 'not-checked' && f.calls.length === 1);
    f = fake(HELP, { error: { code: 'ETIMEDOUT' } });
    check('gh: a timeout is failed', at(f).result === 'failed');
    f = fake(HELP, { error: { code: 'ENOBUFS' } });
    check('gh: an output overflow is failed', at(f).result === 'failed');
    f = fake(HELP, { status: 1, stdout: '', stderr: 'Error: no attestations found\n' });
    check('gh: no attestation is failed', at(f).result === 'failed' && /no attestations/.test(at(f).reason));
    f = fake(HELP, { status: 0, stdout: '[]', stderr: '' });
    check('gh: an empty result is failed', at(f).result === 'failed');
    f = fake(HELP, { status: 0, stdout: '[{"verificationResult":{}}]', stderr: '' });
    const ok = at(f);
    const env = f.calls[1].env;
    check('gh: verified, on github.com with the token', ok.result === 'verified' && env.GH_HOST === 'github.com' && env.GH_TOKEN === 't' && f.calls[1].args.includes('--source-ref'));
    const tcalls = [];
    resolveToken({ env: {}, gh: '/abs/gh', run: (cmd, args) => (tcalls.push(args), { status: 0, stdout: 'tok\n' }) });
    check('gh: the token is asked for github.com', tcalls[0]?.join(' ') === 'auth token --hostname github.com');

    // Finding gh: absolute PATH entries only. A gh planted in the current folder, or reached
    // through an empty, `.` or relative entry, is never used (Windows would run it first).
    const exe = WIN ? 'gh.exe' : 'gh';
    const planted = path.join(tmp, 'planted');
    const elsewhere = path.join(tmp, 'relative bin'); // reached only through a relative PATH entry
    const real = path.join(tmp, 'real bin');
    for (const d of [planted, elsewhere, real]) {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, exe), '#!/bin/sh\n');
      fs.chmodSync(path.join(d, exe), 0o755);
    }
    const sep = path.delimiter;
    const rel = path.relative(process.cwd(), elsewhere);
    const found = findGh({ env: { PATH: ['', '.', rel, planted, `"${real}"`].join(sep) }, cwd: planted });
    check('gh: found from an absolute PATH entry, skipping the cwd and relative entries', found === path.join(real, exe), found);
    check('gh: none when only the cwd has one', findGh({ env: { PATH: ['', '.', rel].join(sep) }, cwd: planted }) === null);
    check('gh: Windows takes only drive or UNC paths', findGh({ env: { Path: 'gh-dir;\\rooted' }, platform: 'win32', cwd: 'C:\\x' }) === null);
    const runs = fake(HELP, { status: 0, stdout: '[{}]', stderr: '' });
    const viaPath = ghAttest({ file: 'x', repo: REPO, tag: 'v9.8.7', token: 't', env: { PATH: real }, run: runs.run });
    check('gh: ghAttest spawns the absolute path it found', viaPath.result === 'verified' && runs.calls.every((c) => c.cmd === path.join(real, exe)), runs.calls.map((c) => c.cmd));
    check('gh: ghAttest without gh on PATH is not-checked', ghAttest({ file: 'x', repo: REPO, tag: 'v9.8.7', token: 't', env: { PATH: '' } }).result === 'not-checked');
    const tok = [];
    resolveToken({ env: { PATH: real }, run: (cmd) => (tok.push(cmd), { status: 1, stdout: '' }) });
    check('gh: resolveToken spawns the absolute path too', tok[0] === path.join(real, exe));
  }

  // ---------------------------------------------------------------- listReleases (the artifact release source)
  {
    const commitOf = (v) => crypto.createHash('sha1').update(v).digest('hex');
    const onMain = new Set(['9.8.7', '9.8.0']);
    const rel = (v, { names = assetNames({ name: NAME, version: v, platform: 'linux', arch: 'x64' }), ...extra } = {}) => ({
      tag_name: `v${v}`, draft: false, prerelease: false, ...extra,
      assets: [names.tarball, names.manifest, 'SHA256SUMS'].map((n) => ({ name: n, size: 10, state: 'uploaded', browser_download_url: `${WEB}/${REPO}/releases/download/v${v}/${encodeURIComponent(n)}` })),
    });
    const seenUrls = [];
    reset({
      api: (req, res) => {
        seenUrls.push(req.url);
        const base = `/repos/${REPO}`;
        if (req.url === `${base}/releases?per_page=100`) {
          return json(res, 200, [rel('10.0.0', { draft: true }), rel('9.9.2', { prerelease: true }), rel('9.9.1', { names: assetNames({ name: NAME, version: '9.9.1', platform: 'darwin', arch: 'arm64' }) }),
            rel('9.9.0'), rel('9.8.7'), rel('9.8.0')]);
        }
        const tag = /\/git\/ref\/tags\/v([\d.]+)$/.exec(req.url);
        if (tag) return json(res, 200, { object: { type: 'commit', sha: commitOf(tag[1]) } });
        const cmp = /\/compare\/refs\/heads\/main\.\.\.([0-9a-f]{40})\?per_page=1$/.exec(req.url);
        if (cmp) {
          const v = [...onMain, '9.9.0'].find((x) => commitOf(x) === cmp[1]);
          return json(res, 200, onMain.has(v) ? { status: 'behind', merge_base_commit: { sha: cmp[1] } } : { status: 'ahead', merge_base_commit: { sha: 'f'.repeat(40) } });
        }
        json(res, 404, {});
      },
    });
    const list = (over = {}) => listReleases({ repo: REPO, name: NAME, platform: 'linux', arch: 'x64', token: null, api: API, web: WEB, current: '9.8.0', ...over });
    const l = await list();
    check('listReleases: drafts, prereleases and other platforms are not releases; a tag off main is rejected and the next one is offered',
      l.releases.map((r) => `${r.version}:${r.commit ? 'c' : '-'}`).join() === '9.8.7:c,9.8.0:-' && l.rejected.map((r) => r.version).join() === '9.9.0' && /not on/.test(l.rejected[0].reason)
      && l.releases[0].commit === commitOf('9.8.7'), l);
    seenUrls.length = 0;
    const w = await list({ want: '9.8.7' });
    check('listReleases: want checks only that release on main', w.releases[0]?.version === '9.8.7' && !seenUrls.some((u) => u.includes(commitOf('9.9.0'))), seenUrls);
    const none = await list({ current: '9.9.0' });
    check('listReleases: nothing above current: no on-main checks, nothing offered', none.releases.every((r) => !r.commit) && none.rejected.length === 0, none);
    check('listReleases: only Dodd-Zone repositories', await rejects(() => list({ repo: 'someone/dodd' }), 'untrusted'));
    reset({ api: (req, res) => json(res, 403, {}, { 'x-ratelimit-remaining': '0' }) });
    check('listReleases: the rate-limit message names the ways out', await rejects(() => list(), 'rate-limit', /--from <folder>/));
  }

  // ---------------------------------------------------------------- a second origin on an API redirect
  {
    // The API answers with a redirect to another host: the token must not go with it.
    const seen = [];
    const stub = async (url, init) => {
      const u = new URL(url);
      seen.push({ host: u.host, auth: init.headers.authorization ?? null });
      if (u.host === 'api.test') return new Response(null, { status: 307, headers: { location: 'https://elsewhere.test/moved' } });
      return new Response('{"message":"Not Found"}', { status: 404 });
    };
    check('redirect: the API redirect is followed', await rejects(() => fetchRelease(opts({ api: 'https://api.test', web: 'https://dl.test', fetch: stub })), 'not-found'));
    check('redirect: Authorization goes to the API origin only', seen.find((s) => s.host === 'api.test')?.auth === 'Bearer test-token'
      && seen.filter((s) => s.host !== 'api.test').every((s) => s.auth === null) && seen.some((s) => s.host === 'elsewhere.test'), seen);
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
