#!/usr/bin/env node
// Hostile-input harness: runs the commands that take a path or print configuration against
// awkward folder names, planted junctions and secret-shaped values, and asserts that each
// stays inside its workspace and prints no secret. Run it before opening a PR that touches
// ops/scripts, packages/core-lib or anything that resolves a path (docs/maintenance.md,
// "Hostile-input harness"). Everything happens under one temporary folder, with no network, no
// dashboard and no port; the real user profile is never read (move-workspace gets a fake --home).
//
//   node ops/scripts/hostile-harness.mjs [--case <id>[,<id>]] [--list] [--json] [--keep]
//
// Exit 0 when every case passes, 1 when one fails, 2 on a usage error. Each case names the council
// findings it would have caught (`refs`, repo#PR and the finding's title); the fixtures are in
// lib/hostile-fixtures.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { claudeKey } from './lib/path-rewrite.mjs';
import {
  dirLink, hostileEnv, hostileNames, judgeOutput, listTree, longPath, makeCanary, makeWorkspace, nameWorks, removeTree, scratch, secretValues, treeHash,
} from './lib/hostile-fixtures.mjs';

export { judgeOutput };

export const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPTS = path.join(CORE, 'ops', 'scripts');
/** What a case sees: run commands, make folders, record failures. */
function makeCtx(id) {
  const failures = [];
  const s = scratch(id.slice(0, 12));
  const ctx = {
    id, tmp: s.dir, failures, notes: [],
    dispose: s.dispose,
    /** An environment whose home and profile folders are inside the temp folder, so a command cannot touch the real ones. */
    env(extra = {}) {
      const home = path.join(s.dir, 'home');
      fs.mkdirSync(home, { recursive: true });
      return hostileEnv(s.dir, { extra: { HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex'), DODD_NO_BROWSER: '1', ...extra } });
    },
    expect(ok, what) { if (!ok) failures.push(what); return ok; },
    run(label, script, args, { env, cwd = s.dir, secrets } = {}) {
      const r = spawnSync(process.execPath, [path.isAbsolute(script) ? script : path.join(SCRIPTS, script), ...args], { env: env ?? hostileEnv(s.dir, { secrets }), cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 1 << 26 });
      const out = (r.stdout ?? '') + (r.stderr ?? '');
      if (r.error) failures.push(`${label}: could not run (${r.error.code ?? r.error.message})`);
      return { label, status: r.status, out, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
    },
    /** run + the output checks every command must pass. */
    runChecked(label, script, args, o = {}) {
      const r = ctx.run(label, script, args, o);
      for (const p of judgeOutput(r.out, { secrets: o.secrets, allowStack: o.allowStack })) failures.push(`${label}: ${p}`);
      return r;
    },
  };
  return ctx;
}

const sameFolder = (a, b) => {
  try { return fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase(); } catch { return a === b; }
};
const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** Workspace roots to try: each awkward name that this OS accepts, then a path past 260 characters. */
function roots(ctx) {
  const out = [];
  for (const h of hostileNames()) {
    const parent = path.join(ctx.tmp, 'roots', h.id);
    fs.mkdirSync(parent, { recursive: true });
    if (nameWorks(parent, h.name)) out.push({ id: h.id, ws: path.join(parent, h.name) });
    else ctx.notes.push(`name ${h.id} refused by this OS: skipped`);
  }
  const long = longPath(path.join(ctx.tmp, 'roots', 'long'));
  try { fs.mkdirSync(long, { recursive: true }); out.push({ id: 'long', ws: path.join(long, 'ws') }); } catch { ctx.notes.push('long path refused by this OS: skipped'); }
  return out;
}

export const CASES = [
  {
    id: 'entry-via-junction',
    what: 'A script reached through a junction or symlink to the core still runs and prints.',
    refs: ['Dodd-Zone/dodd#21 Grant CLI skipped behind junction', 'Dodd-Zone/dodd#29 Mapped drive fails start gate'],
    run(ctx) {
      const link = path.join(ctx.tmp, 'core link');
      dirLink(CORE, link);
      const ws = path.join(ctx.tmp, 'ws');
      makeWorkspace(ws);
      for (const [label, script, args, key] of [
        ['state-inventory', 'state-inventory.mjs', ['--ws', ws, '--json'], 'schema'],
        ['dodd doctor --plan', 'dodd.mjs', ['doctor', '--plan', '--json', '--ws', ws], 'action'],
        ['doctor --quick', 'doctor.mjs', ['--quick', '--json', '--ws', ws], 'rows'],
      ]) {
        const r = ctx.runChecked(`${label} via link`, path.join(link, 'ops', 'scripts', script), args);
        ctx.expect(r.stdout.trim() !== '', `${label} through a link to the core printed nothing (exit ${r.status}): the main-module check failed`);
        ctx.expect(r.status === 0 || label === 'doctor --quick', `${label} through a link exited ${r.status}`);
        ctx.expect(r.stdout.trim() === '' || (json(r.stdout) && key in json(r.stdout)), `${label} through a link did not print JSON with "${key}"`);
      }
    },
  },
  {
    id: 'roots-roundtrip',
    what: 'A workspace under an awkward or very long path is found, named back exactly, and read without a crash.',
    refs: ['Dodd-Zone/dodd#35 Special replacement characters corrupt paths', 'Dodd-Zone/dodd#35 Reserved paths bypass lexical check'],
    run(ctx) {
      for (const { id, ws } of roots(ctx)) {
        makeWorkspace(ws);
        const inv = ctx.runChecked(`state-inventory in ${id}`, 'state-inventory.mjs', ['--ws', ws, '--json']);
        ctx.expect(inv.status === 0 && json(inv.stdout)?.present === true, `state-inventory in ${id} exited ${inv.status} or lost the .dodd folder`);
        const plan = ctx.runChecked(`state-backup plan in ${id}`, 'state-backup.mjs', ['plan', '--ws', ws, '--json']);
        ctx.expect(plan.status === 0 && json(plan.stdout)?.present === true, `state-backup plan in ${id} exited ${plan.status}`);
        const bk = path.join(ctx.tmp, 'backups', id);
        const created = ctx.runChecked(`state-backup create in ${id}`, 'state-backup.mjs', ['create', bk, '--ws', ws, '--json']);
        const verified = created.status === 0 ? ctx.runChecked(`state-backup verify in ${id}`, 'state-backup.mjs', ['verify', bk, '--json']) : null;
        ctx.expect(created.status === 0 && verified?.status === 0, `state-backup create/verify in ${id} failed (exit ${created.status}/${verified?.status})`);
        // doctor is slow: the names most likely to break a path are enough
        if (['spaces', 'replacement', 'unicode', 'long'].includes(id)) {
          const d = ctx.runChecked(`doctor in ${id}`, 'doctor.mjs', ['--quick', '--json', '--ws', ws]);
          const rep = json(d.stdout);
          ctx.expect(d.status === 0 || d.status === 1, `doctor in ${id} exited ${d.status} (0 or 1 expected)`);
          ctx.expect(rep && sameFolder(rep.workspace, ws) && path.basename(rep.workspace).normalize('NFC') === path.basename(ws).normalize('NFC'), `doctor in ${id} named the workspace ${JSON.stringify(rep?.workspace)} instead of the one given`);
          ctx.expect(rep && rep.rows.every((r) => typeof r.result === 'string'), `doctor in ${id} printed a malformed row`);
        }
      }
    },
  },
  {
    id: 'no-secret-echo',
    what: 'Commands that print configuration, status or errors never print a secret from the environment, .env or config.',
    refs: ['Dodd-Zone/dodd#26 Local paths shipped in build', 'Dodd-Zone/dodd#29 Doctor trusts altered native binaries'],
    run(ctx) {
      const secrets = secretValues();
      const ws = path.join(ctx.tmp, 'with  secrets');
      makeWorkspace(ws, { secrets });
      const env = hostileEnv(ws, { secrets });
      const o = { env, secrets };
      const text = path.join(ctx.tmp, 'leaky.txt');
      fs.writeFileSync(text, `token ${secrets.GH_TOKEN}\nkey ${secrets.ANTHROPIC_API_KEY}\naws ${secrets.AWS_ACCESS_KEY_ID}\n`);
      const runs = [
        ['doctor text', 'doctor.mjs', ['--quick', '--ws', ws]],
        ['doctor json', 'doctor.mjs', ['--quick', '--json', '--ws', ws]],
        ['dodd doctor --plan', 'dodd.mjs', ['doctor', '--plan', '--json', '--ws', ws]],
        ['dodd (unknown action)', 'dodd.mjs', ['no-such-action', '--ws', ws]],
        ['state-inventory', 'state-inventory.mjs', ['--ws', ws, '--json']],
        ['state-backup status', 'state-backup.mjs', ['status', '--ws', ws, '--json']],
        ['state-backup plan', 'state-backup.mjs', ['plan', '--ws', ws, '--json']],
        ['state-backup bad option', 'state-backup.mjs', ['plan', `--ws=${ws}`]],
        ['leak-scan --text', 'leak-scan.mjs', ['--text', text]],
        ['move-content dry run', 'move-content.mjs', ['--ws', ws, '--move', 'tasks=tasks2']],
      ];
      for (const [label, script, args] of runs) {
        const r = ctx.runChecked(label, script, args, { ...o, allowStack: label.includes('unknown') });
        ctx.expect(r.status !== null, `${label} did not finish`);
      }
      const scan = ctx.run('leak-scan finds the planted token', 'leak-scan.mjs', ['--text', text], o);
      ctx.expect(scan.status === 1 && /token-github/.test(scan.out), 'leak-scan --text did not flag the planted token (the detector the redaction check leans on)');
    },
  },
  {
    id: 'move-content-confined',
    what: 'move-content refuses a target outside content/ (..'
      + ', drive, UNC-like, stream names) and never touches a junction target.',
    refs: ['Dodd-Zone/dodd#26 Extraction permits junctions or duplicate destinations', 'Dodd-Zone/dodd#26 Colon permits NTFS streams', 'Dodd-Zone/dodd#26 Nested POSIX link escapes root'],
    run(ctx) {
      const ws = path.join(ctx.tmp, 'ws');
      makeWorkspace(ws);
      const canary = makeCanary(ctx.tmp);
      dirLink(canary.dir, path.join(ws, 'content', 'missions', 'linked'));
      fs.mkdirSync(path.join(ws, 'content', 'missions', 'm1'), { recursive: true });
      // A link whose target does not exist yet: a folder made there later must not take a move.
      dirLink(path.join(ctx.tmp, 'not-yet'), path.join(ws, 'content', 'missions', 'dangling'));
      const outsideBefore = treeHash(canary.dir);
      const sidesBefore = listTree(ctx.tmp).filter((f) => !f.startsWith('ws/'));
      // The drive-letter target is last: on POSIX it is an ordinary folder name inside content/ and the move is legal.
      const attempts = ['../outside=x', 'tasks=../../outside/x', 'tasks=tasks/../../content2', 'tasks=../ws2', 'missions/linked/canary.txt=missions/m1/stolen.txt', 'missions/m1=missions/linked/m1', 'missions/m1=missions/dangling/m1', 'missions=C:/escape/x'];
      for (const mv of attempts) {
        const r = ctx.runChecked(`move ${mv}`, 'move-content.mjs', ['--ws', ws, '--move', mv, '--apply', '--allow-running']);
        ctx.expect(r.status !== null, `move ${mv} did not finish`);
        ctx.expect(treeHash(canary.dir) === outsideBefore, `move ${mv} changed the folder a junction points to`);
        ctx.expect(JSON.stringify(listTree(ctx.tmp).filter((f) => !f.startsWith('ws/'))) === JSON.stringify(sidesBefore), `move ${mv} wrote beside the workspace`);
        // Every attempt must be refused, not only left harmless: a move that exits 0 told the caller it was done. The drive-letter
        // target is an ordinary folder name on POSIX and is legal there.
        const legal = process.platform !== 'win32' && mv.endsWith('=C:/escape/x');
        if (!legal) ctx.expect(r.status !== 0 && /outside content|not possible|must be paths inside content|does not exist|already exists/.test(r.out), `move ${mv} was not refused (exit ${r.status}): ${r.out.slice(-160)}`);
      }
      ctx.expect(fs.existsSync(canary.file), 'the canary file outside the workspace is gone');
    },
  },
  {
    id: 'move-content-literal-names',
    what: 'Moving a folder whose name has $ sequences, spaces or unicode rewrites references literally and --rollback restores every byte.',
    refs: ['Dodd-Zone/dodd#35 Special replacement characters corrupt paths'],
    run(ctx) {
      const ws = path.join(ctx.tmp, 'ws');
      makeWorkspace(ws);
      const name = 'we ird-$&-$1-$$-é';
      const src = path.join(ws, 'content', 'missions', 'm1', 'sessions', name);
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, 'summary.md'), 's\n');
      const readme = path.join(ws, 'content', 'missions', 'm1', 'README.md');
      fs.writeFileSync(readme, `---\nstatus: active\n---\nsee missions/m1/sessions/${name}\n`);
      const before = treeHash(path.join(ws, 'content'));
      const mv = ctx.runChecked('move apply', 'move-content.mjs', ['--ws', ws, '--move', `missions/m1/sessions/${name}=missions/m2/sessions/${name}`, '--apply', '--allow-running']);
      ctx.expect(mv.status === 0, `move exited ${mv.status}`);
      ctx.expect(fs.readFileSync(readme, 'utf8').includes(`see missions/m2/sessions/${name}\n`), 'the reference was not rewritten to the new path literally');
      ctx.expect(fs.existsSync(path.join(ws, 'content', 'missions', 'm2', 'sessions', name, 'summary.md')), 'the folder did not arrive at its new path');
      const manifest = mv.out.match(/--rollback "([^"]+)"/)?.[1];
      ctx.expect(!!manifest, 'move did not name a rollback manifest');
      if (manifest) {
        const rb = ctx.runChecked('move rollback', 'move-content.mjs', ['--rollback', manifest, '--allow-running']);
        ctx.expect(rb.status === 0, `rollback exited ${rb.status}`);
        ctx.expect(treeHash(path.join(ws, 'content')) === before, 'rollback did not restore the content tree byte for byte');
      }
    },
  },
  {
    id: 'backup-links-not-followed',
    what: 'state-backup refuses, or skips, a junction standing in for state and never copies what it points to.',
    refs: ['Dodd-Zone/dodd#26 Extraction permits junctions or duplicate destinations', 'Dodd-Zone/dodd#30 Dist real path may leave dashboard'],
    run(ctx) {
      const ws = path.join(ctx.tmp, 'ws');
      makeWorkspace(ws);
      const canary = makeCanary(ctx.tmp);
      dirLink(canary.dir, path.join(ws, '.dodd', 'jobs'));
      const outsideBefore = treeHash(canary.dir);
      for (const [label, extra] of [['plain', []], ['allow-links', ['--allow-links']]]) {
        const bk = path.join(ctx.tmp, `bk-${label}`);
        const r = ctx.runChecked(`state-backup create ${label}`, 'state-backup.mjs', ['create', bk, '--ws', ws, '--json', ...extra]);
        if (label === 'plain') ctx.expect(r.status === 1, `create over a linked state folder exited ${r.status}; it must refuse (1)`);
        const copied = fs.existsSync(bk) ? listTree(bk).filter((f) => { const p = path.join(bk, f); return fs.statSync(p).isFile() && fs.readFileSync(p).includes('CANARY-'); }) : [];
        ctx.expect(copied.length === 0, `the backup (${label}) holds a copy of the file a junction pointed to: ${copied.join(', ')}`);
        ctx.expect(treeHash(canary.dir) === outsideBefore, `state-backup create (${label}) changed the folder the junction points to`);
      }
    },
  },
  {
    id: 'setup-hostile-names',
    what: 'dodd setup under an org folder with $ sequences, spaces and unicode records that exact path; names Windows drops, a path leaving the org and an org inside the core are refused before anything is created.',
    refs: ['Dodd-Zone/dodd#35 Special replacement characters corrupt paths', 'Dodd-Zone/dodd#35 Org inside core accepted', 'Dodd-Zone/dodd#35 Reserved paths bypass lexical check', 'Dodd-Zone/dodd#35 Org aliases mismatch'],
    run(ctx) {
      const env = ctx.env();
      const base = ['--core', CORE, '--yes', '--packs', 'none', '--sync', 'none', '--no-git', '--no-start'];
      const org = path.join(ctx.tmp, 'org $&-$1-é');
      const ok = ctx.runChecked('setup', 'setup.mjs', [...base, '--org', org], { env });
      ctx.expect(ok.status === 0, `setup under a hostile org name exited ${ok.status}`);
      ctx.expect(fs.existsSync(path.join(org, 'dodd', 'dodd.config.yaml')) && sameFolder(path.join(org, 'dodd-core'), CORE), 'the workspace is missing, or dodd-core does not lead to this core');
      const installs = path.join(env.HOME, '.dodd', 'installs.json');
      const recorded = fs.existsSync(installs) ? fs.readFileSync(installs, 'utf8') : '';
      ctx.expect(recorded.includes(JSON.stringify(org).slice(1, -1)), 'installs.json does not record the org path character for character');
      const before = treeHash(path.join(org, 'dodd'));
      const again = ctx.runChecked('setup again', 'setup.mjs', [...base, '--org', org], { env });
      ctx.expect(again.status === 0 && treeHash(path.join(org, 'dodd')) === before, 'a second setup failed or changed the workspace');
      // Only Windows drops a trailing dot or space, so only setup on Windows refuses them.
      const names = [...(process.platform === 'win32' ? [['a trailing dot', 'ws.', 'o-dot'], ['a trailing space', 'ws ', 'o-space']] : []), ['a path leaving the org', '..' + path.sep + 'x', 'o-up']];
      for (const [label, name, org2] of names) {
        const o = path.join(ctx.tmp, org2);
        const r = ctx.runChecked(`setup --ws ${label}`, 'setup.mjs', [...base, '--org', o, '--ws', path.join(o, name)], { env });
        ctx.expect(r.status !== 0 && !fs.existsSync(path.join(o, 'dodd-core')), `setup accepted ${label} (exit ${r.status}) or created the org first`);
      }
      for (const [i, name] of ['CON', 'nul.txt', 'nul:'].entries()) {
        const o = path.join(ctx.tmp, 'device-' + i);
        const r = ctx.runChecked('setup device name', 'setup.mjs', [...base, '--org', o, '--ws', path.join(o, name)], { env });
        ctx.expect(r.status !== 0 && !fs.existsSync(o), `setup accepted ${name} or created the org before refusing`);
      }
      const inner = path.join(CORE, 'ops', 'hostile-harness-inner-org');
      const nested = ctx.runChecked('setup org inside the core', 'setup.mjs', [...base, '--org', inner], { env });
      ctx.expect(nested.status !== 0 && !fs.existsSync(inner), 'setup accepted an org folder inside the core, or created it');
      removeTree(inner); // links first: if setup regressed and linked into the core, this must not follow them
    },
  },
  {
    id: 'move-workspace-literal',
    what: 'move-workspace to a path with $ sequences rewrites the stored records to that exact path and --rollback puts them back.',
    refs: ['Dodd-Zone/dodd#35 Special replacement characters corrupt paths', 'Dodd-Zone/dodd#35 Org aliases mismatch'],
    platforms: ['win32'],
    run(ctx) {
      const home = path.join(ctx.tmp, 'home');
      const oldWs = path.join(ctx.tmp, 'Lab', 'old ws');
      const newWs = path.join(ctx.tmp, 'Lab', 'new $&-$1 é');
      fs.mkdirSync(path.join(oldWs, 'content'), { recursive: true });
      fs.writeFileSync(path.join(oldWs, 'CLAUDE.md'), `Workspace at ${oldWs}\n`);
      const proj = path.join(home, '.claude', 'projects', claudeKey(oldWs));
      fs.mkdirSync(proj, { recursive: true });
      const transcript = path.join(proj, 's1.jsonl');
      fs.writeFileSync(transcript, JSON.stringify({ cwd: oldWs, message: 'x' }) + '\n');
      const args = ['--move', `${oldWs}=${newWs}`, '--home', home, '--allow-running', '--backup', path.join(ctx.tmp, 'backup')];
      const dry = ctx.runChecked('move-workspace dry run', 'move-workspace.mjs', args);
      ctx.expect(dry.status === 0 && fs.existsSync(oldWs), `dry run exited ${dry.status} or moved the folder`);
      const run = ctx.runChecked('move-workspace --apply', 'move-workspace.mjs', [...args, '--apply']);
      ctx.expect(run.status === 0 && fs.existsSync(newWs), `apply exited ${run.status} or did not move the folder`);
      const moved = path.join(home, '.claude', 'projects', claudeKey(newWs), 's1.jsonl');
      ctx.expect(fs.existsSync(moved) && JSON.parse(fs.readFileSync(moved, 'utf8').trim()).cwd === newWs, 'the transcript cwd is not the new path, character for character');
      ctx.expect(fs.existsSync(newWs) && fs.readFileSync(path.join(newWs, 'CLAUDE.md'), 'utf8') === `Workspace at ${newWs}\n`, 'a path written in a file inside the moved folder is not the new path, character for character');
      const rb = ctx.runChecked('move-workspace --rollback', 'move-workspace.mjs', ['--rollback', path.join(ctx.tmp, 'backup', 'manifest.json'), '--allow-running']);
      ctx.expect(rb.status === 0 && fs.existsSync(oldWs) && !fs.existsSync(newWs), `rollback exited ${rb.status} or left the folder at the new path`);
      ctx.expect(fs.existsSync(transcript) && JSON.parse(fs.readFileSync(transcript, 'utf8').trim()).cwd === oldWs, 'rollback did not restore the transcript');
    },
  },
];

export function runCase(c, { keep = false } = {}) {
  const ctx = makeCtx(c.id);
  const t0 = Date.now();
  let error = null;
  if (c.platforms && !c.platforms.includes(process.platform)) {
    ctx.dispose();
    return { id: c.id, status: 'skip', ms: 0, failures: [], notes: [`only on ${c.platforms.join(', ')}`] };
  }
  try { c.run(ctx); } catch (e) { error = e; }
  if (error) ctx.failures.push(`harness error: ${error.message}`);
  if (keep) ctx.notes.push(`kept ${ctx.tmp}`); else ctx.dispose();
  return { id: c.id, status: ctx.failures.length ? 'fail' : 'pass', ms: Date.now() - t0, failures: ctx.failures, notes: ctx.notes };
}

function main() {
  const argv = process.argv.slice(2);
  const known = new Set(['--case', '--list', '--json', '--keep']);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--case') { i++; continue; }
    if (!known.has(argv[i])) { console.error(`hostile-harness: unknown option ${argv[i]}`); process.exit(2); }
  }
  if (argv.includes('--list')) { for (const c of CASES) console.log(`${c.id}\t${c.what}`); return; }
  const at = argv.indexOf('--case');
  const wanted = at >= 0 ? String(argv[at + 1] ?? '').split(',').filter(Boolean) : null;
  if (at >= 0 && !wanted?.length) { console.error('hostile-harness: --case needs an id'); process.exit(2); }
  const bad = (wanted ?? []).filter((id) => !CASES.some((c) => c.id === id));
  if (bad.length) { console.error(`hostile-harness: no case ${bad.join(', ')} (see --list)`); process.exit(2); }
  const results = CASES.filter((c) => !wanted || wanted.includes(c.id)).map((c) => runCase(c, { keep: argv.includes('--keep') }));
  if (argv.includes('--json')) console.log(JSON.stringify({ platform: process.platform, results }, null, 2));
  else {
    for (const r of results) {
      console.log(`${r.status === 'pass' ? 'ok  ' : r.status === 'skip' ? 'skip' : 'FAIL'} ${r.id} (${(r.ms / 1000).toFixed(1)}s)${r.notes.length ? ` [${r.notes.join('; ')}]` : ''}`);
      for (const f of r.failures) console.log(`       - ${f}`);
    }
    console.log(`hostile-harness: ${results.filter((r) => r.status === 'pass').length} passed, ${results.filter((r) => r.status === 'fail').length} failed, ${results.filter((r) => r.status === 'skip').length} skipped`);
  }
  process.exit(results.some((r) => r.status === 'fail') ? 1 : 0);
}

if (isMainModule(import.meta.url)) main();
