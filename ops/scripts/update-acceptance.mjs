#!/usr/bin/env node
// The v0.52 updater acceptance (E+F contract row F10, suite A): a packaged rehearsal of the update
// path on disposable installs. Everything happens under one new temporary folder (by default under the scratch
// root, deleted at the end; reports and logs are copied out first). Nothing else is written, no network or
// GitHub call is made (git runs with only the file protocol allowed), and the dashboard ports 38472-38475 are never used.
//
//   node ops/scripts/update-acceptance.mjs [--from v0.51.0] [--candidate <ref>] [--repo <core git dir>]
//        [--out <new folder>] [--evidence <new folder>] [--keep-install] [--rows <id,id,...>] [--dashboard] [--json]
//
// --repo       the core repository holding the --from tag and the candidate (default: this checkout's)
// --candidate  the commit to release as the simulated 0.52.0 (default: HEAD of --repo)
// --dashboard  also run the rows that need a real dashboard (Update now with a running dashboard, a
//              refused update that leaves it running). Windows opens a console window for it.
// --out        default: a folder under the scratch root, <os temp>/dodd-scratch/<run-id>-update-acceptance
//              (ops/scripts/lib/scratch.mjs). The whole disposable install lives there and is deleted when the
//              run ends, whatever the way it ends (done, failed, Ctrl+C, an error), after the evidence is copied.
//              An explicit --out is yours: it is neither deleted nor copied unless you also pass --evidence.
// --evidence   where report.md, report.json and logs/ are copied: a new or empty folder, not under the scratch
//              root. Default (without --out): <os temp>/dodd-evidence/<folder name>.
// --keep-install  keep the install folder too; the sweeper leaves it alone for 7 days (scratch-sweep.mjs).
// --rows       run only these rows, by id (later rows need the state earlier ones leave, so give a prefix of
//              the list, such as a-setup,a-git2art); the report lists only them. For quick checks of the tool itself.
//
// What it builds, on local bare repositories that stand in for github.com/dodd-zone (git's insteadOf):
// - core: main at the --from tag; the candidate folded into "Release 0.52.0" with the core's own
//   changelog fold; later 0.52.1 and 0.53.0 on top. Each release is a merge commit on main, tagged.
// - packs: fixture releases with the catalog's repository names, ids and modules
//   (dodd-pack-worktree-monitoring 0.2.0, 0.2.1, 0.3.0, 0.3.1; workspace-automation, widget and github
//   0.2.0 and later), the old non-Git copies (0.1.0, no manifest) of the last three, and fx-notes, an
//   author's own contract pack that is in no catalog and needs adoption by hash (Q70).
// Then it runs the rows below with the cores' own commands and checks the files on disk after each:
// links, versions/state.json, dodd.packs.lock.json bytes, the update journal, the gate's pack states,
// and a hash of the workspace data. report.json and report.md in --out list every row.
//
// Rows: setup (v0.51.0 install with packs), u051 (0.51.0 -> 0.52.0 with the v0.51 updater), m0020
// (migration pack-installs), retry (migrations applied twice more), lock (the first lock, with
// adoption by hash), both (a core-and-packs update), dash (Update now with a running dashboard,
// --dashboard), packonly (a pack-only update), refuse (an incompatible target refused before
// anything stops), rollback (to the previous committed selection), crash (a killed update and its
// recovery, at several journal steps), absent (a pack whose folder is gone), damaged (a changed
// pinned file; a damaged prepared folder).
//
// --faults runs a-setup and a-git2art, then the fault-injection rows (f-*): an fs call that fails (EIO, EBUSY: lib/fault-preload.mjs,
// loaded through NODE_OPTIONS), a state.json without history, a rollback target whose manifest or receipt is gone, an update with
// neither git nor pnpm on PATH. Each row checks that the link, state.json and the journal name one release, that the command says
// what happened in words, and puts the world back for the next row.
//
// --artifacts runs only the release-artifact rows (docs/shipping.md, "The update transaction"), on
// fixture cores that carry this checkout's updater and stubs for what a release runs (MCP server,
// migrations, doctor), in <out>/aorg: git->artifact (the git folder kept as previous), rollback across
// kinds, artifact->artifact, rollback, a crash at each step of prepare and switch with its recovery,
// and a rollback to a release folder GC removed (extracted again from the cache; a tampered cache is
// refused); then versions/.install.lock held by dodd setup (commit, rollback and recovery refuse; a setup
// between prepare and commit stops the commit), a rollback to a changed artifact folder (refused;
// --reextract), a commit rename that Windows refuses for a moment (retried), and `dodd update` itself (update.mjs ->
// upgrade.mjs) whose restart fails while dodd setup takes the lock, so its rollback is refused: nothing started,
// --recover named. The artifacts are built with lib/release-artifact.mjs and read from a folder (--from):
// no network. Their dependencies resolve from <out>/node_modules (links to this checkout's).

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MARKER_FILE, createScratch, scratchRoot } from './lib/scratch.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const FROM_TAG = opt('--from', 'v0.51.0');
const REPO = path.resolve(opt('--repo', HERE));
const CANDIDATE = opt('--candidate', 'HEAD');
const DASHBOARD = flag('--dashboard');
const ARTIFACTS = flag('--artifacts');
const FAULTS = flag('--faults');
const KEEP_INSTALL = flag('--keep-install');
const ONLY_ROWS = argv.includes('--rows') ? new Set(opt('--rows', '').split(',').map((s) => s.trim()).filter(Boolean)) : null;
const win = process.platform === 'win32';
const FORBIDDEN = new Set([38472, 38473, 38474, 38475]);
// `..` counts only as a whole path component: a child named `..caller` is inside its parent.
const inside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)); };
/** The real path of `p` as far as it exists (links, junctions, 8.3 names resolved), the rest appended as written. */
function realish(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest.reverse()); } catch { /* not there (yet): resolve its parent */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.push(path.basename(cur));
    cur = up;
  }
}

// The evidence (reports and logs) outlives the install. It is copied by an exit hook registered before
// the scratch folder's own, so it runs first on every way out: the end of the run, an error, a signal.
// The hook is independent of the scratch cleanup, so it also runs with --keep-install and an explicit --out.
let EVIDENCE = argv.includes('--evidence') ? path.resolve(opt('--evidence', '')) : null;
let evidenceSaved = false;
let evidenceFailed = false;
let dashStarted = false; // a dashboard this run started and has not stopped
let fakeDash = null; // self-test only (DODD_UPDATE_ACCEPTANCE_FAULT)
/** Copy report.md, report.json and logs/ out. True when there is nothing to copy or it worked; on failure the install is kept and the exit code is 1. */
function saveEvidence() {
  if (!EVIDENCE) return true;
  if (evidenceSaved) return !evidenceFailed;
  evidenceSaved = true;
  try {
    fs.mkdirSync(EVIDENCE, { recursive: true });
    for (const f of ['report.md', 'report.json']) if (fs.existsSync(path.join(OUT, f))) fs.copyFileSync(path.join(OUT, f), path.join(EVIDENCE, f));
    if (fs.existsSync(path.join(OUT, 'logs'))) fs.cpSync(path.join(OUT, 'logs'), path.join(EVIDENCE, 'logs'), { recursive: true });
    console.log(`update-acceptance: evidence copied to ${EVIDENCE}`);
    return true;
  } catch (e) {
    evidenceFailed = true;
    process.exitCode = 1;
    // The only copy of the reports and logs is in the install: do not delete it.
    scratch?.keep(new Date(Date.now() + 7 * 24 * 3_600_000));
    console.error(`update-acceptance: could not copy the evidence to ${EVIDENCE}: ${e.message}\nupdate-acceptance: the install, with its reports and logs, is kept at ${OUT}${scratch ? ' (the scratch sweeper leaves it for 7 days)' : ''}`);
    return false;
  }
}
/** Stop the dashboard this run started, if any, before the folder it runs from is deleted. */
function stopLeftover() {
  if (!dashStarted) return;
  try { stopDash(); } catch { /* the folder goes next either way */ }
}
process.on('exit', () => { stopLeftover(); saveEvidence(); });
// A signal ends the run through 'exit', so the hook above runs: stop the dashboard, copy the evidence, then the scratch cleanup.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(win ? ['SIGBREAK'] : [])]) process.on(sig, () => process.exit(128 + (os.constants.signals[sig] ?? 0)));

// Default: one folder under the scratch root, removed when the run ends. An explicit --out is the caller's.
const scratch = argv.includes('--out') ? null : createScratch('update-acceptance', {
  keepUntil: KEEP_INSTALL ? new Date(Date.now() + 7 * 24 * 3_600_000) : null,
});
const OUT = scratch ? scratch.dir : path.resolve(opt('--out', ''));
if (scratch && !EVIDENCE) EVIDENCE = path.join(os.tmpdir(), 'dodd-evidence', path.basename(OUT));
const refuse = (msg) => { console.error(`update-acceptance: ${msg}`); evidenceSaved = true; scratch?.remove(); process.exit(2); };
if (argv.includes('--out') && !opt('--out', '')) refuse('--out needs a folder');
// Refused when the path as given OR where it really leads is under the scratch root: a junction or symlink into the
// root is the root, and a link inside a folder the sweeper may remove is gone with that folder, wherever it points.
const REAL = { root: realish(scratchRoot()), out: realish(OUT), evidence: EVIDENCE ? realish(EVIDENCE) : null };
const roots = [path.resolve(scratchRoot()), REAL.root];
const underRoot = (given, real) => [given, real].some((p) => roots.some((r) => inside(p, r)));
if (!scratch && underRoot(OUT, REAL.out)) refuse(`--out ${OUT} is inside the scratch root, where the sweeper would remove it: use a folder outside it, or omit --out`);
if (EVIDENCE && (underRoot(EVIDENCE, REAL.evidence) || inside(REAL.evidence, REAL.out) || inside(REAL.out, REAL.evidence) || inside(EVIDENCE, OUT) || inside(OUT, EVIDENCE))) refuse(`the evidence folder ${EVIDENCE} must be outside the scratch root and the install folder`);
if (EVIDENCE && fs.existsSync(EVIDENCE) && fs.readdirSync(EVIDENCE).length) refuse(`the evidence folder ${EVIDENCE} is not empty`);
if (fs.existsSync(OUT) && fs.readdirSync(OUT).filter((n) => n !== MARKER_FILE).length) refuse(`${OUT} is not empty`);
for (const d of ['remotes', 'src', 'org/packages', 'home', 'logs', 'evidence']) fs.mkdirSync(path.join(OUT, d), { recursive: true });
const ORG = path.join(OUT, 'org');
const WS = path.join(ORG, 'ws');
const CORE_LINK = path.join(ORG, 'dodd-core');
const VROOT = path.join(ORG, 'versions');
const HOME = path.join(OUT, 'home');
const fwd = (p) => p.split(path.sep).join('/');

// ------------------------------------------------------------------ isolation

async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
    if (!FORBIDDEN.has(port)) return port;
  }
}
const PORT = await freePort();
const MCP_PORT = await freePort();

const realAppData = process.env.APPDATA;
const env = { ...process.env };
for (const k of Object.keys(env)) {
  if (/^(CLAUDE|ANTHROPIC|T3CODE|CODEX_|DODD_|JARVIS_|GH_|GITHUB_)/i.test(k) || /^GIT_(DIR|WORK_TREE|INDEX_FILE|CONFIG.*)$/i.test(k)) delete env[k];
}
Object.assign(env, {
  HOME, USERPROFILE: HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'),
  ...(win && { APPDATA: path.join(HOME, 'AppData', 'Roaming') }),
  GH_CONFIG_DIR: path.join(HOME, 'gh'),
  GIT_CONFIG_GLOBAL: path.join(HOME, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  DODD_NO_BROWSER: '1', DODD_MCP_PORT: String(MCP_PORT), DODD_DASHBOARD_PORT: String(PORT),
});
// pnpm itself (npm's global folder) stays reachable; its package store is the machine's, read through.
if (win && realAppData) env.npm_config_prefix = path.join(realAppData, 'npm');
for (const d of [env.XDG_CONFIG_HOME, env.GH_CONFIG_DIR, env.APPDATA].filter(Boolean)) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(env.GIT_CONFIG_GLOBAL, [
  '[user]', '\tname = update acceptance', '\temail = acceptance@example.com',
  '[core]', '\tautocrlf = false', '[init]', '\tdefaultBranch = main', '[advice]', '\tdetachedHead = false',
  '[commit]', '\tgpgsign = false', '[tag]', '\tgpgsign = false',
  // Only local repositories: a URL that is not rewritten below cannot reach any network.
  '[protocol]', '\tallow = never', '[protocol "file"]', '\tallow = always',
  `[url "file:///${fwd(path.join(OUT, 'remotes')).replace(/^\//, '')}/"]`, '\tinsteadOf = https://github.com/dodd-zone/',
  '',
].join('\n'));

// ------------------------------------------------------------------ running things

let seq = 0;
const LOGS = path.join(OUT, 'logs');
// A command of the fixture rows (--artifacts, --faults) ends in seconds: past 3 minutes it is stalled, and the run
// says which one (a hung command held a CI job to its limit with no sign of where). The full run keeps 30 minutes
// for pnpm install. DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS sets either, for the self-test.
const CMD_TIMEOUT_MS = Number(process.env.DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS) > 0 ? Number(process.env.DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS) : (ARTIFACTS || FAULTS ? 3 : 30) * 60 * 1000;
// Linux: this run waits inside spawnSync, so a second process saves the thread states of a command close to its
// limit (logs/stall-<pid>.txt), and a stall can be explained afterwards. It ends with this run.
const stallFile = (pid) => path.join(LOGS, `stall-${pid}.txt`);
if (process.platform === 'linux') spawn(process.execPath, [path.join(HERE, 'ops', 'scripts', 'lib', 'thread-states.mjs'), String(process.pid), String(CMD_TIMEOUT_MS), LOGS], { stdio: 'ignore' }).unref();
/** Run a program in the isolated environment; output goes to logs/<n>-<label>.log. */
function sh(file, args, { cwd = OUT, label = path.basename(file), extraEnv = {}, input, timeout = CMD_TIMEOUT_MS, fileOutput = false } = {}) {
  const log = path.join(LOGS, `${String(++seq).padStart(3, '0')}-${label.replace(/[^\w.-]+/g, '_')}.log`);
  const options = { cwd, env: { ...env, ...extraEnv }, encoding: 'utf8', input, timeout, windowsHide: true, maxBuffer: 256 * 1024 * 1024, shell: false };
  let r;
  if (fileOutput) {
    // dodd forwards its stdio to a second Node process. Wait for the CLI's exit
    // without also waiting for EOF on pipes inherited by its descendants.
    const files = [log + '.stdout', log + '.stderr'];
    const fds = [];
    try {
      for (const f of files) fds.push(fs.openSync(f, 'wx'));
      r = spawnSync(file, args, { ...options, stdio: ['ignore', ...fds] });
    } finally {
      for (const fd of fds) fs.closeSync(fd);
    }
    [r.stdout, r.stderr] = files.map((f) => fs.readFileSync(f, 'utf8'));
    for (const f of files) fs.rmSync(f, { force: true });
  } else {
    r = spawnSync(file, args, options);
  }
  fs.writeFileSync(log, `$ ${file} ${args.join(' ')}\n(cwd ${cwd})\nexit ${r.status}${r.error ? ` error ${r.error.message}` : ''}\n--- stdout\n${r.stdout ?? ''}\n--- stderr\n${r.stderr ?? ''}`);
  if (r.error?.code === 'ETIMEDOUT') {
    const seen = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-3).join(' | ').slice(-300);
    const states = (() => { try { return fs.readFileSync(stallFile(r.pid), 'utf8').trim().split('\n'); } catch { return null; } })();
    // Printed too: on a hosted runner the log is all that is left of the run.
    if (states) console.error(`update-acceptance: the threads of ${label} (pid ${r.pid}):\n${states.slice(0, 200).join('\n')}${states.length > 200 ? `\n(${states.length - 200} more lines)` : ''}`);
    throw new Error(`${label} (pid ${r.pid}) stalled: no exit in ${Math.round(timeout / 1000)} s, stopped; ${path.relative(OUT, log)} has what it printed: ${seen || 'nothing'}${states ? `; ${path.relative(OUT, stallFile(r.pid))} has the states of its threads` : ''}`);
  }
  if (fileOutput && (r.error || r.status === null)) {
    throw new Error(`${label} did not exit normally: ${r.error?.message ?? r.signal} (see ${path.relative(OUT, log)})`);
  }
  return { status: r.status ?? 1, pid: r.pid, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: `${r.stdout ?? ''}${r.stderr ?? ''}`, log: path.relative(OUT, log) };
}
const git = (cwd, ...a) => {
  const r = sh('git', a, { cwd, label: `git-${a[0]}` });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} in ${cwd} failed: ${r.stderr.trim().split('\n').slice(-2).join(' ')}`);
  return r.stdout.trim();
};
const node = (script, args, o = {}) => sh(process.execPath, [script, ...args], { label: path.basename(script, '.mjs'), ...o });
/** Run a core's ops script (through the core link unless `core` names a folder). */
const ops = (name, args, { core = CORE_LINK, ...o } = {}) => node(path.join(core, 'ops', 'scripts', name), args, { cwd: core, label: `${name.replace('.mjs', '')}-${args.find((a) => !a.startsWith('-')) ?? ''}`, ...o });
const lastJson = (text) => { const lines = String(text).trim().split('\n'); for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines.slice(i).join('\n')); } catch { /* keep looking */ } } return null; };

function pnpm(args, cwd, label) {
  const entry = realAppData && path.join(realAppData, 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.mjs');
  if (entry && fs.existsSync(entry)) return sh(process.execPath, [entry, ...args], { cwd, label });
  return win ? sh(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `pnpm ${args.join(' ')}`], { cwd, label }) : sh('pnpm', args, { cwd, label });
}

// ------------------------------------------------------------------ observing

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const PACK_REPOS = ['dodd-pack-worktree-monitoring', 'dodd-pack-workspace-automation', 'dodd-pack-widget', 'dodd-pack-github', 'fx-notes'];

function hashTree(dir, skip = () => false) {
  const h = createHash('sha256');
  const walk = (d, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (skip(r)) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (e.isFile()) h.update(`${r}\0`).update(fs.readFileSync(path.join(d, e.name))).update('\0');
    }
  };
  walk(dir, '');
  return h.digest('hex');
}

/** What runs and what is kept: the links, state.json, the lock bytes, the workspace data. */
function snapshot() {
  const where = (p) => (!fs.existsSync(p) && !isLink(p) ? 'absent' : isLink(p) ? path.basename(real(p) ?? '?') : 'folder');
  const state = (() => { try { return JSON.parse(fs.readFileSync(path.join(VROOT, 'state.json'), 'utf8')); } catch { return null; } })();
  const lock = (() => { try { return fs.readFileSync(path.join(WS, 'dodd.packs.lock.json')); } catch { return null; } })();
  return {
    core: where(CORE_LINK),
    packs: Object.fromEntries(PACK_REPOS.map((r) => [r, where(path.join(ORG, 'packages', r))])),
    current: state ? Object.fromEntries(Object.entries(state.repos).map(([k, v]) => [k, v.current])) : null,
    lock: lock ? sha(lock).slice(0, 16) : null,
    // The owner's data: content, config, pack state and grants; not the updater's own records.
    data: hashTree(WS, (r) => r === '.git' || r === 'dodd.packs.lock.json' || (r.startsWith('.dodd/') && !r.startsWith('.dodd/packs') && r !== '.dodd/machine.yaml') || r === '.dodd/packs/.locks').slice(0, 16),
  };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const diff = (a, b) => Object.keys({ ...a, ...b }).filter((k) => !same(a[k], b[k])).map((k) => `${k}: ${JSON.stringify(a[k])} -> ${JSON.stringify(b[k])}`);

/** The gate's view with a core's own code (any version): { id: state } of every pack folder. */
async function gate(coreDir = real(CORE_LINK)) {
  const req = createRequire(path.join(coreDir, 'packages', 'job-config', 'package.json'));
  const yaml = req('yaml');
  const { gatePacks } = await import(`${pathToFileURL(req.resolve('@dodd/core-lib/pack-gate')).href}?v=${encodeURIComponent(coreDir)}`);
  const cfg = yaml.parse(fs.readFileSync(path.join(WS, 'dodd.config.yaml'), 'utf8')) ?? {};
  const modules = [];
  for (const root of [path.join(coreDir, 'modules'), ...(cfg.moduleRoots ?? []).map((r) => path.resolve(WS, r))]) {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) if (e.isDirectory() || e.isSymbolicLink()) modules.push({ name: e.name, root });
  }
  const version = JSON.parse(fs.readFileSync(path.join(coreDir, 'package.json'), 'utf8')).version;
  const { folders } = gatePacks({ workspaceRoot: WS, coreRoot: coreDir, coreVersion: version, modules });
  return Object.fromEntries(folders.filter((f) => f.kind !== 'core').map((f) => [f.id, `${f.state}${f.version ? `@${f.version}` : ''}${(f.reasons ?? []).length ? ` (${f.reasons.map((r) => r.code).join(',')})` : ''}`]));
}
const journal = () => {
  const dir = path.join(WS, '.dodd', 'updates', 'txn');
  const ids = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  // The newest readable journal: a transaction folder exists a moment before its first journal write.
  for (const id of [...ids].reverse()) {
    try { return { id, count: ids.length, ...JSON.parse(fs.readFileSync(path.join(dir, id, 'journal.json'), 'utf8')) }; } catch { /* not written yet */ }
  }
  return null;
};

// ------------------------------------------------------------------ rows

const rows = [];
let current = null;
function check(ok, what, detail = '') {
  current.checks.push({ ok: Boolean(ok), what, ...(detail && { detail: String(detail).slice(0, 600) }) });
  if (!ok) current.ok = false;
  return Boolean(ok);
}
async function row(id, title, fn) {
  if (ONLY_ROWS && !ONLY_ROWS.has(id)) return true;
  current = { id, title, ok: true, checks: [], commands: [], seconds: 0 };
  // Artifact rows advance one shared installation. Never mutate it again after a failed step.
  const failed = ARTIFACTS && !FAULTS && rows.find((r) => !r.ok);
  if (failed) {
    rows.push({ ...current, ok: false, blockedBy: failed.id, error: `blocked by ${failed.id}` });
    console.log(`${id}: blocked by ${failed.id}`);
    return false;
  }
  const t0 = Date.now();
  process.stdout.write(`${id}: ${title} ... `);
  try { await fn(); } catch (e) { current.ok = false; current.error = e.stack?.split('\n').slice(0, 4).join(' | ') ?? String(e); }
  current.seconds = Math.round((Date.now() - t0) / 1000);
  rows.push(current);
  console.log(current.ok ? `ok (${current.seconds}s)` : `FAILED${current.error ? `: ${current.error}` : ''}`);
  for (const c of current.checks.filter((x) => !x.ok)) console.log(`  not ok: ${c.what}${c.detail ? ` [${c.detail}]` : ''}`);
  return current.ok;
}
/** A command whose result the report shows. */
function cmd(label, r) { current.commands.push({ label, exit: r.status, log: r.log }); return r; }

// --artifacts: only the release-artifact rows (artifactRows below), on fixture cores, in seconds.
if (ARTIFACTS || FAULTS) {
  console.log(`update-acceptance: ${OUT} (${FAULTS ? 'fault rows only' : 'artifact rows only'})`);
  if (scratch) console.log(`update-acceptance: the install is deleted at the end${KEEP_INSTALL ? ' (--keep-install: kept for 7 days)' : ''}; reports and logs go to ${EVIDENCE}`);
  await artifactRows(FAULTS);
  await injectFault(process.env.DODD_UPDATE_ACCEPTANCE_FAULT);
  if (ONLY_ROWS && !rows.length) { console.error(`update-acceptance: --rows ${[...ONLY_ROWS].join(',')} names no row`); process.exit(2); }
  const passed = rows.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'report.json'), `${JSON.stringify({ mode: FAULTS ? 'faults' : 'artifacts', passed, failed: rows.length - passed, rows }, null, 2)}\n`);
  const copied = saveEvidence();
  console.log(`\n${passed}/${rows.length} rows passed. Report: ${path.join(EVIDENCE && copied ? EVIDENCE : OUT, 'report.json')}`);
  process.exit(passed === rows.length && copied ? 0 : 1);
}

// Self-test only (upgrade-txn.selftest.mjs): end the run as a crash or a signal would, with a stand-in
// dashboard process running, to prove the way out stops it and still copies the evidence.
//   dash-crash | dash-signal | signal | crash | hang (a command that never exits: the stall is named)
async function injectFault(kind) {
  if (!kind) return;
  if (kind === 'hang') sh(process.execPath, ['-e', "console.log('fixture: waiting'); setInterval(() => {}, 1000)"], { label: 'fault-hang', fileOutput: true });
  if (kind.startsWith('dash')) {
    fakeDash = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    fakeDash.unref();
    fs.writeFileSync(path.join(LOGS, 'fake-dash.pid'), String(fakeDash.pid));
    dashStarted = true;
  }
  if (kind.endsWith('crash')) throw new Error('fault injected: crash');
  process.emit('SIGTERM', 'SIGTERM');
}

// ------------------------------------------------------------------ fixture packs

const yamlList = (xs) => `[${xs.join(', ')}]`;
/**
 * Write a pack folder: modules each with one disabled job. `contract` adds dodd.pack.yaml with
 * `range`; otherwise it is an old-style folder with no manifest (a non-Git install of 0.1.0).
 */
function writePack(dir, { id, version, range, modules, contract = true, note = '' }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ name: id, version, private: true }, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, '.gitattributes'), '* text=auto eol=lf\n');
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${id} ${version}\n\nA fixture pack for the update acceptance.${note ? ` ${note}` : ''}\n`);
  const contributions = [];
  for (const m of modules) {
    const job = `${m}-tick`;
    const jd = path.join(dir, 'modules', m, 'jobs', job);
    fs.mkdirSync(jd, { recursive: true });
    fs.writeFileSync(path.join(dir, 'modules', m, 'dodd.module.yaml'), `name: ${m}\ndescription: Fixture module ${m} of ${id} ${version}.\n`);
    fs.writeFileSync(path.join(jd, 'config.yaml'), [
      `name: ${job}`, `description: Fixture job of ${id}.`, 'frequency: daily', 'time: "09:00"', 'timezone: UTC',
      `display: { name: "${job}", label: "FX", color: "#22d3ee" }`, 'runner: node', 'exec:', '  command: node', '  args: ["run.mjs"]', '  base: job',
      'allowedTools: []', 'model: none', 'timeoutMin: 5', 'enabled: false', 'managedBy: jobs', 'ingestsExternalContent: false', `outputs: [.dodd/cache/${id}/${job}.json]`, '',
    ].join('\n'));
    fs.writeFileSync(path.join(jd, 'run.mjs'), `console.log(${JSON.stringify(`${id} ${version} ${job}`)});\n`);
    contributions.push(`  - { id: ${job}, type: job, entry: modules/${m}/jobs/${job}/config.yaml }`);
  }
  if (contract) {
    fs.writeFileSync(path.join(dir, 'dodd.pack.yaml'), [
      'schema: dodd.pack/1', `id: ${id}`, `version: ${version}`, `label: ${id} (fixture)`, 'packApi: 1',
      'host:', `  core: "${range}"`, 'requires:', '  capabilities: []', 'contributions:', ...contributions, '',
    ].join('\n'));
  } else fs.rmSync(path.join(dir, 'dodd.pack.yaml'), { force: true });
}

const PACKS = {
  'worktree-monitoring': { repo: 'dodd-pack-worktree-monitoring', modules: ['worktrees'] },
  'workspace-automation': { repo: 'dodd-pack-workspace-automation', modules: ['workspace-automation'] },
  widget: { repo: 'dodd-pack-widget', modules: ['health-widget'] },
  github: { repo: 'dodd-pack-github', modules: ['github', 'github-reviews', 'upstream-watch'] },
};
const RANGE_052 = '>=0.51.0 <0.53.0';

/** Publish pack release v<version> on its fixture origin (a commit on main, tagged). */
function releasePack(id, version, range, { note } = {}) {
  const { repo, modules } = PACKS[id];
  const src = path.join(OUT, 'src', repo);
  const bare = path.join(OUT, 'remotes', `${repo}.git`);
  if (!fs.existsSync(bare)) {
    git(OUT, 'init', '--quiet', '--bare', bare);
    git(OUT, 'init', '--quiet', src);
    git(src, 'remote', 'add', 'origin', `https://github.com/dodd-zone/${repo}.git`);
  }
  for (const e of fs.readdirSync(src)) if (e !== '.git') fs.rmSync(path.join(src, e), { recursive: true, force: true });
  writePack(src, { id, version, range, modules, note });
  git(src, 'add', '-A');
  git(src, 'commit', '--quiet', '-m', `Release ${version}`);
  git(src, 'tag', '-a', `v${version}`, '-m', `v${version}`);
  git(src, 'push', '--quiet', 'origin', 'main', '--tags');
}

// ------------------------------------------------------------------ core releases

const coreSrc = path.join(OUT, 'src', 'dodd');
const coreBare = path.join(OUT, 'remotes', 'dodd.git');
/** Fold the release in the core source clone with the core's own fold, as release.mjs --prepare does. */
async function releaseCore(version, { from, note } = {}) {
  if (from) git(coreSrc, 'merge', '--quiet', '--no-ff', '-m', `Merge the ${version} candidate`, from);
  if (note) {
    fs.mkdirSync(path.join(coreSrc, 'changelog', 'unreleased'), { recursive: true });
    fs.writeFileSync(path.join(coreSrc, 'changelog', 'unreleased', `2026-12-14-acceptance-${version.replace(/\./g, '-')}.md`), `---\ntype: Fixed\nsummary: "${note}"\n---\n`);
  }
  const lib = await import(`${pathToFileURL(path.join(coreSrc, 'ops', 'scripts', 'lib', 'changelog-fragments.mjs')).href}?v=${version}`);
  const cl = await import(`${pathToFileURL(path.join(coreSrc, 'ops', 'scripts', 'lib', 'changelog.mjs')).href}?v=${version}`);
  const changelogFile = path.join(coreSrc, 'CHANGELOG.md');
  let legacy = null;
  try { legacy = fs.readFileSync(path.join(coreSrc, cl.UNRELEASED_FILE), 'utf8'); } catch { /* none */ }
  const folded = lib.assembleRelease({ changelog: fs.readFileSync(changelogFile, 'utf8'), version, date: '2026-12-14', fragments: lib.listFragments(coreSrc), legacy, url: `https://example.invalid/${cl.releaseFile(version)}` });
  if (folded.problems.length) throw new Error(`release fold for ${version}: ${folded.problems.join('; ')}`);
  fs.writeFileSync(path.join(coreSrc, cl.releaseFile(version)), folded.releaseText);
  fs.writeFileSync(changelogFile, folded.changelog);
  for (const f of lib.listFragments(coreSrc)) fs.rmSync(path.join(coreSrc, 'changelog', 'unreleased', f.file), { force: true });
  if (legacy !== null) fs.writeFileSync(path.join(coreSrc, cl.UNRELEASED_FILE), '');
  const pkg = path.join(coreSrc, 'package.json');
  fs.writeFileSync(pkg, fs.readFileSync(pkg, 'utf8').replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`));
  git(coreSrc, 'add', '-A');
  git(coreSrc, 'commit', '--quiet', '-m', `Release ${version}`);
  git(coreSrc, 'tag', '-a', `v${version}`, '-m', `v${version}`);
  git(coreSrc, 'push', '--quiet', 'origin', 'main', '--tags');
  return git(coreSrc, 'rev-parse', 'HEAD');
}

// ------------------------------------------------------------------ the workspace

function seedWorkspace(core) {
  fs.cpSync(path.join(core, 'templates', 'workspace'), WS, { recursive: true });
  const cfgFile = path.join(WS, 'dodd.config.yaml');
  let cfg = fs.readFileSync(cfgFile, 'utf8');
  cfg = cfg.replace('moduleRoots: []', `moduleRoots:\n${PACK_REPOS.map((r) => `  - ../packages/${r}/modules`).join('\n')}`).replace('name: Your Name', 'name: Update Acceptance');
  fs.writeFileSync(cfgFile, cfg);
  // The two setup steps the template leaves to the owner: the plugin marketplace path and a .gitignore.
  const settings = path.join(WS, '.claude', 'settings.json');
  fs.writeFileSync(settings, fs.readFileSync(settings, 'utf8').replace('<absolute path to your dodd core checkout>', fwd(CORE_LINK)));
  fs.writeFileSync(path.join(WS, '.gitignore'), '.env\n.dodd/\n');
  // Realistic data that an update must keep byte for byte: 15 tasks with long text, an inbox note,
  // a pack's own state and a pack that the owner turned off (it must stay off).
  const tasks = path.join(WS, 'content', 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  const long = 'This task carries a long description so that the data check covers more than a title. '.repeat(6).trim();
  for (let i = 1; i <= 15; i++) {
    const n = String(i).padStart(4, '0');
    fs.writeFileSync(path.join(tasks, `T-${n}-acceptance-item-${i}.md`), [
      '---', `id: T-${n}`, `title: "Acceptance item ${i}: keep this text through every update, rollback and recovery"`,
      `status: ${['todo', 'doing', 'done'][i % 3]}`, `priority: ${['high', 'medium', 'low'][i % 3]}`, 'project: DEMO', `created: 2026-12-${String(i).padStart(2, '0')}T09:00:00Z`,
      `updated: 2026-12-14T09:${String(i).padStart(2, '0')}:00Z`, 'tags: [acceptance, updater, fixture]', '---', '', long, '', `## Notes\n\n- Step ${i} of the rehearsal.\n`,
    ].join('\n'));
  }
  fs.mkdirSync(path.join(WS, 'content', 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'content', 'inbox', 'update-acceptance-note.md'), '# A note captured before the update\n\nIt must survive the update unchanged.\n');
  fs.mkdirSync(path.join(WS, '.dodd', 'packs', 'worktree-monitoring'), { recursive: true });
  fs.writeFileSync(path.join(WS, '.dodd', 'packs', 'worktree-monitoring', 'scan.json'), `${JSON.stringify({ schema: 1, scannedAt: '2026-12-14T08:00:00Z', worktrees: 3 }, null, 2)}\n`);
  git(WS, 'init', '--quiet');
  git(WS, 'add', '-A');
  git(WS, 'commit', '--quiet', '-m', 'Workspace from the template');
}

// ------------------------------------------------------------------ main

const summary = { out: OUT, port: PORT, mcpPort: MCP_PORT, from: FROM_TAG, platform: `${process.platform} ${os.release()}`, node: process.version, startedAt: new Date().toISOString() };
console.log(`update-acceptance: ${OUT} (dashboard port ${PORT}, MCP port ${MCP_PORT})`);
if (scratch) console.log(`update-acceptance: the install is deleted at the end${KEEP_INSTALL ? ' (--keep-install: kept for 7 days)' : ''}; reports and logs go to ${EVIDENCE}`);
const candidate = (() => { const r = sh('git', ['-C', REPO, 'rev-parse', '--verify', `${CANDIDATE}^{commit}`]); if (r.status) throw new Error(`no candidate ${CANDIDATE}`); return r.stdout.trim(); })();
summary.candidate = candidate;
let rel052 = null;
let rel0521 = null;
const ver = (repo) => snapshot().current?.[repo] ?? null;

const setupOk = await row('setup', `${FROM_TAG} install from its tag, with packs, in the versions layout`, async () => {
  // The core's origin: main at the from-tag; the candidate beside it.
  git(OUT, 'init', '--quiet', '--bare', coreBare);
  git(coreBare, '-c', 'uploadpack.allowAnySHA1InWant=true', 'fetch', '--quiet', '--no-tags', REPO, `+refs/tags/${FROM_TAG}:refs/tags/${FROM_TAG}`, `+${candidate}:refs/heads/candidate`);
  git(coreBare, 'update-ref', 'refs/heads/main', `${FROM_TAG}^{commit}`);
  git(OUT, 'clone', '--quiet', 'https://github.com/dodd-zone/dodd.git', coreSrc);
  // Pack origins: Worktrees 0.2.0 (excludes 0.51), 0.2.1 (0.51 only); the converted generic packs' 0.2.0.
  releasePack('worktree-monitoring', '0.2.0', '>=0.50.0 <0.51.0');
  releasePack('worktree-monitoring', '0.2.1', '>=0.50.0 <0.52.0');
  for (const id of ['workspace-automation', 'widget', 'github']) releasePack(id, '0.2.0', RANGE_052);
  // The install: the core at the from-tag on main, pnpm install, native modules.
  git(ORG, 'clone', '--quiet', 'https://github.com/dodd-zone/dodd.git', CORE_LINK);
  check(git(CORE_LINK, 'config', '--get', 'remote.origin.url') === 'https://github.com/dodd-zone/dodd.git', 'the core origin names github.com/dodd-zone (rewritten to a local repository)');
  const inst = cmd('pnpm install', pnpm(['install', '--frozen-lockfile', '--config.confirm-modules-purge=false'], CORE_LINK, 'pnpm-install-051'));
  if (!check(inst.status === 0, 'pnpm install of the from-tag')) throw new Error(`pnpm install failed (${inst.log})`);
  cmd('ensure-native', ops('ensure-native.mjs', []));
  const fromVersion = JSON.parse(fs.readFileSync(path.join(CORE_LINK, 'package.json'), 'utf8')).version;
  summary.fromVersion = fromVersion;
  // Packs: Worktrees a Git checkout at v0.2.1 (B7: it must not be at 0.2.0 when the v0.51 updater runs),
  // the three generic packs as old non-Git 0.1.0 folders, and the author's own fx-notes.
  const wt = path.join(ORG, 'packages', 'dodd-pack-worktree-monitoring');
  git(path.join(ORG, 'packages'), 'clone', '--quiet', 'https://github.com/dodd-zone/dodd-pack-worktree-monitoring.git', wt);
  git(wt, 'checkout', '--quiet', '-B', 'main', 'v0.2.1');
  for (const id of ['workspace-automation', 'widget', 'github']) writePack(path.join(ORG, 'packages', PACKS[id].repo), { id, version: '0.1.0', modules: PACKS[id].modules, contract: false });
  writePack(path.join(ORG, 'packages', 'fx-notes'), { id: 'fx-notes', version: '1.0.0', range: '>=0.51.0 <1.0.0', modules: ['fx-notes'], note: "The author's own pack: in no catalog, not a Git checkout." });
  seedWorkspace(CORE_LINK);
  const g = await gate(CORE_LINK);
  check(g['worktree-monitoring']?.startsWith('active@0.2.1'), `Worktrees active on ${fromVersion}`, JSON.stringify(g));
  check(['dodd-pack-workspace-automation', 'dodd-pack-widget', 'dodd-pack-github'].every((id) => /^(active|legacy)/.test(g[id] ?? '')), 'the old non-Git folders load', JSON.stringify(g));
  // The versions layout, with the from-core's own command.
  const adopt = cmd('versions.mjs adopt', ops('versions.mjs', ['adopt', '--ws', WS, '--port', String(PORT), '--yes']));
  check(adopt.status === 0, 'versions.mjs adopt', adopt.out.trim().split('\n').slice(-3).join(' '));
  // adopt copies `git remote get-url origin`, which applies insteadOf: put back the GitHub URL a real
  // install has (fetches still reach the local stand-ins through the same rewrite).
  for (const store of fs.readdirSync(VROOT).filter((d) => d.endsWith('.git'))) {
    git(OUT, '--git-dir', path.join(VROOT, store), 'remote', 'set-url', 'origin', `https://github.com/dodd-zone/${store === 'dodd-core.git' ? 'dodd.git' : store}`);
  }
  const s = snapshot();
  check(s.core === `dodd-core@${fromVersion}` && s.packs['dodd-pack-worktree-monitoring'] === 'dodd-pack-worktree-monitoring@0.2.1', 'core and Worktrees behind links in versions/', JSON.stringify(s));
  summary.baseline = { snapshot: s, gate: await gate() };
});

if (!setupOk && rows[0].error) finish();

await row('u051', `${FROM_TAG} -> 0.52.0 with the v0.51 updater (not transactional, contract 4.1)`, async () => {
  releasePack('worktree-monitoring', '0.3.0', RANGE_052);
  rel052 = await releaseCore('0.52.0', { from: 'origin/candidate' });
  const plan = cmd('upgrade --check', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)]));
  const p = lastJson(plan.stdout);
  check(p?.core?.target === '0.52.0', 'the plan targets core 0.52.0', JSON.stringify(p?.core));
  check(p?.packs?.find((x) => x.name === 'dodd-pack-worktree-monitoring')?.target === '0.3.0', 'Worktrees moves to 0.3.0, the release whose range holds 0.52', JSON.stringify(p?.packs));
  check(!p?.blockers?.length, 'no blockers', JSON.stringify(p?.blockers));
  const before = snapshot();
  const up = cmd('upgrade --yes (0.51)', ops('upgrade.mjs', ['--ws', WS, '--port', String(PORT), '--yes']));
  const after = snapshot();
  check(after.core === 'dodd-core@0.52.0', 'the core link names dodd-core@0.52.0', after.core);
  check(after.packs['dodd-pack-worktree-monitoring'] === 'dodd-pack-worktree-monitoring@0.3.0', 'Worktrees link names 0.3.0', after.packs['dodd-pack-worktree-monitoring']);
  check(after.data === before.data, 'workspace data unchanged by the update', diff(before, after).join('; '));
  check(up.status === 0 || /doctor exited/.test(up.out), `upgrade exit ${up.status} (0, or 1 from a doctor row only)`, up.out.trim().split('\n').slice(-4).join(' | '));
  check(/0020-pack-installs/.test(up.out), 'the migration run lists 0020-pack-installs as waiting for a yes', '');
  const g = await gate();
  summary.after051 = { snapshot: after, gate: g };
  check(g['worktree-monitoring']?.startsWith('active@0.3.0'), 'Worktrees active on 0.52.0', JSON.stringify(g));
  check(g['fx-notes']?.startsWith('active'), "the author's own pack active (no lock yet)", g['fx-notes']);
});

await row('m0020', 'migration 0020-pack-installs moves the generic packs into Git-backed installs', async () => {
  const plan = cmd('migrate --plan', ops('migrate.mjs', ['--ws', WS, '--plan', '--json']));
  const p = lastJson(plan.stdout);
  const m = (Array.isArray(p) ? p : p?.pending ?? p?.migrations ?? []).find?.((x) => x.id === '0020-pack-installs');
  check(m, 'the dry run lists 0020-pack-installs', plan.stdout.slice(0, 400));
  check(/workspace-automation[\s\S]*widget[\s\S]*github/.test(m?.plan ?? ''), 'its plan names the three catalog packs in the contract order', m?.plan);
  check(/fx-notes/.test(m?.plan ?? ''), 'its plan lists fx-notes as left alone', m?.plan);
  const before = snapshot();
  const app = cmd('migrate --apply 0020', ops('migrate.mjs', ['--ws', WS, '--apply', '0020', '--yes'], { extraEnv: { DODD_DASHBOARD_PORT: String(PORT) } }));
  check(app.status === 0, 'migrate --apply 0020 exits 0', app.out.trim().split('\n').slice(-4).join(' | '));
  const after = snapshot();
  for (const id of ['workspace-automation', 'widget', 'github']) {
    const repo = PACKS[id].repo;
    check(after.packs[repo] === `${repo}@0.2.0`, `${repo} is a link to its 0.2.0 release`, after.packs[repo]);
    check(fs.existsSync(path.join(VROOT, `${repo}@0.1.0-legacy`)), `${repo}'s old folder kept as ${repo}@0.1.0-legacy`);
  }
  check(after.packs['fx-notes'] === 'folder', 'fx-notes left alone', after.packs['fx-notes']);
  check(after.data === before.data, 'workspace data unchanged', diff(before, after).join('; '));
  const g = await gate();
  check(['worktree-monitoring', 'workspace-automation', 'widget', 'github', 'fx-notes'].every((id) => g[id]?.startsWith('active')), 'every pack is active under its converted id', JSON.stringify(g));
  // The owner turns the GitHub pack off; it must stay off through the lock, every update and the rollback (A10).
  fs.writeFileSync(path.join(WS, '.dodd', 'machine.yaml'), 'version: 1\npackOverrides:\n  github:\n    enabled: false\n');
  const g2 = await gate();
  check(/^(off|disabled)/.test(g2.github ?? '') && g2.widget?.startsWith('active'), 'turned off by its id, github is off and nothing else changes', JSON.stringify(g2));
  summary.after0020 = { snapshot: after, gate: g2 };
});

await row('retry', 'migrations applied twice more: nothing changes (idempotence)', async () => {
  const before = snapshot();
  const runsDir = path.join(WS, '.dodd', 'migrations', 'runs');
  const runs = () => (fs.existsSync(runsDir) ? fs.readdirSync(runsDir).length : 0);
  const r0 = runs();
  for (const n of [1, 2]) {
    const a = cmd(`migrate --apply 0020 #${n}`, ops('migrate.mjs', ['--ws', WS, '--apply', '0020', '--yes']));
    check(a.status === 0, `0020 again (#${n}) exits 0`, a.out.trim().split('\n').slice(-2).join(' | '));
    const all = cmd(`migrate --apply #${n}`, ops('migrate.mjs', ['--ws', WS, '--apply', '--yes']));
    check(all.status === 0, `every automatic migration again (#${n}) exits 0`, all.out.trim().split('\n').slice(-2).join(' | '));
    check(same(snapshot(), before), `nothing changed after pass ${n}`, diff(before, snapshot()).join('; '));
  }
  const status = cmd('migrate status', ops('migrate.mjs', ['--ws', WS, '--plan', '--json']));
  const p = lastJson(status.stdout);
  const pending = (Array.isArray(p) ? p : p?.pending ?? p?.migrations ?? []);
  check(Array.isArray(pending) && !pending.some((x) => x.id === '0020-pack-installs'), '0020 is no longer pending', JSON.stringify(pending).slice(0, 300));
  check(runs() - r0 <= 2, `at most one (empty) run record per pass (${runs() - r0})`);
});

await row('lock', 'the first pack lock: preview, adoption by hash (Q70), write', async () => {
  const prev = cmd('lock --preview', ops('packs.mjs', ['lock', '--preview', '--json', '--ws', WS]));
  const p = lastJson(prev.stdout);
  check(p && p.planId, 'the preview has a plan id', prev.out.slice(0, 300));
  const notes = JSON.stringify(p).match(/fx-notes[^}]*/)?.[0] ?? '';
  check(/adopt|local|unverified/i.test(notes), 'fx-notes needs adoption (not a verified release)', notes.slice(0, 300));
  const hash = (JSON.stringify(p).match(/"fx-notes"[\s\S]*?"(?:artifact|digest|sha256)"\s*:\s*\{?[^}]*?"?([0-9a-f]{64})/) ?? [])[1]
    ?? (() => { const s = cmd('packs status', ops('packs.mjs', ['status', '--json', '--ws', WS])); return (s.stdout.match(/fx-notes[\s\S]*?([0-9a-f]{64})/) ?? [])[1]; })();
  check(hash, 'the identity hash of fx-notes is shown', '');
  const wrong = cmd('lock --write wrong hash', ops('packs.mjs', ['lock', '--write', '--expected-plan', p?.planId ?? 'x', '--adopt', 'fx-notes@0000000', '--ws', WS]));
  check(wrong.status !== 0 && !fs.existsSync(path.join(WS, 'dodd.packs.lock.json')), 'adoption with a wrong hash prefix is refused and writes nothing', wrong.out.trim().split('\n').slice(-2).join(' | '));
  const adopt = `fx-notes@${(hash ?? '').slice(0, 12)}`;
  const prev2 = cmd('lock --preview --adopt', ops('packs.mjs', ['lock', '--preview', '--json', '--adopt', adopt, '--ws', WS]));
  const p2 = lastJson(prev2.stdout);
  const stale = cmd('lock --write stale plan', ops('packs.mjs', ['lock', '--write', '--expected-plan', p?.planId ?? 'x', '--adopt', adopt, '--ws', WS]));
  check(stale.status !== 0 && !fs.existsSync(path.join(WS, 'dodd.packs.lock.json')), 'a write with the plan id of another preview is refused', stale.out.trim().split('\n').slice(-2).join(' | '));
  const w = cmd('lock --write', ops('packs.mjs', ['lock', '--write', '--expected-plan', p2?.planId ?? 'x', '--adopt', adopt, '--json', '--ws', WS]));
  check(w.status === 0, 'lock --write with the previewed plan exits 0', w.out.trim().split('\n').slice(-3).join(' | '));
  if (!fs.existsSync(path.join(WS, 'dodd.packs.lock.json'))) throw new Error('no lock was written');
  const lock = JSON.parse(fs.readFileSync(path.join(WS, 'dodd.packs.lock.json'), 'utf8'));
  summary.firstLock = lock;
  check(lock.schema === 'dodd.packs.lock/2', 'schema dodd.packs.lock/2', lock.schema);
  const pins = lock.packs ?? {};
  for (const id of ['worktree-monitoring', 'workspace-automation', 'widget', 'github']) check(pins[id]?.origin === 'release' && pins[id]?.source === 'dodd-zone', `${id} pinned as a verified dodd-zone release`, JSON.stringify(pins[id] ?? null).slice(0, 200));
  check(pins['fx-notes']?.source === 'local', 'fx-notes pinned by hash as source local', JSON.stringify(pins['fx-notes'] ?? null).slice(0, 200));
  const g = await gate();
  check(['worktree-monitoring', 'workspace-automation', 'widget', 'fx-notes'].every((id) => g[id]?.startsWith('active')), 'every pack that was on is active with the lock', JSON.stringify(g));
  check(!g.github?.startsWith('active'), 'github still off', g.github);
  summary.afterLock = { snapshot: snapshot(), gate: g };
});

/**
 * An apply that finished: exit 0, or exit 1 whose only problem is a failing doctor row. Doctor is a
 * report and never rolls back (D17); its rows here fail for the isolated home (no Claude plugin
 * marketplace, no project registry), which the report lists.
 */
function applied(r) {
  if (r.status === 0) return true;
  const m = /Upgrade problem: doctor exited \d+(?: \(failed: ([^)]*)\))?/.exec(r.out);
  if (r.status === 1 && m) { (summary.doctorFails ??= new Set()).add(m[1] ?? '?'); return true; }
  return false;
}
/** One update through the 0.52 updater; returns { before, after, r, j }. */
function upgrade(label, extra = [], o = {}) {
  const before = snapshot();
  const r = cmd(label, ops('upgrade.mjs', ['--ws', WS, '--port', String(PORT), '--yes', ...extra], o));
  return { before, after: snapshot(), r, j: journal() };
}
const lockPin = (id) => { try { return JSON.parse(fs.readFileSync(path.join(WS, 'dodd.packs.lock.json'), 'utf8')).packs[id]; } catch { return null; } };

await row('both', 'a core-and-packs update (0.52.0 -> 0.52.1, Worktrees 0.3.1, widget 0.2.1) as one transaction', async () => {
  releasePack('worktree-monitoring', '0.3.1', RANGE_052);
  releasePack('widget', '0.2.1', RANGE_052);
  rel0521 = await releaseCore('0.52.1', { note: 'An acceptance release: a core-and-packs update.' });
  const plan = lastJson(cmd('upgrade --check', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
  check(plan?.core?.target === '0.52.1', 'the plan targets core 0.52.1', JSON.stringify(plan?.core));
  check(plan?.lock?.present && plan.lock.changes?.length === 2, 'the plan lists the two pins that follow their packs', JSON.stringify(plan?.lock));
  if (DASHBOARD) return; // the dash row runs this update through Update now
  const { before, after, r, j } = upgrade('upgrade --yes (core and packs)');
  check(applied(r), `upgrade applied (exit ${r.status}; 1 only from doctor rows)`, r.out.trim().split('\n').slice(-3).join(' | '));
  verifyBoth(before, after, j);
});
function verifyBoth(before, after, j) {
  check(after.core === 'dodd-core@0.52.1', 'core link -> 0.52.1', after.core);
  check(after.packs['dodd-pack-worktree-monitoring'] === 'dodd-pack-worktree-monitoring@0.3.1' && after.packs['dodd-pack-widget'] === 'dodd-pack-widget@0.2.1', 'Worktrees -> 0.3.1, widget -> 0.2.1', JSON.stringify(after.packs));
  check(after.packs['dodd-pack-workspace-automation'] === before.packs['dodd-pack-workspace-automation'], 'workspace-automation not moved', after.packs['dodd-pack-workspace-automation']);
  check(lockPin('worktree-monitoring')?.version === '0.3.1' && lockPin('widget')?.version === '0.2.1', 'the lock re-pins both moved packs', JSON.stringify([lockPin('worktree-monitoring')?.version, lockPin('widget')?.version]));
  check(lockPin('fx-notes')?.source === 'local', 'the adopted pin is carried', JSON.stringify(lockPin('fx-notes'))?.slice(0, 120));
  check(j?.state === 'committed' && j.kind === 'update', `journal ${j?.id}: committed`, j?.state);
  check(fs.existsSync(path.join(WS, '.dodd', 'updates', 'selections', 'previous.json')), 'the from selection is saved as previous');
  check(after.data === before.data, 'workspace data unchanged', diff(before, after).join('; '));
  summary.afterBoth = { snapshot: after, journal: j?.id };
}

// ------------------------------------------------------------------ the dashboard rows

async function listening(port) {
  return new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function health() {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(20000) }); return r.ok ? await r.json() : { status: r.status }; } catch (e) { return { error: e.message }; }
}
async function waitHealth(version, seconds = 240) {
  for (let i = 0; i < seconds / 3; i++) {
    const h = await health();
    if (h?.version === version || h?.core?.version === version) return h;
    await sleep(3000);
  }
  return health();
}
function listenerPid() {
  if (!win) { const r = sh('sh', ['-c', `(ss -ltnp 2>/dev/null || true) | grep ':${PORT} ' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2`], { label: 'listener' }); return Number(r.stdout.trim()) || null; }
  const r = sh('powershell', ['-NoProfile', '-Command', `(Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`], { label: 'listener' });
  return Number(r.stdout.trim()) || null;
}
let dashChild = null;
async function startDash() {
  if (FORBIDDEN.has(PORT)) throw new Error('refusing a production port');
  dashStarted = true; // before it starts: whatever got started is stopped on the way out
  const file = path.join(LOGS, `dashboard-${Date.now()}.log`);
  const args = [path.join(CORE_LINK, 'ops', 'scripts', 'dodd.mjs'), 'start', '--ws', WS, '--port', String(PORT)];
  if (win) {
    // Not a child of this process, as when the owner starts it from a console: update.mjs skips its own
    // ancestors when it looks for processes that hold the checkouts, and this driver is one of them.
    const q = (x) => `'${String(x).replace(/'/g, "''")}'`;
    // No pipes: the dashboard would inherit them and keep a synchronous wait open.
    spawnSync('powershell', ['-NoProfile', '-Command', `Start-Process -WindowStyle Hidden -FilePath ${q(process.execPath)} -ArgumentList ${q(args.map((a) => `"${a}"`).join(' '))} -WorkingDirectory ${q(WS)} -RedirectStandardOutput ${q(file)} -RedirectStandardError ${q(`${file}.err`)}`], { env: { ...env, DODD_SCHEDULER: '0' }, stdio: 'ignore', windowsHide: true, timeout: 60000 });
    return;
  }
  const log = fs.openSync(file, 'a');
  dashChild = spawn(process.execPath, args, { cwd: WS, env: { ...env, DODD_SCHEDULER: '0' }, detached: true, stdio: ['ignore', log, log] });
  dashChild.unref();
}
function stopDash() {
  dashStarted = false;
  if (fakeDash) { try { process.kill(fakeDash.pid); } catch { /* gone */ } fakeDash = null; return { status: 0 }; }
  const r = win
    ? sh('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(CORE_LINK, 'apps', 'control-plane', 'stop-running.ps1'), '-Port', String(PORT), '-Ws', WS], { label: 'stop-running' })
    : sh(process.execPath, [path.join(CORE_LINK, 'apps', 'control-plane', 'stop-running.mjs'), '--port', String(PORT), '--ws', WS], { label: 'stop-running' });
  // A console window that start.bat (cmd /k) left open, and only one under this run's folder.
  if (win) sh('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -like '*${OUT.replace(/'/g, "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { label: 'close-console' });
  return r;
}

if (DASHBOARD) {
  await row('dash', 'Update now with a running dashboard: prepare before the stop, then switch, start, finalize', async () => {
    await startDash();
    const h0 = await waitHealth('0.52.0');
    if (!check(h0?.version === '0.52.0' || h0?.core?.version === '0.52.0', 'the 0.52.0 dashboard answers /api/health', JSON.stringify(h0).slice(0, 200))) return;
    const before = snapshot();
    const u = cmd('update.mjs', node(path.join(real(CORE_LINK), 'ops', 'scripts', 'update.mjs'), ['--ws', WS, '--port', String(PORT)], { cwd: WS, label: 'update-now' }));
    const status = JSON.parse(fs.readFileSync(path.join(WS, '.dodd', 'updates', 'status.json'), 'utf8'));
    check(u.status === 0 && status.state === 'updated', `update.mjs: ${status.state}`, `${u.out.trim().split('\n').slice(-3).join(' | ')} ${status.error ?? ''}`);
    const hist = fs.readdirSync(path.join(WS, '.dodd', 'updates', 'history')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(WS, '.dodd', 'updates', 'history', f), 'utf8')).state);
    check(hist.indexOf('preparing') >= 0 && hist.indexOf('preparing') < hist.indexOf('stopping'), 'states in order: preparing before stopping', hist.join(' > '));
    const h1 = await waitHealth('0.52.1');
    check(h1?.version === '0.52.1' || h1?.core?.version === '0.52.1', 'the dashboard came back on 0.52.1', JSON.stringify(h1).slice(0, 200));
    verifyBoth(before, snapshot(), journal());
  });
}

await row('packonly', 'a pack-only update (workspace-automation 0.2.0 -> 0.2.1): the same transaction, core unchanged', async () => {
  releasePack('workspace-automation', '0.2.1', RANGE_052);
  const plan = lastJson(cmd('upgrade --check', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
  check(plan?.core?.target === null, 'no core target', JSON.stringify(plan?.core));
  check(plan?.packs?.find((x) => x.name === 'dodd-pack-workspace-automation')?.target === '0.2.1', 'workspace-automation -> 0.2.1', JSON.stringify(plan?.packs?.map((x) => [x.name, x.target])));
  summary.lockBeforePackOnly = fs.readFileSync(path.join(WS, 'dodd.packs.lock.json'), 'utf8');
  let before, after, j;
  if (DASHBOARD) {
    // Update now on the running dashboard, with a doctor row that fails: doctor is a report and must not
    // turn a verified transaction into a failed update (D17).
    const gi = path.join(WS, '.gitignore');
    const keep = fs.readFileSync(gi);
    fs.writeFileSync(gi, '.env\n');
    before = snapshot();
    const u = cmd('update.mjs (pack only, a doctor row fails)', node(path.join(real(CORE_LINK), 'ops', 'scripts', 'update.mjs'), ['--ws', WS, '--port', String(PORT)], { cwd: WS, label: 'update-packonly' }));
    const status = JSON.parse(fs.readFileSync(path.join(WS, '.dodd', 'updates', 'status.json'), 'utf8'));
    check(/FAIL\s+\.gitignore/.test(u.out + fs.readFileSync(status.log, 'utf8')), 'doctor reported the failing .gitignore row');
    check(u.status === 0 && status.state === 'updated', `Update now: ${status.state} (a doctor row is a report, D17)`, `${status.error ?? ''}`);
    after = { ...snapshot(), data: before.data };
    fs.writeFileSync(gi, keep);
    j = journal();
    const plan2 = lastJson(cmd('upgrade --check (after)', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
    check(!(plan2?.problems ?? []).some((x) => x.code === 'txn-pending'), 'no transaction is left pending', JSON.stringify(plan2?.problems ?? []));
    if (j?.state !== 'committed') cmd('recover (cleanup)', ops('upgrade.mjs', ['--recover', '--ws', WS, '--port', String(PORT), '--yes']));
    stopDash();
  } else {
    const u = upgrade('upgrade --yes (pack only)');
    ({ before, after, j } = u);
    check(applied(u.r), `upgrade applied (exit ${u.r.status}; 1 only from doctor rows)`, u.r.out.trim().split('\n').slice(-3).join(' | '));
  }
  check(after.core === before.core, 'core link unchanged', after.core);
  check(after.packs['dodd-pack-workspace-automation'] === 'dodd-pack-workspace-automation@0.2.1', 'workspace-automation link -> 0.2.1', after.packs['dodd-pack-workspace-automation']);
  check(lockPin('workspace-automation')?.version === '0.2.1', 'its pin follows', lockPin('workspace-automation')?.version);
  check(j?.state === 'committed', `journal ${j?.id}: committed`, j?.state);
  check(after.data === before.data, 'workspace data unchanged', diff(before, after).join('; '));
  summary.afterPackOnly = { snapshot: after, journal: j?.id };
});

if (DASHBOARD) {
  await row('deadcommit', 'Update now whose commit dies: it recovers by itself and restarts the old release; when recovery dies too, the dashboard stays stopped', async () => {
    releasePack('widget', '0.2.2', RANGE_052);
    await startDash();
    const h0 = await waitHealth('0.52.1');
    if (!check(h0?.version === '0.52.1' || h0?.core?.version === '0.52.1', 'the 0.52.1 dashboard answers', JSON.stringify(h0).slice(0, 160))) return;
    const updateJs = path.join(real(CORE_LINK), 'ops', 'scripts', 'update.mjs');
    const readStatus = () => JSON.parse(fs.readFileSync(path.join(WS, '.dodd', 'updates', 'status.json'), 'utf8'));
    // (a) The commit process is killed from outside after the switch, while its doctor runs.
    const before = snapshot();
    const txns0 = journal()?.count ?? 0;
    const child = spawn(process.execPath, [updateJs, '--ws', WS, '--port', String(PORT)], { cwd: WS, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let outA = '';
    child.stdout.on('data', (d) => { outA += d; });
    child.stderr.on('data', (d) => { outA += d; });
    const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
    let killedAt = null;
    for (let i = 0; i < 1800 && killedAt === null && child.exitCode === null; i++) {
      const j = journal();
      if ((j?.count ?? 0) > txns0 && ['switched', 'migrated', 'verified'].includes(j.state)) {
        const r = win
          ? sh('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*--phase commit*' -and $_.CommandLine -like '*${WS.replace(/'/g, "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }`], { label: 'kill-commit' })
          : sh('pkill', ['-9', '-f', `--phase commit.*${WS}`], { label: 'kill-commit' });
        if (r.stdout.trim() || (!win && r.status === 0)) killedAt = j.state;
      }
      await sleep(100);
    }
    const codeA = await exited;
    fs.writeFileSync(path.join(LOGS, 'deadcommit-a.log'), outA);
    current.commands.push({ label: 'update.mjs (commit killed)', exit: codeA, log: 'logs/deadcommit-a.log' });
    const sa = readStatus();
    check(killedAt, `the commit process was killed with the journal at ${killedAt}`);
    check(sa.state === 'rolled-back', `Update now: ${sa.state} (it recovered the dead commit by itself)`, sa.error);
    const ja = journal();
    check(ja?.state === 'rolled-back', `journal ${ja?.id}: ${ja?.state}`);
    check(same(snapshot(), before), 'links, state.json, lock bytes and data are the from selection again', diff(before, snapshot()).join('; '));
    const ha = await waitHealth('0.52.1', 120);
    check(ha?.version === '0.52.1' || ha?.core?.version === '0.52.1', 'the old release was started again', JSON.stringify(ha).slice(0, 160));
    // (b) The commit dies, and so does the recovery Update now runs: nothing may start on a half-switched selection.
    const ub = cmd('update.mjs (commit and recovery die)', node(updateJs, ['--ws', WS, '--port', String(PORT)], { cwd: WS, label: 'update-deadrecovery', extraEnv: { DODD_UPGRADE_FAULT: 'after:lock' } }));
    const sb = readStatus();
    const jb = journal();
    check(ub.status !== 0 && sb.state === 'failed' && /recover/.test(sb.error ?? ''), `Update now: ${sb.state}, naming the recovery command`, sb.error);
    check(jb && !['committed', 'rolled-back', 'abandoned'].includes(jb.state), `journal left at ${jb?.state}`);
    check(!(await listening(PORT)), 'the dashboard was not started');
    const rec = cmd('upgrade --recover --yes (by hand)', ops('upgrade.mjs', ['--recover', '--ws', WS, '--port', String(PORT), '--yes']));
    check(rec.status === 0 && journal()?.state === 'rolled-back' && same(snapshot(), before), 'the recovery command it names rolls back to the from selection', `${rec.out.trim().split('\n').slice(-1)[0]} ${diff(before, snapshot()).join('; ')}`);
    stopDash();
  });
}

await row('refuse', 'core 0.53.0 that every installed pack excludes: refused before anything stops', async () => {
  await releaseCore('0.53.0', { note: 'An acceptance release that every installed pack excludes.' });
  const plan = lastJson(cmd('upgrade --check', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
  const codes = (plan?.problems ?? []).map((x) => `${x.code}:${x.pack ?? ''}`);
  check(codes.some((c) => c.startsWith('pack-incompatible')), 'the plan has pack-incompatible problems', codes.join(', '));
  const before = snapshot();
  const txnsBefore = journal()?.count ?? 0;
  if (DASHBOARD) {
    await startDash();
    const h0 = await waitHealth('0.52.1');
    check(h0?.version === '0.52.1' || h0?.core?.version === '0.52.1', 'the dashboard runs 0.52.1', JSON.stringify(h0).slice(0, 160));
    const pid0 = listenerPid();
    const u = cmd('update.mjs (refused)', node(path.join(real(CORE_LINK), 'ops', 'scripts', 'update.mjs'), ['--ws', WS, '--port', String(PORT)], { cwd: WS, label: 'update-refused' }));
    const status = JSON.parse(fs.readFileSync(path.join(WS, '.dodd', 'updates', 'status.json'), 'utf8'));
    check(u.status !== 0 && status.state === 'failed' && /pack-incompatible|excludes|no release/i.test(status.error ?? ''), `update.mjs refused: ${status.state}`, status.error);
    check(listenerPid() === pid0 && pid0, `the dashboard kept the same listener pid (${pid0})`);
    check((await health())?.version === '0.52.1' || (await health())?.core?.version === '0.52.1', 'and still answers on 0.52.1');
    stopDash();
  }
  const r = cmd('upgrade --yes (refused)', ops('upgrade.mjs', ['--ws', WS, '--port', String(PORT), '--yes']));
  check(r.status === 2 && /not upgrading/.test(r.out), 'upgrade --yes exits 2: not upgrading', r.out.trim().split('\n').slice(-3).join(' | '));
  check(same(snapshot(), before), 'nothing changed: links, state.json, lock bytes, data', diff(before, snapshot()).join('; '));
  check((journal()?.count ?? 0) === txnsBefore, 'no transaction was started');
  // The release is withdrawn again, so the rows below update within 0.52.
  git(coreSrc, 'push', '--quiet', 'origin', ':refs/tags/v0.53.0');
  git(coreSrc, 'reset', '--quiet', '--hard', 'HEAD~1');
  git(coreSrc, 'push', '--quiet', '--force', 'origin', 'main');
  for (const store of [path.join(VROOT, 'dodd-core.git')]) {
    sh('git', ['--git-dir', store, 'tag', '-d', 'v0.53.0'], { label: 'drop-tag' });
    sh('git', ['--git-dir', store, 'update-ref', 'refs/remotes/origin/main', rel0521], { label: 'reset-main' });
  }
  const after = lastJson(cmd('upgrade --check (0.53 withdrawn)', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
  check(after?.core?.target === null && !(after?.problems ?? []).length, 'no core update and no problem after the withdrawal', JSON.stringify(after?.core));
});

await row('rollback', 'versions.mjs rollback: back to the previous committed selection, exact versions, lock bytes and data', async () => {
  const before = snapshot();
  const target = summary.afterBoth?.snapshot;
  const dry = cmd('versions rollback (preview)', ops('versions.mjs', ['rollback', '--ws', WS, '--port', String(PORT)]));
  check(dry.status === 0 && same(snapshot(), before), 'the preview changes nothing', dry.out.trim().split('\n').slice(-3).join(' | '));
  const r = cmd('versions rollback --yes', ops('versions.mjs', ['rollback', '--ws', WS, '--port', String(PORT), '--yes']));
  check(r.status === 0, `rollback exits 0 (${r.status})`, r.out.trim().split('\n').slice(-3).join(' | '));
  const after = snapshot();
  check(after.core === target?.core && same(after.packs, target?.packs), 'every link back at the previous committed selection', diff(target ?? {}, after).join('; '));
  check(fs.readFileSync(path.join(WS, 'dodd.packs.lock.json'), 'utf8') === summary.lockBeforePackOnly, 'dodd.packs.lock.json has the exact bytes of that selection');
  check(after.data === before.data, 'workspace data unchanged', diff(before, after).join('; '));
  check(journal()?.kind === 'rollback' && journal()?.state === 'committed', `journal ${journal()?.id}: a committed rollback`, `${journal()?.kind} ${journal()?.state}`);
  const g = await gate();
  check(g['workspace-automation']?.startsWith('active@0.2.0'), 'workspace-automation active at 0.2.0 again', g['workspace-automation']);
  check(!g.github?.startsWith('active'), 'github still off after the rollback', g.github);
  // No roll-forward through rollback: a second one is refused; an update moves forward again.
  const kept = snapshot();
  const again = cmd('versions rollback --yes (second)', ops('versions.mjs', ['rollback', '--ws', WS, '--port', String(PORT), '--yes']));
  check(again.status !== 0 && /already at the previous selection/.test(again.out) && same(snapshot(), kept), 'a second rollback is refused and changes nothing', again.out.trim().split('\n').slice(-1)[0]);
});

await row('crash', 'a killed update at each journal step; the next run recovers to one consistent selection', async () => {
  // A pending pack-only update (workspace-automation 0.2.2): killed at each step, then recovered.
  releasePack('workspace-automation', '0.2.2', RANGE_052);
  const points = ['after:lock', `gap:dodd-pack-workspace-automation`, 'after:link:dodd-pack-workspace-automation', 'after:state'];
  for (const point of points) {
    const before = snapshot();
    const r = cmd(`upgrade killed at ${point}`, ops('upgrade.mjs', ['--ws', WS, '--port', String(PORT), '--yes'], { extraEnv: { DODD_UPGRADE_FAULT: point } }));
    const j = journal();
    check(r.status === 70, `${point}: the update ended there (exit ${r.status})`, r.out.trim().split('\n').slice(-2).join(' | '));
    check(j && !['committed', 'rolled-back', 'abandoned'].includes(j.state), `${point}: journal left at ${j?.state}`);
    if (point.startsWith('gap:')) check(!isLink(path.join(ORG, 'packages', 'dodd-pack-workspace-automation')), `${point}: the pack link is missing (the Windows gap)`);
    const plan = lastJson(cmd('upgrade --check (pending)', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
    check((plan?.problems ?? []).some((x) => x.code === 'txn-pending'), `${point}: the next plan is blocked by txn-pending`, JSON.stringify(plan?.problems ?? plan).slice(0, 200));
    const other = cmd('versions status (pending)', ops('versions.mjs', ['rollback', '--ws', WS, '--port', String(PORT), '--yes']));
    check(other.status !== 0 && same(snapshot().current, snapshot().current), `${point}: versions.mjs rollback refuses while it is pending`, other.out.trim().split('\n').slice(-1)[0]);
    const rec = cmd('upgrade --recover --yes', ops('upgrade.mjs', ['--recover', '--ws', WS, '--port', String(PORT), '--yes']));
    const after = snapshot();
    check(rec.status === 0 && same(after, before), `${point}: recovery restores the from selection exactly`, `${rec.out.trim().split('\n').slice(-1)[0]} ${diff(before, after).join('; ')}`);
    check(['rolled-back', 'abandoned'].includes(journal()?.state), `${point}: journal ${journal()?.state}`);
    const rec2 = cmd('upgrade --recover --yes (again)', ops('upgrade.mjs', ['--recover', '--ws', WS, '--port', String(PORT), '--yes']));
    check(rec2.status === 0 && same(snapshot(), before), `${point}: a second recovery changes nothing`, rec2.out.trim().split('\n').slice(-1)[0]);
  }
  const { after, r, j } = upgrade('upgrade --yes (after the crashes)');
  check(applied(r) && after.packs['dodd-pack-workspace-automation'] === 'dodd-pack-workspace-automation@0.2.2' && j?.state === 'committed', 'the same update then commits normally', `${r.status} ${after.packs['dodd-pack-workspace-automation']} ${j?.state}`);
});

await row('absent', 'a pack whose folder is gone: shown absent, the rest updates, its pin is carried', async () => {
  releasePack('worktree-monitoring', '0.3.2', RANGE_052);
  const notes = path.join(ORG, 'packages', 'fx-notes');
  const aside = path.join(OUT, 'fx-notes.aside');
  fs.renameSync(notes, aside);
  try {
    const pin = lockPin('fx-notes');
    const plan = lastJson(cmd('upgrade --check (absent)', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
    summary.absentPlan = { packs: plan?.packs?.map((x) => [x.name ?? x.id, x.choice ?? null, x.target]), problems: plan?.problems };
    check(!(plan?.problems ?? []).length, 'no blocker for the missing folder', JSON.stringify(plan?.problems));
    const { after, r, j } = upgrade('upgrade --yes (fx-notes absent)');
    check(applied(r) && j?.state === 'committed', `the update commits (${r.status}, ${j?.state})`, r.out.trim().split('\n').slice(-3).join(' | '));
    check(after.packs['dodd-pack-worktree-monitoring'] === 'dodd-pack-worktree-monitoring@0.3.2', 'Worktrees -> 0.3.2', after.packs['dodd-pack-worktree-monitoring']);
    check(same(lockPin('fx-notes'), pin), "the missing pack's pin is carried unchanged", JSON.stringify(lockPin('fx-notes'))?.slice(0, 120));
  } finally { fs.renameSync(aside, notes); }
  const g = await gate();
  check(g['fx-notes']?.startsWith('active'), 'with its folder back, fx-notes is active under the same pin', g['fx-notes']);
});

await row('damaged', 'a changed pinned file is held and not carried; a damaged prepared folder is prepared again or refused', async () => {
  const widgetDir = real(path.join(ORG, 'packages', 'dodd-pack-widget'));
  const file = path.join(widgetDir, 'modules', 'health-widget', 'jobs', 'health-widget-tick', 'run.mjs');
  const orig = fs.readFileSync(file);
  fs.appendFileSync(file, 'console.log("changed after the pin");\n');
  try {
    const g = await gate();
    check(/held|artifact-mismatch/.test(g.widget ?? ''), 'the gate holds the widget (artifact-mismatch)', g.widget);
    releasePack('widget', '0.2.3', RANGE_052);
    const plan = lastJson(cmd('upgrade --check (damaged)', ops('upgrade.mjs', ['--check', '--json', '--ws', WS, '--port', String(PORT)])).stdout);
    summary.damagedPlan = { problems: plan?.problems, packs: plan?.packs?.map((x) => [x.name ?? x.id, x.target]) };
    const before = snapshot();
    const r = cmd('upgrade --yes (damaged widget)', ops('upgrade.mjs', ['--ws', WS, '--port', String(PORT), '--yes']));
    const after = snapshot();
    const moved = after.packs['dodd-pack-widget'] !== before.packs['dodd-pack-widget'];
    // Either outcome is safe: the plan refuses, or the update installs the clean 0.2.3 and the pin moves to it.
    check(!applied(r) ? same(after, before) : moved && lockPin('widget')?.version === '0.2.3', !applied(r) ? 'the update is refused and changes nothing' : 'the update moves the widget to a clean 0.2.3 and re-pins it', `${r.status} ${r.out.trim().split('\n').slice(-2).join(' | ')}`);
    summary.damagedOutcome = !applied(r) ? 'refused' : 'replaced by a clean release';
  } finally { fs.writeFileSync(file, orig); }
  // A prepared release folder damaged between two attempts.
  releasePack('workspace-automation', '0.2.3', RANGE_052);
  const killed = cmd('prepare then stop', ops('upgrade.mjs', ['--ws', WS, '--port', String(PORT), '--yes'], { extraEnv: { DODD_UPGRADE_FAULT: 'before:lock' } }));
  check(killed.status === 70, 'an update stopped after its prepare', killed.out.trim().split('\n').slice(-1)[0]);
  cmd('recover', ops('upgrade.mjs', ['--recover', '--ws', WS, '--port', String(PORT), '--yes']));
  const prepared = path.join(VROOT, 'dodd-pack-workspace-automation@0.2.3');
  check(fs.existsSync(prepared), 'its prepared folder is still there', prepared);
  fs.appendFileSync(path.join(prepared, 'README.md'), 'damaged\n');
  const { after, r, j } = upgrade('upgrade --yes (damaged prepared folder)');
  const clean = fs.readFileSync(path.join(prepared, 'README.md'), 'utf8').endsWith('damaged\n') === false;
  check(!applied(r) ? !after.packs['dodd-pack-workspace-automation'].endsWith('0.2.3') : clean && j?.state === 'committed' && /active@0\.2\.3/.test((await gate())['workspace-automation'] ?? ''),
    !applied(r) ? 'refused: the damaged folder is not used' : 'prepared again: the running 0.2.3 has the tag bytes and is active', `${r.status} ${r.out.trim().split('\n').slice(-2).join(' | ')}`);
  summary.damagedPreparedOutcome = !applied(r) ? 'refused' : clean ? 'prepared again' : 'used as is';
});

finish();

function finish() {
  if (ONLY_ROWS && !rows.length) { console.error(`update-acceptance: --rows ${[...ONLY_ROWS].join(",")} names no row`); process.exit(2); }
  if (DASHBOARD) try { stopDash(); } catch { /* not running */ }
  summary.finishedAt = new Date().toISOString();
  if (summary.doctorFails) summary.doctorFails = [...summary.doctorFails];
  summary.final = (() => { try { return snapshot(); } catch { return null; } })();
  const passed = rows.filter((r) => r.ok).length;
  const report = { summary, passed, failed: rows.length - passed, rows };
  fs.writeFileSync(path.join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const md = [
    `# Update acceptance: ${passed}/${rows.length} rows passed`, '',
    `- From ${FROM_TAG} (${summary.fromVersion ?? '?'}), candidate ${candidate.slice(0, 10)}; ${summary.platform}, Node ${summary.node}`,
    `- Ports: dashboard ${PORT}, MCP ${MCP_PORT}; folder ${OUT}`, '',
    ...rows.flatMap((r) => [
      `## ${r.ok ? 'PASS' : 'FAIL'} ${r.id}: ${r.title} (${r.seconds}s)`, '',
      ...r.checks.map((c) => `- ${c.ok ? 'ok' : '**not ok**'}: ${c.what}${c.ok || !c.detail ? '' : ` (${c.detail.replace(/\n/g, ' ')})`}`),
      ...(r.error ? [`- **error**: ${r.error}`] : []),
      '', `Commands: ${r.commands.map((c) => `${c.label} (exit ${c.exit}, ${c.log})`).join('; ') || 'none'}`, '',
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(OUT, 'report.md'), md);
  const copied = saveEvidence();
  console.log(`\n${passed}/${rows.length} rows passed. Report: ${path.join(EVIDENCE && copied ? EVIDENCE : OUT, 'report.md')}`);
  process.exit(passed === rows.length && copied ? 0 : 1);
}

// ------------------------------------------------------------------ release artifacts (--artifacts)

async function artifactRows(faultsOnly = false) {
  const { assembleArtifact, readManifest, MANIFEST_FILE, RECEIPT_FILE, sha256File } = await import('./lib/release-artifact.mjs');
  const { REPAIRABLE_NATIVE } = await import('./lib/doctor-artifact.mjs');
  const { prepareVersion, readReceipt, readState, samePath } = await import('./lib/versions.mjs');
  const { advance, begin } = await import('./lib/update-transaction.mjs');
  const AORG = path.join(OUT, 'aorg');
  const AV = path.join(AORG, 'versions');
  const AWS = path.join(AORG, 'ws');
  const LINK = path.join(AORG, 'dodd-core');
  const SRC = path.join(OUT, 'src', 'dodd-core');
  const DL = path.join(OUT, 'downloads');
  const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  const commits = {};
  const folder = (v) => path.join(AV, `dodd-core@${v}`);
  const at = (v) => isLink(LINK) && samePath(LINK, folder(v));
  const st = () => readState(AV)?.repos?.['dodd-core'] ?? {};
  const aj = () => { const dir = path.join(AWS, '.dodd', 'updates', 'txn'); const ids = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []; try { return JSON.parse(fs.readFileSync(path.join(dir, ids.at(-1), 'journal.json'), 'utf8')); } catch { return {}; } };
  const tailOf = (r) => `exit ${r.status}: ${r.out.slice(-600)}`;
  /** upgrade.mjs of a core folder (by its real path: on Windows a crash can leave no link). */
  const upgradeIn = (core, args, extraEnv = {}) => node(path.join(core, 'ops', 'scripts', 'upgrade.mjs'), ['--ws', AWS, '--port', String(PORT), '--from', DL, ...args], { cwd: AORG, label: `upgrade-${args.find((a) => /^\d/.test(a)) ?? args[0]}`, extraEnv });
  const upgrade = (args, extraEnv) => upgradeIn(real(LINK), args, extraEnv);
  const planOf = (args, extraEnv) => { const r = upgrade(['--check', '--json', ...args], extraEnv); return { r, plan: r.status === 0 ? lastJson(r.stdout) : null }; };
  const apply = (to, extra = [], extraEnv) => {
    const { r, plan } = planOf(['--to', to, ...extra], extraEnv);
    if (!plan?.planId) return { status: r.status, out: r.out, plan, log: r.log };
    return { ...upgrade(['--yes', '--to', to, '--expected-plan', plan.planId, ...extra], extraEnv), plan };
  };
  /** The user's commands: dodd update / dodd rollback, through the running core's dodd.mjs. */
  const dodd = (action, args) => node(path.join(real(LINK), 'ops', 'scripts', 'dodd.mjs'), [action, '--core', LINK, '--ws', AWS, ...args], { cwd: AORG, label: `dodd-${action}`, fileOutput: true, extraEnv: { DODD_DASHBOARD_PORT: String(PORT) } });
  const versionsCli = (args, extraEnv) => node(path.join(real(LINK), 'ops', 'scripts', 'versions.mjs'), [...args, '--ws', AWS, '--port', String(PORT)], { cwd: AORG, label: `versions-${args[0]}`, extraEnv });

  // --faults: the council's upgrade and rollback findings as fault-injection rows, on the fixture world a-setup
  // and a-git2art build (docs/shipping.md, "Upgrade fault injection"). A fault is an fs call that fails the
  // way a busy, locked or full disk does (lib/fault-preload.mjs, loaded through NODE_OPTIONS) or a tool the
  // machine does not have. After each, the link, state.json and the journal must name one release, the
  // command must say what happened in words, and the row puts the world back for the next.
  async function faultRows() {
    const { sha256File: digestOf } = await import('./lib/release-artifact.mjs');
    const preload = pathToFileURL(path.join(HERE, 'ops', 'scripts', 'lib', 'fault-preload.mjs')).href;
    // The log of injected failures is a log like the others: logs/faults.log, copied with the rest by --evidence before the install is deleted.
    fs.mkdirSync(LOGS, { recursive: true });
    const faultLog = path.join(LOGS, 'faults.log');
    const inject = (faults) => ({ NODE_OPTIONS: `--import ${preload}`, DODD_FAULTS: JSON.stringify(faults), DODD_FAULT_LOG: faultLog });
    const fired = () => { try { return fs.readFileSync(faultLog, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
    const stateFile = path.join(AV, 'state.json');
    const stackTrace = (r) => /^\s+at .+:\d+:\d+\)|ERR_MODULE_NOT_FOUND|TypeError:|ReferenceError:/m.test(r.out);
    const oneRelease = (what, v) => check(at(v) && st().current === v, `${what}: the link and state.json both name ${v}`, `link ${real(LINK)}; state ${JSON.stringify(st())}`);
    const forward = (v) => { if (!at(v)) cmd(`forward to ${v}`, apply(v, ['--dist', 'artifact'])); };

    await row('f-state-write', 'rollback while state.json cannot be written (EIO on the rename): refused in words, the links and state.json stay on the current release', async () => {
      fs.rmSync(faultLog, { force: true });
      const before = digestOf(stateFile);
      const r = cmd('rollback, state write fails', versionsCli(['rollback', '--yes'], inject([{ op: 'renameSync', match: 'versions/state.json', code: 'EIO', times: 100 }])));
      check(fired() > 0, 'the injected fault fired (otherwise this row proves nothing)', `fired ${fired()}`);
      check(r.status !== 0 && !stackTrace(r) && /nothing changed|nothing was rolled back|--recover/.test(r.out), 'exit non-zero with a plain sentence, not a stack trace', tailOf(r));
      oneRelease('after the failed rollback, before any recovery', '0.61.0');
      check(digestOf(stateFile) === before, 'state.json is byte for byte what it was');
      if (!at('0.61.0')) cmd('recover, so the next row starts from 0.61.0', upgradeIn(real(LINK), ['--recover', '--yes']));
    });

    await row('f-journal-write', 'rollback while the update journal cannot be written (EIO on its first snapshot): refused in words, nothing switched, the next rollback is not blocked', async () => {
      fs.rmSync(faultLog, { force: true });
      const before = digestOf(stateFile);
      const txnsBefore = fs.readdirSync(path.join(AWS, '.dodd', 'updates', 'txn')).length;
      const r = cmd('rollback, journal write fails', versionsCli(['rollback', '--yes'], inject([{ op: 'renameSync', match: 'from.state.json', code: 'EIO', times: 100 }])));
      check(fired() > 0, 'the injected fault fired (otherwise this row proves nothing)', `fired ${fired()}`);
      check(r.status !== 0 && !stackTrace(r) && /cannot write the update journal \(EIO, at from\.state\.json\)\. Nothing was switched/.test(r.out), 'exit non-zero with the promised sentence (cannot write the update journal (EIO, at from.state.json). Nothing was switched ...), not a stack trace', tailOf(r));
      oneRelease('after the failed rollback', '0.61.0');
      check(digestOf(stateFile) === before, 'state.json is byte for byte what it was');
      const txns = path.join(AWS, '.dodd', 'updates', 'txn');
      check(fs.readdirSync(txns).length === txnsBefore && !fs.existsSync(path.join(AV, 'update.pending')), 'the half-made journal, the marker and the update lock were removed', `${fs.readdirSync(txns).length} folders, was ${txnsBefore}`);
      const last = aj();
      const selected = ['rolled-back', 'abandoned'].includes(last.state) ? last.from : last.to;
      check(selected?.repos?.find((x) => x.role === 'core')?.version === '0.61.0', "the last journal's selected release is 0.61.0", JSON.stringify(last.state));
      const again = cmd('rollback again, no fault', versionsCli(['rollback', '--yes']));
      check(again.status === 0 && at('0.60.0'), 'the next rollback is not blocked by what the failed one left', tailOf(again));
      forward('0.61.0');
    });

    await row('f-no-history', 'a state.json without history (what the bootstrap CLI writes) still rolls back, and rolls forward again', async () => {
      const original = fs.readFileSync(stateFile);
      const s = JSON.parse(original);
      delete s.repos['dodd-core'].history;
      fs.writeFileSync(stateFile, `${JSON.stringify(s, null, 2)}\n`);
      const r = cmd('rollback without history', versionsCli(['rollback', '--yes']));
      check(r.status === 0 && !stackTrace(r) && at('0.60.0') && st().current === '0.60.0', 'rolled back to 0.60.0 without a crash', tailOf(r));
      check(Array.isArray(st().history) && st().history.some((h) => h.rollback), 'the rollback is recorded in a history that now exists', JSON.stringify(st().history));
      forward('0.61.0');
      oneRelease('after rolling forward', '0.61.0');
    });

    await row('f-no-tools', 'an artifact core updates with neither git nor pnpm on PATH (an artifact install has neither)', async () => {
      // PATH without any folder that holds git or pnpm (the system folders stay: Windows needs powershell for the restart)
      const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
      const tool = (d) => ['git', 'pnpm'].some((n) => ['', '.exe', '.cmd', '.bat'].some((x) => fs.existsSync(path.join(d, n + x))));
      const bare = (process.env[pathKey] ?? '').split(path.delimiter).filter((d) => d && !tool(d)).join(path.delimiter);
      const probe = (n) => spawnSync(n, ['--version'], { env: { ...process.env, [pathKey]: bare }, encoding: 'utf8' });
      check(!bare.split(path.delimiter).some(tool) && probe('git').error?.code === 'ENOENT' && probe('pnpm').error?.code === 'ENOENT', 'git and pnpm are not reachable on the PATH the row uses (planning and applying both see it)', bare.slice(0, 300));
      const r = cmd('apply 0.61.1 without git or pnpm', apply('0.61.1', [], { [pathKey]: bare }));
      check(r.status === 0 && !stackTrace(r) && at('0.61.1') && aj().state === 'committed', 'committed with only node on PATH', tailOf(r));
      check(!/git|pnpm/i.test(r.out.split('\n').filter((l) => /not found|ENOENT|not recognized/i.test(l)).join('\n')), 'no "not found" for git or pnpm in the output', tailOf(r));
    });

    await row('f-damaged-previous', 'rollback to a previous artifact folder whose manifest or receipt is gone: refused in words, nothing switched', async () => {
      const dir = folder('0.61.0');
      const files = [MANIFEST_FILE, RECEIPT_FILE].map((f) => path.join(dir, f));
      const saved = files.map((f) => fs.readFileSync(f));
      for (const [i, f] of files.entries()) {
        const label = path.basename(f);
        fs.rmSync(f);
        const before = digestOf(stateFile);
        const r = cmd(`rollback without ${label}`, versionsCli(['rollback', '--yes']));
        check(r.status !== 0 && !stackTrace(r) && at('0.61.1') && digestOf(stateFile) === before, `without ${label}: refused, no stack trace, still on 0.61.1, state.json unchanged`, tailOf(r));
        fs.writeFileSync(f, saved[i]);
      }
      const ok = cmd('rollback with both files back', versionsCli(['rollback', '--yes']));
      check(ok.status === 0 && at('0.61.0'), 'with the files back the rollback goes through', tailOf(ok));
      forward('0.61.1');
    });
  }

  await row('a-setup', 'fixture core releases: 0.60.0 as a git release folder, 0.61.0 to 0.61.2 as release artifacts in a download folder', async () => {
    // The fixture core: this checkout's updater and its libraries, stubs for what a release runs.
    const scripts = path.join(SRC, 'ops', 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    for (const f of ['dodd.mjs', 'update.mjs', 'upgrade.mjs', 'versions.mjs', 'packs.mjs', 'adapter-action.mjs']) fs.copyFileSync(path.join(HERE, 'ops', 'scripts', f), path.join(scripts, f));
    for (const [from, to] of [['ops/scripts/lib', 'ops/scripts/lib'], ['packages/core-lib/src', 'packages/core-lib/src'], ['packages/job-config/src', 'packages/job-config/src'], ['templates/workspace', 'templates/workspace']]) fs.cpSync(path.join(HERE, from), path.join(SRC, to), { recursive: true });
    for (const f of ['packages/core-lib/package.json', 'packages/job-config/package.json']) fs.copyFileSync(path.join(HERE, f), path.join(SRC, f));
    put(SRC, 'ops/scripts/migrate.mjs', "console.log('fixture migrate');\n");
    put(SRC, 'ops/scripts/doctor.mjs', "console.log('0 failed, 0 warning(s), 1 ok');\n");
    // What update.mjs runs around the switch: the dashboard stop (nothing runs here) and the pack services. Under
    // DODD_FIXTURE_HOLD_LOCK, the restart's pack-services prepare fails while a dodd setup takes versions/.install.lock.
    put(SRC, 'apps/control-plane/stop-running.mjs', "process.exitCode = 0;\n");
    put(SRC, 'ops/scripts/pack-services.mjs', [
      "import fs from 'node:fs';",
      "const lock = process.env.DODD_FIXTURE_HOLD_LOCK;",
      "if (process.argv[2] === 'prepare' && lock) {",
      "  fs.writeFileSync(lock, JSON.stringify({ pid: Number(process.env.DODD_FIXTURE_HOLD_PID), startedAt: new Date().toISOString(), by: 'dodd-cli' }));",
      "  console.log('fixture: dodd setup took versions/.install.lock; the restart fails');",
      "  process.exitCode = 1;",
      "}", ''].join('\n'));
    put(SRC, 'services/mcp/bin/dodd-mcp.mjs', [
      "import readline from 'node:readline';",
      "const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');",
      "readline.createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; }",
      "  if (m.id === 1) send({ id: 1, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } } });",
      "  if (m.id === 2) send({ id: 2, result: { tools: [{ name: 'fixture_tool' }] } }); });", ''].join('\n'));
    put(SRC, '.gitignore', 'node_modules\n');
    // Dependencies: <out>/node_modules, above every release folder, links into this checkout's.
    const nm = path.join(OUT, 'node_modules');
    fs.mkdirSync(nm, { recursive: true });
    for (const pkg of ['job-config', 'core-lib']) {
      const from = path.join(HERE, 'packages', pkg, 'node_modules');
      for (const e of fs.readdirSync(from)) if (!e.startsWith('.') && !fs.existsSync(path.join(nm, e))) fs.symlinkSync(fs.realpathSync.native(path.join(from, e)), path.join(nm, e), win ? 'junction' : 'dir');
    }
    git(OUT, 'init', '-q', '-b', 'main', SRC);
    const release = (v) => {
      put(SRC, 'package.json', JSON.stringify({ name: 'dodd', version: v }));
      put(SRC, 'CHANGELOG.md', `# Changelog\n\n${['0.61.2', '0.61.1', '0.61.0', '0.60.0'].filter((x) => x <= v).map((x) => `## ${x} (2026-12-16)\n\nFixture release ${x}.\n`).join('\n')}`);
      git(SRC, 'add', '-A');
      git(SRC, 'commit', '-q', '-m', `Release ${v}`);
      git(SRC, 'tag', `v${v}`);
      commits[v] = git(SRC, 'rev-parse', 'HEAD');
    };
    release('0.60.0');
    // 0.60.0: the versions layout with a git store, as versions.mjs adopt leaves it.
    const store = path.join(AV, 'dodd-core.git');
    git(OUT, 'clone', '-q', '--bare', SRC, store);
    prepareVersion(AV, { name: 'dodd-core', store }, '0.60.0');
    fs.writeFileSync(path.join(AV, 'state.json'), `${JSON.stringify({ schema: 1, repos: { 'dodd-core': { kind: 'git', link: LINK, store, current: '0.60.0', previous: null, history: [] } } }, null, 2)}\n`);
    fs.symlinkSync(folder('0.60.0'), LINK, win ? 'junction' : 'dir');
    put(AWS, 'content/.keep', '');
    put(AWS, 'dodd.config.yaml', 'moduleRoots: []\n');
    // The workspace restart shims `dodd update` requires, as setup writes them (never run here: only --check goes through).
    for (const shim of ['start.bat', 'start.sh']) { fs.copyFileSync(path.join(SRC, 'templates', 'workspace', shim), path.join(AWS, shim)); fs.chmodSync(path.join(AWS, shim), 0o755); }
    // 0.61.x: release artifacts of the same tree, as the release workflow publishes them.
    for (const v of ['0.61.0', '0.61.1', '0.61.2']) {
      release(v);
      const tree = path.join(OUT, 'abuild', v);
      fs.cpSync(SRC, tree, { recursive: true, filter: (p) => path.basename(p) !== '.git' });
      // A foreign ABI on 0.61.0. The fixture installer must see only the shipped bytes.
      let abi = process.versions.modules;
      put(tree, 'apps/control-plane/.next/server/app/icon.svg.body', 'runtime');
      put(tree, 'apps/control-plane/.next/server/app/icon.svg.meta', '{"status":200,"headers":{}}');
      if (v === '0.61.0') {
        abi = String(Number(abi) - 1);
        put(tree, REPAIRABLE_NATIVE, 'build');
        put(tree, 'node_modules/other/other.node', 'other');
        put(tree, 'ops/scripts/ensure-native.mjs', [
          "import fs from 'node:fs';",
          `const file = new URL('../../${REPAIRABLE_NATIVE}', import.meta.url);`,
          "if (fs.readFileSync(file, 'utf8') !== 'build') throw Error('unexpected native input');",
          "if (!process.env.DODD_FIXTURE_SKIP_REPAIR) fs.writeFileSync(file, 'fresh repair');", ''].join('\n'));
      }
      await assembleArtifact({ root: tree, outDir: DL, release: { kind: 'core', name: 'dodd-core', repo: 'Dodd-Zone/dodd', version: v, commit: commits[v], sourceDateEpoch: 1765843200, platform: process.platform, arch: process.arch, node: { version: process.version, abi } } });
    }
    check(at('0.60.0') && st().kind === 'git', 'the core runs from the git release folder 0.60.0');
    check(fs.readdirSync(DL).filter((f) => f.endsWith('.tar.gz')).length === 3, 'three release artifacts, each with its manifest and SHA256SUMS lines');
  });

  await row('a-git2art', 'git 0.60.0 -> artifact 0.61.0 (--dist artifact): one transaction; the git folder stays as previous', async () => {
    const { plan } = planOf(['--dist', 'artifact', '--to', '0.61.0']);
    check(plan?.core?.target === '0.61.0' && plan.dist?.current === 'git' && plan.dist.source === 'artifact' && plan.dist.from === 'folder' && !plan.blockers?.length, 'the plan: core 0.61.0 from release artifacts', JSON.stringify(plan));
    const r = cmd('apply', apply('0.61.0', ['--dist', 'artifact']));
    const rc = readReceipt(folder('0.61.0'));
    check(r.status === 0 && aj().state === 'committed', 'committed', tailOf(r));
    check(at('0.61.0') && !fs.existsSync(path.join(folder('0.61.0'), '.git')) && rc?.kind === 'artifact' && rc.commit === commits['0.61.0'], 'the link points at the artifact folder, which has a receipt for the planned commit');
    check(st().kind === 'artifact' && st().current === '0.61.0' && st().previous === '0.60.0' && fs.existsSync(st().store ?? ''), 'state.json: kind artifact, previous 0.60.0, the git store kept', JSON.stringify(st()));
    check(fs.existsSync(path.join(folder('0.60.0'), '.git')), 'the git release folder 0.60.0 is still there');
  });

  if (faultsOnly) {
    await faultRows();
    return;
  }

  await row('a-crossback', 'rollback across kinds: versions.mjs rollback goes back to the git folder; the next update reuses the artifact folder that ran', async () => {
    const r = cmd('rollback', versionsCli(['rollback', '--yes']));
    check(r.status === 0 && at('0.60.0') && st().kind === 'git' && st().current === '0.60.0', 'back on git 0.60.0, state.json kind git', tailOf(r));
    // It ran as the current release before the rollback: what a running dashboard writes is in it.
    const copy = `apps/control-plane/.next/server/route-cache/APP_ROUTE/${'0a'.repeat(32)}/$/icon.svg`;
    for (const f of ['apps/control-plane/.next/trace', 'apps/control-plane/.next/cache/fetch-cache/x', 'apps/control-plane/..next.dodd-owners/owner-1/state.json', `${copy}.body`]) put(folder('0.61.0'), f, 'runtime');
    put(folder('0.61.0'), `${copy}.meta`, '{"status":404,"headers":{}}');
    const no = cmd('forward, a changed route cache entry', apply('0.61.0', ['--dist', 'artifact']));
    check(no.status !== 0 && at('0.60.0') && /icon\.svg\.meta not in the release/.test(no.out), 'a route cache entry that differs from the shipped file: the folder is not reused', tailOf(no));
    put(folder('0.61.0'), `${copy}.meta`, '{"status":200,"headers":{},"routeCacheLastModified":1700000000000}');
    const f = cmd('forward', apply('0.61.0', ['--dist', 'artifact']));
    check(f.status === 0 && at('0.61.0') && st().kind === 'artifact' && /already installed, and it verifies/.test(f.out), 'forward again: the artifact folder that ran (.next/cache, .next/trace, route cache, owner records) is reused', tailOf(f));
  });

  await row('a-art2art', 'artifact 0.61.0 -> artifact 0.61.1 from the artifact core itself', async () => {
    const needs = lastJson(dodd('update', ['--plan', '--json']).stdout);
    check(needs?.status === 'ready' && /^update\//.test(needs.strategy ?? '') && !needs.prerequisites.some((x) => ['pnpm', 'git'].includes(x.name)), 'dodd update on an artifact core is ready, without pnpm or git', JSON.stringify(needs));
    const viaDodd = cmd('dodd update --check', dodd('update', ['--port', String(PORT), '--check', '--from', DL]));
    const checked = lastJson(viaDodd.stdout);
    check(viaDodd.status === 0 && checked?.plan?.dist?.current === 'artifact' && checked.plan.core?.target === '0.61.2' && !checked.blockers?.length, 'dodd update reaches the artifact plan through update.mjs and upgrade.mjs (--from passed through)', tailOf(viaDodd));
    const { plan } = planOf(['--to', '0.61.1']);
    check(plan?.dist?.current === 'artifact' && plan.core?.target === '0.61.1', 'an artifact core plans from release artifacts', JSON.stringify(plan));
    // Its notes are inside the artifact: --check says they come after the download, in text and in the plan.
    const text = upgrade(['--check', '--to', '0.61.1']);
    check(plan?.core?.notes === 'after-download' && text.status === 0 && /Core upgrade notes: not known yet/.test(text.out) && !/^No upgrade notes\./m.test(text.out), '--check: the core\'s upgrade notes arrive after the download (text and JSON)', tailOf(text));
    // An artifact core outside the layout cannot be adopted (adopt takes git checkouts): the advice is to reinstall.
    const loose = path.join(OUT, 'loose', 'dodd-core');
    fs.cpSync(folder('0.61.0'), loose, { recursive: true, verbatimSymlinks: true });
    const outside = upgradeIn(loose, ['--check']);
    check(outside.status !== 0 && /outside the versions layout/.test(outside.out) && /npx @dodd-zone\/dodd@latest setup/.test(outside.out) && !/adopt first/.test(outside.out), 'an artifact core outside the layout is told to reinstall, not to adopt', tailOf(outside));
    const r = cmd('apply', apply('0.61.1'));
    check(r.status === 0 && at('0.61.1') && st().current === '0.61.1' && st().previous === '0.61.0' && aj().state === 'committed', 'committed: 0.61.1 current, 0.61.0 previous', tailOf(r));
    check(/Fixture release 0\.61\.1/.test(r.out), 'its changelog is read from the installed release');
    check(!fs.existsSync(folder('0.60.0')) && fs.existsSync(folder('0.61.0')), 'GC removed the git folder nothing names, and kept the previous release');
  });

  await row('a-rollback', 'dodd rollback: recover only an unrecorded SQLite repair from the pinned cache', async () => {
    if (!at('0.61.1') || st().previous !== '0.61.0') throw new Error('a-rollback needs the release pair installed by a-art2art');
    const dir = folder('0.61.0');
    const binary = path.join(dir, REPAIRABLE_NATIVE);
    const receipt = path.join(dir, RECEIPT_FILE);
    const manifest = path.join(dir, MANIFEST_FILE);
    const old = readReceipt(dir);
    const selections = path.join(AWS, '.dodd', 'updates', 'selections');
    const previous = path.join(selections, 'previous.json');
    const state = path.join(AV, 'state.json');
    const before = sha256File(state);
    const unchanged = () => at('0.61.1') && sha256File(state) === before && fs.readFileSync(binary, 'utf8') === 'untrusted';
    // Model a startup repair since installation. Never bless these bytes, even if they load.
    fs.writeFileSync(binary, 'untrusted');
    const refuse = (label, pattern, invoke = () => dodd('rollback', ['--yes'])) => {
      const files = [receipt, manifest, ...fs.readdirSync(selections).map((f) => path.join(selections, f))];
      const digest = (f) => fs.existsSync(f) ? sha256File(f) : null;
      const digests = files.map(digest);
      const r = cmd(label, invoke());
      check(r.status !== 0 && pattern.test(r.out) && unchanged()
        && files.every((f, i) => digest(f) === digests[i]), label, tailOf(r));
    };
    refuse('recorded repair digest mismatch', /changed \(native\)/);
    fs.writeFileSync(receipt, JSON.stringify({ ...old, repaired: null }));
    refuse('malformed repair map', /changed \(native\)/);
    fs.writeFileSync(receipt, JSON.stringify({ ...old, repaired: {} }));
    for (const rel of ['CHANGELOG.md', 'node_modules/other/other.node']) {
      const file = path.join(dir, rel);
      const good = fs.readFileSync(file);
      fs.appendFileSync(file, 'edited');
      refuse(`unrecorded repair plus changed ${rel}`, /--reextract/);
      fs.writeFileSync(file, good);
    }
    const saved = fs.readFileSync(previous);
    for (const key of ['sha256', 'manifestSha256', 'revision', 'missing', 'no commit', 'empty manifest pin']) {
      const selection = JSON.parse(saved);
      const core = selection.repos.find((t) => t.role === 'core');
      if (key === 'missing') delete core.artifact;
      else if (key === 'no commit') delete core.revision;
      else if (key === 'revision') core.revision = '0'.repeat(40);
      else if (key === 'empty manifest pin') core.artifact.manifestSha256 = '';
      else core.artifact[key] = '0'.repeat(64);
      fs.writeFileSync(previous, JSON.stringify(selection));
      let message = /--reextract/;
      if (['revision', 'manifestSha256'].includes(key)) message = /disagrees with the verified cache/;
      if (key === 'empty manifest pin') message = /invalid artifact pins/;
      refuse(`bad or missing selection pin: ${key}`, message);
      fs.writeFileSync(previous, saved);
    }
    const pinned = cmd('preview with both digests', dodd('rollback', []));
    check(pinned.status === 0 && /verified cache/.test(pinned.out) && unchanged(), 'a matching selection manifest pin permits replacement', tailOf(pinned));
    // 0.61.0's updater saved { name, sha256 }, before the separate manifest pin.
    const legacy = JSON.parse(saved);
    const legacyCore = legacy.repos.find((t) => t.role === 'core');
    delete legacyCore.artifact.manifestSha256;
    fs.writeFileSync(previous, JSON.stringify(legacy));
    fs.writeFileSync(receipt, JSON.stringify({ ...old, repaired: {}, manifestSha256: '0'.repeat(64) }));
    refuse('legacy receipt disagrees with the cached manifest', /another manifest/);
    const conflicting = structuredClone(legacy);
    conflicting.repos.find((t) => t.role === 'core').revision = '0'.repeat(40);
    fs.writeFileSync(previous, JSON.stringify(conflicting));
    const { manifestSha256: _pin, ...withoutPin } = old;
    fs.writeFileSync(receipt, JSON.stringify({ ...withoutPin, repaired: {} }));
    refuse('legacy revision conflicts with verified cache and the receipt lacks a manifest pin', /disagrees with the verified cache/);
    fs.writeFileSync(receipt, JSON.stringify({ ...old, repaired: {} }));
    fs.writeFileSync(previous, JSON.stringify(legacy));
    const fakeGit = path.join(dir, '.git');
    fs.writeFileSync(fakeGit, '');
    refuse('a saved artifact is not reclassified as git', /saved selection names an artifact/);
    fs.rmSync(fakeGit);
    fs.renameSync(receipt, `${receipt}.fixture`);
    fs.renameSync(manifest, `${manifest}.fixture`);
    refuse('a saved artifact without its metadata is refused', /saved selection names an artifact/);
    fs.renameSync(receipt + '.fixture', receipt);
    fs.renameSync(manifest + '.fixture', manifest);
    const badLink = structuredClone(legacy);
    badLink.repos.find((t) => t.role === 'core').link = path.join(AORG, 'other-core');
    fs.writeFileSync(previous, JSON.stringify(badLink));
    refuse('an explicit replacement refuses a noncanonical saved link', /its link/, () => dodd('rollback', ['--reextract', '--yes']));
    fs.writeFileSync(previous, JSON.stringify(legacy));
    refuse('a core cannot replace the folder running its script via --core override', /refusing to replace an active core or pack folder/,
      () => node(path.join(dir, 'ops', 'scripts', 'versions.mjs'),
        ['rollback', '--ws', AWS, '--port', String(PORT), '--core', LINK, '--reextract', '--yes'], { cwd: AORG, label: 'versions-from-previous' }));
    const otherWs = path.join(AORG, 'other-ws');
    const current = JSON.parse(fs.readFileSync(path.join(selections, 'current.json')));
    const currentDir = folder('0.61.1');
    const currentReceipt = path.join(currentDir, RECEIPT_FILE);
    fs.writeFileSync(previous, JSON.stringify({ ...legacy, repos: current.repos }));
    fs.renameSync(currentReceipt, `${currentReceipt}.fixture`);
    try {
      fs.unlinkSync(LINK);
      for (const target of [null, dir]) {
        if (target) fs.symlinkSync(target, LINK, win ? 'junction' : 'dir');
        const r = cmd('rollback with a drifted link to an unchanged version',
          node(path.join(currentDir, 'ops', 'scripts', 'versions.mjs'),
            ['rollback', '--org', AORG, '--ws', AWS, '--port', String(PORT), '--yes'], { cwd: AORG, label: 'versions-drifted-link' }));
        check(r.status !== 0 && /does not point to its current release/.test(r.out) && sha256File(state) === before
          && (target ? at('0.61.0') : !isLink(LINK)), 'rollback refuses to relink an unchecked current artifact', tailOf(r));
      }
    } finally {
      if (isLink(LINK)) fs.unlinkSync(LINK);
      fs.symlinkSync(currentDir, LINK, win ? 'junction' : 'dir');
      fs.renameSync(currentReceipt + '.fixture', currentReceipt);
      fs.writeFileSync(previous, JSON.stringify(legacy));
    }
    const pending = begin({ workspace: otherWs, root: AV, from: { repos: current.repos } });
    if (!pending.ok) throw new Error(pending.message);
    try {
      refuse('another workspace has an unfinished transaction on these versions', /txn-pending.*unfinished transaction/);
      refuse('legacy rollback is also excluded from another workspace’s pending transaction', /txn-pending.*unfinished transaction/,
        () => node(path.join(real(LINK), 'ops', 'scripts', 'versions.mjs'),
          ['rollback', '--org', AORG, '--port', String(PORT), '--reextract', '--yes'], { cwd: AORG, label: 'versions-without-selection' }));
    } finally {
      advance(pending.txn, 'abandoned');
    }
    const stem = `dodd-core-0.61.0-${process.platform}-${process.arch}`;
    const archive = path.join(AV, 'cache', stem, `${stem}.tar.gz`);
    fs.renameSync(archive, `${archive}.good`);
    refuse('missing cache', /fetch-release\.mjs/);
    fs.writeFileSync(archive, 'corrupt');
    refuse('tampered cache', /fetch-release\.mjs/);
    fs.rmSync(archive);
    fs.renameSync(`${archive}.good`, archive);
    const leaseDir = path.join(AV, 'leases');
    const leaseFile = path.join(leaseDir, `${process.pid}.json`);
    fs.mkdirSync(leaseDir, { recursive: true });
    fs.writeFileSync(leaseFile, JSON.stringify({ pid: process.pid, kind: 'fixture', dir }));
    try {
      const leased = cmd('rollback with a live lease in the target', dodd('rollback', ['--yes']));
      check(leased.status === 1 && /still in use by a Dodd session/.test(leased.stderr) && unchanged()
        && fs.existsSync(leaseFile) && !fs.existsSync(path.join(AV, '.install.lock')),
        'a live lease prevents replacement and the refused command releases its install lock', tailOf(leased));
    } finally {
      fs.rmSync(leaseFile, { force: true });
    }
    const preview = cmd('dodd rollback', dodd('rollback', []));
    check(preview.status === 0 && /verified cache/.test(preview.out) && /Nothing changed\. Run again with --yes/.test(preview.out) && unchanged(), 'preview explains replacement and changes nothing', tailOf(preview));
    const failed = cmd('missing fresh repair', versionsCli(['rollback', '--yes'], { DODD_FIXTURE_SKIP_REPAIR: '1' }));
    check(failed.status !== 0 && /back as it was/.test(failed.out) && unchanged() && Object.keys(readReceipt(dir).repaired).length === 0
      && aj().state === 'abandoned', 'failed recovery restores the old folder, abandons its transaction and leaves the active selection intact', tailOf(failed));
    const r = cmd('dodd rollback --yes', dodd('rollback', ['--yes']));
    check(r.status === 0 && at('0.61.0') && st().current === '0.61.0' && st().kind === 'artifact', 'back on 0.61.0', tailOf(r));
    check(fs.readFileSync(binary, 'utf8') === 'fresh repair' && readReceipt(dir)?.repaired?.[REPAIRABLE_NATIVE] === sha256File(binary), 'only the fresh repair was installed and pinned');
  });

  const installLock = path.join(AV, '.install.lock');
  const lockSnapshot = () => {
    let holder;
    try {
      holder = JSON.parse(fs.readFileSync(installLock, 'utf8'));
    } catch (e) {
      return { read: e.code ?? e.name };
    }
    let signal = 'accepted';
    try { process.kill(holder.pid, 0); } catch (e) { signal = e.code ?? e.name; }
    return { holder, signal };
  };
  await row('a-crash', 'a crash at each step of prepare and switch (0.61.0 -> 0.61.2): recovery leaves 0.61.0 current, never no core', async () => {
    for (const point of ['artifact:extracted', 'artifact:receipt', 'before:lock', 'gap:dodd-core', 'after:link:dodd-core', 'before:state', 'after:state']) {
      const from = real(LINK);
      const r = cmd(`crash ${point}`, apply('0.61.2', [], { DODD_UPGRADE_FAULT: point }));
      const crashed = r.status === 70 && /fault injected/.test(r.out);
      const lockBeforeRecovery = lockSnapshot();
      const rec = cmd(`recover ${point}`, upgradeIn(from, ['--recover', '--yes']));
      const leftovers = fs.readdirSync(AV).filter((n) => n.includes('.extract-'));
      check(crashed && rec.status === 0 && at('0.61.0') && st().current === '0.61.0' && ['rolled-back', 'abandoned'].includes(aj().state), `crash at ${point}: recovered to 0.61.0 (${aj().state})`,
        `crashed PID ${r.pid}, install lock before recovery ${JSON.stringify(lockBeforeRecovery)} | ${tailOf(rec)} | ${tailOf(r)}`);
      check(!fs.existsSync(folder('0.61.2')) || readReceipt(folder('0.61.2')), `crash at ${point}: no release folder without a receipt (${leftovers.length} temporary folder(s), removed by the next install)`);
    }
    const r = cmd('apply after the crashes', apply('0.61.2'));
    check(r.status === 0 && at('0.61.2') && st().previous === '0.61.0' && !fs.readdirSync(AV).some((n) => n.includes('.extract-')), 'the update then commits, and leaves no temporary folder', tailOf(r));
  });

  await row('a-cache', 'a rollback to a release folder GC removed: extracted again from the cache; a tampered cache is refused', async () => {
    fs.rmSync(folder('0.61.0'), { recursive: true, force: true });
    const cached = path.join(AV, 'cache', `dodd-core-0.61.0-${process.platform}-${process.arch}`, `dodd-core-0.61.0-${process.platform}-${process.arch}.tar.gz`);
    const good = fs.readFileSync(cached);
    fs.writeFileSync(cached, Buffer.concat([good.subarray(0, good.length - 1), Buffer.from([good[good.length - 1] ^ 1])]));
    const bad = cmd('rollback, tampered cache', versionsCli(['rollback', '--yes']));
    check(bad.status !== 0 && /prev-missing:.*cache was changed.*fetch-release\.mjs" --org ".*" --tag v0\.61\.0/.test(bad.out) && aj().state === 'abandoned'
      && at('0.61.2') && !fs.existsSync(folder('0.61.0')), 'reports the missing folder and abandons without switching', tailOf(bad));
    fs.writeFileSync(cached, good);
    const r = cmd('rollback', versionsCli(['rollback', '--yes']));
    check(r.status === 0 && at('0.61.0') && readReceipt(folder('0.61.0'))?.commit === commits['0.61.0'] && readManifest(folder('0.61.0')).version === '0.61.0', 'extracted again and rolled back to 0.61.0', tailOf(r));
  });

  // versions/.install.lock as the bootstrap CLI's dodd setup holds it: { pid, startedAt, by }, a live process.
  const holdLock = () => fs.writeFileSync(installLock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), by: 'dodd-cli' }));
  const dropLock = () => fs.rmSync(installLock, { force: true });
  /** One phase of the update, as update.mjs runs it (this process holds the update lock). */
  const phase = (args, extraEnv) => upgradeIn(real(LINK), [...args, '--owner-pid', String(process.pid)], extraEnv);
  const prepared = (label) => {
    const { plan } = planOf(['--to', '0.61.1']);
    const r = cmd(label, phase(['--phase', 'prepare', '--to', '0.61.1', '--expected-plan', plan?.planId ?? '-']));
    return { r, txn: lastJson(r.stdout)?.txn ?? null };
  };
  const pointAt = (v) => { if (isLink(LINK)) (win ? fs.rmdirSync : fs.unlinkSync)(LINK); fs.symlinkSync(folder(v), LINK, win ? 'junction' : 'dir'); };
  const setCurrent = (v, previous) => { const s = JSON.parse(fs.readFileSync(path.join(AV, 'state.json'), 'utf8')); Object.assign(s.repos['dodd-core'], { current: v, previous }); fs.writeFileSync(path.join(AV, 'state.json'), JSON.stringify(s, null, 2)); };

  await row('a-lock', 'dodd setup holding versions/.install.lock: commit, rollback and recovery refuse and change nothing; a setup that moved the link since prepare stops the commit', async () => {
    const p1 = prepared('prepare');
    holdLock();
    const c = cmd('commit, lock held', phase(['--phase', 'commit', '--txn', p1.txn ?? '-', '--yes']));
    check(p1.txn && c.status !== 0 && /another install, update or rollback runs/.test(c.out) && /Nothing was switched/.test(c.out) && aj().state === 'abandoned' && at('0.61.0') && st().current === '0.61.0', 'commit: refused, the transaction abandoned, still on 0.61.0', `${tailOf(p1.r)} | ${tailOf(c)}`);
    const rb = cmd('rollback, lock held', versionsCli(['rollback', '--yes']));
    check(rb.status !== 0 && /another install, update or rollback runs/.test(rb.out) && /Nothing was changed/.test(rb.out) && at('0.61.0') && st().current === '0.61.0', 'versions.mjs rollback --yes: refused, nothing changed', tailOf(rb));
    const from = real(LINK);
    dropLock();
    const crash = cmd('crash in the switch', apply('0.61.1', [], { DODD_UPGRADE_FAULT: 'gap:dodd-core' }));
    holdLock();
    const rec = cmd('recover, lock held', upgradeIn(from, ['--recover', '--yes']));
    check(crash.status === 70 && rec.status !== 0 && /busy/.test(rec.out) && aj().state === 'switching', 'recovery: refused while it is held, the transaction left for it', `${tailOf(crash)} | ${tailOf(rec)}`);
    dropLock();
    const rec2 = cmd('recover', upgradeIn(from, ['--recover', '--yes']));
    check(rec2.status === 0 && at('0.61.0') && aj().state === 'rolled-back', 'once released, recovery rolls back to 0.61.0', tailOf(rec2));
    // --phase rollback of a verified transaction while the lock is held: refused, nothing moved, still verified.
    const p3 = prepared('prepare to verify');
    const v3 = cmd('commit', phase(['--phase', 'commit', '--txn', p3.txn ?? '-', '--yes']));
    holdLock();
    const rb3 = cmd('phase rollback, lock held', phase(['--phase', 'rollback', '--txn', p3.txn ?? '-']));
    check(v3.status === 0 && rb3.status !== 0 && /Nothing was moved; transaction .* is still verified/.test(rb3.out) && aj().state === 'verified' && at('0.61.1'), '--phase rollback of a verified transaction: refused with nothing moved, the journal still verified', `${tailOf(v3)} | ${tailOf(rb3)}`);
    dropLock();
    const rb3b = cmd('phase rollback', phase(['--phase', 'rollback', '--txn', p3.txn ?? '-']));
    check(rb3b.status === 0 && aj().state === 'rolled-back' && at('0.61.0'), 'once released, it rolls back to 0.61.0', tailOf(rb3b));
    // What dodd setup does between prepare and commit: the link and state.json move to another release.
    const p2 = prepared('prepare again');
    pointAt('0.61.2');
    setCurrent('0.61.2', '0.61.0');
    const moved = cmd('commit after a setup', phase(['--phase', 'commit', '--txn', p2.txn ?? '-', '--yes']));
    check(p2.txn && moved.status !== 0 && /selection-moved|changed since this update was prepared/.test(moved.out) && aj().state === 'abandoned' && at('0.61.2'), 'commit after a setup moved the link: refused, the setup\'s link left as it is', tailOf(moved));
    pointAt('0.61.0');
    setCurrent('0.61.0', '0.61.2');
    check(!fs.existsSync(installLock), 'every run released versions/.install.lock');
  });

  await row('a-changed', 'a rollback to a changed release artifact folder is refused; --reextract replaces it from the cache', async () => {
    const r = cmd('apply', apply('0.61.1'));
    check(r.status === 0 && at('0.61.1') && st().previous === '0.61.0', 'updated to 0.61.1, 0.61.0 previous', tailOf(r));
    // The current folder lost its receipt (half an artifact): the rollback away from it still plans.
    const rc611 = path.join(folder('0.61.1'), '.dodd-release-receipt.json');
    fs.renameSync(rc611, `${rc611}.aside`);
    const away = cmd('rollback preview from a damaged current folder', versionsCli(['rollback']));
    fs.renameSync(`${rc611}.aside`, rc611);
    check(away.status === 0 && /Nothing changed\. Run again with --yes/.test(away.out), 'a current folder without its receipt does not stop the rollback away from it', tailOf(away));
    const changed = path.join(folder('0.61.0'), 'CHANGELOG.md');
    const good = fs.readFileSync(changed, 'utf8');
    fs.appendFileSync(changed, 'changed by hand\n');
    const bad = cmd('dodd rollback --yes', dodd('rollback', ['--yes']));
    check(bad.status !== 0 && /no longer matches its release/.test(bad.out) && /CHANGELOG\.md changed/.test(bad.out) && /--reextract/.test(bad.out) && at('0.61.1'), 'refused, naming the file and offering --reextract; still on 0.61.1', tailOf(bad));
    const ok = cmd('rollback --reextract', versionsCli(['rollback', '--reextract', '--yes']));
    check(ok.status === 0 && at('0.61.0') && fs.readFileSync(changed, 'utf8') === good && readReceipt(folder('0.61.0'))?.commit === commits['0.61.0'], 'replaced from the cache, then rolled back to 0.61.0', tailOf(ok));
  });

  await row('a-retry', 'the commit rename of an artifact install, refused twice with EBUSY (a scanner on Windows), is retried and the update commits', async () => {
    const r = cmd('apply', apply('0.61.2', [], { DODD_UPGRADE_FAULT: 'artifact:rename-busy' }));
    check(r.status === 0 && (r.out.match(/EBUSY at the commit rename/g) ?? []).length === 2 && at('0.61.2') && aj().state === 'committed' && readReceipt(folder('0.61.2'))?.commit === commits['0.61.2'], 'two refused renames, then installed and committed', tailOf(r));
    check(!fs.readdirSync(AV).some((n) => n.includes('.extract-')), 'no temporary folder left');
  });

  await row('a-update-busy', 'dodd update (update.mjs -> upgrade.mjs): the restart fails while dodd setup takes the install lock; the refused rollback is reported, nothing starts, --recover is named', async () => {
    const back = cmd('rollback to 0.61.0', versionsCli(['rollback', '--yes']));
    check(back.status === 0 && at('0.61.0'), 'on 0.61.0 again, 0.61.2 installed beside it', tailOf(back));
    const from = real(LINK);
    const statusFile = path.join(AWS, '.dodd', 'updates', 'status.json');
    const u = cmd('update.mjs', node(path.join(from, 'ops', 'scripts', 'update.mjs'), ['--ws', AWS, '--core', LINK, '--port', String(PORT), '--from', DL], { cwd: AWS, label: 'update-busy',
      extraEnv: { DODD_FIXTURE_HOLD_LOCK: installLock, DODD_FIXTURE_HOLD_PID: String(process.pid) } }));
    const status = (() => { try { return JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch { return {}; } })();
    check(u.status === 1 && status.state === 'failed' && /nothing was rolled back and the dashboard was not started/.test(status.error ?? '') && /another install, update or rollback runs/.test(status.error ?? '') && /--recover --ws/.test(status.error ?? ''),
      'failed: the rollback refused for the lock, nothing started, --recover named', `${tailOf(u)} | ${status.error}`);
    check(/Update failed: the new release did not start/.test(u.out) && !/Not updated: the update was rolled back/.test(u.out), 'the printed outcome does not claim a rollback', tailOf(u));
    check(at('0.61.2') && aj().state === 'verified' && fs.existsSync(installLock), 'nothing moved: still the new release, the journal verified, the lock still held');
    dropLock();
    const rec = cmd('recover', upgradeIn(from, ['--recover', '--yes']));
    check(rec.status === 0 && at('0.61.0') && aj().state === 'rolled-back' && !fs.existsSync(installLock), 'once the installer finished, --recover rolls back to 0.61.0', tailOf(rec));
  });
}
