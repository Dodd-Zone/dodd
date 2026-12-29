// CLI upgrade receipts are separate from the outer updater's status. In
// particular, a nested upgrade must never hide a later dashboard restart failure.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { samePath } from './versions.mjs';

// Plain JS twin of core-lib's durable write, so upgrade has no build dependency.
export function writeReceiptAtomic(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx');
    try { fs.writeFileSync(fd, typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 2) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    for (let retry = 0; ; retry++) {
      try { fs.renameSync(tmp, file); break; }
      catch (e) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || retry >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (retry + 1));
      }
    }
  } finally { fs.rmSync(tmp, { force: true }); }
}

export function installedRevision(dir, name = 'core') {
  let revision = null;
  let version = null;
  // A release artifact has no git (and git would find a repository around it): its manifest names the commit.
  if (!fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'dodd-release.json'))) {
    try { revision = JSON.parse(fs.readFileSync(path.join(dir, 'dodd-release.json'), 'utf8')).commit ?? null; } catch { /* unreadable manifest */ }
  } else try { revision = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim(); } catch { /* not a checkout */ }
  try { version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version ?? null; } catch { /* not a package */ }
  return { name, dir: path.resolve(dir), version, revision };
}

export function recordCliUpgrade(stateDir, receipt, output = '') {
  const dir = path.join(stateDir, 'upgrades');
  const stamp = receipt.at.replace(/[:.]/g, '-');
  const base = path.join(dir, `${stamp}-${process.pid}`);
  const body = { schema: 1, source: 'cli', ...receipt, log: `${base}.log` };
  writeReceiptAtomic(body.log, output + (output.endsWith('\n') ? '' : '\n'));
  writeReceiptAtomic(`${base}.json`, body);
  writeReceiptAtomic(path.join(stateDir, 'updates', 'cli-status.json'), body);
  return body;
}

/** Ignore an unreadable/unsupported receipt rather than breaking the status page. */
export function readCliUpgrade(stateDir) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(stateDir, 'updates', 'cli-status.json'), 'utf8'));
    const repo = (p) => p && typeof p.name === 'string' && typeof p.dir === 'string' && (typeof p.version === 'string' || p.version === null) && (typeof p.revision === 'string' || p.revision === null);
    return r?.schema === 1 && r.source === 'cli' && ['updated', 'up-to-date', 'failed', 'cancelled'].includes(r.state)
      && Number.isFinite(Date.parse(r.at)) && Number.isFinite(Date.parse(r.startedAt))
      && Array.isArray(r.before) && r.before.every(repo) && Array.isArray(r.after) && r.after.every(repo)
      && typeof r.log === 'string' && (r.parentAttempt === null || typeof r.parentAttempt === 'string')
      && (r.error === undefined || r.error === null || typeof r.error === 'string') ? r : null;
  } catch { return null; }
}

/** Only a newer, independent successful CLI run matching the installed code can
 * make an older updater failure historical. Never mask an in-flight updater. */
export function cliSupersedesUpdate(update, cli, installed) {
  if (!update || !cli || !['updated', 'up-to-date'].includes(cli.state) || cli.parentAttempt) return false;
  if (!['blocked', 'failed', 'rolled-back'].includes(update.state)) return false;
  if (!(Date.parse(cli.at) > Date.parse(update.at)) || !Array.isArray(cli.after) || !cli.after.length) return false;
  // On the real path: a reader that started through the core's junction names the
  // same release folder a receipt records (versions/<name>@<version>).
  return cli.after.every((repo) => repo.revision && installed.some((now) => samePath(now.dir, repo.dir) && now.revision === repo.revision && now.version === repo.version));
}

export function updateSupersedesCliFailure(update, cli) {
  return Boolean(cli?.state === 'failed' && update && ['updated', 'restarted', 'up-to-date'].includes(update.state) && Date.parse(update.at) > Date.parse(cli.at));
}

/** <state>/updates/status.json, as ops/scripts/update.mjs writes it; null when missing or unreadable. */
export function readUpdateStatus(stateDir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(stateDir, 'updates', 'status.json'), 'utf8'));
    return s && typeof s.state === 'string' && typeof s.at === 'string' ? s : null;
  } catch { return null; }
}

/**
 * The last one-click update and the last CLI upgrade, and whether a later run
 * superseded each: what System > Versions and updates shows, and what the health widget
 * reads through ops/scripts/update-status.mjs. `installed` is what runs now: the
 * core and each pack, as installedRevision gives them.
 */
export function updateOutcome(stateDir, installed) {
  const update = readUpdateStatus(stateDir);
  const cli = readCliUpgrade(stateDir);
  return {
    update,
    cli,
    updateSuperseded: cliSupersedesUpdate(update, cli, installed),
    cliSuperseded: updateSupersedesCliFailure(update, cli),
  };
}
