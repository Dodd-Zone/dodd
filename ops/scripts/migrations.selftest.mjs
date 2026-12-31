#!/usr/bin/env node
// Self-test for the workspace migration runner (migrate.mjs, lib/migrations.mjs, lib/migration-runs.mjs)
// and doctor.mjs. The core's chain (migrations/) is empty at 0.60.0, so the runner is exercised on
// fixture migrations (fixtures/migrations/) and on synthetic ones built in this file.
// Hermetic: temp workspaces and a fake home; no network, no tokens.
//
//   node ops/scripts/migrations.selftest.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { satisfiesRange } from '../../packages/core-lib/src/version.mjs';
import { coreRulesState, coreRulesText, holdsCoreRules } from '../../packages/core-lib/src/core-rules.mjs';
import { loadedTwice, planCoreRules } from './lib/core-rules.mjs';
import { buildAgentsMd } from './lib/codex-agents-md.mjs';
import { gitStep, rulesNews } from './lib/core-rules-said.mjs';
import { revertMigrationRun } from './lib/migrations.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(CORE, 'package.json'), 'utf8')).version;
const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
if (!partArg) {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(['1', '2', '3'].map((p) => new Promise((resolve) => {
    const c = spawn(process.execPath, [self, '--part', p], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  })));
  let totalPassed = 0;
  let totalFailed = 0;
  for (const r of runs) {
    const lines = r.out.trimEnd().split(/\r?\n/);
    const m = /^(\d+)\/(\d+) migrations checks passed$/.exec(lines.at(-1) ?? '');
    if (m) { totalPassed += Number(m[1]); totalFailed += Number(m[2]) - Number(m[1]); lines.pop(); }
    else if (r.code !== 0) totalFailed += 1;
    if (lines.length && lines.some(Boolean)) console.log(lines.join('\n'));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`${totalPassed}/${totalPassed + totalFailed} migrations checks passed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
const want = (p) => partArg === 'all' || partArg === p;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), `dodd-migrations-${partArg}-`));
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${String(detail).slice(0, 600)}` : ''}`);
  }
};

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const read = (file) => fs.readFileSync(file, 'utf8');
const isDirAt = (ws, rel) => { try { return fs.statSync(path.join(ws, rel)).isDirectory(); } catch { return false; } };
const script = (name, args) => {
  const r = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', name), ...args], { encoding: 'utf8', input: '', env: { ...process.env, DODD_HOME: '', JARVIS_HOME: '' } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const scriptAsync = (name, args, extraEnv = {}) => new Promise((resolve) => {
  const c = spawn(process.execPath, [path.join(CORE, 'ops', 'scripts', name), ...args], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DODD_HOME: '', JARVIS_HOME: '', ...extraEnv },
  });
  let out = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { out += d; });
  c.on('close', (status) => resolve({ status, out }));
});
/** Every file of a workspace (text), without the move and migration records. */
const snapshot = (ws) => {
  const out = {};
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (/^\.dodd\/(content-moves|migrations)(\/|$)|^\.dodd\/migrations\.json$/.test(r)) continue;
      if (e.isDirectory()) {
        out[`${r}/`] = 'dir';
        walk(path.join(dir, e.name), r);
      } else out[r] = fs.readFileSync(path.join(dir, e.name), 'utf8');
    }
  };
  walk(ws, '');
  return out;
};
const status = (ws, home) => JSON.parse(script('migrate.mjs', ['--ws', ws, '--home', home, '--json']).out).migrations;
const stateOf = (rows) => Object.fromEntries(rows.map((r) => [r.id.slice(0, 4), r.state]));

const CONFIG = `# Workspace config, written by hand.
moduleRoots: []

# Who this is.
identity:
  name: Test

jobs:
  # Claude jobs.
  daily-briefing:
    enabled: false
`;

/** A workspace that is already current: new names, no content.yaml, the content from the templates. */
function newWorkspace(name) {
  const ws = path.join(TMP, name, 'ws');
  const home = path.join(TMP, name, 'home');
  put(path.join(ws, 'dodd.config.yaml'), CONFIG);
  put(path.join(ws, '.dodd', 'jobs', 'keep.txt'), 'state');
  fs.cpSync(path.join(CORE, 'templates', 'workspace', 'content'), path.join(ws, 'content'), { recursive: true });
  fs.copyFileSync(path.join(CORE, 'templates', 'workspace', '.gitattributes'), path.join(ws, '.gitattributes'));
  // The launcher a fresh workspace gets: it must not carry the pre-0.2.0 name.
  fs.copyFileSync(path.join(CORE, 'templates', 'workspace', 'start.bat'), path.join(ws, 'start.bat'));
  fs.cpSync(path.join(CORE, 'templates', 'workspace', '.claude', 'rules'), path.join(ws, '.claude', 'rules'), { recursive: true });
  // A Windows checkout of the core (core.autocrlf) has CRLF templates; a current workspace is LF.
  const lf = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) lf(f); else fs.writeFileSync(f, fs.readFileSync(f, 'latin1').replace(/\r\n/g, '\n'), 'latin1'); } };
  lf(path.join(ws, 'content'));
  put(path.join(ws, '.claude', 'rules', 'dodd-core.md'), coreRulesText(read(path.join(CORE, 'CLAUDE.core.md')), VERSION));
  put(path.join(ws, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'dodd@dodd': true } }, null, 2));
  put(path.join(home, '.claude', 'settings.json'), '{}');
  return { ws, home };
}


const FIXTURES = path.join(CORE, 'ops', 'scripts', 'fixtures', 'migrations');
/** migrate.mjs with the fixture chain instead of <core>/migrations. */
const fx = (ws, home, args) => script('migrate.mjs', ['--ws', ws, '--home', home, '--migrations', FIXTURES, ...args]);
const fxStatus = (ws, home) => JSON.parse(fx(ws, home, ['--json']).out).migrations;

try {
  if (want('1')) {
  // ---- version ranges (requires.core)
  check('satisfiesRange: lower bound', satisfiesRange('0.3.0', '>=0.3.0') && !satisfiesRange('0.2.9', '>=0.3.0'));
  check('satisfiesRange: every comparator must hold', satisfiesRange('0.4.2', '>=0.3.0 <0.5.0') && !satisfiesRange('0.5.0', '>=0.3.0 <0.5.0'));
  check('satisfiesRange: a bare version is exact', satisfiesRange('1.2.3', '1.2.3') && !satisfiesRange('1.2.4', '=1.2.3'));
  let threw = false;
  try {
    satisfiesRange('0.3.0', '~0.3');
  } catch {
    threw = true;
  }
  check('satisfiesRange: a malformed range throws', threw);

  // ---- the core's own chain: a workspace from the templates needs nothing, and nothing is written
  {
    const M = await import('./lib/migrations.mjs');
    const own = await M.loadMigrations(CORE);
    const files = fs.existsSync(path.join(CORE, 'migrations')) ? fs.readdirSync(path.join(CORE, 'migrations')).filter((f) => /^\d{4}-.*\.mjs$/.test(f)) : [];
    check('the core loads every migration file in migrations/', own.length === files.length, `${own.length} loaded, ${files.length} files`);
    // 0001-0020 were used before 0.60.0; an upgraded install may have them recorded in migrations.json.
    check('no migration reuses a number from before 0.60.0 (0001-0020)', files.every((f) => Number(f.slice(0, 4)) >= 21), files.join(', '));
    check('a missing migrations folder is an empty chain', (await M.loadMigrations(TMP, path.join(TMP, 'no-such-folder'))).length === 0);

    const { ws, home } = newWorkspace('current');
    const before = read(path.join(ws, 'dodd.config.yaml'));
    const s = status(ws, home);
    check('the workspace launcher template has no pre-rename name', !/jarvis/i.test(read(path.join(CORE, 'templates', 'workspace', 'start.bat'))));
    check('current workspace: every migration of this core is done', s.every((x) => x.state === 'done') && s.length === own.length, JSON.stringify(s));
    const text = script('migrate.mjs', ['--ws', ws, '--home', home]);
    check('current workspace: status says up to date', text.status === 0 && /Up to date/.test(text.out), text.out);
    const r = script('migrate.mjs', ['--ws', ws, '--home', home, '--apply', '--yes']);
    check('current workspace: --apply has nothing to apply', r.status === 0 && /Nothing to apply/.test(r.out), r.out);
    const plan = JSON.parse(script('migrate.mjs', ['--ws', ws, '--home', home, '--plan', '--json']).out);
    check('current workspace: --plan --json lists nothing pending', plan.journaledFrom === M.JOURNALED_FROM && plan.migrations.length === 0, JSON.stringify(plan));
    check('current workspace: no migrations.json and no run are written', !fs.existsSync(path.join(ws, '.dodd', 'migrations.json')) && !fs.existsSync(path.join(ws, '.dodd', 'migrations')));
    check('current workspace: the config is untouched', read(path.join(ws, 'dodd.config.yaml')) === before);
  }

  // ---- 0021: the copy of Dodd's rules is always written, and no text of the owner's is lost
  {
    const COPY = '.claude/rules/dodd-core.md', IMPORT = `@${COPY}`, ID = '0021-core-rules-copy';
    const source = read(path.join(CORE, 'CLAUDE.core.md'));
    const good = coreRulesText(source, VERSION), old = coreRulesText(`${source}\nAn older rule.\n`, '0.1.0');
    const edited = good.replace('## What this is', '## What this is to me');
    const coreFile = path.join(CORE, 'CLAUDE.core.md').split(path.sep).join('/');
    let n = 0;
    /** One workspace with this CLAUDE.md and copy (null: none), migrated twice. */
    const run = (claudeMd, copy, prepare = () => {}) => {
      const { ws, home } = newWorkspace(`rules-${++n}`);
      const md = path.join(ws, 'CLAUDE.md'), file = path.join(ws, COPY);
      if (claudeMd !== null) fs.writeFileSync(md, claudeMd);
      if (copy === null) fs.rmSync(file); else fs.writeFileSync(file, copy);
      prepare(ws);
      const args = ['--ws', ws, '--home', home, '--apply', '--yes'];
      const first = script('migrate.mjs', args);
      const text = (f) => (fs.existsSync(f) ? read(f) : null);
      const after = { ws, home, first, md: text(md), copy: text(file) };
      const second = script('migrate.mjs', args);
      after.ok = first.status === 0 && second.status === 0 && /Nothing to apply/.test(second.out) && text(md) === after.md && text(file) === after.copy;
      return after;
    };
    const said = (r) => `${r.first.out}\n${r.md}`;
    // Keeping the rules out goes on working: a file with only its first line, put there before the update that brings it.
    function keptOut() {
      const line = "<!-- Dodd's own rules -->";
      for (const [what, text] of [['the line by hand', `${line}\n`], ['with no newline', line], ['the first line of a copy', `${good.split('\n')[0]}\n`],
        ['with Windows line ends and a byte order mark', `\uFEFF${line}\r\n`], ['a line whose hash is that of no text', `${coreRulesText('').split('\n')[0]}\n`]]) for (const oldImport of [false, true]) {
        // With the old import of the core's file, the first update points it to the copy; then nothing changes any more.
        const was = oldImport ? `# W\n@${coreFile}\n` : '# W\n', then = oldImport ? `# W\n${IMPORT}\n` : was;
        const { ws, home } = newWorkspace(`kept-out-${++n}`);
        const md = path.join(ws, 'CLAUDE.md'), file = path.join(ws, COPY);
        fs.writeFileSync(md, was);
        fs.writeFileSync(file, text);
        const unchanged = () => read(file) === text && read(md) === then;
        const bad = [];
        const step = (name, ok, out = '') => { if (!ok || !unchanged()) bad.push(`${name}: ${out}`); };
        const first = script('migrate.mjs', ['--ws', ws, '--home', home, '--apply', '--yes']);
        step('first update', first.status === 0, first.out);
        for (const version of ['98.0.0', '99.0.0']) {
          const later = path.join(TMP, `later-core-${version}`);
          put(path.join(later, 'CLAUDE.core.md'), `${source}\nA rule of Dodd ${version}.\n`);
          put(path.join(later, 'package.json'), JSON.stringify({ version }));
          const p = planCoreRules(ws, later, { home });
          step(`update to ${version}`, !p.file && !p.moved && !p.claudeMd && loadedTwice(ws, later, { home }) === null, JSON.stringify(p));
        }
        // Its own HOME: setup records the install there.
        const setup = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'setup.mjs'), '--yes', '--no-start', '--org', path.dirname(ws), '--ws', ws],
          { encoding: 'utf8', input: '', env: { ...process.env, HOME: home, USERPROFILE: home, DODD_HOME: '', JARVIS_HOME: '', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', DODD_NO_BROWSER: '1' } });
        step('setup', setup.status === 0, `${setup.stdout}${setup.stderr}`);
        const doctor = script('doctor.mjs', ['--ws', ws, '--quick', '--home', home]).out;
        step('doctor', /Dodd's rules: .*holds only its first line/.test(doctor) && !/(warn|✗|!)[^\n]*Dodd's rules/i.test(doctor), doctor);
        const agents = buildAgentsMd(ws, CORE, { home }).text;
        step('AGENTS.md', !holdsCoreRules(agents), agents);
        const applied = path.join(ws, '.dodd', 'migrations.json');
        if (oldImport && !fs.existsSync(applied)) bad.push('way back: the update applied nothing');
        else if (oldImport) {
          const run = Object.values(JSON.parse(read(applied)).applied)[0].run;
          const back = script('migrate.mjs', ['--ws', ws, '--home', home, '--revert', run, '--yes']);
          if (back.status !== 0 || read(md) !== was || read(file) !== text || /load twice/.test(back.out)) bad.push(`way back: ${back.out}`);
        }
        check(`0021: rules kept out stay out (${what}${oldImport ? ', with the old import' : ''})`, !bad.length, bad.join('\n'));
      }
    }
    const lead = 'The Dodd core instructions are imported below (edit the path to point at your\ncore checkout). Add more.\n\n';

    let r = run(`# W\n\n${lead}@${coreFile}\n\n## Mine\n`, null);
    check('0021: the import leads to the copy, which is written; the rest of CLAUDE.md stays', r.ok && r.copy === good && r.md.includes(`\n${IMPORT}\n\n## Mine\n`) && !r.md.includes('edit the path') && r.md.includes('Add more.'), said(r));
    const runId = Object.values(JSON.parse(read(path.join(r.ws, '.dodd', 'migrations.json'))).applied)[0].run;
    const back = script('migrate.mjs', ['--ws', r.ws, '--home', r.home, '--revert', runId, '--yes']);
    check('0021: --revert brings the old import back and takes the copy away', back.status === 0 && read(path.join(r.ws, 'CLAUDE.md')).includes(`@${coreFile}`) && !fs.existsSync(path.join(r.ws, COPY)), back.out);

    r = run('\uFEFF# W\r\n\r\nMine first.\r\n@../moved/away/CLAUDE.core.md\r\nMine last.\r\n', null);
    check('0021: a changed or dead path, somewhere else in the file: only the path changes, also with CRLF and a byte order mark', r.ok && r.copy === good && r.md === `\uFEFF# W\r\n\r\nMine first.\r\n${IMPORT}\r\nMine last.\r\n`, said(r));
    r = run(`Read @${coreFile} first.\n\n\`@../dodd-core/CLAUDE.core.md\` \`see @../dodd-core/CLAUDE.core.md\`\n\n\`\`\`\n@../dodd-core/CLAUDE.core.md\n\`\`\`\n`, null);
    check('0021: an import inside a sentence counts, one in code does not', r.ok && r.md === `Read ${IMPORT} first.\n\n\`@../dodd-core/CLAUDE.core.md\` \`see @../dodd-core/CLAUDE.core.md\`\n\n\`\`\`\n@../dodd-core/CLAUDE.core.md\n\`\`\`\n`, said(r));
    r = run('# W\n@../moved\\ away/CLAUDE.core.md\n', null);
    check('0021: a path with a space, written `\\ `, is one path', r.ok && r.md === `# W\n${IMPORT}\n`, said(r));
    for (const [a, b] of [['Rules: ', '.'], ['Read ', ', then go on'], ['(see ', ')'], ['**', '**'], ['_', '_'], ['', '#top'], ['', '<br>']]) {
      r = run(`# W\n${a}@../moved/CLAUDE.core.md${b}\n`, null);
      check(`0021: an import between "${a}" and "${b}" is one, and what stands around it stays`, r.ok && r.copy === good && r.md === `# W\n${a}${IMPORT}${b}\n`, said(r));
    }
    r = run('# W\nmail me@example.org, @someone, @scope/name and @../moved/CLAUDE.core.md.bak\n', null);
    check('0021: an address, a person, a package or another file is no import of the rules', r.ok && r.copy === good && r.md === '# W\nmail me@example.org, @someone, @scope/name and @../moved/CLAUDE.core.md.bak\n', said(r));
    for (const [what, text] of [['one newline more', `${old}\n`], ['no final newline', old.trimEnd()]]) {
      r = run('# W\n', text);
      check(`0021: an older copy with ${what} is not an edited one`, r.ok && r.copy === good, said(r));
    }
    r = run('# W\n@../own/CLAUDE.core.md\n', null, (ws) => put(path.join(ws, '..', 'own', 'CLAUDE.core.md'), 'my version\n'));
    check("0021: the owner's own version of the rules stays the only one", r.ok && r.copy === null && r.md === '# W\n@../own/CLAUDE.core.md\n', said(r));
    r = run('# W\n@./mine.md\n', null, (ws) => put(path.join(ws, 'mine.md'), source.replace('## What this is', '## Mine')));
    check("0021: so does the owner's version under another name", r.ok && r.copy === null && r.md === '# W\n@./mine.md\n', said(r));
    r = run(`# W\n\n${source}`, null);
    check('0021: rules that stand in CLAUDE.md itself are not loaded a second time', r.ok && r.copy === null && r.md === `# W\n\n${source}`, said(r));
    const cutDown = `${good.split('\n')[0]}\n`;
    keptOut();
    const bringers = (ws, home) => script('doctor.mjs', ['--ws', ws, '--quick', '--home', home]).out;
    for (const md of ['# W\n@./between.md\n', '# W\nsee @./between.md first\n']) {
      r = run(md, null, (ws) => put(path.join(ws, 'between.md'), `@${coreFile}\n`));
      const out = bringers(r.ws, r.home);
      check(`0021: rules that come through a file between: the copy is written all the same, and doctor names the file (${md.split('\n')[1]})`, r.ok && r.copy === good && r.md === md && /loaded twice.*CLAUDE\.md imports \.\/between\.md/.test(out), out);
    }
    r = run('# W\n@./between.md\n', null, (ws) => put(path.join(ws, 'between.md'), `@../own/CLAUDE.core.md\n`) || put(path.join(ws, '..', 'own', 'CLAUDE.core.md'), source.replace('## What this is', '## Mine')));
    check("0021: the owner's own version behind a file between stays the only one", r.ok && r.copy === null, said(r));
    for (const [where, at] of [['CLAUDE.local.md', 'CLAUDE.local.md'], ['.claude/CLAUDE.md', '.claude/CLAUDE.md'], ["the org folder's CLAUDE.md", '../CLAUDE.md'], ["the user's own CLAUDE.md", '../home/.claude/CLAUDE.md']]) {
      r = run(`# W\n@${coreFile}\n`, null, (ws) => put(path.join(ws, at), `Read @${coreFile} first.\n`));
      const out = bringers(r.ws, r.home);
      check(`0021: rules that ${where} imports, too: the copy is written, and doctor names the file`, r.ok && r.copy === good && r.md === `# W\n${IMPORT}\n` && /Dodd's rules: loaded twice.*brings the rules, too.*Take them out of that file/.test(out), out);
      fs.rmSync(path.join(r.ws, at));
    }
    r = run(null, null, (ws) => put(path.join(ws, '..', 'home', '.claude', 'CLAUDE.md'), `@${coreFile}\n`));
    check('0021: a workspace without CLAUDE.md gets the copy, too', r.ok && r.copy === good && r.md === null, said(r));
    r = run('# W\n', null, (ws) => put(path.join(ws, '.claude', 'rules', 'team', 'mine.md'), source));
    check("0021: beside the owner's own rules file the copy is written, and doctor names that file", r.ok && r.copy === good && /loaded twice.*mine\.md brings the rules/.test(bringers(r.ws, r.home)), said(r));
    r = run('# W\n', null, (ws) => put(path.join(ws, '.claude', 'rules', 'mine.md'), `---\npaths:\n  - "x/**"\n---\n${source}`));
    check('doctor: a rules file for some paths only is not named', r.ok && r.copy === good && !/loaded twice/.test(bringers(r.ws, r.home)), said(r));
    {
      const { ws, home } = newWorkspace('rules-config-dir'), config = path.join(home, 'other');
      fs.rmSync(path.join(ws, COPY));
      fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# W\n');
      put(path.join(config, 'CLAUDE.md'), `@${coreFile}\n`);
      const before = process.env.CLAUDE_CONFIG_DIR;
      process.env.CLAUDE_CONFIG_DIR = config;
      try {
        const [mine, another] = [planCoreRules(ws, CORE), planCoreRules(ws, CORE, { home })];
        check("0021: with CLAUDE_CONFIG_DIR the user's own file is the one in that folder", !!mine.file && !!another.file && (put(path.join(ws, COPY), mine.file), loadedTwice(ws, CORE)?.includes(config)) && loadedTwice(ws, CORE, { home }) === null, JSON.stringify([mine.own, another.own]));
        fs.rmSync(path.join(ws, COPY));
      } finally { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; }
      fs.mkdirSync(path.join(ws, COPY));
      check("said: a copy that can't be read", /can't be read \(E\w+\), so nothing was changed/.test(rulesNews(ws, CORE, null).join()), rulesNews(ws, CORE, null).join());
    }
    const odd = newWorkspace('rules-unreadable'), oddMd = path.join(odd.ws, 'CLAUDE.md');
    fs.rmSync(path.join(odd.ws, COPY));
    put(path.join(odd.ws, COPY, 'x.md'), 'x');
    fs.writeFileSync(oddMd, `# W\n@${coreFile}\n`);
    const left = script('migrate.mjs', ['--ws', odd.ws, '--home', odd.home, '--apply', '--yes']);
    check("0021: a copy that can't be read is left alone and does not stop an update", left.status === 0 && read(oddMd) === `# W\n@${coreFile}\n`, left.out);
    r = run('# W\n', null);
    check('0021: with no import the copy is written and CLAUDE.md stays', r.ok && r.copy === good && r.md === '# W\n', said(r));
    r = run('# W\n', old);
    check("0021: another version's copy is written again", r.ok && r.copy === good, said(r));
    r = run('# W\n', good.replace(/\n/g, '\r\n'));
    check('0021: a copy with CRLF is the same copy', r.ok && r.copy === good.replace(/\n/g, '\r\n'), said(r));
    r = run(`# W\n@${coreFile}\n`, edited);
    check('0021: a copy that its owner edited stays, and is the only one that loads', r.ok && r.copy === edited && r.md === `# W\n${IMPORT}\n`, said(r));
    r = run('# W\n', source.replace('## What this is', '## Mine'));
    check('0021: so does a copy that the owner made by hand', r.ok && r.copy.includes('## Mine'), said(r));
    r = run(`# W\n@${coreFile}\n`, '# My notes on the core\n', (ws) => put(path.join(ws, '.claude', 'rules', 'dodd-core.own.md'), 'older\n'));
    check("0021: the owner's file of that name moves beside the copy, over nothing", r.ok && r.copy === good && read(path.join(r.ws, '.claude', 'rules', 'dodd-core.own-2.md')) === '# My notes on the core\n' && read(path.join(r.ws, '.claude', 'rules', 'dodd-core.own.md')) === 'older\n', said(r));
    r = run(null, null, (ws) => fs.writeFileSync(path.join(ws, 'CLAUDE.md'), Buffer.from([0x23, 0x20, 0xe4, 0x0a])));
    check('0021: a CLAUDE.md in another encoding is left alone and does not stop an update', r.ok && r.copy === null && fs.readFileSync(path.join(r.ws, 'CLAUDE.md')).equals(Buffer.from([0x23, 0x20, 0xe4, 0x0a])), said(r));
    if (process.platform !== 'win32') {
      r = run(null, null, (ws) => { put(path.join(ws, '..', 'dots', 'CLAUDE.md'), `@${coreFile}\n`); fs.symlinkSync('../dots/CLAUDE.md', path.join(ws, 'CLAUDE.md')); });
      check('0021: a CLAUDE.md linked out of the workspace is left alone and does not stop an update', r.ok && r.copy === null && r.md === `@${coreFile}\n`, said(r));
      const { ws: looped, home: loopedHome } = newWorkspace('rules-loop');
      for (const name of ['a', 'b']) fs.symlinkSync('.', path.join(looped, '.claude', 'rules', name));
      const ended = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'migrate.mjs'), '--ws', looped, '--home', loopedHome], { encoding: 'utf8', timeout: 15000 });
      check('0021: links in the rules folder that lead back to it come to an end', ended.status === 0, `${ended.signal ?? ''} ${ended.stderr}`);
      const linkedRules = (to) => (ws) => { put(path.join(ws, '.claude', 'rules', to), source); fs.symlinkSync(to, path.join(ws, '.claude', 'rules', 'mine.md')); };
      r = run(`# W\n@${coreFile}\n`, null, linkedRules('../../own/mine.md'));
      check('0021: beside a linked rules file the copy is written', r.ok && r.copy === good, said(r));
      r = run('# W\n', null, (ws) => { fs.rmSync(path.join(ws, '.claude', 'rules'), { recursive: true }); fs.symlinkSync('../../not-there', path.join(ws, '.claude', 'rules')); });
      check('0021: a rules folder linked to nothing is left alone and does not stop an update', r.ok && r.copy === null, said(r));
    }

    // ---- an older Dodd never replaces newer rules: what counts is the version of the line that belongs to the text
    const newer = coreRulesText(`${source}\nA newer rule.\n`, '99.0.0');
    const other = `${source}\nAnother rule.\n`, line = (v) => coreRulesText(other, v).split('\n')[0], text = (...lines) => `${lines.join('\n')}\n\n${other}`;
    const V = '1.2.3';
    for (const [what, copy, own, want] of [
      ['an older version', text(line('1.2.2')), V, 'stale'], ['a newer version', text(line('1.10.0')), V, 'newer'], ['the same version, not edited', text(line(V)), V, 'stale'],
      ['no version', text(line(null)), V, 'stale'], ['no first line', other, V, 'edited'], ['something that is no version', text(line('banana')), V, 'stale'],
      ['a line that is cut off', text(line('9.0.0').slice(0, 95)), V, 'stale'], ['a damaged hash', text(line('9.0.0').replace(/sha256:.{4}/, 'sha256:xxxx')), V, 'edited'],
      ['two lines, one of another text', text(newer.split('\n')[0], line('1.0.0')), V, 'stale'], ['two lines of this text', text(line('1.0.0'), line('9.0.0')), V, 'newer'],
      ['a pre-release of the next version', text(line('1.3.0-rc.1')), V, 'newer'], ['a pre-release of this version', text(line('1.2.3-rc.1')), V, 'stale'],
      ['a later pre-release', text(line('1.2.3-rc.10')), '1.2.3-rc.9', 'newer'], ['the release after its pre-release', text(line(V)), '1.2.3-rc.9', 'newer'],
      ['a build number', text(line('1.2.3+7')), V, 'stale'], ['any version, and a core that has none', text(line('0.0.1')), null, 'newer'], ['none, and a core that has none', text(line(null)), null, 'stale'],
      ['a newer version, edited', `${text(line('9.0.0'))}mine\n`, V, 'edited'], ['a merge conflict', `<<<<<<< HEAD\n${line(V)}\n=======\n${line('9.0.0')}\n>>>>>>> b\n\n${other}`, V, 'edited'],
      ['a newer version and Windows line ends', text(line('9.0.0')).replace(/\n/g, '\r\n'), V, 'newer'],
    ]) {
      const got = coreRulesState(copy, source, own).state;
      check(`the copy with ${what}: ${want}`, got === want, got);
    }
    r = run('# W\n', newer);
    check('0021: a newer copy is left alone, and the migration says so', r.ok && r.copy === newer && r.first.out.includes(`(.claude/rules/dodd-core.md is from Dodd 99.0.0, newer than this Dodd (${VERSION}), so it stays as it is)`), said(r));
    r = run(`# W\n@${coreFile}\n`, newer);
    check('0021: beside a newer copy the old import still leads to it, or the rules load twice', r.ok && r.copy === newer && r.md === `# W\n${IMPORT}\n` && r.first.out.includes('so it stays as it is'), said(r));
    for (const [what, first] of [['no version', coreRulesText(source).split('\n')[0]], ['no first line', ''], ['two first lines', `${good.split('\n')[0]}\n${good.split('\n')[0]}`]]) {
      r = run('# W\n', `${first}\n\n${source}`.replace(/^\n+/, ''));
      check(`0021: this Dodd's rules with ${what}: the line is repaired, so that no older Dodd replaces them`, r.ok && r.copy === good, said(r));
    }

    // ---- what is said about it, only when it happened
    const lines = (x) => x.first.out.split('\n').filter((l) => l.startsWith("Dodd's rules"));
    const git = (ws, ...a) => spawnSync('git', ['-C', ws, '-c', 'user.name=t', '-c', 'user.email=t@example.org', ...a], { encoding: 'utf8' });
    const inGit = (ws) => { git(ws, 'init', '-q'); git(ws, 'add', '-A'); git(ws, 'commit', '-qm', 'x'); };
    r = run(`# W\n@${coreFile}\n`, null);
    check('said: both files, and no step by hand without Git, Codex or Antigravity', lines(r).join('|') === `Dodd's rules: CLAUDE.md was changed and ${COPY} written.`, said(r));
    r = run(`# W\n@${coreFile}\n`, null, (ws) => { put(path.join(ws, 'AGENTS.md'), '<!-- GENERATED by dodd codex sync from CLAUDE.md; sources sha256:0; body sha256:0. -->\n'); inGit(ws); });
    check('said: git add for the new file, and the sync of whoever uses it', lines(r)[1] === `Dodd's rules, by hand: git add ${COPY}, then commit together with CLAUDE.md; if you use Codex, dodd sync codex; if you use Antigravity, dodd sync antigravity.` && lines(r).length === 2, said(r));
    r = run(`# W\n@${coreFile}\n`, null, (ws) => { put(path.join(ws, '.gitignore'), '.claude/\n'); inGit(ws); });
    check('said: a copy that Git ignores is named, and no command adds it', lines(r)[1]?.includes(`Git ignores ${COPY}, so another computer has no rules until its own update`) && !lines(r)[1].includes('add -f'), said(r));
    r = run(`# W\n@${coreFile}\n`, cutDown, (ws) => { git(ws, 'init', '-q'); git(ws, 'add', 'CLAUDE.md'); git(ws, 'commit', '-qm', 'x'); });
    check('said: a one-line file that was there before goes into Git with CLAUDE.md, or another computer writes the rules', r.copy === cutDown && lines(r)[1] === `Dodd's rules, by hand: git add ${COPY}, then commit together with CLAUDE.md.`, said(r));
    r = run(`# W\n@${coreFile}\n`, cutDown, inGit);
    check('said: one that is in Git already is not named again', lines(r)[1] === "Dodd's rules, by hand: commit CLAUDE.md.", said(r));
    // The workspace is a folder of a larger repository, with a name that Git would put in quotes.
    const parts = path.join(TMP, 'parts'), inside = path.join(parts, 'my wörk');
    put(path.join(inside, 'CLAUDE.md'), '# W\n');
    git(parts, 'init', '-q'); git(parts, 'add', '.'); git(parts, 'commit', '-qm', 'x');
    fs.writeFileSync(path.join(inside, 'CLAUDE.md'), '# W\nmine\n');
    put(path.join(inside, COPY), 'x\n');
    check('said: Git knows the files also in a folder with a blank and an umlaut', gitStep(inside, [COPY, 'CLAUDE.md']) === `git add ${COPY}, then commit together with CLAUDE.md` && gitStep(inside, ['CLAUDE.md']) === 'commit CLAUDE.md', [gitStep(inside, [COPY, 'CLAUDE.md']), gitStep(inside, ['CLAUDE.md'])]);
    r = run('# W\n', old, inGit);
    check('said: a later copy is only to be committed', lines(r).join('|') === `Dodd's rules: ${COPY} was written.|Dodd's rules, by hand: commit ${COPY}.`, said(r));
    r = run('# W\n', '# My notes\n', inGit);
    check("said: the owner's file that moved, and git add for it", lines(r)[0] === `Dodd's rules: ${COPY} was written and your own file of that name is .claude/rules/dodd-core.own.md now.` && lines(r)[1].includes('git add .claude/rules/dodd-core.own.md, then commit'), said(r));
    const OWN = '.claude/rules/dodd-core.own.md', ignoring = (ws) => { put(path.join(ws, '.gitignore'), '.claude/\n'); inGit(ws); };
    r = run(`# W\n@${coreFile}\n`, '# My notes\n', ignoring);
    check("said: the owner's own file that Git ignores is in no command", lines(r)[0].includes(`your own file of that name is ${OWN} now`) && lines(r)[1].includes('commit CLAUDE.md') && !lines(r)[1].includes('git add') && !lines(r)[1].includes(OWN), said(r));
    r = run(`# W\n@${coreFile}\n`, null, (ws) => { put(path.join(ws, '.gitignore'), 'CLAUDE.md\n'); inGit(ws); });
    check('said: a CLAUDE.md that Git ignores is in no command', lines(r)[1]?.includes(`git add ${COPY}, then commit`) && !lines(r)[1].includes('CLAUDE.md'), said(r));
    r = run(`# W\n@${coreFile}\n`, null, (ws) => { put(path.join(ws, '.gitignore'), 'CLAUDE.md\n.claude/\n'); inGit(ws); put(path.join(ws, 'other.txt'), 'x\n'); });
    check('said: nothing about Git when it ignores both files', !lines(r).join().includes('Git') && !lines(r).join().includes('commit'), said(r));
    r = run(`# W\n@${coreFile}\n`, edited, ignoring);
    check('said: nor is a copy with words of the owner that Git ignores', r.copy === edited && !lines(r).join().includes('add -f') && lines(r)[1].includes('commit CLAUDE.md') && lines(r)[1].includes(`Git ignores ${COPY}`), said(r));
    r = run(`# W\n@${coreFile}\n`, '# My notes\n', (ws) => { put(path.join(ws, '.gitignore'), '.claude/\n'); inGit(ws); git(ws, 'add', '-f', COPY); git(ws, 'commit', '-qm', 'y'); });
    check("said: the owner's file was in Git although its folder is ignored: it is not any more, and nothing adds it", lines(r)[1].includes(`commit ${COPY} and CLAUDE.md`) && lines(r)[1].includes(`your own file was in Git and is not any more: Git ignores ${OWN}`) && !lines(r)[1].includes('add -f'), said(r));
    for (const [what, copy] of [['nothing to do', good], ['a newer copy', newer], ['an edited copy', edited]]) {
      r = run('# W\n', copy, inGit);
      check(`said: with ${what} nothing claims to be written`, r.ok && !lines(r).length, said(r));
    }

    // ---- the way back, byte for byte, and when the copy changed since
    const undo = (x) => script('migrate.mjs', ['--ws', x.ws, '--home', x.home, '--revert', Object.values(JSON.parse(read(path.join(x.ws, '.dodd', 'migrations.json'))).applied)[0].run, '--yes']);
    r = run(`# W\r\n@${coreFile}\r\nlast`, newer);
    let u = undo(r);
    check('0021: --revert after a newer copy was left alone: every byte as before', u.status === 0 && read(path.join(r.ws, 'CLAUDE.md')) === `# W\r\n@${coreFile}\r\nlast` && read(path.join(r.ws, COPY)) === newer, u.out);
    // A way back that was stopped behind the files, before it was noted: the next one takes the same run back again.
    r = run(`# W\n@${coreFile}\n`, 'my original file\n');
    const ownRun = Object.values(JSON.parse(read(path.join(r.ws, '.dodd', 'migrations.json'))).applied)[0].run;
    const twiceBack = [1, 2].map(() => revertMigrationRun(r.ws, ownRun, path.join(r.ws, '.dodd')));
    check("0021: the owner's file of that name comes back, also when the same run is taken back twice", twiceBack.every((x) => x.state === 'reverted') && read(path.join(r.ws, COPY)) === 'my original file\n' && !fs.existsSync(path.join(r.ws, OWN)) && read(path.join(r.ws, 'CLAUDE.md')) === `# W\n@${coreFile}\n`, JSON.stringify(twiceBack));
    // Only the file itself in its old place means that the way back is done; a link to the same bytes doesn't.
    r = run(`# W\n@${coreFile}\n`, 'my original file\n');
    fs.rmSync(path.join(r.ws, COPY));
    fs.renameSync(path.join(r.ws, OWN), path.join(r.ws, 'elsewhere.md'));
    let linked = true;
    try { fs.symlinkSync(path.join(r.ws, 'elsewhere.md'), path.join(r.ws, COPY), 'file'); } catch { linked = false; } // Windows without the right to
    if (linked) check('0021: a link to the moved file is not the file back in its place', undo(r).status !== 0 && read(path.join(r.ws, 'elsewhere.md')) === 'my original file\n' && fs.lstatSync(path.join(r.ws, COPY)).isSymbolicLink());
    r = run(`# W\n@${coreFile}\n`, 'my original file\n');
    fs.appendFileSync(path.join(r.ws, COPY), 'my later words\n');
    const later = read(path.join(r.ws, COPY));
    u = undo(r);
    check("0021: --revert leaves a changed copy alone, and then the owner's own file stays beside it", u.status !== 0 && read(path.join(r.ws, COPY)) === later && read(path.join(r.ws, OWN)) === 'my original file\n', u.out);
    r = run(`# W\n@${coreFile}\n`, null);
    fs.writeFileSync(path.join(r.ws, COPY), newer);
    u = undo(r);
    check('0021: --revert when another copy came since: it stays, and the rules that load twice are named', u.status === 1 && read(path.join(r.ws, COPY)) === newer && /Dodd's rules load twice now/.test(u.out), u.out);

    const row = (ws, home) => { const out = script('doctor.mjs', ['--ws', ws, '--quick', '--json', '--home', home]).out; return JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('\n}') + 2)).rows.filter((x) => /Dodd's rules|imports/.test(x.check)); };
    const { ws, home } = newWorkspace('rules-doctor');
    fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# W\n');
    const rows = row(ws, home);
    check('doctor: a current copy is ok, and no import is no warning', rows.find((x) => x.check === "Dodd's rules")?.result === 'ok' && rows.every((x) => x.result === 'ok'), JSON.stringify(rows));
    for (const [what, text, words] of [['stale', old, 'other rules than this Dodd'], ['newer', newer, `is from Dodd 99.0.0, newer than this Dodd (${VERSION}), so it stays as it is: update this Dodd`], ['edited', edited, 'edited'], ['missing', null, 'missing']]) {
      if (text === null) fs.rmSync(path.join(ws, COPY)); else fs.writeFileSync(path.join(ws, COPY), text);
      const x = row(ws, home).find((y) => y.check === "Dodd's rules");
      check(`doctor: a ${what} copy is a warning that says so`, x?.result === 'warn' && x.detail.includes(words), JSON.stringify(x));
    }
    fs.writeFileSync(path.join(ws, COPY), good);
    put(path.join(ws, 'mine', 'CLAUDE.core.md'), 'my version\n');
    fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# W\n@mine/CLAUDE.core.md\n');
    const twice = row(ws, home).find((x) => x.check === "Dodd's rules");
    check('doctor: an own version imported beside the copy is named', twice?.result === 'warn' && twice.detail.includes('loaded twice') && twice.detail.includes('with its line in CLAUDE.md'), JSON.stringify(twice));
    check('0021 is the migration under test', fs.existsSync(path.join(CORE, 'migrations', `${ID}.mjs`)));
  }

  // ---- the runner's whole flow on a fixture chain: automatic, consent, manual, skip, plan, revert
  {
    const { ws, home } = newWorkspace('flow');
    const cfg = read(path.join(ws, 'dodd.config.yaml'));
    const s0 = stateOf(fxStatus(ws, home));
    check('fixture chain: the automatic one is pending, the consent one needs a yes, the manual one is not needed yet', s0['0901'] === 'pending' && s0['0902'] === 'consent' && s0['0903'] === 'done', JSON.stringify(s0));
    put(path.join(ws, 'content', 'fixture-a', 'README.md'), '# a\n');
    put(path.join(ws, 'content', 'fixture-b', 'README.md'), '# b\n');
    check('two candidates: the manual one needs a person', stateOf(fxStatus(ws, home))['0903'] === 'manual');
    check('status writes nothing', !fs.existsSync(path.join(ws, '.dodd', 'migrations.json')) && !fs.existsSync(path.join(ws, '.dodd', 'migrations')));

    const plan = JSON.parse(fx(ws, home, ['--plan', '--json']).out);
    const p1 = plan.migrations.find((x) => x.id === '0901-fixture-config-key');
    check('--plan --json lists each pending migration with its plan and declared writes', p1?.plan.includes('fixtureKey') && p1.writes?.some((w) => w.path === 'dodd.config.yaml') && plan.migrations.some((x) => x.state === 'consent') && !plan.migrations.some((x) => x.state === 'manual'), JSON.stringify(plan.migrations));
    check('--plan writes nothing', !fs.existsSync(path.join(ws, '.dodd', 'migrations')) && read(path.join(ws, 'dodd.config.yaml')) === cfg);

    const a = fx(ws, home, ['--apply', '--yes']);
    check('--apply runs only the automatic one, and names the one that needs a yes', a.status === 0 && /== 0901/.test(a.out) && !/== 0902/.test(a.out) && /0902-fixture-consent needs your yes/.test(a.out), a.out);
    const migrated = read(path.join(ws, 'dodd.config.yaml'));
    check('writeDoc keeps the comments and order, and adds the key', migrated.startsWith(cfg.trimEnd()) && /fixtureKey: true/.test(migrated) && migrated.includes('# Claude jobs.'), migrated);
    check('the new file is written', read(path.join(ws, 'content', 'fixture-note.md')) === '# Fixture note\n');
    check('a backup of the changed config is kept', fs.readdirSync(path.join(ws, '.dodd', 'migrations', 'backups')).length === 1);
    const rec = JSON.parse(read(path.join(ws, '.dodd', 'migrations.json')));
    const runId = rec.applied['0901-fixture-config-key']?.run;
    check('migrations.json records the applied one with its run', Object.keys(rec.applied).join() === '0901-fixture-config-key' && !!runId && fs.existsSync(path.join(ws, '.dodd', 'migrations', 'runs', runId, 'run.json')), JSON.stringify(rec));

    const once = snapshot(ws);
    const again = fx(ws, home, ['--apply', '--yes']);
    const diff = [...new Set([...Object.keys(once), ...Object.keys(snapshot(ws))])].filter((k) => once[k] !== snapshot(ws)[k]);
    check('a second --apply changes nothing', again.status === 0 && /Nothing to apply/.test(again.out) && diff.length === 0, `${again.out}\n${diff.join('\n')}`);

    const skipAuto = fx(ws, home, ['--skip', '0901']);
    check('--skip refuses a migration that is not waiting on anyone', skipAuto.status === 2, skipAuto.out);
    const sk = fx(ws, home, ['--skip', '0902']);
    check('--skip records a consent migration as skipped', sk.status === 0 && stateOf(fxStatus(ws, home))['0902'] === 'skipped', sk.out);
    const man = fx(ws, home, ['--apply', '0903', '--yes']);
    check('--apply of a migration that needs a person refuses and writes nothing', man.status === 2 && /needs a decision first/.test(man.out), man.out);
    const yes = fx(ws, home, ['--apply', '0902', '--yes']);
    check('--apply <id> runs a skipped consent migration', yes.status === 0 && read(path.join(ws, 'fixture-consent.txt')) === 'yes\n' && stateOf(fxStatus(ws, home))['0902'] === 'done', yes.out);
    const unknown = fx(ws, home, ['--apply', '0999', '--yes']);
    check('--apply of an unknown id refuses and lists the known ones', unknown.status === 2 && /no migration '0999'/.test(unknown.out) && unknown.out.includes('0901-fixture-config-key'), unknown.out);

    const rv = fx(ws, home, ['--revert', runId, '--yes']);
    check('--revert undoes the run: the config and the new file are back, and the migration is pending again',
      rv.status === 0 && read(path.join(ws, 'dodd.config.yaml')) === cfg && !fs.existsSync(path.join(ws, 'content', 'fixture-note.md')) && stateOf(fxStatus(ws, home))['0901'] === 'pending', rv.out);
  }
  }

  // ---- doctor on a current workspace: the migrations row, the index budget, frontmatter language
  if (want('2')) {
    const { ws, home } = newWorkspace('doctor');
    const fmDir = path.join(ws, 'content', 'vault', 'fm-lang');
    fs.mkdirSync(fmDir, { recursive: true });
    const plant = (name, text) => fs.writeFileSync(path.join(fmDir, name), text);
    // Frontmatter in a language other than YAML/JSON (S-01 follow-up).
    plant('js.md', '---js\n({ title: "x" })\n---\nbody\n');
    plant('upper.MD', '---JavaScript\n({})\n---\nbody\n');
    plant('coffee.md', '---coffee\ntitle: x\n---\nbody\n');
    plant('plain.md', '---\ntitle: x\n---\nbody\n');
    plant('yaml-lang.md', '---yaml\ntitle: x\n---\nbody\n');
    plant('json-lang.md', '---json\n{"title":"x"}\n---\nbody\n');
    plant('rule.md', '----\nnot frontmatter\n');

    const indexFolder = path.join(ws, '.dodd', 'index');
    fs.mkdirSync(indexFolder, { recursive: true });
    const Db = createRequire(path.join(CORE, 'packages/content-index/package.json'))('better-sqlite3');
    const budgetFixture = new Db(path.join(indexFolder, 'content.db'));
    budgetFixture.exec("CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES ('rebuildMs', '2001')");
    budgetFixture.close();

    // A workspace still named for the pre-0.2.0 name is reported, with where to read about it.
    const oldFx = newWorkspace('doctor-legacy');
    fs.renameSync(path.join(oldFx.ws, 'dodd.config.yaml'), path.join(oldFx.ws, 'jarvis.config.yaml'));
    fs.renameSync(path.join(oldFx.ws, '.dodd'), path.join(oldFx.ws, '.jarvis'));

    const [doc, old] = await Promise.all([
      scriptAsync('doctor.mjs', ['--ws', ws, '--home', home, '--quick', '--json']),
      scriptAsync('doctor.mjs', ['--ws', oldFx.ws, '--home', oldFx.home, '--quick', '--json']),
    ]);
    let report = null;
    try {
      report = JSON.parse(doc.out.slice(doc.out.indexOf('{')));
    } catch {
      /* reported below */
    }
    check('doctor runs on a current workspace and prints JSON', !!report, doc.out);
    if (report) {
      const row = (sec, c) => report.rows.find((x) => x.section === sec && x.check.startsWith(c));
      const migRows = report.rows.filter((x) => x.section === 'Migrations');
      const own = (await (await import('./lib/migrations.mjs')).loadMigrations(CORE)).length;
      check('doctor: the migrations section is ok with nothing pending', migRows.length >= 1 && migRows.every((x) => x.result === 'ok') && (own > 0 || migRows.some((x) => x.detail === 'none in this core')), JSON.stringify(migRows));
      check('doctor warns when the last complete index rebuild exceeded two seconds', row('Content index', 'full rebuild')?.result === 'warn' && row('Content index', 'full rebuild').detail.includes('2001 ms'));
      const fmRow = report.rows.find((x) => x.check === 'frontmatter language');
      check('doctor: non-YAML/JSON frontmatter is a warning naming the files', fmRow?.result === 'warn' && fmRow.detail.includes('fm-lang/js.md (---js)') && fmRow.detail.includes('fm-lang/upper.MD (---javascript)') && fmRow.detail.includes('fm-lang/coffee.md (---coffee)'), JSON.stringify(fmRow));
      check('doctor: YAML, JSON and plain files are not flagged', !!fmRow && !/plain|yaml-lang|json-lang|rule/.test(fmRow.detail), JSON.stringify(fmRow));
      check('doctor: exit code follows the failures', (doc.status === 1) === report.counts.fail > 0, `${doc.status} ${JSON.stringify(report.counts)}`);
    }
    let oldRows = [];
    try { oldRows = JSON.parse(old.out.slice(old.out.indexOf('{'))).rows; } catch { /* below */ }
    const nameRow = oldRows.find((x) => x.section === 'Config' && x.check === 'file name');
    check('doctor: an old state folder alone needs migration', oldRows.some((x) => x.check === 'state folder' && x.result === 'fail' && x.detail.includes('.jarvis')));
    check('doctor: the old config is refused with a pointer to the pre-0.60 notes', nameRow?.result === 'fail' && nameRow.detail.includes('Workspaces from before 0.60'), JSON.stringify(nameRow));
  }

  // ---- doctor's presence row: fresh, stale, missing, unreadable, DODD_PRESENCE=0; never a failure
  if (want('3')) {
    const plant = (dir, session, minutesAgo, harness = 'claude-code') => put(path.join(dir, `${session}.json`), JSON.stringify({ session, harness, lastEvent: 'tool', lastSeen: new Date(Date.now() - minutesAgo * 60_000).toISOString() }));
    const presenceRow = async (fx, env = {}) => {
      const r = await scriptAsync('doctor.mjs', ['--ws', fx.ws, '--home', fx.home, '--quick', '--json'], { DODD_PRESENCE: '', ...env });
      try {
        return JSON.parse(r.out.slice(r.out.indexOf('{'))).rows.find((x) => x.section === 'Claude Code' && x.check === 'presence') || null;
      } catch {
        return null;
      }
    };
    const fxEmpty = newWorkspace('presence-empty');
    const fxFresh = newWorkspace('presence-fresh');
    plant(path.join(fxFresh.ws, '.dodd', 'presence'), 'aaaaaaaa-1111-4111-8111-111111111111', 4, 'codex');
    plant(path.join(fxFresh.ws, '.dodd', 'presence'), 'bbbbbbbb-2222-4222-8222-222222222222', 30 * 60);
    put(path.join(fxFresh.ws, '.dodd', 'presence', 'cccccccc-3333-4333-8333-333333333333.json'), '{ not json');
    const fxStale = newWorkspace('presence-stale');
    const staleDir = path.join(fxStale.ws, '.dodd', 'presence');
    plant(staleDir, 'bbbbbbbb-2222-4222-8222-222222222222', 30 * 60);
    put(path.join(staleDir, 'cccccccc-3333-4333-8333-333333333333.json'), '{ not json');
    const fxBad = newWorkspace('presence-bad');
    put(path.join(fxBad.ws, '.dodd', 'presence', 'cccccccc-3333-4333-8333-333333333333.json'), '{ not json');
    const fxNoPlugin = newWorkspace('presence-noplugin');
    put(path.join(fxNoPlugin.ws, '.claude', 'settings.json'), '{}');

    const [rEmpty, rFresh, rStale, rBad, rOff, rNoPlugin] = await Promise.all([
      presenceRow(fxEmpty),
      presenceRow(fxFresh),
      presenceRow(fxStale),
      presenceRow(fxBad),
      presenceRow(fxBad, { DODD_PRESENCE: '0' }),
      presenceRow(fxNoPlugin),
    ]);
    check('presence: no folder with the plugin enabled is a warning with the hint, not a failure', rEmpty?.result === 'warn' && rEmpty.detail.includes('DODD_PRESENCE') && !fs.existsSync(path.join(fxEmpty.ws, '.dodd', 'presence')), JSON.stringify(rEmpty));
    check('presence: a fresh file is ok, counts only the last day, names the newest harness', rFresh?.result === 'ok' && /^1 session\(s\) seen in the last day, newest 4 min ago \(codex\)/.test(rFresh.detail) && rFresh.detail.includes('1 unreadable'), JSON.stringify(rFresh));
    check('presence: only stale files is a warning with the hint', rStale?.result === 'warn' && rStale.detail.includes('newest 30 h ago') && rStale.detail.includes('DODD_PRESENCE'), JSON.stringify(rStale));
    check('presence: doctor deletes nothing, stale or unreadable', fs.existsSync(path.join(staleDir, 'bbbbbbbb-2222-4222-8222-222222222222.json')) && fs.existsSync(path.join(staleDir, 'cccccccc-3333-4333-8333-333333333333.json')));
    check('presence: only an unreadable file is a warning', rBad?.result === 'warn' && rBad.detail.includes('no readable file'), JSON.stringify(rBad));
    check('presence: DODD_PRESENCE=0 is info, never a warning', rOff?.result === 'info' && rOff.detail.includes('DODD_PRESENCE=0'), JSON.stringify(rOff));
    check('presence: no folder without the plugin is info', rNoPlugin?.result === 'info', JSON.stringify(rNoPlugin));
  }

  // ---- run records (contract section 5, M1-M6): journaled writes, failure revert, --revert, declared writes
  if (want('1')) {
    const M = await import('./lib/migrations.mjs');
    const { scanMigrationSource } = await import('./lib/migration-runs.mjs');
    const CRASH = new Error('simulated crash');
    const setup = (name) => {
      const { ws, home } = newWorkspace(name);
      return { ws, home, ctx: M.makeContext({ ws, core: CORE, home }), cfg: read(path.join(ws, 'dodd.config.yaml')) };
    };
    // A synthetic journaled migration: needed while `a.txt` does not hold `text`.
    const mig = (id, writes, apply, text = 'A\n') => ({ id, title: id, consent: false, apply,
      detect: (ctx) => (fs.existsSync(path.join(ctx.ws, 'a.txt')) && read(path.join(ctx.ws, 'a.txt')) === text ? { needed: false } : { needed: true, plan: `write ${id}`, writes }) });
    const one = mig('0018-one', [{ op: 'write', path: 'a.txt' }, { op: 'write', path: 'dodd.config.yaml' }], (ctx) => {
      ctx.writeFile(path.join(ctx.ws, 'a.txt'), 'A\n');
      ctx.writeFile(path.join(ctx.ws, 'dodd.config.yaml'), `${read(path.join(ctx.ws, 'dodd.config.yaml'))}# migrated\n`);
    });
    const runJson = (ws, id) => JSON.parse(read(path.join(ws, '.dodd', 'migrations', 'runs', id, 'run.json')));

    // M1: a migration fails part-way: the whole run is reverted, records included.
    {
      const { ws, ctx, cfg } = setup('m1');
      const two = { id: '0019-two', title: 'two', consent: false, detect: () => ({ needed: true, plan: 'p', writes: [{ op: 'write', path: 'notes/b.md' }] }),
        apply: (c) => { c.writeFile(path.join(c.ws, 'notes', 'b.md'), 'B\n'); throw new Error('boom'); } };
      const r = await M.applyRun(ctx, [one, two], { coreVersion: '0.52.0' });
      check('M1: a failing migration fails the run and reverts it', !r.ok && r.failed === '0019-two' && r.revert.state === 'reverted', JSON.stringify(r.revert));
      check('M1: every write of the run is undone (a create, a write, a new folder)', !fs.existsSync(path.join(ws, 'a.txt')) && read(path.join(ws, 'dodd.config.yaml')) === cfg && !fs.existsSync(path.join(ws, 'notes')));
      check('M1: the run is recorded as reverted, and nothing is left applied', runJson(ws, r.run).state === 'reverted' && !M.readRecord(ws).applied['0018-one']);
    }

    // M2: a crash between the journal entry and the file write.
    {
      const { ws, home, cfg } = setup('m2');
      const ctx = M.makeContext({ ws, core: CORE, home, fault: (p) => { if (p === 'journaled' && fs.existsSync(path.join(ws, 'a.txt'))) throw CRASH; } });
      const { startRun } = await import('./lib/migration-runs.mjs');
      ctx.run = startRun({ ws, stateDir: ctx.stateDir, core: '0.52.0' });
      let crashed = false;
      try { await M.applyMigration(ctx, one, '0.52.0'); } catch (e) { crashed = e === CRASH; }
      const id = ctx.run.record.run;
      const rec = runJson(ws, id);
      const last = rec.entries.at(-1);
      check('M2: the crash leaves the run applying, with one entry and its before-image but no after', crashed && rec.state === 'applying' && last.path === 'dodd.config.yaml' && !('after' in last)
        && read(path.join(ws, '.dodd', 'migrations', 'runs', id, last.before.file)) === cfg && read(path.join(ws, 'dodd.config.yaml')) === cfg, JSON.stringify(rec.entries));
      const r = script('migrate.mjs', ['--ws', ws, '--revert', id, '--yes']);
      check('M2: --revert handles the entry with no after and undoes the rest', r.status === 0 && !fs.existsSync(path.join(ws, 'a.txt')) && read(path.join(ws, 'dodd.config.yaml')) === cfg && runJson(ws, id).state === 'reverted', r.out);
    }

    // M3: a file the user edited after the run is left alone; the revert is partial.
    {
      const { ws, ctx, cfg } = setup('m3');
      const r = await M.applyRun(ctx, [one], { coreVersion: '0.52.0' });
      check('M3: the run applied and migrations.json names it', r.ok && M.readRecord(ws).applied['0018-one']?.run === r.run && runJson(ws, r.run).state === 'applied');
      put(path.join(ws, 'a.txt'), 'my own edit\n');
      const rv = script('migrate.mjs', ['--ws', ws, '--revert', r.run, '--yes']);
      check('M3: --revert exits non-zero and lists the edited file', rv.status === 1 && /a\.txt/.test(rv.out) && runJson(ws, r.run).state === 'partial', rv.out);
      check('M3: the edited file is untouched, the rest is restored', read(path.join(ws, 'a.txt')) === 'my own edit\n' && read(path.join(ws, 'dodd.config.yaml')) === cfg);
    }
    {
      const { ws, ctx } = setup('m3b');
      const r = await M.applyRun(ctx, [one], { coreVersion: '0.52.0' });
      const entry = runJson(ws, r.run).entries.find((e) => e.path === 'dodd.config.yaml');
      put(path.join(ws, '.dodd', 'migrations', 'runs', r.run, entry.before.file), 'tampered\n');
      const migrated = read(path.join(ws, 'dodd.config.yaml'));
      const rv = M.revertMigrationRun(ws, r.run);
      check('M3: a before-image that fails its sha256 is not used; that file is a conflict', rv.state === 'partial' && rv.conflicts.includes('dodd.config.yaml') && read(path.join(ws, 'dodd.config.yaml')) === migrated, JSON.stringify(rv));
    }

    // M4 and M5: an undeclared write, a write outside the workspace, a write through a link out of it.
    {
      const { ws, ctx, cfg } = setup('m4');
      const sneaky = mig('0018-sneaky', [{ op: 'write', path: 'a.txt' }], (c) => { c.writeFile(path.join(c.ws, 'a.txt'), 'A\n'); c.writeFile(path.join(c.ws, 'dodd.config.yaml'), 'x: 1\n'); });
      const r = await M.applyRun(ctx, [sneaky], { coreVersion: '0.52.0' });
      check('M4: an undeclared write fails the migration before it happens, and the run is reverted', !r.ok && r.error.code === 'undeclared-write' && r.revert.state === 'reverted' && !fs.existsSync(path.join(ws, 'a.txt')) && read(path.join(ws, 'dodd.config.yaml')) === cfg, r.error?.message);
      const silent = { ...mig('0018-silent', undefined, () => {}), detect: () => ({ needed: true, plan: 'p' }) };
      const s = await M.applyRun(ctx, [silent], { coreVersion: '0.52.0' });
      check('M4: a migration from JOURNALED_FROM on that declares no writes fails', !s.ok && s.error.code === 'writes-undeclared');
      const outside = path.join(path.dirname(ws), 'outside.txt');
      const out = mig('0018-out', [{ op: 'write', path: '../outside.txt' }], (c) => c.writeFile(outside, 'x'));
      const o = await M.applyRun(ctx, [out], { coreVersion: '0.52.0' });
      const elsewhere = path.join(path.dirname(ws), 'elsewhere');
      fs.mkdirSync(elsewhere, { recursive: true });
      fs.symlinkSync(elsewhere, path.join(ws, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
      const via = mig('0018-via', [{ op: 'write', path: 'escape/x.txt' }], (c) => c.writeFile(path.join(c.ws, 'escape', 'x.txt'), 'x'));
      const v = await M.applyRun(ctx, [via], { coreVersion: '0.52.0' });
      fs.rmSync(path.join(ws, 'escape'), { force: true }); // the link only
      check('M5: a write outside the workspace, or through a link out of it, is refused', o.error?.code === 'outside-workspace' && !fs.existsSync(outside) && v.error?.code === 'outside-workspace' && !fs.existsSync(path.join(elsewhere, 'x.txt')), `${o.error?.code} ${v.error?.code}`);
    }

    // M6: applied twice journals nothing new; revert then apply gives the same bytes.
    {
      const { ws, ctx, cfg } = setup('m6');
      const r1 = await M.applyRun(ctx, [one], { coreVersion: '0.52.0' });
      const after = [read(path.join(ws, 'a.txt')), read(path.join(ws, 'dodd.config.yaml'))].join('|');
      // Another migration making the same write: the bytes are already there.
      let asked = 0; // needed when first asked (so apply runs), done afterwards
      const twice = { ...mig('0020-same', [], (c) => c.writeFile(path.join(c.ws, 'a.txt'), 'A\n')), detect: () => (asked++ ? { needed: false } : { needed: true, plan: 'p', writes: [{ op: 'write', path: 'a.txt' }] }) };
      const r2 = await M.applyRun(ctx, [twice], { coreVersion: '0.52.0' });
      check('M6: a second apply of the same writes journals no entry', r1.ok && r2.ok && runJson(ws, r2.run).entries.length === 0, JSON.stringify(runJson(ws, r2.run).entries));
      const rv = M.revertMigrationRun(ws, r1.run);
      check('M6: the revert restores the first bytes and the migration is pending again', rv.state === 'reverted' && read(path.join(ws, 'dodd.config.yaml')) === cfg && !M.readRecord(ws).applied['0018-one']);
      const r3 = await M.applyRun(ctx, [one], { coreVersion: '0.52.0' });
      check('M6: revert then apply gives the same bytes', r3.ok && [read(path.join(ws, 'a.txt')), read(path.join(ws, 'dodd.config.yaml'))].join('|') === after);
    }

    // move (amendment A1: the entry carries `to`) and remove, then a revert.
    {
      const { ws, ctx } = setup('mv');
      put(path.join(ws, 'a.txt'), 'keep me\n');
      put(path.join(ws, 'gone.txt'), 'old\n');
      const mv = { id: '0018-mv', title: 'mv', consent: false,
        detect: (c) => (fs.existsSync(path.join(c.ws, 'gone.txt')) ? { needed: true, plan: 'p', writes: [{ op: 'move', path: 'a.txt', to: 'moved/a.txt' }, { op: 'remove', path: 'gone.txt' }] } : { needed: false }),
        apply: (c) => { c.move(path.join(c.ws, 'a.txt'), path.join(c.ws, 'moved', 'a.txt')); c.remove(path.join(c.ws, 'gone.txt')); } };
      const r = await M.applyRun(ctx, [mv], { coreVersion: '0.52.0' });
      const entry = runJson(ws, r.run).entries.find((e) => e.op === 'move');
      check('move and remove are journaled; a move entry names its destination', r.ok && entry?.path === 'a.txt' && entry.to === 'moved/a.txt' && read(path.join(ws, 'moved', 'a.txt')) === 'keep me\n' && !fs.existsSync(path.join(ws, 'gone.txt')), JSON.stringify(r.error?.message));
      const rv = M.revertMigrationRun(ws, r.run);
      check('revert moves the file back, restores the removed one and removes the new folder', rv.state === 'reverted' && read(path.join(ws, 'a.txt')) === 'keep me\n' && read(path.join(ws, 'gone.txt')) === 'old\n' && !fs.existsSync(path.join(ws, 'moved')));
      const wrongTo = { ...mv, id: '0018-mv2', apply: (c) => c.move(path.join(c.ws, 'a.txt'), path.join(c.ws, 'elsewhere.txt')) };
      const w = await M.applyRun(ctx, [wrongTo], { coreVersion: '0.52.0' });
      check('a move to an undeclared destination is refused', !w.ok && w.error.code === 'undeclared-write' && fs.existsSync(path.join(ws, 'a.txt')));
    }

    // A write through a symlink changes the file it points at, journaled there, and keeps the link.
    {
      const { ws, ctx, cfg } = setup('link');
      const realFile = path.join(ws, 'config', 'real.yaml');
      put(realFile, cfg);
      fs.rmSync(path.join(ws, 'dodd.config.yaml'));
      let linked = true;
      try { fs.symlinkSync(realFile, path.join(ws, 'dodd.config.yaml'), 'file'); } catch (e) { linked = false; console.log(`skip: file symlinks are not allowed here (${e.code})`); }
      if (linked) {
        const viaLink = mig('0018-link', [{ op: 'write', path: 'dodd.config.yaml' }], (c) => c.writeFile(path.join(c.ws, 'dodd.config.yaml'), `${cfg}# via the link\n`));
        const r = await M.applyRun(ctx, [{ ...viaLink, detect: (c) => (read(path.join(c.ws, 'dodd.config.yaml')).includes('via the link') ? { needed: false } : { needed: true, plan: 'p', writes: [{ op: 'write', path: 'dodd.config.yaml' }] }) }], { coreVersion: '0.52.0' });
        const entry = r.ok ? runJson(ws, r.run).entries[0] : null;
        const stillLink = () => fs.lstatSync(path.join(ws, 'dodd.config.yaml')).isSymbolicLink();
        check('a write through a symlink is journaled at its real file and keeps the link', r.ok && entry?.path === 'config/real.yaml' && entry.via === 'dodd.config.yaml' && stillLink() && read(realFile).endsWith('# via the link\n'), JSON.stringify(entry ?? r.error?.message));
        const rv = M.revertMigrationRun(ws, r.run);
        check('its revert restores the real file and the link stays', rv.state === 'reverted' && read(realFile) === cfg && stillLink());
        const rm = await M.applyRun(ctx, [{ id: '0018-rm', title: 'rm', consent: false, detect: () => ({ needed: true, plan: 'p', writes: [{ op: 'remove', path: 'dodd.config.yaml' }] }), apply: (c) => c.remove(path.join(c.ws, 'dodd.config.yaml')) }], { coreVersion: '0.52.0' });
        check('remove refuses a link at the path (link-at-path)', !rm.ok && rm.error.code === 'link-at-path' && stillLink() && read(realFile) === cfg);
      }
    }

    // Links at the path, folders through links, and run.json taken as data.
    {
      const { ws, ctx } = setup('links2');
      fs.mkdirSync(path.join(ws, 'realdir'));
      fs.symlinkSync(path.join(ws, 'realdir'), path.join(ws, 'jdir'), process.platform === 'win32' ? 'junction' : 'dir');
      const mk = { id: '0018-mk', title: 'mk', consent: false, detect: () => ({ needed: true, plan: 'p', writes: [{ op: 'mkdir', path: 'jdir' }] }), apply: (c) => c.mkdir(path.join(c.ws, 'jdir')) };
      let asked = 0;
      const r = await M.applyRun(ctx, [{ ...mk, detect: (c) => (asked++ ? { needed: false } : mk.detect(c)) }], { coreVersion: '0.52.0' });
      const entries = r.ok ? runJson(ws, r.run).entries.length : -1;
      const rv = r.ok ? M.revertMigrationRun(ws, r.run) : null;
      check('mkdir of a link to an existing folder is no change, and its revert deletes nothing', r.ok && entries === 0 && rv?.state === 'reverted' && isDirAt(ws, 'realdir') && fs.lstatSync(path.join(ws, 'jdir')).isSymbolicLink(), `${r.error?.message} ${entries}`);
      // Hand-made run records: an entry whose path leaves the workspace, and a mkdir entry with no recorded after.
      const outside = path.join(path.dirname(ws), 'outside', 'victim.txt');
      put(outside, 'not yours\n');
      fs.mkdirSync(path.join(ws, 'keepdir'));
      fs.symlinkSync(path.dirname(outside), path.join(ws, 'esc'), process.platform === 'win32' ? 'junction' : 'dir'); // a link out, no '..' in the path
      const id = 'hand-made-run';
      const victim = (await import('node:crypto')).createHash('sha256').update('not yours\n').digest('hex');
      put(path.join(ws, '.dodd', 'migrations', 'runs', id, 'run.json'), JSON.stringify({ schema: 'dodd.migration-run/1', run: id, core: '0.52.0', txn: null, state: 'applied', entries: [
        { seq: 1, migration: '0018-x', op: 'create', path: '../outside/victim.txt', before: null, after: { sha256: victim } },
        { seq: 2, migration: '0018-x', op: 'create', path: 'jdir/../../outside/victim.txt', before: null, after: { sha256: victim } },
        { seq: 3, migration: '0018-x', op: 'mkdir', path: 'keepdir', before: null, expect: { dir: true } },
        { seq: 4, migration: '0018-x', op: 'create', path: 'esc/victim.txt', before: null, after: { sha256: victim } },
      ] }));
      const hv = M.revertMigrationRun(ws, id);
      check('revert refuses a path outside the workspace in run.json, and keeps a folder whose mkdir has no recorded after', hv.state === 'partial' && fs.existsSync(outside) && isDirAt(ws, 'keepdir') && hv.conflicts.length === 4, JSON.stringify(hv));
      fs.rmSync(path.join(ws, 'esc'), { force: true }); // the link only
      let fileLinks = true;
      try { fs.symlinkSync(path.join(ws, 'nowhere.txt'), path.join(ws, 'dangling.txt'), 'file'); fs.symlinkSync(path.join(ws, 'gone.txt'), path.join(ws, 'srclink.txt'), 'file'); } catch { fileLinks = false; }
      put(path.join(ws, 'gone.txt'), 'g\n');
      if (fileLinks) {
        const dl = { id: '0018-dl', title: 'dl', consent: false, detect: () => ({ needed: true, plan: 'p', writes: [{ op: 'write', path: 'dangling.txt' }, { op: 'move', path: 'srclink.txt', to: 'moved.txt' }] }), apply: (c) => c.writeFile(path.join(c.ws, 'dangling.txt'), 'x') };
        const d = await M.applyRun(ctx, [dl], { coreVersion: '0.52.0' });
        const m = await M.applyRun(ctx, [{ ...dl, id: '0018-mv3', apply: (c) => c.move(path.join(c.ws, 'srclink.txt'), path.join(c.ws, 'moved.txt')) }], { coreVersion: '0.52.0' });
        check('a write to a dangling link and a move whose source is a link are refused (link-at-path)', d.error?.code === 'link-at-path' && !fs.existsSync(path.join(ws, 'nowhere.txt')) && m.error?.code === 'link-at-path' && !fs.existsSync(path.join(ws, 'moved.txt')), `${d.error?.code} ${m.error?.code}`);
      } else console.log('skip: file symlinks are not allowed here');
      fs.rmSync(path.join(ws, 'jdir'), { force: true }); // the link only
    }

    // File mode is kept by a rewrite and restored by a revert (POSIX; Windows has no such bits).
    if (process.platform !== 'win32') {
      const { ws, ctx } = setup('mode');
      fs.chmodSync(path.join(ws, 'dodd.config.yaml'), 0o600);
      const mode = () => fs.statSync(path.join(ws, 'dodd.config.yaml')).mode & 0o777;
      const r = await M.applyRun(ctx, [one], { coreVersion: '0.52.0' });
      const kept = mode();
      M.revertMigrationRun(ws, r.run);
      check('a rewritten file keeps its mode (0600), and the revert restores it', r.ok && kept === 0o600 && mode() === 0o600, `${kept?.toString(8)} ${mode().toString(8)}`);
    }

    // A crash after the change but before `after` was recorded: the recorded `expect` lets the revert undo it.
    {
      const { ws, home, cfg } = setup('expect');
      const { startRun } = await import('./lib/migration-runs.mjs');
      const crashAfterChange = async (name) => {
        const ctx = M.makeContext({ ws, core: CORE, home, fault: (p) => { if (p === 'changed' && fs.existsSync(path.join(ws, 'a.txt'))) throw CRASH; } });
        ctx.run = startRun({ ws, stateDir: ctx.stateDir, core: '0.52.0' });
        try { await M.applyMigration(ctx, one, '0.52.0'); } catch (e) { if (e !== CRASH) throw e; }
        return ctx.run.record.run;
      };
      const id = await crashAfterChange('expect');
      const last = runJson(ws, id).entries.at(-1);
      const rv = M.revertMigrationRun(ws, id);
      check('a crash between the change and its after record is undone through `expect`', !('after' in last) && last.expect?.sha256 && rv.state === 'reverted' && read(path.join(ws, 'dodd.config.yaml')) === cfg && !fs.existsSync(path.join(ws, 'a.txt')), JSON.stringify(rv));
      const id2 = await crashAfterChange('expect2');
      put(path.join(ws, 'a.txt'), 'edited after the crash\n');
      const rv2 = M.revertMigrationRun(ws, id2);
      check('the same crash, then a person edits the file: that file is a conflict', rv2.state === 'partial' && rv2.conflicts.includes('a.txt') && read(path.join(ws, 'a.txt')) === 'edited after the crash\n', JSON.stringify(rv2));
    }

    // A direct write outside applyRun is journaled in an implicit run; a partial revert keeps only the blocked migration applied.
    {
      const { ws, ctx } = setup('implicit');
      ctx.writeFile(path.join(ws, 'direct.txt'), 'd\n');
      const runsAt = path.join(ws, '.dodd', 'migrations', 'runs');
      const runs = fs.existsSync(runsAt) ? fs.readdirSync(runsAt) : [];
      const rec = runs.length === 1 ? runJson(ws, runs[0]) : null;
      check('a direct write outside a run is journaled in an implicit run', rec?.state === 'applied' && rec.entries.some((e) => e.path === 'direct.txt' && e.op === 'create'), JSON.stringify(rec));
      const b = mig('0019-b', [{ op: 'write', path: 'b.txt' }], (c) => c.writeFile(path.join(c.ws, 'b.txt'), 'B\n'));
      const r = await M.applyRun(ctx, [one, { ...b, detect: (c) => (fs.existsSync(path.join(c.ws, 'b.txt')) ? { needed: false } : { needed: true, plan: 'p', writes: [{ op: 'write', path: 'b.txt' }] }) }], { coreVersion: '0.52.0' });
      put(path.join(ws, 'b.txt'), 'edited\n');
      const rv = M.revertMigrationRun(ws, r.run);
      const applied = M.readRecord(ws).applied;
      check('a partial revert makes the fully undone migration pending and keeps the blocked one applied', r.ok && rv.state === 'partial' && !rv.ok && !applied['0018-one'] && applied['0019-b']?.run === r.run, JSON.stringify(applied));
    }

    // The JOURNALED_FROM scan: the core's migrations and the fixtures write only through their context.
    {
      const dirs = [path.join(CORE, 'migrations'), FIXTURES].filter((d) => fs.existsSync(d));
      const files = dirs.flatMap((d) => fs.readdirSync(d).filter((f) => /^\d{4}-.*\.mjs$/.test(f)).map((f) => path.join(d, f)));
      const journaledBad = files.filter((f) => Number(path.basename(f).slice(0, 4)) >= M.JOURNALED_FROM).filter((f) => scanMigrationSource(read(f)).length);
      check(`every migration from ${M.JOURNALED_FROM} on writes only through its context (core and fixtures)`, files.length >= 3 && journaledBad.length === 0, journaledBad.join(', '));
      check('the scan finds direct writes, removes, renames and child_process', ["fs.writeFileSync(f, 'x')", 'fs.rmSync(d)', 'fs.renameSync(a, b)', "import { spawnSync } from 'node:child_process';", "import { rmSync } from 'node:fs';"].every((t) => scanMigrationSource(t).length === 1)
        && scanMigrationSource("ctx.writeFile(f, 'x'); fs.existsSync(f); fs.readFileSync(f);").length === 0);
      check('the scan also finds an fs alias, fs/promises, require() and runScript in an automatic migration', ["import * as nfs from 'node:fs'; nfs.writeFileSync(f, 'x');", "import { writeFile } from 'node:fs/promises';", "const x = require('fs');", "export const consent = false; ctx.runScript('x.mjs', []);"].every((t) => scanMigrationSource(t).length >= 1) && scanMigrationSource("export const consent = true; ctx.runScript('x.mjs', []);").length === 0);
    }
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

// upgrade.mjs keeps what migrate.mjs printed (runTee): shown as it comes and kept for the log.
if (want('1')) {
  const { runTee } = await import('./lib/tee.mjs');
  const shown = [];
  const r = await runTee(process.execPath, ['-e', "console.log('0901 applied'); console.error('0902 needs your yes'); process.exit(3)"], { write: (s) => shown.push(s) });
  check('runTee keeps stdout and stderr and the exit code', r.status === 3 && r.output.includes('0901 applied') && r.output.includes('0902 needs your yes'), JSON.stringify(r));
  check('runTee shows each chunk as it arrives', shown.join('').includes('0901 applied') && shown.join('').includes('0902 needs your yes'));
}

// Every migration has its own number: --apply 0021 and --skip 0021 match ids by prefix, so two
// files with one number would resolve to whichever sorts first. The fixtures follow the same rule.
if (want('1')) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const dir of [path.join(here, '..', '..', 'migrations'), path.join(here, 'fixtures', 'migrations')]) {
    const numbers = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^\d{4}-.*\.mjs$/.test(n)).map((n) => n.slice(0, 4)) : [];
    const twice = numbers.filter((n, i) => numbers.indexOf(n) !== i);
    check(`every migration number is unique (${path.basename(path.dirname(dir)) === 'fixtures' ? 'fixtures' : 'core'})`, twice.length === 0, twice.join(', '));
  }
}

console.log(`${passed}/${passed + failed} migrations checks passed`);
process.exit(failed ? 1 : 0);
