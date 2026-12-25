// Offline pack consumer. The caller supplies an independently resolved release identity.
// No Git, pack imports, network, extraction or use of the producer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parsePackManifest, TRUSTED_SOURCES } from '../../../packages/core-lib/src/pack-host.mjs';
import catalog from '../../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };
import { MANIFEST_FILE, isSafeRelPath, readTar, tarHeaders, validateManifest } from './release-artifact.mjs';
import { assetNames, SUMS_ASSET } from './release-fetch.mjs';

export const MAX_PACK_BYTES = 64 * 1024 * 1024;
export const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

export function packIdentity({ repo, tag, commit }) {
  const id = Object.keys(catalog.packs).find((key) => {
    const { source, repo: name } = catalog.packs[key];
    return source === 'dodd-zone' && repo === TRUSTED_SOURCES[source].owner + '/' + name;
  });
  if (!id || typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag) ||
      typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) throw Error('invalid pack repository, tag or commit');
  return { id, name: catalog.packs[id].repo, version: tag.slice(1) };
}

// This is the tracked public pack layout, including its source and documentation.
// Fail on new roots, hidden state, Windows aliases and directory/file collisions.
const rootFiles = new Set(['.gitignore', '.gitattributes', '.leak-scan-allow.json', 'README.md',
  'LICENSE', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md', 'CLAUDE.fragment.md', 'package.json',
  'pnpm-lock.yaml', 'tsconfig.json', 'dodd.pack.yaml', '.github/workflows/ci.yml', '.github/workflows/leak-scan.yml',
  '.github/workflows/pack-release.yml']);
const directoryFile = /^(bin|changelog|dist|docs|modules|scripts|src|tools)\/.+\.(cjs|cmd|cs|html|jpg|json|md|mjs|png|ps1|svg|ts|txt|woff2|ya?ml)$/;
export function checkPackPaths(paths) {
  const seen = new Map();
  for (const p of paths) {
    if (!isSafeRelPath(p) || p.length > 240 || !(rootFiles.has(p) || directoryFile.test(p))) throw Error('unexpected pack path: ' + p);
    const parts = p.split('/');
    let prefix = '';
    for (const part of parts) {
      if ((!rootFiles.has(p) && !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)) ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|^(node_modules|dodd\.config\.yaml|dodd\.packs\.lock\.json|dodd-release\.json)$|\.$/i.test(part)) {
        throw Error('unsafe pack path: ' + p);
      }
      prefix += part;
      const key = prefix.toLowerCase();
      const old = seen.get(key);
      if (old && (old !== prefix + '/' || prefix === p)) throw Error('pack path collision: ' + p);
      seen.set(key, prefix === p ? prefix : prefix + '/');
      prefix += '/';
    }
  }
}

function asset(dir, file, limit) {
  const abs = path.join(dir, file);
  const stat = fs.lstatSync(abs);
  if (!stat.isFile() || stat.size > limit) throw Error('invalid asset: ' + file);
  return fs.readFileSync(abs);
}

export function verifyPackAssets(dir, expected) {
  const { id, name, version } = packIdentity(expected);
  const names = assetNames({ name, version });
  const json = asset(dir, names.manifest, 2 ** 20);
  const packed = asset(dir, names.tarball, MAX_PACK_BYTES);
  const sha256 = digest(packed);
  const manifestSha256 = digest(json);
  const sums = sha256 + '  ' + names.tarball + '\n' + manifestSha256 + '  ' + names.manifest + '\n';
  if (!asset(dir, SUMS_ASSET, 1024).equals(Buffer.from(sums))) throw Error('invalid SHA256SUMS');
  const m = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  if (validateManifest(m).length || m.kind !== 'pack' || m.name !== name || m.repo !== expected.repo ||
      m.version !== version || m.commit !== expected.commit || m.tag !== expected.tag ||
      [m.platform, m.arch, m.node, m.buildId].some((x) => x !== null) ||
      m.links.length || m.native.length || m.pruned.length || m.sourceDateEpoch > 0o77777777777) throw Error('invalid pack manifest or provenance');
  checkPackPaths(m.files.map((f) => f.path));

  // readTar accepts other tar dialects. For packs require the exact canonical headers,
  // order, modes, padding and terminator too (no ignored globals or second archive).
  const tar = zlib.gunzipSync(packed, { maxOutputLength: MAX_PACK_BYTES });
  const entries = readTar(tar, { maxTotalBytes: MAX_PACK_BYTES });
  const files = [...m.files, { path: MANIFEST_FILE, mode: '0644', size: json.length, sha256: manifestSha256 }]
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  if (entries.length !== files.length) throw Error('unexpected pack entry count');
  let offset = 0;
  const consume = (bytes) => {
    if (!tar.subarray(offset, offset + bytes.length).equals(bytes)) throw Error('noncanonical pack archive');
    offset += bytes.length;
  };
  const data = new Map();
  for (const [i, e] of entries.entries()) {
    const f = files[i];
    if (e.type !== 'file' || e.path !== f.path || e.size !== f.size || digest(e.data) !== f.sha256 ||
        (e.path === MANIFEST_FILE && !e.data.equals(json))) throw Error('pack entry mismatch: ' + f.path);
    for (const header of tarHeaders(f.path, f.size, parseInt(f.mode, 8), m.sourceDateEpoch)) consume(header);
    consume(e.data);
    consume(Buffer.alloc((512 - e.size % 512) % 512));
    data.set(e.path, e.data);
  }
  consume(Buffer.alloc(1024));
  if (offset !== tar.length) throw Error('trailing tar data');
  const parsed = parsePackManifest(data.get('dodd.pack.yaml')?.toString('utf8') ?? '');
  const pkg = JSON.parse(data.get('package.json')?.toString('utf8') ?? '{}');
  if (!parsed.ok || parsed.manifest.id !== id || parsed.manifest.version !== version ||
      pkg.name !== '@dodd/' + id || pkg.version !== version) throw Error('pack identity mismatch');
  for (const c of parsed.manifest.contributions) {
    for (const p of [c.entry, ...(c.files ?? [])].filter(Boolean)) {
      if (!(p.endsWith('/') ? files.some((f) => f.path.startsWith(p)) : data.has(p))) throw Error('missing contribution: ' + p);
    }
  }
  return { manifest: m, pack: parsed.manifest, entries, sha256, manifestSha256 };
}
