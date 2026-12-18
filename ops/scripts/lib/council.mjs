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

/** The integration branch PRs land on; a council PASS is recorded only for a PR that targets it. Not configurable. */
export const INTEGRATION_BRANCH = 'stage';
/** A status created by the Actions token is never a council verdict: a PR's own workflow can post one. */
export const BOT_POSTER = 'github-actions[bot]';

/** { number, state, head, base, baseSha } of a pull request now (base = its target branch). */
export function prNow(repo, pr, env) {
  const p = ghApi(`repos/${repo}/pulls/${pr}`, { env });
  return { number: p.number, state: p.state, head: p.head?.sha, base: p.base?.ref, baseSha: p.base?.sha };
}

/**
 * The binding a verdict carries: the end of the status description names the PR, the branch it
 * targets and the base commit it was reviewed against ("... pr=65 base=stage@<40 hex>"). A PASS
 * counts only for that PR into `stage`; the gates check it (checkBinding, baseCovered).
 */
export const bindingSuffix = (pr, branch, baseSha) => ` pr=${pr} base=${branch}@${baseSha}`;
export function parseBinding(description) {
  const m = /\bpr=(\d+) base=([^@\s]+)@([0-9a-f]{40})\s*$/.exec(String(description ?? ''));
  return m ? { pr: Number(m[1]), branch: m[2], baseSha: m[3] } : null;
}

/**
 * The current `dodd/council` status of <sha>: { state, description, target_url, creator, creatorId } or null.
 * Read from the list endpoint (newest first, with the creator; the combined status has none):
 * the newest status of the context is the current one, the way GitHub resolves it.
 */
export function councilStatusOf(repo, sha, env) {
  const list = ghApi(`repos/${repo}/commits/${sha}/statuses?per_page=100`, { env });
  const hit = (Array.isArray(list) ? list : []).find((s) => s.context === COUNCIL_CONTEXT);
  return hit ? { state: hit.state, description: hit.description ?? '', target_url: hit.target_url ?? null, creator: hit.creator?.login ?? null, creatorId: hit.creator?.id != null ? String(hit.creator.id) : null } : null;
}

/**
 * Numeric GitHub user ids from a COUNCIL_STATUS_POSTERS value (spaces, commas or semicolons). Ids, not
 * logins: a login can be renamed or taken over, an id cannot (`gh api users/<login> --jq .id`).
 */
export const parsePosters = (value) => new Set(String(value ?? '').split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^\d+$/.test(x)));

/**
 * The poster allowlist: the repository variable COUNCIL_STATUS_POSTERS, read through the API only. A
 * value from a shell environment is never used (a stray variable must not widen who is trusted);
 * unreadable or empty gives an empty set, which trusts nobody. (The CI gate receives the same variable
 * through its workflow, see council-gate.mjs.)
 */
export function loadPosters(repo, env = process.env) {
  try {
    return parsePosters(ghApi(`repos/${repo}/actions/variables/COUNCIL_STATUS_POSTERS`, { env })?.value);
  } catch {
    return new Set();
  }
}

/**
 * Is this status a trusted council PASS for PR <pr>? { ok, reason }. Success, created by a user id in the
 * allowlist whose login is not the Actions bot, and bound to this PR into `stage` (its description names
 * them). Fails closed: no allowlist, no creator, no binding, any other state.
 */
export function trustedCouncilPass(status, posters, pr) {
  if (!posters || posters.size === 0) return { ok: false, reason: 'COUNCIL_STATUS_POSTERS is empty or unset, so no council status is trusted' };
  if (!status) return { ok: false, reason: 'has no dodd/council status' };
  if (status.state !== 'success') return { ok: false, reason: `council is ${status.state}` };
  if (!status.creatorId) return { ok: false, reason: 'its dodd/council status has no known creator' };
  if (String(status.creator ?? '').toLowerCase() === BOT_POSTER) return { ok: false, reason: `its dodd/council status was posted by ${BOT_POSTER}` };
  if (!posters.has(String(status.creatorId))) return { ok: false, reason: `its dodd/council status was posted by ${status.creator ?? 'user'} (id ${status.creatorId}), who is not in COUNCIL_STATUS_POSTERS` };
  const b = parseBinding(status.description);
  if (!b) return { ok: false, reason: 'its dodd/council status is not bound to a PR and base (no "pr=<n> base=stage@<sha>")' };
  if (b.pr !== Number(pr)) return { ok: false, reason: `its dodd/council status was given to PR #${b.pr}, not #${pr}` };
  if (b.branch !== INTEGRATION_BRANCH) return { ok: false, reason: `its dodd/council status was given against ${b.branch}, not ${INTEGRATION_BRANCH}` };
  return { ok: true, reason: '', binding: b };
}

/**
 * Is the base commit the verdict was given against part of the history the PR merges onto (an ancestor of
 * <tip>, or the tip itself)? A verdict reviewed against anything that is not `stage` history fails.
 */
export function baseCovered(repo, baseSha, tip, env) {
  const r = ghApi(`repos/${repo}/compare/${baseSha}...${tip}?per_page=1`, { env });
  return r?.status === 'ahead' || r?.status === 'identical';
}

/** Post the `dodd/council` status on <sha>. The description is capped at GitHub's 140 characters. */
export function postCouncilStatus(repo, sha, state, description, { env, url = null } = {}) {
  const fields = { state, context: COUNCIL_CONTEXT, description: String(description).slice(0, 140) };
  if (url) fields.target_url = url;
  return ghApi(`repos/${repo}/statuses/${sha}`, { env, method: 'POST', fields });
}
