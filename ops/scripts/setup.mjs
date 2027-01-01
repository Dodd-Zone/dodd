#!/usr/bin/env node
// `dodd setup`: make an org folder and a workspace for this core, then offer packs, the harness
// sync and the dashboard. The npm CLI (@dodd-zone/dodd) installs a release artifact as
// <org>/dodd-core and hands over here with `setup --org <org> [--yes]`; a git clone runs
// `node ops/scripts/dodd.mjs setup` itself. docs/setup.md §3.
//
//   node ops/scripts/setup.mjs [--core <core>] [--org <folder>] [--ws <folder>] [--name <name>] [--yes]
//        [--packs <id,...|none>] [--sync <claude-code,codex,antigravity|all|none>] [--git | --no-git] [--no-start]
//
// The layout is the one the template launchers assume: <org>/dodd-core (the core, or a link to it)
// and the workspace <org>/<name> beside it (default <org>/dodd). The launchers are copied
// unchanged, because launch-strategy.mjs refuses a launcher that differs from the template.
// A re-run never overwrites a file the workspace already has: it adds what is missing and says
// which files it kept. --yes answers every question with its default, except that it changes
// harness config only for the harnesses --sync names, installs only the packs --packs names, and
// uses a folder that is not a Dodd org only when --org names it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync, wholeEnv } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { NODE_FLOOR, nodeFloor } from './lib/node-floor.mjs';
import { noBrowser } from './lib/action-runtime.mjs';
import { planCoreRules } from './lib/core-rules.mjs';
import { CORE_RULES_FILE } from '../../packages/core-lib/src/core-rules.mjs';
import { versionInfo } from './lib/versions.mjs';
import { addModuleRoot } from './lib/module-roots.mjs';
import { coreDist } from '../../packages/core-lib/src/core-dist.mjs';
import { ensureNativeRecorded } from './lib/native-repair.mjs';
import { quoteCommandArg } from '../../packages/core-lib/src/command-quote.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { pruneTombstones, releaseLock, takeLock } from '../../packages/core-lib/src/locks.mjs';

const SELF_CORE = fileURLToPath(new URL('../../', import.meta.url));
/** Owner decision Q4: the org folder when --org is not given (the npm CLI uses the same). */
export const DEFAULT_ORG_NAME = 'dodd';
/** The workspace folder in the org; dodd.mjs looks for `<core>/../dodd` too. */
export const DEFAULT_WS_NAME = 'dodd';
export const INSTALLS_SCHEMA = 'dodd.installs/1';
export const PROD_URL = 'http://localhost:38472';
const MARKETPLACE_PLACEHOLDER = '<absolute path to your dodd core checkout>';
const HARNESSES = {
  'claude-code': { script: 'claude-sync', apply: ['--yes'], homes: (env, home) => [env.CLAUDE_CONFIG_DIR, path.join(home, '.claude')] },
  codex: { script: 'codex-sync', apply: [], homes: (env, home) => [env.CODEX_HOME, path.join(home, '.codex')] },
  // As agy-sync decides: Antigravity is installed when its home has antigravity/ or config/.
  antigravity: { script: 'agy-sync', apply: [], homes: (env, home) => {
    const dir = env.AGY_HOME || env.ANTIGRAVITY_HOME || env.GEMINI_HOME || path.join(home, '.gemini');
    return [path.join(dir, 'antigravity'), path.join(dir, 'config')];
  } },
};
const USER_FILES = new Set(['dodd.config.yaml', 'CLAUDE.md', 'README.md', '.gitignore']);
export const GITIGNORE = ['.env', '.env.*', '.dodd/', '.claude/settings.local.json', '**/_local/'];
const WORKSPACE_README = `# Dodd workspace

Made by \`dodd setup\`. Start the dashboard with \`start.bat\` (Windows) or \`./start.sh\`
(macOS, Linux), then open ${PROD_URL}. The core is \`../dodd-core\`; its \`docs/setup.md\`
has the rest. Keep \`.env\` and \`.dodd/\` out of git (\`.gitignore\` does).
`;

export class SetupError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Where everything goes, for `platform`'s path rules (testable for Windows on POSIX and back). */
export function layoutPaths({ platform = process.platform, home, core, org = null, ws = null }) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  core = p.resolve(core);
  const orgDir = org ? p.resolve(org) : p.basename(core) === 'dodd-core' ? p.dirname(core) : p.join(home, DEFAULT_ORG_NAME);
  const wsDir = ws ? p.resolve(ws) : p.join(orgDir, DEFAULT_WS_NAME);
  // A device stays reserved with an extension, even with spaces before the dot.
  // A colon in a name is a Windows stream (`nul:`, `x:s`). Refuse both before setup
  // creates anything. The names setup creates (the org and workspace folders) are
  // checked on every platform; existing parents and the core path only on Windows.
  const bad = /^(?:(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)|.*:)/i;
  const names = (dir) => dir.slice(p.parse(dir).root.length).split(/[\\/]/).filter(Boolean);
  const check = (dir, parts) => {
    if (parts.some(part => bad.test(part))) throw new SetupError('workspace-reserved', `${dir}: choose paths without Windows device names or ':'`);
  };
  check(wsDir, [p.basename(orgDir), p.basename(wsDir)]);
  if (platform === 'win32') for (const dir of [wsDir, core]) check(dir, names(dir));
  const key = (x) => (platform === 'win32' ? x.toLowerCase() : x);
  if (key(p.dirname(wsDir)) !== key(orgDir)) {
    throw new SetupError('workspace-outside-org', `${wsDir} must be a folder directly in the org folder ${orgDir}: its start and open scripts find the core at ../dodd-core`);
  }
  if (platform === 'win32' && /[. ]$/.test(p.basename(wsDir))) {
    throw new SetupError('workspace-reserved', `${wsDir}: Windows drops a trailing dot or space from a folder name, so pick a name without one`);
  }
  if (RESERVED.includes(key(p.basename(wsDir)))) {
    throw new SetupError('workspace-reserved', `${wsDir} is the org's ${p.basename(wsDir)} folder, not a place for a workspace: pick another name with --ws <org>/<name>`);
  }
  const coreLink = p.join(orgDir, 'dodd-core');
  return { org: orgDir, ws: wsDir, coreLink, marketplace: coreLink.split(p.sep).join('/'), installs: p.join(home, '.dodd', 'installs.json') };
}

/** Org folder names that are never a workspace. */
const RESERVED = ['dodd-core', 'versions', 'packages'];

/** What a folder is: missing, empty, org (it has a core or a versions layout) or other. */
export function classifyOrg(dir) {
  const st = fs.statSync(dir, { throwIfNoEntry: false });
  if (!st) return 'missing';
  if (!st.isDirectory()) return 'other';
  if (fs.existsSync(path.join(dir, 'dodd-core')) || fs.existsSync(path.join(dir, 'versions', 'state.json'))) return 'org';
  return fs.readdirSync(dir).length ? 'other' : 'empty';
}

const lf = (text) => text.replace(/\r\n/g, '\n');
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const pathKey = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
const samePath = (a, b) => pathKey(real(a)) === pathKey(real(b));
/** The real path of `p`, through its nearest existing parent when it does not exist yet. */
function realish(p) {
  p = path.resolve(p);
  const parent = path.dirname(p);
  if (fs.lstatSync(p, { throwIfNoEntry: false }) || parent === p) return real(p);
  return path.join(realish(parent), path.basename(p));
}
/** `child` is `parent` or inside it, by real paths. */
export function within(child, parent) {
  const rel = path.relative(pathKey(realish(parent)), pathKey(realish(child)));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** A template file's text for this workspace. Launchers stay byte-for-byte the template's (CRLF for .bat). */
export function fillTemplate(rel, text, { marketplace, name }) {
  text = lf(text);
  if (rel === '.claude/settings.json') text = text.replace(JSON.stringify(MARKETPLACE_PLACEHOLDER), () => JSON.stringify(marketplace));
  if (rel === 'dodd.config.yaml' && name) text = text.replace(/^( {2}name:) Your Name$/m, (_, key) => `${key} ${JSON.stringify(name)}`);
  return rel.endsWith('.bat') || rel.endsWith('.cmd') ? text.replace(/\n/g, '\r\n') : text;
}

function templateFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? templateFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  }).sort();
}

/** The files the workspace needs: [{ rel, text, state: 'create' | 'same' | 'kept' }], and `newer` or `waiting`,
 *  whose text is the sentence about it. Never reads past `ws`. */
export function planWorkspace({ core, ws, marketplace, name, home }) {
  const tpl = path.join(core, 'templates', 'workspace');
  const wanted = templateFiles(tpl).filter((rel) => rel !== 'README.md')
    .map((rel) => ({ rel, text: fillTemplate(rel, fs.readFileSync(path.join(tpl, rel), 'utf8'), { marketplace, name }) }));
  wanted.push({ rel: 'README.md', text: WORKSPACE_README }, { rel: '.gitignore', text: GITIGNORE.join('\n') + '\n' });
  const files = wanted.map((f) => {
    const at = path.join(ws, ...f.rel.split('/'));
    if (!fs.existsSync(at)) return { ...f, state: 'create' };
    return { ...f, state: lf(fs.readFileSync(at, 'utf8')) === lf(f.text) ? 'same' : 'kept' };
  });
  // Dodd's rules: written when missing, and written again when older. What touches a file of the owner's (an import
  // in CLAUDE.md, another file of that name) is migration 0021's, which can be undone.
  const rules = planCoreRules(ws, core, { home });
  if (rules.file && !rules.moved && !rules.claudeMd) files.push({ rel: CORE_RULES_FILE, text: rules.file, state: 'create' });
  else if (rules.file || rules.claudeMd) {
    const why = rules.file ? "this workspace doesn't have the ones of this Dodd yet" : 'CLAUDE.md still imports the ones in the folder of Dodd';
    const quoted = (arg) => quoteCommandArg(arg, { quotes: 'double' });
    files.push({ rel: CORE_RULES_FILE, state: 'waiting', text: `${why}, and setup doesn't change your ${rules.moved ? 'own file' : 'CLAUDE.md'}. Run this once: node ${quoted(path.join(core, 'ops', 'scripts', 'migrate.mjs'))} --ws ${quoted(ws)} --apply` });
  }
  if (rules.newer) files.push({ rel: CORE_RULES_FILE, text: rules.newer, state: 'newer' });
  return files;
}

function writeAtomic(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

/**
 * ~/.dodd/installs.json, shared with the npm CLI (its src/org.mjs keeps the same rules): an empty
 * record only when the file is missing; a SetupError, with the file left alone, when it cannot be
 * read or parsed or is another schema.
 */
export function readInstalls(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { schema: INSTALLS_SCHEMA, default: null, installs: [] };
    throw new SetupError('installs-unreadable', `cannot read ${file} (${e.code || e.message}); nothing was changed.`);
  }
  let rec;
  try { rec = JSON.parse(text); } catch { throw new SetupError('installs-unreadable', `${file} is not valid JSON; fix or move it, then run setup again.`); }
  if (rec?.schema !== INSTALLS_SCHEMA || !Array.isArray(rec.installs)) throw new SetupError('installs-unreadable', `${file} is not a ${INSTALLS_SCHEMA} record; fix or move it, then run setup again.`);
  return rec;
}

// The lock on installs.json is the core's lock file (packages/core-lib/src/locks.mjs), taken exactly as the
// npm CLI takes it (Dodd-Zone/dodd-cli src/lock.mjs, on a byte-identical copy of locks.mjs), so both sides
// share one protocol: the record is { pid, startedAt, by }, and a holder is stale when it is unreadable
// past locks.mjs's grace, its process is gone, or it started more than LOCK_STALE_MS ago (a reused pid).
/** installs.json's lock is held for moments: older than this, it is stale even when its pid runs. */
export const LOCK_STALE_MS = 35 * 60 * 1000;
const pidAlive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** The CLI's holderGone, with the same age rule. */
export function holderGone(holder, { staleMs = LOCK_STALE_MS, now = Date.now() } = {}) {
  if (holder.unreadable) return true; // takeLock keeps a young unreadable lock held
  if (!pidAlive(holder.pid)) return true;
  const started = Date.parse(holder.startedAt ?? '');
  return staleMs > 0 && Number.isFinite(started) && now - started > staleMs;
}

/** Take `file`; returns the function that releases it. Another live dodd run holding it stops setup (installs-busy). */
export function acquireLock(file, { staleMs = LOCK_STALE_MS } = {}) {
  const taken = takeLock(file, { pid: process.pid, startedAt: new Date().toISOString(), by: 'dodd-setup' }, { isStale: (h) => holderGone(h, { staleMs }) });
  if (!taken.ok) {
    throw new SetupError('installs-busy', `${file} is in use by another dodd run (process ${taken.holder?.pid || 'unknown'}, ${taken.why}); wait for it, or delete ${file} if none runs.`);
  }
  return () => { releaseLock(file); pruneTombstones(path.dirname(file)); };
}

/** Add or refresh this org in ~/.dodd/installs.json (the npm CLI's forwarder reads it); it becomes the default. */
export function recordInstall(file, { org, ws, kind, version }, now = new Date()) {
  const release = acquireLock(`${file}.lock`);
  try {
    const rec = readInstalls(file);
    org = realish(org);
    const mine = (i) => sameOrg(i?.org, org);
    const old = rec.installs.find(mine) ?? {};
    rec.installs = rec.installs.filter((i) => !mine(i));
    rec.installs.push({ ...old, org, workspace: realish(ws), kind, version, at: now.toISOString() });
    rec.default = org;
    writeAtomic(file, `${JSON.stringify(rec, null, 2)}\n`);
    return rec;
  } finally { release(); }
}

/** Whether `org` is in the record already. */
const recorded = (rec, org) => rec.installs.some((i) => sameOrg(i?.org, org));
/** One org, by real path (a junction or an 8.3 name is the same org), without case on Windows. */
const sameOrg = (a, b) => typeof a === 'string' && pathKey(realish(a)) === pathKey(realish(b));

function defaultRunner(file, args, { env, capture = false }) {
  // Core scripts, `dodd open` among them, which starts Dodd: what that hands on is decided there.
  const r = spawnSync(process.execPath, [file, ...args], { env: wholeEnv(env), encoding: 'utf8', windowsHide: true, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const gitOk = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

export function parseArgs(argv) {
  const o = { core: null, org: null, ws: null, name: null, yes: false, packs: null, sync: null, git: null, start: true, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new SetupError('usage', `${a} needs a value`); return v; };
    const list = (v) => (v === 'none' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean));
    if (a === '--core') o.core = value();
    else if (a === '--org') o.org = value();
    else if (a === '--ws') o.ws = value();
    else if (a === '--name') o.name = value();
    else if (a === '--yes' || a === '-y') o.yes = true;
    else if (a === '--packs') o.packs = list(value());
    else if (a === '--sync') { const v = value(); o.sync = v === 'all' ? Object.keys(HARNESSES) : list(v); }
    else if (a === '--git') o.git = true;
    else if (a === '--no-git') o.git = false;
    else if (a === '--no-start') o.start = false;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new SetupError('usage', `unknown option ${a}`);
  }
  for (const h of o.sync ?? []) if (!Object.hasOwn(HARNESSES, h)) throw new SetupError('usage', `--sync takes ${Object.keys(HARNESSES).join(', ')}, all or none (not ${h})`);
  if (o.name !== null && (!o.name.trim() || /[\r\n]/.test(o.name))) throw new SetupError('usage', '--name must be one non-empty line');
  return o;
}

export const USAGE = 'usage: dodd setup [--org <folder>] [--ws <folder>] [--name <name>] [--yes] [--packs <id,...|none>]\n' +
  '                  [--sync <claude-code,codex,antigravity|all|none>] [--git | --no-git] [--no-start]';

/**
 * Run setup. `io`: { out, ask(question, default) -> Promise<string|boolean>, run, env, home, platform, nodeVersion, gitAvailable }.
 * Returns the exit code; throws SetupError for a refusal.
 */
export async function setup(o, io) {
  const env = io.env ?? process.env;
  const out = io.out ?? console.log;
  const run = io.run ?? defaultRunner;
  const home = io.home ?? os.homedir();
  const platform = io.platform ?? process.platform;
  const yesNo = (q, def) => confirm(o, io, q, def);

  // 1. The host.
  const floor = nodeFloor(io.nodeVersion ?? process.versions.node);
  if (floor.level !== 'ok') throw new SetupError('node-too-old', `Dodd needs Node ${NODE_FLOOR} or newer; this is Node ${io.nodeVersion ?? process.versions.node}. Install it from https://nodejs.org and run setup again.`);
  if (!['win32', 'linux', 'darwin'].includes(platform)) throw new SetupError('unsupported-platform', `Dodd runs on Windows, Linux and macOS, not ${platform}.`);
  const core = path.resolve(o.core ?? SELF_CORE);
  const L = layoutPaths({ platform, home, core, org: o.org, ws: o.ws });
  if (!fs.existsSync(path.join(core, 'templates', 'workspace', 'dodd.config.yaml'))) throw new SetupError('not-a-core', `${core} is not a Dodd core (no templates/workspace)`);
  const kind = coreDist(core) === 'artifact' ? 'artifact' : fs.existsSync(path.join(core, '.git')) ? 'git' : 'source';
  const version = JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf8')).version;
  out(`Dodd ${version} (${kind}) on ${platform}, Node ${io.nodeVersion ?? process.versions.node}.`);
  const catalog = JSON.parse(fs.readFileSync(path.join(core, 'packages', 'core-lib', 'src', 'pack-catalog.json'), 'utf8')).packs;
  const unknown = (o.packs ?? []).filter((id) => !Object.hasOwn(catalog, id));
  if (unknown.length) throw new SetupError('usage', `--packs: no pack ${unknown.join(', ')} in the catalog (known: ${Object.keys(catalog).join(', ')})`);

  // 2. The org folder and the core in it.
  // A broken record is refused before anything is written (the CLI's forwarder trusts it).
  const installs = readInstalls(L.installs);
  if (fs.statSync(L.org, { throwIfNoEntry: false })?.isDirectory() === false) throw new SetupError('org-not-folder', `${L.org} is a file, not a folder: pick another with --org <folder>.`);
  // The org holds the core only as <org>/dodd-core (or that link's release folder in versions/).
  const coreReal = real(core);
  const linkStat = fs.lstatSync(L.coreLink, { throwIfNoEntry: false });
  if (within(L.org, coreReal)) throw new SetupError('org-in-core', `${L.org} is this core's folder or inside it; the org folder holds the core as dodd-core, beside the workspace. Pick another with --org <folder>.`);
  if (within(coreReal, L.org) && !(linkStat && samePath(L.coreLink, core))) {
    const release = within(coreReal, path.join(L.org, 'versions'));
    throw new SetupError('org-contains-core', release
      ? `This core is a release folder in ${path.join(L.org, 'versions')}, but ${L.coreLink} does not link to it: run setup through ${L.coreLink}, or reinstall with npx @dodd-zone/dodd@latest setup --org ${L.org}.`
      : `This core (${coreReal}) is inside ${L.org} but is not its dodd-core: move the clone to ${L.coreLink}, or pick another folder with --org <folder>.`);
  }
  if (within(L.ws, coreReal)) throw new SetupError('workspace-in-core', `${L.ws} is inside this core; pick another with --ws <org>/<name>.`);
  // By real path too: a link named like a workspace may lead into versions/ or packages/.
  for (const name of RESERVED.slice(1)) {
    if (within(L.ws, path.join(L.org, name))) throw new SetupError('workspace-reserved', `${L.ws} leads into the org's ${name} folder; pick another with --ws <org>/<name>.`);
  }
  const orgState = classifyOrg(L.org);
  if (orgState === 'other') {
    const msg = `${L.org} exists and is not a Dodd org folder.`;
    const ok = o.yes ? !!o.org : await io.ask(`${msg} Set Dodd up in it anyway?`, false);
    if (!ok) throw new SetupError('org-not-dodd', `${msg} Pick another folder with --org <folder>${o.yes ? ', or name this one with --org to use it' : ''}.`);
  }
  // Holding this core is no proof of an org: a clone at ~/Downloads/dodd-core would make ~/Downloads one.
  if (orgState === 'org' && !o.org && !recorded(installs, L.org) && !fs.existsSync(path.join(L.org, 'versions', 'state.json'))) {
    const msg = `${L.org} holds this core but is not a recorded Dodd org.`;
    if (o.yes) throw new SetupError('org-unproven', `${msg} Name it with --org to use it (the workspace goes in ${L.ws}), or pick another folder.`);
    if (!(await io.ask(`${msg} Use it as the org folder (the workspace goes in ${L.ws})?`, true))) throw new SetupError('cancelled', 'Setup cancelled; pick the org folder with --org <folder>.');
  }
  fs.mkdirSync(L.org, { recursive: true });
  if (!linkStat) {
    // A clone elsewhere: <org>/dodd-core links to it, so the stock launchers find it.
    if (!(await yesNo(`Link ${L.coreLink} to this core (${core})?`, true))) throw new SetupError('cancelled', 'Setup cancelled: the workspace needs the core at ../dodd-core.');
    fs.symlinkSync(core, L.coreLink, platform === 'win32' ? 'junction' : 'dir');
    out(`Linked ${L.coreLink} -> ${core}`);
  } else if (!fs.existsSync(L.coreLink)) {
    throw new SetupError('org-broken-core-link', `${L.coreLink} links to a folder that no longer exists: remove the link, then run setup again.`);
  } else if (!samePath(L.coreLink, core)) {
    throw new SetupError('org-has-other-core', `${L.coreLink} is another core than this one (${core}). Run that core's setup, or pick another folder with --org.`);
  }

  // 3. The workspace: create what is missing, keep what is there.
  const wsState = fs.existsSync(L.ws) ? (fs.existsSync(path.join(L.ws, 'dodd.config.yaml')) ? 'workspace' : fs.readdirSync(L.ws).length ? 'other' : 'empty') : 'missing';
  if (wsState === 'other') {
    const msg = `${L.ws} exists and is not a Dodd workspace.`;
    const ok = o.yes ? !!o.ws : await io.ask(`${msg} Add the workspace files to it (nothing there is replaced)?`, false);
    if (!ok) throw new SetupError('workspace-not-dodd', `${msg} Pick another folder with --ws <org>/<name>.`);
  }
  let name = o.name;
  if (!name && wsState !== 'workspace') {
    let fallback = 'Dodd user';
    try { fallback = os.userInfo().username || fallback; } catch { /* no user name */ }
    name = o.yes ? fallback : String(await io.ask('Your name (for dodd.config.yaml)', fallback)).trim() || fallback;
  }
  const files = planWorkspace({ core, ws: L.ws, marketplace: L.marketplace, name, home });
  const create = files.filter((f) => f.state === 'create');
  // Files the user is expected to edit are not worth a notice; a changed launcher or template is.
  const kept = files.filter((f) => f.state === 'kept' && !USER_FILES.has(f.rel));
  // A hand-copied template still has the marketplace placeholder: fill it in place (the only edit to an existing file).
  const settings = path.join(L.ws, '.claude', 'settings.json');
  const placeholder = kept.some((f) => f.rel === '.claude/settings.json') && fs.readFileSync(settings, 'utf8').includes(MARKETPLACE_PLACEHOLDER);
  if (create.length || placeholder) {
    const what = [create.length && `create ${create.length} file(s)`, placeholder && 'fill the core path in .claude/settings.json'].filter(Boolean).join(' and ');
    if (!(await yesNo(`${wsState === 'workspace' ? 'Update the workspace' : 'Create the workspace'} ${L.ws}: ${what}?`, true))) throw new SetupError('cancelled', 'Setup cancelled; nothing was written to the workspace.');
    for (const f of create) writeAtomic(path.join(L.ws, ...f.rel.split('/')), f.text, f.rel.endsWith('.sh') ? 0o755 : undefined);
    if (placeholder) writeAtomic(settings, fs.readFileSync(settings, 'utf8').replace(JSON.stringify(MARKETPLACE_PLACEHOLDER), () => JSON.stringify(L.marketplace)));
    out(`Workspace ${L.ws}: ${create.length} file(s) created${placeholder ? ', core path filled in .claude/settings.json' : ''}.`);
  } else out(`Workspace ${L.ws}: already complete.`);
  if (kept.length) out(`Kept your version of: ${kept.map((f) => f.rel).join(', ')}`);
  for (const f of files) if (f.state === 'newer' || f.state === 'waiting') out(`Dodd's rules: ${f.text}${f.state === 'newer' ? '.' : ''}`);

  // 4. git init for the workspace (its own history; .gitignore keeps secrets and state out).
  const gitAvailable = io.gitAvailable ?? gitOk(['--version']).status === 0;
  if (gitAvailable && o.git !== false && gitOk(['rev-parse', '--is-inside-work-tree'], L.ws).status !== 0) {
    if (o.git || (await yesNo('Make the workspace a git repository (git init) for your content history?', true))) {
      // On main, the only branch commit-content commits to, whatever init.defaultBranch says. Not `init -b`: Git before
      // 2.28 doesn't know it. A .git that was there already (one that Git can't read) keeps its branch.
      const old = !!process.env.GIT_DIR || fs.existsSync(path.join(L.ws, '.git'));
      let r = gitOk(['init', '--quiet'], L.ws);
      if (r.status === 0 && !old) r = gitOk(['symbolic-ref', 'HEAD', 'refs/heads/main'], L.ws);
      out(r.status === 0 ? 'git init: done (nothing committed yet).' : `git init failed: ${(r.stderr || '').trim()}`);
    }
  }

  // 5. Record the install for the npm CLI's `dodd` forwarder.
  recordInstall(L.installs, { org: L.org, ws: L.ws, kind, version });
  out(`Recorded ${L.org} in ${L.installs}.`);

  // 6. Packs, the existing git way (`dodd packs install`), which needs the versions layout.
  const childEnv = { ...env, DODD_HOME: L.ws, DODD_CORE: L.coreLink };

  // A release artifact ships better-sqlite3 built for the release's Node. On another Node ABI the first
  // `dodd start` repairs it; do it now, so doctor, the jobs and the packs work before that start too. The
  // repair is recorded in the install receipt (`repaired`), as the core's own artifact install does. Its output is
  // shown as it comes: the download can take two minutes.
  let native = null;
  if (kind === 'artifact') {
    native = ensureNativeRecorded(core, () => run(path.join(core, 'ops', 'scripts', 'ensure-native.mjs'), [], { env: childEnv }).status);
    if (native.status !== 0) out(`Native SQLite: better-sqlite3 does not load on Node ${io.nodeVersion ?? process.versions.node} yet; run node ${path.join(core, 'ops', 'scripts', 'ensure-native.mjs')} (dodd start runs it too).`);
    else if (native.recorded) out(`Native SQLite: better-sqlite3 rebuilt for Node ${io.nodeVersion ?? process.versions.node}; recorded in the install receipt.`);
    if (native.note) out(`Native SQLite: ${native.note}.`);
  }
  const missing = await installPacks({ o, io, run, out, core, L, childEnv, gitAvailable, catalog });

  // 7. Harness sync: preview each change and apply it only with a yes.
  const unfinished = await syncHarnesses({ o, io, run, out, core, L, childEnv, home });
  // A script sees that the person has to act.
  const done = unfinished.length || missing.some((m) => m.why !== 'system' || o.packs) ? 1 : 0;

  for (const [why, help] of Object.entries(PACK_HELP)) {
    const ids = missing.filter((m) => m.why === why).map((m) => m.id);
    if (ids.length) out(`${why === 'system' ? 'Not installed' : 'Not finished'}: ${ids.length === 1 ? 'the pack' : 'the packs'} ${ids.join(', ')}. ${help(ids.length === 1)}`);
  }

  // 8. Start the dashboard. DODD_NO_BROWSER=1 never opens a browser or starts a dashboard: print the URL.
  const launcher = platform === 'win32' ? path.join(L.ws, 'start.bat') : path.join(L.ws, 'start.sh');
  const later = () => { for (const line of commandLines({ kind, L })) out(line); };
  if (!o.start) { out(`${done ? '' : 'Done. '}Start the dashboard with ${launcher}, then open ${PROD_URL}.`); later(); return done; }
  if (noBrowser(env)) { out(`${done ? '' : 'Done. '}DODD_NO_BROWSER is set, so nothing was started: run ${launcher}, then open ${PROD_URL}.`); later(); return done; }
  // The start would only ask for the same file again, for two more minutes and without a line.
  if (native && native.status !== 0) { out(`The dashboard was not started: it needs better-sqlite3 (see above). Run setup again when that is solved, or ${launcher}.`); return 1; }
  out(`Starting the dashboard (${PROD_URL}).`);
  const started = run(path.join(core, 'ops', 'scripts', 'dodd.mjs'), ['open', '--ws', L.ws, '--core', L.coreLink], { env: childEnv }).status;
  // After a start that failed its own message is the last thing to read.
  if (!started) later();
  return started || done;
}

/** The last lines: how to stop and start Dodd. After npx there is no command `dodd` yet, and Dodd's own texts use it. A clone is run by its
 *  script: npm's `dodd` is for installed releases. */
function commandLines({ kind, L }) {
  const npx = kind === 'artifact';
  // In double quotes always: Git Bash drops the backslashes of a bare Windows path.
  const [script, ws] = [path.join(L.coreLink, 'ops', 'scripts', 'dodd.mjs'), L.ws].map((p) => quoteCommandArg(p, { quotes: 'double' }));
  const command = (action) => (npx ? `npx @dodd-zone/dodd@latest ${action}` : `node ${script} ${action} --ws ${ws}`);
  return [
    `To stop Dodd: ${command('stop')}`,
    `To start it again: ${command('start --background')}`,
    npx ? 'Dodd\'s texts write "dodd" for "npx @dodd-zone/dodd@latest". To type it that way: npm install -g @dodd-zone/dodd (not needed; it can be refused where Node.js belongs to the system).'
      : 'Where Dodd\'s texts write "dodd <command>", type it like these two lines.',
  ];
}

/** What helps when a chosen pack is missing, by the reason. One that doesn't run on this system leaves nothing to do, so a person who
 *  picked it from the list is done. A script that named it with --packs still gets exit code 1: it counts on the pack being there. */
const PACK_HELP = {
  system: (one) => `${one ? "It isn't" : "They aren't"} made for this system, so there is nothing to do.`,
  git: () => 'Install Git, then run setup again.',
  source: (one) => `This core is a source install, where setup can't install packs: add ${one ? 'it' : 'them'} by hand (docs/setup.md, section 4).`,
  other: () => 'See the messages above, then run setup again.',
};

/** Installs the chosen packs. Returns the ones that are not in place afterwards, each with its reason (PACK_HELP). */
async function installPacks({ o, io, run, out, core, L, childEnv, gitAvailable, catalog }) {
  const free = Object.entries(catalog).filter(([, e]) => !fs.existsSync(path.join(L.org, 'packages', e.repo)));
  if ((o.packs && !o.packs.length) || (o.yes && !o.packs) || (!o.packs && !free.length)) return [];
  const inLayout = io.inLayout ?? versionInfo(core);
  if (!inLayout || !gitAvailable) {
    out(`Packs: ${inLayout ? 'git is not installed' : 'this core is not in the versions layout'}, so packs install by hand for now (docs/setup.md §4). Catalog: ${free.map(([id]) => id).join(', ')}.`);
    // Git alone doesn't help a source install.
    return (o.packs ?? []).filter((id) => free.some(([other]) => other === id)).map((id) => ({ id, why: inLayout ? 'git' : 'source' }));
  }
  let ids = o.packs;
  if (!ids) {
    out(`Packs from the catalog (what each one does: "Packs" in ${path.join(L.coreLink, 'README.md')}):`);
    free.forEach(([id, e], i) => out(`  ${i + 1}. ${id} (${e.repo})`));
    const answer = String(await io.ask('Packs to install (numbers or ids, comma-separated; empty for none)', '')).trim();
    ids = answer ? answer.split(',').map((s) => s.trim()).filter(Boolean).map((s) => (/^\d+$/.test(s) ? free[Number(s) - 1]?.[0] ?? s : s)) : [];
  }
  // Loaded here: pack-host needs the core's node_modules, which a fresh clone has only after its first start.
  const { TRUSTED_SOURCES } = await import('../../packages/core-lib/src/pack-host.mjs');
  const missing = [];
  for (const id of ids) {
    const entry = catalog[id];
    const source = TRUSTED_SOURCES[entry?.source];
    if (!entry || !source) { out(`Packs: skipped ${id} (not in the catalog).`); missing.push({ id, why: 'other' }); continue; }
    const dir = path.join(L.org, 'packages', entry.repo);
    let root = null;
    if (fs.existsSync(dir)) out(`Packs: ${id} is already installed.`);
    else {
      const url = `https://${source.host}/${source.owner}/${entry.repo}.git`;
      const r = run(path.join(core, 'ops', 'scripts', 'packs.mjs'), ['install', id, '--ws', L.ws, '--core', L.coreLink, '--url', url, '--yes'], { env: childEnv, capture: true });
      out(r.stdout.trimEnd());
      if (r.status !== 0) {
        out(`Packs: ${id} was not installed: ${r.stderr.trim()}`);
        missing.push({ id, why: /^platform-unsupported: /m.test(r.stderr) ? 'system' : 'other' }); // the code planInstall refuses with
        continue;
      }
      root = r.stdout.match(/moduleRoots[^\n]*\n\s+- (\S+)/)?.[1] ?? null;
    }
    if (!root && fs.existsSync(path.join(dir, 'modules'))) root = `../packages/${entry.repo}/modules`;
    try {
      if (root && addModuleRoot(core, L.ws, root)) out(`Packs: added ${root} to moduleRoots.`);
    } catch { out(`Packs: moduleRoots was not changed; add ${root} to it yourself.`); missing.push({ id, why: 'other' }); }
    const fragment = path.join(L.org, 'packages', entry.repo, 'CLAUDE.fragment.md');
    const md = path.join(L.ws, 'CLAUDE.md');
    const line = `@../packages/${entry.repo}/CLAUDE.fragment.md`;
    if (fs.existsSync(fragment) && fs.existsSync(md) && !fs.readFileSync(md, 'utf8').includes(line)) {
      fs.appendFileSync(md, `\n${line}\n`);
      out(`Packs: added ${line} to CLAUDE.md.`);
    }
  }
  return missing;
}

async function syncHarnesses({ o, io, run, out, core, L, childEnv, home }) {
  const env = io.env ?? process.env;
  const detected = Object.keys(HARNESSES).filter((h) => HARNESSES[h].homes(env, home).some((d) => d && fs.existsSync(d)));
  const chosen = o.sync ?? detected;
  if (!o.sync && !detected.length) {
    // In double quotes always: Git Bash drops the backslashes of a bare Windows path.
    const command = [path.join(L.coreLink, 'ops', 'scripts', 'dodd.mjs'), L.ws].map((p) => quoteCommandArg(p, { quotes: 'double' }));
    out('No agent found: looked for the settings folders of Claude Code, Codex and Antigravity.');
    out(`When you have installed one, start it once, then connect it: node ${command[0]} sync claude-code --ws ${command[1]} (or sync codex, sync antigravity).`);
  }
  const unfinished = [];
  for (const h of chosen) {
    const { script, apply } = HARNESSES[h];
    const file = path.join(core, 'ops', 'scripts', `${script}.mjs`);
    const base = ['--ws', L.ws, '--core', L.coreLink];
    if (run(file, [...base, '--check'], { env: childEnv, capture: true }).status === 0) { out(`${h}: already set up for this workspace.`); continue; }
    // --yes changes harness config only for harnesses --sync names (F10: explicit consent).
    if (o.yes && !o.sync) { out(`${h}: not changed (--yes without --sync). Preview with: node ${file} --dry-run --ws ${L.ws}`); continue; }
    out(`${h}: the changes ${script} would make:`);
    const preview = run(file, [...base, '--dry-run'], { env: childEnv });
    // One file that must be left alone doesn't hold back the others: the sync names it and writes the rest.
    if (preview.status !== 0) out(`${h}: the preview reports a problem (exit ${preview.status}), see above. What it could read can still be applied.`);
    if (!(await confirm(o, io, `Apply these ${h} changes?`, true))) { out(`${h}: not changed.`); continue; }
    const r = run(file, [...base, ...apply], { env: childEnv });
    out(r.status === 0 ? `${h}: done.` : `${h}: ${script} failed (exit ${r.status}).`);
    if (r.status !== 0) unfinished.push(h);
  }
  if (unfinished.length) out(`Not finished: ${unfinished.join(', ')}. See the messages above, then run ${unfinished.length === 1 ? 'its sync' : 'their syncs'} again.`);
  return unfinished;
}
/** A question; --yes takes its default. */
const confirm = async (o, io, q, def) => (o.yes ? def : io.ask(q, def));

async function terminalAsk(rl, question, def) {
  const hint = typeof def === 'boolean' ? (def ? ' [Y/n] ' : ' [y/N] ') : def ? ` [${def}] ` : ' ';
  const a = (await rl.question(question + hint)).trim();
  if (typeof def !== 'boolean') return a || def;
  return a ? /^y(es)?$/i.test(a) : def;
}

export async function main(argv, io = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(`${e.message}\n${USAGE}`); return 2; }
  if (o.help) { console.log(USAGE); return 0; }
  if (!o.yes && !process.stdin.isTTY && !io.ask) { console.error('setup asks questions: run it in a terminal, or pass --yes.'); return 2; }
  const rl = io.ask ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await setup(o, { ask: (q, d) => terminalAsk(rl, q, d), ...io });
  } catch (e) {
    if (!(e instanceof SetupError)) throw e;
    console.error(`setup: ${e.message}`);
    return e.code === 'cancelled' ? 1 : 2;
  } finally { rl?.close(); }
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`setup failed: ${e.message}`); process.exitCode = 1; });
}
