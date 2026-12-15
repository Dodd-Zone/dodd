// Self-test for state-inventory.mjs: absent is not empty, and a clone's tracked outcomes
// are reported next to the private state.
//   node ops/scripts/state-inventory.selftest.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './state-inventory.mjs';
import { buildOutcome, publishOutcome, renderOutcome } from '../../packages/core-lib/src/outcomes.mjs';

let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const root = mkdtempSync(join(tmpdir(), 'dodd-state-inventory-'));
const ws = (name) => { const p = join(root, name); mkdirSync(p); return p; };
const json = (dir) => JSON.parse(run(['--ws', dir, '--json']).out);
const text = (dir) => run(['--ws', dir]).out;
const outcome = (store, id) => renderOutcome(buildOutcome({ store, id, seq: 1, effect: 'answered', at: '2026-12-13T10:00:00.000Z', subject: 'job x', summary: 'done' }));
const put = (dir, rel, body) => { mkdirSync(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true }); writeFileSync(join(dir, ...rel.split('/')), body); };

try {
  // A fresh clone: tracked outcomes, no private state at all.
  const clone = ws('clone');
  put(clone, 'content/outcomes/decision/q-abc123.md', outcome('decision', 'Q-abc123'));
  put(clone, 'content/outcomes/knowledge/0f0e0d0c-aaaa-bbbb-cccc-0123456789ab.md', outcome('knowledge', '0f0e0d0c-aaaa-bbbb-cccc-0123456789ab'));
  put(clone, 'content/outcomes/lesson/notes.md', '# not an outcome\n');
  put(clone, 'content/outcomes/decision/q-misnamed.md', outcome('decision', 'Q-abc123'));
  const c = json(clone);
  ok(c.present === false && c.state === 'absent' && c.absent.length === 0, 'no state folder: private state is absent');
  ok(c.outcomes.state === 'present' && c.outcomes.total === 2 && c.outcomes.invalid === 2 && c.outcomes.truncated === false, 'the clone sees its two well-formed outcomes and two that are not');
  ok(c.outcomes.stores.decision.count === 1 && c.outcomes.stores.decision.invalid === 1 && c.outcomes.stores.knowledge.count === 1 && c.outcomes.stores.lesson.count === 0, 'per-store counts; a file under the wrong name is invalid');
  const t = text(clone);
  ok(/private state is absent/.test(t) && /tracked outcomes: present \(2 outcome\(s\), 2 not valid\)/.test(t), 'the text says both');

  // A private state with nothing in it is empty, not absent; the lacking locations are named.
  const empty = ws('empty');
  mkdirSync(join(empty, '.dodd', 'decisions'), { recursive: true });
  const e = json(empty);
  ok(e.present && e.state === 'empty' && e.entries.find((x) => x.path === 'decisions').state === 'empty', 'an existing decisions folder with no question is empty');
  ok(e.absent.includes('jobs') && !e.absent.includes('decisions') && !e.absent.includes('questions'), 'a location never written is absent; an empty one is not');
  ok(e.outcomes.state === 'absent' && e.outcomes.total === 0, 'no tracked outcomes folder is absent');
  ok(/private state: empty; never written: .*jobs/.test(text(empty)) && /tracked outcomes: absent/.test(text(empty)), 'the text names what was never written');
  const bare = ws('bare');
  mkdirSync(join(bare, '.dodd'));
  ok(json(bare).state === 'empty' && /private state: empty/.test(text(bare)), 'a state folder with nothing in it is empty');

  // A file where a store folder belongs is invalid, not empty; a store with many files does not hide the others.
  const odd = ws('odd');
  mkdirSync(join(odd, 'content', 'outcomes', 'decision'), { recursive: true });
  writeFileSync(join(odd, 'content', 'outcomes', 'knowledge'), 'a file where the folder belongs');
  for (let i = 0; i < 2100; i++) writeFileSync(join(odd, 'content', 'outcomes', 'decision', `q-${i}.md`), outcome('decision', `q-${i}`));
  put(odd, 'content/outcomes/lesson/0a0a0a0a-aaaa-4bbb-8ccc-0123456789ab.md', outcome('lesson', '0a0a0a0a-aaaa-4bbb-8ccc-0123456789ab'));
  const o = json(odd).outcomes;
  ok(o.stores.knowledge.state === 'invalid', 'a file where a store folder belongs is invalid');
  ok(o.stores.decision.state === 'present' && o.stores.decision.files === 2100 && o.stores.decision.count === 2000 && o.stores.decision.unchecked === 100, 'a large store reports every file and how many it did not read');
  ok(o.stores.lesson.state === 'present' && o.stores.lesson.count === 1 && o.truncated === true, 'a later store is still read and the result says it was truncated');

  // An outcome that could not be written is kept as a private marker; --reconcile publishes it.
  const wait = ws('wait');
  mkdirSync(join(wait, '.dodd'));
  publishOutcome(wait, { store: 'decision', id: 'q-wait', seq: 1, effect: 'answered', at: '2026-12-13T10:00:00.000Z', subject: 'job x', summary: 'waiting' });
  ok(json(wait).outcomes.pending === 1 && /1 waiting to be written/.test(text(wait)), 'a pending outcome is reported');
  ok(json(wait).outcomes.state === 'absent', 'and nothing is tracked yet');
  mkdirSync(join(wait, 'content'));
  const done = JSON.parse(run(['--ws', wait, '--json', '--reconcile']).out);
  ok(done.outcomes.reconciled.settled === 1 && done.outcomes.pending === 0 && done.outcomes.total === 1, '--reconcile publishes it and clears the marker');

  // A linked content/outcomes is never read through.
  const linked = ws('linked');
  const outside = ws('outside');
  put(outside, 'decision/q-abc123.md', outcome('decision', 'q-abc123'));
  mkdirSync(join(linked, 'content'));
  let canLink = true;
  try { symlinkSync(outside, join(linked, 'content', 'outcomes'), 'junction'); } catch { canLink = false; }
  if (canLink) {
    const l = json(linked).outcomes;
    ok(l.state === 'invalid' && l.total === 0 && l.stores.decision.state === 'invalid', 'a linked outcomes folder is invalid and its files are not counted');
  }

  // Outcome folders that exist but hold nothing are empty, not absent.
  const folders = ws('folders');
  mkdirSync(join(folders, 'content', 'outcomes', 'decision'), { recursive: true });
  const f = json(folders);
  ok(f.outcomes.state === 'empty' && f.outcomes.stores.decision.state === 'empty' && f.outcomes.stores.knowledge.state === 'absent', 'an empty outcomes folder is empty, a missing store folder is absent');
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`state-inventory selftest: ${n} checks passed`);
