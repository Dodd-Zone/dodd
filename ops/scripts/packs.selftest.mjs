#!/usr/bin/env node
// Selftest of `dodd packs` (packs.mjs) through the real gate: a disposable workspace whose moduleRoots name
// the two-module fixture pack, installed as a release of a local bare origin (its origin URL names a
// dodd-zone GitHub repository; nothing is fetched), and a second copy that is not a Git checkout.
//   node ops/scripts/packs.selftest.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gatherPacks, main } from './packs.mjs';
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
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-packs-'));
const org = path.join(base, 'org');
const ws = path.join(org, 'dodd');
const packDir = path.join(org, 'packages', 'dodd-pack-fx-two');
const LOCK = path.join(ws, 'dodd.packs.lock.json');

/** Run packs.mjs main in-process; { code, out, err }. */
async function run(...argv) {
  const out = [];
  const err = [];
  const code = await main([...argv, '--ws', ws, '--core', CORE], { out: (s) => out.push(s), err: (s) => err.push(s), env: {} });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const json = (r) => JSON.parse(r.out);
/** Every file under a folder with its sha256: proves a command wrote nothing. */
function snapshot(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(`${path.relative(dir, p)} ${createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`);
    }
  };
  walk(dir);
  return out.join('\n');
}
const config = (roots) => fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), `moduleRoots:\n${roots.map((r) => `  - ${r}\n`).join('')}`);

try {
  fs.mkdirSync(ws, { recursive: true });
  const origin = makeOrigin(base, 'dodd-pack-fx-two', FIXTURE);
  installRelease(origin.bare, packDir, { url: 'https://github.com/dodd-zone/dodd-pack-fx-two.git' });
  config(['../packages/dodd-pack-fx-two/modules']);

  // ------------------------------------------------------------------ status
  {
    const r = await run('status', '--json');
    const s = json(r);
    const p = s.packs.find((x) => x.id === 'fx-two');
    check('status lists the pack with both modules, active, not pinned, a dodd-zone release', r.code === 0 && s.lock.present === false && p?.state === 'active'
      && p.modules.join() === 'fx-alpha,fx-beta' && p.pinned === null && p.release?.ok && p.release.repo === 'dodd-pack-fx-two', r.out + r.err);
    const text = await run('status');
    check('status in text names the lock and the release', text.code === 0 && text.out.includes('Lock: none') && text.out.includes('release of dodd-zone/dodd-pack-fx-two'), text.out);
  }

  // ------------------------------------------------------------------ every form of the list, and why there are no packs
  {
    const settings = path.join(ws, 'dodd.config.yaml');
    const kept = fs.readFileSync(settings, 'utf8');
    const root = '../packages/dodd-pack-fx-two/modules';
    for (const [name, text] of [['in brackets', `moduleRoots: [${root}, ../lost/modules]\n`], ['in brackets over several lines', `moduleRoots: [\n  ${root},\n]\n`], ['without an indentation', `moduleRoots:\n- ${root}\n`]]) {
      fs.writeFileSync(settings, text);
      const r = json(await run('status', '--json'));
      check(`status finds the packs of a list ${name}`, r.packs.some((x) => x.id === 'fx-two'), JSON.stringify(r));
    }
    for (const [name, text, says] of [['a folder that is not there', 'moduleRoots:\n  - ../lost/modules\n', "moduleRoots names a folder that isn't there: ../lost/modules"], ['a path that is no list', `moduleRoots: ${root}\n`, "dodd packs can't read moduleRoots of dodd.config.yaml in this form"], ['a list that never ends', `moduleRoots: [${root}\n`, "dodd packs can't read moduleRoots of dodd.config.yaml in this form"],
      ['settings saved as UTF-16', Buffer.from(`\ufeffmoduleRoots:\n  - ${root}\n`, 'utf16le'), "dodd packs can't read dodd.config.yaml in this form"], ['a word alone', 'dodd\n', "dodd packs can't read dodd.config.yaml in this form"],
      ['a list in brackets on the next line', `moduleRoots:\n  [${root}]\n`, "dodd packs can't read moduleRoots of dodd.config.yaml in this form"], ['a mapping', 'moduleRoots: {}\n', "dodd packs can't read moduleRoots of dodd.config.yaml in this form"]]) {
      fs.writeFileSync(settings, text);
      const r = await run('status');
      check(`status says why it finds no packs: ${name}`, r.code === 0 && r.out.includes(says) && !r.out.includes('No pack folders'), r.out + r.err);
    }
    fs.writeFileSync(settings, `moduleRoots:\n  - ${root}\n  -\n`);
    const half = json(await run('status', '--json'));
    check('an empty entry is named, and the packs beside it stay', half.packs.some((x) => x.id === 'fx-two') && half.rootProblems.join() === 'moduleRoots in dodd.config.yaml has an entry that is not a path', JSON.stringify(half));
    for (const [name, text] of [['without any moduleRoots', '{}\n'], ['with nothing under moduleRoots', `moduleRoots:\n#  - ${root}\n`], ['with an empty file', '']]) {
      fs.writeFileSync(settings, text);
      const none = await run('status');
      check(`status ${name} says only that there are no pack folders`, none.code === 0 && /^No pack folders in moduleRoots\.$/m.test(none.out) && !none.out.includes('dodd.config.yaml'), none.out + none.err);
    }
    fs.writeFileSync(settings, kept);
  }

  // ------------------------------------------------------------------ preview: deterministic, writes nothing
  {
    // Stale stat data in the pack checkout's index (a touch, an antivirus scan): reading must not refresh it.
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(packDir, 'modules', 'fx-alpha', 'dodd.module.yaml'), later, later);
    const before = snapshot(org);
    const a = await run('lock', '--preview', '--json');
    const b = await run('lock', '--preview', '--json');
    check('the preview is byte-identical across two runs', a.code === 0 && a.out === b.out && a.out.length > 0);
    check('the preview and status write nothing (workspace, pack folder and its .git unchanged, no lock)', (await run('status', '--json')).code === 0 && snapshot(org) === before && !fs.existsSync(LOCK));
    const plan = json(a);
    const row = plan.rows.find((x) => x.id === 'fx-two');
    const lock = JSON.parse(plan.lockText);
    check('the first lock pins the release with both modules and its commit', row.action === 'add-release' && row.active && !plan.blockers.length
      && lock.packs['fx-two'].modules.join() === 'fx-alpha,fx-beta' && lock.packs['fx-two'].commit === origin.commit && lock.packs['fx-two'].repo === 'dodd-pack-fx-two', a.out);
    const text = await run('lock', '--preview');
    check('the text preview prints the plan id and the write command', text.out.includes(`Plan ${plan.planId}`) && text.out.includes(`--write --expected-plan ${plan.planId}`), text.out);
    check('the gathered identity is the gate\'s installed identity', gatherPacks({ workspaceRoot: ws, coreRoot: CORE }).packs[0].identity.digest === lock.packs['fx-two'].artifact.digest);
  }

  // ------------------------------------------------------------------ a pack that is not a release needs adoption
  {
    const local = path.join(org, 'packages', 'my-notes');
    fs.cpSync(FIXTURE, local, { recursive: true });
    const manifest = path.join(local, 'dodd.pack.yaml');
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('id: fx-two', 'id: my-notes'));
    for (const m of ['fx-alpha', 'fx-beta']) fs.renameSync(path.join(local, 'modules', m), path.join(local, 'modules', `my-${m}`));
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replaceAll('modules/fx-', 'modules/my-fx-'));
    config(['../packages/dodd-pack-fx-two/modules', '../packages/my-notes/modules']);
    const plan = json(await run('lock', '--preview', '--json'));
    const row = plan.rows.find((x) => x.id === 'my-notes');
    check('a copy that is not a checkout is needs-adoption, with folder, code, modules, files and hash', row?.action === 'needs-adoption' && row.code === 'not-a-checkout'
      && row.folder === 'my-notes' && row.modules.join() === 'my-fx-alpha,my-fx-beta' && row.files > 3 && /^[0-9a-f]{64}$/.test(row.artifact.digest), JSON.stringify(row));
    check('needs-adoption is a blocker until --adopt names it', plan.blockers.map((b) => `${b.id}:${b.code}`).join() === 'my-notes:needs-adoption');
    const notes = plan.rows.find((x) => x.id === "my-notes").artifact.digest.slice(0, 12);
    const adopted = json(await run("lock", "--preview", "--json", "--adopt", `my-notes@${notes}`));
    check('with --adopt the plan pins it as local/adopted and has a different plan id', !adopted.blockers.length && JSON.parse(adopted.lockText).packs['my-notes'].origin === 'adopted' && adopted.planId !== plan.planId);
    config(['../packages/dodd-pack-fx-two/modules']);
  }

  // ------------------------------------------------------------------ W6 an identity that cannot be computed
  {
    const link = path.join(packDir, 'modules', 'fx-alpha', 'jobs', 'alpha-digest', 'linked');
    fs.symlinkSync(path.join(base, 'origins'), link, process.platform === 'win32' ? 'junction' : 'dir');
    const plan = json(await run('lock', '--preview', '--json'));
    const row = plan.rows.find((x) => x.id === 'fx-two');
    check('W6 a covered folder holding a link to a folder blocks the pack with the reason', row.action === 'blocked' && row.code === 'linked-folder' && plan.blockers.some((b) => b.code === 'linked-folder'), JSON.stringify(row));
    fs.unlinkSync(link);
  }

  // ------------------------------------------------------------------ an invalid lock
  {
    fs.writeFileSync(LOCK, '{ "schema": "dodd.packs.lock/3", "packs": {} }\n');
    const r = await run('lock', '--preview', '--json');
    check('an invalid lock stops the preview with lock-invalid', r.code === 1 && json(r).error.code === 'lock-invalid');
    const s = json(await run('status', '--json'));
    check('status reports the invalid lock and the held pack', s.lock.valid === false && s.packs[0].held && s.packs[0].reasons.includes('lock-invalid'), JSON.stringify(s));
    fs.rmSync(LOCK);
  }

  // ------------------------------------------------------------------ usage and the `dodd packs` route
  {
    check('lock needs exactly one of --preview and --write', (await run('lock')).code === 2 && (await run('lock', '--preview', '--write')).code === 2);
    check('an unknown command is usage', (await run('frobnicate')).code === 2);
    const env = { ...process.env, DODD_NO_BROWSER: '1' };
    delete env.DODD_HOME;
    delete env.DODD_CORE;
    const routed = spawnSync(process.execPath, [path.join(HERE, 'dodd.mjs'), 'packs', 'status', '--json', '--ws', ws], { env, encoding: 'utf8' });
    let parsed = null;
    try { parsed = JSON.parse(routed.stdout); } catch { /* checked below */ }
    check('`dodd packs status` routes to packs.mjs with the workspace', routed.status === 0 && parsed?.packs?.[0]?.id === 'fx-two', routed.stdout + routed.stderr);
    const plan = spawnSync(process.execPath, [path.join(HERE, 'dodd.mjs'), '--plan', '--json', 'packs', 'lock', '--preview', '--ws', ws], { env, encoding: 'utf8' });
    check('`dodd --plan packs` reports the packs backend as ready', plan.status === 0 && JSON.parse(plan.stdout).strategy === 'packs', plan.stdout + plan.stderr);
    const none = spawnSync(process.execPath, [path.join(HERE, 'dodd.mjs'), '--plan', '--json', 'packs', 'status'], { env, cwd: base, encoding: 'utf8' });
    check('`dodd packs` without a workspace is blocked: workspace-required', none.status === 2 && JSON.parse(none.stdout).code === 'workspace-required', none.stdout + none.stderr);
  }
} finally {
  // Remove the test's link without following it before removing the tree.
  try { fs.unlinkSync(path.join(packDir, 'modules', 'fx-alpha', 'jobs', 'alpha-digest', 'linked')); } catch { /* not there */ }
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

// `trust` and `untrust` have their own file. It counts for itself and sets the exit code when a check fails.
await import('./pack-trust.selftest.mjs');
