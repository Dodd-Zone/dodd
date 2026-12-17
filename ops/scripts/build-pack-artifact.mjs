#!/usr/bin/env node
// Build from Git objects only. Never run anything from the pack or copy its checkout.
// See docs/shipping.md for the independently rebuilt dist digest and dry runs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { createManifest, fileMode, manifestJson, MANIFEST_FILE, writeEntries, writeTarGz } from './lib/release-artifact.mjs';
import { assetNames, SUMS_ASSET } from './lib/release-fetch.mjs';
import { checkPackPaths, digest, MAX_PACK_BYTES, packIdentity, verifyPackAssets } from './lib/pack-artifact.mjs';

function snapshot(dir, { repo, tag, commit, dryRun }) {
  const git = (args, input) => execFileSync('git', ['--no-replace-objects', '-C', dir, ...args], {
    input, windowsHide: true, timeout: 30000, maxBuffer: MAX_PACK_BYTES, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const line = (...args) => git(args).toString().trim();
  const url = line('remote', 'get-url', 'origin');
  if (![repo, repo + '.git'].some((r) => url === 'https://github.com/' + r)) throw Error('wrong pack origin');
  if (line('rev-parse', '--verify', 'HEAD') !== commit) throw Error('wrong event commit');
  if (!dryRun) {
    const ref = 'refs/tags/' + tag;
    const tagObject = line('show-ref', '--verify', '--hash', ref);
    if (line('rev-parse', '--verify', tagObject + '^{commit}') !== commit) throw Error('release tag moved');
    const main = line('show-ref', '--verify', '--hash', 'refs/remotes/origin/main');
    git(['merge-base', '--is-ancestor', commit, main]);
  }
  const sourceDateEpoch = Number(line('show', '-s', '--format=%ct', commit));
  const tree = git(['ls-tree', '-rz', '--full-tree', commit]).toString().split('\0').slice(0, -1).map((row) => {
    const match = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(row);
    if (!match) throw Error('pack tree must contain only regular blobs');
    return { mode: match[1] === '100755' ? 0o755 : 0o644, oid: match[2], path: match[3] };
  });
  checkPackPaths(tree.map((f) => f.path));
  const blobs = git(['cat-file', '--batch'], tree.map((f) => f.oid + '\n').join(''));
  let offset = 0;
  const entries = tree.map((f) => {
    const end = blobs.indexOf(10, offset);
    const [oid, type, size] = blobs.toString('ascii', offset, end).split(' ');
    if (oid !== f.oid || type !== 'blob' || !/^\d+$/.test(size)) throw Error('invalid Git object');
    offset = end + 1 + Number(size);
    if (blobs[offset++] !== 10) throw Error('incomplete Git object');
    return { ...f, type: 'file', data: blobs.subarray(end + 1, offset - 1) };
  });
  return { sourceDateEpoch, entries };
}

export async function buildPack({ dir, out, repo, commit, tag, dryRun = false, dist }) {
  const expected = { repo, commit, tag };
  const { id, name, version } = packIdentity(expected);
  const { sourceDateEpoch, entries } = snapshot(dir, { ...expected, dryRun });
  const files = entries.map((e) => ({
    path: e.path, mode: fileMode(e.mode, e.data), size: e.data.length, sha256: digest(e.data),
  }));
  const bundled = files.filter((f) => f.path.startsWith('dist/')).map((f) => [f.path.slice(5), f.sha256]);
  if (bundled.length || ['github', 'worktree-monitoring'].includes(id)) {
    bundled.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    if (!bundled.length || digest(JSON.stringify(bundled)) !== dist) throw Error('missing or stale committed dist');
  } else if (dist) throw Error('unexpected dist digest');

  const manifest = createManifest({ kind: 'pack', name, repo, version, commit, sourceDateEpoch }, { files });
  const json = Buffer.from(manifestJson(manifest));
  const own = { path: MANIFEST_FILE, mode: '0644', size: json.length, sha256: digest(json) };
  const names = assetNames(manifest);
  const stage = fs.mkdtempSync(path.join(path.dirname(path.resolve(out)), '.pack-build-'));
  try {
    const root = path.join(stage, 'tree');
    const assets = path.join(stage, 'assets');
    fs.mkdirSync(assets);
    writeEntries(root, [...entries, { path: MANIFEST_FILE, mode: 0o644, type: 'file', data: json }]);
    const sum = await writeTarGz(root, [...files, own], path.join(assets, names.tarball), { mtime: sourceDateEpoch });
    fs.writeFileSync(path.join(assets, names.manifest), json);
    fs.writeFileSync(path.join(assets, SUMS_ASSET), sum + '  ' + names.tarball + '\n' + own.sha256 + '  ' + names.manifest + '\n');
    verifyPackAssets(assets, expected);
    fs.mkdirSync(out); // never merge with (or replace) existing output
    for (const file of [names.tarball, names.manifest, SUMS_ASSET]) fs.renameSync(path.join(assets, file), path.join(out, file));
    return manifest;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (isMainModule(import.meta.url)) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { dir: string, out: string, repo: string, commit: string, tag: string,
    dist: string, 'dry-run': { type: 'boolean' } } });
  const manifest = await buildPack({ ...values, dryRun: values['dry-run'] });
  console.log(values['dry-run'] ? 'dry run' : 'verified tag', manifest.artifact, manifest.commit, manifest.totals);
}
