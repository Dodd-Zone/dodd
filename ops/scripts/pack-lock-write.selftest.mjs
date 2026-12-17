#!/usr/bin/env node
// Selftest of `dodd packs lock --write` (packs.mjs writeLock) through the real gate, contract tests W3, W4,
// W5, W7 and W8, plus the pack author guide (docs/modules-and-packs.md, "Write your own pack"): a new author's
// two-module pack, not a Git checkout, is adopted and written, both modules load, it is turned off and on
// again, and a failing worker changes nothing. A dodd-zone release of the same fixture sits beside it.
//   node ops/scripts/pack-lock-write.selftest.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, savedLockFile, writeLock, writeLockFile } from './packs.mjs';
import { gatePacks } from '../../packages/core-lib/src/pack-gate.mjs';
import { moduleCandidates, moduleRootsOf, readCoreVersion } from '../../packages/core-lib/src/pack-commands.mjs';
import { installRelease, makeOrigin } from './fixtures/pack-release-fixture.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  cond ? passed++ : failed++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `\n     ${detail}` : ''}`);
};
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '../..');
const FIXTURE = path.join(HERE, 'fixtures', 'two-module-pack');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-lock-write-'));
const org = path.join(base, 'org');
const ws = path.join(org, 'dodd');
const LOCK = path.join(ws, 'dodd.packs.lock.json');
const MINE = path.join(org, 'packages', 'my-pack');
const ROOTS = { release: '../packages/dodd-pack-fx-two/modules', mine: '../packages/my-pack/modules', copy: '../packages/fx-two-copy/modules' };

async function run(...argv) {
  const out = [];
  const err = [];
  const code = await main([...argv, '--ws', ws, '--core', CORE], { out: (s) => out.push(s), err: (s) => err.push(s), env: {} });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const preview = async (...flags) => JSON.parse((await run('lock', '--preview', '--json', ...flags)).out);
const write = async (planId, ...flags) => {
  const r = await run('lock', '--write', '--json', '--expected-plan', planId, ...flags);
  return { exit: r.code, ...JSON.parse(r.out) };
};
/** `<id>@<hash prefix>` from the hash the plain preview shows for the pack: what the owner confirms (Q70). */
const confirmOf = async (id) => `${id}@${(await preview()).rows.find((x) => x.id === id).artifact.digest.slice(0, 12)}`;
const lockText = () => (fs.existsSync(LOCK) ? fs.readFileSync(LOCK, 'utf8') : null);
const config = (...roots) => fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), `moduleRoots:\n${roots.map((r) => `  - ${r}\n`).join('')}`);
/** Module name -> held? and pack id -> state, through the real gate. */
function gate() {
  const modules = moduleCandidates(moduleRootsOf(ws, CORE));
  const { decisions, folders } = gatePacks({ workspaceRoot: ws, coreRoot: CORE, coreVersion: readCoreVersion(CORE), modules });
  const held = Object.fromEntries(modules.map((m, i) => [m.name, decisions[i].held]).filter(([, h], i) => decisions[i].folder.kind !== 'core'));
  const states = Object.fromEntries(folders.filter((f) => f.kind !== 'core').map((f) => [f.id, f.state]));
  const reasons = Object.fromEntries(folders.filter((f) => f.kind !== 'core').map((f) => [f.id, (f.reasons ?? []).map((r) => r.code)]));
  return { held, states, reasons };
}
const touch = (file, text) => fs.appendFileSync(path.join(MINE, file), text);

try {
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  const origin = makeOrigin(base, 'dodd-pack-fx-two', FIXTURE);
  installRelease(origin.bare, path.join(org, 'packages', 'dodd-pack-fx-two'), { url: 'https://github.com/dodd-zone/dodd-pack-fx-two.git' });
  config(ROOTS.release);

  // ------------------------------------------------------------------ W3 no write without the owner's confirmed plan
  {
    check('W3 --write without --expected-plan is refused', (await run('lock', '--write')).code === 2 && !fs.existsSync(LOCK));
    const wrong = await write('0'.repeat(64));
    check('W3 --write with another plan id is refused: plan-changed, nothing written', wrong.exit === 1 && wrong.code === 'plan-changed' && wrong.planId && !fs.existsSync(LOCK), JSON.stringify(wrong));
  }

  // ------------------------------------------------------------------ the first lock
  {
    const plan = await preview();
    const r = await write(plan.planId);
    check('the first write writes exactly the previewed lock text', r.ok && r.code === 'written' && lockText() === plan.lockText, JSON.stringify(r));
    const saved = JSON.parse(fs.readFileSync(savedLockFile(ws), 'utf8'));
    check('it saves that there was no lock before', saved.schema === 'dodd.lock-write/1' && saved.before === null && saved.planId === plan.planId);
    const g = gate();
    check('both modules of the release load through the real gate and lock', g.states['fx-two'] === 'active' && g.held['fx-alpha'] === false && g.held['fx-beta'] === false, JSON.stringify(g));
    const stale = await write(plan.planId);
    check('after a write the old plan id is stale (the current lock bytes are part of it)', stale.code === 'plan-changed');
    const next = await preview();
    const again = await write(next.planId);
    check('previewing again shows no change, and writing it changes nothing', !next.changed && again.ok && again.code === 'unchanged' && lockText() === plan.lockText);
  }

  // ------------------------------------------------------------------ the author guide: a new author's own two-module pack
  const L1 = lockText();
  {
    fs.cpSync(FIXTURE, MINE, { recursive: true });
    for (const m of ['fx-alpha', 'fx-beta']) fs.renameSync(path.join(MINE, 'modules', m), path.join(MINE, 'modules', m.replace('fx-', 'my-')));
    for (const m of ['alpha', 'beta']) {
      const f = path.join(MINE, 'modules', `my-${m}`, 'dodd.module.yaml');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(`name: fx-${m}`, `name: my-${m}`));
    }
    const manifest = path.join(MINE, 'dodd.pack.yaml');
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('id: fx-two', 'id: my-pack').replaceAll('modules/fx-', 'modules/my-'));
    config(ROOTS.release, ROOTS.mine);
    const status = JSON.parse((await run('status', '--json')).out).packs.find((p) => p.id === 'my-pack');
    check('guide step 4: the new pack is listed with both modules, not a release, held until pinned (a lock exists)', status?.modules.join() === 'my-alpha,my-beta'
      && status.release?.ok === false && status.held && status.reasons.includes('not-locked'), JSON.stringify(status));
    const plain = await preview();
    const refused = await write(plain.planId);
    check('W4 a write with a needs-adoption row not named by --adopt is refused; the lock stays', refused.ok === false && refused.code === 'blocked'
      && refused.blockers.some((b) => b.id === 'my-pack' && b.code === 'needs-adoption') && lockText() === L1, JSON.stringify(refused));
    const bare = await preview('--adopt', 'my-pack');
    check('Q70 --adopt without the hash is refused, naming the hash to confirm', bare.blockers.some((b) => b.code === 'adopt-needs-hash'));
    const A = `my-pack@${plain.rows.find((x) => x.id === 'my-pack').artifact.digest.slice(0, 12)}`;
    const plan = await preview('--adopt', A);
    const shownRow = plan.rows.find((x) => x.id === 'my-pack');
    check('Q70 the --adopt preview shows the hash it pins, in JSON and in text', shownRow.action === 'add-adopted' && A.endsWith(shownRow.artifact.digest.slice(0, 12)) && shownRow.files > 3
      && (await run('lock', '--preview', '--adopt', A)).out.includes(`sha256 ${shownRow.artifact.digest}`), JSON.stringify(shownRow));
    const r = await write(plan.planId, '--adopt', A);
    const entry = JSON.parse(lockText()).packs['my-pack'];
    check('Q70 the pinned hash is the hash that was shown', entry.artifact.digest === shownRow.artifact.digest);
    check('guide step 5: --adopt writes it as local/adopted with both modules', r.ok && entry.source === 'local' && entry.origin === 'adopted' && entry.modules.join() === 'my-alpha,my-beta', JSON.stringify(r));
    check('the saved selection holds the exact previous lock bytes', JSON.parse(fs.readFileSync(savedLockFile(ws), 'utf8')).before === L1);
    const g = gate();
    check('both modules of the adopted pack load through the real gate, the release still does', g.states['my-pack'] === 'active' && g.held['my-alpha'] === false
      && g.held['my-beta'] === false && g.states['fx-two'] === 'active', JSON.stringify(g));
  }

  // ------------------------------------------------------------------ off and on again
  {
    const L2 = lockText();
    fs.mkdirSync(path.join(ws, '.dodd'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.dodd', 'machine.yaml'), 'packOverrides:\n  my-pack:\n    enabled: false\n');
    let g = gate();
    check('guide step 6: turned off, the pack is disabled and its modules do not load', g.states['my-pack'] === 'disabled' && g.held['my-alpha'] && g.held['my-beta'], JSON.stringify(g));
    const off = await preview();
    check('while off, the plan keeps the pin and the lock does not change', !off.changed && off.rows.find((x) => x.id === 'my-pack').action === 'keep' && !off.blockers.length, JSON.stringify(off.rows));
    fs.rmSync(path.join(ws, '.dodd', 'machine.yaml'));
    g = gate();
    check('turned on again, it is active with the same lock bytes', g.states['my-pack'] === 'active' && !g.held['my-alpha'] && lockText() === L2);
  }

  // ------------------------------------------------------------------ a failing worker
  {
    const L2 = lockText();
    const job = spawnSync(process.execPath, ['run.mjs'], { cwd: path.join(MINE, 'modules', 'my-beta', 'jobs', 'beta-worker'), encoding: 'utf8' });
    const g = gate();
    const p = await preview();
    check('a worker that fails (exit 1) changes neither what loads nor the plan', job.status === 1 && g.states['my-pack'] === 'active' && !g.held['my-beta'] && !p.changed && lockText() === L2, `${job.status} ${JSON.stringify(g)}`);
  }

  // ------------------------------------------------------------------ W5 an adopted pack whose bytes change
  {
    touch('modules/my-alpha/jobs/alpha-digest/run.mjs', '// local change\n');
    const g = gate();
    check('W5 a changed covered byte holds the adopted pack: artifact-mismatch', g.states['my-pack'] === 'broken' && g.reasons['my-pack'].includes('artifact-mismatch') && g.held['my-alpha'], JSON.stringify(g));
    const p = await preview();
    check('W5 the preview asks for a new adoption', p.rows.find((x) => x.id === 'my-pack').action === 'needs-adoption' && p.blockers.length === 1);
    const stale = await preview('--adopt', `my-pack@${JSON.parse(lockText()).packs['my-pack'].artifact.digest.slice(0, 12)}`);
    check('Q70 confirming the old hash for changed bytes is refused: adopt-hash-mismatch', stale.blockers.some((b) => b.id === 'my-pack' && b.code === 'adopt-hash-mismatch'));
    const A = `my-pack@${p.rows.find((x) => x.id === 'my-pack').artifact.digest.slice(0, 12)}`;
    const plan = await preview('--adopt', A);
    const r = await write(plan.planId, '--adopt', A);
    check('W5 adopting again is explicit, and the pack is active afterwards', r.ok && plan.rows.find((x) => x.id === 'my-pack').action === 'update' && gate().states['my-pack'] === 'active', JSON.stringify(r));
  }

  // ------------------------------------------------------------------ W8 put back when a planned-active pack is not active
  {
    const L3 = lockText();
    touch('modules/my-alpha/jobs/alpha-digest/run.mjs', '// another change\n');
    const A = await confirmOf('my-pack');
    const plan = await preview('--adopt', A);
    const r = writeLock({ workspaceRoot: ws, coreRoot: CORE, adopt: [A], expectedPlan: plan.planId, afterWrite: () => touch('modules/my-beta/dodd.module.yaml', '# changed during the write\n') });
    check('W8 a pack the plan called active that is not active after the write: the old bytes are put back', !r.ok && r.code === 'not-active' && r.lost?.[0]?.id === 'my-pack' && lockText() === L3, JSON.stringify(r));
    fs.renameSync(LOCK, `${LOCK}.aside`);
    const A2 = await confirmOf('my-pack');
    const plan2 = await preview('--adopt', A2);
    const r2 = writeLock({ workspaceRoot: ws, coreRoot: CORE, adopt: [A2], expectedPlan: plan2.planId, afterWrite: () => touch('modules/my-beta/dodd.module.yaml', '# again\n') });
    check('W8 with no lock before, a failed write leaves no lock', !r2.ok && r2.code === 'not-active' && !fs.existsSync(LOCK), JSON.stringify(r2));
    fs.renameSync(`${LOCK}.aside`, LOCK);
    const A3 = await confirmOf('my-pack');
    const plan3 = await preview('--adopt', A3);
    check('afterwards the current bytes can be adopted', (await write(plan3.planId, '--adopt', A3)).ok && gate().states['my-pack'] === 'active');

    // The put-back itself fails: the result says so and where the old bytes are, and does not throw.
    const L4 = lockText();
    touch('modules/my-alpha/jobs/alpha-digest/run.mjs', '// third change\n');
    const A4 = await confirmOf('my-pack');
    const plan4 = await preview('--adopt', A4);
    const blockLock = () => { fs.rmSync(LOCK); fs.mkdirSync(LOCK); fs.writeFileSync(path.join(LOCK, 'x'), ''); }; // a folder where the lock goes
    const r4 = writeLock({ workspaceRoot: ws, coreRoot: CORE, adopt: [A4], expectedPlan: plan4.planId, afterWrite: blockLock });
    const saved = JSON.parse(fs.readFileSync(savedLockFile(ws), 'utf8'));
    check('a failed put-back returns put-back-failed naming packs-write-before.json, which holds the old bytes', !r4.ok && r4.code === 'put-back-failed'
      && r4.message.includes('packs-write-before.json') && saved.before === L4, JSON.stringify(r4));
    fs.rmSync(LOCK, { recursive: true });
    fs.writeFileSync(LOCK, saved.before); // the documented manual restore
    const plan5 = await preview('--adopt', A4);
    check('after the manual restore the write goes through', (await write(plan5.planId, '--adopt', A4)).ok && gate().states['my-pack'] === 'active');
  }

  // ------------------------------------------------------------------ W7 a duplicate folder at write time
  {
    const before = lockText();
    fs.cpSync(path.join(org, 'packages', 'dodd-pack-fx-two'), path.join(org, 'packages', 'fx-two-copy'), { recursive: true });
    config(ROOTS.release, ROOTS.mine, ROOTS.copy);
    const plan = await preview('--remove', 'nothing-here');
    const p = await preview();
    const r = await write(p.planId);
    check('W7 a duplicate folder blocks the write and the old lock stays', !r.ok && r.code === 'blocked' && r.blockers.some((b) => b.code === 'duplicate-pack') && lockText() === before, JSON.stringify(r));
    check('an unknown --remove id is a blocker', plan.blockers.some((b) => b.id === 'nothing-here' && b.code === 'unknown-pack'));
    config(ROOTS.release, ROOTS.mine);
  }

  // ------------------------------------------------------------------ removal of a pin whose pack is gone
  {
    config(ROOTS.release);
    const carry = await preview();
    check('a pin whose pack is not installed here is carried', carry.rows.find((x) => x.id === 'my-pack').action === 'carry' && !carry.changed);
    const plan = await preview('--remove', 'my-pack');
    const r = await write(plan.planId, '--remove', 'my-pack');
    check('--remove drops it from the lock', r.ok && !JSON.parse(lockText()).packs['my-pack'] && JSON.parse(lockText()).packs['fx-two']);
  }

  // ------------------------------------------------------------------ an unfinished update transaction
  {
    const before = lockText();
    const dir = path.join(ws, '.dodd', 'updates', 'txn', '2026-12-14T00-00-00-000Z-1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'journal.json'), '{ "schema": "dodd.update-txn/1", "state": "switching" }\n');
    const plan = await preview();
    const r = await write(plan.planId);
    check('a write is refused while an update transaction is unfinished', !r.ok && r.code === 'txn-pending' && lockText() === before, JSON.stringify(r));
    fs.rmSync(path.join(ws, '.dodd', 'updates', 'txn'), { recursive: true });
  }

  // ------------------------------------------------------------------ one writer at a time
  {
    const before = lockText();
    const held = writeLockFile(ws);
    fs.mkdirSync(path.dirname(held), { recursive: true });
    fs.writeFileSync(held, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    const r = await write((await preview()).planId);
    check('a write is refused while another lock write holds packs-write.lock', !r.ok && r.code === 'write-running' && lockText() === before && fs.existsSync(held), JSON.stringify(r));
    fs.writeFileSync(held, JSON.stringify({ pid: 0x7ffffff0, startedAt: new Date().toISOString() }));
    const r2 = await write((await preview()).planId);
    check('a lock left by a process that is gone is taken over, and released afterwards', r2.ok && !fs.existsSync(held), JSON.stringify(r2));
  }

  // ------------------------------------------------------------------ the doctor row
  {
    const env = { ...process.env, DODD_NO_BROWSER: '1' };
    delete env.DODD_HOME;
    const doctorAsync = (wsDir, args = []) => new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(HERE, 'doctor.mjs'), '--ws', wsDir, '--quick', '--json', ...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      // The same 120 s limit the serial doctor call had, so a hung doctor fails here, not at the suite limit.
      const timer = setTimeout(() => child.kill(), 120_000);
      child.on('close', () => {
        clearTimeout(timer);
        try { resolve(JSON.parse(stdout)); } catch { resolve({ raw: stdout + stderr }); }
      });
    });
    const rowOf = (d, label) => (d.rows ?? []).find((x) => x.check === label);
    const ws2 = path.join(org, 'dodd-doc-held');
    const ws3 = path.join(org, 'dodd-doc-nolock');
    fs.cpSync(ws, ws2, { recursive: true });
    fs.cpSync(ws, ws3, { recursive: true });
    touch('dodd.pack.yaml', '# drift\n');
    fs.writeFileSync(path.join(ws2, 'dodd.config.yaml'), `moduleRoots:\n  - ${ROOTS.release}\n  - ${ROOTS.mine}\n`);
    fs.writeFileSync(path.join(ws3, 'dodd.config.yaml'), `moduleRoots:\n  - ${ROOTS.release}\n  - ${ROOTS.mine}\n`);
    fs.rmSync(path.join(ws3, 'dodd.packs.lock.json'));
    const [d1, d2, d3] = await Promise.all([doctorAsync(ws), doctorAsync(ws2), doctorAsync(ws3)]);
    const pinned = rowOf(d1, 'pack lock');
    check('doctor shows the lock schema and pin count', /dodd\.packs\.lock\/2, 1 pin/.test(JSON.stringify(pinned ?? d1)), JSON.stringify(pinned ?? d1).slice(0, 400));
    const held = rowOf(d2, 'pack my-pack');
    check('doctor names the preview for a pack held because the lock does not pin it', /dodd packs lock --preview/.test(JSON.stringify(held)), JSON.stringify(held));
    check('doctor says when there is no lock', /none \(optional\)/.test(JSON.stringify(rowOf(d3, 'pack lock'))));
  }
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
