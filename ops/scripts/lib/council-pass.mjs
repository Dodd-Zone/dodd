// What a council PASS on a PR head requires besides the verdict (P-004, design note section 3):
// the tier the PR deserves is computed here, from code that is not the PR's, and the evidence pack of the
// exact head must check out. Both run as child processes of the trusted checkout that runs council-status
// (the installed core or the lead's stage checkout, never the PR's), with no shell.
//   - computeTier: `review-tier --pr` classifies the files of the PR with this checkout's classifier and
//     the path map committed at the PR's BASE commit (read through the API), so a PR cannot edit its way to a lower tier.
//   - evidenceCheck: `evidence check --pr <url>`: pack head == PR head == CI head, CI green, every criterion covered.
//   - prTextProblem: the check pr-text succeeded on the exact head. No ruleset asks for it, and a check that never ran is not a red one.
//   - scanPullRequest (lib/council-scan.mjs): the content of the exact head, checked as data against this machine's private word list, is clean.
//   - lintHeadWorkflow (lib/ci-attest.mjs): when the PR changes ci.yml, the head's file must pass the BASE's workflow lint.
// A failure of any (including a tool that cannot run or prints something unreadable) refuses the PASS.
// attestPr is the reporter's side: when the base classifier selects every group, every heavy job of the head's run must have succeeded.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CI_FILE, attestHeavyJobs, lintHeadWorkflow } from './ci-attest.mjs';
import { scanPullRequest, scanRefusal } from './council-scan.mjs';
import { ghApi } from './council.mjs';
import { waitAtMost } from './gh.mjs';
import { REVIEW_WORD } from './review-gate.mjs';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_ROOT = path.resolve(SCRIPTS, '..', '..');

export const TIER_RANK = { T3: 0, T2: 1, T1: 2 };
/** True when tier <a> is lighter than tier <b> (both T1|T2|T3). */
export const lighter = (a, b) => TIER_RANK[a] < TIER_RANK[b];
const SHA = /^[0-9a-f]{40}$/;
const firstLine = (s) => String(s ?? '').trim().split('\n').find((l) => l.trim()) ?? '';

function child(script, args, env, cwd, timeout = 300_000) {
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { cwd, env, encoding: 'utf8', timeout: waitAtMost(timeout), maxBuffer: 1 << 26, windowsHide: true });
  if (r.error) throw new Error(`${script} could not run (${r.error.code ?? r.error.message})`);
  return r;
}

/** { tier, review, headSha, ci, files } of PR <pr>: the installed classifier over the base commit's map. With levelOnly nothing is read for `review` and it is missing. Throws when it cannot be had. */
export function computeTier(repo, pr, env = process.env, { levelOnly = false, timeoutMs } = {}) {
  const r = child('review-tier.mjs', ['--pr', String(pr), '--repo', repo, ...(levelOnly ? ['--level-only'] : [])], env, CORE_ROOT, timeoutMs);
  if (r.status !== 0) {
    const why = firstLine(r.stderr) || `review-tier exit ${r.status}`;
    // a base map this code cannot use (unknown schema, not a regular file, not JSON) will not heal by retrying: the caller fails, not retries
    throw Object.assign(new Error(`cannot compute the review tier of PR #${pr}: ${why}`), { permanent: /the base path map cannot be used/.test(why) });
  }
  let j;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    throw new Error(`cannot compute the review tier of PR #${pr}: unreadable review-tier output`);
  }
  if (!Object.hasOwn(TIER_RANK, j?.tier) || !SHA.test(j.source?.headSha ?? '')) throw new Error(`cannot compute the review tier of PR #${pr}: unreadable review-tier output`);
  if (!SHA.test(j.source?.baseSha ?? '')) throw new Error(`cannot compute the review tier of PR #${pr}: unreadable review-tier output`);
  if (!levelOnly && !Object.hasOwn(REVIEW_WORD, j.review?.needed)) throw new Error(`cannot compute the review tier of PR #${pr}: review-tier names no review`);
  return { tier: j.tier, review: j.review?.needed, reasons: j.review?.reasons, headSha: j.source.headSha, baseSha: j.source.baseSha, ci: j.ci, files: Array.isArray(j.files) ? j.files : [] };
}
/** The level and the CI groups alone: all that the merge queue and a carried PASS need. */
export const computeLevel = (repo, pr, env) => computeTier(repo, pr, env, { levelOnly: true });

/**
 * True when <sha> is in the history of the checkout this runs from. council-status must run from trusted code (the installed core or
 * the lead's stage checkout), never from a checkout that contains the PR's head: git exit 0 = an ancestor, 1 = not, 128 = the commit
 * is unknown here (or no repository: an installed core), which is not the PR's code.
 */
export function runsFromHead(sha, root = CORE_ROOT) {
  const r = spawnSync('git', ['-c', 'safe.directory=*', 'merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (r.error) return true; // git cannot run: fail closed
  return r.status === 0 || (r.status !== 1 && r.status !== 128);
}

/** { ok, tier, why } of `evidence check --pr` for PR <pr>; ok only when it printed PASS and exited 0. */
export function evidenceCheck(repo, pr, env = process.env) {
  // evidence.mjs reads GitHub through EVIDENCE_GH_JS (its test hook); a fake gh given to the other scripts is given to it too.
  const evEnv = env.DODD_GH_BIN && !env.EVIDENCE_GH_JS ? { ...env, EVIDENCE_GH_JS: env.DODD_GH_BIN } : env;
  const r = child('evidence.mjs', ['check', '--pr', `https://github.com/${repo}/pull/${pr}`], evEnv, CORE_ROOT);
  const out = String(r.stdout ?? '');
  const m = /^evidence check: PASS \(.*?tier (T[123]),/m.exec(out);
  if (r.status === 0 && m) return { ok: true, tier: m[1], why: '' };
  const why = out.split('\n').find((l) => l.startsWith('FAIL ')) ?? firstLine(r.stderr) ?? firstLine(out);
  return { ok: false, tier: null, why: why || `evidence check exit ${r.status}` };
}

const ACTIONS_APP = 15368;
/** Why the check pr-text (the text of the pull request and its changelog entry) does not allow a PASS on <sha>, or null. The newest run counts. Throws when it cannot be read. */
export function prTextProblem(repo, sha, env = process.env) {
  const r = ghApi(`repos/${repo}/commits/${sha}/check-runs?check_name=pr-text&per_page=100`, { env });
  if (!Array.isArray(r?.check_runs) || !Number.isInteger(r.total_count) || r.check_runs.length < r.total_count) throw new Error('unreadable list of check runs');
  const last = r.check_runs.filter((c) => c?.name === 'pr-text' && c.app?.id === ACTIONS_APP).reduce((a, b) => (a && a.id > b.id ? a : b), null);
  if (!last) return 'the check pr-text never ran there';
  return last.conclusion === 'success' ? null : `the check pr-text is ${last.conclusion ?? last.status}`;
}

/**
 * The reporter's attestation for PR <number> at <head> (given the base commit its council PASS was bound to): { ok, why }. When the base
 * classifier selects every group for the PR, every heavy job of the head's run must have concluded success (Actions API). Throws when
 * a lookup fails, so the caller can retry. <pull>: the pull request as it was just read, for a tierOf that remembers (council-round.mjs).
 */
export function attestPr({ repo, number, head, baseSha, env = process.env, pull, tierOf = computeLevel, attest = attestHeavyJobs }) {
  const computed = tierOf(repo, number, env, pull);
  if (computed.headSha !== head) return { ok: false, why: `the classifier read ${computed.headSha.slice(0, 7)}, not the head ${head.slice(0, 7)}` };
  return attest({ repo, number, headSha: head, baseSha, ci: computed.ci, env });
}

/**
 * How many reviewers a --scores text names, one score from 0 to 10 for each: "9/8", "9, 8" or "9 and 8". Null for anything else, and for
 * a score written with "/10" ("9/10", "10/10"), which can be read as one score out of ten: write "9, 10".
 */
export function scoreCount(text) {
  const parts = String(text ?? '').trim().split(/\s*(?:\/|,|\band\b)\s*/);
  if (!parts.every((p) => /^(?:10|\d(?:\.\d)?)$/.test(p)) || /\/\s*10\b/.test(String(text))) return null;
  return parts.length;
}

/**
 * The preconditions of a PASS on <sha> of PR <pr>, given what the PR API said when the verdict was asked for
 * (`before`: { head, baseSha }) and a way to read it again (`reread`). Returns { tier, review } (computed) or throws
 * Error('refused: ...'): the --tier is lighter than the computed tier, a full review has fewer than two scores, the evidence check fails, the pack's tier is
 * lighter than the computed one, the content check has no clean result, or the PR moved (head or base) between the first read and the last.
 */
export function passPreconditions({ repo, pr, sha, declared, scores, before, reread, env = process.env }) {
  const refuse = (m) => new Error(`refused: ${m}`);
  if (runsFromHead(sha)) throw refuse(`this checkout contains the PR's head ${sha.slice(0, 7)}: run council-status from trusted code (the installed core or the lead's stage checkout), not from the PR's branch`);
  let computed;
  try {
    computed = computeTier(repo, pr, env);
  } catch (e) {
    throw refuse(`${e.message}, so no PASS is recorded`);
  }
  if (computed.baseSha !== before.baseSha) throw refuse(`the tier was computed on base ${computed.baseSha.slice(0, 7)}, not on ${String(before.baseSha).slice(0, 7)}: the base moved; review again`);
  if (computed.headSha !== sha) throw refuse(`the tier was computed on ${computed.headSha.slice(0, 7)}, not on --sha ${sha.slice(0, 7)}: the head moved; review the new head first`);
  if (declared && lighter(declared, computed.tier)) throw refuse(`--tier ${declared} is lighter than the computed tier ${computed.tier} (review-tier from the base map). A PASS needs at least ${computed.tier}`);
  // A verdict given as T1 is a full review too, whatever was computed: a later T1 may rely on it (council-carry.mjs).
  const review = declared === 'T1' ? 'full' : computed.review;
  if (review === 'full' && !(scoreCount(scores) >= 2)) throw refuse(`a full review needs two reviewers (${declared === 'T1' ? '--tier T1' : computed.reasons[0]}): give both scores, for example --scores "9, 8" (or "10, 10": a score written with "/10" can be read as one)`);
  // A PR that changes ci.yml defines its own gates: its file must pass the base's lint (the lint and the map are not the PR's).
  if (computed.files.some((f) => f.path === CI_FILE || f.from === CI_FILE)) {
    let problems;
    try {
      problems = lintHeadWorkflow({ repo, headSha: sha, baseSha: before.baseSha, env });
    } catch (e) {
      throw refuse(`cannot lint the head's ${CI_FILE} with the base's lint (${e.message}), so no PASS is recorded`);
    }
    if (problems.length) throw refuse(`the head's ${CI_FILE} fails the base's workflow lint (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? `; +${problems.length - 3} more` : ''})`);
  }
  const ev = evidenceCheck(repo, pr, env);
  if (!ev.ok) throw refuse(`evidence check --pr ${pr} does not pass on ${sha.slice(0, 7)} (${ev.why})`);
  let text;
  try {
    text = prTextProblem(repo, sha, env);
  } catch (e) {
    throw refuse(`cannot read the check pr-text of ${sha.slice(0, 7)} (${e.message}), so no PASS is recorded`);
  }
  if (text) throw refuse(`${text} (${sha.slice(0, 7)}): edit the text of the pull request to start it`);
  if (lighter(ev.tier, computed.tier)) throw refuse(`the evidence pack says ${ev.tier}, which is lighter than the computed tier ${computed.tier}; rebuild the pack with --tier ${computed.tier}`);
  const unclean = scanRefusal(scanPullRequest({ repo, pr, head: sha, env }), { head: sha, baseSha: before.baseSha });
  if (unclean) throw refuse(unclean);
  // The checks read the PR themselves: the head and base must still be the ones this verdict was given on, read again right before the post.
  const now = reread();
  if (now.head !== sha || now.baseSha !== before.baseSha) throw refuse(`PR #${pr} moved while it was checked (head ${String(now.head).slice(0, 7)}, expected ${sha.slice(0, 7)}); review the new head first`);
  return { tier: computed.tier, review };
}
