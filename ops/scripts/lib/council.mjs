// The council verdict as a commit status (docs/shipping.md, "Landing: merge queue"):
// the `dodd/council` context on a PR head says whether the council passed exactly
// that commit. council-status.mjs posts it, council-gate.mjs (the merge_group job
// of ci.yml) reads it. All GitHub access goes through lib/gh.mjs, so the
// self-tests run against a fake gh (DODD_GH_BIN).
import { runGh } from './gh.mjs';

export const COUNCIL_CONTEXT = 'dodd/council';
export const SHA_RE = /^[0-9a-f]{40}$/;
export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// PASS / FIX / HOLD (the council's words) or the GitHub state itself.
const STATES = new Map([
  ['pass', 'success'], ['success', 'success'],
  ['fix', 'failure'], ['failure', 'failure'],
  ['hold', 'pending'], ['pending', 'pending'],
]);
export const normalizeState = (v) => STATES.get(String(v ?? '').trim().toLowerCase()) ?? null;
export const WORD = { success: 'PASS', failure: 'FIX', pending: 'HOLD' };

/** gh api <endpoint> as parsed JSON; throws with gh's first stderr line. */
export function ghApi(endpoint, { env = process.env, fields = null, method = null } = {}) {
  const args = ['api', endpoint];
  if (method) args.push('--method', method);
  for (const [k, v] of Object.entries(fields ?? {})) args.push('-f', `${k}=${v}`);
  const r = runGh(args, { env });
  if (r.status !== 0) throw new Error(`gh api ${endpoint} failed: ${(r.stderr || '').split('\n')[0] || `exit ${r.status}`}`);
  try {
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch (e) {
    throw new Error(`gh api ${endpoint}: unreadable output (${e.message})`);
  }
}

/** { number, state, head, base } of a pull request now. */
export function prNow(repo, pr, env) {
  const p = ghApi(`repos/${repo}/pulls/${pr}`, { env });
  return { number: p.number, state: p.state, head: p.head?.sha, base: p.base?.ref };
}

/** The current `dodd/council` status of <sha>: { state, description, target_url } or null. */
export function councilStatusOf(repo, sha, env) {
  const combined = ghApi(`repos/${repo}/commits/${sha}/status`, { env });
  const hit = (combined?.statuses ?? []).find((s) => s.context === COUNCIL_CONTEXT);
  return hit ? { state: hit.state, description: hit.description ?? '', target_url: hit.target_url ?? null } : null;
}

/** Post the `dodd/council` status on <sha>. The description is capped at GitHub's 140 characters. */
export function postCouncilStatus(repo, sha, state, description, { env, url = null } = {}) {
  const fields = { state, context: COUNCIL_CONTEXT, description: String(description).slice(0, 140) };
  if (url) fields.target_url = url;
  return ghApi(`repos/${repo}/statuses/${sha}`, { env, method: 'POST', fields });
}
