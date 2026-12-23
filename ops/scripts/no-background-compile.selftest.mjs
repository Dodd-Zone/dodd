#!/usr/bin/env node
// Self-test for lib/no-background-compile.mjs and its copy in update.mjs: the three commands of an update or a
// rollback run without V8's background compile threads (on Linux and macOS; Windows runs them as they are started),
// in the process that was started, with the same arguments, streams, texts and exit codes.
//
//   node ops/scripts/no-background-compile.selftest.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scratch } from './lib/hostile-fixtures.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(HERE, 'lib', 'no-background-compile.mjs');
const OPTIONS = ['--no-concurrent-recompilation', '--no-concurrent-sparkplug'];
const restarts = process.platform !== 'win32';
let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const s = scratch('no-background-compile');
try {
  const run = (options, file, args, more = {}) => spawnSync(process.execPath, [...options, file, ...args], { cwd: s.dir, encoding: 'utf8', timeout: 60_000, ...more });

  // ---------- the module by itself ----------
  const probe = path.join(s.dir, 'probe.mjs');
  fs.writeFileSync(probe, [`import ${JSON.stringify(pathToFileURL(LIB).href)};`, "import fs from 'node:fs';",
    'console.log(JSON.stringify({ pid: process.pid, options: process.execArgv, args: process.argv.slice(2), cwd: process.cwd(), env: process.env.PROBE, input: fs.readFileSync(0, "utf8") }));',
    'process.exit(7);', ''].join('\n'));
  const args = ['--yes', 'two words', '', 'Ü "quoted" $HOME', '--', '-x'];
  const more = { env: { ...process.env, PROBE: 'a=b' }, input: 'from stdin' };
  const r = run(['--stack-size=900'], probe, args, more);
  const got = (() => { try { return JSON.parse(r.stdout); } catch { return {}; } })();
  check('the options are added to those the command was started with', same(got.options, ['--stack-size=900', ...(restarts ? OPTIONS : [])]), r.stdout + r.stderr);
  check('the process id, arguments, folder, environment and stdin are those of the first start',
    got.pid === r.pid && same(got.args, args) && fs.realpathSync(got.cwd ?? '.') === fs.realpathSync(s.dir) && got.env === 'a=b' && got.input === 'from stdin', got);
  check('the exit code is the command\'s, and nothing is printed beside its own text', r.status === 7 && r.stderr === '' && r.stdout.trim().split('\n').length === 1, { status: r.status, stderr: r.stderr });

  // ---------- each command: its starts, seen by a preload in the same process ----------
  const starts = path.join(s.dir, 'starts.log');
  const preload = path.join(s.dir, 'preload.mjs');
  fs.writeFileSync(preload, "import fs from 'node:fs';\nfs.appendFileSync(process.env.STARTS, JSON.stringify([process.pid, process.execArgv]) + '\\n');\n");
  const env = { ...process.env, STARTS: starts, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` };
  delete env.DODD_HOME;
  for (const [name, argv, status, text] of [
    ['versions.mjs', [], 2, /^versions: usage: versions\.mjs </],
    ['upgrade.mjs', ['--phase', 'none'], 2, /^upgrade: unknown --phase none /],
    ['update.mjs', [], 2, /^update: --ws <workspace> is required/],
  ]) {
    for (const given of [[], OPTIONS]) {
      fs.rmSync(starts, { force: true });
      const c = run(given, path.join(HERE, name), argv, { env });
      const seen = fs.existsSync(starts) ? fs.readFileSync(starts, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
      const want = given.length || !restarts ? [[c.pid, given]] : [[c.pid, []], [c.pid, OPTIONS]];
      check(`${name}${given.length ? ', started with the options, does not start again' : ' runs without background compile threads, in the same process'}`, same(seen, want), seen);
      check(`${name}: exit code and text as before`, c.status === status && text.test(c.stderr) && c.stdout === '', { status: c.status, stdout: c.stdout, stderr: c.stderr });
    }
  }

  // ---------- V8 does what the options say ----------
  if (restarts) {
    const hot = path.join(s.dir, 'hot.mjs');
    fs.writeFileSync(hot, `import ${JSON.stringify(pathToFileURL(LIB).href)};\nconst hotFunction = (a, b) => { let n = 0; for (let i = 0; i < 50; i++) n += a * i ^ b; return n; };\nlet t = 0;\nfor (const end = Date.now() + 300; Date.now() < end;) for (let i = 0; i < 1000; i++) t += hotFunction(i, t & 7);\n`);
    // Only the script's own function: --trace-opt also prints what the first start compiled before it started again.
    const modes = run(['--trace-opt'], hot, []).stdout.split('\n').filter((l) => l.startsWith('[compiling method') && l.includes('hotFunction')).map((l) => /ConcurrencyMode::(\w+)/.exec(l)?.[1]);
    check('hot code is compiled on the main thread', modes.length > 0 && modes.every((m) => m === 'kSynchronous'), modes);
  }
} finally { s.dispose(); }

console.log(`no-background-compile selftest: ${passed}/${passed + failed} passed`);
if (failed) process.exitCode = 1;
