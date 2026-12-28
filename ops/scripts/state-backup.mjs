#!/usr/bin/env node
// Private backup and restore of a workspace's .dodd/ state folder
// (packages/core-lib/src/state-backup.mjs). Stop the dashboard, the supervisor and
// scheduled jobs first: databases use SQLite's online backup, but other files are
// copied one at a time. A running scheduler or dashboard is warned about, and the
// command goes on all the same: it does not see every writer.
//
//   node ops/scripts/state-backup.mjs status  [--ws <workspace>] [--json]
//   node ops/scripts/state-backup.mjs plan    [--ws <workspace>] [--json] [--required-only]
//   node ops/scripts/state-backup.mjs verify  <backup-folder> [--json]
//   node ops/scripts/state-backup.mjs create  <backup-folder> --ws <workspace> [--json] [--required-only] [--allow-links]
//                                             [--include-nested-copies | --exclude-nested-copies]
//   node ops/scripts/state-backup.mjs restore <backup-folder> --ws <workspace> [--json] [--merge]
//   node ops/scripts/state-backup.mjs abandon-restore --ws <workspace> [--json]
//
// status and plan take the workspace from --ws, else DODD_HOME, else the current
// directory. create and restore write, so they need an explicit --ws. Any other
// option, or `--ws=<folder>`, is a usage error (exit 2) before anything is read
// or written. Exit 0 on success, 1 when create, verify or restore fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configFileOf, stateDirOf } from './lib/legacy-names.mjs';
import { sqliteBackup, sqliteRowCount } from './lib/staging.mjs';
import {
  abandonRestore, createStateBackup, planStateBackup, recoveryStatus, restoreState, verifyStateBackup,
} from '../../packages/core-lib/src/state-backup.mjs';
import { describeSchedulerLease, schedulerLeaseFile } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { liveDashboardClaim } from './lib/dashboard-ownership.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const USAGE = [
  'usage: state-backup.mjs status  [--ws <workspace>] [--json]',
  '       state-backup.mjs plan    [--ws <workspace>] [--json] [--required-only]',
  '       state-backup.mjs verify  <backup-folder> [--json]',
  '       state-backup.mjs create  <backup-folder> --ws <workspace> [--json] [--required-only] [--allow-links] [--include-nested-copies | --exclude-nested-copies]',
  '       state-backup.mjs restore <backup-folder> --ws <workspace> [--json] [--merge]',
  '       state-backup.mjs abandon-restore --ws <workspace> [--json]',
].join('\n');

// Per command: accepted flags, whether --ws is accepted, required (no DODD_HOME
// fallback), and whether a backup folder argument is required.
const COMMANDS = {
  status: { flags: ['--json'], ws: 'fallback', folder: false },
  plan: { flags: ['--json', '--required-only'], ws: 'fallback', folder: false },
  verify: { flags: ['--json'], ws: 'none', folder: true },
  create: { flags: ['--json', '--required-only', '--allow-links', '--include-nested-copies', '--exclude-nested-copies'], ws: 'required', folder: true },
  restore: { flags: ['--json', '--merge'], ws: 'required', folder: true },
  'abandon-restore': { flags: ['--json'], ws: 'required', folder: false },
};

/** Strict argument parsing: { cmd, folder, ws, flags } or { error }. */
export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const spec = COMMANDS[cmd];
  if (!spec) return { error: cmd ? `unknown command ${JSON.stringify(cmd)}` : 'no command' };
  const flags = new Set();
  const positional = [];
  let ws;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('-')) { positional.push(a); continue; }
    if (a.includes('=')) return { error: `${a.split('=')[0]}=<value> is not accepted: write ${a.split('=')[0]} <value>` };
    if (a === '--ws' && spec.ws !== 'none') {
      if (ws !== undefined) return { error: '--ws given twice' };
      ws = rest[++i];
      if (!ws || ws.startsWith('-')) return { error: '--ws needs a folder' };
      continue;
    }
    if (!spec.flags.includes(a)) return { error: `unknown option ${a} for ${cmd}` };
    if (flags.has(a)) return { error: `${a} given twice` };
    flags.add(a);
  }
  if (positional.some((p) => !p.trim())) return { error: 'an empty argument is not a folder' };
  if (positional.length > (spec.folder ? 1 : 0)) return { error: `unexpected argument ${JSON.stringify(positional[spec.folder ? 1 : 0])}` };
  if (spec.folder && !positional.length) return { error: `${cmd} needs a backup folder` };
  if (flags.has('--include-nested-copies') && flags.has('--exclude-nested-copies')) return { error: 'choose one of --include-nested-copies and --exclude-nested-copies' };
  if (spec.ws === 'required' && ws === undefined) return { error: `${cmd} writes, so it needs an explicit --ws <workspace>; DODD_HOME is not used` };
  return { cmd, folder: positional[0], ws, flags };
}

export const STATUS_TEXT = {
  absent: 'absent: no pending items, receipts or run history on this machine. Git does not carry them; on a fresh clone restore them with `state-backup.mjs restore <backup> --ws <workspace>`.',
  present: 'present',
  'restore-incomplete': 'restore incomplete: an interrupted restore left its marker; rerun `state-backup.mjs restore <backup> --ws <workspace>`.',
};

/** A line when Dodd still runs for this workspace, else null. A lease or claim whose process is gone is not one. */
function writerWarning(ws, again) {
  let who = null;
  try {
    const lease = describeSchedulerLease(schedulerLeaseFile(ws), { selfPid: 0 });
    if (lease.ownerLive) who = `scheduler pid ${lease.ownerPid}`;
    else {
      const claim = liveDashboardClaim(ws);
      if (claim) who = `dashboard on port ${claim.port}`;
    }
  } catch { /* cannot tell */ }
  return who && `WARNING: Dodd still runs for this workspace (${who}), and files it wrote meanwhile may not match. Stop it (dodd stop), then ${again}.`;
}

export async function run(argv, env = process.env, cwd = process.cwd()) {
  const a = parseArgs(argv);
  if (a.error) return { code: 2, out: `state-backup: ${a.error}\n${USAGE}\n` };
  const json = a.flags.has('--json');
  const optional = !a.flags.has('--required-only');
  const home = a.ws ?? (COMMANDS[a.cmd].ws === 'fallback' ? env.DODD_HOME?.trim() : undefined);
  const stateDir = stateDirOf(path.resolve(cwd, home || '.'));
  const target = a.folder && path.resolve(cwd, a.folder);
  const out = (code, doc, text) => ({ code, out: json ? `${JSON.stringify(doc, null, 2)}\n` : `${text}\n` });
  // Writing commands work only on a workspace, so a mistyped --ws cannot create a stray .dodd/.
  const ws = path.resolve(cwd, home || '.');
  if (COMMANDS[a.cmd].ws === 'required' && !fs.existsSync(configFileOf(ws))) {
    return out(1, { error: 'not-a-workspace' }, `state-backup: ${ws} is not a Dodd workspace (no dodd.config.yaml); nothing was written`);
  }
  const listed = (label, list) => (list?.length ? [`${label}: ${list.join(', ')}`] : []);
  const countRows = sqliteRowCount(CORE) ?? undefined;
  // Unknown paths can number in the thousands: one line per top-level folder.
  const folderLines = (label, list) => (list?.length ? [`${label}:`, ...list.map((t) => `  ${t.folder}/: ${t.files} file(s), ${t.bytes} bytes`)] : []);
  const unknownLines = (summary) => folderLines('unknown, carried for review (by top-level folder)', summary);

  if (a.cmd === 'status') {
    const s = recoveryStatus(stateDir, { countRows });
    return out(0, s, [`private state: ${STATUS_TEXT[s.state]}`,
      ...(s.state !== 'absent' ? [`restore locations present: ${s.present.join(', ') || '-'}`, `absent: ${s.absent.join(', ') || '-'}`] : []),
      ...listed('empty databases (machine-created, a restore replaces them)', s.empties),
      ...listed('an interrupted backup left these folders, which hold private state (rerun create to the same folder, or delete them)', s.leftoverPartials)].join('\n'));
  }
  if (a.cmd === 'plan') {
    const p = planStateBackup(stateDir, { optional });
    if (!p.present) return out(0, p, 'state-backup: no state folder');
    const bytes = p.files.reduce((n, f) => n + f.bytes, 0);
    return out(0, p, [`would carry ${p.files.length} file(s), ${bytes} bytes; skip ${p.skipped.length}`,
      ...folderLines('nested workspace copies (create needs --include-nested-copies or --exclude-nested-copies)', p.nestedCopies),
      ...unknownLines(p.unknownSummary), ...listed('links in place of restore state (create refuses)', p.links),
      ...listed('names that are not portable (create refuses)', p.unportable), ...listed('.db files that are not SQLite (copied as files)', p.notSqlite)].join('\n'));
  }
  if (a.cmd === 'create') {
    try {
      const nested = a.flags.has('--include-nested-copies') ? 'include' : a.flags.has('--exclude-nested-copies') ? 'exclude' : 'refuse';
      const r = await createStateBackup(stateDir, target, { optional, nested, allowLinks: a.flags.has('--allow-links'), backupDb: sqliteBackup(CORE) ?? undefined });
      const warning = writerWarning(ws, 'make the backup again into a new folder');
      return out(0, { ...r, ...(warning && { warning }) }, [`backup written: ${r.files} file(s), ${r.bytes} bytes, ${r.skipped} skipped`, ...(warning ? [warning] : []),
        ...listed('removed partial folders earlier backups left', r.cleaned), ...folderLines('left out (nested workspace copies, recorded in the manifest)', r.excluded),
        ...folderLines('nested workspace copies carried', r.included), ...unknownLines(r.unknownSummary), ...listed('links skipped (--allow-links)', r.links), ...listed('.db files that are not SQLite (copied as files)', r.notSqlite)].join('\n'));
    } catch (e) {
      return out(1, { error: e.message }, `state-backup: ${e.message}`);
    }
  }
  if (a.cmd === 'verify') {
    const v = verifyStateBackup(target);
    const { files, ...doc } = v;
    return out(v.ok ? 0 : 1, { ...doc, files: files.length }, v.ok ? `backup ok: ${files.length} file(s) match the manifest` : `backup invalid:\n  ${v.problems.join('\n  ')}`);
  }
  if (a.cmd === 'abandon-restore') {
    const r = abandonRestore(stateDir);
    return out(r.ok ? 0 : 1, r, r.ok
      ? `abandoned the interrupted restore: marker removed, ${r.removedTemp} temp file(s) removed. The files it restored are kept; check them with status, or empty the state folder and restore another backup.`
      : r.reason === 'linked-state-folder'
        ? 'state-backup: the state folder itself is a link or junction; abandon-restore does not delete through links'
        : 'state-backup: there is no interrupted restore to abandon');
  }
  const r = restoreState(target, stateDir, { merge: a.flags.has('--merge'), countRows });
  const warning = r.ok ? writerWarning(ws, 'start it again, so that it reads the restored files') : null;
  const text = r.ok
    ? [...(warning ? [warning] : []), `restored ${r.restored} file(s); ${r.already} already matched`, ...listed('replaced empty databases', r.replaced),
      ...(r.cleaned ? [`removed ${r.cleaned} temp file(s) left by the interrupted restore`] : [])].join('\n')
    : `restore stopped (${r.reason}); nothing was overwritten\n  ${[...r.problems,
      ...r.conflicts.map((c) => `exists and differs: ${c}`),
      ...r.links.map((c) => `a link or junction is on the path, and restore does not write through links: ${c}`)].join('\n  ')}`;
  return out(r.ok ? 0 : 1, { ...r, ...(warning && { warning }) }, text);
}

if (isMainModule(import.meta.url)) {
  const r = await run(process.argv.slice(2));
  process.stdout.write(r.out);
  process.exitCode = r.code;
}
