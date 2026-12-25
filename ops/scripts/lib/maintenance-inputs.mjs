// What the maintenance review needs from outside @dodd/lessons, gathered the same way by
// `lessons.mjs review` and the maintenance-review job:
//   - the project-context review: packages/project-context's validate script with --detail
//     (TypeScript, run with its own tsx), so discovery is never re-implemented here;
//   - the state of each proposal issue, best effort, as the Proposals gh account (strict:
//     no token for it means no check, never gh's active account);
//   - the workspace's config (stale markers, review window).

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from '../../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { configFileOf } from './legacy-names.mjs';
import { yamlLib } from './migrations.mjs';
import { runGh } from './gh.mjs';
import { ghEnvStrict, proposalsGhUser } from '../../../packages/core-lib/src/gh-accounts.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The workspace's dodd.config.yaml as an object ({} when it is missing or does not parse). */
export function workspaceConfig(ws) {
  try {
    return yamlLib(CORE).parse(fs.readFileSync(configFileOf(ws), 'utf8')) || {};
  } catch {
    return {};
  }
}

/** The dodd-improve module's review settings: staleMarkers (list) and reviewDays (number). */
export function reviewSettings(cfg) {
  const c = cfg?.modules?.['dodd-improve']?.config ?? {};
  const markers = Array.isArray(c.staleMarkers) ? c.staleMarkers.map(String).filter((m) => m.trim()) : [];
  const days = Number.isFinite(Number(c.reviewDays)) && Number(c.reviewDays) > 0 ? Number(c.reviewDays) : undefined;
  return { staleMarkers: markers, days };
}

/** The project-context review, or { detail: null, error } when the script cannot run. */
export function projectContextDetail(ws) {
  const dir = path.join(CORE, 'packages', 'project-context');
  const r = spawnSync(process.execPath, ['--import', 'tsx', path.join('src', 'validate.ts'), '--ws', ws, '--detail'], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  if (r.status !== 0) return { detail: null, error: String(r.stderr || r.stdout || r.error?.message || `exit ${r.status}`).trim().split('\n')[0] };
  try {
    return { detail: JSON.parse(r.stdout).detail ?? null, error: null };
  } catch (e) {
    return { detail: null, error: `unreadable output: ${e.message}` };
  }
}

/** { <issue url>: state } for the proposals sent to an issue. Best effort: {} when gh fails. */
export function proposalIssueStates(items, cfg, { run = runGh } = {}) {
  const out = {};
  const user = proposalsGhUser(cfg);
  for (const i of items) {
    const url = i.status === 'issue' ? i.outcome?.ref : null;
    if (!url || !/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/.test(url)) continue;
    const args = ['issue', 'view', url, '--json', 'state', '--jq', '.state'];
    let env;
    try {
      env = ghEnvStrict(args, { user });
    } catch {
      return out; // no token for the Proposals account: skip the check
    }
    const r = run(args, { env });
    if (r.status === 0 && String(r.stdout).trim()) out[url] = String(r.stdout).trim();
  }
  return out;
}
