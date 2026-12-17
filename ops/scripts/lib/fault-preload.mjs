// Fault injection for child processes (ops/scripts/update-acceptance.mjs --faults, docs/shipping.md,
// "The update transaction"). Load it with `node --import <this file>`; it patches the fs functions
// named in DODD_FAULTS so that chosen calls fail the way a busy, locked or full disk does, then
// lets everything else through. Nothing happens without DODD_FAULTS.
//
//   DODD_FAULTS='[{"op":"renameSync","match":"state.json","code":"EBUSY","skip":0,"times":1}]'
//   DODD_FAULT_LOG=<file>     one line per injected failure (the test reads it to prove the fault fired)
//
// A fault: op (an fs function: renameSync, writeFileSync, copyFileSync, rmSync, mkdirSync, symlinkSync,
// or the same name without Sync for the callback form and under fs.promises), match (a substring of
// any path argument, "/" or "\" alike), code (the errno name, default EIO), skip (let this many
// matching calls through first), times (how many to fail, default 1).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { getSystemErrorMap } from 'node:util';

const raw = process.env.DODD_FAULTS;
if (raw) {
  const faults = JSON.parse(raw).map((f) => ({ times: 1, skip: 0, code: 'EIO', ...f, seen: 0, fired: 0 }));
  // errno numbers are libuv's and differ by platform (EIO is -4070 on Windows, -5 elsewhere): read them from this runtime
  const errnos = Object.fromEntries([...getSystemErrorMap()].map(([number, [name]]) => [name, number]));
  const norm = (s) => String(s).replace(/\\/g, '/');
  const pathsOf = (args) => args.filter((a) => typeof a === 'string' || a instanceof URL || Buffer.isBuffer(a)).map((a) => norm(a instanceof URL ? a.pathname : a));
  const hit = (op, args) => {
    const paths = pathsOf(args);
    for (const f of faults) {
      if (f.op !== op || !paths.some((p) => p.includes(norm(f.match)))) continue;
      if (f.seen++ < f.skip || f.fired >= f.times) continue;
      f.fired++;
      if (process.env.DODD_FAULT_LOG) fs.appendFileSync(process.env.DODD_FAULT_LOG, `${op} ${f.code} ${paths[0]}\n`);
      const e = new Error(`${f.code}: injected fault, ${op} '${paths[0]}'`);
      e.code = f.code; e.errno = errnos[f.code] ?? -5; e.syscall = op.replace(/Sync$/, ''); e.path = paths[0];
      return e;
    }
    return null;
  };
  const real = { ...fs };
  const wrap = (name) => {
    const orig = real[name];
    if (typeof orig !== 'function') return;
    fs[name] = function (...args) {
      const err = hit(name, args);
      if (err) throw err;
      return orig.apply(this, args);
    };
  };
  const wrapCb = (name) => {
    const orig = real[name];
    if (typeof orig !== 'function') return;
    fs[name] = function (...args) {
      const err = hit(name, args);
      const cb = args.at(-1);
      if (err && typeof cb === 'function') return process.nextTick(cb, err);
      return orig.apply(this, args);
    };
  };
  const wrapPromise = (name) => {
    const orig = fsp[name];
    if (typeof orig !== 'function') return;
    fsp[name] = async function (...args) {
      const err = hit(name, args);
      if (err) throw err;
      return orig.apply(this, args);
    };
  };
  for (const op of new Set(faults.map((f) => f.op))) {
    if (op.endsWith('Sync')) wrap(op);
    else { wrapCb(op); wrapPromise(op); }
  }
  syncBuiltinESMExports();
}
