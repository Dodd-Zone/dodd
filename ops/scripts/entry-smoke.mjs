#!/usr/bin/env node
// Real entry-point smoke: run every CLI, hook and MCP entry point a change can reach, for real,
// in an isolated temporary workspace, and assert its exit code and the shape of its output.
// A unit test imports a module; a user runs the command. A missing import, a renamed export, a
// registry row without an action or a script that exits silently only shows up when the
// command itself runs (core #21: the full `doctor` crashed on a missing import with two
// reviewers at 9/10).
//
//   node ops/scripts/entry-smoke.mjs [--base <ref>] [--files <a>,<b>] [--all] [--list] [--json] [--entry <path>[,<path>]]
//
// Which entry points: the files changed since --base (default origin/stage, plus uncommitted and
// untracked files), or --files, or --all. A changed file selects every entry point that imports
// it, directly or through other modules (a static import graph over ops/, packages/, services/,
// plugins/ and the control-plane scripts). A changed file that no entry point reaches selects
// nothing and is listed; a changed smoke spec or action registry selects the entries it names.
// Nothing runs against a real workspace: each entry gets a fresh workspace, home and temp folder
// under one new temporary folder (removed at the end), no network and no port.
//
// Exit 0 when every selected entry passes, 1 when one fails, 2 on a usage error.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { hostileEnv, judgeOutput, makeWorkspace, scratch } from './lib/hostile-fixtures.mjs';
import { ENTRY_SPECS, SKIPPED } from './lib/entry-smoke-specs.mjs';

export const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_DIRS = ['ops', 'packages', 'services', 'plugins', 'apps/control-plane/scripts'];
const EXT = ['.mjs', '.js', '.ts', '.tsx', '.cjs', '.mts', '.json'];
const SKIP_DIR = new Set(['node_modules', '.next', 'dist', '.turbo', '.git', 'fixtures']);

const rel = (p) => path.relative(CORE, p).replace(/\\/g, '/');

/** Every source file under the scanned folders, repo-relative. */
export function sourceFiles(root = CORE) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(path.join(d, e.name)); } else if (EXT.includes(path.extname(e.name))) out.push(path.relative(root, path.join(d, e.name)).replace(/\\/g, '/'));
    }
  };
  for (const d of SOURCE_DIRS) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
  return out;
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]|new URL\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url/g;

/** Resolve an import specifier from `file` to a repo-relative source file, or null. */
function resolveSpec(spec, file, known, packages) {
  if (spec.startsWith('.')) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    const stem = base.replace(/\.(m?js|cjs)$/, '');
    for (const c of [base, ...EXT.map((e) => base + e), ...EXT.map((e) => stem + e), ...EXT.map((e) => `${base}/index${e}`)]) if (known.has(c)) return c;
    return null;
  }
  const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
  const dir = packages.get(name);
  if (!dir) return null;
  // A workspace package: a changed file inside it reaches the importer.
  return `${dir}/`;
}

/** The source tree as it is on disk: its files, how to read one, and its package.json files. */
function diskSource(root) {
  const files = sourceFiles(root);
  const manifests = [];
  for (const top of ['packages', 'services', 'apps']) {
    if (!fs.existsSync(path.join(root, top))) continue;
    for (const d of fs.readdirSync(path.join(root, top))) if (fs.existsSync(path.join(root, top, d, 'package.json'))) manifests.push(`${top}/${d}/package.json`);
  }
  return { files, manifests, read: (p) => fs.readFileSync(path.join(root, p), 'utf8') };
}

/** The same, as of a git ref (one `git cat-file --batch` for every file): what the tree looked like before the change. */
export function gitSource(root, ref) {
  const ls = spawnSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', ref, '--', ...SOURCE_DIRS, 'packages', 'services', 'apps'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (ls.status !== 0) throw new Error(`git ls-tree ${ref} failed: ${ls.stderr.trim().slice(0, 200)}`);
  const listed = ls.stdout.split('\n').filter(Boolean);
  const files = listed.filter((p) => EXT.includes(path.posix.extname(p)) && SOURCE_DIRS.some((d) => p.startsWith(`${d}/`)) && !p.split('/').some((s) => SKIP_DIR.has(s)));
  const manifests = listed.filter((p) => /^(packages|services|apps)\/[^/]+\/package\.json$/.test(p));
  const want = [...files, ...manifests];
  const cat = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { input: want.map((p) => `${ref}:${p}`).join('\n') + '\n', maxBuffer: 1 << 29 });
  if (cat.status !== 0) throw new Error(`git cat-file ${ref} failed`);
  const texts = new Map();
  const buf = cat.stdout;
  let at = 0;
  for (const p of want) {
    const nl = buf.indexOf(10, at);
    const [, type, size] = buf.subarray(at, nl).toString('utf8').split(' ');
    at = nl + 1;
    if (type !== 'blob') continue; // missing or not a file
    texts.set(p, buf.subarray(at, at + Number(size)).toString('utf8'));
    at += Number(size) + 1;
  }
  return { files: files.filter((p) => texts.has(p)), manifests: manifests.filter((p) => texts.has(p)), read: (p) => texts.get(p) };
}

/** Workspace packages by name -> folder, from each package.json under packages/, services/ and apps/. */
function workspacePackages(src) {
  const m = new Map();
  for (const mf of src.manifests) {
    try { const j = JSON.parse(src.read(mf)); if (j.name) m.set(j.name, path.posix.dirname(mf)); } catch { /* not a package */ }
  }
  return m;
}

/** The reverse import graph: file -> the files that import it (a package name maps to its folder). */
export function reverseGraph(root = CORE, src = diskSource(root)) {
  const { files } = src;
  const known = new Set(files);
  const packages = workspacePackages(src);
  const rev = new Map();
  const add = (to, from) => { if (!rev.has(to)) rev.set(to, new Set()); rev.get(to).add(from); };
  for (const f of files) {
    if (f.endsWith('.json')) continue;
    const text = src.read(f);
    for (const m of text.matchAll(IMPORT)) {
      const target = resolveSpec(m[1] ?? m[2], f, known, packages);
      if (target) add(target, f);
    }
    // A json file read at run time by name (the action registry) is an edge too.
    for (const j of files.filter((x) => x.endsWith('.json') && text.includes(path.posix.basename(x)))) if (path.posix.dirname(j) === path.posix.dirname(f) || text.includes(`./${path.posix.relative(path.posix.dirname(f), j)}`)) add(j, f);
  }
  return { rev, files, packages };
}

/** Edges of two graphs together: a file's importers now and as of the base. */
function mergeGraphs(a, b) {
  const rev = new Map();
  for (const g of [a, b]) for (const [to, froms] of g) { if (!rev.has(to)) rev.set(to, new Set()); for (const x of froms) rev.get(to).add(x); }
  return rev;
}

/** Entry points reached by `changed` files: [{ entry, via }] for each spec'd or skipped entry. */
export function affectedEntries(changed, { root = CORE, all = false, base = null } = {}) {
  const entries = Object.keys({ ...ENTRY_SPECS, ...SKIPPED });
  if (all) return { entries: entries.map((entry) => ({ entry, via: '--all' })), unreached: [] };
  // The graph is the union of the head's edges and the base's: a module the change deleted or renamed still selects whoever imported it.
  const here = reverseGraph(root);
  const before = base ? gitSource(root, base) : null;
  const rev = before ? mergeGraphs(here.rev, reverseGraph(root, before).rev) : here.rev;
  // A package the change deleted still reaches its importers: its folder is a package dir as of the base too.
  const packageDirs = [...new Set([...workspacePackages(diskSource(root)).values(), ...(before ? workspacePackages(before).values() : [])])];
  const hits = new Map();
  const unreached = [];
  for (const c of changed.map((x) => x.replace(/\\/g, '/'))) {
    if (/^(docs|changelog)\//.test(c) || /\.(md|txt)$/.test(c) || /\.selftest\.|\.test\./.test(c)) continue;
    const seen = new Set();
    const queue = [c];
    // A changed file inside a workspace package reaches whoever imports the package.
    const pkgDir = packageDirs.find((d) => c.startsWith(`${d}/`));
    if (pkgDir) queue.push(`${pkgDir}/`);
    let reached = false;
    while (queue.length) {
      const f = queue.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      if (entries.includes(f)) { reached = true; if (!hits.has(f)) hits.set(f, c); }
      for (const up of rev.get(f) ?? []) queue.push(up);
    }
    if (c === 'ops/scripts/entry-smoke.mjs' || c === 'ops/scripts/lib/entry-smoke-specs.mjs') for (const e of entries) hits.set(e, c);
    else if (!reached) unreached.push(c);
  }
  return { entries: [...hits].map(([entry, via]) => ({ entry, via })).sort((a, b) => a.entry.localeCompare(b.entry)), unreached };
}

export function changedFiles(base, root = CORE) {
  const git = (...a) => spawnSync('git', ['-C', root, ...a], { encoding: 'utf8' });
  const diff = git('diff', '--name-only', '--no-renames', `${base}...HEAD`);
  if (diff.status !== 0) throw new Error(`git diff ${base}...HEAD failed: ${diff.stderr.trim().slice(0, 200)}`);
  const dirty = git('status', '--porcelain', '--no-renames', '--untracked-files=all').stdout.split('\n').map((l) => l.slice(3).trim().replace(/^"|"$/g, '')).filter(Boolean);
  return [...new Set([...diff.stdout.split('\n').filter(Boolean), ...dirty])];
}

/** What a spec's command sees: the paths of its isolated workspace, home and folders. */
function makeEnvironment(label) {
  const s = scratch(`smoke-${label.replace(/[^a-z0-9]+/gi, '-').slice(0, 20)}`);
  const ws = path.join(s.dir, 'workspace');
  makeWorkspace(ws);
  const home = path.join(s.dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const env = hostileEnv(ws, {
    extra: { HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), TMPDIR: s.dir, GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex'), NO_COLOR: '1' },
  });
  return { dir: s.dir, ws, home, env, core: CORE, dispose: s.dispose };
}

/** Run one spec case; returns { ok, status, problems, ms }. */
export function runCase(entry, c) {
  const e = makeEnvironment(entry);
  const t0 = Date.now();
  const problems = [];
  try {
    if (c.setup) c.setup(e);
    const script = path.resolve(CORE, entry);
    const args = typeof c.args === 'function' ? c.args(e) : c.args;
    const r = spawnSync(process.execPath, [script, ...args], { cwd: c.cwd ? c.cwd(e) : e.dir, env: { ...e.env, ...(c.env ? c.env(e) : {}) }, input: c.stdin ?? '', encoding: 'utf8', timeout: c.timeoutMs ?? 120_000, maxBuffer: 1 << 26 });
    const out = (r.stdout ?? '') + (r.stderr ?? '');
    if (r.error) problems.push(`could not run: ${r.error.code ?? r.error.message}`);
    else {
      const codes = c.exit ?? [0];
      if (!codes.includes(r.status)) problems.push(`exit ${r.status}, expected ${codes.join(' or ')}`);
      // A silent exit 0 is how a broken main-module check or an unawaited failure looks.
      if (!c.mayBeSilent && !r.stdout.trim() && !r.stderr.trim()) problems.push('printed nothing');
      for (const p of judgeOutput(out, { allowStack: c.allowStack })) problems.push(p);
      if (c.json) {
        let parsed = null;
        try { parsed = JSON.parse(r.stdout); } catch { problems.push('stdout is not JSON'); }
        // null, a number or an array is JSON but not what these commands promise (and "k in null" would throw)
        if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) { problems.push('stdout is JSON but not an object'); parsed = null; } else if (parsed === null && !problems.includes('stdout is not JSON')) problems.push('stdout is JSON null, not an object');
        for (const k of c.json) if (parsed && !(k in parsed)) problems.push(`JSON has no "${k}"`);
      }
      if (c.stdout && !c.stdout.test(r.stdout)) problems.push(`stdout does not match ${c.stdout}`);
      if (c.stderr && !c.stderr.test(r.stderr)) problems.push(`stderr does not match ${c.stderr}`);
      if (c.after) for (const p of c.after(e, r) ?? []) problems.push(p);
    }
    return { ok: problems.length === 0, status: r.status, problems, ms: Date.now() - t0, tail: out.slice(-300) };
  } catch (err) {
    return { ok: false, status: null, problems: [`harness error: ${err.message}`], ms: Date.now() - t0, tail: '' };
  } finally {
    e.dispose();
  }
}

export function runEntries(entries) {
  const results = [];
  for (const entry of entries) {
    const spec = ENTRY_SPECS[entry];
    if (!spec) { results.push({ entry, name: '-', skipped: SKIPPED[entry], ok: true, problems: [], ms: 0 }); continue; }
    if (spec.platforms && !spec.platforms.includes(process.platform)) { results.push({ entry, name: '-', skipped: `only on ${spec.platforms.join(', ')}`, ok: true, problems: [], ms: 0 }); continue; }
    for (const c of spec.cases) results.push({ entry, name: c.name, ...runCase(entry, c) });
  }
  return results;
}

function main() {
  const argv = process.argv.slice(2);
  const valued = new Set(['--base', '--files', '--entry']);
  const flags = new Set(['--all', '--list', '--json']);
  for (let i = 0; i < argv.length; i++) {
    if (valued.has(argv[i])) { if (!argv[i + 1]) { console.error(`entry-smoke: ${argv[i]} needs a value`); process.exit(2); } i++; } else if (!flags.has(argv[i])) { console.error(`entry-smoke: unknown option ${argv[i]}`); process.exit(2); }
  }
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--list')) {
    for (const [e, s] of Object.entries(ENTRY_SPECS)) console.log(`${e}\t${s.cases.map((c) => c.name).join(', ')}`);
    for (const [e, why] of Object.entries(SKIPPED)) console.log(`${e}\tskipped: ${why}`);
    return;
  }
  let selection;
  let basis;
  if (opt('--entry')) {
    selection = { entries: opt('--entry').split(',').map((entry) => ({ entry, via: '--entry' })), unreached: [] };
    basis = '--entry';
    for (const { entry } of selection.entries) if (!(entry in ENTRY_SPECS) && !(entry in SKIPPED)) { console.error(`entry-smoke: no spec for ${entry} (see --list)`); process.exit(2); }
  } else {
    let changed = [];
    if (!argv.includes('--all')) {
      try { changed = opt('--files') ? opt('--files').split(',').filter(Boolean) : changedFiles(opt('--base') ?? 'origin/stage'); } catch (e) { console.error(`entry-smoke: ${e.message}`); process.exit(2); }
    }
    let mergeBase = null;
    if (!argv.includes('--all') && !opt('--files')) {
      const mb = spawnSync('git', ['-C', CORE, 'merge-base', opt('--base') ?? 'origin/stage', 'HEAD'], { encoding: 'utf8' });
      mergeBase = mb.status === 0 ? mb.stdout.trim() : null;
    }
    selection = affectedEntries(changed, { all: argv.includes('--all'), base: mergeBase });
    basis = argv.includes('--all') ? 'all entry points' : `${changed.length} changed file(s)`;
  }
  const results = runEntries(selection.entries.map((x) => x.entry));
  if (argv.includes('--json')) console.log(JSON.stringify({ basis, selection, results }, null, 2));
  else {
    console.log(`entry-smoke: ${selection.entries.length} entry point(s) from ${basis}${selection.unreached.length ? `; no entry point reaches: ${selection.unreached.slice(0, 8).join(', ')}${selection.unreached.length > 8 ? ', ...' : ''}` : ''}`);
    for (const r of results) {
      console.log(`${r.skipped ? 'skip' : r.ok ? 'ok  ' : 'FAIL'} ${r.entry} ${r.name === '-' ? '' : `[${r.name}] `}${r.skipped ? `(${r.skipped})` : `(${(r.ms / 1000).toFixed(1)}s)`}`);
      for (const p of r.problems) console.log(`       - ${p}`);
      if (!r.ok && r.tail) console.log(`       output ends: ${JSON.stringify(r.tail)}`);
    }
    const bad = results.filter((r) => !r.ok).length;
    console.log(`entry-smoke: ${results.filter((r) => r.ok && !r.skipped).length} passed, ${bad} failed, ${results.filter((r) => r.skipped).length} skipped`);
  }
  process.exit(results.some((r) => !r.ok) ? 1 : 0);
}

if (isMainModule(import.meta.url)) main();
