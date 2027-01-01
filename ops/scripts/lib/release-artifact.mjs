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
/** Platforms the release builds (owner decision Q2; Macs with Intel since December 28, 2026). Others build on demand. */
export const PLATFORMS = Object.freeze(['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64']);
export const NEXT_BUILD_ID = 'apps/control-plane/.next/BUILD_ID';
const MODES = new Set(['0644', '0755']);
const ROOT_ONLY = new Set([MANIFEST_FILE, RECEIPT_FILE]);

// ------------------------------------------------------------------ paths

/** `p` relative to `root` with forward slashes; `impl` is path.win32 or path.posix (default: this OS). */
export function relPosix(root, p, impl = path) {
  return impl.relative(root, p).split(impl.sep).join('/');
}

/**
 * A manifest path: relative, forward slashes, no empty, `.` or `..` segment, no NUL and no
 * `:` anywhere (a drive, or an NTFS alternate data stream such as `a.js:hidden`).
 */
export function isSafeRelPath(p) {
  if (typeof p !== 'string' || !p || /[\\\0:]/.test(p) || p.startsWith('/')) return false;
  return p.split('/').every((s) => s && s !== '.' && s !== '..');
}

/**
 * Where a manifest link points, as a path from the root, or null when it leaves the root.
 * A target is some `../` steps, then names only (no `.` or `..` after a name), as pnpm writes them.
 */
export function linkDestination(link) {
  if (!isSafeRelPath(link.path) || typeof link.target !== 'string' || !/^(\.\.\/)*[^/]/.test(link.target)) return null;
  const segs = link.target.split('/');
  const up = segs.findIndex((x) => x !== '..');
  const names = segs.slice(up);
  if (!names.every((x) => x && x !== '.' && x !== '..' && !/[\\\0:]/.test(x))) return null;
  const base = path.posix.dirname(link.path).split('/').filter((x) => x !== '.');
  if (up > base.length) return null;
  const to = [...base.slice(0, base.length - up), ...names].join('/');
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
    // Next's build trace: timestamps and the build folder's paths.
    { id: 'next-trace', pattern: 'apps/control-plane/.next/trace' },
    // What a dashboard run before packing copied there; the prerendered files themselves ship in server/app.
    { id: 'next-route-cache', pattern: 'apps/control-plane/.next/server/route-cache' },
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
 * links: [{ path, target, type } | { path, error }], emptyDirs: [path] }, sorted by path.
 * The manifest and the receipt at the root are not part of the tree.
 */
export function scanTree(root) {
  const rootReal = fs.realpathSync.native(root);
  const files = [];
  const links = [];
  const emptyDirs = [];
  const visit = (dir) => {
    const names = fs.readdirSync(dir);
    if (!names.length && dir !== root) emptyDirs.push(relPosix(root, dir));
    for (const name of names) {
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
  return { files: files.sort(byPath), links: links.sort(byPath), emptyDirs: emptyDirs.sort() };
}

/** { path, mode, size, sha256 } of one scanned file; `inspect(buf, path)` sees its bytes. */
export function describeFile({ path: rel, abs }, inspect) {
  const buf = fs.readFileSync(abs);
  inspect?.(buf, rel);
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
  if (m.buildId !== null && !/^[\w-]{1,64}$/.test(`${m.buildId}`)) bad('buildId must be a short id (letters, digits, _ or -) or null');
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
  // A link may not sit inside another link, nor point at or through one: on POSIX a `..`
  // after a link segment follows the link's target, which the lexical check cannot see.
  const under = (p, l) => p === l.path || p.startsWith(`${l.path}/`);
  for (const l of links) {
    const dest = linkDestination(l);
    if (!dest || !['dir', 'file'].includes(l.type)) bad(`bad link ${JSON.stringify(l.path)}`);
    else if (files.some((f) => under(f.path, l))) bad(`link ${l.path} overlaps a file`);
    else if (links.some((o) => o !== l && (under(l.path, o) || under(dest, o)))) bad(`link ${l.path} is inside or points through another link`);
  }
  if (!Array.isArray(m.native) || m.native.some((p) => !filePaths.has(p))) bad('native lists a path that is not a file');
  if (!Array.isArray(m.pruned) || !m.pruned.every((p) => /^[a-z0-9-]+$/.test(p?.rule || '') && Array.isArray(p.paths) && p.paths.length && p.paths.every(isSafeRelPath))) bad('pruned must be a list of { rule, paths }');
  const bytes = files.reduce((n, f) => n + (f.size || 0), 0);
  if (m.totals?.files !== files.length || m.totals?.bytes !== bytes) bad('totals do not match files');
  return errors;
}

export function readManifest(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8'));
}

/**
 * Check an installed tree against its manifest, offline. Returns { ok, invalid, manifestFile,
 * missing, extra, extraDirs, changed, nativeChanged, links: { missing, wrong, extra } }.
 * - `manifestSha256` (the receipt pins it): the tree's own dodd-release.json must hash to
 *   it (`manifestFile` ok, missing or changed); without it, `manifestFile` is not-checked.
 * - `repaired` ({ path: sha256 }, the receipt's record of ensure-native): a changed file
 *   listed in `native` passes only when it hashes to its entry. `nativeChanged` lists every
 *   changed native file either way.
 * - Modes are compared only off Windows, which has no execute bit.
 */
export function verifyTree(root, manifest, { manifestSha256 = null, repaired = {}, checkModes = process.platform !== 'win32' } = {}) {
  const invalid = validateManifest(manifest);
  const res = { ok: false, invalid, manifestFile: 'not-checked', missing: [], extra: [], extraDirs: [], changed: [], nativeChanged: [], links: { missing: [], wrong: [], extra: [] } };
  if (invalid.length) return res;
  if (manifestSha256) {
    const own = path.join(root, MANIFEST_FILE);
    res.manifestFile = !fs.existsSync(own) ? 'missing' : sha256File(own) === manifestSha256 ? 'ok' : 'changed';
  }
  const { files, links, emptyDirs } = scanTree(root);
  res.extraDirs = emptyDirs;
  let nativeOk = true;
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
      if (native.has(want.path)) {
        res.nativeChanged.push(want.path);
        if (repaired[want.path] !== got.sha256) nativeOk = false;
      }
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
  res.ok = ['ok', 'not-checked'].includes(res.manifestFile) && !res.missing.length && !res.extra.length && !res.extraDirs.length
    && !res.changed.length && nativeOk && !res.links.missing.length && !res.links.wrong.length && !res.links.extra.length;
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

/** readTar's default limits: one entry, and all entries together. */
export const TAR_LIMITS = Object.freeze({ maxEntryBytes: 2 ** 30, maxTotalBytes: 4 * 2 ** 30 });

const isZero = (b) => b.every((x) => x === 0);

// PAX records are `<length> <key>=<value>\n`, the length in decimal bytes counting itself.
function parsePax(buf, at) {
  const out = {};
  let off = 0;
  while (off < buf.length) {
    const sp = buf.indexOf(0x20, off);
    const digits = sp === -1 ? '' : buf.subarray(off, sp).toString('latin1');
    const len = Number(digits);
    if (!/^[1-9][0-9]{0,9}$/.test(digits) || len <= sp - off + 2 || off + len > buf.length || buf[off + len - 1] !== 0x0a) {
      throw new Error(`bad PAX record at byte ${at + off}`);
    }
    const kv = buf.subarray(sp + 1, off + len - 1).toString('utf8');
    const eq = kv.indexOf('=');
    if (eq < 1) throw new Error(`bad PAX record at byte ${at + off}`);
    out[kv.slice(0, eq)] = kv.slice(eq + 1);
    off += len;
  }
  return out;
}

/**
 * The entries of an uncompressed tar (ustar or PAX, as `git archive` and writeTarGz
 * write): [{ path, type: file|dir|symlink|<flag>, mode, mtime, uid, gid, uname, size, data, linkname }].
 * Strict, because downloaded archives go through it: every number must be octal, an
 * entry must fit in the buffer and under the limits, and the archive must end with
 * the two zero blocks. Anything else throws. Check the tarball's SHA-256 first.
 */
export function readTar(buf, { maxEntryBytes = TAR_LIMITS.maxEntryBytes, maxTotalBytes = TAR_LIMITS.maxTotalBytes } = {}) {
  const out = [];
  let off = 0;
  let pax = null;
  let total = 0;
  const fail = (msg) => {
    throw new Error(`${msg} at byte ${off}`);
  };
  for (;;) {
    if (off + 512 > buf.length) fail('the archive ends without its end-of-archive marker');
    const h = buf.subarray(off, off + 512);
    if (isZero(h)) {
      if (off + 1024 > buf.length || !isZero(buf.subarray(off + 512, off + 1024))) fail('incomplete end-of-archive marker');
      if (pax) fail('a PAX header without an entry');
      return out;
    }
    const str = (a, n) => {
      const f = h.subarray(a, a + n);
      const z = f.indexOf(0);
      return f.subarray(0, z === -1 ? n : z).toString('utf8');
    };
    const oct = (a, n, what, required = false) => {
      const t = str(a, n).trim();
      if (!t && !required) return 0;
      if (!/^[0-7]+$/.test(t)) fail(`the ${what} field is not an octal number`);
      return parseInt(t, 8);
    };
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== oct(148, 8, 'checksum', true)) fail('bad header checksum');
    const size = oct(124, 12, 'size', true);
    if (size > maxEntryBytes) fail(`an entry of ${size} bytes is over the ${maxEntryBytes}-byte limit`);
    total += size;
    if (total > maxTotalBytes) fail(`the archive is over the ${maxTotalBytes}-byte limit`);
    const end = off + 512 + Math.ceil(size / 512) * 512;
    if (end > buf.length) fail(`truncated entry: ${size} bytes declared`);
    const flag = h[156] === 0 ? '0' : String.fromCharCode(h[156]);
    const data = buf.subarray(off + 512, off + 512 + size);
    const at = off;
    const entry = { mode: oct(100, 8, 'mode'), mtime: oct(136, 12, 'mtime'), uid: oct(108, 8, 'uid'), gid: oct(116, 8, 'gid') };
    off = end;
    if (flag === 'x') {
      if (pax) fail('two PAX headers in a row');
      pax = parsePax(data, at + 512);
      // The ustar size field says where the entry ends; a PAX size could make another tool disagree.
      if ('size' in pax) fail('a PAX size record is not supported');
      continue;
    }
    if (flag === 'g') continue;
    const prefix = str(257, 6) === 'ustar' ? str(345, 155) : '';
    const name = pax?.path ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    const type = { 0: 'file', 5: 'dir', 2: 'symlink' }[flag] || flag;
    out.push({ path: name.replace(/\/$/, ''), type, ...entry, uname: str(265, 32), size, data, linkname: pax?.linkpath ?? str(157, 100) });
    pax = null;
  }
}

/**
 * Write tar entries (files and folders only) into `root`, which must be new or empty:
 * nothing already there (a link above all) can redirect a write. Every entry is checked
 * before anything is written: a path must be safe, not the installer's receipt, and
 * unique, also when compared without case (Windows and macOS fold case). Modes off
 * Windows are 0755 for an executable entry, else 0644. Extract first, then create the
 * manifest's links with createLink.
 */
export function writeEntries(root, entries) {
  if (fs.existsSync(root) && fs.readdirSync(root).length) throw new Error(`${root} is not empty: extract only into a new folder`);
  const seen = new Map();
  const claim = (p, type) => {
    const key = p.normalize('NFC').toLowerCase();
    const prev = seen.get(key);
    if (!prev) seen.set(key, { p, type });
    else if (prev.p !== p) throw new Error(`archive paths differ only in case: ${prev.p} and ${p}`);
    else if (type === 'file' || prev.type === 'file') throw new Error(`duplicate archive entry: ${p}`);
  };
  for (const e of entries) {
    if (!isSafeRelPath(e.path)) throw new Error(`unsafe path in archive: ${JSON.stringify(e.path)}`);
    if (e.path.toLowerCase() === RECEIPT_FILE.toLowerCase()) throw new Error(`the archive carries ${RECEIPT_FILE}, which only the installer writes`);
    if (e.type !== 'dir' && e.type !== 'file') throw new Error(`${e.path}: ${e.type} entries are not supported`);
    const parts = e.path.split('/');
    for (let i = 1; i < parts.length; i++) claim(parts.slice(0, i).join('/'), 'dir');
    claim(e.path, e.type);
  }
  for (const e of entries) {
    const abs = path.join(root, ...e.path.split('/'));
    if (e.type === 'dir') fs.mkdirSync(abs, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, e.data, { flag: 'wx' });
      if (process.platform !== 'win32') fs.chmodSync(abs, e.mode & 0o111 ? 0o755 : 0o644);
    }
  }
}

// ------------------------------------------------------------------ assemble

/**
 * Forbidden text for the local-path scan: [{ label, values }] where each value also
 * matches with the other slash, JSON-escaped (doubled) backslashes, and in lower case.
 */
export function textNeedles(forbidden) {
  return forbidden.flatMap(({ label, values }) => values.filter(Boolean).flatMap((v) => {
    const variants = new Set([v, v.replace(/\\/g, '/'), v.replace(/\//g, '\\'), v.replace(/\//g, '\\').replace(/\\/g, '\\\\')]);
    return [...new Set([...variants].flatMap((x) => [x, x.toLowerCase()]))].map((x) => ({ label, bytes: Buffer.from(x) }));
  }));
}

/**
 * A scanner for assembleArtifact: files whose raw bytes contain a needle, as UTF-8/ASCII or
 * as UTF-16LE. Every file is searched, binaries too: a natively built module embeds its
 * build path.
 */
function localPathScanner(needles) {
  const hits = [];
  const all = needles.flatMap((n) => [n, { label: n.label, bytes: Buffer.from(n.bytes.toString('utf8'), 'utf16le') }]);
  return {
    hits,
    inspect(buf, rel) {
      if (!all.length) return;
      const found = all.find((n) => buf.includes(n.bytes));
      if (found) hits.push({ path: rel, label: found.label });
    },
  };
}

/**
 * Turn a built tree into the release: prune, scan, describe every file, write
 * `dodd-release.json` into the tree, then into `outDir` the tarball, the manifest as
 * `<stem>.dodd-release.json` (one per platform) and `<tarball>.sha256` (SHA256SUMS lines
 * for both). Refuses a link that is broken or leaves the tree, and a file (any bytes) holding
 * any `forbidden` value ([{ label, values }], the build machine's paths), before writing.
 */
export async function assembleArtifact({ root, outDir, release, prune = [], buildIdFile = null, forbidden = [] }) {
  const pruned = pruneTree(root, prune);
  const scan = scanTree(root);
  const badLinks = scan.links.filter((l) => l.error);
  if (badLinks.length) throw new Error(`links the artifact cannot carry: ${badLinks.map((l) => `${l.path} (${l.error})`).join(', ')}`);
  const scanner = localPathScanner(textNeedles(forbidden));
  const files = scan.files.map((f) => describeFile(f, scanner.inspect));
  if (scanner.hits.length) {
    const labels = [...new Set(scanner.hits.map((h) => h.label))].join(', ');
    throw new Error(`${scanner.hits.length} shipped file(s) contain this machine's ${labels} (${scanner.hits.slice(0, 5).map((h) => h.path).join(', ')}${scanner.hits.length > 5 ? ', …' : ''})`);
  }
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
  fs.writeFileSync(sumsFile, `${digest}  ${manifest.artifact}\n${sha256(Buffer.from(json))}  ${path.basename(manifestFile)}\n`);
  return { manifest, tarball, sha256: digest, manifestFile, sumsFile };
}
