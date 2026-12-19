#!/usr/bin/env node
// Self-test for lib/fault-preload.mjs, the fs fault injector that update-acceptance.mjs --faults loads into
// child processes: a chosen call fails with the chosen errno, `skip` and `times` count, a callback and a
// promise form fail the same way, the log names each failure, and with no DODD_FAULTS nothing changes.
// Temp folder only.
//
//   node ops/scripts/fault-preload.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const preload = pathToFileURL(new URL('./lib/fault-preload.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-fault-selftest-'));
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`); }
};

// Run `code` in a child that has the preload and the given faults; the child prints one JSON line.
const run = (faults, code) => {
  const log = path.join(dir, 'fault.log');
  fs.rmSync(log, { force: true });
  const env = { ...process.env, DODD_FAULT_LOG: log, NODE_OPTIONS: `--import ${preload}` };
  if (faults) env.DODD_FAULTS = JSON.stringify(faults); else delete env.DODD_FAULTS;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env, cwd: dir });
  let out = null;
  try { out = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { /* reported below */ }
  return { r, out, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [] };
};
const target = path.join(dir, 'state.json').replace(/\\/g, '/');
const attempt = `
import fs from 'node:fs';
import { renameSync } from 'node:fs';
import fsp from 'node:fs/promises';
const t = ${JSON.stringify(target)};
const tryIt = (f) => { try { f(); return 'ok'; } catch (e) { return e.code; } };
fs.writeFileSync(t + '.a', 'x'); fs.writeFileSync(t + '.b', 'x'); fs.writeFileSync(t + '.c', 'x');
const res = {
  first: tryIt(() => renameSync(t + '.a', t)),
  second: tryIt(() => fs.renameSync(t + '.b', t)),
  third: tryIt(() => fs.renameSync(t + '.c', t + '.d')),
  other: tryIt(() => fs.writeFileSync(t + '.z', 'y')),
};
res.cb = await new Promise((ok) => fs.copyFile(t, t + '.q', (e) => ok(e ? e.code : 'ok')));
res.promise = await fsp.copyFile(t, t + '.p').then(() => 'ok', (e) => e.code);
console.log(JSON.stringify(res));`;

try {
  const base = run(null, attempt);
  check('without DODD_FAULTS every call goes through', base.out && base.out.first === 'ok' && base.out.second === 'ok' && base.out.cb === 'ok' && base.out.promise === 'ok', base.r.stderr);

  const one = run([{ op: 'renameSync', match: 'state.json', code: 'EBUSY' }], attempt);
  check('the first matching call fails with the named errno (also through a named import)', one.out?.first === 'EBUSY', JSON.stringify(one.out) + one.r.stderr.slice(-200));
  check('times defaults to 1: the next matching call goes through', one.out?.second === 'ok', JSON.stringify(one.out));
  check('a call that does not match is untouched', one.out?.third === 'ok' && one.out?.other === 'ok', JSON.stringify(one.out));
  check('the failure is logged once with the op, code and path', one.log.length === 1 && /^renameSync EBUSY .*state\.json/.test(one.log[0]), one.log.join('|'));

  const skipped = run([{ op: 'renameSync', match: 'state.json', code: 'EIO', skip: 1, times: 2 }], attempt);
  check('skip lets the first matching call through', skipped.out?.first === 'ok', JSON.stringify(skipped.out));
  check('then it fails the next call with EIO', skipped.out?.second === 'EIO', JSON.stringify(skipped.out));

  const cb = run([{ op: 'copyFile', match: 'state.json', code: 'ENOSPC', times: 5 }], attempt);
  check('the callback form fails with the errno', cb.out?.cb === 'ENOSPC', JSON.stringify(cb.out));
  check('the promise form fails with the errno', cb.out?.promise === 'ENOSPC', JSON.stringify(cb.out));

  const slash = run([{ op: 'renameSync', match: path.basename(dir) + '\\state.json' }], attempt);
  check('a match written with backslashes matches a path written with slashes', slash.out?.first === 'EIO', JSON.stringify(slash.out));

  const err = run([{ op: 'renameSync', match: 'state.json', code: 'EACCES' }], `
import fs from 'node:fs'; fs.writeFileSync('s.json', 'x');
try { fs.renameSync('s.json', 'state.json'); } catch (e) { console.log(JSON.stringify({ code: e.code, sys: e.syscall, msg: e.message, num: typeof e.errno })); }`);
  check('the error carries code, syscall and a message that says it is injected', err.out?.code === 'EACCES' && err.out?.sys === 'rename' && /injected/.test(err.out?.msg) && err.out?.num === 'number', JSON.stringify(err.out));
  // The errno number must be this platform's own (EIO is -4070 on Windows, and -4059 there is ENODEV).
  const errno = run([{ op: 'renameSync', match: 'state.json', code: 'EIO' }], `
import fs from 'node:fs'; import { getSystemErrorName } from 'node:util'; fs.writeFileSync('s.json', 'x');
try { fs.renameSync('s.json', 'state.json'); } catch (e) { console.log(JSON.stringify({ name: getSystemErrorName(e.errno) })); }`);
  check('the errno number of an injected EIO is the runtime\'s own EIO', errno.out?.name === 'EIO', JSON.stringify(errno.out));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`fault-preload selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
