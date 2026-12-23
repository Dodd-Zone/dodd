// The council verdict as a commit status (docs/shipping.md, "Landing: merge queue"):
// the `dodd/council` context on a PR head says whether the council passed exactly
// that commit. council-status.mjs posts it on a PR head and council-queue-reporter.mjs on
// a merge-queue commit, both with the token of the council GitHub App (the trust root: no
// workflow of a PR holds it, and the ruleset pins the context to that app); council-gate.mjs
// and train.mjs read it. All GitHub access goes through lib/gh.mjs, so the self-tests run
// against a fake gh (DODD_GH_BIN).
import { spawnSync } from 'node:child_process';
import { runGh, waitAtMost } from './gh.mjs';
import { SMALL_CHANGE } from './review-gate.mjs';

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

/** The whole status text for a small change: the words and the binding, nothing else. */
export const smallChangeText = (pr, baseSha) => `${SMALL_CHANGE}${bindingSuffix(pr, INTEGRATION_BRANCH, baseSha)}`;

/**
 * The current `dodd/council` status of <sha>: { id, state, description, target_url, creator, creatorId } or null.
 * Read from the list endpoint (newest first, with the creator; the combined status has none):
 * the newest status of the context is the current one, the way GitHub resolves it.
 */
export function councilStatusOf(repo, sha, env) {
  const list = ghApi(`repos/${repo}/commits/${sha}/statuses?per_page=100`, { env });
  const hit = (Array.isArray(list) ? list : []).find((s) => s.context === COUNCIL_CONTEXT);
  return hit ? { id: hit.id ?? null, state: hit.state, description: hit.description ?? '', target_url: hit.target_url ?? null, creator: hit.creator?.login ?? null, creatorId: hit.creator?.id != null ? String(hit.creator.id) : null } : null;
}

/** The pauses before a status that was just posted is looked for again: GitHub can need some seconds to show it. */
const LOOK_AGAIN_MS = [1000, 2000, 4000, 6000];
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * The `dodd/council` status that stands on <sha> after a post, or null when GitHub doesn't show a new one yet: that says nothing about who
 * posted it. <before> is the status that stood there right before the post (councilStatusOf; null for none): the same one again is not the
 * new one. <time> = { ms } is what all calls that share it may wait together; it is counted down. Throws when a lookup fails.
 */
export function postedStatusOf(repo, sha, env, { before = null, time = { ms: 7_000 }, pause = sleep } = {}) {
  for (let i = 0; ; i++) {
    const cur = councilStatusOf(repo, sha, env);
    if (cur && !(before && cur.id === before.id)) return cur;
    const ms = LOOK_AGAIN_MS[i];
    if (ms === undefined || ms > time.ms) return null;
    time.ms -= ms;
    pause(ms);
  }
}

// --- The council app: who may post `dodd/council`
//
// A GitHub App that exists only for this: Commit statuses read/write, and read-only Pull requests,
// Contents and Metadata. It must NOT be the app that authoring agents hold (they could then post their
// own PASS), and the machine that posts must be the only holder of its key. All of it is machine
// configuration of the owner, never a repository or PR value (a PR cannot widen it), and none of it has a default:
//   DODD_COUNCIL_APP_ID           the app's numeric id (what the ruleset's integration_id pins)
//   DODD_COUNCIL_APP_BOT_ID       the numeric user id of the app's bot account: the only creator whose
//                                 `dodd/council` success counts (a login can change, an id cannot)
//   DODD_COUNCIL_APP_BOT          the bot's login ("<slug>[bot]"), cross-checked against the id with the app's token
//   DODD_COUNCIL_APP_TOKEN_CMD    a JSON array: the command (and arguments) that prints an installation
//                                 token of that app to stdout, e.g. ["node", "<path>/token.mjs"]
//   DODD_COUNCIL_AUTHOR_APP_ID    optional: the id of the app the authoring agents hold; posting is refused
//                                 when it equals DODD_COUNCIL_APP_ID (all we can detect cheaply)
//   DODD_COUNCIL_REPO             owner/name for the scheduled reporter
// A job run by the scheduler gets the same through its module config (DODD_MODULE_CONFIG: councilAppId,
// councilAppBotId, councilAppBot, councilAppTokenCommand (a list), councilAuthorAppId, councilRepo, councilSmallChanges); a
// variable in the environment wins. The token is never printed or put on a command line: it is read from
// the command's stdout and handed to gh as GH_TOKEN in the child's environment.

const idOf = (v) => (/^[1-9]\d{0,15}$/.test(String(v ?? '').trim()) ? String(v).trim() : null);

/** { appId, botId, bot, authorAppId, tokenCmd (array or null), smallChanges, repo } from the environment and the module config. */
export function councilConfig(env = process.env) {
  let mod = {};
  try {
    mod = JSON.parse(env.DODD_MODULE_CONFIG || '{}') ?? {};
  } catch {
    mod = {};
  }
  let tokenCmd = null;
  const raw = env.DODD_COUNCIL_APP_TOKEN_CMD;
  if (raw) {
    try {
      tokenCmd = JSON.parse(raw);
    } catch {
      tokenCmd = null;
    }
  } else if (Array.isArray(mod.councilAppTokenCommand)) tokenCmd = mod.councilAppTokenCommand;
  if (!Array.isArray(tokenCmd) || tokenCmd.length === 0 || !tokenCmd.every((x) => typeof x === 'string' && x)) tokenCmd = null;
  return {
    appId: idOf(env.DODD_COUNCIL_APP_ID || mod.councilAppId),
    botId: idOf(env.DODD_COUNCIL_APP_BOT_ID || mod.councilAppBotId),
    bot: String(env.DODD_COUNCIL_APP_BOT || mod.councilAppBot || '').trim() || null,
    authorAppId: idOf(env.DODD_COUNCIL_AUTHOR_APP_ID || mod.councilAuthorAppId),
    tokenCmd,
    // May the reporter approve small changes without a review (council-small.mjs)? Off unless exactly this is set.
    smallChanges: env.DODD_COUNCIL_SMALL_CHANGES ? env.DODD_COUNCIL_SMALL_CHANGES === '1' : mod.councilSmallChanges === true,
    repo: String(env.DODD_COUNCIL_REPO || mod.councilRepo || '').trim() || null,
  };
}

/** The ids whose `dodd/council` success counts: the configured bot user id. Empty (trusts nobody) when unset. */
export function trustedPosters(env = process.env, cfg = councilConfig(env)) {
  return new Set(cfg.botId ? [cfg.botId] : []);
}

/** The configured identity (app id, bot id, bot login), without a token command: what the gates need. Throws what is missing. */
export function requireCouncilIdentity(cfg) {
  if (!cfg.appId) throw new Error('no council app is configured (DODD_COUNCIL_APP_ID: the numeric id of the status-only council app)');
  if (!cfg.botId) throw new Error('no council app bot id is configured (DODD_COUNCIL_APP_BOT_ID: the numeric user id of its bot account)');
  if (!cfg.bot || !/^[A-Za-z0-9-]+\[bot\]$/.test(cfg.bot)) throw new Error('DODD_COUNCIL_APP_BOT must be the bot account of the council app ("<slug>[bot]")');
  if (cfg.authorAppId && cfg.authorAppId === cfg.appId) throw new Error('the council app is the authoring agents\' app (DODD_COUNCIL_AUTHOR_APP_ID equals DODD_COUNCIL_APP_ID): an author could post its own PASS. Use a separate status-only app that no author holds');
  return cfg;
}

/** Does this machine know a council app well enough to post as it? Throws what is missing (no token printed). */
export function requireCouncilApp(cfg) {
  requireCouncilIdentity(cfg);
  if (!cfg.tokenCmd) throw new Error('no council app token command is configured (DODD_COUNCIL_APP_TOKEN_CMD: a JSON array that prints an installation token)');
  return cfg;
}

/** The installation token printed by the token command. Throws (without the token) when it cannot be had. */
export function appToken(cfg) {
  if (!cfg.tokenCmd) throw new Error('no council app token command is configured (DODD_COUNCIL_APP_TOKEN_CMD: a JSON array that prints an installation token)');
  const r = spawnSync(cfg.tokenCmd[0], cfg.tokenCmd.slice(1), { encoding: 'utf8', timeout: waitAtMost(60_000), windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(`the council app token command failed (${r.error ? r.error.message : `exit ${r.status}`})`);
  const token = String(r.stdout).trim();
  if (!/^[A-Za-z0-9_.-]{10,2048}$/.test(token)) throw new Error('the council app token command printed something that is not a token');
  return token;
}

/** env with GH_TOKEN = the council app's installation token (for the calls that read or post as the app). */
export function appEnv(env = process.env, cfg = councilConfig(env)) {
  return { ...env, GH_TOKEN: appToken(cfg) };
}

/**
 * The configured identity is real, looked up on GitHub (public endpoints; `authEnv` = appEnv() for the posting
 * scripts, the ambient env for the gates): the app named by the bot login (`apps/<slug>`) has the configured
 * app id (so DODD_COUNCIL_APP_ID cannot name one app while the bot id is another app's, e.g. the authoring
 * agents'), and the login resolves to a Bot account whose user id is the configured one. Throws otherwise.
 */
export function verifyBot(cfg, authEnv) {
  const slug = cfg.bot.replace(/\[bot\]$/, '');
  const a = ghApi(`apps/${encodeURIComponent(slug)}`, { env: authEnv });
  if (!a || !Number.isInteger(a.id) || String(a.slug ?? '').toLowerCase() !== slug.toLowerCase()) throw new Error(`${cfg.bot} is not the bot of a GitHub App (apps/${slug})`);
  if (String(a.id) !== cfg.appId) throw new Error(`the app ${slug} has id ${a.id}, not the configured DODD_COUNCIL_APP_ID ${cfg.appId}: the app id, the bot login and the bot id must all name the same app`);
  const u = ghApi(`users/${encodeURIComponent(cfg.bot)}`, { env: authEnv });
  if (!u || u.type !== 'Bot' || String(u.login).toLowerCase() !== cfg.bot.toLowerCase() || !Number.isInteger(u.id)) throw new Error(`${cfg.bot} is not a bot account`);
  if (String(u.id) !== cfg.botId) throw new Error(`${cfg.bot} has user id ${u.id}, not the configured DODD_COUNCIL_APP_BOT_ID ${cfg.botId}`);
}

/**
 * Is this status a trusted approval of PR <pr>, a council PASS or exactly the text of a small change? { ok, reason, small }. Success, created by a user id in
 * `posters` (the council app's bot, trustedPosters()) whose login is not the Actions bot, and bound to this PR into `stage` (its description names
 * them). Fails closed: no allowlist, no creator, no binding, any other state.
 */
export function trustedCouncilPass(status, posters, pr) {
  if (!posters || posters.size === 0) return { ok: false, reason: 'no council app bot is configured (DODD_COUNCIL_APP_BOT_ID), so no council status is trusted' };
  if (!status) return { ok: false, reason: 'has no dodd/council status' };
  if (status.state !== 'success') return { ok: false, reason: `council is ${status.state}` };
  if (!status.creatorId) return { ok: false, reason: 'its dodd/council status has no known creator' };
  if (String(status.creator ?? '').toLowerCase() === BOT_POSTER) return { ok: false, reason: `its dodd/council status was posted by ${BOT_POSTER}` };
  if (!posters.has(String(status.creatorId))) return { ok: false, reason: `its dodd/council status was posted by ${status.creator ?? 'user'} (id ${status.creatorId}), who is not the council app (${[...posters].join(', ')})` };
  const b = parseBinding(status.description);
  if (!b) return { ok: false, reason: 'its dodd/council status is not bound to a PR and base (no "pr=<n> base=stage@<sha>")' };
  if (b.pr !== Number(pr)) return { ok: false, reason: `its dodd/council status was given to PR #${b.pr}, not #${pr}` };
  if (b.branch !== INTEGRATION_BRANCH) return { ok: false, reason: `its dodd/council status was given against ${b.branch}, not ${INTEGRATION_BRANCH}` };
  const small = status.description === smallChangeText(b.pr, b.baseSha);
  if (!small && !/^PASS\b/.test(status.description)) return { ok: false, reason: 'its dodd/council status is neither a PASS nor the text for a small change' };
  return { ok: true, reason: '', binding: b, small };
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
