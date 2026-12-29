#!/usr/bin/env node
// The local release pipeline: build in dev clones, try it on a staging copy of
// the workspace, release, then update prod (docs/shipping.md, "Dev, staging and
// prod on one machine"; the folders are in lib/staging.mjs).
//
//   node ops/scripts/staging.mjs setup   [--ws <prod workspace>] [--artifact <pack>[=<folder>]]...
//                                        clone the core and the packs into <org>/dev/ (once); --artifact copies a pack
//                                        that is installed without git (from its prod folder, or <folder>)
//   node ops/scripts/staging.mjs refresh [--ws <prod workspace>]  copy the prod workspace into <org>/dev/<ws> (staging)
//   node ops/scripts/staging.mjs start   [--core <checkout>] [--pack <checkout>]... [--replace] [--port 38473]
//                                        the staging dashboard: a dev core checkout on the staging copy;
//                                        --copy <folder> serves that staging copy, from any clone that is not the installed core
//                                        (stop and status take the same --copy)
//   node ops/scripts/staging.mjs stop    [--port 38473]           stop the staging dashboard its serving record names (dodd stop)
//   node ops/scripts/staging.mjs status                           what is where: branches, the copy's age, what serves the port
//   every command also takes --org <org folder> (found from the dev clone otherwise)
//
// Run it from either core or from a worktree of the dev clone. The org folder comes
// from the clone a checkout belongs to (a worktree's git-common-dir points into the
// dev clone), never from a .wt worktree's own location. start serves the checkout it
// runs from when that is the dev clone or a worktree of it (from the prod core: the
// dev clone), or the one --core names; --pack points the copy's moduleRoots at a pack
// worktree. One staging dashboard at a time: start refuses while another checkout
// serves the port, and says which, unless --replace. setup clones each repo from its prod checkout's
// origin and installs it; it never touches prod. refresh builds a new copy beside the
// staging copy and swaps it in when it is complete (a failure keeps the old one). The
// copy has no .git (it cannot push to the workspace repo) and leaves out this
// machine's remote-access and process folders (.dodd/remote, .dodd/run, .dodd/services) and the
// dashboard's kept documents (.dodd/cache/kept);
// databases are copied through SQLite's online backup while prod writes them,
// prod paths become dev paths, start.bat and open.bat start the staging
// dashboard, and its dodd.config.yaml is marked staging with every job paused.
// start runs a dev core checkout's dashboard on the copy, without the scheduler.

import fs from 'node:fs';
import path from 'node:path';
import { childEnv, execFileSync, installedNeeds, settingsNotes, spawn, spawnSync, withWithheld } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { askBackgroundStop, endRunner, liveBackground, runnerGone, stopConfirmed, unsureClaim } from './lib/background.mjs';
import { readStatus } from './lib/git-status.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { runPnpm } from './lib/pnpm.mjs';
import { KEEP_FILE, MARKER, PROD_PORT, SERVING_FILE, artifactInstructions, artifactPacks, configFiles, copyWorkspace, identifyListener, isStagingWorkspace, layoutOf, listenerProcesses, missingProviderEntries, missingStagingModuleRoots, moduleRootInside, moduleRootsFor, packCheckout, parseArgs, pidAlive, prodPacks as packsOf, prodPathsLeft, prodToDev, provisionArtifact, readServing, refreshBlocker, resolveOrg, samePath, servingCore, servingDecision, sqliteBackup, stagingConfig, stagingLaunchers, stagingModuleRoots, stagingOwnFiles, swapIn, tryGit } from './lib/staging.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fail = (msg, code = 1) => {
  console.error(`staging: ${msg}`);
  process.exit(code);
};
const args = parseArgs(process.argv.slice(2));
const cmd = args.cmd;
if (args.errors.length) fail(`${args.errors.join('; ')}\nusage: staging.mjs <setup|refresh|start|stop|status> [--ws <prod workspace>] [--org <org>] [--core <checkout>] [--pack <checkout>]... [--artifact <pack>[=<folder>]]... [--copy <staging copy>] [--replace] [--port 38473] (see the header)`, 2);

const where = resolveOrg(CORE, { org: args.org });
if (where.error) fail(where.error);
if (args.copy && !['start', 'stop', 'status'].includes(cmd)) fail('--copy goes with start, stop and status', 2);
const L = layoutOf(where.base, args.ws, { org: where.org, staging: args.copy });
// stop leaves a note for the background start of the workspace it is given: never for an installed one.
if (args.copy && cmd === 'stop' && !fs.existsSync(path.join(L.stagingWs, MARKER))) fail(`--copy ${L.stagingWs} is not a staging copy`, 2);
const port = args.port;
/** A yaml library from whichever core has its dependencies installed. */
const yaml = () => {
  for (const c of [CORE, L.devCore, L.prodCore]) {
    try {
      return yamlLib(c);
    } catch {
      /* next */
    }
  }
  fail('no core with its dependencies installed to read YAML with (pnpm install in the dev clone)');
};
const branchOf = (dir) => tryGit(dir, 'branch', '--show-current') || `detached at ${tryGit(dir, 'describe', '--tags', '--always')}`;

function prodModuleRoots() {
  const cfg = path.join(L.prodWs, 'dodd.config.yaml');
  if (!fs.existsSync(cfg)) return [];
  return yaml().parse(fs.readFileSync(cfg, 'utf8'))?.moduleRoots ?? [];
}

/** The prod workspace's packs, by the path the install names them (lib/staging.mjs, prodPacks). */
const prodPacks = () => packsOf(L, prodModuleRoots());

/** Check the configured staging package paths, including their selected --pack destinations. */
function stagingRootsProblem(missing) {
  if (!missing.length) return null;
  return `unavailable staging moduleRoots directories:\n- ${missing.join('\n- ')}\n`
    + 'For Git packs, check that the dev checkout contains the configured module root. For artifact packs, provision a compatible artifact in the staging package tree: staging.mjs setup --artifact <pack>[=<folder>] copies one (docs/shipping.md).';
}

function mapStagingConfigRoots(text) {
  const doc = yaml().parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  const roots = doc.toJS()?.moduleRoots;
  const mapped = stagingModuleRoots(L, roots);
  if (!Array.isArray(mapped) || !mapped.some((root, i) => root !== roots[i])) return { text, roots };
  mapped.forEach((root, i) => { if (root !== roots[i]) doc.setIn(['moduleRoots', i], root); });
  return { text: String(doc), roots: mapped };
}

async function portBusy(p) {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port: p });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}

async function listenerOn(p, record) {
  if (!await portBusy(p)) {
    if (record?.port === p && pidAlive(record.pid) && pidAlive(record.childPid)) return { kind: 'unknown', pids: [record.pid] };
    return { kind: 'free', pids: [] };
  }
  const data = { ...listenerProcesses(p), record, port: p, workspace: L.stagingWs };
  const listener = identifyListener(data);
  if (!listener.dashboard) return listener;
  // A different Next process can use any workspace, even from the same checkout.
  // Read the workspace from the dashboard itself and recheck the port owner.
  try {
    const response = await fetch(`http://127.0.0.1:${p}/api/workspace-config`, { redirect: 'error', signal: AbortSignal.timeout(2500) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return listener;
    const config = (await response.json())?.path;
    if (typeof config !== 'string' || !path.isAbsolute(config) || !/^dodd\.config\.yaml$/i.test(path.basename(config))) return listener;
    const checked = identifyListener({ ...data, reportedWorkspace: path.dirname(config) });
    if (checked.kind !== 'unknown' && listenerProcesses(p).pids.join() === listener.pids.join()) return checked;
  } catch {
    // No verifiable workspace for this listener.
  }
  return listener;
}

async function requireRefreshSafe() {
  // Waiting to restart after a crash it holds no port, and would bring the old copy back during the refresh.
  const unsure = unsureClaim(L.stagingWs);
  // With --ws: without it, a workspace folder that is not called dodd is not the one the stop looks at.
  const stopCommand = `staging.mjs stop --ws "${L.prodWs}"`;
  if (unsure) throw new Error(`the claim of a background start of the staging copy (${unsure}) cannot be checked, so it may be about to start the old copy again. Run ${stopCommand}, then refresh. If the stop could not make sure and no background start of the copy runs, delete that file.`);
  const background = liveBackground(L.stagingWs);
  if (background && !await portBusy(background.port)) throw new Error(`a background start of the staging copy runs (runner pid ${background.runner.pid}) although its dashboard does not. Run ${stopCommand} --port ${background.port}, then refresh.`);
  const record = readServing(L.stagingWs);
  const ports = [port];
  if (Number.isInteger(record?.port) && record.port > 0 && record.port <= 65535 && record.port !== PROD_PORT && record.port !== port) ports.push(record.port);
  for (const p of ports) {
    const message = refreshBlocker(await listenerOn(p, record), p);
    if (message) throw new Error(message);
  }
}

/** Stop the staging dashboard a serving record names (its process tree, by pid only), and wait for the port. */
async function stopServing(rec) {
  if (!rec || rec.port === PROD_PORT || rec.port !== port) fail(`refusing to stop anything but the staging dashboard on ${port}`);
  // A background start of the copy would take what ends here for a crash and start it again.
  const background = askBackgroundStop(L.stagingWs, rec.port);
  if (background?.record && !background.noted && !await endRunner(L.stagingWs, background.record)) fail('the background start of the staging dashboard did not stop');
  for (const pid of [rec.pid, rec.childPid].filter(pidAlive)) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* gone */
      }
    }
  }
  for (let i = 0; i < 60 && (await portBusy(port)); i += 1) await new Promise((r) => setTimeout(r, 250));
  if (background?.noted && !await runnerGone(L.stagingWs, background.record)) fail('the background start of the staging dashboard did not stop');
  if (await portBusy(port)) fail(`stopped pid ${rec.pid}, but ${port} is still taken`);
  fs.rmSync(path.join(L.stagingWs, SERVING_FILE), { force: true });
  return stopConfirmed(L.stagingWs, background?.doubt);
}

function cloneInto(prodDir, devDir) {
  if (fs.existsSync(path.join(devDir, '.git'))) {
    console.log(`  ${path.relative(L.org, devDir)}: already cloned (${tryGit(devDir, 'branch', '--show-current') || 'detached'})`);
    return false;
  }
  const url = tryGit(prodDir, 'remote', 'get-url', 'origin');
  if (!url) fail(`${prodDir} has no origin remote to clone from`);
  console.log(`  ${path.relative(L.org, devDir)}: cloning ${url}`);
  fs.mkdirSync(path.dirname(devDir), { recursive: true });
  execFileSync('git', ['clone', '--quiet', url, devDir], { stdio: 'inherit' });
  return true;
}

/**
 * Packs installed without git: found in the staging package tree, copied there from an explicit source, or
 * the reason setup stops. A configured module root is never left missing without saying how to provide it.
 */
function stageArtifacts(gitPackDirs) {
  const roots = prodModuleRoots();
  const artifacts = artifactPacks(L, roots, gitPackDirs);
  const unknown = args.artifacts.filter((a) => !artifacts.some((p) => p.name === a.name));
  if (unknown.length) fail(`--artifact ${unknown.map((a) => a.name).join(', ')}: no pack of that name is configured in moduleRoots without git (artifact packs: ${artifacts.map((p) => p.name).join(', ') || 'none'})`);
  const unresolved = [];
  for (const pack of artifacts) {
    const shown = path.relative(L.org, pack.dev);
    const asked = args.artifacts.find((a) => a.name === pack.name);
    if (fs.existsSync(pack.dev)) {
      console.log(`  ${shown}: already there${asked ? ' (not replaced)' : ''}`);
    } else if (asked) {
      try {
        console.log(`  ${shown}: copied from ${provisionArtifact(pack, asked.source) === fs.realpathSync(pack.prod) ? 'the installed prod folder' : 'the folder you named'}`);
      } catch (e) {
        fail(`pack '${pack.name}' was not provisioned: ${e.message}`);
      }
    } else {
      unresolved.push(pack);
      continue;
    }
    const absent = missingProviderEntries(pack, (text) => yaml().parse(text));
    if (absent.length) fail(`pack '${pack.name}' at ${shown} is incomplete: ${absent.join(', ')} ${absent.length === 1 ? 'is' : 'are'} missing. A source clone needs its build; copy a built artifact instead (staging.mjs setup --artifact ${pack.name}=<folder>).`);
  }
  if (unresolved.length) fail(`${artifactInstructions(unresolved, L)}\n${stagingRootsProblem(missingStagingModuleRoots(L, stagingModuleRoots(L, roots))) ?? ''}`.trimEnd());
}

const commands = {
  async setup() {
    if (!fs.existsSync(L.prodCore)) fail(`no prod core at ${L.prodCore}: this expects the org layout (docs/setup.md)`);
    console.log(`Dev clones in ${L.dev}:`);
    const coreNew = cloneInto(L.prodCore, L.devCore);
    const packs = prodPacks().map((p) => ({ prod: p, dev: L.devOf(p) }));
    const packNew = packs.map((p) => cloneInto(p.prod, p.dev));
    // The core first: a pack's link: dependencies point into the dev core.
    if (coreNew || !fs.existsSync(path.join(L.devCore, 'node_modules'))) {
      if (runPnpm(['install', '--config.confirm-modules-purge=false'], { cwd: L.devCore }) !== 0) fail('pnpm install failed in the dev core');
      execFileSync(process.execPath, [path.join(L.devCore, 'ops', 'scripts', 'ensure-native.mjs')], { stdio: 'inherit' });
    }
    packs.forEach((p, i) => {
      if ((packNew[i] || !fs.existsSync(path.join(p.dev, 'node_modules'))) && fs.existsSync(path.join(p.dev, 'package.json'))) {
        if (runPnpm(['install', '--config.confirm-modules-purge=false'], { cwd: p.dev }) !== 0) fail(`pnpm install failed in ${p.dev}`);
      }
    });
    stageArtifacts(packs.map((p) => p.prod));
    const problem = stagingRootsProblem(missingStagingModuleRoots(L, stagingModuleRoots(L, prodModuleRoots())));
    if (problem) fail(problem);
    console.log('\nNext: node ops/scripts/staging.mjs refresh (from the dev core), then start.');
    console.log('Work in the dev clones on feature branches; the prod checkouts only take releases (upgrade.mjs).');
  },

  async refresh() {
    if (!fs.existsSync(path.join(L.prodWs, 'content'))) fail(`no workspace at ${L.prodWs} (pass --ws)`);
    if (isStagingWorkspace(L.prodWs)) fail(`${L.prodWs} is itself a staging copy`);
    if (!fs.existsSync(L.devCore)) fail(`no dev core at ${L.devCore}: run staging.mjs setup first`);
    try {
      await requireRefreshSafe();
    } catch (e) {
      fail(e.message);
    }
    // Only a folder this script made is replaced. What exists only on staging is carried over:
    // the files staging-keep.txt lists go back in place, other staging-only top-level files
    // to .staging-dropped/.
    let own = { keep: {}, dropped: [], refused: [] };
    const current = fs.lstatSync(L.stagingWs, { throwIfNoEntry: false });
    if (current) {
      if (!current.isDirectory() || !fs.existsSync(path.join(L.stagingWs, MARKER))) fail(`${L.stagingWs} exists and is not a staging copy; move it away first`);
      own = stagingOwnFiles(L.stagingWs, L.prodWs);
    }
    const backupDb = sqliteBackup(L.devCore) ?? sqliteBackup(CORE);
    if (!backupDb) fail('better-sqlite3 is not installed in the dev core (run staging.mjs setup)');
    // The new copy is built beside the old one and swapped in when it is complete and
    // checked: any failure leaves the old copy as it was. Leftovers of an earlier
    // failed run (this script's own names) go first.
    const fresh = `${L.stagingWs}.new`;
    const stale = fs.lstatSync(fresh, { throwIfNoEntry: false });
    if (stale && !stale.isDirectory()) fail(`${fresh} is not a staging directory; move it away first`);
    if (stale) fs.rmSync(fresh, { recursive: true, force: true });
    const recovery = `${L.stagingWs}.old`;
    console.log(`Copying ${L.prodWs} -> ${L.stagingWs}`);
    const marker = path.join(fresh, MARKER);
    let result;
    try {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, JSON.stringify({ from: L.prodWs, refreshing: new Date().toISOString(), port }, null, 2) + '\n');
      const stats = await copyWorkspace(L.prodWs, fresh, { backupDb });
      const toDev = prodToDev(L);
      let rewritten = 0;
      for (const rel of configFiles(fresh)) {
        const f = path.join(fresh, rel);
        const before = fs.readFileSync(f, 'utf8');
        const after = toDev(rel === 'dodd.config.yaml' ? mapStagingConfigRoots(before).text : before);
        if (after !== before) {
          fs.writeFileSync(f, after);
          rewritten += 1;
        }
      }
      const cfgFile = path.join(fresh, 'dodd.config.yaml');
      if (fs.existsSync(cfgFile)) fs.writeFileSync(cfgFile, stagingConfig(fs.readFileSync(cfgFile, 'utf8'), yaml(), { prodName: path.basename(L.prodWs) }));
      for (const [rel, bytes] of Object.entries(own.keep)) {
        const f = path.join(fresh, rel);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, bytes);
      }
      if (fs.existsSync(cfgFile)) {
        const before = fs.readFileSync(cfgFile, 'utf8');
        const mapped = mapStagingConfigRoots(before);
        const problem = stagingRootsProblem(missingStagingModuleRoots(L, mapped.roots));
        if (problem) throw new Error(problem);
        if (mapped.text !== before) fs.writeFileSync(cfgFile, mapped.text);
      }
      for (const [name, text] of Object.entries(stagingLaunchers())) {
        const file = path.join(fresh, name);
        fs.writeFileSync(file, text, { flush: true });
        if (name.endsWith('.sh')) fs.chmodSync(file, 0o755);
      }
      // Nothing written through the copy may reach the prod workspace.
      const left = prodPathsLeft(fresh, L);
      if (left.length) throw new Error(`still names the prod workspace (${L.prodWs}): ${left.join(', ')}`);
      fs.writeFileSync(marker, JSON.stringify({ from: L.prodWs, refreshedAt: new Date().toISOString(), port }, null, 2) + '\n');
      result = { stats, rewritten };
    } catch (e) {
      fs.rmSync(fresh, { recursive: true, force: true });
      const kept = fs.lstatSync(recovery, { throwIfNoEntry: false }) ? ` (recovery path kept at ${recovery})` : '';
      fail(`refresh failed, the old staging copy is kept${current || kept ? '' : ' (there was none)'}${kept}: ${e.message}`);
    }
    let swapped;
    try {
      await requireRefreshSafe();
      swapped = swapIn(fresh, L.stagingWs);
    } catch (e) {
      fs.rmSync(fresh, { recursive: true, force: true });
      fail(`the new copy could not replace ${L.stagingWs} (is a program holding a file in it open?); the old copy is kept: ${e.message}`);
    }
    const { stats, rewritten } = result;
    const kept = Object.keys(own.keep).filter((r) => !r.startsWith('.staging-dropped'));
    if (kept.length) console.log(`  kept from the old copy (${KEEP_FILE}): ${kept.join(', ')}`);
    if (own.dropped.length) console.log(`  only on staging, not in ${KEEP_FILE}, saved to .staging-dropped/: ${own.dropped.join(', ')}`);
    if (own.refused.length) console.log(`  listed in ${KEEP_FILE} but not kept, because it belongs to this machine's running workspace or a link leads out of the copy: ${own.refused.join(', ')}`);
    if (swapped.leftover) console.log(`  note: the old copy could not be deleted; remove ${swapped.leftover} yourself`);
    console.log(`  ${stats.files} files, ${stats.dbs} database(s) by online backup, ${rewritten} file(s) pointed at dev${stats.skipped.length ? `; skipped ${stats.skipped.length}: ${stats.skipped.join(', ')}` : ''}`);
    if (stats.nested.length) console.log(`  nested workspace copies not copied (the state backup leaves them out too): ${stats.nested.join(', ')}`);
    if (stats.machine.length) console.log(`  not copied, because they belong to this machine's running workspace or are built again: ${stats.machine.join(', ')}`);
    console.log(`  dodd.config.yaml: instance.staging, scheduler paused; no config file names the prod workspace. start.bat starts the staging dashboard on ${port}.`);
    console.log(`\nNext: node ops/scripts/staging.mjs start (or ${path.join(L.stagingWs, 'start.bat')}).`);
  },

  async start() {
    if (!fs.existsSync(path.join(L.stagingWs, MARKER))) fail(`no staging copy at ${L.stagingWs}: run staging.mjs refresh first`);
    const configFile = path.join(L.stagingWs, 'dodd.config.yaml');
    const configText = fs.existsSync(configFile) ? fs.readFileSync(configFile, 'utf8') : null;
    const doc = configText === null ? null : yaml().parseDocument(configText);
    if (doc?.errors.length) fail(doc.errors[0].message);
    const cfg = doc?.toJS();
    if (cfg?.launch !== undefined) {
      fail('staging refuses a production launch strategy; refresh the staging copy');
    }
    const pick = servingCore(L, CORE, args.core, { anyClone: !!args.copy });
    if (pick.error) fail(pick.error);
    const core = pick.core;
    const packs = args.packs.map((p) => packCheckout(L, p));
    const bad = packs.find((p) => p.error);
    if (bad) fail(bad.error);

    // Resolve the paths for this run before a replacement can stop the serving dashboard.
    const record = readServing(L.stagingWs);
    const priorPacks = Array.isArray(record?.packs) && pidAlive(record.pid) && pidAlive(record.childPid)
      ? record.packs.filter((dir) => typeof dir === 'string' && path.isAbsolute(dir)) : [];
    const roots = cfg?.moduleRoots ?? [];
    const mapped = stagingModuleRoots(L, roots);
    const { roots: nextRoots, changed, managed } = moduleRootsFor(mapped, L.stagingWs, packs, path.join(L.dev, 'packages'));
    const unused = packs.filter((p) => !nextRoots.some((root) => moduleRootInside(root, L.stagingWs, p.top)));
    if (unused.length) {
      if (!doc) fail(`--pack needs ${configFile} with moduleRoots`);
      fail(`--pack ${unused.map((p) => p.top).join(', ')}: no moduleRoots entry in ${configFile} belongs to that pack`);
    }

    // One staging dashboard at a time: the copy is shared, and so is the port.
    if (record?.port !== port && Number.isInteger(record?.port) && pidAlive(record.pid) && pidAlive(record.childPid)) {
      fail(`the staging copy has a live serving record for port ${record.port} (pid ${record.pid}); stop it before starting on ${port}`);
    }
    const decision = servingDecision({ listener: await listenerOn(port, record), record, core, packs: packs.map((p) => p.top), port, replace: args.replace });
    const problem = stagingRootsProblem(missingStagingModuleRoots(L, mapped, nextRoots, managed, priorPacks));
    if (problem) fail(problem);
    if (decision.action === 'refuse') fail(decision.message);
    if (decision.action === 'replace') {
      console.log(decision.message);
      await stopServing(record);
    }

    // Dependencies of the checkout to serve (worktrees do not share node_modules).
    const next = path.join(core, 'apps', 'control-plane', 'node_modules', 'next', 'dist', 'bin', 'next');
    if (!fs.existsSync(next)) {
      console.log(`Installing dependencies in ${core} (no node_modules there yet)`);
      if (runPnpm(['install', '--config.confirm-modules-purge=false'], { cwd: core }) !== 0 || !fs.existsSync(next)) {
        fail(`pnpm install failed in ${core}; run it there yourself: node "%APPDATA%/npm/node_modules/pnpm/bin/pnpm.mjs" install, then node ops/scripts/ensure-native.mjs`);
      }
      execFileSync(process.execPath, [path.join(core, 'ops', 'scripts', 'ensure-native.mjs')], { stdio: 'inherit' });
    }
    for (const p of packs) {
      if (fs.existsSync(path.join(p.top, 'package.json')) && !fs.existsSync(path.join(p.top, 'node_modules'))) {
        console.log(`  note: ${p.top} has no node_modules; a pack job that needs its dependencies will fail there (pnpm install in it, if its link: paths resolve from there)`);
      }
    }

    if (changed || mapped.some((root, i) => root !== roots[i])) {
      if (fs.readFileSync(configFile, 'utf8') !== configText) fail(`${configFile} changed during start; try again`);
      doc.set('moduleRoots', nextRoots);
      fs.writeFileSync(configFile, String(doc));
      console.log(`  moduleRoots in the staging copy: ${nextRoots.join(', ')}`);
    }

    const app = path.join(core, 'apps', 'control-plane');
    const env = { ...process.env, DODD_HOME: L.stagingWs, PORT: String(port), DODD_SCHEDULER: '0' };
    delete env.JARVIS_HOME;
    const branch = branchOf(core);
    console.log(`Staging dashboard: ${core} (${branch}) on ${L.stagingWs}`);
    for (const p of packs) console.log(`  pack: ${p.top} (${branchOf(p.top)})`);
    console.log(`  http://localhost:${port}   (no scheduler; Ctrl-C stops it)`);
    // As in start-dashboard.mjs: this window and the logs of its jobs say by name what was kept back.
    const made = childEnv({ env, program: 'dodd', needs: installedNeeds(L.stagingWs, core), inherited: process.env });
    for (const line of settingsNotes('the staging dashboard', made, 'nothing installed names them')) console.log(`[dodd] ${line}`);
    const child = spawn(process.execPath, [next, 'dev', '-H', '127.0.0.1', '-p', String(port)], { cwd: app, env: withWithheld(made.env, made.removed), stdio: 'inherit' });
    const servingFile = path.join(L.stagingWs, SERVING_FILE);
    fs.mkdirSync(path.dirname(servingFile), { recursive: true });
    fs.writeFileSync(servingFile, JSON.stringify({ pid: process.pid, childPid: child.pid, core, workspace: L.stagingWs, branch, packs: packs.map((p) => p.top), port, startedAt: new Date().toISOString() }, null, 2) + '\n');
    const clear = () => {
      if (readServing(L.stagingWs)?.pid === process.pid) fs.rmSync(servingFile, { force: true });
    };
    process.on('exit', clear);
    // Ctrl-C reaches next too: wait for it to exit, then clear the record and exit with it.
    process.on('SIGINT', () => {});
    child.on('exit', (code) => process.exit(code ?? 0));
  },

  /** The staging dashboard on the port, verified like start --replace verifies it; any other listener is left alone. */
  async stop() {
    const rec = readServing(L.stagingWs);
    const listener = await listenerOn(port, rec);
    if (listener.kind === 'free') {
      // Waiting to restart after a crash, a background start would bring it back.
      const background = askBackgroundStop(L.stagingWs, port);
      if (background?.record && !await runnerGone(L.stagingWs, background.record, background.noted ? 10_000 : 0)) fail('the background start of the staging dashboard did not stop');
      if (!await stopConfirmed(L.stagingWs, background?.doubt)) process.exit(1);
      console.log(`Staging dashboard: not running on ${port}`);
      return;
    }
    const decision = servingDecision({ listener, record: rec, core: rec?.core, packs: rec?.packs, port, replace: true });
    if (decision.action !== 'replace') fail(decision.message, 2);
    console.log(decision.message);
    if (!await stopServing(rec)) process.exitCode = 1;
    console.log(`Stopped the staging dashboard on ${port}.`);
  },

  async status() {
    const row = (label, dir) => {
      if (!fs.existsSync(path.join(dir, '.git'))) return console.log(`  ${label}: not cloned (${dir})`);
      const branch = branchOf(dir);
      const { dirty, unread } = readStatus(dir);
      const tag = tryGit(dir, 'describe', '--tags', '--exact-match');
      console.log(`  ${label}: ${branch}${tag ? ` (release ${tag})` : ''}${unread ? `, uncommitted changes not known: git status failed (${unread})` : dirty.length ? `, ${dirty.length} uncommitted` : ''}`);
    };
    console.log(`Prod (${L.org}):`);
    row('core', L.prodCore);
    for (const p of prodPacks()) row(path.relative(L.org, p), p);
    console.log(`Dev (${L.dev}):`);
    row('core', L.devCore);
    for (const p of prodPacks()) row(path.relative(L.org, p), L.devOf(p));
    const marker = path.join(L.stagingWs, MARKER);
    if (fs.existsSync(marker)) {
      const m = JSON.parse(fs.readFileSync(marker, 'utf8'));
      console.log(`Staging copy: ${L.stagingWs}, refreshed ${m.refreshedAt}`);
    } else console.log(`Staging copy: none (staging.mjs refresh)`);
    const rec = readServing(L.stagingWs);
    const listener = await listenerOn(port, rec);
    if (listener.kind === 'staging') {
      console.log(`Staging dashboard: running, http://localhost:${port}`);
      console.log(`  serving ${rec.core} (${rec.branch}), pid ${rec.pid}, since ${rec.startedAt}`);
      for (const p of rec.packs ?? []) console.log(`  pack: ${p}`);
      console.log('  The staging copy is shared: whoever wants it next takes turns (or start --replace).');
    } else if (listener.kind !== 'free') console.log(servingDecision({ listener, record: rec, port }).message);
    else console.log(`Staging dashboard: not running${rec ? ' (a stale serving record is left; the next start replaces it)' : ''}`);
    if (!samePath(CORE, L.devCore)) console.log(`This script: ${CORE} (${branchOf(CORE)}); start from here serves ${servingCore(L, CORE).core ?? L.devCore}`);
  },
};

if (!commands[cmd]) fail('usage: staging.mjs <setup|refresh|start|stop|status> [--ws <prod workspace>] [--org <org>] [--core <checkout>] [--pack <checkout>]... [--replace] [--port 38473] (see the header)', 2);
await commands[cmd]();
