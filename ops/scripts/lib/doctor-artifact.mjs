// Doctor's Core rows for a release artifact (docs/maintenance.md, "Checking an install").
// A source checkout is judged by git: branch, uncommitted changes, commits behind
// origin/main. A release artifact has no git; it is judged by its manifest: every file
// and link must match dodd-release.json (lib/release-artifact.mjs verifyTree), offline.
//
// What the running core writes into its own folder is not a change to the release:
// Next's runtime cache under the shipped .next, and the aside copies ensure-native
// leaves beside a native binary it replaced (lib/native-binary.mjs). A native binary
// that differs from the manifest is expected when this Node's ABI is not the build's
// (ensure-native fetched the matching one); with the same ABI it is reported.
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { readManifest, verifyTree } from './release-artifact.mjs';

/** Files and folders (ending in /) the running core writes: not part of the release. */
export const RUNTIME_PATHS = Object.freeze(['apps/control-plane/.next/cache/', 'apps/control-plane/.next/trace']);
const ASIDE = /\.shared-\d+-\d+$/;

/** Is `rel`, an extra file, something the running core wrote (not a change to the release)? */
export function isRuntimeFile(rel, native = []) {
  if (RUNTIME_PATHS.some((d) => (d.endsWith('/') ? rel.startsWith(d) : rel === d))) return true;
  return ASIDE.test(rel) && native.some((n) => path.posix.dirname(n) === path.posix.dirname(rel));
}

const list = (paths, n = 3) => `${paths.slice(0, n).join(', ')}${paths.length > n ? `, +${paths.length - n} more` : ''}`;

/**
 * The rows, [{ result: ok|info|warn|fail, check, detail }], for the core folder `core`.
 * `node` and `host` are this process's (tests pass others).
 */
export function artifactCoreRows(core, { node = { version: process.version, abi: process.versions.modules }, host = `${process.platform}-${process.arch}`, checkModes } = {}) {
  const rows = [];
  const add = (result, check, detail) => rows.push({ result, check, detail });
  const reinstall = 'reinstall this release from its artifact (docs/shipping.md, "Release artifacts")';
  let m;
  try {
    m = readManifest(core);
  } catch (e) {
    add('fail', 'release manifest', `dodd-release.json cannot be read (${e.message.split('\n')[0]}): ${reinstall}`);
    return rows;
  }
  const built = m && m.platform ? `${m.platform}-${m.arch}` : null;
  add('info', 'release artifact', `${m?.name ?? '?'} ${m?.version ?? '?'} for ${built ?? '?'} (tag ${m?.tag ?? '?'}, commit ${String(m?.commit ?? '?').slice(0, 12)}), built with Node ${m?.node?.version ?? '?'}`);
  if (built && built !== host) add('fail', 'platform', `built for ${built}, this machine is ${host}: install the ${host} artifact`);
  const t = performance.now();
  // Only verifyTree's lists are read, never its `ok`, so neither the native allowance nor a pinned
  // manifest digest (both come with the installer's receipt, a later release) is passed here.
  const res = verifyTree(core, m, checkModes === undefined ? {} : { checkModes });
  const secs = ((performance.now() - t) / 1000).toFixed(1);
  if (res.invalid.length) {
    add('fail', 'release manifest', `not a valid ${m?.schema ?? 'dodd.release/1'} manifest (${list(res.invalid)}): ${reinstall}`);
    return rows;
  }
  const extra = res.extra.filter((p) => !isRuntimeFile(p, m.native));
  const extraDirs = (res.extraDirs ?? []).filter((d) => !isRuntimeFile(`${d}/`, m.native));
  const problems = [
    [res.changed.map((c) => c.path), 'changed'],
    [res.missing, 'missing'],
    [extra, 'not in the release'],
    [extraDirs, 'empty folder(s) not in the release'],
    [res.links.missing, 'link(s) missing'],
    [res.links.wrong, 'link(s) pointing elsewhere'],
    [res.links.extra, 'link(s) not in the release'],
  ].filter(([paths]) => paths.length);
  if (problems.length) add('fail', 'integrity', `${problems.map(([paths, what]) => `${paths.length} ${what} (${list(paths)})`).join('; ')}: the folder no longer matches its release; ${reinstall}`);
  else add('ok', 'integrity', `${m.files.length} files and ${m.links.length} links match dodd-release.json (${secs} s)`);
  if (res.nativeChanged.length) {
    const sameAbi = m.node?.abi === node.abi;
    add(sameAbi ? 'warn' : 'info', 'native modules', sameAbi
      ? `${list(res.nativeChanged)} differ from the release although this Node (ABI ${node.abi}) is the build's: ${reinstall}`
      : `${list(res.nativeChanged)} replaced by ensure-native for this Node (ABI ${node.abi}; the release was built for ABI ${m.node?.abi ?? '?'})`);
  }
  return rows;
}
