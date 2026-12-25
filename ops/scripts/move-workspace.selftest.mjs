#!/usr/bin/env node
// Self-test for move-workspace.mjs against a fake user profile (--home): both Claude
// desktop app layouts, the app's shadow-git links, Claude Code transcripts, and Codex
// session files, thread index and thread history, including keeping each Codex line's
// byte length and realigning a file an earlier move shortened. Then --rollback.
// Windows only (junctions, drive-letter paths); elsewhere it reports a skip.
//
//   node ops/scripts/move-workspace.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSqlite } from './lib/sqlite.mjs';
import { claudeKey } from './lib/path-rewrite.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (process.platform !== 'win32') {
  console.log('0/0 move-workspace checks passed (skipped: Windows only)');
  process.exit(0);
}

let pass = 0;
let total = 0;
const check = (name, cond, detail = '') => {
  total++;
  if (cond) pass++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail && !cond ? `  (${String(detail).slice(0, 400)})` : ''}`);
};
const put = (f, text) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const read = (f) => fs.readFileSync(f, 'utf8');
const bytes = (f) => fs.statSync(f).size;

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-move-'));
/** A preload under which one folder cannot be renamed, as when a program holds it open. */
const heldOpen = (name, folder) => {
  const file = path.join(T, name);
  put(file, `
    const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (src, dst) => {
      if (src === ${JSON.stringify(folder)}) throw Object.assign(new Error('held open'), { code: 'EBUSY' });
      return rename(src, dst);
    };
  `);
  return file;
};
try {
  const home = path.join(T, 'home');
  const oldWs = path.join(T, 'Lab', 'jarvis');
  const newWs = path.join(T, 'Lab', 'dodd');
  const esc = (p) => JSON.stringify(p).slice(1, -1); // the path as it appears inside JSON
  put(path.join(oldWs, 'content', 'x.md'), '# x\n');
  put(path.join(oldWs, 'CLAUDE.md'), `Workspace at ${oldWs}\n`);

  // Claude Code
  const proj = path.join(home, '.claude', 'projects', claudeKey(oldWs));
  put(path.join(proj, 's1.jsonl'), JSON.stringify({ cwd: oldWs, message: `I worked in ${oldWs}` }) + '\n');

  // The Claude desktop app, both layouts
  const roaming = path.join(home, 'AppData', 'Roaming', 'Claude');
  const msix = path.join(home, 'AppData', 'Local', 'Claude-Data', 'claude_pkg');
  for (const base of [roaming, msix]) {
    put(path.join(base, 'claude-code-sessions', 'a', 'b', 'local_1.json'), JSON.stringify({ cwd: oldWs, originCwd: oldWs, title: 'x' }));
    put(path.join(base, 'git-worktrees.json'), JSON.stringify({ worktrees: [{ path: oldWs }] }));
    put(path.join(base, 'git-shadow', 'h1', 'shadow-of'), `${oldWs}\\.git`);
    put(path.join(base, 'git-shadow', 'h1-gitdir', 'commondir'), `${oldWs}\\.git`);
  }

  // Codex: one session to move, one an earlier move shortened by 2 bytes
  const codex = path.join(home, '.codex');
  const id1 = '01a00000-0000-7000-8000-000000000001';
  const id2 = '01a00000-0000-7000-8000-000000000002';
  const r1 = path.join(codex, 'sessions', '2026', '10', '26', `rollout-2026-10-26T10-00-00-${id1}.jsonl`);
  const r2 = path.join(codex, 'sessions', '2026', '10', '25', `rollout-2026-10-25T10-00-00-${id2}.jsonl`);
  put(r1, [
    JSON.stringify({ type: 'session_meta', payload: { id: id1, cwd: oldWs } }),
    JSON.stringify({ type: 'turn_context', payload: { cwd: oldWs, model: 'x' } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', content: [{ text: `see ${oldWs}` }] } }),
    '',
  ].join('\n'));
  put(r2, [JSON.stringify({ type: 'session_meta', payload: { id: id2, cwd: newWs } }), JSON.stringify({ type: 'turn_context', payload: { cwd: newWs } }), ''].join('\n'));
  const size1 = bytes(r1);
  const size2 = bytes(r2);
  const th = path.join(codex, 'thread_history_1.sqlite');
  fs.mkdirSync(codex, { recursive: true });
  {
    const db = await openSqlite(th, { core: CORE });
    db.run('create table thread_history_projection_state (thread_id text primary key, next_rollout_byte_offset integer not null, next_rollout_ordinal integer not null)');
    db.run('create table thread_items (thread_id text not null, turn_id text not null, item_id text not null, rollout_ordinal integer not null, created_at_ms integer not null, item_json text not null)');
    db.run('insert into thread_history_projection_state values (?, ?, 3)', id1, size1);
    db.run('insert into thread_history_projection_state values (?, ?, 2)', id2, size2 + 2);
    db.run('insert into thread_items values (?, ?, ?, 1, 0, ?)', id1, 't', 'i1', JSON.stringify({ cwd: oldWs, changes: [{ path: `${oldWs}\\CLAUDE.md` }], text: `edited ${oldWs}` }));
    db.close();
  }
  put(path.join(codex, 'config.toml'), `[projects.'${oldWs}']\ntrust_level = "trusted"\n`);

  const mv = (...extra) => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--move', `${oldWs}=${newWs}`, '--home', home, '--allow-running', '--backup', path.join(T, 'backup'), ...extra], { encoding: 'utf8', cwd: T });

  const dry = mv();
  const source = path.join(T, 'source');
  const dest = path.join(T, 'dest');
  const nested = path.join(source, 'child');
  fs.mkdirSync(nested, { recursive: true });
  const denied = path.join(home, '.claude', 'projects', claudeKey(nested));
  const transcript = path.join(denied, 'nested.jsonl');
  put(transcript, JSON.stringify({ cwd: nested }));
  const preload = path.join(T, 'deny.cjs');
  put(preload, `
    const fs = require('node:fs');
    const read = fs.readdirSync;
    fs.readdirSync = (dir, ...args) => {
      if (dir === ${JSON.stringify(denied)}) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return read(dir, ...args);
    };
  `);
  const deniedRun = spawnSync(process.execPath, ['--require', preload, path.join(CORE, 'ops/scripts/move-workspace.mjs'),
    '--move', `${source}=${dest}`, '--home', home, '--allow-running', '--apply', '--backup', path.join(T, 'denied-backup')], { encoding: 'utf8', cwd: T });
  check('denied nested project stops apply before any rename or backup', deniedRun.status !== 0 &&
    /transcript preflight.*EACCES/.test(deniedRun.stderr) && fs.existsSync(nested) && !fs.existsSync(dest) &&
    !fs.existsSync(path.join(T, 'denied-backup')) && JSON.parse(read(transcript)).cwd === nested, deniedRun.stderr);
  {
    // The new session folder already holds the same entry as the old one: refuse before the workspace moves.
    const src = path.join(T, 'clash-src', 'child');
    fs.mkdirSync(src, { recursive: true });
    const projects = path.join(home, '.claude', 'projects');
    const from = path.join(projects, claudeKey(src));
    const to = path.join(projects, claudeKey(path.join(T, 'clash-dest', 'child')));
    put(path.join(from, 'top.jsonl'), JSON.stringify({ cwd: src }));
    put(path.join(from, 'shared', 'a.jsonl'), JSON.stringify({ cwd: src }));
    put(path.join(to, 'shared', 'b.jsonl'), JSON.stringify({ cwd: path.join(T, 'clash-dest', 'child') }));
    const clash = spawnSync(process.execPath, [path.join(CORE, 'ops/scripts/move-workspace.mjs'), '--move', `${path.dirname(src)}=${path.join(T, 'clash-dest')}`,
      '--home', home, '--allow-running', '--apply', '--backup', path.join(T, 'clash-backup')], { encoding: 'utf8', cwd: T });
    check('colliding session folders stop apply before the workspace moves', clash.status !== 0 && /already exists and shares shared/.test(clash.stderr) &&
      fs.existsSync(src) && !fs.existsSync(path.join(T, 'clash-dest')) && fs.existsSync(path.join(from, 'shared', 'a.jsonl')) && !fs.existsSync(path.join(T, 'clash-backup')), clash.stdout + clash.stderr);
  }
  {
    // A record that is no valid JSON stops the move before the folder moves; one with a byte order mark is carried along.
    const base = path.join(T, 'records');
    const from = path.join(base, 'old');
    const to = path.join(base, 'new');
    const settings = path.join(base, 'home', '.claude', 'settings.json');
    fs.mkdirSync(from, { recursive: true });
    const go = () => spawnSync(process.execPath, [path.join(CORE, 'ops/scripts/move-workspace.mjs'), '--move', `${from}=${to}`, '--home', path.join(base, 'home'), '--allow-running', '--apply', '--backup', path.join(base, 'backup')], { encoding: 'utf8', cwd: T });
    put(settings, `{ "env": { "DODD_HOME": ${JSON.stringify(from)}, "KEY": "not-a-real-key" }, }`);
    const broken = go();
    check('settings that are no valid JSON stop apply before the folder moves, and are named, not quoted', broken.status === 2 && broken.stderr.includes(settings) && !broken.stderr.includes('not-a-real-key') &&
      fs.existsSync(from) && !fs.existsSync(to) && !fs.existsSync(path.join(base, 'backup')), broken.stdout + broken.stderr);
    const text = (at) => `\uFEFF${JSON.stringify({ env: { DODD_HOME: at } }, null, 2)}\n`;
    put(settings, text(from));
    const marked = go();
    check('settings with a byte order mark follow the move and keep it', marked.status === 0 && fs.existsSync(to) && read(settings) === text(to), marked.stdout + marked.stderr);
  }
  check('dry run changes nothing and reports both desktop layouts', dry.status === 0 && fs.existsSync(oldWs) && /Claude desktop app records\s+4/.test(dry.stdout) && /shadow-git links\s+4/.test(dry.stdout), dry.stdout + dry.stderr);

  const run = mv('--apply');
  check('apply succeeds and moves the folder', run.status === 0 && fs.existsSync(newWs) && !fs.existsSync(oldWs), run.stdout + run.stderr);

  for (const [label, base] of [['Roaming (%APPDATA%\\Claude)', roaming], ['MSIX (%LOCALAPPDATA%\\Claude-Data)', msix]]) {
    const s = JSON.parse(read(path.join(base, 'claude-code-sessions', 'a', 'b', 'local_1.json')));
    check(`desktop app ${label}: session cwd and originCwd follow the move`, s.cwd === newWs && s.originCwd === newWs, JSON.stringify(s));
    check(`desktop app ${label}: worktree list and shadow-git links follow`, read(path.join(base, 'git-worktrees.json')).includes(esc(newWs)) && read(path.join(base, 'git-shadow', 'h1', 'shadow-of')) === `${newWs}\\.git` && read(path.join(base, 'git-shadow', 'h1-gitdir', 'commondir')) === `${newWs}\\.git`);
  }

  const newProj = path.join(home, '.claude', 'projects', claudeKey(newWs));
  const t1 = JSON.parse(read(path.join(newProj, 's1.jsonl')).trim());
  check('Claude Code: the project folder is renamed and the transcript cwd follows; message text does not', t1.cwd === newWs && t1.message.includes(oldWs));

  const lines = read(r1).split('\n');
  check('Codex: every line keeps its working folder current (session_meta and turn_context)', JSON.parse(lines[0]).payload.cwd === newWs && JSON.parse(lines[1]).payload.cwd === newWs, lines.slice(0, 2).join('\n'));
  check('Codex: message text stays as written', JSON.parse(lines[2]).payload.content[0].text.includes(oldWs));
  check('Codex: the session file keeps its byte length (thread history offsets stay valid)', bytes(r1) === size1, `${bytes(r1)} vs ${size1}`);
  check('Codex: a file an earlier move shortened gets its bytes back', bytes(r2) === size2 + 2 && JSON.parse(read(r2).split('\n')[0]).payload.cwd === newWs, `${bytes(r2)} vs ${size2 + 2}`);
  {
    const db = await openSqlite(th, { readonly: true, core: CORE });
    const item = JSON.parse(db.get('select item_json v from thread_items').v);
    db.close();
    check('Codex thread history: cwd and changed-file paths follow, the text does not', item.cwd === newWs && item.changes[0].path === `${newWs}\\CLAUDE.md` && item.text.includes(oldWs), JSON.stringify(item));
  }
  check('Codex trusted projects follow', read(path.join(codex, 'config.toml')).includes(`[projects.'${newWs}']`));

  const again = mv('--already-moved');
  check('a second pass finds nothing left to change', again.status === 0 && !/session files \(\d+ working-folder records\)\s*$/m.test('') && /Codex sessions\s+0/.test(again.stdout) && /Claude desktop app records\s+0/.test(again.stdout), again.stdout + again.stderr);

  // Written after the move: the rollback keeps it beside the file and names it. While an app runs, it refuses.
  const manifestFile = path.join(T, 'backup', 'manifest.json');
  const newer = JSON.parse(read(manifestFile)).files.find((f) => f.path.endsWith('.jsonl')).path;
  fs.appendFileSync(newer, 'written after the move\n');
  const app = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'codex'], { stdio: 'ignore' });
  await new Promise((resolve) => app.once('spawn', resolve));
  const busy = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--rollback', manifestFile], { encoding: 'utf8', cwd: T });
  app.kill();
  check('--rollback refuses while an app runs, and changes nothing', busy.status === 2 && /close these first/.test(busy.stderr) && fs.existsSync(newWs) && read(newer).endsWith('written after the move\n'), busy.stdout + busy.stderr);

  // A damaged backup, or something else than a file in a file's place: nothing is changed, and it is named.
  const rollback = () => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--allow-running', '--rollback', manifestFile], { encoding: 'utf8', cwd: T });
  const entries = JSON.parse(read(manifestFile)).files;
  const record = entries.find((f) => f.path.endsWith('local_1.json'));
  const whole = fs.readFileSync(record.backup);
  fs.writeFileSync(record.backup, '');
  const damaged = rollback();
  check('--rollback stops at a damaged backup before it changes anything', damaged.status === 2 && /not whole/.test(damaged.stderr) && fs.existsSync(newWs) && read(newer).endsWith('written after the move\n'), damaged.stdout + damaged.stderr);
  fs.writeFileSync(record.backup, whole);
  const content = fs.readFileSync(record.path);
  fs.rmSync(record.path);
  fs.mkdirSync(record.path);
  const folder = rollback();
  check('--rollback stops where no ordinary file stands, and names the place', folder.status === 2 && folder.stderr.includes(record.path) && fs.existsSync(newWs), folder.stdout + folder.stderr);
  fs.rmdirSync(record.path);
  fs.writeFileSync(record.path, content);
  put(path.join(oldWs, 'newer.md'), 'made after the move\n');
  const inTheWay = rollback();
  check('--rollback stops where something newer stands at an old place, before it changes anything', inTheWay.status === 2 && inTheWay.stderr.includes(oldWs) && fs.existsSync(newWs) && read(path.join(oldWs, 'newer.md')) === 'made after the move\n' && read(newer).endsWith('written after the move\n'), inTheWay.stdout + inTheWay.stderr);
  fs.rmSync(oldWs, { recursive: true });
  // Looked at before the first change: a moved folder that is gone, and a link at an old place that the move did not make.
  fs.renameSync(newWs, `${newWs}-away`);
  const missing = rollback();
  check('--rollback stops when a moved folder is gone, and names it', missing.status === 2 && missing.stderr.includes(newWs) && read(newer).endsWith('written after the move\n'), missing.stdout + missing.stderr);
  fs.renameSync(`${newWs}-away`, newWs);
  fs.symlinkSync(newWs, oldWs, 'junction');
  const linked = rollback();
  check('--rollback stops at a link at an old place that the move did not make', linked.status === 2 && linked.stderr.includes(oldWs) && fs.existsSync(newWs) && read(newer).endsWith('written after the move\n'), linked.stdout + linked.stderr);
  fs.unlinkSync(oldWs);
  // A folder deleted since the move is made again for the file that goes back into it.
  const lost = entries.find((f) => f.path.endsWith('local_1.json'));
  fs.rmSync(path.dirname(lost.path), { recursive: true });
  // A database with a newer file beside it is kept with all its files.
  const database = entries.find((f) => /\.(sqlite|db)$/.test(f.path)).path;
  fs.writeFileSync(`${database}-wal`, 'newer rows');

  const rb = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--allow-running', '--rollback', path.join(T, 'backup', 'manifest.json')], { encoding: 'utf8', cwd: T });
  const back = JSON.parse(read(path.join(roaming, 'claude-code-sessions', 'a', 'b', 'local_1.json')));
  check('--rollback restores the folder and the records', rb.status === 0 && fs.existsSync(oldWs) && back.cwd === oldWs && bytes(r1) === size1 && bytes(r2) === size2, rb.stdout + rb.stderr);

  const kept = /changed since the move, kept: (\S.*?\.jsonl\.changed-since-move-\S+)/.exec(rb.stdout)?.[1];
  check('--rollback keeps a copy of what was written since the move, and names it', !!kept && read(kept).endsWith('written after the move\n'), rb.stdout);

  const sets = [...rb.stdout.matchAll(/changed since the move, kept: (\S.*?\.changed-since-move-[0-9TZ-]+)(-wal)?(?= \(|\r?$)/gm)];
  const wal = sets.find((m) => m[2]);
  check('--rollback keeps a database with its side file, under names that belong together', !!wal && fs.existsSync(wal[1]) && read(wal[1] + wal[2]) === 'newer rows', rb.stdout);
  const after = rollback();
  check('a second --rollback after a finished one changes nothing', after.status === 0 && /rolled back already/.test(after.stdout), after.stdout + after.stderr);

  // ---- a parent and its child moving together, as on the personal PC
  // (Lab\Jarvis_org\jarvis -> Lab\dodd_org\dodd, Lab\Jarvis_org -> Lab\dodd_org, Lab\jarvis -> Lab\dodd)
  {
    const L = path.join(T, 'Lab2');
    const ws = path.join(L, 'jarvis');
    const org = path.join(L, 'Jarvis_org');
    const core = path.join(org, 'jarvis');
    const home2 = path.join(T, 'home2');
    const reset = () => {
      fs.rmSync(L, { recursive: true, force: true });
      put(path.join(ws, 'content', 'x.md'), '# x\n');
      put(path.join(core, 'package.json'), '{}');
      fs.mkdirSync(path.join(home2, '.claude'), { recursive: true });
    };
    const moveArgs = ['--move', `${core}=${path.join(L, 'dodd_org', 'dodd')}`, '--move', `${org}=${path.join(L, 'dodd_org')}`, '--move', `${ws}=${path.join(L, 'dodd')}`];
    const mv2 = (extra, env = {}) => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), ...moveArgs, '--home', home2, '--allow-running', ...extra], { encoding: 'utf8', cwd: T, env: { ...process.env, ...env } });
    const untouched = () => fs.existsSync(ws) && fs.existsSync(core) && !fs.existsSync(path.join(L, 'dodd')) && !fs.existsSync(path.join(L, 'dodd_org'));

    reset();
    const inside = mv2(['--backup', path.join(org, 'bk'), '--apply']);
    check('--backup inside a moved folder is refused and nothing moves', inside.status === 2 && /inside a folder this moves/.test(inside.stderr) && untouched(), inside.stdout + inside.stderr);

    reset();
    const auto = mv2(['--apply']);
    const mf = /--rollback "([^"]+)"/.exec(auto.stdout)?.[1];
    check('without --backup the backup goes outside every moved folder, and the move completes', auto.status === 0 && fs.existsSync(path.join(L, 'dodd_org', 'dodd')) && fs.existsSync(path.join(L, 'dodd')) && !!mf && fs.existsSync(mf) && path.dirname(path.dirname(mf)) === L, auto.stdout + auto.stderr);
    if (mf) spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--allow-running', '--rollback', mf], { encoding: 'utf8', cwd: T });
    check('...and its rollback puts all three folders back', untouched());

    reset();
    // A process whose current folder is inside the workspace holds it open (EBUSY or EPERM).
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { cwd: path.join(ws, 'content'), stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 500));
    const busy = mv2(['--backup', path.join(T, 'bk-busy'), '--apply']);
    holder.kill();
    await new Promise((r) => setTimeout(r, 500));
    check('a folder held open stops the move before anything changes', busy.status === 2 && /cannot be renamed now/.test(busy.stderr) && busy.stderr.includes(ws) && untouched() && !fs.existsSync(path.join(T, 'bk-busy')), busy.stdout + busy.stderr);

    reset();
    const half = mv2(['--backup', path.join(T, 'bk-half'), '--apply'], { DODD_MOVE_TEST_FAIL_STEP: '2' });
    check('a rename failing halfway puts back the folders already moved', half.status === 2 && /put back the 2 folder\(s\) already moved/.test(half.stderr) && untouched(), half.stdout + half.stderr);

    // The inner folder is not where the move put it: that place is named by its path of today, and nothing goes back yet.
    const inner = moveArgs[1].split('=')[1];
    const undo2 = (bk) => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--allow-running', '--rollback', path.join(T, bk, 'manifest.json')], { encoding: 'utf8', cwd: T });
    for (const [what, bk, leave, again] of [
      ['put elsewhere', 'bk-elsewhere', () => fs.renameSync(inner, path.join(L, 'away')), () => fs.renameSync(path.join(L, 'away'), inner)],
      ['deleted', 'bk-deleted', () => fs.rmSync(inner, { recursive: true }), () => fs.mkdirSync(inner)],
    ]) {
      reset();
      mv2(['--backup', path.join(T, bk), '--apply']);
      const record = read(path.join(T, bk, 'manifest.json'));
      leave();
      const refused = undo2(bk);
      check(`--rollback refuses while a folder moved with its parent is ${what}, names it and changes nothing`, refused.status === 2 && refused.stderr.includes(`${inner}: it is gone`) && fs.existsSync(path.join(L, 'dodd')) && !fs.existsSync(ws) && !fs.existsSync(org) && read(path.join(T, bk, 'manifest.json')) === record, refused.stdout + refused.stderr);
      if (fs.existsSync(path.dirname(inner))) again();
      const undone = undo2(bk);
      check(`...and puts all three back once a folder is there again (${what})`, undone.status === 0 && untouched(), undone.stdout + undone.stderr);
    }

    // The link at the child's old path stands inside the parent, behind the parent's own link.
    reset();
    mv2(['--backup', path.join(T, 'bk-both'), '--apply', '--junction', org, '--junction', core]);
    const linked = [org, core].every((p) => fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink());
    const both = undo2('bk-both');
    check('--rollback after a move that left links for a parent and its child puts both back', linked && both.status === 0 && untouched() && ![org, core].some((p) => fs.lstatSync(p).isSymbolicLink()), both.stdout + both.stderr);
  }

  // ---- the org layout: Lab\dodd (workspace) and Lab\dodd_org\{dodd, dodd-acme} become
  // Lab\dodd_org\{dodd (workspace), dodd-core, packages\dodd-acme}. The workspace moves
  // into the core's old path, so the moves chain; the personal PC has no pack.
  for (const withPack of [true, false]) {
    const label = withPack ? 'org layout (work, with a pack)' : 'org layout (personal, no pack)';
    const L = path.join(T, withPack ? 'Lab3' : 'Lab4');
    const ws = path.join(L, 'dodd');
    const org = path.join(L, 'dodd_org');
    const core = path.join(org, 'dodd');
    const pack = path.join(org, 'dodd-acme');
    const newCore = path.join(org, 'dodd-core');
    const newPack = path.join(org, 'packages', 'dodd-acme');
    const newWs = path.join(org, 'dodd');
    const home3 = path.join(T, withPack ? 'home3' : 'home4');
    const fwd = (p) => p.replace(/\\/g, '/');
    const files = {
      [path.join(ws, 'CLAUDE.md')]: `@../dodd_org/dodd/CLAUDE.core.md\n${withPack ? '@../dodd_org/dodd-acme/CLAUDE.fragment.md\n' : ''}See ../not-there/x and \`../dodd_org/dodd\`.\n`,
      [path.join(ws, 'start.bat')]: '@echo off\r\nset "DODD_CORE=%~dp0..\\dodd_org\\dodd"\r\nset "P=%~dp0..\\other-tool\\plugins"\r\n',
      [path.join(ws, 'dodd.config.yaml')]: withPack ? 'moduleRoots:\n  - ../dodd_org/dodd-acme/modules\n' : 'jobs: {}\n',
      [path.join(ws, '.claude', 'settings.json')]: JSON.stringify({ marketplaces: { dodd: { path: fwd(core) } } }, null, 2) + '\n',
      [path.join(ws, 'content', 'x.md')]: '# x\n',
      [path.join(core, 'CLAUDE.core.md')]: '# core\n',
      [path.join(core, 'package.json')]: '{"name":"dodd"}\n',
      [path.join(core, 'packages', 'core-lib', 'package.json')]: '{"name":"@dodd/core-lib"}\n',
      [path.join(L, 'other-tool', 'plugins', 'p.json')]: '{}',
    };
    if (withPack) {
      Object.assign(files, {
        [path.join(pack, 'CLAUDE.fragment.md')]: '# pack\n',
        [path.join(pack, 'modules', 'm.yaml')]: 'x: 1\n',
        [path.join(pack, 'package.json')]: '{"name":"dodd-acme"}\n',
        [path.join(pack, 'services', 'tool', 'package.json')]: '{"dependencies":{"@dodd/core-lib":"link:../../../dodd/packages/core-lib"}}\n',
        [path.join(pack, 'pnpm-lock.yaml')]: "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies: {}\n\n  services/tool:\n    dependencies:\n      '@dodd/core-lib':\n        specifier: link:../../../dodd/packages/core-lib\n        version: link:../../../dodd/packages/core-lib\n",
      });
    }
    for (const [f, t] of Object.entries(files)) put(f, t);
    // The workspace is a git repository with a linked worktree inside it, as the
    // desktop app makes them (.claude\worktrees\<name>).
    const git = (...a) => spawnSync('git', ['-C', ws, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: '', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: '' } });
    const hasGit = withPack && git('init', '-q').status === 0 && git('add', '-A').status === 0 && git('commit', '-q', '-m', 'x').status === 0
      && git('worktree', 'add', '-q', path.join(ws, '.claude', 'worktrees', 'wt'), '-b', 'wt').status === 0;
    const projects = path.join(home3, '.claude', 'projects');
    put(path.join(projects, claudeKey(ws), 'w.jsonl'), JSON.stringify({ cwd: ws }) + '\n');
    put(path.join(projects, claudeKey(core), 'c.jsonl'), JSON.stringify({ cwd: core }) + '\n');
    const before = Object.fromEntries(Object.keys(files).map((f) => [f, read(f)]));

    const moveArgs3 = ['--move', `${core}=${newCore}`, ...(withPack ? ['--move', `${pack}=${newPack}`] : []), '--move', `${ws}=${newWs}`];
    const mv3 = (...extra) => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), ...moveArgs3, '--home', home3, '--allow-running', '--backup', path.join(T, `bk-${path.basename(L)}`), ...extra], { encoding: 'utf8', cwd: T });
    const dry3 = mv3();
    check(`${label}: a dry run accepts the chained moves and changes nothing`, dry3.status === 0 && fs.existsSync(ws) && fs.existsSync(core) && !fs.existsSync(newCore), dry3.stdout + dry3.stderr);

    const filled = mv3('--apply', '--junction', core);
    check(`${label}: a link where another folder moves to is refused before anything changes`, filled.status === 2 && filled.stderr.includes(`--junction ${core}`) && Object.entries(before).every(([f, t]) => fs.existsSync(f) && read(f) === t) && !fs.existsSync(newCore) && !fs.existsSync(path.join(T, `bk-${path.basename(L)}`)), filled.stdout + filled.stderr);

    const run3 = mv3('--apply');
    const at = (f) => read(f);
    check(`${label}: the folders land in the org folder`, run3.status === 0 && fs.existsSync(path.join(newWs, 'content', 'x.md')) && fs.existsSync(path.join(newCore, 'CLAUDE.core.md')) && !fs.existsSync(ws) && (!withPack || fs.existsSync(path.join(newPack, 'modules', 'm.yaml'))), run3.stdout + run3.stderr);
    const claudeMd = at(path.join(newWs, 'CLAUDE.md'));
    check(`${label}: CLAUDE.md imports point at the core (and pack) from the new place; other text stays`,
      claudeMd.startsWith('@../dodd-core/CLAUDE.core.md\n') && (!withPack || claudeMd.includes('@../packages/dodd-acme/CLAUDE.fragment.md')) && claudeMd.includes('../not-there/x') && claudeMd.includes('`../dodd-core`'), claudeMd);
    const bat = at(path.join(newWs, 'start.bat'));
    check(`${label}: start.bat finds the core and a folder outside the org`, bat.includes('%~dp0..\\dodd-core"') && bat.includes('%~dp0..\\..\\other-tool\\plugins') && bat.includes('\r\n'), bat);
    check(`${label}: settings name the core's new path`, JSON.parse(at(path.join(newWs, '.claude', 'settings.json'))).marketplaces.dodd.path === fwd(newCore));
    if (withPack) {
      check(`${label}: moduleRoots follows the pack`, at(path.join(newWs, 'dodd.config.yaml')).includes('  - ../packages/dodd-acme/modules\n'));
      const link = 'link:../../../../dodd-core/packages/core-lib';
      check(`${label}: the pack's link to the core, in package.json and pnpm-lock.yaml`, at(path.join(newPack, 'services', 'tool', 'package.json')).includes(link) && at(path.join(newPack, 'pnpm-lock.yaml')).split(link).length === 3, at(path.join(newPack, 'pnpm-lock.yaml')));
    }
    if (hasGit) {
      const list = spawnSync('git', ['-C', newWs, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).stdout;
      const inWt = spawnSync('git', ['-C', path.join(newWs, '.claude', 'worktrees', 'wt'), 'status', '--porcelain'], { encoding: 'utf8' });
      check(`${label}: a linked worktree inside the moved repository still works from both sides`,
        list.toLowerCase().includes(fwd(fs.realpathSync.native(path.join(newWs, '.claude', 'worktrees', 'wt'))).toLowerCase()) && inWt.status === 0 && /git worktrees \(git worktree repair\)\s+1/.test(run3.stdout), list + inWt.stderr + run3.stdout);
    }
    const wsProj = path.join(projects, claudeKey(newWs));
    const coreProj = path.join(projects, claudeKey(newCore));
    check(`${label}: the session folders chain too (the core's first, then the workspace into its old name)`,
      JSON.parse(read(path.join(wsProj, 'w.jsonl')).trim()).cwd === newWs && !fs.existsSync(path.join(wsProj, 'c.jsonl')) && JSON.parse(read(path.join(coreProj, 'c.jsonl')).trim()).cwd === newCore && !/kept apart/.test(run3.stderr), run3.stdout + run3.stderr);

    const again3 = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), ...moveArgs3, '--home', home3, '--allow-running', '--already-moved'], { encoding: 'utf8', cwd: T });
    check(`${label}: a second pass changes no file`, again3.status === 0 && /files that name these folders\s+0/.test(again3.stdout), again3.stdout + again3.stderr);

    const undo3 = (...preload) => spawnSync(process.execPath, [...preload, path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--allow-running', '--rollback', path.join(T, `bk-${path.basename(L)}`, 'manifest.json')], { encoding: 'utf8', cwd: T });
    if (!withPack) {
      // The workspace now stands at the core's old path: that is not the core being back.
      const record3 = path.join(T, `bk-${path.basename(L)}`, 'manifest.json');
      const recorded = read(record3);
      const away = path.join(L, 'away');
      fs.renameSync(newCore, away);
      const refused = undo3();
      check(`${label}: --rollback refuses while the core is not where the move put it, names it and changes nothing`, refused.status === 2 && refused.stderr.includes(`${newCore}: it is gone`) && !fs.existsSync(ws) && fs.existsSync(path.join(newWs, 'content', 'x.md')) && !fs.existsSync(newCore) && read(record3) === recorded, refused.stdout + refused.stderr);
      if (!fs.existsSync(newCore)) fs.renameSync(away, newCore);
      const stopped = undo3('--require', heldOpen('held-core.cjs', newCore));
      check(`${label}: --rollback stops where a folder is held open, after the workspace is back`, stopped.status !== 0 && stopped.stderr.includes('EBUSY') && fs.existsSync(path.join(ws, 'CLAUDE.md')) && fs.existsSync(newCore) && !fs.existsSync(core), stopped.stdout + stopped.stderr);
      // An older version leaves no note that the files are restored: then they are again, where they are now.
      const record = path.join(T, `bk-${path.basename(L)}`, 'manifest.json');
      put(record, JSON.stringify({ ...JSON.parse(read(record)), filesRestored: undefined }));
    }
    const rb3 = undo3();
    check(`${label}: --rollback puts every folder and file back, and removes the folders it made`,
      rb3.status === 0 && Object.entries(before).every(([f, t]) => fs.existsSync(f) && read(f) === t) && !fs.existsSync(newCore) && !fs.existsSync(path.join(org, 'packages')) && fs.existsSync(path.join(projects, claudeKey(ws), 'w.jsonl')), rb3.stdout + rb3.stderr);

    put(path.join(ws, 'CLAUDE.md'), 'edited since\n');
    const later = undo3();
    check(`${label}: --rollback once more changes nothing, not even a file edited since`, later.status === 0 && read(path.join(ws, 'CLAUDE.md')) === 'edited since\n' && Object.entries(before).every(([f, t]) => f === path.join(ws, 'CLAUDE.md') || read(f) === t) && !fs.existsSync(path.join(core, 'CLAUDE.md')) && !fs.existsSync(newCore), later.stdout + later.stderr);
  }

  // ---- links at the old places: any folder name, and only the link is ever removed
  {
    const L = path.join(T, 'Lab6');
    const home6 = path.join(T, 'home6');
    fs.mkdirSync(path.join(home6, '.claude'), { recursive: true });
    const pairs = [['R&D', 'New R&D'], ['a b & (50%) ^x', 'c&d ^ %LINK_PROBE%']].map((names) => names.map((name) => path.join(L, name)));
    for (const [from] of pairs) put(path.join(from, 'notes', 'keep.md'), `in ${path.basename(from)}\n`);
    const kept = (dir, from) => fs.existsSync(path.join(dir, 'notes', 'keep.md')) && read(path.join(dir, 'notes', 'keep.md')) === `in ${path.basename(from)}\n`;
    const isLink = (p) => fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() === true;
    const script = (args, preload) => spawnSync(process.execPath, [...(preload ? ['--require', preload] : []), path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), ...args], { encoding: 'utf8', cwd: T, env: { ...process.env, LINK_PROBE: 'EXPANDED' } });
    const move = (bk, preload) => script([...pairs.flatMap(([from, to]) => ['--move', `${from}=${to}`, '--junction', from]), '--home', home6, '--allow-running', '--apply', '--backup', path.join(T, bk)], preload);
    const undo = (bk, preload) => script(['--allow-running', '--rollback', path.join(T, bk, 'manifest.json')], preload);
    const movedAndLinked = () => pairs.every(([from, to]) => isLink(from) && fs.realpathSync.native(from) === fs.realpathSync.native(to) && !isLink(to) && kept(from, from) && kept(to, from));
    const back = () => pairs.every(([from, to]) => !isLink(from) && kept(from, from) && !fs.existsSync(to));

    const there = move('bk-links');
    check('a folder name with & moves, and a link at the old path opens the new folder', there.status === 0 && movedAndLinked(), there.stdout + there.stderr);

    // Real folders, one of them empty, now stand where the links were.
    const places = pairs.map(([from]) => from);
    for (const p of places) { fs.unlinkSync(p); fs.mkdirSync(p); }
    put(path.join(places[0], 'mine.md'), 'mine\n');
    const manifestText = read(path.join(T, 'bk-links', 'manifest.json'));
    const refused = undo('bk-links');
    check('--rollback refuses a real folder where a link was, empty or not, and changes nothing', refused.status === 2 && places.every((p) => refused.stderr.includes(p)) && read(path.join(places[0], 'mine.md')) === 'mine\n' && fs.existsSync(places[1]) && pairs.every(([from, to]) => kept(to, from)) && read(path.join(T, 'bk-links', 'manifest.json')) === manifestText, refused.stdout + refused.stderr);

    // One link back, the other place empty: both are fine.
    for (const p of places) fs.rmSync(p, { recursive: true });
    fs.symlinkSync(pairs[0][1], places[0], 'junction');
    const undone = undo('bk-links');
    check('--rollback removes only the link: the folder behind it comes back with its files', undone.status === 0 && back(), undone.stdout + undone.stderr);

    // A rollback that stopped halfway, and one that finished: the folders that are back are not in the way.
    move('bk-stopped');
    const stopped = undo('bk-stopped', heldOpen('held-link.cjs', pairs[0][1]));
    const half = stopped.status !== 0 && kept(places[1], places[1]) && kept(pairs[0][1], places[0]) && !fs.existsSync(places[0]);
    const rerun = undo('bk-stopped');
    check('--rollback again after a folder was held open puts back the rest', half && rerun.status === 0 && back(), stopped.stderr + rerun.stdout + rerun.stderr);
    const finished = undo('bk-stopped');
    check('--rollback again after it finished has nothing left to do', finished.status === 0 && back() && finished.stdout.includes('0 junction(s) removed, 0 rename(s) undone'), finished.stdout + finished.stderr);

    // Something makes a folder at the old path while the move runs.
    const preload6 = path.join(T, 'occupy.cjs');
    put(preload6, `
      const fs = require('node:fs');
      const rename = fs.renameSync;
      fs.renameSync = (src, dst) => {
        rename(src, dst);
        if (dst === ${JSON.stringify(pairs[0][1])}) { fs.mkdirSync(src); fs.writeFileSync(src + '/mine.md', 'mine'); }
      };
    `);
    const occupied = move('bk-occupied', preload6);
    check('a folder made at the old path during the move is left alone, and the message says how to undo', occupied.status === 2 && occupied.stderr.includes('there is no link at') && occupied.stderr.includes('--rollback') && !isLink(places[0]) && read(path.join(places[0], 'mine.md')) === 'mine' && kept(pairs[0][1], places[0]), occupied.stdout + occupied.stderr);
    const blocked = undo('bk-occupied');
    check('...that undo stops at the folder while it is still there, and keeps it', blocked.status !== 0 && read(path.join(places[0], 'mine.md')) === 'mine' && kept(pairs[0][1], places[0]), blocked.stdout + blocked.stderr);
    fs.rmSync(places[0], { recursive: true });
    const undone2 = undo('bk-occupied');
    check('...and puts both folders back once it is gone', undone2.status === 0 && back(), undone2.stdout + undone2.stderr);
  }

  // ---- two folders swapping places would need a third name
  {
    const a = path.join(T, 'Lab5', 'a');
    const b = path.join(T, 'Lab5', 'b');
    put(path.join(a, 'x'), '');
    put(path.join(b, 'x'), '');
    const swap = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-workspace.mjs'), '--move', `${a}=${b}`, '--move', `${b}=${a}`, '--home', path.join(T, 'home5'), '--allow-running'], { encoding: 'utf8', cwd: T });
    check('a swap is refused before anything changes', swap.status === 2 && /swap folders/.test(swap.stderr), swap.stdout + swap.stderr);
  }
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}

console.log(`${pass}/${total} move-workspace checks passed`);
process.exit(pass === total ? 0 : 1);
