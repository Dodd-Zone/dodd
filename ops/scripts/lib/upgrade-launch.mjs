import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStrategy } from './launch-strategy.mjs';
import { configFileOf } from './legacy-names.mjs';
import { yamlLib } from './migrations.mjs';
import { candidateLock } from './upgrade-txn.mjs';
import { RELEASE_BYTES, REDO_HINT, versionDirName } from './versions.mjs';
import { RECEIPT_FILE } from './release-artifact.mjs';

// The running core: its pack gate judges the planned files, as launch-strategy.mjs does.
const runtime = fileURLToPath(new URL('../../../', import.meta.url));

function git(dir, args, options) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options,
  }).trim();
}

export function upgradeRevisions(core, packs, versions) {
  const selections = [core, ...packs].map(repo => {
    // An artifact core has no git: its head is its manifest's commit (upgrade.mjs passes it).
    const head = repo.head ?? git(repo.dir, ['rev-parse', '--verify', 'HEAD']);
    if (!repo.target) return { ...repo, head };
    const install = versions?.repos[repo.name];
    const destination = install ? path.join(versions.root, versionDirName(repo.name, repo.target)) : repo.dir;
    // A release artifact: its revision is the tag commit the release source checked to be on main.
    if (repo.dist === 'artifact') {
      if (!install) throw new Error(`${repo.name}: a release artifact installs only into the versions layout (versions.mjs adopt)`);
      if (!/^[0-9a-f]{40}$/.test(repo.revision ?? '')) throw new Error(`${repo.name}: release v${repo.target} has no checked tag commit`);
      return { ...repo, head, destination, install };
    }
    const ref = `refs/tags/v${repo.target}^{commit}`;
    const revision = git(repo.dir, ['rev-parse', '--verify', ref]);
    if (install && git(repo.dir, ['--git-dir', install.store, 'rev-parse', '--verify', ref]) !== revision) {
      throw new Error(`release v${repo.target} for ${repo.name} differs between its checkout and versions store`);
    }
    return { ...repo, head, revision, destination, install };
  });
  const revisions = selections.map(repo => [
    repo.name, repo.dir, repo.head, repo.target, repo.revision, repo.install?.link, repo.install?.store, ...(repo.dist ? [repo.dist] : []),
  ]).sort(([a, dirA], [b, dirB]) => a.localeCompare(b) || dirA.localeCompare(dirB));
  const id = createHash('sha256').update(JSON.stringify(revisions)).digest('hex');
  return { id, core: selections[0], packs: selections.slice(1) };
}

function within(root, entry) {
  const relative = path.relative(root, entry);
  return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ? null : relative;
}

const realKey = (dir) => {
  const real = fs.realpathSync.native(dir);
  return process.platform === 'win32' ? real.toLowerCase() : real;
};

/**
 * The planned files: `checkout(repo)` is a repo's tree at its planned release (its own folder when it
 * stays), `targetRoot(root)` maps an installed module root into it. `release(dir)` says which scratch copy a
 * folder is, for verifyRelease's `planned` (null for a real folder). `file(name, bytes)` writes a scratch
 * file. `dispose()` removes the scratch copies, and never throws.
 */
function targetView({ core, packs }) {
  let scratch;
  const checked = new Map();
  const copies = new Map(); // realKey(scratch copy) -> { gitDir, indexFile, revision }
  function checkout(repo) {
    if (!repo.revision) return repo.dir;
    if (checked.has(repo)) return checked.get(repo);
    // A release artifact is read once it is installed (its receipt); before that, the running core's
    // files stand in, and the prepare phase's to-core gate (packs.mjs check --what-if) judges the real ones.
    if (repo.dist === 'artifact') return fs.existsSync(path.join(repo.destination, RECEIPT_FILE)) ? repo.destination : repo.dir;
    let output = repo.destination;
    if (repo.install && fs.existsSync(path.join(output, 'node_modules', '.dodd-prepared'))) {
      if (git(output, ['rev-parse', '--verify', 'HEAD']) !== repo.revision ||
          git(output, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'])) {
        throw new Error(`prepared release for ${repo.name} differs from the planned revision (${output}): ${REDO_HINT}`);
      }
    } else {
      // An alternate index gives Git its normal checkout bytes without changing
      // the installed index, registering a worktree, or running a pack build.
      scratch ??= fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-upgrade-launch-'));
      const slot = path.join(scratch, String(checked.size));
      output = path.join(slot, path.basename(repo.destination));
      fs.mkdirSync(output, { recursive: true });
      const env = { ...process.env, GIT_INDEX_FILE: path.join(slot, 'index') };
      const args = [...(repo.install ? ['--git-dir', repo.install.store] : []), '--work-tree', output];
      try {
        git(repo.dir, [...args, 'read-tree', repo.revision], { env });
        // As prepareVersion will write them; a single checkout gets what its own Git settings give.
        git(repo.dir, [...(repo.install ? RELEASE_BYTES : []), ...args, 'checkout-index', '--all', `--prefix=${output.split(path.sep).join('/')}/`], { env });
        const gitDir = repo.install ? path.resolve(repo.install.store) : git(repo.dir, ['rev-parse', '--absolute-git-dir']);
        copies.set(realKey(output), { gitDir, indexFile: env.GIT_INDEX_FILE, revision: repo.revision });
      } catch (error) {
        throw new Error(`could not inspect the planned files for ${repo.name} at v${repo.target}: ${String(error.stderr || error.message).trim().split(/\r?\n/)[0]}`);
      }
    }
    checked.set(repo, output);
    return output;
  }

  function targetRoot(root) {
    for (const repo of [core, ...packs]) {
      if (!repo.revision) continue;
      const relative = within(repo.install?.link ?? repo.dir, root);
      if (relative !== null) return path.join(checkout(repo), relative);
      if (!fs.existsSync(root)) continue;
      const resolved = fs.realpathSync.native(root);
      const resolvedRelative = within(fs.realpathSync.native(repo.dir), resolved);
      if (resolvedRelative === null) continue;
      if (!repo.install) return path.join(checkout(repo), resolvedRelative);
      // An explicit old version path stays there. An alias could follow the
      // install link or the old version. Require the configured path to say which.
      if (within(repo.dir, root) === null) {
        throw new Error(`module root for ${repo.name} uses an ambiguous alias; use its registered install path or explicit version path`);
      }
    }
    return root;
  }

  // Whether a (real) folder is inside planned files that replace an installed release.
  const planned = dir => [...checked.values()].some(out => within(fs.realpathSync.native(out), dir) !== null);
  const release = (dir) => { try { return copies.get(realKey(dir)) ?? null; } catch { return null; } };
  const file = (name, bytes) => {
    scratch ??= fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-upgrade-launch-'));
    fs.writeFileSync(path.join(scratch, name), bytes);
    return path.join(scratch, name);
  };
  // Best effort: on Windows a scanner can hold a scratch file past the retries. A leftover temp folder must
  // not replace the check's result (or its real error) with a cleanup error, so it is only reported.
  const dispose = () => {
    if (!scratch) return;
    try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); }
    catch (error) { process.stderr.write(`warning: could not remove the upgrade preflight's scratch folder ${scratch} (${error.code ?? error.message}); delete it later\n`); }
  };
  return { checkout, targetRoot, planned, release, file, dispose };
}

/**
 * Inspect the planned source and pack lock without installing dependencies or invoking any adapter.
 * `followLock`: the update re-pins a pack it moves, so the gate reads the candidate lock prepare will write
 * (candidateLock, on the planned copies), not the installed one, which still pins the release being replaced.
 * A candidate that cannot be built is a blocker. Otherwise the installed lock decides, as it will after the switch.
 * `stopped`: the packs the owner lets stop, as prepare gets them.
 */
export async function checkTargetLaunch(ws, { core, packs }, { followLock = false, stopped = [] } = {}) {
  const view = targetView({ core, packs });
  const inputDigest = () => {
    const inputs = [configFileOf(ws), path.join(ws, 'dodd.packs.lock.json'), path.join(ws, '.dodd', 'machine.yaml')];
    return createHash('sha256').update(JSON.stringify(inputs.map(file => {
      try { return [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]; }
      catch (error) { if (error.code === 'ENOENT') return [file, null]; throw error; }
    }))).digest('hex');
  };
  try {
    const before = inputDigest();
    let candidate = null;
    const selected = await launchStrategy(ws, core.dir, {
      allowWorkspaceShim: true,
      target: async (roots) => {
        const planned = { core: view.checkout(core), roots: roots.map(view.targetRoot) };
        if (!followLock) return planned;
        candidate = await candidateLock({
          ws, toCore: { dir: planned.core, version: core.target ?? core.current },
          moduleRoots: [path.join(planned.core, 'modules'), ...planned.roots], stopped, planned: view.release,
        });
        return { ...planned, lockFile: view.file('candidate.lock.json', candidate) };
      },
    });
    if (!selected.entry) return null;
    if (before !== inputDigest()) throw new Error('workspace launch configuration or pack lock changed during the check');
    // The plan id covers the candidate lock's bytes too.
    return candidate ? createHash('sha256').update(before + createHash('sha256').update(candidate).digest('hex')).digest('hex') : before;
  } catch (error) {
    throw new Error(`Target launch adapter preflight for core v${core.target ?? core.current}: ${error.message}`);
  } finally {
    view.dispose();
  }
}

/**
 * An update of one pack (`only`) may change that pack's pin and no other. The prepare phase builds the new lock from
 * every pack's folder (candidateLock), so a pack that stays would be re-pinned to whatever lies in its folder by now,
 * and so allowed to load without anybody's yes. This builds the same lock from the planned files, and throws when a
 * pin of another pack differs from the one in the installed lock, or when the lock cannot be built.
 */
export async function checkPinsStay(ws, { core, packs }, only, stopped = []) {
  const lockFile = path.join(ws, 'dodd.packs.lock.json');
  const { parsePacksLock } = (await packLibs()).host;
  const pinsOf = (text) => {
    const lock = parsePacksLock(text);
    if (!lock.ok) throw new Error('dodd.packs.lock.json is invalid: the pack lock cannot be compared');
    return lock.lock.packs;
  };
  let before;
  try { before = fs.readFileSync(lockFile, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const view = targetView({ core, packs });
  try {
    const roots = (yamlLib(runtime).parse(fs.readFileSync(configFileOf(ws), 'utf8'))?.moduleRoots ?? [])
      .filter((r) => typeof r === 'string').map((r) => view.targetRoot(path.resolve(ws, r)));
    const coreDir = view.checkout(core);
    const after = await candidateLock({ ws, toCore: { dir: coreDir, version: core.target ?? core.current }, moduleRoots: [path.join(coreDir, 'modules'), ...roots], stopped, planned: view.release });
    const was = pinsOf(before);
    const will = pinsOf(after.toString('utf8'));
    const changed = [...new Set([...was.keys(), ...will.keys()])].filter((id) => id !== only && JSON.stringify(was.get(id)) !== JSON.stringify(will.get(id))).sort();
    if (changed.length) {
      throw new Error(`updating '${only}' alone would also change the lock pin of ${changed.map((id) => `'${id}'`).join(', ')}: what is installed there differs from the lock. ` +
        `See the difference with node ops/scripts/packs.mjs lock --preview --ws <workspace>, and settle it first.`);
    }
  } finally {
    view.dispose();
  }
}

// The running core's pack libraries, loaded the way launch-strategy.mjs loads them.
async function packLibs() {
  const gateFile = createRequire(path.join(runtime, 'packages/job-config/package.json')).resolve('@dodd/core-lib/pack-gate');
  const lib = (name) => import(pathToFileURL(path.join(path.dirname(gateFile), name)).href);
  return { gate: await lib('pack-gate.mjs'), host: await lib('pack-host.mjs'), version: await lib('version.mjs') };
}

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const byVersion = (a, b) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/**
 * 4.2 check 5 (F1): which release of each pack repo the update installs. The candidates are the
 * installed folder and the pack's release tags above it (never a downgrade). Each candidate's
 * dodd.pack.yaml is read tolerantly (schema, id, packApi, host.core and required dependencies only),
 * because a newer release may use manifest keys this core does not know; the to-core validates it
 * in full later. The highest candidate whose range holds `target` wins. A release without a contract
 * manifest has no range: it is a candidate as before, and the row says `unprotected`.
 *
 * `packs` are repoState rows ({ name, dir, current, tags }). `coreMoves` false is a pack-only update:
 * a pack nothing fits is already held on the running core, so it is kept, not a blocker. Named in `allowStopped`
 * it is `stopped` there too: the new lock is built from every pinned pack, so prepare needs the consent again.
 * A pack whose lock pin is `origin: adopted` (bytes the owner confirmed by hash) is never moved: it is kept,
 * and blocks like any other only when its adopted release does not fit the target core.
 * Returns { rows, problems, pins } with rows { id, name, dir, current, target, choice, reason,
 * enabled, adopted, range } (the selected range, or the installed one if refused) and
 * choice update | keep | stopped | unprotected; problems [{ code, pack, message }].
 * `only` (an update of one pack, with coreMoves false): every other pack stays. When that pack has a newer release
 * and none of them can be installed, that is a problem with the reason; `newestCore` says whether updating
 * everything would help.
 */
export async function selectPackReleases(ws, packs, { target, coreMoves = true, allowStopped = [], only = null, newestCore = null }) {
  const yaml = yamlLib(runtime);
  const { gate, host, version } = await packLibs();
  const overrides = gate.readPackOverrides(ws).overrides;
  let lockOff = new Set();
  const pins = new Map(); // pack id -> pinned version
  const adoptedIds = new Set();
  let damaged = false;
  try {
    const lock = host.parsePacksLock(fs.readFileSync(path.join(ws, 'dodd.packs.lock.json'), 'utf8'));
    damaged = !lock.ok;
    if (lock.ok) {
      lockOff = new Set([...lock.lock.packs].filter(([, e]) => e.enabled === false).map(([id]) => id));
      for (const [id, e] of lock.lock.packs) {
        pins.set(id, e.version);
        if (e.origin === 'adopted') adoptedIds.add(id);
      }
    }
  } catch (error) { damaged = error.code !== 'ENOENT'; /* no lock: nothing is off through it */ }
  const off = (id) => overrides[id]?.enabled === false || lockOff.has(id);

  // The tolerant read: null for no contract manifest (none, or a naming file).
  const manifestAt = (dir, tag) => {
    let text;
    try { text = tag ? git(dir, ['show', `refs/tags/v${tag}:dodd.pack.yaml`]) : fs.readFileSync(path.join(dir, 'dodd.pack.yaml'), 'utf8'); } catch { return null; }
    let raw;
    try { raw = yaml.parse(text); } catch { return { id: null, invalid: 'its dodd.pack.yaml is not YAML' }; }
    if (raw?.schema !== 'dodd.pack/1') return null;
    const required = isMap(raw.dependencies) && isMap(raw.dependencies.required) ? raw.dependencies.required : {};
    return { id: typeof raw.id === 'string' ? raw.id : null, packApi: raw.packApi, range: typeof raw.host?.core === 'string' ? raw.host.core : null, required };
  };
  const fit = (m) => {
    if (!m) return { ok: true, unprotected: true };
    if (m.invalid) return { ok: false, why: m.invalid };
    if (!host.HOST_PACK_APIS.includes(m.packApi)) return { ok: false, why: `uses pack API ${m.packApi}, which this core does not run` };
    if (!m.range) return { ok: false, why: 'has no host.core range' };
    try {
      return version.satisfiesRange(target, m.range) ? { ok: true } : { ok: false, why: `supports core ${m.range}, which excludes v${target}` };
    } catch { return { ok: false, why: `has a host.core range that cannot be read (${JSON.stringify(m.range)})` }; }
  };

  // With `only`, a pack is named as System > Versions and updates names it (identityOf in the dashboard's lib/data/packs.ts):
  // its manifest's or naming file's id, else its folder's name, in lower case with other characters as "-".
  const askedAs = (dir) => {
    let id;
    try { id = yaml.parse(fs.readFileSync(path.join(dir, 'dodd.pack.yaml'), 'utf8'))?.id; } catch { /* no file, or not YAML */ }
    return (typeof id === 'string' && id.trim() ? id.trim() : path.basename(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  };

  const stopped = new Set(allowStopped);
  const rows = [];
  const problems = [];
  // One pack alone leans on the lock for every other pack, so a damaged one is not read as none.
  if (only !== null && damaged) problems.push({ code: 'lock-invalid', message: `pack '${only}' was not updated: dodd.packs.lock.json is damaged. See what is wrong with node ops/scripts/packs.mjs lock --preview --ws <workspace>, and repair it first.` });
  const chosen = new Map(); // id -> { version, manifest }
  for (const p of packs) {
    const installed = manifestAt(p.dir, null);
    const above = p.current ? p.tags.filter((t) => byVersion(t, p.current) > 0).sort(byVersion).reverse() : [];
    // An adopted pin names these bytes, not a release line: the updater never moves it (dodd packs lock does).
    const asked = only === null ? null : askedAs(p.dir);
    const adopted = adoptedIds.has(asked ?? installed?.id ?? p.name);
    const left = only !== null && asked !== only;
    const newer = adopted || left ? [] : above;
    const keptAdopted = adopted && above.length
      ? `adopted pin: the updater never moves it; to take v${above[0]}, install it and adopt its bytes with dodd packs lock` : null;
    const skipped = [];
    let pick = null;
    // Whether the newest core would take one of the releases that this one leaves out.
    let coreHelps = false;
    for (const v of newer) {
      const m = manifestAt(p.dir, v);
      const f = fit(m);
      if (f.ok) { pick = { version: v, m, f }; break; }
      skipped.push(`v${v} ${f.why}`);
      if (newestCore && byVersion(newestCore, target) > 0 && m && !m.invalid && m.range && host.HOST_PACK_APIS.includes(m.packApi)) {
        try { coreHelps ||= version.satisfiesRange(newestCore, m.range); } catch { /* unreadable range: no core helps */ }
      }
    }
    const here = fit(installed);
    const id = asked ?? installed?.id ?? pick?.m?.id ?? p.name;
    const row = { id, name: p.name, dir: p.dir, current: p.current, target: null,
      enabled: !off(id), adopted, range: (pick ? pick.m : installed)?.range ?? null };
    if (pick) {
      Object.assign(row, { target: pick.version, choice: pick.f.unprotected ? 'unprotected' : 'update',
        reason: skipped.length ? `newest that fits; ${skipped.join('; ')}` : (pick.f.unprotected ? 'no dodd.pack.yaml host.core range: not checked' : 'newest release') });
      chosen.set(id, { version: pick.version, manifest: pick.m });
    } else if (here.ok || off(id) || (!coreMoves && !stopped.has(id))) {
      const why = here.ok ? (keptAdopted ?? (skipped.length ? `no newer release fits: ${skipped.join('; ')}` : 'no newer release'))
        : off(id) ? `turned off; ${installed ? `${p.current} ${here.why}` : ''}`.replace(/; $/, '')
          : `${p.current} ${here.why}, and no newer release fits (already held on the running core)`;
      Object.assign(row, { choice: here.unprotected ? 'unprotected' : 'keep', reason: why });
      chosen.set(id, { version: p.current, manifest: installed });
    } else if (stopped.has(id)) {
      Object.assign(row, { choice: 'stopped', reason: `${p.current} ${here.why}; kept installed and held on core v${target} (--allow-stopped)` });
      // In a pack-only update it is held already, and so is a pack that needs it: nothing new stops, so it counts like a kept one.
      if (!coreMoves) chosen.set(id, { version: p.current, manifest: installed });
    } else {
      Object.assign(row, { choice: 'keep', reason: `${p.current} ${here.why}${keptAdopted ? `; ${keptAdopted}` : ''}` });
      problems.push({ code: 'pack-incompatible', pack: id, message: (adopted
        ? `Pack version selection: pack '${id}' is adopted at ${p.current}, which ${here.why}, and the updater never moves an adopted pin. Install a release that supports v${target} and adopt it with dodd packs lock, or turn the pack off`
        : `Pack version selection: no release of pack '${id}' supports core v${target} (${[`${p.current} ${here.why}`, ...skipped].join('; ')}). Turn the pack off`) +
        ` (System > Versions and updates, the pack's switch, or packOverrides.${id}.enabled: false in .dodd/machine.yaml), or run the update from a terminal with --allow-stopped ${id} to keep it installed and held, with its settings kept.` });
    }
    // One pack was asked for, it has a newer release, and none goes in: say why, and what would help.
    if (only === id && !pick && (skipped.length || keptAdopted)) {
      problems.push({ code: 'pack-incompatible', pack: id, message: keptAdopted
        ? `pack '${id}' was not updated: ${keptAdopted}.`
        : `pack '${id}' was not updated: ${skipped.join('; ')}.${coreHelps ? ` Core v${newestCore} is out: Update now takes the core and the packs together.` : ''}` });
    }
    rows.push(row);
  }
  if (only !== null && rows.filter((r) => r.id === only).length > 1) {
    problems.push({ code: 'pack-ambiguous', pack: only, message: `pack '${only}' was not updated: two installed folders claim that id. Remove one of them first.` });
  }
  // 4.2 check 5.6: required dependencies among the planned set must be in range.
  for (const [id, { manifest }] of chosen) {
    if (off(id)) continue;
    for (const [dep, range] of Object.entries(manifest?.required ?? {})) {
      const planned = chosen.get(dep);
      // A dependency the owner lets stop is held on the new core, and so would be this pack.
      if (!planned && rows.some((r) => r.id === dep && r.choice === 'stopped')) {
        problems.push({ code: 'dependency-version', pack: id, message: `Pack version selection: pack '${id}' needs '${dep}', which stays held in this update (--allow-stopped ${dep}): stop '${id}' too, or turn it off.` });
        continue;
      }
      if (!planned || typeof range !== 'string') continue;
      let ok = false;
      try { ok = version.satisfiesRange(planned.version, range); } catch { /* unreadable range: not ok */ }
      if (!ok) problems.push({ code: 'dependency-version', pack: id, message: `Pack version selection: pack '${id}' needs '${dep}' ${range}, but after this update '${dep}' would be ${planned.version}.` });
    }
  }
  return { rows, problems, pins };
}

/**
 * Every installed pack's tested core range against the planned core, read from the planned pack
 * files by the pack host gate itself. Returns { blockers, problems, unprotected, stopped }: a pack the
 * owner turned off never blocks; a pack without a contract manifest has no range, so it is only listed
 * as unprotected; a pack named in `allowStopped` is listed in `stopped` instead of blocking.
 * A pre-tag preview can inspect installed folders too, even without a moving core revision.
 * onFolder receives gate observations before scratch copies go away.
 */
export async function checkTargetPackRanges(ws, { core, packs }, { allowStopped = [], inspectInstalled = false, onFolder } = {}) {
  const target = core.target ?? core.current;
  const view = targetView({ core, packs });
  try {
    const yaml = yamlLib(runtime);
    // The version the gate will see after the restart: the planned release's package.json, which must be its tag.
    // (A release artifact's version is checked against its manifest when it is fetched.)
    if (core.revision && core.dist !== 'artifact') {
      const pkg = git(core.dir, [...(core.install ? ['--git-dir', core.install.store] : []), 'show', `${core.revision}:package.json`]);
      const version = JSON.parse(pkg).version;
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version) || version !== core.target) {
        throw new Error(`the planned core's package.json says version ${JSON.stringify(version)}, not ${core.target}`);
      }
    }
    let roots = [];
    try {
      roots = yaml.parse(fs.readFileSync(configFileOf(ws), 'utf8'))?.moduleRoots ?? [];
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`the workspace configuration cannot be read (${error.code ?? String(error.message).split('\n')[0]})`);
    }
    const modules = [];
    // The core's own modules are not a pack.
    const packRoots = roots.filter(r => typeof r === 'string').map(r => path.resolve(ws, r)).filter(r => [core.dir, core.install?.link].every(dir => !dir || within(dir, r) === null));
    for (const root of packRoots.map(view.targetRoot)) {
      let entries = [];
      try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) if (e.isDirectory() || e.isSymbolicLink()) modules.push({ name: e.name, root });
    }
    if (!modules.length) return { blockers: [], problems: [], unprotected: [], stopped: [] };
    const { gate: { gatePacks, readPackOverrides }, version: { satisfiesRange } } = await packLibs();
    const { folders } = gatePacks({ workspaceRoot: ws, coreRoot: core.dir, coreVersion: target, modules });
    const overrides = readPackOverrides(ws).overrides;
    const includes = (version, range) => { try { return satisfiesRange(version, range); } catch { return null; } };
    const fix = id => `Install a release of '${id}' whose host.core includes ${target} first, or turn the pack off (System > Versions and updates, the pack's switch, ` +
      `or packOverrides.${id}.enabled: false in .dodd/machine.yaml), then run the update again.`;
    // A moving pack is already at its newest release: there is no compatible one to install yet.
    const excluded = (id, version, range, moving) => `Pack range preflight: pack '${id}' ${version} supports core ${range}, which excludes the target core v${target}` +
      `${!moving && includes(core.current, range) === false ? ` (it is already held on the running core v${core.current})` : ''}. ` +
      (moving ? `No newer release of '${id}' includes ${target}: turn the pack off (System > Versions and updates, the pack's switch, or packOverrides.${id}.enabled: false in .dodd/machine.yaml) or wait for a compatible release.` : fix(id));
    const problems = [];
    const unprotected = [];
    const stopped = [];
    const allow = new Set(allowStopped);
    const block = (id, message) => (allow.has(id) ? stopped.push(id) : problems.push({ code: 'pack-incompatible', pack: id, message }));
    for (const f of folders) {
      const moving = view.planned(f.dir);
      // An ordinary pack-only update need not recheck unchanged folders. A named one it does: a pack outside any
      // git checkout has no row, so only this check finds that it stays held, and the new lock needs the consent.
      if (!moving && !core.revision && !inspectInstalled && !allow.has(f.id)) continue;
      onFolder?.(f, overrides[f.id]?.enabled !== false);
      // A module root with no pack folder around it is a folder, not a pack.
      if (f.kind === 'legacy' || f.kind === 'unpacked') unprotected.push(`${f.kind === 'legacy' ? 'pack' : 'folder'} '${f.id}'`);
      if (f.idSource === 'damaged') {
        // The running core's gate cannot read a planned manifest it does not understand (a newer key, say);
        // read only what the range check needs. One already damaged on the running core is held there already.
        if (!moving) continue;
        let raw = null;
        try { raw = yaml.parse(fs.readFileSync(f.file, 'utf8')); } catch { /* unreadable: no range */ }
        const id = typeof raw?.id === 'string' ? raw.id : f.id;
        if (overrides[id]?.enabled === false) continue;
        const range = typeof raw?.host?.core === 'string' ? raw.host.core : null;
        const ok = range === null ? null : includes(target, range);
        if (ok === null) block(id, `Pack range preflight: cannot check pack '${id}' against core v${target}: its planned dodd.pack.yaml is invalid (${f.invalid}). ${fix(id)}`);
        else if (!ok) block(id, excluded(id, typeof raw.version === 'string' ? raw.version : '?', range, moving));
        continue;
      }
      if (f.reasons?.some(r => r.code === 'disabled')) continue;
      if (f.reasons?.some(r => r.code === 'core-version-unknown')) {
        problems.push({ code: 'core-version-unknown', pack: f.id, message: `Pack range preflight: cannot check pack '${f.id}': core version ${JSON.stringify(target)} is not x.y.z.` });
      } else if (f.reasons?.some(r => r.code === 'core-out-of-range')) {
        block(f.id, excluded(f.id, f.version, f.manifest.host.core, moving));
      }
    }
    return { blockers: problems.map((p) => p.message), problems, unprotected: [...new Set(unprotected)].sort(), stopped: [...new Set(stopped)].sort() };
  } catch (error) {
    throw new Error(`Pack range preflight for core v${target}: ${error.message}`);
  } finally {
    view.dispose();
  }
}
