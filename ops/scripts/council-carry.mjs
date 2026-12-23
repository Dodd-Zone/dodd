// Carry a council PASS over a clean merge of `stage` (docs/shipping.md, "A PASS survives a clean merge of stage"). A pull request that
// was approved and then only got `stage` merged into it lands as the council approved it. council-queue-reporter.mjs calls carryOnce
// after it judged the merge queue.
//
// The new head gets the PASS only when all of this holds; anything else, and any lookup that fails, posts nothing and says why:
//   - the pull request is open, targets `stage` and its head carries no dodd/council status at all (a FIX or HOLD stays);
//   - the head is a commit with exactly two parents, and the first one carries a trusted PASS for this pull request (trustedCouncilPass);
//   - the second parent is a commit refs/heads/stage itself pointed at: it is on the first-parent chain of the tip. The rest of the
//     history does not count: it holds the unfinished states of every merged branch, which nobody approved;
//   - the head's tree is exactly what `git merge-tree --write-tree` gives for the two parents, with no conflict: an edit slipped
//     into the merge commit, or a conflict solved by hand, gives another tree;
//   - merged into the tip of `stage`, the head gives the same tree as the approved commit does: with several merge bases, git can bring
//     back an old line that both of them had left behind;
//   - the pull request does not change ci.yml (council-status lints that file against the base; here nothing does);
//   - the tier computed now is not heavier than the tier that was reviewed;
//   - head, base and the old PASS are unchanged when they are read again right before the post.
// All of it runs in the installed core. Nothing of the pull request is checked out or run: its commits are only fetched, as objects,
// into a bare repository under the workspace's .dodd/cache, and git reads no system, user or repository-provided configuration.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { digest, readRound } from './council-round.mjs';
import { CI_FILE } from './lib/ci-attest.mjs';
import { computeLevel, lighter } from './lib/council-pass.mjs';
import { COUNCIL_CONTEXT, INTEGRATION_BRANCH, SHA_RE, bindingSuffix, councilStatusOf, ghApi, postCouncilStatus, postedStatusOf, prNow, trustedCouncilPass } from './lib/council.mjs';
import { waitAtMost } from './lib/gh.mjs';

/** No new proof starts this long after the first one: the reporter's job ends after two minutes, and the queue comes first. */
export const PROOF_WINDOW_MS = 40_000;
/** How long the fetch of a proof may take. None is started with less time than that: one that is cut off deletes the local copy. */
export const FETCH_MS = 40_000;

/** The open pull requests into `stage` whose head is a two-parent commit (readRound). Throws when gh fails. */
export const mergedHeads = (repo, env) => readRound(repo, env, { queue: false }).pulls;

/** Does <sha> carry no dodd/council status at all? Throws when GitHub's page is full: an older FIX could be on the next one. */
export function noVerdict(repo, sha, env) {
  const list = ghApi(`repos/${repo}/commits/${sha}/statuses?per_page=100`, { env });
  if (!Array.isArray(list)) throw new Error('unreadable list of statuses');
  if (list.some((s) => s.context === COUNCIL_CONTEXT)) return false;
  if (list.length >= 100) throw new Error('the head has too many statuses to know whether the council judged it');
  return true;
}

/** The tier a PASS was given for, from its description ("PASS T1 ..."; "T1 (computed T2)" was reviewed as T1). Null when it names none. */
export const reviewedTier = (description) => /^PASS (T[123])\b/.exec(String(description ?? ''))?.[1] ?? null;
/** The review a PASS stands for, as council-status.mjs writes it behind the tier. Null in a PASS from before it did. */
const reviewWord = (description) => /^PASS T[123](?: \(computed T[123]\))? (full review|one review)\b/.exec(description)?.[1] ?? null;

const NO_CONFIG = '/dev/null'; // git for Windows knows this name; it refuses os.devNull
function git(dir, args, { timeoutMs = 30_000 } = {}) {
  const env = { ...process.env };
  // Nothing from the caller's git setup: no GIT_DIR, no injected or user config, no credentials, no prompt.
  for (const k of Object.keys(env)) if (/^(GIT_|SSH_ASKPASS$|GH_TOKEN$|GITHUB_TOKEN$)/i.test(k)) delete env[k];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NO_CONFIG, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https:file', GIT_ATTR_NOSYSTEM: '1', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' });
  const r = spawnSync('git', ['--git-dir', dir, '-c', 'fetch.fsckObjects=true', '-c', 'gc.auto=0', '-c', `core.attributesFile=${NO_CONFIG}`, ...args], { env, encoding: 'utf8', timeout: waitAtMost(timeoutMs), maxBuffer: 1 << 26, windowsHide: true });
  if (r.error) throw new Error(`git ${args[0]} could not run (${r.error.code ?? r.error.message})`);
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim().split('\n')[0] ?? '' };
}
const must = (dir, args, opts) => {
  const r = git(dir, args, opts);
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.err || `exit ${r.status}`}`);
  return r.out;
};

/** The tree of merging <b> into <a>, or null when they conflict. */
function mergedTree(dir, a, b) {
  const r = git(dir, ['merge-tree', '--write-tree', '--no-messages', a, b]);
  if (r.status === 1) return null;
  if (r.status !== 0 || !SHA_RE.test(r.out)) throw new Error(`git merge-tree failed: ${r.err || `exit ${r.status}`} (it needs git 2.38 or newer)`);
  return r.out;
}

/**
 * Is <head> exactly the clean merge of a commit `stage` pointed at into its first parent <reviewed>? Returns { ok, why }. Reads the commits
 * from <url> into the bare repository <dir> (made when missing; removed when a fetch fails, since a damaged copy would fail for ever).
 * Throws when git or the fetch fails: nothing is known then.
 */
export function cleanStageMerge({ dir, url, head, reviewed }) {
  for (const s of [head, reviewed]) if (!SHA_RE.test(s ?? '')) throw new Error('a full commit SHA is needed');
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true });
    must(dir, ['init', '--quiet', '--bare', '--template=']);
  }
  const STAGE = 'refs/carry/stage';
  try {
    must(dir, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', url, `+refs/heads/${INTEGRATION_BRANCH}:${STAGE}`, `+${head}:refs/carry/head`], { timeoutMs: FETCH_MS });
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    throw e;
  }
  const parents = must(dir, ['rev-list', '--no-walk', '--parents', head]).split(' ').slice(1);
  if (parents.length !== 2) return { ok: false, why: `the head has ${parents.length} parent(s), not two` };
  if (parents[0] !== reviewed) return { ok: false, why: `the head's first parent is ${parents[0].slice(0, 7)}, not the approved ${reviewed.slice(0, 7)}` };
  if (!must(dir, ['rev-list', '--first-parent', STAGE]).split('\n').includes(parents[1])) return { ok: false, why: `it merges ${parents[1].slice(0, 7)}, which ${INTEGRATION_BRANCH} never pointed at` };
  const merged = mergedTree(dir, parents[0], parents[1]);
  if (!merged) return { ok: false, why: `${INTEGRATION_BRANCH} does not merge into the approved commit without a conflict` };
  const tree = must(dir, ['rev-parse', '--verify', `${head}^{tree}`]);
  if (tree !== merged) return { ok: false, why: `the merge commit holds more than the clean merge of ${INTEGRATION_BRANCH}` };
  const approvedLands = mergedTree(dir, STAGE, reviewed);
  if (!approvedLands || mergedTree(dir, STAGE, head) !== approvedLands) return { ok: false, why: `it would not land in ${INTEGRATION_BRANCH} as the approved commit does` };
  return { ok: true, why: '' };
}

/**
 * One pass over the open pull requests. Returns [{ number, head, from, outcome, reason }], one per head that could carry a PASS:
 * carried | would-carry (dry run) | refused (a review is needed) | retry (a lookup failed; the next run tries again). A head that has a
 * status, or whose first parent has no PASS, is an ordinary pull request and gives no row. Throws only when the listing fails.
 * <pulls> and <tip> come from the one question of the run (readRound, asked here when they are not given). A head that has a status, or whose
 * first parent has no PASS, is passed over by that answer alone. With <memory>, so is a head that was refused before while nothing it was
 * refused for has changed: the head, its first parent and the approval there, the base commit, the tip of `stage` (every landing asks
 * again: the proof compares with it) and this code. What is posted is always read and proved again first.
 */
export function carryOnce({ repo, env, cfg, posters, dir, dryRun = false, pulls = null, tip = null, memory = null, url = `https://github.com/${repo}.git`, tierOf = computeLevel, prove = cleanStageMerge, now: clock = Date.now, pause }) {
  const rows = [];
  const time = { ms: 7_000 };
  const until = clock() + PROOF_WINDOW_MS;
  if (!pulls) ({ pulls, tip } = readRound(repo, env, { queue: false }));
  for (const { number, head, parents: [reviewed], baseSha, council, approval } of pulls) {
    const listed = trustedCouncilPass(approval, posters, number);
    if (council || !listed.ok || listed.small) continue;
    const key = digest([head, reviewed, approval, baseSha, tip]);
    const known = memory?.recall('refused', number, key);
    if (known) {
      rows.push({ number, head, from: reviewed, outcome: 'refused', reason: known });
      continue;
    }
    let row = null;
    let settled = false; // refused for what is in <key>, and not because something moved meanwhile
    try {
      if (!noVerdict(repo, head, env)) continue;
      const passOf = () => {
        const status = councilStatusOf(repo, reviewed, env);
        return { status, ...trustedCouncilPass(status, posters, number) };
      };
      const old = passOf();
      if (!old.ok || old.small) continue; // a small change is asked about again as a whole (council-small.mjs)
      row = { number, head, from: reviewed, outcome: 'refused', reason: null };
      rows.push(row);
      if (clock() > until) {
        Object.assign(row, { outcome: 'retry', reason: 'no time left in this run' });
        continue;
      }
      const before = prNow(repo, number, env);
      if (before.state !== 'open' || before.base !== INTEGRATION_BRANCH || before.head !== head || !SHA_RE.test(before.baseSha ?? '')) {
        row.reason = 'the pull request changed while it was read';
        continue;
      }
      settled = tip !== null && before.baseSha === baseSha && old.status.description === approval.description;
      if (waitAtMost(FETCH_MS) < FETCH_MS) throw new Error('no time left in this run');
      const proof = prove({ dir, url, head, reviewed });
      if (!proof.ok) {
        row.reason = proof.why;
        continue;
      }
      const tier = reviewedTier(old.status.description);
      const now = tierOf(repo, number, env, before);
      if (now.headSha !== head || now.baseSha !== before.baseSha) {
        settled = false;
        row.reason = 'the pull request changed while its tier was computed';
      } else if (!tier) row.reason = 'the PASS names no tier';
      else if (lighter(tier, now.tier)) row.reason = `it was reviewed as ${tier}, but is ${now.tier} now`;
      else if (now.files.some((f) => f.path === CI_FILE || f.from === CI_FILE)) row.reason = `it changes ${CI_FILE}`;
      if (row.reason) continue;
      // The last look: a push, a retarget or a FIX that came meanwhile wins.
      const last = prNow(repo, number, env);
      const again = passOf();
      if (last.state !== 'open' || last.head !== head || last.base !== before.base || last.baseSha !== before.baseSha || !again.ok || again.status.description !== old.status.description || !noVerdict(repo, head, env)) {
        settled = false;
        row.reason = 'the pull request or its approval changed right before the post';
        continue;
      }
      if (dryRun) {
        row.outcome = 'would-carry';
        continue;
      }
      const tail = bindingSuffix(number, last.base, last.baseSha);
      postCouncilStatus(repo, head, 'success', `${['PASS', tier, reviewWord(old.status.description), 'carried from', reviewed.slice(0, 7)].filter(Boolean).join(' ')}${tail}`, { env, url: old.status.target_url });
      const mine = postedStatusOf(repo, head, env, { time, pause });
      if (!mine) throw new Error('GitHub does not show the posted status yet');
      if (mine.creatorId !== cfg.botId) throw new Error('the posted status is not the council app\'s');
      row.outcome = 'carried';
    } catch (e) {
      if (!row) rows.push(row = { number, head, from: reviewed, outcome: 'retry', reason: null });
      Object.assign(row, { outcome: 'retry', reason: String(e?.message ?? e).split('\n')[0] });
    } finally {
      if (settled && row?.outcome === 'refused' && row.reason) memory?.keep('refused', number, key, row.reason);
    }
  }
  return rows;
}
