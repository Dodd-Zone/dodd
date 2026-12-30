#!/usr/bin/env node
// Check that a workspace and this core checkout are compatible and healthy.
// Read-only: it reports, and says what would fix each problem; it changes nothing.
// docs/maintenance.md, "Checking an install".
//
//   node ops/scripts/doctor.mjs [--ws <workspace>] [--port <n>] [--quick] [--fetch] [--json]
//
// --port <n> (else DODD_DASHBOARD_PORT) is the dashboard port to probe: an install
// started with `dodd start --port` is not on 38472. Its MCP server is probed on DODD_MCP_PORT,
// else on the port `dodd start --port` derives (the dashboard port + 2).
// The workspace is --ws, else DODD_HOME. --quick skips the slow
// checks (job definitions, lessons, the imports approval: a few seconds each).
// --fetch runs git fetch first, so "behind the remote" is current; without it the
// remote is as of the last fetch. --json prints the rows for other tools.
// A release artifact (dodd-release.json at the core's root) has no git: its Core rows
// check every file against that manifest instead (lib/doctor-artifact.mjs).
// --home <dir> reads Claude's user files from another folder (tests).
// --agy-home <dir> checks the Antigravity home used by a particular provider.
//
// Results: ok, info, warn (works, but should be fixed), fail (broken), skip (could
// not be checked here, such as no claude CLI). Exit 1 when anything failed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawn, spawnSync } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { commandHelp } from './lib/command-options.mjs';
import { compareVersions } from './lib/changelog.mjs';
import { satisfiesRange } from '../../packages/core-lib/src/version.mjs';
import { GIT_MAX_BUFFER, readStatus } from './lib/git-status.mjs';
import { configFileOf, stateDirOf } from './lib/legacy-names.mjs';
import { brokenMarkdownLinks } from './lib/markdown-link-check.mjs';
import { loadMigrations, makeContext, migrationStatus, missionFolders, yamlLib } from './lib/migrations.mjs';
import { capturePnpmAsync } from './lib/pnpm.mjs';
import { nodeFloor } from './lib/node-floor.mjs';
import { listSessionFolders } from '../../packages/lessons/src/session-roots.mjs';
import { projectKey } from '../../packages/lessons/src/memory.mjs';
import { pendingApprovals, readActivationState } from '../../packages/lessons/src/activation.mjs';
import { PAUSED_LINE, currentSetPreview, pendingGroups, readActivation, verifyOutputs } from '../../packages/activation/src/index.mjs';
import { checkClaudeAttach, checkStatusline, claudeJsonPathFor } from './claude-sync.mjs';
import { readAttachState } from './lib/attach.mjs';
import { readableByOthers, userFileTrouble } from './lib/user-file.mjs';
import { comparePlugin } from './lib/plugin-drift.mjs';
import { checkMcpHealth, isLocalDoddMcpUrl } from './lib/mcp-config.mjs';
import { isManagedMcpPort, mcpPortProblem, parseMcpPort, plannedMcpPort } from '../../packages/core-lib/src/mcp-ports.mjs';
import { takeMcpBridgeCredentials } from '../../packages/core-lib/src/mcp-bridge-env.mjs';
import { catalogProblems, loadCatalog, matchModel } from '../../packages/core-lib/src/models.mjs';
import { readQuotas } from '../../packages/core-lib/src/quotas.mjs';
import { recoveryStatus } from '../../packages/core-lib/src/state-backup.mjs';
import { STATUS_TEXT as PRIVATE_STATE_TEXT } from './state-backup.mjs';

/** MEMORY.md is loaded whole into every session: warn above this many chars. */
const MEMORY_BUDGET = 6000;
import { packRepos, releaseTagState, repoState, settingsProblem } from './lib/releases.mjs';
import { pendingNotice, pendingTransaction, stillRun } from './lib/update-transaction.mjs';
import { isStagingWorkspace, sqliteRowCount } from './lib/staging.mjs';
import { checkDashboard, checkSchedulerHealth, dashboardPort, selectedDashboardPort } from './lib/doctor-dashboard.mjs';
import { loadSqlite } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { listening } from './lib/action-runtime.mjs';
import { foreignLauncher, launcherSentence } from './lib/launch-strategy.mjs';
import { checkMcpBridge } from './lib/doctor-mcp-bridge.mjs';
import { inspectInstructionImports, instructionReferences } from './lib/instruction-imports.mjs';
import { CORE_RULES_FILE } from '../../packages/core-lib/src/core-rules.mjs';
import { loadedTwice, planCoreRules } from './lib/core-rules.mjs';
import { coreDist, strayManifest } from '../../packages/core-lib/src/core-dist.mjs';
import { artifactCoreRows } from './lib/doctor-artifact.mjs';
import { gcPlan, installPath, isJunction, linkTarget, liveLeases, readState, samePath as sameReal, versionDirName, versionInfo, versionsRoot } from './lib/versions.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** "artifact" (a release artifact, checked against its manifest) or "source" (a checkout, checked with git). */
const DIST = coreDist(CORE);
// Only the local bridge health probe needs credentials, not doctor's child commands.
const bridgeCredentials = takeMcpBridgeCredentials(process.env);
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(commandHelp('doctor')); process.exit(0); }
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const wsArg = opt('--ws') || process.env.DODD_HOME;
if (!wsArg) {
  console.error('doctor: pass --ws <workspace> (or set DODD_HOME)');
  process.exit(2);
}
const WS = path.resolve(wsArg);
const HOME = opt('--home') ? path.resolve(opt('--home')) : os.homedir();
if (flag('--agy-home') && !opt('--agy-home')) {
  console.error('doctor: --agy-home requires a directory');
  process.exit(2);
}
const AGY_HOME_OVERRIDE = opt('--agy-home') ?? (opt('--home') ? path.join(HOME, '.gemini') : undefined);
const CLAUDE_DIR = path.resolve((!opt('--home') && process.env.CLAUDE_CONFIG_DIR) || path.join(HOME, '.claude'));
const QUICK = flag('--quick');
// The core's own dependencies (yaml) may be missing or broken, for example after a
// folder move broke pnpm's links: report that and run the checks that need none.
let yaml = null;
let depsError = null;
try {
  yaml = yamlLib(CORE);
} catch (e) {
  depsError = e.message.split('\n')[0];
}
const NO_DEPS = 'needs the core dependencies (see Core)';

const rows = [];
let section = '';
const add = (result, check, detail = '') => rows.push({ section, check, result, detail });
const ok = (c, d) => add('ok', c, d);
const info = (c, d) => add('info', c, d);
const warn = (c, d) => add('warn', c, d);
const bad = (c, d) => add('fail', c, d);
const skip = (c, d) => add('skip', c, d);

const exists = (...p) => fs.existsSync(path.join(...p));
const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
};
const run = (cmd, args, opts = {}) => {
  // No argument list with the shell (Node 24+ deprecates it, DEP0190): the command is one string.
  const r = args.length ? spawnSync(cmd, args, { encoding: 'utf8', ...opts }) : spawnSync(cmd, { encoding: 'utf8', ...opts });
  return { status: r.error ? null : r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
const runAsync = (cmd, args, opts = {}) => new Promise((resolve) => {
  const child = args.length
    ? spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opts })
    : spawn(cmd, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  let out = '';
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (c) => { out += c; });
  child.stderr?.on('data', (c) => { out += c; });
  child.on('error', () => resolve({ status: null, out: out.trim() }));
  child.on('close', (code) => resolve({ status: code, out: out.trim() }));
});
const git = (...a) => {
  try {
    return execFileSync('git', a, { cwd: CORE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_MAX_BUFFER }).trim();
  } catch {
    return null;
  }
};
const lastLine = (s) => s.trim().split(/\r?\n/).filter(Boolean).pop() || '';
const samePath = (a, b) => !!a && !!b && path.resolve(a).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(b).replace(/[\\/]+$/, '').toLowerCase();
const nodeScript = (name, args) => run(process.execPath, [path.join(CORE, 'ops', 'scripts', name), ...args], { env: { ...process.env, DODD_HOME: WS } });

if (!exists(WS, 'content')) {
  console.error(`doctor: ${WS} has no content/ folder; is it a workspace?`);
  process.exit(2);
}

// ------------------------------------------------------------------ 1. tools
section = 'Tools';
{
  const [g, p, c] = await Promise.all([
    runAsync('git', ['--version']),
    capturePnpmAsync(['--version'], { cwd: CORE }),
    // One command string: on Windows claude may be a .cmd shim, which needs the shell.
    runAsync('claude --version', [], { shell: true }),
  ]);
  const floor = nodeFloor();
  ({ ok, warn, bad })[floor.level]('node', floor.text);
  // The scheduler lease needs built-in node:sqlite; without it the dashboard refuses to dispatch scheduled jobs.
  if (floor.level !== 'bad') {
    if (loadSqlite()) ok('node:sqlite', 'built in (scheduler lease)');
    else warn('node:sqlite', 'missing: the dashboard will not dispatch scheduled jobs; use Node 24 or newer (docs/jobs.md, "One scheduler per workspace")');
  }
  // A release artifact runs without git or pnpm; only updates and source checkouts need them.
  const needed = DIST === 'artifact' ? info : bad;
  const notNeeded = DIST === 'artifact' ? ' (a release artifact runs without it)' : '';
  (g.status === 0 ? ok : needed)('git', g.status === 0 ? g.out.replace(/^git version /, '') : `not found${notNeeded}`);
  if (p.status === 0 && /^\d+\./.test(lastLine(p.output))) ok('pnpm', lastLine(p.output));
  else needed('pnpm', `does not run (${lastLine(p.output) || 'no output'})${notNeeded}; docs/setup.md`);
  if (c.status === 0) ok('claude', lastLine(c.out));
  else skip('claude', 'the claude CLI is not on PATH here');
}

// ------------------------------------------------------------------ 2. core
section = 'Core';
const version = readJson(path.join(CORE, 'package.json'))?.version || '?';
// prod: the checkouts the dashboard runs; dev: a clone under <org>/dev/; staging: a copy from staging.mjs.
// In the versions layout the core runs from <org>/versions/<name>@<version>: its role and
// org come from the junction it stands behind (<org>/dodd-core), not from that folder.
const VINFO = versionInfo(CORE);
const CORE_PATH = installPath(CORE);
const ROLE = path.basename(path.dirname(CORE_PATH)).toLowerCase() === 'dev' ? 'dev' : WS && isStagingWorkspace(WS) ? 'staging' : 'prod';
const devInfo = (c, d) => (ROLE === 'prod' ? warn : info)(c, d);
{
  info('version', `${version} at ${CORE}${VINFO ? ` (behind ${VINFO.link})` : ''}`);
  const unfinished = WS ? pendingTransaction(WS) : null;
  if (unfinished) (stillRun(unfinished) ? info : bad)('update', pendingNotice(unfinished, WS));
  // A release artifact has no git: its manifest is checked instead (lib/doctor-artifact.mjs).
  if (DIST === 'artifact') for (const r of artifactCoreRows(CORE)) add(r.result, r.check, r.detail);
  else {
    if (strayManifest(CORE)) warn('release manifest', 'dodd-release.json in a git checkout is ignored (the core installs and runs from source); delete it');
    const branch = git('branch', '--show-current');
    if (VINFO) ok('branch', 'a release folder (detached at its tag): the versions layout');
    else (branch === 'main' ? ok : devInfo)('branch', branch === 'main' ? 'main' : `${branch || '(detached)'}: upgrade.mjs works on main only`);
    const { dirty, unread } = readStatus(CORE);
    if (unread) bad('checkout', `whether it has uncommitted changes is not known: git status failed (${unread})`);
    else if (dirty.length) devInfo('uncommitted changes', `${dirty.length} file(s): upgrade.mjs refuses until they are committed (on a branch) or reverted`);
    else ok('uncommitted changes', 'none');
    const remotes = (git('remote') || '').split('\n').filter(Boolean);
    if (!remotes.includes('origin')) {
      warn('remote', 'no "origin": releases arrive only as bundles (docs/shipping.md, "Connecting the remote")');
    } else {
      if (flag('--fetch') && git('fetch', '--quiet', '--tags', 'origin') === null) warn('fetch', 'git fetch origin failed; the numbers below are from the last fetch');
      const counts = git('rev-list', '--left-right', '--count', 'HEAD...origin/main');
      if (counts) {
        const [ahead, behind] = counts.split(/\s+/).map(Number);
        const when = flag('--fetch') ? '' : ' (as of the last fetch; --fetch to refresh)';
        if (ahead) devInfo('local commits', `${ahead} not on origin/main: push them as a branch and open a PR, or upgrade.mjs refuses`);
        (behind ? info : ok)('behind origin/main', `${behind} commit(s)${when}`);
      }
    }
    // Only tags on origin's main are releases (S-15); others are named, not offered.
    const { tags, rejected, unread: tagsUnread } = releaseTagState(CORE);
    if (tagsUnread) warn('release', 'git could not list the release tags, so whether a newer release is out is not known');
    if (rejected.length) warn('release tags', `${rejected.map((t) => `v${t.version}`).join(', ')} not on origin/main, ignored as releases`);
    const latest = tags[tags.length - 1];
    if (latest && version !== '?' && compareVersions(latest, version) > 0) warn('release', `${latest} is out (this is ${version}): node ops/scripts/upgrade.mjs --check`);
    else if (latest) ok('release', `${version} is the latest known release`);
    // Prod takes only releases (docs/shipping.md, "Dev, staging and prod"): the core the
    // dashboard runs from sits exactly on a tag, clean. A dev clone (<org>/dev/) is expected to be on a branch.
    const role = ROLE;
    if (role === 'prod' && latest) {
      const at = (git('describe', '--tags', '--exact-match', 'HEAD') || '').replace(/^v/, '');
      if (dirty === null) warn('pinned to a release', `not known: ${at ? `at v${at}, but ` : ''}git status failed (see checkout)`);
      else if (at && !dirty.length) ok('pinned to a release', `v${at}`);
      else warn('pinned to a release', `${at ? `v${at} with uncommitted changes` : `not at a release tag (${git('rev-parse', '--short', 'HEAD')})`}: prod takes only releases; change the core in <org>/dev/dodd-core (node ops/scripts/staging.mjs setup)`);
    } else if (role === 'dev') info('role', 'dev clone: work here on feature branches; prod is the dodd-core beside dev/');
  }
  if (depsError) bad('dependencies', `${depsError}: ${DIST === 'artifact' ? 'reinstall this release from its artifact' : 'run pnpm install --config.confirm-modules-purge=false in the core'}`);
  if (depsError) skip('native SQLite', NO_DEPS);
  else try {
    const Database = createRequire(path.join(CORE, 'packages', 'run-state', 'package.json'))('better-sqlite3');
    new Database(':memory:').close();
    ok('native SQLite', 'better-sqlite3 loads');
  } catch (e) {
    bad('native SQLite', `${e.message.split('\n')[0]}: run node ops/scripts/ensure-native.mjs in the core (dodd start runs it too)`);
  }
}

// ------------------------------------------------------------------ 2b. versions layout
// Each release in its own folder behind a junction (ops/scripts/versions.mjs). Info only
// while a prod install still uses single checkouts.
section = 'Versions';
if (VINFO) {
  const state = readState(VINFO.root) || { repos: {} };
  for (const [name, r] of Object.entries(state.repos)) {
    const want = path.join(VINFO.root, versionDirName(name, r.current));
    if (!isJunction(r.link)) bad(`${name} link`, `${r.link} is not a junction: versions.mjs status`);
    else if (!sameReal(linkTarget(r.link), want)) warn(`${name} link`, `${r.link} -> ${linkTarget(r.link) ?? 'nothing'}, but state.json says ${r.current}: versions.mjs status`);
    else ok(`${name} link`, `${r.link} -> ${versionDirName(name, r.current)}${r.previous ? ` (previous ${r.previous} kept for versions.mjs rollback)` : ''}`);
  }
  const leases = liveLeases(VINFO.root);
  const plan = gcPlan(VINFO.root);
  info('release folders', `${plan.keep.length} kept (${plan.keep.map((k) => `${path.basename(k.dir)}: ${k.why.split(' (')[0]}`).join('; ')})${plan.remove.length ? `; ${plan.remove.length} unused, removed at the next update or by versions.mjs gc --yes` : ''}`);
  info('Dodd MCP servers', leases.length ? `${leases.length} running, from ${[...new Set(leases.map((l) => path.basename(l.dir)))].join(', ')}` : 'none recorded');
} else if (ROLE === 'prod' && DIST !== 'artifact' && fs.existsSync(path.join(path.dirname(CORE_PATH), 'dodd-core'))) {
  info('layout', `single checkouts: an update needs every Claude session's Dodd MCP server stopped. node ops/scripts/versions.mjs adopt --ws <workspace> shows how to move into the versions layout (${versionsRoot(path.dirname(CORE_PATH))})`);
}

// ------------------------------------------------------------------ 3. workspace config
section = 'Config';
const cfgFile = configFileOf(WS);
if (exists(WS, '.jarvis') && !exists(WS, '.dodd')) {
  bad('state folder', '.jarvis is ignored. Migrate before starting Dodd (docs/shipping.md, "Workspaces from before 0.60")');
}
let cfg = null;
{
  if (!fs.existsSync(cfgFile)) {
    if (exists(WS, 'jarvis.config.yaml')) bad('file name', 'jarvis.config.yaml is ignored. Migrate before starting Dodd (docs/shipping.md, "Workspaces from before 0.60")');
    else bad(path.basename(cfgFile), 'missing: copy templates/workspace/dodd.config.yaml');
  } else {
    const doc = yaml?.parseDocument(read(cfgFile));
    if (!doc) skip('YAML', NO_DEPS);
    else if (doc.errors.length) bad('YAML', `${doc.errors[0].message.split('\n')[0]}: every Claude job is off until it parses`);
    else if (settingsProblem(doc.toJS())) bad('YAML', `${settingsProblem(doc.toJS())}: every Claude job is off until it is right`);
    else {
      cfg = doc.toJS() || {};
      ok('YAML', path.basename(cfgFile));
    }
    if (/\t/.test(read(cfgFile))) bad('tabs', 'tab characters: YAML needs spaces');
  }
  if (cfg) {
    if ('org' in cfg) bad('org:', 'the retired org: key rejects the whole file: move the owner to modules.github.config.owner');
    // Settings for support the core no longer ships (TeamCity, the Exchange): nothing reads them, and the
    // file still loads. A note, never an error.
    const ignored = [['modules', 'teamcity-ci'], ['modules', 'exchange'], ['jobs', 'ci-sync'], ['jobs', 'exchange-fetch']]
      .filter(([top, key]) => cfg[top] && typeof cfg[top] === 'object' && key in cfg[top])
      .map(([top, key]) => `${top}.${key}`);
    if (ignored.length) info('ignored settings', `${ignored.join(', ')}: read by nothing (the core no longer ships that support); safe to delete`);
    if (cfg.instance) info('instance', `${cfg.instance.name || '?'} (${cfg.instance.kind || 'no kind'})`);
    else info('instance', 'not set (optional: instance: { name, kind } names this install)');
    for (const r of cfg.moduleRoots || []) {
      const abs = path.resolve(WS, r);
      (fs.existsSync(abs) ? ok : bad)(`moduleRoots ${r}`, fs.existsSync(abs) ? abs : `${abs} does not exist: its modules and jobs are missing`);
    }
  }
  if (QUICK) skip('job definitions', '--quick');
  else if (depsError) skip('job definitions', NO_DEPS);
  else {
    // The package's validate script, run directly: a release artifact has no pnpm. (This called an
    // unimported capturePnpm before, so every full run crashed.)
    const r = run(process.execPath, ['--import', 'tsx', 'src/validate-cli.ts'], { cwd: path.join(CORE, 'packages', 'job-config'), env: { ...process.env, DODD_HOME: WS } });
    const v = { status: r.status, output: r.out };
    // validate prints "warning: ..." for what is no config error: "[job] ..." for a job that is on but can't be
    // scheduled, "lessons.notFailures ..." for a broken entry of it, else a packOverrides entry whose pack is gone.
    const lines = v.output.split(/\r?\n/);
    const warnings = lines.filter((l) => l.startsWith('warning: ')).map((l) => l.slice('warning: '.length));
    if (v.status === 0) ok('job definitions', lastLine(v.output));
    else {
      const errs = lines.filter((l) => !l.startsWith('warning: ') && /invalid|error|needs core|does not/i.test(l)).slice(0, 3);
      bad('job definitions', `${errs.join(' | ') || lastLine(v.output)} (in packages/job-config: node --import tsx src/validate-cli.ts)`);
    }
    for (const w of warnings) warn(w.startsWith('[') ? 'job schedule' : w.startsWith('lessons.') ? 'lessons.notFailures' : 'pack override', w);
  }
}

// ------------------------------------------------------------------ 4. workspace files
section = 'Workspace';
{
  for (const f of ['CLAUDE.md', path.join('.claude', 'settings.json'), process.platform === 'win32' ? 'start.bat' : 'start.sh']) {
    (exists(WS, f) ? ok : warn)(f.split(path.sep).join('/'), exists(WS, f) ? 'present' : 'missing (templates/workspace has one)');
  }
  // `dodd start` refuses such a launcher, unless a pack's adapter starts this workspace.
  if (cfg && cfg.launch === undefined && cfg.instance?.staging !== true && !isStagingWorkspace(WS)) {
    try {
      const launcher = foreignLauncher(WS);
      if (launcher) bad('launchers', launcherSentence(launcher));
    } catch { bad('launchers', `not compared: ${path.join(CORE, 'templates', 'workspace')} is not complete, so this Dodd is damaged; install it again`); }
  }
  try {
    const { state, own, newer, cut } = planCoreRules(WS, CORE, { home: HOME });
    const twice = loadedTwice(WS, CORE, { home: HOME });
    const fix = 'node ops/scripts/migrate.mjs --apply';
    if (twice) warn("Dodd's rules", twice);
    else if (state === 'current') ok("Dodd's rules", `${CORE_RULES_FILE} is this core's`);
    else if (cut) info("Dodd's rules", own ? `left as they are: ${own}` : `${CORE_RULES_FILE} holds only its first line, so Dodd writes no rules into it. To have them back, delete the file, then ${fix}`);
    else if (state === 'edited') warn("Dodd's rules", `${CORE_RULES_FILE} was edited, or has a merge conflict in it, and gets no updates: move your changes to CLAUDE.md, delete the file, then ${fix}`);
    else if (newer) warn("Dodd's rules", `${newer}: update this Dodd. If the file is wrong, or you want this Dodd's rules, delete it, then ${fix}`);
    else if (own) info("Dodd's rules", `left as they are: ${own}`);
    else warn("Dodd's rules", `${CORE_RULES_FILE} ${state === 'stale' ? 'has other rules than this Dodd' : state === 'foreign' ? "is not Dodd's" : 'is missing'}: ${fix}`);
  } catch (e) { bad("Dodd's rules", `not compared: ${e.message}`); }
  const claudeMd = read(path.join(WS, 'CLAUDE.md'));
  if (claudeMd !== null) {
    const imports = instructionReferences(claudeMd).filter((r) => r.kind === 'import').map((r) => r.target);
    if (!imports.length) ok('CLAUDE.md imports', 'none');
    else if (QUICK) skip('imports approved', '--quick');
    else {
      const r = nodeScript('lessons.mjs', ['imports', '--ws', WS]);
      if (r.status === 0 && /^ok/m.test(r.out)) ok('imports approved', lastLine(r.out));
      else if (/NOT approved/.test(r.out)) bad('imports approved', 'NOT approved: start claude in the workspace once and accept the external-imports prompt; after a No it does not come again: turn on "External CLAUDE.md includes" in /config, then start a new session');
      else warn('imports approved', lastLine(r.out) || `lessons.mjs imports exited ${r.status}`);
    }
  }
  const instructions = inspectInstructionImports(WS, { home: HOME });
  for (const root of instructions.roots) {
    const label = `${root.host} imports (${path.relative(WS, root.file)})`;
    const problems = instructions.issues.filter((issue) => issue.root === root.file);
    if (!problems.length) ok(label, `${instructions.files.filter((file) => file.roots.includes(root.file)).length} instruction file(s) resolve`);
    for (const issue of problems) {
      const source = issue.from ? `${path.relative(WS, issue.from)}:${issue.line} -> ` : '';
      bad(label, `${source}${issue.file}: ${issue.message}`);
    }
  }
  const settings = readJson(path.join(WS, '.claude', 'settings.json'));
  if (settings) {
    for (const [name, m] of Object.entries(settings.extraKnownMarketplaces || {})) {
      const p = m?.source?.path;
      if (!p) continue;
      if (!path.isAbsolute(p)) bad(`marketplace ${name}`, `${p} is relative: use the absolute path`);
      else (fs.existsSync(p) ? ok : bad)(`marketplace ${name}`, fs.existsSync(p) ? p : `${p} does not exist on this PC`);
    }
    const plugins = settings.enabledPlugins || {};
    if (plugins['dodd@dodd']) info('dodd plugin setting', 'enabled in .claude/settings.json');
    else if (plugins['jarvis@jarvis']) warn('dodd plugin setting', 'enabled under the old name jarvis@jarvis (a workspace from before 0.60.0: docs/shipping.md, "Workspaces from before 0.60")');
  }
  if (exists(WS, '.git')) {
    const ignored = (p) => run('git', ['-C', WS, 'check-ignore', '-q', p]).status === 0;
    const privatePaths = ['.env', '.dodd/x', '.dodd/machine.yaml'];
    if (exists(WS, '.jarvis')) privatePaths.push('.jarvis/x');
    const notIgnored = privatePaths.filter((p) => !ignored(p));
    (notIgnored.length ? bad : ok)('.gitignore', notIgnored.length ? `not ignored: ${notIgnored.join(', ')} (secrets and machine state would be committed)` : `.env and .dodd/ are ignored`);
  }
  {
    const recovery = recoveryStatus(stateDirOf(WS), { countRows: sqliteRowCount(CORE) ?? undefined });
    ({ absent: info, present: ok, 'restore-incomplete': warn })[recovery.state]('private state', PRIVATE_STATE_TEXT[recovery.state]);
  }
}

// ------------------------------------------------------------------ 4b. project knowledge
section = 'Project knowledge';
const projectDir = path.join(WS, 'content', 'projects');
let hasProjectDocuments = false;
if (fs.existsSync(projectDir)) {
  try { hasProjectDocuments = fs.readdirSync(projectDir, { withFileTypes: true }).some((entry) => entry.isDirectory() && exists(projectDir, entry.name, 'project.yaml')); }
  catch { hasProjectDocuments = true; } // Let the registry validator diagnose an unreadable directory.
}
if (!exists(WS, 'project-context.yaml') && !exists(WS, '.dodd', 'machine.yaml') && !hasProjectDocuments) info('project registries', 'optional, not configured');
else {
  const script = path.join(CORE, 'packages', 'project-context', 'src', 'validate.ts');
  const result = run(process.execPath, ['--import', 'tsx', script, '--ws', WS], { cwd: path.join(CORE, 'packages', 'project-context'), timeout: 15000 });
  if (result.status === 0) {
    ok('project registries', 'configured project and machine registries are valid (metadata only)');
    // Top-level keys of .dodd/machine.yaml this core does not know are ignored and kept; say so, by name only.
    let unknown = [];
    // run() merges stdout and stderr, so take the counts line (the JSON object), not the whole output.
    try { unknown = JSON.parse(result.out.split('\n').find((line) => line.startsWith('{')) || '{}').machineUnknownKeys ?? []; } catch { /* the counts line is optional */ }
    if (Array.isArray(unknown) && unknown.length) warn('machine registry keys', `.dodd/machine.yaml has top-level keys this core does not know: ${unknown.join(', ')} (ignored and kept; a newer or older core, or a pack, wrote them)`);
  }
  else bad('project registries', 'invalid or unreadable; run the project-context validate command for a bounded diagnostic');
}

/** Markdown files under `dir` whose first line is `---<language>` with a language Dodd does not parse. */
function oddFrontmatterFiles(dir) {
  const allowed = new Set(['', 'yaml', 'yml', 'json']);
  const out = [];
  const buf = Buffer.alloc(128);
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile() && /\.md$/i.test(e.name)) {
        let head;
        try {
          const fd = fs.openSync(f, 'r');
          try {
            head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0));
          } finally {
            fs.closeSync(fd);
          }
        } catch {
          continue;
        }
        if (head.charCodeAt(0) === 0xfeff) head = head.slice(1);
        if (!head.startsWith('---') || head.charAt(3) === '-') continue;
        const eol = head.search(/\r?\n/);
        const language = (eol === -1 ? head.slice(3) : head.slice(3, eol)).trim().toLowerCase();
        if (!allowed.has(language)) out.push({ rel: path.relative(dir, f).split(path.sep).join('/'), language });
      }
    }
  };
  walk(dir);
  return out;
}

// ------------------------------------------------------------------ 5. content layout
section = 'Content';
{
  const OLD = ['missions', 'vault', 'intel', 'labs', 'inbox', 'projects', 'sessions', 'content/sessions', 'content/missions/active', 'content/missions/draft',
    'content/missions/on-hold', 'content/missions/complete', 'scheduled_runs', 'ops/schedules', 'ops/cache', 'apps', 'packages', 'services', 'packs', 'node_modules',
    '.claude/agents'];
  const old = OLD.filter((p) => exists(WS, p));
  if (old.length) warn('old layout', `${old.join(', ')}: docs/maintenance.md, "Old workspace layouts"`);
  else ok('old layout', 'none');
  const SCANNED = ['missions', 'vault', 'inbox', 'tasks', 'projects', 'ops-runs'];
  // Dot folders (.trash: deleted tasks and notes) are not content.
  const other = fs.readdirSync(path.join(WS, 'content'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SCANNED.includes(e.name)).map((e) => e.name);
  if (other.length) info('not in the Library', `content/${other.join(', content/')}: the Library does not read these`);
  const cy = read(path.join(WS, 'content.yaml'));
  let statuses = ['active', 'draft', 'on-hold', 'complete'];
  if (cy && !yaml) skip('content.yaml', NO_DEPS);
  else if (cy) {
    const c = yaml.parseDocument(cy);
    if (c.errors.length) bad('content.yaml', `${c.errors[0].message.split('\n')[0]}: the Library falls back to its defaults`);
    else if (Array.isArray(c.toJS()?.statuses)) statuses = c.toJS().statuses;
  }
  const missions = missionFolders(WS);
  const noReadme = [];
  const badStatus = [];
  const noLog = [];
  const checkReadme = (home, name) => {
    const readme = read(path.join(WS, 'content', ...home.split('/'), 'README.md'));
    if (readme === null) return noReadme.push(name);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readme);
    const s = fm && /^status:\s*['"]?([\w-]+)/m.exec(fm[1]);
    if (!s || !statuses.includes(s[1])) badStatus.push(`${name}${s ? ` (${s[1]})` : ''}`);
  };
  for (const m of missions) {
    if (['active', 'draft', 'on-hold', 'complete'].includes(m)) continue; // reported as an old layout
    checkReadme(`missions/${m}`, m);
  }
  for (const s of listSessionFolders(path.join(WS, 'content'))) {
    const files = fs.readdirSync(s.abs);
    if (!files.some((f) => f === 'summary.md' || f === 'report.md' || /^handoff.*\.md$/.test(f))) noLog.push(s.rel.replace(/^missions\//, ''));
  }
  const list = (a) => `${a.slice(0, 3).join(', ')}${a.length > 3 ? `, and ${a.length - 3} more` : ''}`;
  ok('missions', `${missions.length}`);
  if (noReadme.length) warn('missions without README.md', list(noReadme));
  if (badStatus.length) warn('missions without a valid status', `${list(badStatus)} (valid: ${statuses.join(', ')})`);
  if (noLog.length) warn('sessions without a log', `${list(noLog)}: only summary.md makes a session show in the Library`);
  // Task settings (projects, statuses, priorities; docs/tasks-and-mcp.md). The
  // dashboard ignores a file it cannot use, so say why here too.
  const ts = read(path.join(WS, 'content', 'tasks', 'settings.yaml'));
  if (ts && !yaml) skip('task settings', NO_DEPS);
  else if (ts) {
    const d = yaml.parseDocument(ts);
    const s = d.errors.length ? null : d.toJS() || {};
    const problems = [];
    if (!s) problems.push(d.errors[0].message.split('\n')[0]);
    else {
      const cats = (s.statuses || []).map((x) => x?.category);
      if (s.statuses && !cats.includes('open')) problems.push('no status in the open category');
      if (s.statuses && !cats.includes('closed')) problems.push('no status in the closed category');
      const badKeys = (s.projects || []).filter((p) => !/^[A-Z][A-Z0-9]{1,9}$/.test(String(p?.key ?? ''))).map((p) => String(p?.key ?? '(none)'));
      if (badKeys.length) problems.push(`project keys ${badKeys.join(', ')} are not 2-10 capitals or digits`);
    }
    if (problems.length) bad('task settings', `content/tasks/settings.yaml: ${problems.join('; ')}: the Tasks page uses the built-in settings`);
    else ok('task settings', `${(s.projects || []).length} projects, ${(s.statuses || []).length || 'built-in'} statuses`);
  }
  const inbox = path.join(WS, 'content', 'inbox');
  if (fs.existsSync(inbox)) {
    const odd = fs.readdirSync(inbox, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.md') && !e.name.startsWith('.')).map((e) => e.name);
    if (odd.length) warn('inbox', `not Markdown: ${list(odd)} (move to a mission's evidence/)`);
  }
  // Frontmatter in a language other than YAML or JSON (---js, ---javascript, ---coffee, ...).
  // Since S-01 the dashboard and the tools refuse such files instead of running them, so this
  // makes them visible. Same rule as declaredLanguage() in apps/control-plane/lib/frontmatter.mjs.
  const odd = oddFrontmatterFiles(path.join(WS, 'content'));
  if (odd.length) warn('frontmatter language', `${odd.length} file(s) declare a frontmatter language other than YAML or JSON and are refused by the dashboard: ${list(odd.map((o) => `${o.rel} (---${o.language})`))}`);
  // The same count as Knowledge > Health; a warning only, never a failed install.
  try {
    const { broken, unread } = brokenMarkdownLinks(WS);
    const left = unread.length ? `; ${unread.length} file(s) or folder(s) not checked` : '';
    if (broken.length) warn('links between files', `${broken.length} broken link(s) between Markdown files (Knowledge > Health lists them)${left}`);
    else if (left) warn('links between files', `no broken link found${left}`);
    else ok('links between files', 'every link between Markdown files resolves');
  } catch (e) {
    skip('links between files', `not checked: ${e.message.split('\n')[0]}`);
  }
}

// ------------------------------------------------------------------ 6. Claude Code
section = 'Claude Code';
{
  const cjPath = claudeJsonPathFor({ claudeDir: CLAUDE_DIR, home: HOME, env: opt('--home') ? {} : process.env });
  const cj = readJson(cjPath);
  // A file that is there and can't be read gets no command that would write it.
  const cjTrouble = userFileTrouble(cjPath);
  if (cjTrouble) warn('MCP server', cjTrouble);
  else if (!cj) skip('MCP server', `no ${cjPath}`);
  else {
    const projects = Object.entries(cj.projects || {}).filter(([p]) => samePath(p, WS)).map(([, v]) => v.mcpServers || {});
    const servers = [cj.mcpServers || {}, ...projects];
    const dodd = servers.find((s) => s.dodd)?.dodd;
    const jarvis = servers.find((s) => s.jarvis)?.jarvis;
    const mcpFix = `node ${path.join(CORE_PATH, 'ops', 'scripts', 'claude-sync.mjs')} --only mcp --yes`;
    const homeOf = (s) => s?.env?.DODD_HOME;
    if (dodd) {
      if (isLocalDoddMcpUrl(dodd.url)) ok('MCP server', `dodd HTTP (${dodd.url})`);
      else if (homeOf(dodd) || dodd.command) {
        if (samePath(homeOf(dodd), WS) || ROLE !== 'prod') warn('MCP server', `dodd still uses per-session stdio; migrate to the shared HTTP server: ${mcpFix}`);
        else bad('MCP server', `dodd stdio points at ${homeOf(dodd) || 'no DODD_HOME'}, not ${WS}: ${mcpFix}`);
      } else warn('MCP server', `dodd is registered without a loopback Dodd MCP URL: ${mcpFix}`);
    } else if (jarvis) warn('MCP server', 'registered as jarvis, the name before 0.2.0 (a workspace from before 0.60.0: docs/shipping.md, "Workspaces from before 0.60")');
    else warn('MCP server', `dodd is not registered: no dodd_brief or task tools (${mcpFix})`);
  }
  const settingsPath = path.join(CLAUDE_DIR, 'settings.json');
  // These files can hold access data.
  for (const file of [cjPath, settingsPath, path.join(HOME, '.codex', 'config.toml'), path.join(HOME, '.codex', 'hooks.json')]) {
    if (readableByOthers(file)) warn('file rights', `others on this computer can read ${file}: chmod 600 "${file}"`);
  }
  const us = readJson(settingsPath);
  const usTrouble = userFileTrouble(settingsPath);
  if (usTrouble) warn('user settings', usTrouble);
  const afterRepair = `repair ${settingsPath} first`;
  const pluginId = 'dodd@dodd';
  const wsPlugins = readJson(path.join(WS, '.claude', 'settings.json'))?.enabledPlugins;
  const localPlugins = readJson(path.join(WS, '.claude', 'settings.local.json'))?.enabledPlugins;
  const enabled = localPlugins?.[pluginId] ?? wsPlugins?.[pluginId] ?? us?.enabledPlugins?.[pluginId];
  const registry = path.join(CLAUDE_DIR, 'plugins', 'installed_plugins.json');
  const entries = readJson(registry)?.plugins?.[pluginId];
  const scoped = Array.isArray(entries) ? entries.filter((entry) => entry?.scope === 'user'
    || (['project', 'local'].includes(entry?.scope) && typeof entry.projectPath === 'string' && sameReal(entry.projectPath, WS))) : [];
  const installed = scoped.find((entry) => typeof entry.installPath === 'string' && path.isAbsolute(entry.installPath)
    && readJson(path.join(entry.installPath, '.claude-plugin', 'plugin.json'))?.name === 'dodd');
  const enablement = enabled ? 'enabled for this workspace' : 'not enabled for this workspace';
  if (installed) {
    (enabled ? ok : info)('dodd plugin installation', `installed (${installed.scope} scope), ${enablement}${enabled ? '' : ': enable dodd@dodd in Claude Code for this workspace'}`);
  } else {
    const install = `register the marketplace if needed (claude plugin marketplace add "${CORE_PATH}"), then run claude plugin install dodd@dodd`;
    const observed = scoped.length ? 'no usable plugin cache for this workspace' : 'no installation registered for this workspace';
    (enabled ? warn : info)('dodd plugin installation', `${observed} in ${registry}; ${enablement}: ${usTrouble ? afterRepair : install}`);
  }
  // Up to 0.66 the skills for developing Dodd came with the dodd plugin: a maintainer's workspace is told where they are now.
  const devId = 'dodd-maintainer@dodd';
  if (cfg?.jobs?.['council-queue-reporter']?.enabled === true && !(localPlugins?.[devId] ?? wsPlugins?.[devId] ?? us?.enabledPlugins?.[devId]))
    info('dodd-maintainer plugin', `not enabled for this workspace, which runs council-queue-reporter: the skills ship, branch-protection-audit and gha-quoting-audit are in it (in the workspace: claude plugin install ${devId} --scope project)`);
  // Claude Code reads skills, agents and the hook list from its cached copy: a core upgrade changes those only after
  // `claude plugin update`. The hook code runs from the core (plugins/dodd/run-hook.mjs). From a marketplace that is a local
  // folder it reads the plugin in place, and the copy is only a record (code.claude.com/docs/en/plugins/loading.md,
  // "In-place and copied plugins"). Which version began that is not documented: `claude plugin list` shows it.
  const market = readJson(path.join(CLAUDE_DIR, 'plugins', 'known_marketplaces.json'))?.dodd?.source;
  const inPlace = market?.source === 'directory' && typeof market.path === 'string' && [CORE, CORE_PATH].some((dir) => sameReal(market.path, dir));
  for (const entry of scoped) {
    if (typeof entry.installPath !== 'string' || !path.isAbsolute(entry.installPath)
      || readJson(path.join(entry.installPath, '.claude-plugin', 'plugin.json'))?.name !== 'dodd') continue;
    const cmp = comparePlugin({ corePluginDir: path.join(CORE, 'plugins', 'dodd'), installPath: entry.installPath, registeredVersion: entry.version });
    // Entries that share one copy get one line when there is nothing to do for either; an update is asked for per scope.
    const same = ['unknown', 'current'].includes(cmp.state) ? scoped.filter((other) => other.installPath === entry.installPath && other.version === entry.version) : [entry];
    if (same[0] !== entry) continue;
    const where = `${same.map(({ scope }) => scope).join(' and ')} scope`;
    if (cmp.state === 'unknown') { skip('dodd plugin version', `${where}: cannot compare (the core's version is ${cmp.core ?? 'unreadable'}, the installed copy's is ${cmp.installed ?? 'unreadable'})`); continue; }
    // Shell-neutral: an env prefix would be bash-only, so a non-default config dir is named, not inlined.
    const home = samePath(CLAUDE_DIR, path.join(HOME, '.claude')) ? '' : ` with CLAUDE_CONFIG_DIR set to ${CLAUDE_DIR}`;
    // In another folder the command can update another project's entry instead, and still says that it worked.
    const folder = entry.scope === 'user' ? '' : `, run from this project's folder (${entry.projectPath})`;
    const update = usTrouble ? afterRepair : `claude plugin update dodd@dodd --scope ${entry.scope}${home}${folder}`;
    // Only a note: a new session reads this core's plugin and leaves the record as it was, so a warning would stay for good.
    if (inPlace && cmp.state !== 'current') info('dodd plugin version', `${where}: the recorded copy (${cmp.installed}) differs from this core's plugin (${cmp.core}), but Claude Code reads the plugin from this core's folder: start a new session or /reload-plugins. Only if claude plugin list shows no "Read from" line for dodd@dodd (an older Claude Code): ${update}, then restart the session`);
    else if (cmp.state === 'stale') devInfo('dodd plugin version', `${where}: installed ${cmp.installed}, this core ships ${cmp.core} (older or newer, the copy is not this core's); changed skills, agents and hook registrations reach Claude Code only with the plugin update: ${update}, then restart the session`);
    else if (cmp.state === 'drifted') devInfo('dodd plugin version', `${where}: installed ${cmp.installed} matches the core's version but its hooks differ (the plugin changed without a version bump, or the cached copy is out of date): ${update}, then restart the session`);
    else ok('dodd plugin version', `${where}: ${cmp.installed}, hooks match this core`);
  }
  if (us?.enabledPlugins?.['dodd@dodd']) {
    const h = us.env?.DODD_HOME;
    (samePath(h, WS) ? info : ROLE === 'prod' ? warn : info)('plugin outside the workspace', samePath(h, WS) ? `dodd@dodd and DODD_HOME configured in ${settingsPath}` : `DODD_HOME in ${settingsPath} is ${h || 'unset'}: lessons in other repos read another workspace`);
  } else if (!usTrouble) info('plugin outside the workspace', 'not enabled user-wide (optional, docs/lessons.md)');
  // Attach (docs/attach.md): optional; once a config dir is attached, its block, managed
  // settings keys and skill links are checked against what claude-sync --attach writes.
  {
    const fix = `node "${path.join(CORE_PATH, 'ops', 'scripts', 'claude-sync.mjs')}" --attach --ws "${WS}" --claude-config-dir "${CLAUDE_DIR}"`;
    const other = readAttachState(CLAUDE_DIR)?.workspace;
    const trouble = usTrouble || cjTrouble || userFileTrouble(path.join(CLAUDE_DIR, 'CLAUDE.md'), { json: false });
    if (trouble) warn('attach', trouble);
    else if (other && !samePath(other, WS)) (ROLE === 'prod' ? warn : info)('attach', `${CLAUDE_DIR} is attached to another workspace (${other})`);
    else {
      const at = checkClaudeAttach({ claudeDir: CLAUDE_DIR, ws: WS, userHome: HOME, fix });
      if (!at.attached) info('attach', `${CLAUDE_DIR} is not attached (optional: every session outside the workspace gets its everywhere text, plugins and skills): ${fix}`);
      else if (at.result.state === 'ok') ok('attach', `${at.result.detail}${at.result.notes?.length ? `; ${at.result.notes.join('; ')}` : ''}`);
      else (ROLE === 'prod' ? warn : info)('attach', at.result.detail);
    }
  }
  // The Dodd band and the dodd:status skill ship in the dodd plugin (core 0.19.0). The standalone
  // dash mode plugin they replace would draw a second band above the prompt.
  if (us?.enabledPlugins?.['dodd-dash-mode@dodd-mods']) {
    warn('standalone dash mode plugin', 'dodd-dash-mode@dodd-mods is still enabled: the dodd plugin now draws the band, so there are two (claude plugin uninstall dodd-dash-mode@dodd-mods, then claude plugin marketplace remove dodd-mods)');
  }
  // The presence feed (docs/tasks-and-mcp.md, "Who is working now"): the dodd plugin's
  // lessons-hook writes <state>/presence/<session>.json on every session start, prompt and
  // tool call. A recent file proves the hook runs. Read-only (readers prune stale files,
  // doctor never does), only the small JSON files, never a failure: a new install has none.
  {
    const pluginOn = !!enabled;
    const hint = 'the dodd plugin hook may not be running: update the dodd plugin or check DODD_PRESENCE in the Claude environment';
    const ago = (ms) => (ms < 3_600_000 ? `${Math.max(0, Math.round(ms / 60_000))} min` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} d`);
    const dir = path.join(stateDirOf(WS), 'presence');
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      /* no folder yet */
    }
    const now = Date.now();
    const recs = [];
    let unreadable = 0;
    for (const n of names) {
      const r = readJson(path.join(dir, n));
      const seen = Date.parse(r?.lastSeen ?? '');
      if (!Number.isFinite(seen)) unreadable++;
      else recs.push({ age: now - seen, harness: typeof r.harness === 'string' ? r.harness : 'unknown' });
    }
    recs.sort((a, b) => a.age - b.age);
    const fresh = recs.filter((r) => r.age < 86_400_000);
    const skipped = unreadable ? `; ${unreadable} unreadable file(s) skipped` : '';
    if (process.env.DODD_PRESENCE === '0') info('presence', `off: DODD_PRESENCE=0 in this environment${names.length ? ` (${names.length} file(s) in ${dir})` : ''}`);
    else if (fresh.length) ok('presence', `${fresh.length} session(s) seen in the last day, newest ${ago(fresh[0].age)} ago (${fresh[0].harness})${skipped}`);
    else if (recs.length) warn('presence', `no session seen in the last day (newest ${ago(recs[0].age)} ago)${skipped}: ${hint}`);
    else if (pluginOn) warn('presence', `${names.length ? `no readable file in ${dir}${skipped}` : `no session recorded in ${dir}`}: ${hint}`);
    else info('presence', `no session recorded: the dodd plugin is not enabled${skipped}`);
  }
  const quotas = readQuotas({ dirs: { claude: CLAUDE_DIR, codex: path.join(HOME, '.codex'), antigravity: path.join(HOME, '.gemini', 'antigravity') } });
  {
    const sl = checkStatusline({ claudeDir: CLAUDE_DIR, coreDir: CORE_PATH });
    const fix = `node "${path.join(CORE_PATH, 'ops', 'scripts', 'claude-sync.mjs')}" --only statusline${opt('--home') ? ` --claude-dir "${CLAUDE_DIR}"` : ''}`;
    if (usTrouble) warn('statusline quota writer', usTrouble);
    else if (sl.configured) ok('statusline quota writer', `configured in ${sl.settingsPath}`);
    else warn('statusline quota writer', `not configured in ${sl.settingsPath}: ${fix}`);
    const FRESH_MS = 15 * 60_000;
    const fmtAge = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);
    const reading = quotas['claude-code'];
    const observed = Object.values(reading?.windows ?? {}).some(Boolean);
    const age = reading?.updatedAt ? Math.max(0, Date.now() - Date.parse(reading.updatedAt)) : null;
    const refresh = 'complete a turn in interactive terminal Claude Code on a plan that provides quota data; Desktop Code may leave this empty';
    if (!observed || age === null) {
      (sl.configured ? info : warn)('quota telemetry', `no 5-hour or 7-day quota data observed in ${sl.rateLimitsFile}: ${usTrouble ? afterRepair : sl.configured ? refresh : fix}`);
    } else if (age > FRESH_MS) {
      warn('quota telemetry', `last quota data observed ${fmtAge(age)} ago: ${usTrouble ? afterRepair : sl.configured ? refresh : fix}`);
    } else {
      ok('quota telemetry', `quota data observed ${fmtAge(age)} ago in ${sl.rateLimitsFile}`);
    }
  }
  {
    const catalog = loadCatalog(WS);
    const seenUnknown = new Map();
    for (const [h, r] of Object.entries(quotas)) {
      if (r?.model && !matchModel(h, r.model, catalog)) seenUnknown.set(`${h}:${r.model}`, { harness: h, model: r.model });
    }
    const advDir = path.join(stateDirOf(WS), 'advisor');
    try {
      const weekAgo = Date.now() - 7 * 86_400_000;
      for (const n of fs.readdirSync(advDir).filter((x) => x.endsWith('.json')).slice(0, 50)) {
        const st = readJson(path.join(advDir, n));
        const u = st?.unknownModel;
        if (u?.model && u?.harness && Date.parse(u.at ?? '') >= weekAgo && !matchModel(u.harness, u.model, catalog)) {
          seenUnknown.set(`${u.harness}:${u.model}`, u);
        }
      }
    } catch {
      /* no advisor state yet */
    }
    const badPatterns = catalogProblems(catalog);
    for (const msg of badPatterns) warn('model catalog', `${msg}: fix it under advisor.models in dodd.config.yaml (that entry is skipped)`);
    if (seenUnknown.size) {
      for (const u of seenUnknown.values()) {
        warn('model catalog', `unknown model "${u.model}" (${u.harness}): add it under advisor.models in dodd.config.yaml`);
      }
    } else if (!badPatterns.length) {
      ok('model catalog', 'all active models known');
    }
  }
}

// ------------------------------------------------------------------ 6a. Agent integration
// Which code `dodd sync` runs (docs/agent-integration.md): the agent-integration pack, or the
// built-in copy, which is deprecated and stays only as the fallback. Never a failure.
section = 'Agent integration';
try {
  const { resolvePackCommand } = await import('../../packages/core-lib/src/pack-commands.mjs');
  const r = resolvePackCommand({ name: 'agent-sync', pack: 'agent-integration', workspaceRoot: WS, coreRoot: CORE });
  if (r.ok) ok('agent-integration', `pack active: dodd sync runs its agent-sync (${r.command.packDir ?? r.command.pack})`);
  else if (r.declared) info('agent-integration', `pack installed but not used (${r.code}: ${r.message}); dodd sync runs the built-in copy`);
  else info('agent-integration', 'pack not installed: dodd sync runs the built-in copy, deprecated since 0.52. Install the pack for uninstall and Git checks (docs/agent-integration.md)');
} catch (e) {
  info('agent-integration', `could not read the pack host (${e.message.split('\n')[0]})`);
}

// ------------------------------------------------------------------ 6b. Codex
// Optional (docs/codex.md): every row here is ok, info or warn, never a failure.
// codex-sync --check does the work; its Codex home follows --home for tests.
section = 'Codex';
{
  const args = [path.join(CORE, 'ops', 'scripts', 'codex-sync.mjs'), '--check', '--json', '--ws', WS];
  if (opt('--home')) args.push('--codex-home', path.join(HOME, '.codex'));
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 30000, env: { ...process.env, DODD_HOME: WS } });
  let res = null;
  try {
    res = JSON.parse(r.stdout || '');
  } catch {
    res = null;
  }
  const fix = `node ${path.join(CORE_PATH, 'ops', 'scripts', 'codex-sync.mjs')} --ws "${WS}"`;
  if (!res) info('codex-sync', `could not run (${lastLine(`${r.stdout || ''}${r.stderr || ''}`) || `exit ${r.status}`})`);
  else if (!res.codex?.found) info('Codex', `not installed (optional): ${res.codex?.why || 'codex not found'}`);
  else {
    info('codex', `${res.codex.version}${res.codex.old ? ' (older than the version codex-sync was checked against)' : ''}`);
    // What each piece writes: a damaged file there is named, with no command.
    const inCodex = (name, json = false) => userFileTrouble(path.join(res.codexHome, name), { json });
    const writes = {
      mcp: () => inCodex('config.toml'),
      'agents-md': () => userFileTrouble(path.join(WS, 'AGENTS.md'), { json: false }) || inCodex('config.toml'),
      hooks: () => inCodex('hooks.json', true),
      attach: () => inCodex('config.toml') || inCodex('AGENTS.md'),
    };
    const labels = { mcp: 'MCP server', 'agents-md': 'AGENTS.md' };
    for (const p of res.pieces) {
      const trouble = writes[p.piece]?.();
      if (trouble) warn(labels[p.piece] ?? p.piece, trouble);
      else if (p.piece === 'mcp') {
        if (p.state === 'ok') ok('MCP server', p.detail);
        else if (p.reason === 'missing' || p.reason === 'staging') info('MCP server', p.reason === 'missing' ? `dodd is not registered in Codex: ${fix}` : p.detail);
        else (ROLE === 'prod' ? warn : info)('MCP server', `${p.detail}: ${fix}`);
      } else if (p.piece === 'agents-md') {
        if (p.state === 'ok') ok('AGENTS.md', p.detail);
        else if (p.reason === 'missing') info('AGENTS.md', `not generated: ${fix}`);
        else if (p.reason === 'over-budget' && !p.exists) info('AGENTS.md', `not generated, and ${p.detail}`);
        else warn('AGENTS.md', `${p.detail}${p.reason === 'over-budget' ? '' : `: ${fix}`}`);
      } else if (p.piece === 'attach') {
        // Optional (docs/attach.md): drift is a warning on prod, never a failure.
        const attachFix = `node ${path.join(CORE_PATH, 'ops', 'scripts', 'codex-sync.mjs')} --ws "${WS}" --only attach --codex-home "${res.codexHome}"`;
        if (p.state === 'ok') ok('attach', p.detail);
        else if (p.state === 'skipped') info('attach', p.reason === 'not-attached' ? `${res.codexHome} is not attached (optional): ${attachFix}` : p.detail);
        else (ROLE === 'prod' ? warn : info)('attach', p.state === 'drift' ? `${p.detail.replace(/ \(node <core>[^)]*\)$/, '')}: ${attachFix}` : p.detail);
      } else if (p.piece === 'hooks' && p.state === 'drift') {
        // Names the Dodd handlers that are missing or changed: each needs a trust in /hooks after the sync.
        info('hooks', `${p.detail}: ${fix}, then run /hooks in Codex and trust the new or changed Dodd hooks`);
      } else (p.state === 'ok' ? ok : info)(p.piece, p.detail);
    }
  }
}

// ------------------------------------------------------------------ 6c. Antigravity
// Optional (docs/antigravity.md): every row here is ok, info or warn, never a failure.
section = 'Antigravity';
{
  const args = [path.join(CORE, 'ops', 'scripts', 'agy-sync.mjs'), '--check', '--json', '--ws', WS];
  if (AGY_HOME_OVERRIDE) args.push('--agy-home', AGY_HOME_OVERRIDE);
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 30000, env: { ...process.env, DODD_HOME: WS } });
  let res = null;
  try {
    res = JSON.parse(r.stdout || '');
  } catch {
    res = null;
  }
  const fix = `node "${path.join(CORE_PATH, 'ops', 'scripts', 'agy-sync.mjs')}" --ws "${WS}" --agy-home "${res?.agyHome}"`;
  if (!res) info('agy-sync', `could not run (${lastLine(`${r.stdout || ''}${r.stderr || ''}`) || `exit ${r.status}`})`);
  else {
    info('home', res.agyHome);
    if (!res.agyInstalled) info('Antigravity', 'no Antigravity data or config in this home (optional). For an isolated provider, pass --agy-home with its GEMINI_HOME');
    const p = res.pieces?.plugin;
    if (p && res.agyInstalled) {
      if (p.status === 'in-sync') ok('plugin', `${p.pluginDir} (${p.skillCount} skills, ${p.agentCount} agent, ${p.ruleCount} rule)`);
      else if (p.status === 'missing') info('plugin', `dodd plugin is not installed in Antigravity: ${fix} --only plugin`);
      else (ROLE === 'prod' ? warn : info)('plugin', `${p.changedCount} file(s) out of date, ${p.staleCount} stale in ${p.pluginDir}: ${fix} --only plugin`);
    }
    const a = res.pieces?.agentsMd;
    if (a && res.agyInstalled) {
      const trouble = userFileTrouble(path.join(WS, 'AGENTS.md'), { json: false });
      if (trouble) warn('AGENTS.md', trouble);
      else if (a.status === 'in-sync') ok('AGENTS.md', `current, ${a.bytes?.toLocaleString('en-US')} of ${a.cap?.toLocaleString('en-US')} B`);
      else if (a.reason === 'missing') info('AGENTS.md', `not generated: ${fix}`);
      else warn('AGENTS.md', `${a.detail || a.status}: ${fix}`);
    }
  }
}

// ------------------------------------------------------------------ 7. lessons
section = 'Lessons';
{
  if (QUICK) skip('lessons', '--quick');
  else {
    const r = nodeScript('lessons.mjs', ['validate', '--ws', WS]);
    (r.status === 0 ? ok : bad)('lessons', lastLine(r.out).replace(/\s+\([^()]*\)$/, '') || `lessons.mjs validate exited ${r.status}`);
  }
  // Lesson approval (docs/lessons.md, "Approving lesson changes"): read-only.
  {
    const state = readActivationState(WS);
    if (state.status === 'corrupt') bad('lesson approval', `.dodd/lessons/activations.json is damaged (${state.error}): no lesson is injected, guards included. Check the recent lesson commits, then approve the current lessons on the dashboard (Review, "Approve current set"; node ops/scripts/lessons.mjs approve --print gives the link); the damaged file is kept beside the new one`);
    else if (state.status === 'none') {
      const any = fs.existsSync(path.join(WS, 'content', 'vault', 'lessons')) && fs.readdirSync(path.join(WS, 'content', 'vault', 'lessons')).some((n) => !n.startsWith('_') && !n.startsWith('.'));
      (any ? warn : info)('lesson approval', any ? 'lessons are paused on this machine: no lesson is injected until you approve the current set once on the dashboard (Review, "Approve current set"; node ops/scripts/lessons.mjs approve --print gives the link)' : 'no lessons yet');
    }
    else {
      const waiting = pendingApprovals(WS);
      if (waiting.length) warn('lesson approval', `${waiting.length} change(s) wait for approval (${waiting.slice(0, 5).map((p) => p.id).join(', ')}${waiting.length > 5 ? ', ...' : ''}): node ops/scripts/lessons.mjs approve opens them in Review`);
      else ok('lesson approval', `every lesson change is approved (${Object.keys(state.lessons).length} approved)`);
    }
  }
  // Protected activation (docs/activation.md): read-only; sync and activation.mjs status rebuild copies.
  {
    const read = readActivation(WS);
    const pending = pendingGroups(WS);
    const link = 'node ops/scripts/activation.mjs approve --print gives the link';
    if (read.status === 'corrupt') bad('activation', `.dodd/activation/state.json is damaged (${read.error}): ${PAUSED_LINE} again on the dashboard (/review/activation, "Approve current set"; ${link}); the damaged file is kept`);
    else if (read.status === 'none') {
      const p = currentSetPreview(WS);
      (p.approve.length || p.waiting.length ? warn : info)('activation', p.approve.length || p.waiting.length ? `${PAUSED_LINE} once on the dashboard (/review/activation; ${link}): ${p.approve.length} group(s) would be approved, ${p.waiting.length} wait` : 'no workspace skills or observed checks yet');
    } else {
      const damaged = pending.groups.filter((g) => g.state === 'damaged');
      if (damaged.length) bad('activation', `${damaged.length} approved group(s) are damaged and withheld (${damaged.slice(0, 5).map((g) => g.group).join(', ')}): approve the current version on /review/activation`);
      else if (pending.groups.length) warn('activation', `${pending.groups.length} group(s) wait for approval (${pending.groups.slice(0, 5).map((g) => `${g.group} ${g.state}`).join(', ')}${pending.groups.length > 5 ? ', ...' : ''}): node ops/scripts/activation.mjs approve opens the page`);
      else ok('activation', `every group is approved (${Object.keys(read.state.groups).length} approved)`);
      // The delivered copies, checked read-only: an edit there is live in every attached home until a rebuild.
      const outputs = verifyOutputs(WS).problems;
      if (outputs.length) bad('activation copies', `${outputs.map((p) => `${p.group} ${p.code}`).slice(0, 5).join(', ')}: the copy attached homes read is not the approved revision; node ops/scripts/activation.mjs status (or the next sync) rebuilds it`);
      if (!Object.keys(read.state.groups).some((k) => k.startsWith('check:')) && !pending.groups.some((g) => g.kind === 'check')) info('activation checks', 'no pinned check: the Stop-hook verify runs only an approved list, which Worktrees 0.2.2 or later observes (wt checks --observe); an older Worktrees pack runs unpinned');
    }
    // Sessions started inside the workspace load the skill folders natively, from the working files.
    const native = pending.groups.filter((g) => g.kind === 'skill' && (g.state === 'new' || g.state === 'change')).length;
    const copiesOk = read.status === 'ok' && !verifyOutputs(WS).problems.length;
    if (native) info('activation (native)', `${native} skill change(s) are live in sessions started inside the workspace, which read .claude/skills and .agents/skills directly${copiesOk ? '; attached homes keep the approved copies' : ''}`);
    // A writer that died leaves its lock; it is never taken over by age.
    const lock = path.join(WS, '.dodd', 'activation', 'state.json.lock');
    if (fs.existsSync(lock)) warn('activation lock', `${lock} exists: approvals and sync wait for it. If no Dodd process is writing (an interrupted approval), delete it`);
  }
  // MEMORY.md loads in full into every session and subagent; a pruned index grows
  // back unseen. DODD_MEMORY_BUDGET (chars) overrides the default budget.
  {
    const budget = Number(process.env.DODD_MEMORY_BUDGET) || MEMORY_BUDGET;
    const base = process.env.CLAUDE_CONFIG_DIR && !opt('--home') ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : path.join(HOME, '.claude');
    const mem = path.join(base, 'projects', projectKey(WS), 'memory', 'MEMORY.md');
    const size = fs.existsSync(mem) ? fs.readFileSync(mem, 'utf8').length : null;
    if (size === null) info('MEMORY.md', 'none for this workspace');
    else if (size <= budget) ok('MEMORY.md', `${size.toLocaleString('en-US')} chars (budget ${budget.toLocaleString('en-US')})`);
    else warn('MEMORY.md', `${size.toLocaleString('en-US')} chars, over the ${budget.toLocaleString('en-US')} budget: move narrow entries to lessons (lessons.mjs migrate memory <file>) and drop stale ones`);
  }
  const q = path.join(stateDirOf(WS), 'lessons', 'queue.json');
  if (fs.existsSync(q)) ok('intake', 'the lessons-intake job has run');
  else info('intake', 'never ran: switch on lessons-intake on System, or node ops/scripts/lessons.mjs intake');
}

// ------------------------------------------------------------------ 8. migrations
section = 'Migrations';
if (!yaml) skip('migrations', NO_DEPS);
else {
  const ctx = makeContext({ ws: WS, core: CORE, home: HOME });
  const status = await migrationStatus(ctx, await loadMigrations(CORE));
  const by = (s) => status.filter((r) => r.state === s);
  for (const r of by('error')) bad(r.id, r.detail);
  for (const r of by('pending')) warn(r.id, `${r.detail}: node ops/scripts/migrate.mjs --apply`);
  for (const r of by('consent')) warn(r.id, `${r.detail}: node ops/scripts/migrate.mjs --apply ${r.id}`);
  for (const r of by('manual')) warn(r.id, r.detail);
  for (const r of by('skipped')) info(r.id, 'skipped (migrate.mjs --skip)');
  const done = by('done').length;
  if (!status.length) ok('all', 'none in this core');
  else if (done === status.length) ok('all', `${done} of ${status.length} done`);
  else info('done', `${done} of ${status.length}`);
}

// ------------------------------------------------------------------ 9. packs
section = 'Packs';
{
  const roots = yaml ? (cfg?.moduleRoots || []).map((r) => path.resolve(WS, r)).filter((r) => fs.existsSync(r)) : [];
  if (!yaml) skip('packs', NO_DEPS);
  else if (!cfg) skip('packs', `not known: ${path.basename(cfgFile)} is missing or can't be read`);
  else if (!roots.length) info('packs', 'none in moduleRoots');
  for (const root of roots) {
    const checks = [];
    for (const e of fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      const mf = path.join(root, e.name, 'dodd.module.yaml');
      if (!fs.existsSync(mf)) continue;
      const range = yaml.parse(read(mf) || '')?.requires?.core;
      if (!range) continue;
      try {
        checks.push([e.name, range, satisfiesRange(version, String(range))]);
      } catch (err) {
        checks.push([e.name, range, null, err.message]);
      }
    }
    const label = path.relative(path.dirname(WS), root).split(path.sep).join('/');
    const broken = checks.filter(([, , fit]) => fit !== true);
    if (broken.length) bad(label, broken.map(([n, r, fit, why]) => (fit === null ? `${n}: requires.core ${why}` : `${n} needs core ${r}`)).join('; ') + `: this core is ${version}`);
    else ok(label, checks.length ? `requires.core met (${[...new Set(checks.map(([, r]) => r))].join(', ')})` : 'no requires.core declared');
  }
  // Each pack repo's release: its version, a newer one waiting, and (in prod) that it
  // sits exactly on a release tag, clean.
  const prodRole = ROLE === 'prod';
  for (const p of yaml && cfg ? packRepos(WS, yaml) : []) {
    const st = repoState(p.dir, { name: p.name });
    const label = `${p.name} release`;
    if (st.dirtyUnread) warn(label, `${st.current ?? '?'}, and whether it has uncommitted changes is not known: git status failed in ${p.dir} (${st.dirtyUnread})`);
    else if (st.tagsUnread) warn(label, `${st.current ?? '?'}, and whether a newer one is out is not known: git could not list the release tags in ${p.dir}`);
    else if (!st.tags.length) info(label, `${st.current ?? '?'}, no release tags yet`);
    else if (st.newer.length) warn(label, `${st.latest} is out (this is ${st.current}): node ops/scripts/upgrade.mjs --check`);
    else if (prodRole && (!st.atTag || st.dirty.length)) warn(label, `${st.current} but ${st.atTag ? 'with uncommitted changes' : `not at a release tag (${st.head})`}: prod takes only releases; change the pack in <org>/dev/packages/${p.name}`);
    else ok(label, `${st.current}${st.atTag ? ` (v${st.atTag})` : ''}`);
  }
  // Each contract pack's state (active, off, held, with the reason), and a command whose file is missing: the
  // pack is not built (a pack cloned from source has no dist/ until its build step runs).
  if (yaml) {
    try {
      const { listPackCommands } = await import('../../packages/core-lib/src/pack-commands.mjs');
      const { LOCK_FILE_NAME, readPacksLockFile } = await import('../../packages/core-lib/src/pack-host.mjs');
      const { LOCK_REASONS } = await import('./lib/pack-lock-plan.mjs');
      const { trustView } = await import('./lib/pack-trust.mjs');
      // The tracked pack lock (contract 1.6): optional; written only by `dodd packs lock --write`.
      const lock = readPacksLockFile(path.join(WS, LOCK_FILE_NAME));
      if (!lock.ok) bad('pack lock', `${LOCK_FILE_NAME} is invalid, so every pack folder is held: ${lock.errors.slice(0, 2).map((e) => `${e.path}: ${e.message}`).join('; ')}`);
      else if (lock.missing) info('pack lock', 'none (optional): dodd packs lock --preview plans the first one');
      else ok('pack lock', `${lock.lock.schema}, ${lock.lock.packs.size} pin(s)`);
      const found = listPackCommands({ workspaceRoot: WS, coreRoot: CORE, coreVersion: version });
      // Repositories outside Dodd-Zone the owner trusts (dodd.packs.trust.json). A broken file trusts none; nothing stops for it.
      const trust = trustView(WS, found.packs);
      if (trust.problem) warn('pack trust', trust.problem);
      const copies = new Map(trust.packs.flatMap((t) => t.copies).filter((c) => c.from !== 'dodd-zone').map((c) => [c.dir, `. ${c.text}`]));
      for (const p of found.packs.filter((x) => x.kind === 'contract' || x.held || copies.has(x.dir))) {
        const label = `pack ${p.id}`;
        const why = p.reason?.message ? `: ${p.reason.message}` : '';
        const from = copies.get(p.dir) ?? '';
        // Held only because the lock does not pin these bytes: the preview shows the fix.
        const relock = LOCK_REASONS.includes(p.reason?.code) ? '; dodd packs lock --preview shows what a new pin would be' : '';
        if (!p.held) ok(label, `active${p.kind === 'contract' ? '' : ', without a contract manifest'}${from}`);
        else if (p.state === 'disabled') info(label, `off${why || ' (turned off in packOverrides)'}${from}`);
        else warn(label, `held (${p.state})${why}${relock}${from}`);
      }
      for (const t of trust.packs.filter((x) => x.copies.every((c) => c.from === 'dodd-zone'))) info(`pack ${t.id}`, t.text);
      for (const c of found.commands.filter((x) => x.reason?.code === 'entry-missing')) {
        warn(`pack ${c.pack} command ${c.name}`, `pack '${c.pack}' is not built: run its build step`);
      }
    } catch (e) {
      info('pack states', `could not be read: ${String(e.message).split(/\r?\n/)[0]}`);
    }
  }
  // The install move (contract 3.3): each pack a Git-backed install behind its link in the versions layout.
  if (yaml) {
    try {
      const { packMoves } = await import('./lib/pack-moves.mjs');
      const moves = packMoves({ core: CORE, ws: WS, yaml });
      for (const d of moves?.add ?? []) warn(`pack install ${path.basename(d)}`, `a Git checkout outside the versions layout: dodd packs add ${d}`);
      for (const x of moves?.install ?? []) warn(`pack install ${path.basename(x.dir)}`, `not a Git install, so updates cannot see it: dodd packs install ${x.id}`);
      for (const d of moves?.unknown ?? []) info(`pack install ${path.basename(d)}`, 'not a Git install and not in the pack catalog: it is not updated');
    } catch (e) {
      info('pack installs', `could not be read: ${String(e.message).split(/\r?\n/)[0]}`);
    }
    for (const r of (cfg?.moduleRoots || []).filter((x) => typeof x === 'string' && /(^|[\\/])versions[\\/][^\\/]+@\d+\.\d+\.\d+/.test(x))) {
      warn('module root', `${r} names a release folder: name the pack's link (../packages/<repo>/modules) so updates move it`);
    }
  }
  // The org layout (docs/setup.md): the core and the workspace side by side in one
  // folder, packs in its packages/. Another layout works; this says how to move.
  if (yaml) {
    const org = path.dirname(CORE_PATH); // the junction's folder in the versions layout
    const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    const packs = roots.map((r) => path.dirname(r)).filter((p) => !same(p, CORE_PATH) && !p.toLowerCase().startsWith(CORE_PATH.toLowerCase() + path.sep));
    const outside = packs.filter((p) => !same(path.dirname(p), path.join(org, 'packages')));
    if (same(path.dirname(WS), org) && !outside.length) ok('folder layout', `one org folder: ${org}`);
    else info('folder layout', `${same(path.dirname(WS), org) ? `pack(s) outside ${path.join(org, 'packages')}: ${outside.join(', ')}` : `the workspace is not in the core's folder (${org})`}; move-workspace.mjs moves them into one (docs/maintenance.md, "Into the org layout")`);
  }
}

// ------------------------------------------------------------------ 10. dashboard
section = 'Dashboard';
{
  // A staging copy is served on the staging port; 38472 is prod's, serving another workspace.
  let selectedPort;
  let portError = false;
  try { selectedPort = selectedDashboardPort(argv, process.env, ROLE); } catch { portError = true; }
  const dashPort = dashboardPort(ROLE, WS, selectedPort);
  // A moved install's MCP server is on DODD_MCP_PORT, else on the port derived from its dashboard port.
  // The MCP port `dodd start` would plan for this dashboard port (null: none, and the dashboard's own port never),
  // so doctor and `dodd start --plan` agree and doctor never takes the default install's server for this one's.
  const rawMcp = process.env.DODD_MCP_PORT?.trim();
  const mcpInvalid = !!rawMcp && !isManagedMcpPort(parseMcpPort(rawMcp));
  const mcpPort = ROLE !== 'staging' ? plannedMcpPort({ DODD_MCP_PORT: process.env.DODD_MCP_PORT, DODD_MCP_PORT_FOR: process.env.DODD_MCP_PORT_FOR }, dashPort) : null;
  const [r, mcpHealth, bridge] = await Promise.all([
    portError
      ? Promise.resolve({ result: 'fail', detail: 'invalid --port or DODD_DASHBOARD_PORT (a whole number from 1 to 65535)' })
      : checkDashboard({ port: dashPort, ws: WS, fetch, staging: ROLE === 'staging', samePath }),
    ROLE !== 'staging' && isManagedMcpPort(mcpPort)
      ? checkMcpHealth({ port: mcpPort, ws: WS, fetch, samePath })
      : Promise.resolve(null),
    ROLE !== 'staging'
      ? checkMcpBridge({ env: { ...process.env, ...bridgeCredentials } })
      : Promise.resolve(null),
  ]);
  (r.result === 'ok' ? ok : r.result === 'fail' ? bad : skip)('running', r.detail);
  if (r.result === 'ok') {
    const h = await checkSchedulerHealth({ port: dashPort, fetch });
    ({ ok, info, warn, skip })[h.result]('scheduler', h.detail);
  }
  if (ROLE !== 'staging') {
    const bound = process.env.DODD_MCP_PORT_FOR?.trim();
    if (mcpInvalid) {
      bad('MCP HTTP', `invalid DODD_MCP_PORT (${rawMcp}): a decimal port from 1024 to 65535, so the MCP server does not start. Unset DODD_MCP_PORT or choose another port`);
    } else if (rawMcp && parseMcpPort(rawMcp) === dashPort && (!bound || bound === String(dashPort))) {
      bad('MCP HTTP', `two services on one port: DODD_MCP_PORT is ${dashPort}, the dashboard's own port, so the MCP server does not start. Unset DODD_MCP_PORT or choose another port`);
    } else if (mcpPortProblem(process.env, dashPort) === 'reserved-port') {
      warn('MCP HTTP', `DODD_MCP_PORT (${rawMcp}) is one of 38472 to 38475, which are kept for the Dodd on port 38472, so the MCP server does not start. Unset DODD_MCP_PORT or choose another port`);
    } else if (mcpPort === null) {
      skip('MCP HTTP', `none: no MCP server runs with dashboard port ${dashPort} (DODD_MCP_PORT unset, on 38472-38475, or its own port)`);
    } else if (mcpHealth.result === 'skip' && process.env.DODD_MCP_HTTP !== '0' && await listening(mcpPort)) {
      warn('MCP HTTP', `port ${mcpPort} is in use, but nothing there answered as Dodd's MCP server: if another program has it, stop that program or set DODD_MCP_PORT to a free port, then start Dodd again with --restart`);
    } else if (isManagedMcpPort(mcpPort)) {
      const advice = mcpHealth.result === 'fail' && process.env.DODD_MCP_HTTP !== '0' ? `: ${mcpHealth.foreign ? '' : `stop the program that has port ${mcpPort} or `}set DODD_MCP_PORT to a free port, then start Dodd again with --restart` : '';
      (mcpHealth.result === 'ok' ? ok : mcpHealth.result === 'fail' ? bad : skip)('MCP HTTP', mcpHealth.detail + advice);
    } else {
      bad('MCP HTTP', 'invalid DODD_MCP_PORT');
    }
    (bridge.result === 'ok' ? ok : bridge.result === 'fail' ? bad : skip)('MCP bridge', bridge.detail);
  }
}

// ------------------------------------------------------------------ 11. work leftovers
if (cfg?.instance?.kind === 'personal') {
  section = 'Leftovers';
  (exists(WS, '.env.tc') ? bad : ok)('.env.tc', exists(WS, '.env.tc') ? 'present: it can hold a work password; remove it' : 'absent');
}

section = 'Content index';
{
  const file = path.join(stateDirOf(WS), 'index', 'content.db');
  if (!fs.existsSync(file)) info('full rebuild', 'index has not been built');
  else {
    try {
      const require = createRequire(path.join(CORE, 'packages/content-index/package.json'));
      const Db = require('better-sqlite3');
      const db = new Db(file, { readonly: true, fileMustExist: true });
      try {
        const duration = db.prepare("SELECT value FROM meta WHERE key='rebuildMs'").pluck().get();
        if (duration === undefined) warn('full rebuild', 'no complete rebuild measurement');
        else (Number(duration) > 2000 ? warn : ok)('full rebuild', duration + ' ms (2000 ms budget)');
      } finally { db.close(); }
    } catch { warn('full rebuild', 'index measurement unavailable'); }
  }
}

// ------------------------------------------------------------------ report

const counts = Object.fromEntries(['ok', 'info', 'warn', 'fail', 'skip'].map((r) => [r, rows.filter((x) => x.result === r).length]));
if (flag('--json')) {
  console.log(JSON.stringify({ workspace: WS, core: CORE, version, counts, rows }, null, 2));
} else {
  console.log(`Dodd doctor: workspace ${WS}, core ${version}\n`);
  const LABEL = { ok: 'ok', info: 'info', warn: 'WARN', fail: 'FAIL', skip: 'skip' };
  let last = '';
  for (const r of rows) {
    if (r.section !== last) console.log(`${last ? '\n' : ''}${r.section}`);
    last = r.section;
    console.log(`  ${LABEL[r.result].padEnd(4)}  ${r.check}${r.detail ? `: ${r.detail}` : ''}`);
  }
  console.log(`\n${counts.fail} failed, ${counts.warn} warning(s), ${counts.ok} ok, ${counts.skip} skipped.`);
}
process.exitCode = counts.fail ? 1 : 0;
