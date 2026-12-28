#!/usr/bin/env node
// Selftest of planLock (lib/pack-lock-plan.mjs): contract tests W1, W2, W5 (the plan side), W6, the row
// actions, tag-moved (P5's plan side) and determinism. Pure input; nothing on disk.
//   node ops/scripts/pack-lock-plan.selftest.mjs
import { parsePacksLock } from '../../packages/core-lib/src/pack-host.mjs';
import { planLock } from './lib/pack-lock-plan.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const hex = (c, n) => c.repeat(n);
const art = (c, bytes = 100) => ({ algorithm: 'sha256', digest: hex(c, 64), bytes });
const C1 = hex('1', 40);
const C2 = hex('2', 40);
const ok = (repo, commit = C1) => ({ ok: true, source: 'dodd-zone', repo, commit });
const notRelease = { ok: false, code: 'not-a-checkout', message: 'the pack folder is not the top of a Git checkout' };
const pack = (id, over = {}) => ({
  id, kind: 'contract', idSource: 'manifest', dir: `/org/packages/${id}`, version: '1.0.0', modules: [`${id}-a`, `${id}-b`],
  held: false, reasons: [], identity: art('a'), identityProblem: null, provenance: ok(`dodd-pack-${id}`), fileCount: 7, ...over,
});
const lockOf = (packs, schema = 'dodd.packs.lock/2') => {
  const text = JSON.stringify({ schema, packs }, null, 2) + '\n';
  const r = parsePacksLock(text);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return { ...r.lock, text };
};
const rowOf = (plan, id) => plan.rows.find((r) => r.id === id);
const codes = (plan) => plan.blockers.map((b) => `${b.id}:${b.code}`).sort();
const releaseEntry = (id, over = {}) => ({ version: '1.0.0', source: 'dodd-zone', repo: `dodd-pack-${id}`, commit: C1, origin: 'release', modules: [`${id}-a`, `${id}-b`], artifact: art('a'), ...over });

// ------------------------------------------------------------------ first lock
{
  const p = planLock({ current: null, packs: [pack('beta'), pack('alpha')] });
  check('a first lock adds each verified release', p.rows.map((r) => `${r.id}:${r.action}`).join(',') === 'alpha:add-release,beta:add-release' && !p.blockers.length, JSON.stringify(p.rows));
  const lock = JSON.parse(p.lockText);
  check('the lock text is /2 with repo, commit, origin and sorted modules', lock.schema === 'dodd.packs.lock/2' && lock.packs.alpha.repo === 'dodd-pack-alpha'
    && lock.packs.alpha.commit === C1 && lock.packs.alpha.origin === 'release' && lock.packs.alpha.modules.join() === 'alpha-a,alpha-b', p.lockText);
  check('a verified pack held only because nothing pins it yet is planned active', rowOf(p, 'alpha').active === true);
  const empty = planLock({ current: null, packs: [] });
  check('no packs and no lock: an empty lock, no rows, no blockers', empty.rows.length === 0 && !empty.blockers.length && JSON.parse(empty.lockText).packs && Object.keys(JSON.parse(empty.lockText).packs).length === 0);
}

// ------------------------------------------------------------------ determinism and the plan id
{
  const a = planLock({ current: null, packs: [pack('alpha'), pack('beta')] });
  const b = planLock({ current: null, packs: [pack('beta'), pack('alpha')] });
  check('the same input in another order gives the same rows, lock text and plan id', JSON.stringify(a) === JSON.stringify(b));
  const machine = planLock({ current: null, packs: [pack('alpha', { dir: '/elsewhere/alpha' }), pack('beta')] });
  check('the plan id does not depend on machine paths', machine.planId === a.planId);
  check('the plan id changes with --adopt', planLock({ current: null, packs: [pack('alpha'), pack('beta')], adopt: ['zzz'] }).planId !== a.planId);
  check('the plan id changes with a different identity', planLock({ current: null, packs: [pack('alpha', { identity: art('b') }), pack('beta')] }).planId !== a.planId);
  const cur = lockOf({ alpha: releaseEntry('alpha') });
  const spaced = { ...cur, text: cur.text.replace('\n', '\n\n') };
  check('the plan id changes with the current lock bytes', planLock({ current: cur, packs: [pack('alpha')] }).planId !== planLock({ current: spaced, packs: [pack('alpha')] }).planId);
  check('no row has a timestamp', !/\d{4}-\d\d-\d\dT/.test(JSON.stringify(a)));
}

// ------------------------------------------------------------------ keep, update, carry, remove
{
  const cur = lockOf({ alpha: releaseEntry('alpha'), gone: releaseEntry('gone', { modules: [] }), off: { ...releaseEntry('off'), enabled: false } });
  const p = planLock({ current: cur, packs: [pack('alpha'), pack('off', { held: true, state: 'disabled', reasons: [{ code: 'disabled', message: 'turned off' }] })] });
  check('an unchanged pin is kept, and the plan says nothing changes', rowOf(p, 'alpha').action === 'keep' && !p.changed, JSON.stringify(p.rows));
  check('a pin whose pack is not installed here is carried unchanged', rowOf(p, 'gone').action === 'carry' && JSON.parse(p.lockText).packs.gone.commit === C1);
  check('enabled: false comes from the existing entry and the pack is not planned active', JSON.parse(p.lockText).packs.off.enabled === false && rowOf(p, 'off').active === false);
  const r = planLock({ current: cur, packs: [pack('alpha')], remove: ['gone'] });
  check('--remove drops a pin whose pack is not installed', rowOf(r, 'gone').action === 'remove' && !JSON.parse(r.lockText).packs.gone && r.changed);
  const ri = planLock({ current: cur, packs: [pack('alpha')], remove: ['alpha'] });
  check('--remove of an installed pack is a blocker', codes(ri).includes('alpha:remove-installed'));
  check('--remove or --adopt of an unknown id is a blocker', codes(planLock({ current: cur, packs: [], remove: ['nope'], adopt: ['nah'] })).join() === 'nah:unknown-pack,nope:unknown-pack');
  const up = planLock({ current: cur, packs: [pack('alpha', { version: '1.1.0', identity: art('c'), provenance: ok('dodd-pack-alpha', C2), held: true, reasons: [{ code: 'lock-version-mismatch', message: '' }] })] });
  check('a new release is an update that names the version change, planned active', rowOf(up, 'alpha').action === 'update' && rowOf(up, 'alpha').changes.includes('version 1.0.0 -> 1.1.0') && rowOf(up, 'alpha').active, JSON.stringify(rowOf(up, 'alpha')));
  const mods = planLock({ current: cur, packs: [pack('alpha', { modules: ['alpha-a'] })] });
  check('modules are refreshed on every write', rowOf(mods, 'alpha').action === 'update' && JSON.parse(mods.lockText).packs.alpha.modules.join() === 'alpha-a');
}

// ------------------------------------------------------------------ W1 a /1 lock
{
  const v1 = lockOf({ alpha: { version: '1.0.0', source: 'dodd-zone', artifact: art('a') }, beta: { version: '1.0.0', source: 'dodd-zone', artifact: art('b') }, gone: { version: '1.0.0', source: 'dodd-zone', artifact: art('c') } }, 'dodd.packs.lock/1');
  const p = planLock({ current: v1, packs: [pack('alpha'), pack('beta', { identity: art('b'), provenance: notRelease })] });
  check('W1 a /1 pin whose pack verifies becomes a /2 release entry', rowOf(p, 'alpha').action === 'update' && rowOf(p, 'alpha').origin === 'release');
  check('W1 a /1 pin whose pack does not verify is not carried: it needs adoption', rowOf(p, 'beta').action === 'needs-adoption');
  check('W1 a /1 pin not installed here cannot be carried unverified', rowOf(p, 'gone').action === 'blocked' && codes(p).includes('gone:unverified-pin'), JSON.stringify(p.blockers));
  const fixed = planLock({ current: v1, packs: [pack('alpha'), pack('beta', { identity: art('b'), provenance: notRelease })], adopt: ['beta@bbbbbbbb'], remove: ['gone'] });
  check('W1 with --adopt and --remove the /1 lock is rewritten as /2', !fixed.blockers.length && JSON.parse(fixed.lockText).schema === 'dodd.packs.lock/2' && JSON.parse(fixed.lockText).packs.beta.origin === 'adopted', JSON.stringify(fixed.blockers));
}

// ------------------------------------------------------------------ W2 bytes changed after the pin
{
  const cur = lockOf({ alpha: releaseEntry('alpha') });
  const p = planLock({ current: cur, packs: [pack('alpha', { identity: art('d'), held: true, reasons: [{ code: 'artifact-mismatch', message: '' }] })] });
  check('W2 a release whose covered bytes changed at the pinned commit is a blocker, never an update', rowOf(p, 'alpha').action === 'blocked' && rowOf(p, 'alpha').code === 'release-bytes-changed' && p.blockers.some((b) => b.code === 'release-bytes-changed'), JSON.stringify(rowOf(p, 'alpha')));
  const pa = planLock({ current: cur, packs: [pack('alpha', { identity: art('d') })], adopt: ['alpha@dddddddd'] });
  const ea = JSON.parse(pa.lockText).packs.alpha;
  check('W2 with --adopt those bytes are pinned as local/adopted, never as the release', !pa.blockers.length && ea.origin === 'adopted' && ea.source === 'local' && !('repo' in ea) && ea.artifact.digest === hex('d', 64), JSON.stringify(pa.blockers));
  const newer = planLock({ current: cur, packs: [pack('alpha', { version: '1.1.0', identity: art('d'), provenance: ok('dodd-pack-alpha', C2) })] });
  check('W2 a new release with new bytes is still an update', rowOf(newer, 'alpha').action === 'update' && !newer.blockers.length);
  const q = planLock({ current: cur, packs: [pack('alpha', { identity: art('d'), provenance: { ok: false, code: 'tree-dirty', message: 'edited' } })] });
  check('W2 a pinned release that no longer verifies and whose bytes changed needs adoption', rowOf(q, 'alpha').action === 'needs-adoption' && codes(q).includes('alpha:needs-adoption'));
  const s = planLock({ current: cur, packs: [pack('alpha', { provenance: { ok: false, code: 'tag-not-on-main', message: 'main not fetched' } })] });
  check('a pinned release with the same bytes keeps its pin, with a warning, when it cannot be verified now', rowOf(s, 'alpha').action === 'keep' && rowOf(s, 'alpha').warning?.code === 'tag-not-on-main' && !s.blockers.length);
}

// ------------------------------------------------------------------ adoption (W5 plan side)
{
  const local = pack('mine', { provenance: notRelease });
  const p = planLock({ current: null, packs: [local] });
  const row = rowOf(p, 'mine');
  check('a pack that is not a release needs adoption: a blocker without --adopt', row.action === 'needs-adoption' && codes(p).join() === 'mine:needs-adoption');
  check('the needs-adoption row shows the folder, failure, modules, file count and hash', row.folder === 'mine' && row.code === 'not-a-checkout' && row.modules.join() === 'mine-a,mine-b' && row.files === 7 && row.artifact.digest === hex('a', 64), JSON.stringify(row));
  check('the needs-adoption row names the exact confirmation, with a hash prefix', row.message.includes(`--adopt mine@${hex('a', 12)}`));
  const a = planLock({ current: null, packs: [local], adopt: [`mine@${hex('A', 8)}`] });
  const e = JSON.parse(a.lockText).packs.mine;
  check('--adopt <id>@<prefix> pins it as source local, origin adopted, no repo (any case of hex)', rowOf(a, 'mine').action === 'add-adopted' && e.source === 'local' && e.origin === 'adopted' && !('repo' in e) && !a.blockers.length, JSON.stringify(a.blockers));
  const added = rowOf(a, 'mine');
  check('Q70 the add-adopted row shows the hash, size, files, folder and modules it pins', added.artifact?.digest === hex('a', 64) && added.artifact.bytes === 100 && added.files === 7 && added.folder === 'mine' && added.modules.join() === 'mine-a,mine-b', JSON.stringify(added));
  const bare = planLock({ current: null, packs: [local], adopt: ['mine'] });
  check('Q70 --adopt without a hash is refused, naming the hash to confirm', rowOf(bare, 'mine').code === 'adopt-needs-hash' && rowOf(bare, 'mine').message.includes(`mine@${hex('a', 12)}`) && rowOf(bare, 'mine').artifact);
  const wrong = planLock({ current: null, packs: [local], adopt: ['mine@bbbbbbbb'] });
  check('Q70 --adopt with a hash the bytes do not have is refused', rowOf(wrong, 'mine').code === 'adopt-hash-mismatch' && wrong.blockers.some((b) => b.code === 'adopt-hash-mismatch'));
  check('Q70 a malformed --adopt is refused', planLock({ current: null, packs: [local], adopt: ['mine@xyz'] }).blockers.some((b) => b.code === 'adopt-invalid'));
  check('Q70 the confirmed hash is part of the plan id', a.planId !== planLock({ current: null, packs: [local], adopt: [`mine@${hex('a', 10)}`] }).planId);
  const cur = lockOf({ mine: { version: '1.0.0', source: 'local', origin: 'adopted', modules: ['mine-a', 'mine-b'], artifact: art('a') } });
  check('an adopted pin with the same bytes is kept without asking again', rowOf(planLock({ current: cur, packs: [local] }), 'mine').action === 'keep');
  const changed = planLock({ current: cur, packs: [pack('mine', { provenance: notRelease, identity: art('e') })] });
  check('W5 an adopted pack whose bytes changed needs a new explicit adoption', rowOf(changed, 'mine').action === 'needs-adoption' && codes(changed).includes('mine:needs-adoption'));
  const again = planLock({ current: cur, packs: [pack('mine', { provenance: notRelease, identity: art('e') })], adopt: ['mine@eeeeeeee'] });
  check('W5 adopting again re-pins the new bytes, and the update row shows the new hash', rowOf(again, 'mine').action === 'update' && JSON.parse(again.lockText).packs.mine.artifact.digest === hex('e', 64) && rowOf(again, 'mine').artifact?.digest === hex('e', 64));
  check('--adopt on a pack that verifies as a release is a blocker', codes(planLock({ current: null, packs: [pack('alpha')], adopt: ['alpha'] })).join() === 'alpha:adopt-not-needed');
}

// ------------------------------------------------------------------ W6 and other blockers
{
  const p = planLock({
    current: null,
    packs: [
      pack('art', { identityProblem: { code: 'manifest-artifact', message: 'dodd.pack.yaml has an artifact key' } }),
      pack('link', { identity: null, identityProblem: { code: 'linked-folder', message: "'x' links to a folder" } }),
      pack('unread', { identity: null }),
      pack('dup', { dir: '/a/dup', held: true, reasons: [{ code: 'duplicate-pack', message: 'claimed twice' }] }),
      pack('dup', { dir: '/b/dup', held: true, reasons: [{ code: 'duplicate-pack', message: 'claimed twice' }] }),
      { ...pack('broken'), idSource: 'damaged', held: true, reasons: [{ code: 'invalid-manifest', message: 'bad yaml' }], identity: null, provenance: null },
      pack('range', { held: true, reasons: [{ code: 'core-out-of-range', message: 'core 0.52.0 is outside' }] }),
      { id: 'old', kind: 'legacy', idSource: 'naming', dir: '/org/packages/old', version: null, modules: ['old'], held: false, reasons: [], identity: null, identityProblem: null, provenance: null },
    ],
  });
  check('W6 a manifest with an artifact key is a blocker with the reason', rowOf(p, 'art').action === 'blocked' && rowOf(p, 'art').code === 'manifest-artifact');
  check('W6 an identity that cannot be computed is a blocker with the reason', rowOf(p, 'link').code === 'linked-folder' && rowOf(p, 'unread').code === 'identity-unavailable');
  check('a duplicate folder is a blocker, once per folder, rows sorted by id then folder', p.rows.filter((r) => r.id === 'dup' && r.action === 'blocked').length === 2 && p.rows.map((r) => r.id).join() === [...p.rows.map((r) => r.id)].sort().join());
  check('a damaged manifest is a blocker', rowOf(p, 'broken').code === 'invalid-manifest');
  check('a pack held for another reason (out of range) is a blocker', rowOf(p, 'range').code === 'core-out-of-range');
  check('a legacy pack is listed as not pinnable and does not block', rowOf(p, 'old').action === 'unpinned-legacy' && !codes(p).some((c) => c.startsWith('old:')));
  check('no blocked pack enters the lock text', Object.keys(JSON.parse(p.lockText).packs).length === 0);
  const offRange = planLock({ current: null, packs: [pack('range', { held: true, reasons: [{ code: 'core-out-of-range', message: '' }, { code: 'disabled', message: '' }] })] });
  check('a pack the owner turned off is pinned even when it is held for another reason', rowOf(offRange, 'range').action === 'add-release' && !rowOf(offRange, 'range').active);
  const dep = planLock({ current: null, packs: [pack('child', { held: true, reasons: [{ code: 'dependency-unavailable', message: '' }] })] });
  check('a pack held only because a dependency is off is pinned, not planned active', rowOf(dep, 'child').action === 'add-release' && !rowOf(dep, 'child').active && !dep.blockers.length);
}

// ------------------------------------------------------------------ P5 tag moved (plan side)
{
  const cur = lockOf({ alpha: releaseEntry('alpha') });
  const same = planLock({ current: cur, packs: [pack('alpha', { provenance: ok('dodd-pack-alpha', C2) })] });
  check('P5 a moved tag with the pinned bytes still installed keeps the pin, with a warning', rowOf(same, 'alpha').action === 'keep' && rowOf(same, 'alpha').warning?.code === 'tag-moved' && JSON.parse(same.lockText).packs.alpha.commit === C1);
  const other = planLock({ current: cur, packs: [pack('alpha', { identity: art('f'), provenance: ok('dodd-pack-alpha', C2) })] });
  check('P5 re-pinning the same version to a moved tag is a blocker', rowOf(other, 'alpha').code === 'tag-moved' && codes(other).includes('alpha:tag-moved'));
}

// ------------------------------------------------------------------ allowStopped (upgrade.mjs --allow-stopped)
{
  const range = { code: 'core-out-of-range', message: 'core 2.0.0 is outside' };
  const out = (id, over = {}, ...more) => pack(id, { held: true, reasons: [range, ...more.map((code) => ({ code, message: code }))], ...over });
  const cur = lockOf({ alpha: releaseEntry('alpha'), beta: releaseEntry('beta') });
  const stop = (packs, allowStopped = ['alpha'], current = cur) => planLock({ current, packs, allowStopped });
  const one = stop([out('alpha'), out('beta')]);
  check('two pinned packs out of range, one named: only the named one passes, with its pin as it was',
    codes(one).join() === 'beta:core-out-of-range' && rowOf(one, 'alpha').action === 'keep' && !rowOf(one, 'alpha').active && JSON.stringify(JSON.parse(one.lockText).packs.alpha) === JSON.stringify(JSON.parse(planLock({ current: cur, packs: [pack('alpha'), pack('beta')] }).lockText).packs.alpha), JSON.stringify(one.rows));
  const both = stop([out('alpha'), out('beta', {}, 'dependency-unavailable')], ['alpha', 'beta']);
  check('both named, the second one needing the first: the lock does not change', !both.blockers.length && both.lockText === planLock({ current: cur, packs: [pack('alpha'), pack('beta')] }).lockText, JSON.stringify(both.blockers));
  check('no name, or the name of another pack, lets nothing pass', codes(stop([out('alpha')], [])).join() === 'alpha:core-out-of-range' && codes(stop([out('alpha')], ['beta'])).join() === 'alpha:core-out-of-range');
  for (const code of ['platform-unsupported', 'pack-api-unsupported', 'capability-missing', 'duplicate-pack', 'dependency-cycle', 'missing-required-dependency', 'dependency-version',
    'not-locked', 'lock-version-mismatch', 'artifact-mismatch', 'artifact-unverified']) {
    check(`the named pack still refuses for ${code}`, codes(stop([out('alpha', {}, code)])).join() === `alpha:${code}`);
  }
  for (const [code, over] of [['linked-folder', { identityProblem: { code: 'linked-folder', message: '' } }], ['identity-unavailable', { identity: null }],
    ['release-bytes-changed', { identity: art('f') }], ['tag-moved', { identity: art('f'), provenance: ok('dodd-pack-alpha', C2) }], ['needs-adoption', { identity: art('f'), provenance: notRelease }]]) {
    check(`the named pack still refuses for ${code}`, codes(stop([out('alpha', over)])).join() === `alpha:${code}`);
  }
  check('the named pack still refuses for a damaged manifest', codes(stop([pack('alpha', { idSource: 'damaged', held: true, reasons: [{ code: 'invalid-manifest', message: '' }], identity: null })])).join() === 'alpha:invalid-manifest');
  check('a name opens nothing for a pack whose only fault is another one', codes(stop([pack('alpha', { held: true, reasons: [{ code: 'platform-unsupported', message: '' }] })])).join() === 'alpha:platform-unsupported');
  const adopted = lockOf({ alpha: { version: '1.0.0', source: 'local', origin: 'adopted', modules: ['alpha-a', 'alpha-b'], artifact: art('a') } });
  check('a named pack with an adopted pin keeps that pin', rowOf(stop([out('alpha', { provenance: notRelease })], ['alpha'], adopted), 'alpha').action === 'keep');
  check('the plan id covers the names', stop([pack('alpha')]).planId !== stop([pack('alpha')], []).planId);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
