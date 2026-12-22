#!/usr/bin/env node
// Self-test for lib/release-artifact.mjs and build-artifact.mjs, on fixture trees in a
// temp folder: no network, no pnpm, no Next build. It checks the manifest is complete
// (the tarball extracted and re-verified against it), the link and prune lists, tamper
// detection, Windows and POSIX path handling, and that the tarball is byte-identical
// across two independently built trees and across two CLI runs on a fixture git repo.
//
//   node ops/scripts/release-artifact.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  CORE_REPO, MANIFEST_FILE, RECEIPT_FILE, assembleArtifact, corePruneRules, createLink, createManifest, fileMode, globMatch,
  isSafeRelPath, linkDestination, manifestJson, readTar, relPosix, removeTree, validateManifest, verifyTree, writeEntries,
} from './lib/release-artifact.mjs';
import { buildEnvProblems, hasHoistedInstall, localPaths, parseArgs } from './build-artifact.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'build-artifact.mjs');
const WIN = process.platform === 'win32';
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re.test(e.message);
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-artifact-selftest-'));
const LONG = `node_modules/${'a'.repeat(60)}/${'b'.repeat(60)}/${'c'.repeat(90)}.js`; // fits ustar's prefix + name
const LONGER = `node_modules/${'d'.repeat(120)}/${'e'.repeat(120)}/f.js`; // needs a PAX record
const FILES = {
  'package.json': '{"name":"fixture","version":"1.2.3"}\n',
  'README.md': 'fixture\n',
  'docs/café.md': 'non-ASCII name\n',
  'ops/run.sh': '#!/bin/sh\necho hi\n',
  'ops/tool.mjs': 'export const x = 1;\n',
  '.github/workflows/ci.yml': 'on: push\n',
  '.github/pull_request_template.md': '## Summary\n',
  'apps/control-plane/e2e/run.mjs': 'e2e\n',
  'apps/control-plane/.next/BUILD_ID': 'fixture-build-1\n',
  'apps/control-plane/.next/cache/webpack/0.pack': 'cache\n',
  'apps/control-plane/.next/trace': '[{"name":"build"}]\n',
  'apps/control-plane/.next/server/app/page.js': 'page\n',
  'apps/control-plane/.next/server/app/icon.svg.body': '<svg/>\n',
  'apps/control-plane/.next/server/route-cache/APP_ROUTE/0a1b/$/icon.svg.body': '<svg/>\n',
  'apps/control-plane/node_modules/@next/swc-linux-x64-musl/swc.node': 'nested swc\n',
  'node_modules/@next/swc-win32-x64-msvc/swc.node': 'swc win\n',
  'node_modules/@next/swc-linux-x64-gnu/swc.node': 'swc linux\n',
  'node_modules/@next/swc-darwin-arm64/swc.node': 'swc mac\n',
  'node_modules/@next/env/package.json': '{}\n',
  'node_modules/.modules.yaml': 'nodeLinker: hoisted\n',
  'node_modules/.pnpm/lock.yaml': 'lockfileVersion: 9\n',
  'node_modules/better-sqlite3/build/Release/better_sqlite3.node': 'native\n',
  'packages/core-lib/package.json': '{"name":"@dodd/core-lib"}\n',
  'packages/core-lib/src/index.mjs': 'export {};\n',
  [LONG]: 'long\n',
  [LONGER]: 'longer\n',
};
const LINKS = [{ path: 'node_modules/@dodd/core-lib', target: '../../packages/core-lib', type: 'dir' }];
const RELEASE = {
  kind: 'core', name: 'dodd-core', repo: CORE_REPO, version: '1.2.3', commit: 'ab'.repeat(20), sourceDateEpoch: 1700000000,
  platform: 'linux', arch: 'x64', node: { version: 'v24.0.0', abi: '137' },
};
const ARTIFACT = 'dodd-core-1.2.3-linux-x64.tar.gz';

/** Write the fixture; `reverse` creates files in the other order with other mtimes, so only content should matter. */
function makeTree(dir, { reverse = false } = {}) {
  const names = Object.keys(FILES);
  for (const rel of reverse ? names.reverse() : names) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, FILES[rel]);
    if (!WIN) fs.chmodSync(abs, rel.endsWith('.sh') && !reverse ? 0o755 : 0o644); // the shebang marks run.sh either way
    const t = reverse ? 1500000000 : 1600000000 + names.indexOf(rel);
    fs.utimesSync(abs, t, t);
  }
  for (const l of LINKS) createLink(dir, l);
  return dir;
}

try {
  const install = path.join(tmp, 'install');
  const modules = path.join(install, 'node_modules');
  const state = path.join(modules, '.modules.yaml');
  fs.mkdirSync(modules, { recursive: true });
  const yaml = path.resolve(HERE, '../../packages/job-config/node_modules/yaml');
  fs.symlinkSync(fs.realpathSync(yaml), path.join(modules, 'yaml'), WIN ? 'junction' : 'dir');
  check('ship install: no modules state is refused', !hasHoistedInstall(install));
  for (const [label, data, hoisted] of [
    ['pnpm 9 YAML', 'layoutVersion: 5\r\nnodeLinker: hoisted\r\n', true],
    ['pnpm 10 JSON', '{ "layoutVersion": 5, "nodeLinker": "hoisted" }\n', true],
    ['isolated JSON', '{ "nodeLinker": "isolated" }', false],
    ['isolated YAML with a nested linker', 'nodeLinker: isolated\nother:\n  nodeLinker: hoisted\n', false],
    ['malformed YAML', 'nodeLinker: hoisted\nother: [\n', false],
    ['malformed JSON', '{ "nodeLinker": "hoisted", ]', false],
  ]) {
    fs.writeFileSync(state, data);
    check(`ship install: ${label} ${hoisted ? 'accepted' : 'refused'}`, hasHoistedInstall(install) === hoisted);
  }

  // ---------------------------------------------------------------- paths and rules
  check('relPosix: Windows paths', relPosix('C:\\org\\core', 'C:\\org\\core\\node_modules\\@dodd\\x', path.win32) === 'node_modules/@dodd/x');
  check('relPosix: POSIX paths', relPosix('/org/core', '/org/core/node_modules/@dodd/x', path.posix) === 'node_modules/@dodd/x');
  check('safe paths accepted', ['a', 'a/b.js', '.next/x', 'docs/café.md'].every(isSafeRelPath));
  check('unsafe paths refused', ['', '/a', 'C:/a', 'c:\\a', 'a\\b', '../a', 'a/../b', './a', 'a//b', 'a/'].every((p) => !isSafeRelPath(p)));
  check('a link resolves inside the tree', linkDestination(LINKS[0]) === 'packages/core-lib');
  check('a link leaving the tree is refused', linkDestination({ path: 'node_modules/x', target: '../../outside' }) === null
    && linkDestination({ path: 'node_modules/x', target: 'C:\\outside' }) === null && linkDestination({ path: 'x', target: '/abs' }) === null);
  check('globMatch: ** matches zero or more folders', globMatch('**/node_modules/@next/swc-*', 'node_modules/@next/swc-linux-x64-gnu')
    && globMatch('**/node_modules/@next/swc-*', 'apps/a/node_modules/@next/swc-x') && !globMatch('**/node_modules/@next/swc-*', 'node_modules/@next/env')
    && !globMatch('.github/workflows', '.github/workflows-old') && globMatch('.github/workflows', '.github/workflows'));
  check('fileMode: execute bit or shebang gives 0755', fileMode(0o100755, Buffer.from('x')) === '0755'
    && fileMode(0o100666, Buffer.from('#!/bin/sh')) === '0755' && fileMode(0o100666, Buffer.from('ab')) === '0644');

  // ---------------------------------------------------------------- two builds, one result
  const runs = [];
  for (const [i, reverse] of [[1, false], [2, true]]) {
    const root = makeTree(path.join(tmp, `tree${i}`), { reverse });
    runs.push({ root, ...(await assembleArtifact({ root, outDir: path.join(tmp, `out${i}`), release: RELEASE, prune: corePruneRules({ platform: 'linux', arch: 'x64' }), buildIdFile: 'apps/control-plane/.next/BUILD_ID' })) });
  }
  const [a, b] = runs;
  const bytesA = fs.readFileSync(a.tarball);
  check('the tarball is byte-identical across two builds', bytesA.equals(fs.readFileSync(b.tarball)) && a.sha256 === b.sha256);
  check('the manifest asset is byte-identical too', fs.readFileSync(a.manifestFile).equals(fs.readFileSync(b.manifestFile)));
  check('the outputs are named for the platform', path.basename(a.tarball) === ARTIFACT
    && path.basename(a.manifestFile) === 'dodd-core-1.2.3-linux-x64.dodd-release.json' && path.basename(a.sumsFile) === `${ARTIFACT}.sha256`);
  check('the .sha256 file has SHA256SUMS lines for the tarball and the manifest asset', fs.readFileSync(a.sumsFile, 'utf8')
    === `${sha(bytesA)}  ${ARTIFACT}\n${sha(fs.readFileSync(a.manifestFile))}  dodd-core-1.2.3-linux-x64.dodd-release.json\n`);
  check('the gzip header has mtime 0 and OS byte 255', bytesA.readUInt32LE(4) === 0 && bytesA[9] === 255);

  const m = a.manifest;
  check('the manifest is valid', validateManifest(m).length === 0, validateManifest(m));
  check('the manifest names the release', m.schema === 'dodd.release/1' && m.tag === 'v1.2.3' && m.commit === RELEASE.commit
    && m.platform === 'linux' && m.arch === 'x64' && m.node.abi === '137' && m.buildId === 'fixture-build-1' && m.artifact === ARTIFACT);
  const pruned = new Set(['.github/workflows/ci.yml', 'apps/control-plane/e2e/run.mjs', 'apps/control-plane/.next/cache/webpack/0.pack', 'apps/control-plane/.next/trace', 'apps/control-plane/.next/server/route-cache/APP_ROUTE/0a1b/$/icon.svg.body', 'node_modules/.modules.yaml', 'node_modules/.pnpm/lock.yaml']);
  const shipped = Object.keys(FILES).filter((p) => !pruned.has(p) && !p.includes('/@next/swc-')).sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
  check('manifest completeness: exactly the shipped files', eq(m.files.map((f) => f.path), shipped), m.files.map((f) => f.path));
  check('every file entry has its size and SHA-256', m.files.every((f) => f.size === Buffer.byteLength(FILES[f.path]) && f.sha256 === sha(Buffer.from(FILES[f.path]))));
  check('modes: the script is 0755, the rest 0644', m.files.every((f) => f.mode === (f.path === 'ops/run.sh' ? '0755' : '0644')));
  check('the link list holds the workspace link', eq(m.links, LINKS), m.links);
  check('the prune list names every pruned path by rule', eq(m.pruned, [
    { rule: 'workflows', paths: ['.github/workflows'] },
    { rule: 'e2e', paths: ['apps/control-plane/e2e'] },
    { rule: 'next-cache', paths: ['apps/control-plane/.next/cache'] },
    { rule: 'next-trace', paths: ['apps/control-plane/.next/trace'] },
    { rule: 'next-route-cache', paths: ['apps/control-plane/.next/server/route-cache'] },
    { rule: 'pnpm-state', paths: ['node_modules/.modules.yaml', 'node_modules/.pnpm'] },
    { rule: 'next-swc', paths: ['apps/control-plane/node_modules/@next/swc-linux-x64-musl', 'node_modules/@next/swc-darwin-arm64', 'node_modules/@next/swc-linux-x64-gnu', 'node_modules/@next/swc-win32-x64-msvc'] },
  ]), m.pruned);
  check('native lists the native binary only', eq(m.native, ['node_modules/better-sqlite3/build/Release/better_sqlite3.node']));
  check('pruned paths are gone from the tree', !fs.existsSync(path.join(a.root, '.github', 'workflows')) && !fs.existsSync(path.join(a.root, 'node_modules', '@next', 'swc-linux-x64-gnu'))
    && fs.existsSync(path.join(a.root, '.github', 'pull_request_template.md')));
  check('the tree carries its manifest', fs.readFileSync(path.join(a.root, MANIFEST_FILE), 'utf8') === manifestJson(m));

  const entries = readTar(zlib.gunzipSync(bytesA));
  check('tar entries: the files plus the manifest, sorted, files only', eq(entries.map((e) => e.path), [...shipped, MANIFEST_FILE].sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y))))
    && entries.every((e) => e.type === 'file'), entries.map((e) => `${e.type} ${e.path}`));
  check('tar headers: fixed mtime, uid/gid 0, no user name', entries.every((e) => e.mtime === RELEASE.sourceDateEpoch && e.uid === 0 && e.gid === 0 && e.uname === ''));
  check('tar modes match the manifest', entries.filter((e) => e.path !== MANIFEST_FILE).every((e) => e.mode === parseInt(m.files.find((f) => f.path === e.path).mode, 8)));
  check('long and non-ASCII paths survive (ustar prefix and PAX)', [LONG, LONGER, 'docs/café.md'].every((p) => entries.find((e) => e.path === p)?.data.toString() === FILES[p]));
  check('the manifest inside the tarball is the asset', entries.find((e) => e.path === MANIFEST_FILE).data.equals(fs.readFileSync(a.manifestFile)));

  // ---------------------------------------------------------------- extract and verify
  const x = path.join(tmp, 'extracted');
  writeEntries(x, entries);
  for (const l of m.links) createLink(x, l);
  let v = verifyTree(x, m);
  check('the extracted tree with its links verifies', v.ok, v);
  fs.writeFileSync(path.join(x, RECEIPT_FILE), '{}\n');
  check('the receipt beside the manifest is not an extra file', verifyTree(x, m).ok);
  const at = (rel) => path.join(x, ...rel.split('/'));
  fs.writeFileSync(at('README.md'), 'tampered\n');
  v = verifyTree(x, m);
  check('a changed file is caught', !v.ok && eq(v.changed, [{ path: 'README.md', why: 'content' }]), v);
  fs.writeFileSync(at('README.md'), FILES['README.md']);
  fs.rmSync(at('ops/tool.mjs'));
  fs.writeFileSync(at('ops/extra.mjs'), 'x\n');
  v = verifyTree(x, m);
  check('a missing and an extra file are caught', !v.ok && eq(v.missing, ['ops/tool.mjs']) && eq(v.extra, ['ops/extra.mjs']), v);
  fs.writeFileSync(at('ops/tool.mjs'), FILES['ops/tool.mjs']);
  fs.rmSync(at('ops/extra.mjs'));
  removeTree(at(LINKS[0].path));
  v = verifyTree(x, m);
  check('a missing link is caught (and removing it left its target alone)', !v.ok && eq(v.links.missing, [LINKS[0].path]) && fs.existsSync(at('packages/core-lib/src/index.mjs')), v);
  createLink(x, LINKS[0]);
  fs.writeFileSync(at(m.native[0]), 'replaced by ensure-native\n');
  v = verifyTree(x, m);
  const repairedSha = sha(Buffer.from('replaced by ensure-native\n'));
  check('a replaced native binary fails unless the receipt names its hash', !v.ok && eq(v.nativeChanged, m.native)
    && verifyTree(x, m, { repaired: { [m.native[0]]: repairedSha } }).ok && !verifyTree(x, m, { repaired: { [m.native[0]]: sha(Buffer.from('other')) } }).ok, v);
  fs.writeFileSync(at(m.native[0]), FILES[m.native[0]]);
  if (!WIN) {
    fs.chmodSync(at('ops/tool.mjs'), 0o755);
    v = verifyTree(x, m);
    check('a changed mode is caught off Windows', !v.ok && eq(v.changed, [{ path: 'ops/tool.mjs', why: 'mode' }]), v);
    fs.chmodSync(at('ops/tool.mjs'), 0o644);
  }
  check('the restored tree verifies again', verifyTree(x, m).ok);
  const ownSha = sha(fs.readFileSync(at(MANIFEST_FILE)));
  check('a pinned manifest digest passes on the untouched tree', verifyTree(x, m, { manifestSha256: ownSha }).manifestFile === 'ok' && verifyTree(x, m, { manifestSha256: ownSha }).ok);
  const ownBytes = fs.readFileSync(at(MANIFEST_FILE));
  fs.writeFileSync(at(MANIFEST_FILE), manifestJson({ ...m, buildId: 'swapped' }));
  v = verifyTree(x, m, { manifestSha256: ownSha });
  check('a replaced dodd-release.json is caught with the pinned digest', !v.ok && v.manifestFile === 'changed', v);
  fs.rmSync(at(MANIFEST_FILE));
  check('a missing dodd-release.json is caught with the pinned digest', verifyTree(x, m, { manifestSha256: ownSha }).manifestFile === 'missing');
  fs.writeFileSync(at(MANIFEST_FILE), ownBytes);
  fs.mkdirSync(at('ops/empty'));
  v = verifyTree(x, m);
  check('an extra empty folder is caught', !v.ok && eq(v.extraDirs, ['ops/empty']), v);
  fs.rmdirSync(at('ops/empty'));
  check('and the tree verifies once it is gone', verifyTree(x, m).ok);
  check('a hostile archive path is refused', throws(() => writeEntries(path.join(tmp, 'evil'), [{ path: '../evil.txt', type: 'file', data: Buffer.from('x'), mode: 0o644 }]), /unsafe path/));

  // ---------------------------------------------------------------- --keep-swc, refusals, validation
  const keep = makeTree(path.join(tmp, 'keep'));
  const k = await assembleArtifact({ root: keep, outDir: path.join(tmp, 'out-keep'), release: RELEASE, prune: corePruneRules({ platform: 'linux', arch: 'x64', keepSwc: true }) });
  check('--keep-swc keeps the target platform compiler only', eq(k.manifest.pruned.find((p) => p.rule === 'next-swc').paths, ['node_modules/@next/swc-darwin-arm64', 'node_modules/@next/swc-win32-x64-msvc'])
    && k.manifest.files.some((f) => f.path === 'node_modules/@next/swc-linux-x64-gnu/swc.node') && k.manifest.buildId === null);

  const out = makeTree(path.join(tmp, 'outside-link'));
  fs.mkdirSync(path.join(tmp, 'elsewhere'));
  fs.symlinkSync(path.join(tmp, 'elsewhere'), path.join(out, 'node_modules', 'escape'), WIN ? 'junction' : 'dir');
  let refused = null;
  try {
    await assembleArtifact({ root: out, outDir: path.join(tmp, 'out-bad'), release: RELEASE });
  } catch (e) {
    refused = e.message;
  }
  check('a link leaving the tree refuses the build', /node_modules\/escape \(points outside the tree\)/.test(refused || ''), refused);
  check('no artifact is written after a refusal', !fs.existsSync(path.join(tmp, 'out-bad', ARTIFACT)));

  const bad = (patch) => validateManifest({ ...structuredClone(m), ...patch });
  check('validate: wrong tag', bad({ tag: 'v9.9.9' }).some((e) => /tag/.test(e)));
  check('validate: unsorted files', bad({ files: [...m.files].reverse() }).some((e) => /sorted/.test(e)));
  check('validate: unsafe file path', bad({ files: [{ ...m.files[0], path: '../x' }], totals: { files: 1, bytes: m.files[0].size }, native: [] }).some((e) => /unsafe/.test(e)));
  check('validate: a link over a file', bad({ links: [{ path: 'ops', target: 'packages', type: 'dir' }] }).some((e) => /overlaps/.test(e)));
  check('validate: totals', bad({ totals: { files: 1, bytes: 1 } }).some((e) => /totals/.test(e)));
  check('validate: a core needs a platform', bad({ platform: null, arch: null, artifact: 'dodd-core-1.2.3.tar.gz' }).some((e) => /core artifact/.test(e)));
  const pack = createManifest({ kind: 'pack', name: 'dodd-pack-demo', repo: 'Dodd-Zone/dodd-pack-demo', version: '0.3.0', commit: 'cd'.repeat(20), sourceDateEpoch: 1 }, { files: m.files.slice(0, 2) });
  check('a platform-neutral pack manifest is valid', validateManifest(pack).length === 0 && pack.artifact === 'dodd-pack-demo-0.3.0.tar.gz', validateManifest(pack));
  check('a manifest from the future (extra keys) still validates', bad({ signatures: [] }).length === 0);
  check('verifyTree reports an invalid manifest instead of checking', verifyTree(x, { ...m, schema: 'dodd.release/2' }).invalid.length === 1);

  check('NEXT_PUBLIC_* refuses the build', buildEnvProblems({ NEXT_PUBLIC_X: '1' }).length === 1 && buildEnvProblems({ PATH: 'x' }).length === 0);
  check('parseArgs: --tag is required', throws(() => parseArgs(['--out', 'o']), /--tag/));
  check('parseArgs: --no-install needs --no-build', throws(() => parseArgs(['--tag', 'v1.0.0', '--out', 'o', '--no-install']), /--no-build/));

  // ---------------------------------------------------------------- hostile archives (council round 1)
  /** One header with a raw size field (a string, or bytes for base-256) and a valid checksum. */
  const rawHeader = (name, size, type = '0') => {
    const h = Buffer.alloc(512);
    h.write(name, 0, 'utf8');
    h.write('0000644\0', 100, 'ascii');
    h.write('0000000\0', 108, 'ascii');
    h.write('0000000\0', 116, 'ascii');
    if (Buffer.isBuffer(size)) size.copy(h, 124);
    else h.write(size, 124, 'ascii');
    h.write('00000000000\0', 136, 'ascii');
    h.write('        ', 148, 'ascii');
    h.write(type, 156, 'ascii');
    h.write('ustar\0', 257, 'ascii');
    h.write('00', 263, 'ascii');
    let sum = 0;
    for (const byte of h) sum += byte;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    return h;
  };
  const block = (text = '') => {
    const b = Buffer.alloc(512);
    b.write(text);
    return b;
  };
  const END = Buffer.alloc(1024);
  const tarThrows = (buf, re, opts) => throws(() => readTar(buf, opts), re);
  check('tar: a negative size (type g) throws instead of looping', tarThrows(Buffer.concat([rawHeader('g', '-0001000', 'g'), END]), /size field is not an octal/));
  check('tar: a negative size (file) throws instead of allocating', tarThrows(Buffer.concat([rawHeader('a.txt', '-0001000'), END]), /size field is not an octal/));
  check('tar: a non-octal size throws', tarThrows(Buffer.concat([rawHeader('a.txt', '0000000zz00'), block('x'), END]), /not an octal/));
  check('tar: a base-256 size throws', tarThrows(Buffer.concat([rawHeader('a.txt', Buffer.from([0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0])), block('x'), END]), /not an octal/));
  check('tar: an 8 GB size throws', tarThrows(Buffer.concat([rawHeader('a.txt', '77777777777'), block('x'), END]), /limit/));
  check('tar: a size over the caller limit throws', tarThrows(Buffer.concat([rawHeader('a.txt', '00000000020'), block('x'), END]), /limit/, { maxEntryBytes: 8 }));
  check('tar: truncated data throws (2000 declared, 188 present)', tarThrows(Buffer.concat([rawHeader('a.txt', '00000003720'), Buffer.alloc(188, 0x61)]), /truncated/));
  check('tar: no end-of-archive marker throws', tarThrows(Buffer.concat([rawHeader('a.txt', '00000000001'), block('x')]), /end-of-archive/));
  check('tar: half an end marker throws', tarThrows(Buffer.concat([rawHeader('a.txt', '00000000001'), block('x'), Buffer.alloc(512)]), /end-of-archive/));
  check('tar: a well-formed archive still reads', readTar(Buffer.concat([rawHeader('a.txt', '00000000001'), block('x'), END]))[0]?.data.toString() === 'x');
  const paxOf = (rec) => Buffer.concat([rawHeader('PaxHeader', Buffer.byteLength(rec).toString(8).padStart(11, '0'), 'x'), block(rec), rawHeader('a.txt', '00000000001'), block('x'), END]);
  check('tar: a PAX length past its record throws', tarThrows(paxOf('99 path=b\n'), /bad PAX record/));
  check('tar: a zero or negative PAX length throws', tarThrows(paxOf('0 path=b\n'), /bad PAX record/) && tarThrows(paxOf('-5 path=b\n'), /bad PAX record/));
  check('tar: a PAX record without its newline throws', tarThrows(paxOf('10 path=bb'), /bad PAX record/));
  check('tar: a PAX size record is refused', tarThrows(paxOf('11 size=99\n'), /PAX size/));
  check('tar: a good PAX path is used', readTar(paxOf('10 path=b\n'))[0]?.path === 'b');

  const fresh = (n) => path.join(tmp, `extract-${n}`);
  const fileEntry = (p, data = 'x', mode = 0o644) => ({ path: p, type: 'file', data: Buffer.from(data), mode });
  const outside = path.join(tmp, 'outside');
  fs.mkdirSync(outside);
  const busy = fresh('busy');
  fs.mkdirSync(busy);
  fs.symlinkSync(outside, path.join(busy, 'lnk'), WIN ? 'junction' : 'dir');
  check('writeEntries refuses a folder that is not empty (a link in it cannot redirect a write)', throws(() => writeEntries(busy, [fileEntry('lnk/pwned')]), /not empty/)
    && !fs.existsSync(path.join(outside, 'pwned')));
  check('writeEntries refuses a duplicate entry', throws(() => writeEntries(fresh('dup'), [fileEntry(MANIFEST_FILE, 'a'), fileEntry(MANIFEST_FILE, 'b')]), /duplicate/));
  check('writeEntries refuses names that differ only in case', throws(() => writeEntries(fresh('case'), [fileEntry('A.txt'), fileEntry('a.txt')]), /only in case/)
    && throws(() => writeEntries(fresh('case2'), [fileEntry('Dir/x'), fileEntry('dir/y')]), /only in case/));
  check('writeEntries refuses a file that is also a folder', throws(() => writeEntries(fresh('fd'), [fileEntry('a'), fileEntry('a/b')]), /duplicate/));
  check('writeEntries refuses an archive that carries the receipt', throws(() => writeEntries(fresh('rcpt'), [fileEntry(RECEIPT_FILE)]), /only the installer/));
  check('a colon anywhere is unsafe (NTFS alternate data streams)', !isSafeRelPath('pkg/index.js:payload') && !isSafeRelPath('a:b/c')
    && throws(() => writeEntries(fresh('ads'), [fileEntry('pkg/index.js:payload')]), /unsafe path/));
  check('writeEntries refuses the receipt name in any case', throws(() => writeEntries(fresh('rcpt2'), [fileEntry('.DODD-release-receipt.json')]), /only the installer/));
  check('writeEntries writes nothing when it refuses', !fs.existsSync(fresh('dup')) && !fs.existsSync(fresh('case')));
  if (!WIN) {
    writeEntries(fresh('modes'), [fileEntry('suid', 'x', 0o4777), fileEntry('private', 'x', 0o600)]);
    check('writeEntries maps modes to 0755 and 0644', (fs.statSync(path.join(fresh('modes'), 'suid')).mode & 0o7777) === 0o755
      && (fs.statSync(path.join(fresh('modes'), 'private')).mode & 0o7777) === 0o644);
  }

  const withLinks = (links) => validateManifest({ ...structuredClone(m), links });
  check('validate: a link inside another link is refused', withLinks([{ path: 'a/b/l1', target: '../c', type: 'dir' }, { path: 'a/b/l1/z', target: '../../c', type: 'dir' }]).some((e) => /inside or points through/.test(e)));
  check('validate: the reported escape (a/b/l1 -> .., a/b/l1/b/l1/x -> ../../..) is refused', withLinks([{ path: 'a/b/l1', target: '..', type: 'dir' }, { path: 'a/b/l1/b/l1/x', target: '../../..', type: 'dir' }]).length > 0);
  check('validate: a link pointing through another link is refused', withLinks([{ path: 'a/b/l1', target: '../c', type: 'dir' }, { path: 'q', target: 'a/b/l1/x', type: 'dir' }]).some((e) => /points through/.test(e)));
  check('validate: .. after a name in a target is refused', linkDestination({ path: 'q', target: 'a/b/l1/../..' }) === null && linkDestination({ path: 'q', target: 'a/./b' }) === null);
  check('validate: buildId and pruned formats', bad({ buildId: '../x y' }).some((e) => /buildId/.test(e)) && bad({ pruned: [{ rule: 'X Y', paths: [] }] }).some((e) => /pruned/.test(e)));

  // The build machine's paths must not ship: JSON-escaped, forward-slash and lower-case spellings are all caught.
  // Built at run time so the leak scan's user-path rule does not read the fixture as a real path.
  const fakeHome = ['C:', 'Users', 'builder'].join('\\');
  const leaky = makeTree(path.join(tmp, 'leaky'));
  fs.writeFileSync(path.join(leaky, 'apps', 'control-plane', '.next', 'server', 'app', 'route.js'), `const p = ${JSON.stringify(`${fakeHome}\\work\\page.tsx`)};\n`);
  // A native module built on this machine embeds its build path among NUL bytes; a UTF-16 file spells it in two-byte units.
  fs.writeFileSync(path.join(leaky, 'node_modules', 'better-sqlite3', 'build', 'Release', 'local.node'), Buffer.concat([Buffer.alloc(64), Buffer.from(`${fakeHome}\\src\\x.pdb`), Buffer.alloc(64)]));
  fs.writeFileSync(path.join(leaky, 'docs', 'utf16.txt'), Buffer.from(`${fakeHome}\\notes`, 'utf16le'));
  fs.writeFileSync(path.join(leaky, 'ops', 'note.txt'), `${fakeHome.toLowerCase().replace(/\\/g, '/')}/x\n`);
  let leak = null;
  try {
    await assembleArtifact({ root: leaky, outDir: path.join(tmp, 'out-leaky'), release: RELEASE, forbidden: [{ label: 'home folder', values: [fakeHome] }] });
  } catch (e) {
    leak = e.message;
  }
  check('a shipped file with the home folder refuses the build', /4 shipped file\(s\) contain this machine's home folder/.test(leak || '') && /route\.js/.test(leak) && /local\.node/.test(leak) && /utf16\.txt/.test(leak) && !leak.includes(fakeHome), leak);
  check('nothing is written after a local-path refusal', !fs.existsSync(path.join(tmp, 'out-leaky', ARTIFACT)));
  check('localPaths: none in CI or with --allow-local-paths', localPaths({ env: { CI: 'true' }, work: 'w' }).length === 0 && localPaths({ env: {}, allow: true, work: 'w' }).length === 0);
  const posixHome = ['', 'home', 'bob'].join('/');
  check('localPaths: home, user name as a folder, work folder', eq(localPaths({ env: {}, work: '/tmp/w', home: posixHome, user: 'bob' }),
    [{ label: 'home folder', values: [posixHome] }, { label: 'user name', values: ['\\bob\\', '/bob/'] }, { label: 'work folder', values: ['/tmp/w'] }]));

  // ---------------------------------------------------------------- the CLI on a fixture git repo
  const repo = path.join(tmp, 'repo');
  const g = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=selftest@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z', GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z' },
  }).trim();
  const repoFiles = { 'package.json': '{"version":"1.2.3"}\n', 'ops/x.sh': '#!/bin/sh\n', '.github/workflows/ci.yml': 'on: push\n', 'apps/control-plane/e2e/a.mjs': 'e2e\n', 'README.md': 'repo\n' };
  for (const [rel, text] of Object.entries(repoFiles)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  g('init', '-q', '-b', 'main');
  g('add', '-A');
  g('update-index', '--chmod=+x', 'ops/x.sh');
  g('commit', '-q', '-m', 'fixture');
  g('tag', 'v1.2.3');
  g('tag', 'v9.9.9');
  g('branch', 'v4.0.0'); // a branch, not a tag: must not be taken for a release
  const commit = g('rev-parse', 'HEAD');
  // A second release whose files hold this machine's home folder (the local-path scan).
  fs.writeFileSync(path.join(repo, 'package.json'), '{"version":"1.3.0"}\n');
  fs.writeFileSync(path.join(repo, 'paths.txt'), `built in ${os.homedir()}\n`);
  g('add', '-A');
  g('commit', '-q', '-m', 'second');
  g('tag', 'v1.3.0');
  g('config', 'core.autocrlf', 'true'); // as on GitHub's Windows runners: the export must still be LF
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('NEXT_PUBLIC_') && key !== 'CI'));
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, '--repo', repo, ...args], { encoding: 'utf8', env: baseEnv });
  const name = `dodd-core-1.2.3-${process.platform}-${process.arch}.tar.gz`;
  const work = path.join(tmp, 'cli-work');
  const r1 = cli('--tag', 'v1.2.3', '--out', path.join(tmp, 'cli1'), '--no-install', '--no-build', '--work', work);
  const r2 = cli('--tag', 'v1.2.3', '--out', path.join(tmp, 'cli2'), '--no-install', '--no-build');
  check('the CLI builds a tree-only artifact', r1.status === 0 && r2.status === 0, `${r1.stdout}${r1.stderr}${r2.stderr}`);
  const t1 = fs.readFileSync(path.join(tmp, 'cli1', name));
  check('two CLI runs give byte-identical tarballs', t1.equals(fs.readFileSync(path.join(tmp, 'cli2', name))));
  check('the CLI prints the SHA256SUMS line', r1.stdout.includes(`${sha(t1)}  ${name}`));
  check('the CLI deletes its work folder', !fs.existsSync(work));
  const cm = JSON.parse(fs.readFileSync(path.join(tmp, 'cli1', name.replace('.tar.gz', '.dodd-release.json')), 'utf8'));
  check('the CLI manifest: tag commit, commit time, this platform and Node', cm.commit === commit && cm.sourceDateEpoch === Date.parse('2026-01-02T03:04:05Z') / 1000
    && cm.platform === process.platform && cm.arch === process.arch && cm.node.abi === process.versions.modules && validateManifest(cm).length === 0);
  check('the CLI export drops workflows and e2e, keeps the rest', eq(cm.files.map((f) => f.path), ['README.md', 'ops/x.sh', 'package.json'])
    && eq(cm.pruned.map((p) => p.rule), ['workflows', 'e2e']) && cm.files.find((f) => f.path === 'ops/x.sh').mode === '0755');
  check('the export keeps LF line endings with core.autocrlf=true', cm.files.find((f) => f.path === 'README.md').sha256 === sha(Buffer.from('repo\n')));
  check('the default work folder has a fixed name and is removed', !fs.existsSync(path.join(os.tmpdir(), 'dodd-artifact', `1.2.3-${process.platform}-${process.arch}`)));
  let r = cli('--tag', 'v1.3.0', '--out', path.join(tmp, 'cli-leak'), '--no-install', '--no-build');
  check('the CLI refuses an artifact holding the home folder', r.status === 1 && /home folder/.test(r.stderr) && /paths\.txt/.test(r.stderr) && !r.stderr.includes(os.homedir()), r.stderr);
  r = cli('--tag', 'v1.3.0', '--out', path.join(tmp, 'cli-leak'), '--no-install', '--no-build', '--allow-local-paths');
  check('--allow-local-paths builds it anyway (local tests only), and says the scan was skipped', r.status === 0 && r.stdout.includes('local-path scan skipped (--allow-local-paths)'), r.stdout + r.stderr);
  r = spawnSync(process.execPath, [SCRIPT, '--repo', repo, '--tag', 'v1.3.0', '--out', path.join(tmp, 'cli-ci'), '--no-install', '--no-build'], { encoding: 'utf8', env: { ...baseEnv, CI: 'true' } });
  check('CI=true skips the scan, and says so', r.status === 0 && r.stdout.includes('local-path scan skipped (CI=true)'), r.stdout + r.stderr);
  r = cli('--tag', 'v9.9.9', '--out', path.join(tmp, 'cli3'), '--no-install', '--no-build');
  check('a tag whose package.json disagrees is refused', r.status === 1 && /package\.json at v9\.9\.9 says 1\.2\.3/.test(r.stderr), r.stderr);
  r = cli('--tag', 'v4.0.0', '--out', path.join(tmp, 'cli3'), '--no-install', '--no-build');
  check('a missing tag is refused, even with a branch of that name', r.status === 1 && /no tag v4\.0\.0/.test(r.stderr), r.stderr);
  r = spawnSync(process.execPath, [SCRIPT, '--repo', repo, '--tag', 'v1.2.3', '--out', path.join(tmp, 'cli3')], { encoding: 'utf8', env: { ...process.env, NEXT_PUBLIC_SITE: 'x' } });
  check('the CLI refuses with NEXT_PUBLIC_* set', r.status === 1 && /NEXT_PUBLIC_SITE/.test(r.stderr), r.stderr);
  r = cli('--tag', 'v1.2.3', '--out', path.join(tmp, 'cli3'), '--dry-run');
  check('--dry-run names the artifact and writes nothing', r.status === 0 && r.stdout.includes(name) && !fs.existsSync(path.join(tmp, 'cli3')), r.stdout + r.stderr);
} finally {
  removeTree(tmp);
}

console.log(`\nrelease-artifact selftest: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
