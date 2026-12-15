#!/usr/bin/env node
// Read-only inventory of a workspace's .dodd/ state folder against the layout map
// (packages/core-lib/src/state-layout.mjs). Lists each top-level location with its
// owner, lifetime, sensitivity and backup rule, and reports unknown and legacy
// paths. Never moves, creates or rewrites anything and never opens a file.
//
//   node ops/scripts/state-inventory.mjs [--ws <workspace>] [--json] [--reconcile]
//
// --reconcile publishes the shareable outcomes whose tracked file could not be written when their
// effect happened (a private marker keeps each one). It never creates an outcome for an effect
// nobody tried to publish, so it does not back-fill history; it is the only mode that writes.
//
// Absent is not empty: "absent" means a location was never written, "empty" means it exists
// with nothing in it. The report also counts the tracked outcomes (content/outcomes/), which
// a fresh clone has even when the private state is absent.
//
// Workspace: --ws, else DODD_HOME, else the current directory.
import path from 'node:path';
import { stateDirOf } from './lib/legacy-names.mjs';
import { inventoryState } from '../../packages/core-lib/src/state-layout.mjs';
import { inventoryOutcomes, pendingOutcomes, reconcileOutcomes } from '../../packages/core-lib/src/outcomes.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';

export function run(argv, env = process.env, cwd = process.cwd()) {
  const json = argv.includes('--json');
  const i = argv.indexOf('--ws');
  const home = i >= 0 ? argv[i + 1] : (env.DODD_HOME ?? env.JARVIS_HOME)?.trim();
  if (i >= 0 && !home) return { code: 2, out: 'state-inventory: --ws needs a folder\n' };
  const ws = path.resolve(cwd, home || '.');
  const doc = inventoryState(stateDirOf(ws));
  const reconciled = argv.includes('--reconcile') ? reconcileOutcomes(ws) : null;
  const outcomes = { ...inventoryOutcomes(ws), pending: pendingOutcomes(ws).length, ...(reconciled ? { reconciled } : {}) };
  if (json) return { code: 0, out: JSON.stringify({ ...doc, outcomes }, null, 2) + '\n' };
  const tracked = `tracked outcomes: ${outcomes.state}${outcomes.state === 'present' ? ` (${outcomes.total} outcome(s), ${outcomes.invalid} not valid${outcomes.truncated ? `, ${outcomes.unchecked} not read` : ''})` : ''}${outcomes.pending ? `; ${outcomes.pending} waiting to be written (--reconcile)` : ''}${reconciled ? `; reconciled ${reconciled.settled} of ${reconciled.pending}` : ''}`;
  if (!doc.present) return { code: 0, out: `state-inventory: no state folder at ${doc.root} (private state is absent)\n${tracked}\n` };
  const rows = doc.entries.map((e) => [e.path, e.status, e.state ?? '-', e.owner ?? '-', e.lifetime ?? '-', e.sensitivity ?? '-', e.backup ?? '-', e.target ?? '']);
  const head = ['path', 'status', 'state', 'owner', 'lifetime', 'sensitivity', 'backup', 'maps to'];
  const w = head.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
  const line = (r) => r.map((v, c) => v.padEnd(w[c])).join('  ').trimEnd();
  const s = doc.summary;
  const out = [line(head), ...rows.map(line), '',
    `${doc.root}: ${s.known} known, ${s.legacy} legacy, ${s.pack} pack, ${s.invalidPack} invalid pack, ${s.unknown} unknown${doc.legacyRoot ? ' (legacy .jarvis root)' : ''}`,
    ...(doc.unknown.length ? ['Unknown (preserve for review, not moved): ' + doc.unknown.join(', ')] : []),
    `private state: ${doc.state}${doc.absent.length ? `; never written: ${doc.absent.join(', ')}` : ''}${doc.truncated ? '; some folders hold more files than are counted (they are never reported empty)' : ''}`,
    tracked,
  ].join('\n') + '\n';
  return { code: 0, out };
}

if (isMainModule(import.meta.url)) {
  const r = run(process.argv.slice(2));
  process.stdout.write(r.out);
  process.exitCode = r.code;
}
