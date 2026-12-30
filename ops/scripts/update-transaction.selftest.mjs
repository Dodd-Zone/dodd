#!/usr/bin/env node
// Selftest of the update transaction (lib/update-transaction.mjs), contract tests T4-T9:
// a fake org in a temp folder (two core and two pack version folders, their links, a
// versions/state.json and a workspace with a dodd.packs.lock.json). Crashes are thrown from
// the fault hook at every step; owner pids are fake and free, so the lock is provably stale.
//   node ops/scripts/update-transaction.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  advance, begin, ensureSelection, loadSelection, lockHolderGone, pendingNotice, pendingTransaction, recover, saveSelections, txnRoot, updateLockFile, LOCK_FILE_NAME,
} from './lib/update-transaction.mjs';
import { linkTarget, readState, writeState } from './lib/versions.mjs';
import { processSnapshot } from './lib/dashboard-ownership.mjs';
import { classifyPackFolder, gatePacks, installedIdentity } from '../../packages/core-lib/src/pack-gate.mjs';
import { place } from '../../packages/core-lib/src/lock-owner.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';
import http from 'node:http';
import { CHECK_MARK, CHECK_PATH, pagesShown } from './lib/page-check.mjs';

const win = process.platform === 'win32';
const DEAD_A = 0x7ffffff0; // fake owner pids: valid, and free on any test machine
const DEAD_B = 0x7ffffff1;
const snapOf = (rows) => () => new Map(Object.entries(rows).map(([pid, birth]) => [Number(pid), { pid: Number(pid), birth }]));
const NOBODY = snapOf({});
const CRASH = new Error('simulated crash');
const crashAt = (point) => (p) => { if (p === point) throw CRASH; };
const crashed = (fn) => { try { fn(); return false; } catch (e) { if (e !== CRASH) throw e; return true; } };
const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e.code; } };

// ------------------------------------------------------------------ fixture

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-update-txn-'));
const links = [];
let n = 0;
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const link = (target, at) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, win ? 'junction' : 'dir');
  links.push(at);
};
const identity = (dir) => installedIdentity(dir, classifyPackFolder(dir).manifest);
const hash = (file) => (fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'absent');

function fixture(name = `org${++n}`) {
  const org = path.join(base, name);
  const root = path.join(org, 'versions');
  const ws = path.join(org, 'ws');
  const coreDir = (v) => path.join(root, `dodd-core@${v}`);
  const packDir = (v) => path.join(root, `dodd-pack-acme@${v}`);
  for (const v of ['0.52.0', '0.53.0']) write(path.join(coreDir(v), 'package.json'), JSON.stringify({ name: 'dodd', version: v }));
  // 1.1.0 needs the new core: between the pack move and the core move the gate must hold it.
  for (const [v, range] of [['1.0.0', '>=0.52.0 <0.54.0'], ['1.1.0', '>=0.53.0 <0.54.0']]) {
    write(path.join(packDir(v), 'dodd.pack.yaml'), ['schema: dodd.pack/1', 'id: acme', `version: ${v}`, 'packApi: 1', `host: { core: "${range}" }`, 'contributions: []', ''].join('\n'));
    write(path.join(packDir(v), 'package.json'), JSON.stringify({ name: 'dodd-pack-acme', version: v }));
    write(path.join(packDir(v), 'modules', 'acme', 'dodd.module.yaml'), JSON.stringify({ name: 'acme' }));
  }
  const coreLink = path.join(org, 'dodd-core');
  const packLink = path.join(org, 'packages', 'dodd-pack-acme');
  link(coreDir('0.52.0'), coreLink);
  link(packDir('1.0.0'), packLink);
  const repos = (core, pack) => [
    { name: 'dodd-pack-acme', role: 'pack', packId: 'acme', link: packLink, dir: packDir(pack), version: pack, revision: null },
    { name: 'dodd-core', role: 'core', packId: null, link: coreLink, dir: coreDir(core), version: core, revision: null },
  ];
  const state = (core, pack, prevCore, prevPack) => ({
    'dodd-core': { link: coreLink, store: path.join(root, 'dodd-core.git'), current: core, previous: prevCore },
    'dodd-pack-acme': { link: packLink, store: path.join(root, 'dodd-pack-acme.git'), current: pack, previous: prevPack },
  });
  writeState(root, { repos: state('0.52.0', '1.0.0', null, null) });
  const lockText = (v) => `${JSON.stringify({ schema: 'dodd.packs.lock/1', packs: { acme: { version: v, source: 'dodd-zone', modules: ['acme'], artifact: identity(packDir(v)) } } }, null, 2)}\n`;
  write(path.join(ws, LOCK_FILE_NAME), lockText('1.0.0'));
  return {
    org, root, ws, coreLink, packLink,
    from: { repos: repos('0.52.0', '1.0.0') },
    to: { repos: repos('0.53.0', '1.1.0') },
    toLock: Buffer.from(lockText('1.1.0')),
    toState: state('0.53.0', '1.1.0', '0.52.0', '1.0.0'),
  };
}

/** What a selection is made of on disk: lock bytes, link targets, state.json repos. */
const fingerprint = (f) => JSON.stringify({ lock: hash(path.join(f.ws, LOCK_FILE_NAME)), core: linkTarget(f.coreLink), pack: linkTarget(f.packLink), state: readState(f.root)?.repos });

function startTxn(f, { ownerPid = DEAD_A, snapshot = NOBODY } = {}) {
  const b = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid, snapshot, planId: 'plan-1' });
  if (!b.ok) throw new Error(`begin: ${b.message}`);
  advance(b.txn, 'prepared', { to: f.to, toLock: f.toLock });
  return b.txn;
}
const switchTo = (txn, f, fault) => ensureSelection({ ...loadSelection(txn, 'to'), state: f.toState }, { workspace: f.ws, root: f.root, fault });
const rec = (f, extra = {}) => recover({ workspace: f.ws, root: f.root, ownerPid: DEAD_B, snapshot: NOBODY, ...extra });
const journalState = (f) => fs.readdirSync(txnRoot(f.ws)).map((id) => JSON.parse(fs.readFileSync(path.join(txnRoot(f.ws), id, 'journal.json'), 'utf8')).state).join(',');

/** Run fully forward to `upTo` (switched, migrated or verified). */
function forward(f, upTo) {
  const txn = startTxn(f);
  advance(txn, 'switching');
  switchTo(txn, f);
  for (const s of ['switched', 'migrated', 'verified']) {
    advance(txn, s);
    if (s === upTo) break;
  }
  return txn;
}

try {
  // ---------------------------------------------------------------- T4: a crash at every switch point
  const points = [];
  {
    const f = fixture();
    const txn = startTxn(f);
    advance(txn, 'switching');
    switchTo(txn, f, (p) => points.push(p));
    check('the switch order is lock, pack link, core link, state.json',
      points.filter((p) => p.startsWith('before:')).join(' ') === 'before:lock before:link:dodd-pack-acme before:link:dodd-core before:state', points.join(' '));
    check('every link move has a gap point', points.includes('gap:dodd-pack-acme') && points.includes('gap:dodd-core'));
  }
  for (const point of ['before-switching', ...points, 'switched', 'migrated', 'verified']) {
    const f = fixture();
    const before = fingerprint(f);
    let missingLink = false;
    if (points.includes(point)) {
      const txn = startTxn(f);
      advance(txn, 'switching');
      if (!crashed(() => switchTo(txn, f, crashAt(point)))) throw new Error(`no crash at ${point}`);
      missingLink = !fs.existsSync(f.coreLink);
    } else if (point === 'before-switching') startTxn(f);
    else forward(f, point);
    if (win && point === 'gap:dodd-core') check('T4 Windows: a crash in the gap leaves no core link', missingLink);
    const r = rec(f);
    const expected = point === 'before-switching' ? 'abandoned' : 'rolled-back';
    check(`T4 crash at ${point}: recovery ${expected}, disk back at the from selection`, r.ok && r.action === expected && fingerprint(f) === before, `${r.action} ${r.message ?? ''}`);
    const again = rec(f);
    check(`T4 crash at ${point}: a second recovery changes nothing`, again.action === 'none' && fingerprint(f) === before);
  }

  // ---------------------------------------------------------------- T4b: verified, then the final record lost
  {
    const f = fixture();
    forward(f, 'verified');
    const onTo = fingerprint(f);
    const r = rec(f, { observedRunning: (j) => j.state === 'verified' });
    const sel = path.join(f.ws, '.dodd', 'updates', 'selections');
    const json = (name) => (fs.existsSync(path.join(sel, name)) ? JSON.parse(fs.readFileSync(path.join(sel, name), 'utf8')) : null);
    check('T4b verified, dashboard observed on the to-core: committed, nothing moved', r.action === 'committed' && fingerprint(f) === onTo, r.action);
    check('T4b commit saves the to selection as current and the from one as previous, with lock bytes',
      json('current.json')?.repos[1].version === '0.53.0' && json('previous.json')?.repos[1].version === '0.52.0' &&
      hash(path.join(sel, 'current.lock.json')) === crypto.createHash('sha256').update(f.toLock).digest('hex') &&
      hash(path.join(sel, 'previous.lock.json')) === JSON.parse(fs.readFileSync(path.join(txnRoot(f.ws), fs.readdirSync(txnRoot(f.ws))[0], 'journal.json'), 'utf8')).from.lock.sha256);
  }
  {
    const f = fixture();
    const before = fingerprint(f);
    forward(f, 'verified');
    const r = rec(f);
    check('T4b verified, dashboard not observed: rolled back', r.action === 'rolled-back' && fingerprint(f) === before);
  }
  {
    const f = fixture();
    const before = fingerprint(f);
    forward(f, 'verified');
    fs.appendFileSync(path.join(f.ws, LOCK_FILE_NAME), ' ');
    const r = rec(f, { observedRunning: () => true });
    check('T4b verified and observed, but the disk is not the to selection: rolled back', r.action === 'rolled-back' && fingerprint(f) === before);
  }

  // ---------------------------------------------------------------- T5: a crash during rollback
  const back = [];
  {
    const f = fixture();
    forward(f, 'switched');
    rec(f, { fault: (p) => back.push(p) });
    check('the rollback order is migrations, core link, pack link, lock, state.json',
      back.filter((p) => !p.startsWith('after:') && !p.startsWith('gap:')).join(' ') === 'rollback:migrations before:link:dodd-core before:link:dodd-pack-acme before:lock before:state', back.join(' '));
  }
  for (const point of back) {
    const f = fixture();
    const before = fingerprint(f);
    forward(f, 'switched');
    if (!crashed(() => rec(f, { fault: crashAt(point) }))) throw new Error(`no crash at ${point}`);
    const r = rec(f);
    check(`T5 crash during rollback at ${point}: recovery converges`, r.action === 'rolled-back' && fingerprint(f) === before, `${r.action} ${r.message ?? ''}`);
    check(`T5 crash during rollback at ${point}: then nothing is pending`, rec(f).action === 'none' && fingerprint(f) === before);
  }

  // ---------------------------------------------------------------- T6: two updaters at once
  {
    const f = fixture(), lock = updateLockFile(f);
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, birth: 'born-1', startedAt: '2026-01-02T03:04:05.000Z', workspace: 'elsewhere', journal: 'x' }));
    const held = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: snapOf({ [process.pid]: 'born-1' }) });
    check('T6 a held update lock: the message names its process, workspace and file, and the lock stays',
      !held.ok && held.code === 'txn-pending' && held.message.includes(`pid ${process.pid}, workspace elsewhere, since 2026-01-02`) && held.message.includes(`no Dodd runs on another computer or in another container that shares the folder, it is safe to delete ${lock}`) && fs.existsSync(lock), held.message);
  }
  {
    const f = fixture();
    const live = snapOf({ [process.pid]: 'born-1' });
    const a = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: process.pid, snapshot: live });
    const lockBytes = fs.readFileSync(updateLockFile(f));
    const b = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: live, now: new Date(Date.now() + 1000) });
    check('T6 a second begin in the same workspace: txn-pending, nothing changed',
      a.ok && !b.ok && b.code === 'txn-pending' && fs.readdirSync(txnRoot(f.ws)).length === 1 && fs.readFileSync(updateLockFile(f)).equals(lockBytes));
    const ws2 = path.join(f.org, 'ws2');
    const c = begin({ workspace: ws2, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: live });
    check('T6 another workspace on the same versions root: txn-pending from the update lock', !c.ok && c.code === 'txn-pending' && !fs.existsSync(txnRoot(ws2)));
    const r = rec(f, { snapshot: live });
    check('T6 recovery while the updater is alive: txn-live, journal untouched', !r.ok && r.code === 'txn-live' && journalState(f) === 'preparing');
    advance(a.txn, 'abandoned');
    const d = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: live, now: new Date(Date.now() + 2000) });
    check('T6 after the first finishes, the next begins', d.ok && !fs.existsSync(`${updateLockFile(f)}.takeover`));
  }
  // ---------------------------------------------------------------- T6b: a disk that refuses the journal
  {
    const f = fixture();
    const live = snapOf({ [process.pid]: 'born-1' });
    const realRename = fs.renameSync;
    let fired = 0;
    fs.renameSync = (from, to, ...rest) => { if (String(to).includes('from.state.json')) { fired++; const e = new Error('EIO: injected'); e.code = 'EIO'; throw e; } return realRename(from, to, ...rest); };
    let err = null;
    try { begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: process.pid, snapshot: live }); } catch (e) { err = e; } finally { fs.renameSync = realRename; }
    check('T6b a journal that cannot be written throws a coded txn-write error naming the errno and the step', fired > 0 && err?.code === 'txn-write' && /EIO, at from\.state\.json/.test(err.message) && err.step === 'from.state.json', err?.message);
    check('T6b ...and leaves nothing behind: no transaction folder, no marker, no update lock',
      (!fs.existsSync(txnRoot(f.ws)) || fs.readdirSync(txnRoot(f.ws)).length === 0) && !fs.existsSync(path.join(f.root, 'update.pending')) && !fs.existsSync(updateLockFile(f)));
    // An error that is not a failed disk call keeps its own code and message (here: a bad tree, not an errno).
    const oddRename = fs.renameSync;
    fs.renameSync = (from, to, ...rest) => { if (String(to).includes('from.state.json')) throw new TypeError('not a disk error'); return oddRename(from, to, ...rest); };
    let odd = null;
    try { begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: process.pid, snapshot: live }); } catch (e) { odd = e; } finally { fs.renameSync = oddRename; }
    check('T6b a non-disk error from begin() is not relabelled as a journal write failure, and is cleaned up too', odd instanceof TypeError && odd.code !== 'txn-write' && !fs.existsSync(updateLockFile(f)), odd?.message);
    const again = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: process.pid, snapshot: live });
    check('T6b ...so the next begin is admitted', again.ok, again.message);
    advance(again.txn, 'abandoned');
  }
  {
    const f = fixture();
    const txn = startTxn(f);
    advance(txn, 'switching');
    crashed(() => switchTo(txn, f, crashAt('after:lock')));
    const onDisk = fingerprint(f);
    const b = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: NOBODY, now: new Date(Date.now() + 1000) });
    check('T6 after a crash (stale lock, half-switched journal) a new begin refuses and names recovery',
      !b.ok && b.code === 'txn-pending' && /--recover/.test(b.message) && fs.readdirSync(txnRoot(f.ws)).length === 1 && fingerprint(f) === onDisk);
    const said = /Finish it first: node "(.+)" --recover --ws "(.+)" --yes$/.exec(b.message);
    check('its command works from any folder: a whole path to a script that is there, the workspace and --yes', !!said && path.isAbsolute(said[1] ?? '') && fs.existsSync(said[1]) && said[2] === f.ws, b.message);
    const pending = pendingTransaction(f.ws);
    const live = pendingNotice({ ...pending, pid: process.ppid, birth: processSnapshot().get(process.ppid)?.birth ?? null }, f.ws);
    check('an update that still runs is waited for, never recovered', /runs now \(process \d+/.test(live) && !/--recover/.test(live), live);
    const journal = path.join(txnRoot(f.ws), pending.id, 'journal.json'), kept = fs.readFileSync(journal);
    fs.writeFileSync(journal, '');
    const unread = pendingNotice(pendingTransaction(f.ws), f.ws);
    check('a journal that can\'t be read: the folder to move away is named, not a recovery that refuses', unread.includes(path.dirname(journal)) && /dodd doctor/.test(unread) && !/--recover/.test(unread), unread);
    // Kept from being read (here a folder has its name; on Windows another program can hold it): it may be whole, so never moved away.
    fs.rmSync(journal);
    fs.mkdirSync(journal);
    const heldNow = pendingNotice(pendingTransaction(f.ws), f.ws);
    check('a journal that can\'t be opened now: try again, and leave the folder where it is', /can't be opened now/.test(heldNow) && /Leave the folder where it is/.test(heldNow) && !/move the folder/.test(heldNow), heldNow);
    fs.rmdirSync(journal);
    fs.writeFileSync(journal, kept);
  }

  // ---------------------------------------------------------------- T7: a stale lock and a reused pid
  {
    const P = process.pid;
    check('T7 pid reused by a process born later: stale', lockHolderGone({ pid: P, birth: 'b1' }, { snapshot: snapOf({ [P]: 'b2' }) }));
    check('T7 same pid and birth: live', !lockHolderGone({ pid: P, birth: 'b1' }, { snapshot: snapOf({ [P]: 'b1' }) }));
    const broken = () => { throw new Error('no process listing'); };
    check('T7 no OS identity and the pid exists: live (not stolen)', !lockHolderGone({ pid: P, birth: 'b1' }, { snapshot: broken }));
    // Another container on the folder can have a living holder with this number; process 1 is Dodd in a container without an init.
    const here = place(), away = here.replace(os.hostname(), 'another-host'), again = here.replace(/\d+\]$/, '1]');
    const at = (where, pid = P) => lockHolderGone({ pid, birth: 'b1', at: where }, { snapshot: snapOf({ [pid]: 'b2' }) });
    check('T7 a number in use here says nothing about a holder on another computer or in another container', !at(away) && at(here) && at(again));
    check('T7 a free number of a holder elsewhere: stale, as before', at(away, DEAD_A));
    if (process.platform !== 'win32') check('T7 process 1: live, and stale only with another start', !lockHolderGone({ pid: 1, birth: 'b1' }, { snapshot: snapOf({ 1: 'b1' }) }) && at(here, 1));
    check('T7 a lock record with no valid pid: stale', lockHolderGone({ pid: 'x' }, { snapshot: broken }));
    check('T7 no OS identity and the pid is free: stale', lockHolderGone({ pid: DEAD_A, birth: 'b1' }, { snapshot: broken }));
    check('T7 the PID disappeared after a snapshot captured the lock holder',
      lockHolderGone({ pid: DEAD_A, birth: 'b1' }, { snapshot: snapOf({ [DEAD_A]: 'b1' }) }));
    check('T7 no birth recorded and the pid exists: live', !lockHolderGone({ pid: P, birth: null }, { snapshot: snapOf({ [P]: 'b1' }) }));
    const rows = processSnapshot();
    const me = rows.get(P)?.birth;
    check('T7 the real process listing proves this process live', !!me && !lockHolderGone({ pid: P, birth: me }, { snapshot: () => rows }));
    check('T7 the real process listing proves a reused pid stale', lockHolderGone({ pid: P, birth: `${me}-earlier` }, { snapshot: () => rows }));
    const f = fixture();
    startTxn(f, { ownerPid: P, snapshot: snapOf({ [P]: 'b1' }) });
    const r = rec(f, { snapshot: snapOf({ [P]: 'b2' }) });
    check('T7 recovery takes over a lock whose pid was reused', r.ok && r.action === 'abandoned');
  }

  // ---------------------------------------------------------------- T7: a listing that says nothing about the lock's number
  {
    const P = process.pid; // a number that answers
    const HELD = { pid: P, birth: 'b1' };
    const FAILS = () => { throw new Error('no process listing'); };
    /** One made-up listing per call, the last one again after that; `calls` counts them. */
    const listings = (...each) => {
      const f = () => each[Math.min(f.calls++, each.length - 1)]();
      f.calls = 0;
      return f;
    };
    const judged = (holder, ...each) => {
      const snapshot = listings(...each);
      return `${lockHolderGone(holder, { snapshot }) ? 'gone' : 'live'} after ${snapshot.calls}`;
    };
    const says = (name, want, got) => check(name, got === want, `${got}, not ${want}`);
    const NAMELESS = snapOf({ [P]: undefined }); // a row without a birth
    const HOLDER = snapOf({ [P]: 'b1' }), OTHER = snapOf({ [P]: 'b2' });
    says('T7 the number went to a new process after the listing: a fresh one proves the holder gone', 'gone after 2', judged(HELD, NOBODY, OTHER));
    says('T7 ...also when the first listing has the number without a birth', 'gone after 2', judged(HELD, NAMELESS, OTHER));
    says('T7 a living holder that the first listing missed keeps the lock', 'live after 2', judged(HELD, NOBODY, HOLDER));
    says('T7 a living holder that was listed without a birth keeps the lock', 'live after 2', judged(HELD, NAMELESS, HOLDER));
    says('T7 a number that no listing knows: live, asked once more and not again', 'live after 2', judged(HELD, NOBODY));
    says('T7 a birth that no listing can read: live', 'live after 2', judged(HELD, NAMELESS));
    says('T7 the fresh listing fails: live', 'live after 2', judged(HELD, NOBODY, FAILS));
    says('T7 the first listing fails: live', 'live after 1', judged(HELD, FAILS, OTHER));
    says('T7 one listing is enough for the holder itself', 'live after 1', judged(HELD, HOLDER, OTHER));
    says('T7 one listing is enough for another process', 'gone after 1', judged(HELD, OTHER, HOLDER));
    says('T7 one listing is enough for a free number', 'gone after 1', judged({ pid: DEAD_A, birth: 'b1' }, NOBODY));
    says('T7 one listing is enough when the lock has no birth to compare', 'live after 1', judged({ pid: P, birth: null }, NOBODY, OTHER));

    if (process.platform === 'linux') {
      // A thread answers to its number, and no listing has it: this program's own thread stands for another program's.
      const thread = fs.readdirSync('/proc/self/task').map(Number).find((t) => t !== P);
      const [boot, ticks] = processSnapshot().get(P).birth.split(':');
      const BEFORE = `00000000-0000-4000-8000-000000000000:${ticks}`; // from another start of the computer
      const asked = (pid, birth) => judged({ pid, birth }, NOBODY);
      says('T7 a number from before the last start of the computer that a thread has now: gone', 'gone after 1', asked(thread, BEFORE));
      says('T7 ...a process has it that no listing knows: live', 'live after 2', asked(P, BEFORE));
      says('T7 ...a thread has it, but the holder is from this start and can live in a container: live', 'live after 2', asked(thread, `${boot}:${ticks}`));
      says('T7 ...a thread has it, but the birth is written by Windows: live', 'live after 2', asked(thread, '2026-12-29T01:10:11.1234560Z'));
      says('T7 ...a thread has it, but the lock has no birth: live', 'live after 1', asked(thread, null));
      const read = fs.readFileSync;
      for (const [file, name] of [[`/proc/${thread}/status`, "the thread's"], ['/proc/sys/kernel/random/boot_id', "this start's"]]) {
        for (const [how, answer] of [['cannot be read', () => { throw new Error('unreadable'); }], ['is empty', () => '']]) {
          let got;
          fs.readFileSync = (f, ...rest) => (f === file ? answer() : read(f, ...rest));
          try { got = asked(thread, BEFORE); } finally { fs.readFileSync = read; }
          says(`T7 ...${name} record ${how}: live`, 'live after 2', got);
        }
      }
      const t = fixture();
      startTxn(t, { ownerPid: thread, snapshot: snapOf({ [thread]: BEFORE }) });
      const back = rec(t, { snapshot: processSnapshot });
      check('T7 recovery goes on when a thread has the crashed updater\'s number', back.ok && back.action === 'abandoned', back.code);
    }

    // Recovery keeps the listing it took for the lock: the fresh one must be a new one, and serves the journal's check too.
    const f = fixture();
    startTxn(f, { ownerPid: P, snapshot: HOLDER });
    const held = fs.readFileSync(updateLockFile(f), 'utf8');
    for (const [name, ...each] of [['is only in the fresh listing', NOBODY, HOLDER], ['is in no listing', NOBODY], ['cannot be listed again', NOBODY, FAILS]]) {
      const r = rec(f, { snapshot: listings(...each) });
      check(`T7 recovery leaves the lock to a living updater that ${name}`, !r.ok && r.code === 'txn-live' && fs.readFileSync(updateLockFile(f), 'utf8') === held && journalState(f) === 'prepared', JSON.stringify(r));
    }
    const snapshot = listings(NOBODY, OTHER);
    const r = rec(f, { snapshot });
    check('T7 recovery goes on when the crashed updater\'s number went to a new process after its listing', r.ok && r.action === 'abandoned' && snapshot.calls === 2, `${r.code ?? r.action} after ${snapshot.calls}`);
    // The lock file is gone, only the journal names the updater.
    const g = fixture();
    startTxn(g, { ownerPid: P, snapshot: HOLDER });
    fs.rmSync(updateLockFile(g));
    const alive = rec(g, { snapshot: listings(NOBODY, HOLDER) });
    const gone = rec(g, { snapshot: listings(NOBODY, OTHER) });
    check('T7 the same without a lock file: a living updater is left alone', alive.code === 'txn-live', JSON.stringify(alive));
    check('T7 ...and a dead one whose number is in use again is recovered', gone.ok && gone.action === 'abandoned', gone.code);
  }

  // ---------------------------------------------------------------- T6: two workspaces on one versions root
  {
    const f = fixture();
    const txn = startTxn(f);
    advance(txn, 'switching');
    crashed(() => switchTo(txn, f, crashAt('after:link:dodd-pack-acme')));
    const onDisk = fingerprint(f);
    const ws2 = path.join(f.org, 'ws2');
    const b = begin({ workspace: ws2, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: NOBODY });
    check('T6 a crashed, half-switched transaction of another workspace on the root: txn-pending naming it, nothing changed',
      !b.ok && b.code === 'txn-pending' && b.message.includes(f.ws) && !fs.existsSync(txnRoot(ws2)) && fingerprint(f) === onDisk && fs.existsSync(updateLockFile(f)), b.message);
    rec(f);
    check('T6 once that workspace recovered, the other may begin', begin({ workspace: ws2, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: NOBODY }).ok && fs.existsSync(path.join(f.root, 'update.pending')));
  }
  {
    const f = fixture();
    const other = path.join(f.org, 'WS');
    if (!fs.existsSync(other)) {
      fs.mkdirSync(other);
      const txn = startTxn(f);
      advance(txn, 'switching');
      advance(txn, 'rolling-back');
      advance(txn, 'rollback-incomplete');
      const b = begin({ workspace: other, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: NOBODY });
      check('T6 case-distinct workspace is blocked by the root marker even after the update lock is released',
        !fs.existsSync(updateLockFile(f)) && !b.ok && b.code === 'txn-pending' && b.workspace === f.ws && !fs.existsSync(txnRoot(other)), b.message);
    } else console.log('SKIP case-distinct workspaces on a case-insensitive fixture volume');
  }

  // ---------------------------------------------------------------- recovery races and a deleted lock
  {
    const f = fixture();
    const txn = startTxn(f);
    let moved = false;
    const racing = () => { if (!moved) { moved = true; advance(txn, 'abandoned'); } return new Map(); };
    const r = rec(f, { snapshot: racing });
    check('a recovery whose journal finished while it took the lock does nothing and leaves no lock', r.ok && r.action === 'none' && !fs.existsSync(updateLockFile(f)), JSON.stringify(r));
  }
  {
    const f = fixture();
    const live = snapOf({ [process.pid]: 'born-1' });
    begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: process.pid, snapshot: live });
    fs.rmSync(updateLockFile(f));
    const r = rec(f, { snapshot: live });
    check('a deleted lock file does not let recovery take a live updater\'s transaction', !r.ok && r.code === 'txn-live' && journalState(f) === 'preparing', JSON.stringify(r));
  }

  // ---------------------------------------------------------------- migration revert outcomes (4.5)
  for (const [name, hook, expected] of [
    ['succeeds', () => ({ ok: true, conflicts: [] }), 'rolled-back'],
    ['conflicts', () => ({ ok: false, conflicts: ['dodd.config.yaml'] }), 'rollback-incomplete'],
    ['throws', () => { throw new Error('revert broke'); }, 'rollback-incomplete'],
    ['is not wired', undefined, 'rollback-incomplete'],
  ]) {
    const f = fixture();
    const before = fingerprint(f);
    const txn = forward(f, 'switched');
    advance(txn, 'migrated', { migrationRun: 'run-1' });
    let seen = null;
    const r = rec(f, { revertMigrations: hook && ((run) => { seen = run; return hook(); }) });
    check(`a migration revert that ${name}: ${expected}, the links, lock and state.json restored`, r.action === expected && fingerprint(f) === before && (!hook || seen === 'run-1'), `${r.action} ${JSON.stringify(r.journal?.result)}`);
    if (expected === 'rollback-incomplete') {
      const b = begin({ workspace: path.join(f.org, 'ws2'), root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: NOBODY });
      check(`after rollback-incomplete (${name}) the lock is free but the root still blocks other workspaces`, !fs.existsSync(updateLockFile(f)) && !b.ok && b.code === 'txn-pending');
    }
  }

  // ---------------------------------------------------------------- the commit window, journal checks, layout, lock copy
  {
    const f = fixture();
    const txn = forward(f, 'verified');
    advance(txn, 'committed');
    const sel = path.join(f.ws, '.dodd', 'updates', 'selections');
    fs.rmSync(sel, { recursive: true }); // a crash after the journal said committed, before the selections
    const r = rec(f);
    const current = fs.existsSync(path.join(sel, 'current.json')) ? JSON.parse(fs.readFileSync(path.join(sel, 'current.json'), 'utf8')) : null;
    check('a crash between commit and the selections: recovery rebuilds them from the journal', r.action === 'none' && r.selections === 'saved' && current?.txn === txn.id && current.repos[1].version === '0.53.0', JSON.stringify(r));
    check('a second recovery finds them current', rec(f).selections === 'current');
    saveSelections(txn);
    check('saveSelections is idempotent', JSON.parse(fs.readFileSync(path.join(sel, 'current.json'), 'utf8')).txn === txn.id);
  }
  {
    const f = fixture();
    const txn = startTxn(f);
    check('an illegal transition is refused (prepared -> committed)', codeOf(() => advance(txn, 'committed')) === 'txn-state' && journalState(f) === 'prepared');
    advance(txn, 'switching');
    fs.writeFileSync(path.join(txn.dir, 'to.lock.json'), 'tampered\n');
    const before = fingerprint(f);
    check('a tampered saved lock copy is refused before any step (lock-copy-mismatch)', codeOf(() => switchTo(txn, f)) === 'lock-copy-mismatch' && fingerprint(f) === before);
  }
  {
    const f = fixture();
    const txn = startTxn(f);
    const j = JSON.parse(fs.readFileSync(path.join(txn.dir, 'journal.json'), 'utf8'));
    fs.writeFileSync(path.join(txn.dir, 'journal.json'), JSON.stringify({ ...j, schema: 'dodd.update-txn/9' }));
    const r = rec(f);
    const b = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: NOBODY });
    check('a journal of an unknown schema: recovery refuses (journal-schema) and begin is blocked', !r.ok && r.code === 'journal-schema' && !b.ok && b.code === 'txn-pending', JSON.stringify(r));
  }
  {
    const f = fixture();
    const wrongDir = f.from.repos.map((r) => (r.role === 'pack' ? { ...r, dir: path.join(f.root, 'dodd-pack-acme@1.1.0') } : r));
    const wrongLink = f.to.repos.map((r) => (r.role === 'pack' ? { ...r, link: path.join(f.org, 'elsewhere') } : r));
    const b = codeOf(() => begin({ workspace: f.ws, root: f.root, from: { repos: wrongDir }, ownerPid: DEAD_A, snapshot: NOBODY }));
    const txn = startTxn(f);
    const a = codeOf(() => advance(txn, 'prepared', { to: { repos: wrongLink }, toLock: f.toLock }));
    check('4.8: a folder that is not <root>/<name>@<version>, or a link away from its place, is refused', b === 'layout-mismatch' && a === 'layout-mismatch' && fs.readdirSync(txnRoot(f.ws)).length === 1, `${b} ${a}`);
  }

  // ---------------------------------------------------------------- round 2: root, saved copy, repo set, begin's re-check
  {
    const f = fixture();
    const onFrom = fingerprint(f);
    forward(f, 'switched');
    const onTo = fingerprint(f);
    const wrong = recover({ workspace: f.ws, root: null, ownerPid: DEAD_B, snapshot: NOBODY });
    check('recovery with another versions root than the journal\'s is refused, nothing moved', !wrong.ok && wrong.code === 'root-mismatch' && fingerprint(f) === onTo && journalState(f) === 'switched', JSON.stringify(wrong));
    const own = recover({ workspace: f.ws, ownerPid: DEAD_B, snapshot: NOBODY });
    check('recovery without a root uses the journal\'s and restores the from selection', own.action === 'rolled-back' && fingerprint(f) === onFrom && JSON.parse(fs.readFileSync(path.join(txnRoot(f.ws), fs.readdirSync(txnRoot(f.ws))[0], 'journal.json'), 'utf8')).root === path.resolve(f.root));
  }
  {
    const f = fixture();
    const txn = forward(f, 'switched');
    fs.writeFileSync(path.join(txn.dir, 'from.lock.json'), 'damaged\n');
    const onTo = fingerprint(f);
    const r = rec(f);
    check('a damaged saved lock copy refuses the rollback before any step: disk and journal untouched, lock free',
      !r.ok && r.code === 'lock-copy-mismatch' && fingerprint(f) === onTo && journalState(f) === 'switched' && !fs.existsSync(updateLockFile(f)), JSON.stringify(r));
  }
  {
    const f = fixture();
    const b = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_A, snapshot: NOBODY });
    const code = codeOf(() => advance(b.txn, 'prepared', { to: { repos: f.to.repos.filter((r) => r.role === 'core') }, toLock: f.toLock }));
    check('a *to* selection that names other repos than *from* is refused', code === 'selection-mismatch' && journalState(f) === 'preparing');
  }
  {
    const f = fixture();
    const g = fixture();
    const other = startTxn(g); // a valid unfinished journal to plant
    const planted = path.join(txnRoot(f.ws), path.basename(other.dir));
    const racing = () => { if (!fs.existsSync(planted)) fs.cpSync(other.dir, planted, { recursive: true }); return new Map(); };
    const b = begin({ workspace: f.ws, root: f.root, from: f.from, ownerPid: DEAD_B, snapshot: racing });
    check('begin looks again under the lock: a transaction that appeared meanwhile refuses it, and the lock is released',
      !b.ok && b.code === 'txn-pending' && fs.readdirSync(txnRoot(f.ws)).length === 1 && !fs.existsSync(updateLockFile(f)) && !fs.existsSync(path.join(f.root, 'update.pending')), JSON.stringify(b));
  }

  // ---------------------------------------------------------------- the single-checkout layout (root: null)
  {
    const f = fixture();
    const single = { repos: [{ name: 'dodd-core', role: 'core', packId: null, link: null, dir: path.join(f.org, 'dodd-core'), version: '0.52.0', revision: null }] };
    const fromLock = fs.readFileSync(path.join(f.ws, LOCK_FILE_NAME));
    const b = begin({ workspace: f.ws, root: null, from: single, ownerPid: DEAD_A, snapshot: NOBODY });
    advance(b.txn, 'prepared', { to: single, toLock: f.toLock });
    advance(b.txn, 'switching');
    const lockAt = path.join(f.ws, '.dodd', 'updates', 'update.lock');
    const held = fs.existsSync(lockAt) && !fs.existsSync(path.join(f.root, 'update.lock'));
    crashed(() => ensureSelection(loadSelection(b.txn, 'to'), { workspace: f.ws, root: null, fault: crashAt('after:lock') }));
    const switched = fs.readFileSync(path.join(f.ws, LOCK_FILE_NAME)).equals(f.toLock);
    const r = recover({ workspace: f.ws, root: null, ownerPid: DEAD_B, snapshot: NOBODY });
    check('single layout: the update lock is in the workspace; a crash after the lock switch is rolled back to the old lock bytes',
      held && switched && r.action === 'rolled-back' && fs.readFileSync(path.join(f.ws, LOCK_FILE_NAME)).equals(fromLock) && !fs.existsSync(lockAt), JSON.stringify(r));
  }

  // ---------------------------------------------------------------- recover.cmd with a % in a path
  {
    const f = fixture('org%PATH%');
    const txn = startTxn(f);
    const cmd = fs.readFileSync(path.join(txn.dir, 'recover.cmd'), 'utf8');
    check('recover.cmd doubles % so cmd does not expand it', cmd.includes('org%%PATH%%') && !/org%PATH%[^%]/.test(cmd) && cmd.includes('--recover'), cmd);
  }

  // ---------------------------------------------------------------- T8: a link that is a real folder
  {
    const f = fixture();
    const before = fingerprint(f);
    fs.rmSync(f.packLink); // the link only, not its target
    write(path.join(f.packLink, 'keep.txt'), 'owner data');
    const after = fingerprint(f);
    const txn = startTxn(f);
    advance(txn, 'switching');
    const code = codeOf(() => switchTo(txn, f));
    check('T8 a real folder at a link: refused before any step, nothing replaced',
      code === 'link-not-link' && fingerprint(f) === after && after !== before && fs.readFileSync(path.join(f.packLink, 'keep.txt'), 'utf8') === 'owner data');
    fs.rmSync(f.packLink, { recursive: true });
  }

  // ---------------------------------------------------------------- T9: the gate at every step
  {
    const f = fixture();
    const seen = [];
    const bad = [];
    const observe = (point) => {
      const coreVersion = fs.existsSync(path.join(f.coreLink, 'package.json')) ? JSON.parse(fs.readFileSync(path.join(f.coreLink, 'package.json'), 'utf8')).version : null;
      if (!coreVersion) return; // no core link: nothing can start in this gap
      const lock = JSON.parse(fs.readFileSync(path.join(f.ws, LOCK_FILE_NAME), 'utf8'));
      const { folders } = gatePacks({ workspaceRoot: f.ws, coreVersion, modules: [{ name: 'acme', root: path.join(f.packLink, 'modules') }] });
      const active = folders.filter((x) => x.state === 'active');
      for (const x of active) {
        const pin = lock.packs[x.id];
        if (!pin || pin.version !== x.version || pin.artifact.digest !== identity(x.dir)?.digest) bad.push(`${point}: ${x.id}@${x.version} active against a lock pinning ${pin?.version}`);
      }
      seen.push(`${point}=${active.map((x) => `${x.id}@${x.version}`).join('+') || 'held'}`);
    };
    const txn = startTxn(f);
    observe('start');
    advance(txn, 'switching');
    switchTo(txn, f, observe);
    observe('switched');
    advance(txn, 'switched');
    rec(f, { fault: observe });
    observe('rolled-back');
    check('T9 at every point of the switch and the rollback, no pack is active against bytes its lock does not pin', bad.length === 0, bad.join('; '));
    check('T9 not vacuous: acme is active before, after the switch and after the rollback',
      seen[0] === 'start=acme@1.0.0' && seen.includes('switched=acme@1.1.0') && seen.at(-1) === 'rolled-back=acme@1.0.0', seen.join(' '));
  }
} finally {
  for (const l of links) fs.rmSync(l, { force: true }); // links first, never followed
  for (const l of links) fs.rmSync(`${l}.txn-flip`, { force: true });
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
}

// ------------------------------------------------------------------ whether a dashboard shows its pages (lib/page-check.mjs)
{
  // Installed versions ask the next release for this address and these words, so neither may ever change. Written out here on purpose.
  const pageFile = new URL('../../apps/control-plane/app/update-check/page.tsx', import.meta.url);
  check('pages: the dashboard still has the page that installed versions ask for', CHECK_PATH === '/update-check' && CHECK_MARK === 'data-update-check="ok"'
    && fs.existsSync(pageFile) && fs.readFileSync(pageFile, 'utf8').includes('<p data-update-check="ok">'));
  let answer;
  const asked = [];
  const server = http.createServer((req, res) => { asked.push(req.url); answer(res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const look = (handler, more = {}) => { answer = handler; asked.length = 0; return pagesShown(port, { timeoutMs: 1500, pauseMs: 20, ...more }); };
  const status = (code, body = '') => (res) => { res.statusCode = code; res.end(body); };
  const sound = await look(status(200, `<main><p ${CHECK_MARK}>x</p></main>`));
  check('pages: a page with its content passes, asked once', sound.ok && asked.join() === CHECK_PATH, JSON.stringify([sound, asked]));
  const error = await look(status(500, 'This page could not be shown'));
  check('pages: an error answer is not the page, after ten of them', !error.ok && /error 500/.test(error.why) && asked.length === 10, JSON.stringify([error, asked]));
  const data = await look(status(200, '<script>self.__next_f.push([1,"{\\"data-update-check\\":\\"ok\\"}"])</script>'));
  check('pages: the words in the data that goes with a page do not count', !data.ok && /without its content/.test(data.why), JSON.stringify(data));
  let n = 0;
  const later = await look((res) => status(++n < 10 ? 500 : 200, n < 10 ? '' : CHECK_MARK)(res));
  check('pages: nine errors and then the page pass', later.ok, JSON.stringify(later));
  const open = await look((res) => { res.write(`<p ${CHECK_MARK}>`); }); // the rest of the page never comes
  check('pages: the content is enough, the end of the page is not waited for', open.ok, JSON.stringify(open));
  const from = Date.now();
  const none = await look(() => {});
  check('pages: no answer ends at the time limit', !none.ok && /no page came/.test(none.why) && Date.now() - from >= 1400 && Date.now() - from < 6000, JSON.stringify([none, Date.now() - from]));
  const cut = await look(() => {}, { timeoutMs: 100, stop: () => true });
  check('pages: asked to stop, it does', !cut.ok && asked.length === 0, JSON.stringify(cut));
  let stopped = false;
  let cutFrom = Infinity;
  const during = await look(() => { cutFrom = Date.now(); stopped = true; }, { timeoutMs: 20_000, stop: () => stopped }); // the request has arrived, and gets no answer
  check('pages: asked to stop while a request hangs, it does at once', !during.ok && stopped && Date.now() - cutFrom < 5000, JSON.stringify([during, asked, Date.now() - cutFrom]));
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  const gone = await pagesShown(port, { timeoutMs: 60_000, pauseMs: 20 });
  check('pages: a server that has ended is not waited for to the time limit', !gone.ok && /nothing answers on its port/.test(gone.why), JSON.stringify(gone));
}

console.log(`update-transaction selftest: ${passed}/${passed + failed} passed (${process.platform}/${process.arch})`);
process.exit(failed ? 1 : 0);
