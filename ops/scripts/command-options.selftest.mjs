// node ops/scripts/command-options.selftest.mjs
// An option, word or command that `dodd` doesn't know gets a message and the help, and nothing else happens.
// The commands run against a made-up core whose scripts only write down that they were started: with the real one, a broken
// check would update an install or push a release from here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from './lib/free-port.mjs';

for (const k of Object.keys(process.env)) if (/^(DODD|JARVIS)_/.test(k) && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];
const root = fileURLToPath(new URL('../../', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-options-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const [core, ws, started] = [path.join(tmp, 'core'), path.join(tmp, 'org', 'dodd'), path.join(tmp, 'started.jsonl')];
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o755 }); };
Object.assign(process.env, { HOME: path.join(tmp, 'home'), USERPROFILE: path.join(tmp, 'home'), LOCALAPPDATA: path.join(tmp, 'home'), DODD_NO_BROWSER: '1',
  DODD_HOME: ws, DODD_CORE: core }); // for `staging`, --core is the checkout to serve and not where its script comes from
fs.mkdirSync(process.env.HOME);

const { main } = await import('./dodd.mjs');
const { COMMANDS, commandHelp, generalHelp, usageProblem } = await import('./lib/command-options.mjs');
const { actions } = JSON.parse(fs.readFileSync(new URL('./lib/action-registry.json', import.meta.url), 'utf8'));
const SYNC = { 'claude-code': 'claude-sync', codex: 'codex-sync', antigravity: 'agy-sync' };
const scriptOf = (name) => (name.startsWith('sync ') ? SYNC[name.slice(5)] : actions[name]);

const note = `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(started)}, JSON.stringify([import.meta.filename, ...process.argv.slice(2)]) + '\\n');\n`;
for (const s of new Set([...Object.values(actions).filter(Boolean), ...Object.values(SYNC), 'start-dashboard'])) write(path.join(core, 'ops/scripts', `${s}.mjs`), note);
write(path.join(core, 'apps/control-plane/stop-running.mjs'), note);
write(path.join(core, 'package.json'), '{"name":"fixture","version":"0.0.0"}');
write(path.join(core, 'dodd-release.json'), '{}\n');
write(path.join(ws, 'dodd.config.yaml'), 'instance:\n  kind: personal\n');
for (const f of ['start.sh', 'start.bat']) write(path.join(ws, f), fs.readFileSync(path.join(root, 'templates/workspace', f), 'utf8'));

const files = () => fs.readdirSync(tmp, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.join(e.parentPath, e.name)).sort().map((f) => `${f} ${fs.readFileSync(f, 'utf8')}`);
async function run(...args) {
  const out = [], err = [], real = [console.log, console.error];
  console.log = (...a) => out.push(a.join(' ')); console.error = (...a) => err.push(a.join(' '));
  try { return { code: await main(args), out: out.join('\n'), err: err.join('\n') }; } finally { [console.log, console.error] = real; }
}
const at = ['--core', core, '--ws', ws];
const before = files();
const nothing = (label) => assert.deepEqual(files(), before, `${label}: something was started or written`);
async function refused(args, name, message) {
  const r = await run(...args), label = args.filter((a) => !at.includes(a)).join(' ');
  nothing(label);
  assert.equal(r.code, 2, label);
  assert.equal(r.out, '', label);
  const [first, blank, ...help] = r.err.split('\n');
  assert.match(first, message, label);
  assert.match(first, /not valid/, label);
  assert.deepEqual([blank, help.join('\n')], ['', name ? commandHelp(name) : generalHelp()], label);
}

const names = Object.keys(COMMANDS);
assert.deepEqual(names.filter((n) => !n.includes(' ')).sort(), Object.keys(actions).sort(), 'the table has every command');
for (const name of names) {
  const words = name.split(' ');
  for (const h of ['--help', '-h']) {
    if (COMMANDS[name].passes && h === '-h') continue;
    const r = await run(...words, ...at, '--nonsense', h);
    assert.deepEqual([r.code, r.err, r.out], [0, '', commandHelp(name)], `${name} ${h}`);
    nothing(`${name} ${h}`);
  }
  if (COMMANDS[name].passes) continue;
  await refused([...words, '--nonsense', ...at], name, /unknown option --nonsense/);
  await refused([...at, ...words, '-x'], name, /unknown option -x/);
  if (name !== 'sync') await refused([...words, ...at, ...Array(COMMANDS[name].words ?? 0).fill('w'), 'extra'], name, /unexpected word extra/);
  for (const key of Object.keys(COMMANDS[name].options)) {
    const option = key.split(' ')[0].replace(',', '').replace(/^-\w$/, (short) => key.match(/--[a-z-]+/)?.[0] ?? short);
    if (option.length > 5) await refused([...words, ...at, `${option.slice(0, -2)}${option.at(-1)}${option.at(-2)}x`], name, /unknown option .*/);
    if (key.includes(' <')) { await refused([...words, ...at, option], name, new RegExp(`${option} needs a value`)); await refused([...words, option, ...at], name, new RegExp(`${option} needs a value`)); }
  }
}
await refused(['update', ...at, '--dry-run'], 'update', /unknown option --dry-run: .* Did you mean --check\?$/);
await refused(['update', ...at, '--jsn'], 'update', /unknown option --jsn: .* Nothing was changed\.$/); // --json is not in the help, so it is never suggested
await refused(['sync', 'antigravity', ...at, '--chek'], 'sync antigravity', /Did you mean --check\?$/);
await refused(['release', '1.2.3', '--prepare', '--dryrun', ...at], 'release', /Did you mean --dry-run\?$/);
await refused(['doctor', ...at, `--home=${tmp}`], 'doctor', /Write it with a space: --home <value>\.$/);
await refused(['start', ...at, '--timeout', '30'], 'start', /--timeout goes with --background/);
await refused(['update', ...at, '--json'], 'update', /--json goes with --check/);
await refused(['--json', 'update', ...at, '--yes'], 'update', /--json goes with --check/);
await refused(['open', ...at, '--port', 'x'], 'open', /--port takes a port number/);
await refused(['upgrade', ...at, '--port', 'abc', '--yes'], 'upgrade', /--port takes a port number/);
await refused(['sync', 'codex', ...at, '--mcp-port=0'], 'sync codex', /not valid/);
await refused(['sync', 'cluade-code', ...at, '--yes'], 'sync', /unknown program cluade-code: .* Did you mean claude-code\?$/);
// No script file, or a part of one, reads these: the comparison with the scripts below does not see them.
for (const [name, typed] of Object.entries({ start: '--port 1 -d --background --restart --timeout 9', stop: '--port 1', open: '--port 1 --path /x', status: '--port 1 --json',
  logs: '-f --follow --lines 5 --component web', rollback: '--port 1 --yes --revert-migrations --reextract' })) assert.equal(usageProblem(name, typed.split(' ')), null, name);
await refused(['stop', ...at, '--port', '45871', '--port=45871'], 'stop', /--port is given more than once/);
await refused(['nosuch', ...at], null, /unknown command nosuch: /);
await refused(['nosuch', '--help'], null, /unknown command nosuch: /);
await refused(['sync', 'codex', 'extra', ...at], 'sync codex', /unexpected word extra/);
assert.match((await run('sync', 'cursor', ...at)).err, /^Dodd does not know the program "cursor"\. Type one of: /);
await refused(['updaet', ...at], null, /Did you mean update\?$/);
await refused(['--nonsense'], null, /unknown option --nonsense: /);

// A program that asks for the plan reads JSON with a code, as before.
const plan = await run('update', '--dry-run', ...at, '--plan', '--json');
assert.deepEqual([plan.code, JSON.parse(plan.out).code, JSON.parse(plan.out).status, plan.err], [2, 'invalid-arguments', 'blocked', '']);
assert.match(JSON.parse(plan.out).reason, /unknown option --dry-run/);
assert.equal(JSON.parse((await run('nosuch', '--plan', '--json')).out).code, 'unsupported-action');

// What is known, and everything behind `--`, reaches the script as it was typed.
const samples = { '<': '7', '[': '7' };
const bin = path.join(tmp, 'bin');
for (const t of ['lsof', 'ss', 'ps', 'powershell.exe']) write(path.join(bin, t), '#!/bin/sh\nexit 0\n');
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
for (const name of names.filter(scriptOf)) {
  if (COMMANDS[name].passes) continue;
  const keys = [...Object.keys(COMMANDS[name].options), ...(COMMANDS[name].inner ?? [])].filter((k) => !/^--(port|org) /.test(k));
  const typed = keys.flatMap((k) => { const [option, value] = k.replace(/^-\w, /, '').split(/ (?=[<[])/); return value ? [option, samples[value[0]]] : [option]; });
  fs.rmSync(started, { force: true });
  const r = await run(...name.split(' '), ...at, ...typed, '--', '--nonsense', 'word');
  const [file, ...got] = JSON.parse(fs.readFileSync(started, 'utf8'));
  assert.equal(r.code, 0, `${name}: ${r.err}`);
  assert.equal(path.basename(file, '.mjs'), scriptOf(name));
  assert.ok(` ${got.join(' ')} `.includes(` ${[...typed, '--', '--nonsense', 'word'].join(' ')} `), `${name}: ${got.join(' ')}`);
}
fs.rmSync(started);
// The start that an older release's updater asks of a new core.
assert.equal(usageProblem('start', ['--background', '--timeout', '180', ...at, '--port', '38472']), null);
assert.equal(usageProblem('update', ['--port=4000', '--yes']), null);
assert.equal(usageProblem('sync codex', ['codex', '--raise-cap', '--check']), null);

// A pack's launch adapter has options of its own; the Worktrees pack's command checks its own words.
for (const config of ['launch:\n  strategy: fixture\n', '"launch":\n  strategy: fixture\n', '{ launch: { strategy: fixture } }\n', 'launch:\n  strategy: fixture\n bad: [\n']) {
  write(path.join(ws, 'dodd.config.yaml'), config);
  assert.doesNotMatch((await run('start', ...at, '--own-option')).err, /unknown option/, config);
}
// They reach the adapter. What `start` reads itself (--timeout, --port) never did: a wrong value there is refused, as before the table.
write(path.join(ws, 'dodd.config.yaml'), 'launch:\n  strategy: fixture\nmoduleRoots:\n  - modules\n');
write(path.join(ws, 'modules/fixture/dodd.module.yaml'), 'name: fixture\nlaunchAdapter:\n  version: 1\n  entry: adapter.mjs\n');
write(path.join(ws, 'modules/fixture/adapter.mjs'), `${note}console.log('ready');\n`);
for (const [action, ...own] of [['start', '--own', 'soon'], ['stop', '--timeout', 'soon']]) {
  fs.rmSync(started, { force: true });
  const r = await run(action, ...at, '--port', String(await freePort()), ...own); // a dashboard may run on the default port
  assert.equal(r.code, 0, `${action}: ${r.out}${r.err}`);
  const [, verb, ...got] = JSON.parse(fs.readFileSync(started, 'utf8').trim().split('\n').at(-1));
  assert.deepEqual([verb, ...got.slice(-2)], [action, ...own]);
}
fs.rmSync(started);
for (const [own, message] of [[['--timeout', 'soon'], /--timeout takes whole seconds, not "soon"/], [['--port', 'x'], /--port takes a port number/]]) {
  assert.match((await run('start', ...at, ...own)).err, message);
  assert.equal(fs.existsSync(started), false, `start ${own.join(' ')}: the adapter was asked`);
}
assert.equal(usageProblem('wt', ['create', '--anything']), null);

// Every option that a script reads is in the table, or is refused on purpose.
const source = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const own = { staging: 'ops/scripts/lib/staging.mjs', 'task-get': 'packages/tasks/src/task-get-cli.ts', 'pack-grant': 'packages/tasks/src/pack-grant-cli.ts' };
for (const name of names.filter((n) => scriptOf(n) && !COMMANDS[n].passes && n !== 'rollback')) {
  const text = source(own[name] ?? `ops/scripts/${scriptOf(name)}.mjs`);
  const lists = [...text.matchAll(/^const (?:VALUE|FLAG)_OPTS = \[(.*)\];/gm)].flatMap((m) => m[1].match(/--[a-z-]+/g));
  const read = [...text.matchAll(/(?:(?:\bflag|\bopts?|\barg|\bargVal|argv\.includes)\((?:argv, ?)?|\b(?:a|option) [!=]== )["'](--?[a-z][a-z-]*)["']/g)].map((m) => m[1]).concat(lists);
  assert.ok(read.length, `${name}: its options were found`);
  const missing = [...new Set(read)].filter((o) => !['--help', '-h', '--launch-adapter', '--fetch', '--ws', '--core'].includes(o))
    .filter((o) => /unknown option/.test(usageProblem(name, [...(name.startsWith('sync ') ? ['x'] : []), o, 'x']) ?? ''));
  assert.deepEqual(missing, [], `${name}: these options are not in the table`);
}

// A script started directly prints its help and ends.
for (const [script, name] of [['update', 'update'], ['upgrade', 'upgrade'], ['versions', 'versions'], ['doctor', 'doctor'], ['release', 'release'], ['claude-sync', 'sync claude-code']]) {
  // A copy without the help would do its work: it gets no workspace and no home of this computer.
  assert.match(source(`ops/scripts/${script}.mjs`), /includes\(["']--help["']\)/);
  const r = spawnSync(process.execPath, [path.join(root, 'ops/scripts', `${script}.mjs`), '-h'], { cwd: tmp, encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout.trim()], [0, commandHelp(name)], `${script}: ${r.stderr}`);
}
// Without the pack the built-in sync connects: --uninstall must stop it. Made-up homes and --dry-run, so a broken copy writes nothing.
for (const [script, home] of [['claude-sync', '--claude-config-dir'], ['codex-sync', '--codex-home'], ['agy-sync', '--agy-home']]) {
  const r = spawnSync(process.execPath, [path.join(root, 'ops/scripts', `${script}.mjs`), '--uninstall', '--dry-run', home, path.join(tmp, script), '--ws', ws], { cwd: tmp, encoding: 'utf8' });
  assert.deepEqual([r.status, /--uninstall needs the agent-integration pack/.test(r.stderr)], [2, true], `${script}: ${r.stdout}${r.stderr}`);
}
console.log(`command-options selftest: ${names.length} commands refuse what they don't know and start nothing`);
