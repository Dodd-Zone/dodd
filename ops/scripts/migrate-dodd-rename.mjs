#!/usr/bin/env node
// Migrate a workspace from Jarvis names to Dodd names (core 0.2.0). Run it after
// updating the core; the core keeps reading the old names until this runs.
//
//   node ops/scripts/migrate-dodd-rename.mjs --ws <workspace> [--user] [--keep <text>]... [--apply]
//   node ops/scripts/migrate-dodd-rename.mjs --rollback <backup folder>/manifest.json
//
// Without --apply it only prints what it would change. With --apply it refuses to
// run while the dashboard (or, with --user, Claude Code) is running, backs up every
// file first and writes <backup>/manifest.json for --rollback.
//
// In the workspace:
//   - jarvis.config.yaml -> dodd.config.yaml, .jarvis/ -> .dodd/
//   - the jarvis-improve-weekly job becomes dodd-improve-weekly: its config key,
//     run history, log and prompt files, and its reports folder in content/ops-runs/
//   - names in CLAUDE.md, *.bat, content.yaml and .claude/*.json (JARVIS_* variables,
//     the jarvis plugin and marketplace keys, prose)
//   - run-jarvis.bat (if any) -> open.bat, which calls <core>/apps/control-plane/open.bat;
//     desktop shortcuts to it follow
// With --user (it changes every Claude Code session on this PC):
//   - ~/.claude/settings.json: JARVIS_* env keys, the jarvis marketplace and plugin keys
//   - ~/.claude.json: the MCP server registered as jarvis becomes dodd (launcher
//     dodd-mcp.mjs, DODD_* env); mcp__jarvis__ permissions become mcp__dodd__
//
// Folder paths are never changed here: moving folders is move-workspace.mjs's job.
// Content history (session logs, missions) is left as written. --keep <text>
// protects a string from renaming (for example a GitHub repo name).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openSqlite } from './lib/sqlite.mjs';
import { fileURLToPath } from 'node:url';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const opts = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
const fail = (msg) => { console.error(`migrate-dodd-rename: ${msg}`); process.exit(2); };

const APPLY = flag('--apply');
const USER = flag('--user');
const HOME = opt('--home') ? path.resolve(opt('--home')) : os.homedir();
const exists = (p) => fs.existsSync(p);

// The job renamed in 0.2.0, by old name.
const JOBS = { 'jarvis-improve-weekly': 'dodd-improve-weekly' };

// ------------------------------------------------------------------ backups

let backupDir = null;
const manifest = { version: 1, createdAt: new Date().toISOString(), renames: [], files: [], created: [] };
const backedUp = new Set();
const save = () => backupDir && fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
function backup(p) {
  if (!APPLY || backedUp.has(p.toLowerCase())) return;
  backedUp.add(p.toLowerCase());
  const dest = path.join(backupDir, 'files', `${String(manifest.files.length).padStart(5, '0')}-${path.basename(p)}`);
  fs.copyFileSync(p, dest);
  manifest.files.push({ path: p, backup: dest });
  save();
}
function rename(src, dst) {
  fs.renameSync(src, dst);
  manifest.renames.push({ src, dst });
  save();
}
function write(p, text) {
  if (exists(p)) backup(p);
  else { manifest.created.push(p); save(); }
  const tmp = `${p}.migrate-tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}

if (opt('--rollback')) {
  const mf = JSON.parse(fs.readFileSync(opt('--rollback'), 'utf8'));
  for (const f of mf.files) fs.copyFileSync(f.backup, f.path);
  for (const r of [...mf.renames].reverse()) fs.renameSync(r.dst, r.src);
  for (const c of mf.created) fs.rmSync(c, { force: true });
  console.log(`rolled back: ${mf.files.length} file(s) restored, ${mf.renames.length} rename(s) undone, ${mf.created.length} new file(s) removed`);
  process.exit(0);
}

const WS = path.resolve(opt('--ws') || process.env.DODD_HOME || process.env.JARVIS_HOME || fail('pass --ws <workspace>'));
if (!exists(path.join(WS, 'content'))) fail(`${WS} has no content/ folder; is it a workspace?`);

// ------------------------------------------------------------------ name rules

// Most specific first; the same order as the core's own rename.
const RULES = [
  [/JARVIS_/g, 'DODD_'],
  [/jarvis\.config\.yaml/g, 'dodd.config.yaml'],
  [/jarvis\.module\.yaml/g, 'dodd.module.yaml'],
  [/\.jarvis(?![A-Za-z0-9_-])/g, '.dodd'],
  [/jarvis-improve/g, 'dodd-improve'],
  [/jarvis-mcp/g, 'dodd-mcp'],
  [/jarvis-core/g, 'dodd-core'],
  [/mcp__jarvis__/g, 'mcp__dodd__'],
  [/jarvis@jarvis/g, 'dodd@dodd'],
  [/JARVIS/g, 'DODD'],
  [/Jarvis/g, 'Dodd'],
  [/jarvis/g, 'dodd'],
];
// Never renamed: ids, folders that keep their name, folder paths (move-workspace
// changes those), URLs, blocks other tools manage, and anything passed with --keep.
const PROTECT = [
  /<!--\s*[A-Z0-9_-]+:START\s*-->[\s\S]*?<!--\s*[A-Z0-9_-]+:END\s*-->/g,
  /https?:\/\/[^\s"'`)<>]+/g,
  /(?:[A-Za-z]:[\\/]|\/[a-z]\/|(?:\.\.[\\/])+|%~dp0)[^\s"'`)<>|]*/g,
  /[A-Za-z]--[A-Za-z0-9-]+/g,
  // Content paths and dated ids (missions, sessions) name existing folders.
  /(?<![A-Za-z0-9_.-])content\/[^\s"'`)<>|]*/g,
  /\b\d{4}-\d{2}-\d{2}-[a-z0-9-]+/g,
  /jarvis-(?:workspace|transfer|core-test|outside-repo)/g,
  ...opts('--keep').map((k) => new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')),
];

function renameText(text) {
  const kept = [];
  let t = text;
  for (const re of PROTECT) t = t.replace(re, (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
  let n = 0;
  for (const [re, rep] of RULES) t = t.replace(re, () => { n++; return rep; });
  // Restore protected text; an index may itself contain protected text.
  for (let i = 0; i < 3; i++) t = t.replace(/\u0000(\d+)\u0000/g, (_, k) => kept[Number(k)]);
  return { text: t, n };
}

// ------------------------------------------------------------------ preflight

function running() {
  const names = USER ? "@('claude.exe','codex.exe')" : '@()';
  const ps = [
    `$p = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -in ${names} -or ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'next dev|next start|control-plane|start-dashboard|supervisor-roles') } | ForEach-Object { "$($_.Name) $($_.ProcessId)" })`,
    "$l = Get-NetTCPConnection -LocalPort 38472 -State Listen -ErrorAction SilentlyContinue",
    "if ($l) { $p += \"dashboard (port 38472) $($l[0].OwningProcess)\" }",
    "$p -join \"`n\"",
  ].join('\n');
  const file = path.join(os.tmpdir(), `migrate-dodd-check-${process.pid}.ps1`);
  fs.writeFileSync(file, ps);
  try { return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' }).trim(); }
  finally { fs.rmSync(file, { force: true }); }
}

const report = [];
const note = (what, detail) => report.push([what, detail]);

for (const [a, b] of [['jarvis.config.yaml', 'dodd.config.yaml'], ['.jarvis', '.dodd']]) {
  if (exists(path.join(WS, a)) && exists(path.join(WS, b))) fail(`${WS} has both ${a} and ${b}. Keep the one in use, move the other away, and run this again.`);
}
if (APPLY && !flag('--allow-running')) {
  const busy = running();
  if (busy) fail(`close these first:\n${busy}`);
}
if (APPLY) {
  backupDir = path.resolve(opt('--backup') || path.join(WS, '..', `dodd-rename-backup-${manifest.createdAt.replace(/[:.]/g, '-')}`));
  fs.mkdirSync(path.join(backupDir, 'files'), { recursive: true });
  manifest.workspace = WS;
  save();
}

// ------------------------------------------------------------------ 1. workspace config

{
  const oldCfg = path.join(WS, 'jarvis.config.yaml');
  const cfg = exists(oldCfg) ? oldCfg : path.join(WS, 'dodd.config.yaml');
  if (exists(cfg)) {
    const r = renameText(fs.readFileSync(cfg, 'utf8'));
    if (APPLY) {
      if (cfg === oldCfg) rename(oldCfg, path.join(WS, 'dodd.config.yaml'));
      if (r.n) write(path.join(WS, 'dodd.config.yaml'), r.text);
    }
    note('workspace config', `${cfg === oldCfg ? 'jarvis.config.yaml -> dodd.config.yaml, ' : ''}${r.n} name(s) inside`);
  }
}

// ------------------------------------------------------------------ 2. state folder and the renamed job

{
  const oldState = path.join(WS, '.jarvis');
  const state = exists(oldState) ? oldState : path.join(WS, '.dodd');
  if (exists(state)) {
    const finalState = path.join(WS, '.dodd');
    if (APPLY && state === oldState) rename(oldState, finalState);
    const st = APPLY ? finalState : state;
    const moved = [];
    for (const [from, to] of Object.entries(JOBS)) {
      for (const [a, b] of [[path.join('jobs', 'logs', from), path.join('jobs', 'logs', to)], [path.join('jobs', 'prompts', `${from}.md`), path.join('jobs', 'prompts', `${to}.md`)], [path.join('jobs', from), path.join('jobs', to)]]) {
        if (exists(path.join(st, a)) && !exists(path.join(st, b))) {
          moved.push(a);
          if (APPLY) rename(path.join(st, a), path.join(st, b));
        }
      }
    }
    let rows = 0;
    const db = path.join(st, 'jobs', 'run-state.db');
    if (exists(db)) {
      const fixPath = (p) => {
        let r = p.replace(/([\\/])\.jarvis([\\/])/g, '$1.dodd$2');
        for (const [from, to] of Object.entries(JOBS)) r = r.replace(new RegExp(`([\\\\/])${from}([\\\\/])`, 'g'), `$1${to}$2`);
        return r;
      };
      const ro = await openSqlite(db, { readonly: true, core: CORE });
      const logRows = ro.all('select id, log_path from job_runs where log_path is not null').filter((r) => fixPath(r.log_path) !== r.log_path);
      const nameRows = Object.keys(JOBS).reduce((n, j) => n + ro.get('select count(*) n from job_runs where job_name = ?', j).n, 0);
      const stateRows = Object.keys(JOBS).filter((j) => ro.get('select 1 from jobs_state where job_name = ?', j));
      ro.close();
      rows = logRows.length + nameRows;
      if (APPLY && (rows || stateRows.length)) {
        backup(db);
        for (const side of ['-wal', '-shm']) if (exists(db + side)) backup(db + side);
        const w = await openSqlite(db, { core: CORE });
        w.transaction(() => {
          for (const r of logRows) w.run('update job_runs set log_path = ? where id = ?', fixPath(r.log_path), r.id);
          for (const [from, to] of Object.entries(JOBS)) {
            w.run('update job_runs set job_name = ? where job_name = ?', to, from);
            if (!w.get('select 1 from jobs_state where job_name = ?', to)) w.run('update jobs_state set job_name = ? where job_name = ?', to, from);
          }
        });
        w.close();
      }
    }
    note('state folder', `${state === oldState ? '.jarvis -> .dodd, ' : ''}${moved.length} job file(s) renamed, ${rows} run-history value(s)`);
  }
}

// ------------------------------------------------------------------ 3. the renamed job's reports

for (const [from, to] of Object.entries(JOBS)) {
  const a = path.join(WS, 'content', 'ops-runs', from);
  const b = path.join(WS, 'content', 'ops-runs', to);
  if (exists(a) && !exists(b)) {
    if (APPLY) rename(a, b);
    note('job reports', `content/ops-runs/${from} -> ${to}`);
  }
}

// ------------------------------------------------------------------ 4. names in workspace files

{
  const files = ['CLAUDE.md', 'AGENTS.md', 'content.yaml', 'views.yaml', path.join('.claude', 'settings.json'), path.join('.claude', 'settings.local.json'), path.join('.claude', 'launch.json')]
    .map((f) => path.join(WS, f));
  for (const f of fs.readdirSync(WS)) if (/\.(bat|cmd)$/i.test(f) && f.toLowerCase() !== 'run-jarvis.bat') files.push(path.join(WS, f));
  const changed = [];
  for (const f of files) {
    if (!exists(f)) continue;
    const r = renameText(fs.readFileSync(f, 'utf8'));
    if (!r.n) continue;
    if (f.endsWith('.json')) JSON.parse(r.text); // never write broken JSON
    changed.push(`${path.relative(WS, f)} (${r.n})`);
    if (APPLY) write(f, r.text);
  }
  note('workspace files', changed.join(', ') || 'none');

  // The state folder holds personal data and caches: ignore its new name too
  // (keeping the old line, in case a copy of .jarvis/ comes back).
  const gi = path.join(WS, '.gitignore');
  if (exists(gi)) {
    const text = fs.readFileSync(gi, 'utf8');
    if (/^\/?\.jarvis\/?\s*$/m.test(text) && !/^\/?\.dodd\/?\s*$/m.test(text)) {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const next = text.replace(/^(\/?)\.jarvis(\/?)\s*$/m, (line, a, b) => `${line}${eol}${a}.dodd${b}`);
      if (APPLY) write(gi, next);
      note('.gitignore', '.dodd/ added next to .jarvis/');
    }
  }
}

// ------------------------------------------------------------------ 5. launcher

{
  const startBat = path.join(WS, 'start.bat');
  const openBat = path.join(WS, 'open.bat');
  const oldLauncher = path.join(WS, 'run-jarvis.bat');
  if (!exists(openBat) && exists(startBat)) {
    // The core path start.bat uses, as written there (relative to %~dp0 or absolute).
    const m = /set\s+"(?:DODD|JARVIS)_CORE=([^"]+)"/i.exec(fs.readFileSync(startBat, 'utf8'));
    const core = m ? m[1] : '%~dp0..\\dodd';
    const stub = [
      '@echo off',
      'setlocal',
      'REM Open Dodd in the browser, starting it first when it is not running (point a',
      'REM desktop shortcut here). start.bat restarts it instead.',
      'set "DODD_HOME=%~dp0"',
      'if "%DODD_HOME:~-1%"=="\\" set "DODD_HOME=%DODD_HOME:~0,-1%"',
      `set "DODD_CORE=${core}"`,
      'call "%DODD_CORE%\\apps\\control-plane\\open.bat"',
      '',
    ].join('\r\n');
    if (APPLY) write(openBat, stub);
    note('launcher', `open.bat created${exists(oldLauncher) ? '; run-jarvis.bat removed' : ''}`);
    if (exists(oldLauncher)) {
      // Shortcuts store the long form of a path; compare with both spellings.
      const froms = [...new Set([oldLauncher, fs.realpathSync.native(oldLauncher)])];
      if (APPLY) { backup(oldLauncher); fs.rmSync(oldLauncher); }
      retargetShortcuts(froms, openBat);
    }
  }
}

function retargetShortcuts(froms, to) {
  const from = froms.join('|');
  const desktops = [path.join(HOME, 'Desktop')];
  if (!opt('--home')) {
    try {
      const d = execFileSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"], { encoding: 'utf8' }).trim();
      if (d) desktops.push(d);
    } catch { /* default only */ }
  }
  const lnks = [...new Set(desktops)].flatMap((d) => { try { return fs.readdirSync(d).filter((f) => /\.lnk$/i.test(f)).map((f) => path.join(d, f)); } catch { return []; } });
  if (!lnks.length) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-lnk-'));
  try {
    fs.writeFileSync(path.join(tmp, 'list.txt'), lnks.join('\n'));
    fs.writeFileSync(path.join(tmp, 'go.ps1'), [
      'param([string]$List, [string]$From, [string]$To, [string]$Apply)',
      '$sh = New-Object -ComObject WScript.Shell',
      'foreach ($p in (Get-Content -LiteralPath $List)) {',
      '  $l = $sh.CreateShortcut($p)',
      '  if (($From -split "\\|") -icontains $l.TargetPath) { $p; if ($Apply -eq "1") { $l.TargetPath = $To; $l.Save() } }',
      '}',
    ].join('\n'));
    const hits = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'go.ps1'), '-List', path.join(tmp, 'list.txt'), '-From', from, '-To', to, '-Apply', '0'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
    if (!hits.length) return;
    if (APPLY) {
      for (const h of hits) backup(h);
      execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'go.ps1'), '-List', path.join(tmp, 'list.txt'), '-From', from, '-To', to, '-Apply', '1']);
    }
    note('desktop shortcuts', hits.map((h) => path.basename(h)).join(', '));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ 6. user-level Claude settings (--user)

if (USER) {
  const settings = path.join(HOME, '.claude', 'settings.json');
  if (exists(settings)) {
    const r = renameText(fs.readFileSync(settings, 'utf8'));
    if (r.n) {
      JSON.parse(r.text);
      if (APPLY) write(settings, r.text);
    }
    note('~/.claude/settings.json', `${r.n} name(s)`);
  }
  const cj = path.join(HOME, '.claude.json');
  if (exists(cj)) {
    const text = fs.readFileSync(cj, 'utf8');
    const data = JSON.parse(text);
    const changes = [];
    const servers = data.mcpServers || {};
    if (servers.jarvis && !servers.dodd) {
      const s = { ...servers.jarvis };
      if (Array.isArray(s.args)) s.args = s.args.map((a) => (typeof a === 'string' ? a.replace(/jarvis-mcp\.mjs$/, 'dodd-mcp.mjs') : a));
      if (s.env) s.env = Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k.replace(/^JARVIS_/, 'DODD_'), v]));
      const next = {};
      for (const [k, v] of Object.entries(servers)) next[k === 'jarvis' ? 'dodd' : k] = k === 'jarvis' ? s : v;
      data.mcpServers = next;
      changes.push('MCP server jarvis -> dodd');
    }
    // Permission and MCP switch lists, at the root and per project.
    let perms = 0;
    const fixList = (o) => {
      for (const [k, v] of Object.entries(o || {})) {
        if (!Array.isArray(v) || !/allowedTools|McpServers|McpjsonServers/i.test(k)) continue;
        o[k] = v.map((x) => {
          if (typeof x !== 'string') return x;
          const y = x === 'jarvis' ? 'dodd' : x.replace(/^mcp__jarvis__/, 'mcp__dodd__');
          if (y !== x) perms++;
          return y;
        });
      }
    };
    fixList(data);
    for (const p of Object.values(data.projects || {})) fixList(p);
    if (perms) changes.push(`${perms} permission or MCP switch value(s)`);
    if (changes.length && APPLY) {
      const indent = (/^\{\r?\n([ \t]+)/.exec(text) || [, ''])[1] || undefined;
      write(cj, JSON.stringify(data, null, indent) + (text.endsWith('\n') ? '\n' : ''));
    }
    note('~/.claude.json', changes.join('; ') || 'nothing to change');
  }
}

// ------------------------------------------------------------------ report

console.log(APPLY ? `migrate-dodd-rename: done (${WS}).` : `migrate-dodd-rename: dry run for ${WS} (nothing changed). Run again with --apply.`);
for (const [what, detail] of report) console.log(`  ${what.padEnd(26)} ${detail}`);
if (!USER) console.log('  (user-level Claude settings not included: add --user)');
if (APPLY) {
  console.log(`\nBackup and undo record: ${path.join(backupDir, 'manifest.json')}`);
  console.log(`To undo: node ${path.join(CORE, 'ops', 'scripts', 'migrate-dodd-rename.mjs')} --rollback "${path.join(backupDir, 'manifest.json')}"`);
  console.log('Then check: pnpm --filter @dodd/job-config validate, node ops/scripts/lessons.mjs validate, and start the dashboard.');
}
