// Release artifacts: the `dodd-release.json` manifest (schema dodd.release/1), the
// prune rules, a deterministic tar.gz writer and reader, and the check of an
// installed tree against its manifest. build-artifact.mjs builds the core's artifact
// with it; the artifact runtime mode, fetch-and-verify, the versions layout and pack
// provenance read the same manifest. docs/shipping.md, "Release artifacts", has the
// schema and the rules.
//
// The manifest lists every shipped file (path, mode, size, SHA-256) and every link
// (the `@dodd/*` workspace packages after a hoisted install). Links are not in the
// tarball: the installer creates them (a junction on Windows, a symlink elsewhere).
// The tarball is reproducible: entries sorted by path, files only, every mtime the
// tag commit's time, modes 0644 or 0755, uid/gid 0, no user names, and a gzip
// header with mtime 0 and a fixed OS byte.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { once } from 'node:events';

export const RELEASE_SCHEMA = 'dodd.release/1';
export const MANIFEST_FILE = 'dodd-release.json';
/** Written by the installer beside the manifest; never part of the release. */
export const RECEIPT_FILE = '.dodd-release-receipt.json';
export const CORE_REPO = 'Dodd-Zone/dodd';
export const CORE_NAME = 'dodd-core';
/** Platforms the release builds (owner decision Q2). Others build on demand. */
export const PLATFORMS = Object.freeze(['win32-x64', 'linux-x64', 'darwin-arm64']);
export const NEXT_BUILD_ID = 'apps/control-plane/.next/BUILD_ID';
const MODES = new Set(['0644', '0755']);
const ROOT_ONLY = new Set([MANIFEST_FILE, RECEIPT_FILE]);

// ------------------------------------------------------------------ paths

/** `p` relative to `root` with forward slashes; `impl` is path.win32 or path.posix (default: this OS). */
export function relPosix(root, p, impl = path) {
  return impl.relative(root, p).split(impl.sep).join('/');
}

/** A manifest path: relative, forward slashes, no empty, `.` or `..` segment, no drive or NUL. */
export function isSafeRelPath(p) {
  if (typeof p !== 'string' || !p || /[\\\0]/.test(p) || p.startsWith('/') || /^[A-Za-z]:/.test(p)) return false;
  return p.split('/').every((s) => s && s !== '.' && s !== '..');
}

/** Where a manifest link points, as a path from the root, or null when it leaves the root. */
export function linkDestination(link) {
  if (!isSafeRelPath(link.path) || typeof link.target !== 'string' || /[\\\0]/.test(link.target) || link.target.startsWith('/')) return null;
  const to = path.posix.normalize(path.posix.join(path.posix.dirname(link.path), link.target));
  return isSafeRelPath(to) ? to : null;
}

const byPath = (a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function sha256File(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const chunk = Buffer.alloc(1 << 20);
    let n;
    while ((n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) h.update(chunk.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

/** 0755 when the file has an execute bit (POSIX) or starts with `#!` (any OS); else 0644. */
export function fileMode(statMode, head) {
  return statMode & 0o111 || (head[0] === 0x23 && head[1] === 0x21) ? '0755' : '0644';
}

// ------------------------------------------------------------------ prune

/** Does `rel` (a POSIX path) match `pattern`? `*` matches within a segment, `**` any number of segments. */
export function globMatch(pattern, rel) {
  const p = pattern.split('/');
  const s = rel.split('/');
  const seg = (a, b) => new RegExp(`^${a.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`).test(b);
  const m = (i, j) => {
    if (i === p.length) return j === s.length;
    if (p[i] === '**') return m(i + 1, j) || (j < s.length && m(i, j + 1));
    return j < s.length && seg(p[i], s[j]) && m(i + 1, j + 1);
  };
  return m(0, 0);
}

/**
 * What the core's artifact leaves out. `keep(rel)` spares a match. With `keepSwc`, the
 * Next compiler for the target platform stays (a `--keep-swc` build for a runtime
 * path that compiles); the other platforms' compilers always go.
 */
export function corePruneRules({ platform = process.platform, arch = process.arch, keepSwc = false } = {}) {
  return [
    { id: 'workflows', pattern: '.github/workflows' },
    { id: 'e2e', pattern: 'apps/control-plane/e2e' },
    { id: 'next-cache', pattern: 'apps/control-plane/.next/cache' },
    // pnpm's install state: absolute store and build paths and a timestamp; nothing reads it at run time.
    { id: 'pnpm-state', pattern: 'node_modules/.modules.yaml' },
    { id: 'pnpm-state', pattern: 'node_modules/.pnpm' },
    {
      id: 'next-swc',
      pattern: '**/node_modules/@next/swc-*',
      keep: keepSwc ? (rel) => path.posix.basename(rel).startsWith(`swc-${platform}-${arch}`) : undefined,
    },
  ];
}

/** Delete a file or folder; links are unlinked, never followed (junctions included). */
export function removeTree(abs) {
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return;
  }
  if (st.isDirectory() && !st.isSymbolicLink()) {
    for (const name of fs.readdirSync(abs)) removeTree(path.join(abs, name));
    fs.rmdirSync(abs);
    return;
  }
  try {
    fs.unlinkSync(abs);
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    fs.chmodSync(abs, 0o666); // a read-only file on Windows
    fs.unlinkSync(abs);
  }
}

/** Remove everything the rules match. Returns [{ rule, paths }] for the rules that matched, paths sorted. */
export function pruneTree(root, rules) {
  const hits = new Map();
  const visit = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      const rel = relPosix(root, abs);
      const rule = rules.find((r) => globMatch(r.pattern, rel) && !r.keep?.(rel));
      if (rule) {
        removeTree(abs);
        hits.set(rule.id, [...(hits.get(rule.id) || []), rel]);
        continue;
      }
      const st = fs.lstatSync(abs);
      if (st.isDirectory() && !st.isSymbolicLink()) visit(abs);
    }
  };
  visit(root);
  return [...new Set(rules.map((r) => r.id))].filter((id) => hits.has(id)).map((id) => ({ rule: id, paths: hits.get(id).sort() }));
}

// ------------------------------------------------------------------ scan

function readLink(root, rootReal, abs) {
  const rel = relPosix(root, abs);
  let real;
  try {
    real = fs.realpathSync.native(abs);
  } catch {
    return { path: rel, error: 'broken link' };
  }
  const to = relPosix(rootReal, real);
  if (!isSafeRelPath(to)) return { path: rel, error: 'points outside the tree' };
  const type = fs.statSync(abs).isDirectory() ? 'dir' : 'file';
  return { path: rel, target: path.posix.relative(path.posix.dirname(rel), to), type };
}

/**
 * Every file and link under `root`, without following links: { files: [{ path, abs }],
 * links: [{ path, target, type } | { path, error }] }, both sorted by path. The
 * manifest and the receipt at the root are not part of the tree.
 */
export function scanTree(root) {
  const rootReal = fs.realpathSync.native(root);
  const files = [];
  const links = [];
  const visit = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const abs = path.join(dir, name);
      const rel = relPosix(root, abs);
      if (ROOT_ONLY.has(rel)) continue;
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) links.push(readLink(root, rootReal, abs));
      else if (st.isDirectory()) visit(abs);
      else if (st.isFile()) files.push({ path: rel, abs });
      else links.push({ path: rel, error: 'not a file, folder or link' });
    }
  };
  visit(root);
  return { files: files.sort(byPath), links: links.sort(byPath) };
}

/** { path, mode, size, sha256 } of one scanned file. */
export function describeFile({ path: rel, abs }) {
  const buf = fs.readFileSync(abs);
  return { path: rel, mode: fileMode(fs.statSync(abs).mode, buf), size: buf.length, sha256: sha256(buf) };
}

// ------------------------------------------------------------------ manifest

/** The tarball's file name: `<name>-<version>-<platform>-<arch>.tar.gz`, or `<name>-<version>.tar.gz` when platform-neutral (packs). */
export function artifactFileName({ name, version, platform, arch }) {
  return platform ? `${name}-${version}-${platform}-${arch}.tar.gz` : `${name}-${version}.tar.gz`;
}

/**
 * The manifest object, keys in schema order. `release` holds kind, name, repo,
 * version, commit, sourceDateEpoch, platform, arch, node; the tag is `v<version>`.
 */
export function createManifest(release, { files, links = [], pruned = [], buildId = null }) {
  const sorted = [...files].sort(byPath);
  return {
    schema: RELEASE_SCHEMA,
    kind: release.kind,
    name: release.name,
    repo: release.repo,
    version: release.version,
    tag: `v${release.version}`,
    commit: release.commit,
    sourceDateEpoch: release.sourceDateEpoch,
    platform: release.platform ?? null,
    arch: release.arch ?? null,
    node: release.node ?? null,
    buildId,
    artifact: artifactFileName(release),
    links: [...links].sort(byPath).map((l) => ({ path: l.path, target: l.target, type: l.type })),
    native: sorted.filter((f) => f.path.endsWith('.node')).map((f) => f.path),
    pruned,
    files: sorted.map((f) => ({ path: f.path, mode: f.mode, size: f.size, sha256: f.sha256 })),
    totals: { files: sorted.length, bytes: sorted.reduce((n, f) => n + f.size, 0) },
  };
}

/** The bytes written to `dodd-release.json` (inside the tarball and as its own asset). */
export const manifestJson = (m) => `${JSON.stringify(m, null, 2)}\n`;

/** Schema errors of a manifest (empty when valid). Unknown extra keys are allowed (readers ignore them). */
export function validateManifest(m) {
  const errors = [];
  const bad = (msg) => errors.push(msg);
  if (!m || typeof m !== 'object') return ['not an object'];
  if (m.schema !== RELEASE_SCHEMA) bad(`schema is not ${RELEASE_SCHEMA}`);
  if (!['core', 'pack'].includes(m.kind)) bad('kind is not core or pack');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(m.name || '')) bad('bad name');
  if (!/^[\w.-]+\/[\w.-]+$/.test(m.repo || '')) bad('bad repo');
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(m.version || '')) bad('bad version');
  if (m.tag !== `v${m.version}`) bad('tag is not v<version>');
  if (!/^[0-9a-f]{40}$/.test(m.commit || '')) bad('commit is not a full SHA-1');
  if (!Number.isInteger(m.sourceDateEpoch) || m.sourceDateEpoch < 0) bad('bad sourceDateEpoch');
  if ((m.platform === null) !== (m.arch === null)) bad('platform and arch must both be set or both null');
  else if (m.platform !== null && !(/^[a-z0-9]+$/.test(`${m.platform}`) && /^[a-z0-9]+$/.test(`${m.arch}`))) bad('bad platform or arch');
  if (m.kind === 'core' && (m.platform === null || !m.node)) bad('a core artifact needs platform, arch and node');
  if (m.node !== null && (typeof m.node?.version !== 'string' || typeof m.node?.abi !== 'string')) bad('node needs version and abi');
  if (m.buildId !== null && typeof m.buildId !== 'string') bad('buildId must be a string or null');
  if (m.artifact !== artifactFileName(m)) bad('artifact name does not match name, version, platform and arch');
  const files = Array.isArray(m.files) ? m.files : (bad('files is not a list'), []);
  const links = Array.isArray(m.links) ? m.links : (bad('links is not a list'), []);
  const sortedUnique = (list) => list.every((x, i) => i === 0 || byPath(list[i - 1], x) < 0);
  if (!sortedUnique(files)) bad('files are not sorted and unique');
  if (!sortedUnique(links)) bad('links are not sorted and unique');
  for (const f of files) {
    if (!isSafeRelPath(f.path) || ROOT_ONLY.has(f.path)) bad(`unsafe file path ${JSON.stringify(f.path)}`);
    else if (!MODES.has(f.mode) || !Number.isInteger(f.size) || f.size < 0 || !/^[0-9a-f]{64}$/.test(f.sha256 || '')) bad(`bad file entry ${f.path}`);
  }
  const filePaths = new Set(files.map((f) => f.path));
  for (const l of links) {
    if (!linkDestination(l) || !['dir', 'file'].includes(l.type)) bad(`bad link ${JSON.stringify(l.path)}`);
    else if (files.some((f) => f.path === l.path || f.path.startsWith(`${l.path}/`))) bad(`link ${l.path} overlaps a file`);
  }
  if (!Array.isArray(m.native) || m.native.some((p) => !filePaths.has(p))) bad('native lists a path that is not a file');
  if (!Array.isArray(m.pruned)) bad('pruned is not a list');
  const bytes = files.reduce((n, f) => n + (f.size || 0), 0);
  if (m.totals?.files !== files.length || m.totals?.bytes !== bytes) bad('totals do not match files');
  return errors;
}

export function readManifest(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8'));
}

/**
 * Check an installed tree against its manifest, offline. Returns { ok, invalid, missing,
 * extra, changed, nativeChanged, links: { missing, wrong, extra } }. A changed file listed
 * in `native` (a binary ensure-native may replace) fails only without `allowNative`.
 * Modes are compared only off Windows, which has no execute bit.
 */
export function verifyTree(root, manifest, { allowNative = false, checkModes = process.platform !== 'win32' } = {}) {
  const invalid = validateManifest(manifest);
  const res = { ok: false, invalid, missing: [], extra: [], changed: [], nativeChanged: [], links: { missing: [], wrong: [], extra: [] } };
  if (invalid.length) return res;
  const { files, links } = scanTree(root);
  const onDisk = new Map(files.map((f) => [f.path, f]));
  const native = new Set(manifest.native);
  for (const want of manifest.files) {
    const f = onDisk.get(want.path);
    onDisk.delete(want.path);
    if (!f) {
      res.missing.push(want.path);
      continue;
    }
    const got = describeFile(f);
    if (got.sha256 !== want.sha256) {
      if (native.has(want.path)) res.nativeChanged.push(want.path);
      else res.changed.push({ path: want.path, why: 'content' });
    } else if (checkModes && got.mode !== want.mode) res.changed.push({ path: want.path, why: 'mode' });
  }
  res.extra = [...onDisk.keys()];
  const declared = new Map(manifest.links.map((l) => [l.path, l]));
  for (const l of links) {
    const want = declared.get(l.path);
    declared.delete(l.path);
    if (!want) res.links.extra.push(l.path);
    else if (l.error || linkDestination(l) !== linkDestination(want)) res.links.wrong.push(l.path);
  }
  res.links.missing = [...declared.keys()];
  res.ok = !res.missing.length && !res.extra.length && !res.changed.length && (allowNative || !res.nativeChanged.length)
    && !res.links.missing.length && !res.links.wrong.length && !res.links.extra.length;
  return res;
}

/** Create a manifest link under `root`: a junction for a folder on Windows, a relative symlink elsewhere. */
export function createLink(root, link) {
  const abs = path.join(root, ...link.path.split('/'));
  const dest = linkDestination(link);
  if (!dest) throw new Error(`link ${link.path} leaves the tree`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (process.platform === 'win32' && link.type === 'dir') fs.symlinkSync(path.join(root, ...dest.split('/')), abs, 'junction');
  else fs.symlinkSync(link.target, abs, link.type);
}

// ------------------------------------------------------------------ tar

const asciiPath = (p) => /^[\x20-\x7e]*$/.test(p);
function octal(n, width) {
  return `${n.toString(8).padStart(width - 1, '0')}\0`;
}

function ustarHeader({ name, prefix = '', size, mode, mtime, type = '0' }) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write(octal(mode, 8), 100, 'ascii');
  h.write(octal(0, 8), 108, 'ascii');
  h.write(octal(0, 8), 116, 'ascii');
  h.write(octal(size, 12), 124, 'ascii');
  h.write(octal(mtime, 12), 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write(type, 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  h.write(octal(0, 8), 329, 'ascii');
  h.write(octal(0, 8), 337, 'ascii');
  h.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return h;
}

/** The header blocks of one file entry: a PAX `path` record first when the path does not fit ustar. */
export function tarHeaders(p, size, mode, mtime) {
  if (asciiPath(p) && p.length <= 100) return [ustarHeader({ name: p, size, mode, mtime })];
  if (asciiPath(p)) {
    for (let i = p.indexOf('/'); i !== -1; i = p.indexOf('/', i + 1)) {
      if (i <= 155 && p.length - i - 1 <= 100) return [ustarHeader({ name: p.slice(i + 1), prefix: p.slice(0, i), size, mode, mtime })];
    }
  }
  const body = ` path=${p}\n`;
  let len = Buffer.byteLength(body);
  len += String(len + String(len).length).length;
  const record = Buffer.from(`${len}${body}`);
  const pad = Buffer.alloc((512 - (record.length % 512)) % 512);
  const short = asciiPath(p) ? p.slice(-100) : 'pax-path';
  return [ustarHeader({ name: 'PaxHeader', size: record.length, mode: 0o644, mtime, type: 'x' }), record, pad, ustarHeader({ name: short, size, mode, mtime })];
}

async function put(stream, buf) {
  if (!stream.write(buf)) await once(stream, 'drain');
}

/**
 * Write `entries` ([{ path, mode, size, sha256 }], files under `root`) as a
 * reproducible .tar.gz. Each file is re-hashed while written; a file that changed
 * since it was described fails the build. Returns the tarball's SHA-256.
 */
export async function writeTarGz(root, entries, outFile, { mtime }) {
  const gz = zlib.createGzip({ level: 9, memLevel: 9, windowBits: 15, strategy: zlib.constants.Z_DEFAULT_STRATEGY });
  const out = fs.createWriteStream(outFile);
  gz.pipe(out);
  const closed = once(out, 'close');
  for (const e of [...entries].sort(byPath)) {
    const data = fs.readFileSync(path.join(root, ...e.path.split('/')));
    if (data.length !== e.size || sha256(data) !== e.sha256) throw new Error(`${e.path} changed while the artifact was built`);
    for (const block of tarHeaders(e.path, e.size, parseInt(e.mode, 8), mtime)) await put(gz, block);
    await put(gz, data);
    if (data.length % 512) await put(gz, Buffer.alloc(512 - (data.length % 512)));
  }
  await put(gz, Buffer.alloc(1024));
  gz.end();
  await closed;
  // The gzip header's OS byte is the build OS (10 on Windows, 3 on Linux): fix it to 255, "unknown".
  const fd = fs.openSync(outFile, 'r+');
  try {
    fs.writeSync(fd, Buffer.from([0xff]), 0, 1, 9);
  } finally {
    fs.closeSync(fd);
  }
  return sha256File(outFile);
}

// PAX records are `<length> <key>=<value>\n`, the length in bytes and counting itself.
function parsePax(buf) {
  const out = {};
  let off = 0;
  while (off < buf.length) {
    const sp = buf.indexOf(0x20, off);
    const len = parseInt(buf.subarray(off, sp).toString('ascii'), 10);
    if (sp === -1 || !(len > 0)) break;
    const kv = buf.subarray(sp + 1, off + len - 1).toString('utf8');
    const eq = kv.indexOf('=');
    out[kv.slice(0, eq)] = kv.slice(eq + 1);
    off += len;
  }
  return out;
}

/**
 * The entries of an uncompressed tar (ustar or PAX, as `git archive` and writeTarGz
 * write): [{ path, type: file|dir|symlink|<flag>, mode, mtime, uid, gid, uname, size, data, linkname }].
 */
export function readTar(buf) {
  const out = [];
  let off = 0;
  let pax = null;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, n) => {
      const f = h.subarray(a, a + n);
      const z = f.indexOf(0);
      return f.subarray(0, z === -1 ? n : z).toString('utf8');
    };
    const num = (a, n) => parseInt(str(a, n).trim() || '0', 8);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== num(148, 8)) throw new Error(`bad tar header checksum at byte ${off}`);
    const size = num(124, 12);
    const flag = h[156] === 0 ? '0' : String.fromCharCode(h[156]);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (flag === 'x') {
      pax = parsePax(data);
      continue;
    }
    if (flag === 'g') continue;
    const prefix = str(257, 6) === 'ustar' ? str(345, 155) : '';
    const name = pax?.path ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    const type = { 0: 'file', 5: 'dir', 2: 'symlink' }[flag] || flag;
    out.push({ path: name.replace(/\/$/, ''), type, mode: num(100, 8), mtime: num(136, 12), uid: num(108, 8), gid: num(116, 8), uname: str(265, 32), size, data, linkname: pax?.linkpath ?? str(157, 100) });
    pax = null;
  }
  return out;
}

/** Write tar entries (files and folders only) under `root`; modes apply off Windows. */
export function writeEntries(root, entries) {
  for (const e of entries) {
    if (!isSafeRelPath(e.path)) throw new Error(`unsafe path in archive: ${JSON.stringify(e.path)}`);
    const abs = path.join(root, ...e.path.split('/'));
    if (e.type === 'dir') fs.mkdirSync(abs, { recursive: true });
    else if (e.type === 'file') {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, e.data);
      if (process.platform !== 'win32') fs.chmodSync(abs, e.mode & 0o777);
    } else throw new Error(`${e.path}: ${e.type} entries are not supported`);
  }
}

// ------------------------------------------------------------------ assemble

/**
 * Turn a built tree into the release: prune, scan, describe every file, write
 * `dodd-release.json` into the tree, then into `outDir` the tarball, the manifest as
 * `<stem>.dodd-release.json` (one per platform) and `<tarball>.sha256` (a SHA256SUMS
 * line). Refuses a link that is broken or leaves the tree.
 */
export async function assembleArtifact({ root, outDir, release, prune = [], buildIdFile = null }) {
  const pruned = pruneTree(root, prune);
  const scan = scanTree(root);
  const badLinks = scan.links.filter((l) => l.error);
  if (badLinks.length) throw new Error(`links the artifact cannot carry: ${badLinks.map((l) => `${l.path} (${l.error})`).join(', ')}`);
  const files = scan.files.map(describeFile);
  const idPath = buildIdFile && path.join(root, ...buildIdFile.split('/'));
  const buildId = idPath && fs.existsSync(idPath) ? fs.readFileSync(idPath, 'utf8').trim() : null;
  const manifest = createManifest(release, { files, links: scan.links, pruned, buildId });
  const errors = validateManifest(manifest);
  if (errors.length) throw new Error(`invalid release manifest: ${errors.join('; ')}`);
  const json = manifestJson(manifest);
  fs.writeFileSync(path.join(root, MANIFEST_FILE), json);
  const own = { path: MANIFEST_FILE, mode: '0644', size: Buffer.byteLength(json), sha256: sha256(Buffer.from(json)) };
  fs.mkdirSync(outDir, { recursive: true });
  const tarball = path.join(outDir, manifest.artifact);
  const digest = await writeTarGz(root, [...files, own], tarball, { mtime: release.sourceDateEpoch });
  const manifestFile = path.join(outDir, manifest.artifact.replace(/\.tar\.gz$/, `.${MANIFEST_FILE}`));
  fs.writeFileSync(manifestFile, json);
  const sumsFile = `${tarball}.sha256`;
  fs.writeFileSync(sumsFile, `${digest}  ${manifest.artifact}\n`);
  return { manifest, tarball, sha256: digest, manifestFile, sumsFile };
}
