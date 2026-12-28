#!/usr/bin/env node
// Checks the update path on release artifacts: fixture cores that carry this checkout's updater, in one new
// temporary folder. No network and no GitHub call (git runs with only the file protocol allowed), and the
// dashboard ports 38472-38475 are never used.
//
//   node ops/scripts/update-acceptance.mjs --artifacts | --faults [--out <new folder>] [--rows <id,id,...>]
//
// --out   where the run works and leaves report.json and logs/: a new or empty folder, not under the scratch root.
//         Without it everything lies in <os temp>/dodd-scratch/<run-id>-update-acceptance (lib/scratch.mjs) and is
//         deleted when the run ends, whatever the way it ends; the console names every failed check.
// --rows  run only these rows, by id (later rows need the state earlier ones leave, so give a prefix of the list).
//
// --artifacts (docs/shipping.md, "The update transaction"): git->artifact (the git folder kept as previous),
// rollback across kinds, artifact->artifact, rollback, a crash at each step of prepare and switch with its recovery,
// and a rollback to a release folder GC removed (extracted again from the cache; a tampered cache is
// refused); then versions/.install.lock held by dodd setup (commit, rollback and recovery refuse; a setup
// between prepare and commit stops the commit), a rollback to a changed artifact folder (refused;
// --reextract), a commit rename that Windows refuses for a moment (retried), and `dodd update` itself (update.mjs ->
// upgrade.mjs) whose restart fails while dodd setup takes the lock, so its rollback is refused: nothing started,
// --recover named. The artifacts are built with lib/release-artifact.mjs and read from a folder (--from):
// no network. Their dependencies resolve from <out>/node_modules (links to this checkout's).
//
// --faults runs a-setup and a-git2art, then the fault-injection rows (f-*): an fs call that fails (EIO, EBUSY: lib/fault-preload.mjs,
// loaded through NODE_OPTIONS), a state.json without history, a rollback target whose manifest or receipt is gone, an update with
// neither git nor pnpm on PATH. Each row checks that the link, state.json and the journal name one release, that the command says
// what happened in words, and puts the world back for the next row.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freePort } from './lib/free-port.mjs';
import { MARKER_FILE, createScratch, scratchRoot } from './lib/scratch.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const FAULTS = argv.includes('--faults');
const unknown = argv.find((a, i) => !['--artifacts', '--faults', '--out', '--rows'].includes(a) && !['--out', '--rows'].includes(argv[i - 1]));
if (unknown !== undefined) console.error(`update-acceptance: unknown option ${unknown}`);
if (unknown !== undefined || (!FAULTS && !argv.includes('--artifacts'))) {
  console.error('usage: node ops/scripts/update-acceptance.mjs --artifacts | --faults [--out <new folder>] [--rows <id,id,...>]');
  process.exit(2);
}
const ONLY_ROWS = argv.includes('--rows') ? new Set(opt('--rows', '').split(',').map((s) => s.trim()).filter(Boolean)) : null;
const win = process.platform === 'win32';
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
// Refused when --out as given OR where it really leads is under the scratch root: a junction or symlink into the
// root is the root, and a link inside a folder the sweeper may remove is gone with that folder, wherever it points.
const refuse = (msg) => { console.error(`update-acceptance: ${msg}`); process.exit(2); };
if (argv.includes('--out')) {
  if (!opt('--out', '')) refuse('--out needs a folder');
  const given = path.resolve(opt('--out', ''));
  const roots = [path.resolve(scratchRoot()), realish(scratchRoot())];
  if ([given, realish(given)].some((p) => roots.some((r) => inside(p, r)))) refuse(`--out ${given} is inside the scratch root, where the sweeper would remove it: use a folder outside it, or omit --out`);
  if (fs.existsSync(given) && fs.readdirSync(given).filter((n) => n !== MARKER_FILE).length) refuse(`${given} is not empty`);
}
const OUT = argv.includes('--out') ? path.resolve(opt('--out', '')) : createScratch('update-acceptance').dir;
const HOME = path.join(OUT, 'home');
for (const d of ['src', 'home', 'logs']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

// ------------------------------------------------------------------ isolation

const PORT = await freePort();
const MCP_PORT = await freePort();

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
for (const d of [env.XDG_CONFIG_HOME, env.GH_CONFIG_DIR, env.APPDATA].filter(Boolean)) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(env.GIT_CONFIG_GLOBAL, [
  '[user]', '\tname = update acceptance', '\temail = acceptance@example.com',
  '[core]', '\tautocrlf = false', '[init]', '\tdefaultBranch = main', '[advice]', '\tdetachedHead = false',
  '[commit]', '\tgpgsign = false', '[tag]', '\tgpgsign = false',
  // Only local repositories: no URL can reach a network.
  '[protocol]', '\tallow = never', '[protocol "file"]', '\tallow = always',
  '',
].join('\n'));

// ------------------------------------------------------------------ running things

let seq = 0;
const LOGS = path.join(OUT, 'logs');
// A command ends in seconds: past 3 minutes it is stalled, and the run says which one (a hung command held a CI job
// to its limit with no sign of where). DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS sets another limit, for the self-test.
const CMD_TIMEOUT_MS = Number(process.env.DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS) || 3 * 60 * 1000;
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
const lastJson = (text) => { const lines = String(text).trim().split('\n'); for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines.slice(i).join('\n')); } catch { /* keep looking */ } } return null; };
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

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
  const failed = !FAULTS && rows.find((r) => !r.ok);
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

console.log(`update-acceptance: ${OUT} (${FAULTS ? 'fault' : 'artifact'} rows)`);
await artifactRows(FAULTS);
// Self-test only (upgrade-txn.selftest.mjs): a command that never exits, so the stall is named.
if (process.env.DODD_UPDATE_ACCEPTANCE_FAULT === 'hang') sh(process.execPath, ['-e', "console.log('fixture: waiting'); setInterval(() => {}, 1000)"], { label: 'fault-hang', fileOutput: true });
if (ONLY_ROWS && !rows.length) refuse(`--rows ${[...ONLY_ROWS].join(',')} names no row`);
const passed = rows.filter((r) => r.ok).length;
fs.writeFileSync(path.join(OUT, 'report.json'), `${JSON.stringify({ mode: FAULTS ? 'faults' : 'artifacts', passed, failed: rows.length - passed, rows }, null, 2)}\n`);
console.log(`\n${passed}/${rows.length} rows passed.${argv.includes('--out') ? ` Report: ${path.join(OUT, 'report.json')}` : ' Use --out <new folder> to keep the report and the logs.'}`);
process.exit(passed === rows.length ? 0 : 1);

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
    // The log of injected failures is a log like the others: logs/faults.log.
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
