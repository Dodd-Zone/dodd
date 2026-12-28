#!/usr/bin/env node
// Real entry-point smoke: run the CLI, hook and MCP entry points for real, in an isolated temporary
// workspace, and assert the exit code and the shape of the output. A unit test imports a module; a
// user runs the command. A missing import, a renamed export, a registry row without an action or a
// script that exits silently only shows up when the command itself runs.
//
//   node ops/scripts/entry-smoke.mjs [--entry <path>[,<path>]] [--list] [--json]
//
// Without --entry it runs all of them.
// Nothing runs against a real workspace: each entry gets a fresh workspace, home and temp folder
// under one new temporary folder (removed at the end), no network and no port.
//
// Exit 0 when every entry passes, 1 when one fails, 2 on a usage error.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { hostileEnv, judgeOutput, makeWorkspace, scratch } from './lib/hostile-fixtures.mjs';
import { ENTRY_SPECS, SKIPPED } from './lib/entry-smoke-specs.mjs';

export const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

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
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--entry' && argv[i + 1]) i++;
    else if (!['--list', '--json'].includes(argv[i])) { console.error(`entry-smoke: ${argv[i] === '--entry' ? '--entry needs a value' : `unknown option ${argv[i]}`}`); process.exit(2); }
  }
  if (argv.includes('--list')) {
    for (const [e, s] of Object.entries(ENTRY_SPECS)) console.log(`${e}\t${s.cases.map((c) => c.name).join(', ')}`);
    for (const [e, why] of Object.entries(SKIPPED)) console.log(`${e}\tskipped: ${why}`);
    return;
  }
  const entries = argv.includes('--entry') ? argv[argv.indexOf('--entry') + 1].split(',') : [...Object.keys(ENTRY_SPECS), ...Object.keys(SKIPPED)];
  for (const entry of entries) if (!(entry in ENTRY_SPECS) && !(entry in SKIPPED)) { console.error(`entry-smoke: no spec for ${entry} (see --list)`); process.exit(2); }
  const results = runEntries(entries);
  if (argv.includes('--json')) console.log(JSON.stringify({ results }, null, 2));
  else {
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
