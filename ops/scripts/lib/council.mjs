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

/** The integration branch PRs land on; a council PASS is recorded only for a PR that targets it. */
export const INTEGRATION_BRANCH = 'stage';
/** A status created by the Actions token is never a council verdict: a PR's own workflow can post one. */
export const BOT_POSTER = 'github-actions[bot]';

/** { number, state, head, base, baseSha } of a pull request now (base = its target branch). */
export function prNow(repo, pr, env) {
  const p = ghApi(`repos/${repo}/pulls/${pr}`, { env });
  return { number: p.number, state: p.state, head: p.head?.sha, base: p.base?.ref, baseSha: p.base?.sha };
}

/**
 * The current `dodd/council` status of <sha>: { state, description, target_url, creator } or null.
 * Read from the list endpoint (newest first, with the creator; the combined status has none):
 * the newest status of the context is the current one, the way GitHub resolves it.
 */
export function councilStatusOf(repo, sha, env) {
  const list = ghApi(`repos/${repo}/commits/${sha}/statuses?per_page=100`, { env });
  const hit = (Array.isArray(list) ? list : []).find((s) => s.context === COUNCIL_CONTEXT);
  return hit ? { state: hit.state, description: hit.description ?? '', target_url: hit.target_url ?? null, creator: hit.creator?.login ?? null } : null;
}

/** Logins from a COUNCIL_STATUS_POSTERS value (spaces, commas or semicolons), lower-cased. */
export const parsePosters = (value) => new Set(String(value ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean));

/**
 * The poster allowlist: the repository variable COUNCIL_STATUS_POSTERS. `env` carries it when a
 * workflow passes it (`vars.COUNCIL_STATUS_POSTERS`); a maintainer's shell falls back to reading the
 * variable through the API. Empty or unreadable gives an empty set, which trusts nobody.
 */
export function loadPosters(repo, env = process.env) {
  if (String(env.COUNCIL_STATUS_POSTERS ?? '').trim()) return parsePosters(env.COUNCIL_STATUS_POSTERS);
  try {
    return parsePosters(ghApi(`repos/${repo}/actions/variables/COUNCIL_STATUS_POSTERS`, { env })?.value);
  } catch {
    return new Set();
  }
}

/**
 * Is this status a trusted council PASS? { ok, reason }. Success, created by an allowlisted login that is
 * not the Actions bot. Fails closed: no allowlist, no creator, any other state.
 */
export function trustedCouncilPass(status, posters) {
  if (!posters || posters.size === 0) return { ok: false, reason: 'COUNCIL_STATUS_POSTERS is empty or unset, so no council status is trusted' };
  if (!status) return { ok: false, reason: 'has no dodd/council status' };
  if (status.state !== 'success') return { ok: false, reason: `council is ${status.state}` };
  const who = String(status.creator ?? '').toLowerCase();
  if (!who) return { ok: false, reason: 'its dodd/council status has no known creator' };
  if (who === BOT_POSTER) return { ok: false, reason: `its dodd/council status was posted by ${BOT_POSTER}` };
  if (!posters.has(who)) return { ok: false, reason: `its dodd/council status was posted by ${status.creator}, who is not in COUNCIL_STATUS_POSTERS` };
  return { ok: true, reason: '' };
}

/** Post the `dodd/council` status on <sha>. The description is capped at GitHub's 140 characters. */
export function postCouncilStatus(repo, sha, state, description, { env, url = null } = {}) {
  const fields = { state, context: COUNCIL_CONTEXT, description: String(description).slice(0, 140) };
  if (url) fields.target_url = url;
  return ghApi(`repos/${repo}/statuses/${sha}`, { env, method: 'POST', fields });
}
