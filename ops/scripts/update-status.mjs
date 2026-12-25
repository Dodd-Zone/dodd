#!/usr/bin/env node
// The last one-click update and the last CLI upgrade, and whether a later run
// superseded each: the facts System > Versions and updates shows, for readers outside the
// dashboard. The health widget pack runs it while the update
// status file holds a recent failure, so a failure that a later up-to-date CLI
// upgrade verified (lib/update-receipts.mjs, cliSupersedesUpdate) stops showing there
// too. Read-only: it reads the two status files and asks git for the installed
// revisions.
//
//   node ops/scripts/update-status.mjs --ws <workspace> [--core <checkout>] [--json]
//
// --ws defaults to DODD_HOME. The installed list is the one upgrade.mjs records in
// its receipt: the core (this checkout, or --core: another install's core, to check
// it from a dev worktree), then each pack behind the workspace's moduleRoots.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDirOf } from './lib/legacy-names.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { packRepos } from './lib/releases.mjs';
import { installedRevision, updateOutcome } from './lib/update-receipts.mjs';

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const CORE = path.resolve(opt('--core') || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
const wsArg = opt('--ws') || process.env.DODD_HOME;
if (!wsArg || !fs.existsSync(wsArg)) {
  console.error(`update-status: ${wsArg ? `no workspace at ${wsArg}` : 'pass --ws <workspace> (or set DODD_HOME)'}`);
  process.exit(2);
}
const WS = path.resolve(wsArg);

let packs;
try {
  packs = packRepos(WS, yamlLib(CORE));
} catch (e) {
  console.error(`update-status: ${e.message}`);
  process.exit(1);
}
const installed = [installedRevision(CORE), ...packs.map((p) => installedRevision(p.dir, p.name))];
const o = updateOutcome(stateDirOf(WS), installed);
const brief = (s, superseded) => (s ? { state: s.state, at: s.at, error: s.error ?? null, superseded } : null);
const result = {
  update: brief(o.update, o.updateSuperseded),
  cli: brief(o.cli, o.cliSuperseded),
  installed: installed.map((r) => ({ name: r.name, version: r.version, revision: r.revision })),
};

if (argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const line = (label, s, by) => (s ? `${label}: ${s.state} at ${s.at}${s.error ? ` (${s.error})` : ''}${s.superseded ? `, superseded by ${by}` : ''}` : `${label}: none recorded`);
  console.log(line('Last update', result.update, 'a later CLI upgrade that verified the installed revisions'));
  console.log(line('Last CLI upgrade', result.cli, 'a later update'));
  for (const r of result.installed) console.log(`  ${r.name} ${r.version ?? '?'} @ ${r.revision ? r.revision.slice(0, 9) : '?'}`);
}
