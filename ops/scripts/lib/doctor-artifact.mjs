// Checks of a release artifact core (a dodd-release.json at its root): the quick check the
// launcher runs before taking the artifact path, and doctor's Core rows
// (docs/maintenance.md, "Checking an install").
//
// A source checkout is judged by git: branch, uncommitted changes, commits behind
// origin/main. A release artifact has no git; it is judged by its manifest: every file
// and link must match dodd-release.json (lib/release-artifact.mjs verifyTree), offline.
//
// What the running core writes into its own folder is not a change to the release:
// Next's runtime cache, route cache and trace under the shipped .next, the remote-access
// launcher's owner records beside it, and the aside copy ensure-native
// leaves beside the binary it replaced (lib/native-binary.mjs). ensure-native replaces one
// binary only, better-sqlite3's, and only when this Node's ABI is not the build's; any
// other changed native binary (sharp's, say) is a change like any other file.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { NEXT_BUILD_ID, readManifest, sha256File, validateManifest, verifyTree } from './release-artifact.mjs';

/**
 * Files and folders (ending in /) the running core writes: not part of the release. Only what a
 * normal run creates and the build never ships: Next's cache and trace, its route cache (a served
 * icon.svg lands in .next/server/route-cache/), and the launcher's owner records, kept in a folder
 * named for the build output (`..next.dodd-owners` beside .next). Build output elsewhere in .next
 * (server/app, chunks, manifests) is not listed: an extra file there is a change.
 */
export const RUNTIME_PATHS = Object.freeze([
  'apps/control-plane/.next/cache/',
  'apps/control-plane/.next/trace',
  'apps/control-plane/.next/server/route-cache/',
  'apps/control-plane/..next.dodd-owners/',
]);
/** The one native binary ensure-native may replace (ops/scripts/ensure-native.mjs). */
export const REPAIRABLE_NATIVE = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';
const REINSTALL = 'reinstall this release from its artifact (docs/shipping.md, "Release artifacts")';

/** Is `rel`, an extra file, something the running core wrote (not a change to the release)? */
export function isRuntimeFile(rel, native = []) {
  if (RUNTIME_PATHS.some((d) => (d.endsWith('/') ? rel.startsWith(d) : rel === d))) return true;
  // lib/native-binary.mjs names an aside copy `<binary>.shared-<pid>-<ms>`.
  return native.some((n) => rel.startsWith(`${n}.shared-`) && /^\d+-\d+$/.test(rel.slice(n.length + '.shared-'.length)));
}

const list = (paths, n = 3) => `${paths.slice(0, n).join(', ')}${paths.length > n ? `, +${paths.length - n} more` : ''}`;
const hostOf = () => `${process.platform}-${process.arch}`;

/**
 * Why this artifact cannot start, or null. Cheap (no hashing): the manifest is valid, it is
 * for this platform, and the shipped build is the manifest's. The launcher refuses on any.
 */
export function artifactStartProblem(core, { host = hostOf() } = {}) {
  let m;
  try {
    m = readManifest(core);
  } catch (e) {
    return `dodd-release.json cannot be read (${e.code ?? e.message.split('\n')[0]}): ${REINSTALL}`;
  }
  const invalid = validateManifest(m);
  if (invalid.length) return `dodd-release.json is not a valid release manifest (${list(invalid)}): ${REINSTALL}`;
  if (`${m.platform}-${m.arch}` !== host) return `this release was built for ${m.platform}-${m.arch}, this machine is ${host}: install the ${host} artifact`;
  let id = null;
  try {
    // From the core's canonical real path, as the launcher's other checks (a subst drive or link).
    id = fs.readFileSync(path.join(fs.realpathSync.native(core), ...NEXT_BUILD_ID.split('/')), 'utf8').trim();
  } catch { /* reported below */ }
  if (!m.buildId || id !== m.buildId) return `the shipped dashboard build (${NEXT_BUILD_ID}: ${id ?? 'missing'}) is not the release's (${m.buildId ?? 'none'}): ${REINSTALL}`;
  return null;
}

/**
 * The rows, [{ result: ok|info|warn|fail, check, detail }], for the core folder `core`.
 * `node` and `host` are this process's (tests pass others). `repaired` ({ path: sha256 }) is the
 * installer receipt's record of ensure-native (a later release): when given, a replaced
 * better-sqlite3 binary passes only with that digest.
 */
export function artifactCoreRows(core, { node = { version: process.version, abi: process.versions.modules }, host = hostOf(), checkModes, repaired = null } = {}) {
  const rows = [];
  const add = (result, check, detail) => rows.push({ result, check, detail });
  let m;
  try {
    m = readManifest(core);
  } catch (e) {
    add('fail', 'release manifest', `dodd-release.json cannot be read (${e.message.split('\n')[0]}): ${REINSTALL}`);
    return rows;
  }
  const built = m && m.platform ? `${m.platform}-${m.arch}` : null;
  add('info', 'release artifact', `${m?.name ?? '?'} ${m?.version ?? '?'} for ${built ?? '?'} (tag ${m?.tag ?? '?'}, commit ${String(m?.commit ?? '?').slice(0, 12)}), built with Node ${m?.node?.version ?? '?'}`);
  if (built && built !== host) add('fail', 'platform', `built for ${built}, this machine is ${host}: install the ${host} artifact`);
  const t = performance.now();
  // verifyTree's lists are judged here (its `ok` is not read), so its own native allowance and
  // the pinned manifest digest, both from the receipt, are not passed.
  const res = verifyTree(core, m, checkModes === undefined ? {} : { checkModes });
  const secs = ((performance.now() - t) / 1000).toFixed(1);
  if (res.invalid.length) {
    add('fail', 'release manifest', `not a valid ${m?.schema ?? 'dodd.release/1'} manifest (${list(res.invalid)}): ${REINSTALL}`);
    return rows;
  }
  // A changed native binary passes only when it is better-sqlite3's, this Node's ABI is not the
  // build's, and (with a receipt) it hashes to the recorded repair. Everything else is a change.
  const otherAbi = m.node?.abi !== node.abi;
  const repairedOk = (p) => p === REPAIRABLE_NATIVE && otherAbi
    && (!repaired || repaired[p] === sha256File(`${core}/${p}`));
  const replaced = res.nativeChanged.filter(repairedOk);
  const changed = [...res.changed.map((c) => c.path), ...res.nativeChanged.filter((p) => !repairedOk(p))].sort();
  const extra = res.extra.filter((p) => !isRuntimeFile(p, m.native));
  const extraDirs = (res.extraDirs ?? []).filter((d) => !isRuntimeFile(`${d}/`, m.native));
  const problems = [
    [changed, 'changed'],
    [res.missing, 'missing'],
    [extra, 'not in the release'],
    [extraDirs, 'empty folder(s) not in the release'],
    [res.links.missing, 'link(s) missing'],
    [res.links.wrong, 'link(s) pointing elsewhere'],
    [res.links.extra, 'link(s) not in the release'],
  ].filter(([paths]) => paths.length);
  if (problems.length) add('fail', 'integrity', `${problems.map(([paths, what]) => `${paths.length} ${what} (${list(paths)})`).join('; ')}: the folder no longer matches its release; ${REINSTALL}`);
  else if (replaced.length) add('ok', 'integrity', `${m.files.length - replaced.length} of ${m.files.length} files and ${m.links.length} links match dodd-release.json; ${list(replaced)} was replaced by ensure-native (${secs} s)`);
  else add('ok', 'integrity', `${m.files.length} files and ${m.links.length} links match dodd-release.json (${secs} s)`);
  if (replaced.length) add('info', 'native modules', `${list(replaced)} replaced by ensure-native for this Node (ABI ${node.abi}; the release was built for ABI ${m.node?.abi ?? '?'})`);
  return rows;
}
