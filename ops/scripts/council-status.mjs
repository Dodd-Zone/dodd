#!/usr/bin/env node
// Record the council verdict on a PR's exact head as the `dodd/council` commit
// status (P-dodd-002; docs/shipping.md, "Landing: merge queue"). PASS -> success,
// FIX -> failure, HOLD -> pending. The merge queue's required check reads it, so
// a PR merges only when the council passed the commit it is going to merge.
//
//   node ops/scripts/council-status.mjs --repo <owner/name> --pr <n> --sha <40-hex> \
//        --state PASS|FIX|HOLD [--tier T1|T2|T3] [--scores "9/9/8"] [--round <n>] [--url <link>]
//
// Refuses (exit 1, nothing posted) when the PR is not open, --sha is not the PR's current
// head, or a PASS is asked for a PR that does not target `stage` (a stacked PR is reviewed
// against its lower layer: it gets its PASS after retargeting, on the commit that will land).
// A PASS also needs the tier and the evidence (lib/council-pass.mjs, design note section 3): the tier is computed here with
// review-tier --pr (this checkout's classifier over the map committed at the PR's BASE commit, never the head's) and is put in the
// description with the review the change needs ("full review", "one review"); a --tier below it is refused, and so is a full review with
// fewer than two scores; `evidence check --pr <n>` must pass on the exact head and its pack's tier must not be
// below the computed one; the content of that head must be clean in the content check (council-scan.mjs); the PR's head and base are read again right before the post. FIX and HOLD need none of it.
// The description ends with the binding "pr=<n> base=stage@<base sha>": the PR, the branch and
// the base commit the verdict was given against. The gates count a PASS only for that PR into
// stage (docs/shipping.md, "Council verdict as a commit status").
// The status is posted with the installation token of the council GitHub App (lib/council.mjs,
// "The council app": DODD_COUNCIL_APP_ID, _BOT_ID, _BOT and _TOKEN_CMD, no defaults): a status-only app
// that no authoring agent holds. The ruleset pins `dodd/council` to it, so a status from anyone else (a
// user, a PR's own workflow, an author's own app) never satisfies it. Without the app configured nothing
// is posted. The creator of the posted status is read back and must be the app's bot id.
// Exit 2 on a usage error, 3 when the status was posted but reading it back failed.
// Prints the combined status afterwards.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { passPreconditions } from './lib/council-pass.mjs';
import { REVIEW_WORD } from './lib/review-gate.mjs';
import { INTEGRATION_BRANCH, REPO_RE, SHA_RE, WORD, appEnv, bindingSuffix, councilConfig, councilStatusOf, ghApi, normalizeState, postCouncilStatus, prNow, requireCouncilApp, verifyBot } from './lib/council.mjs';

const USAGE = 'usage: council-status.mjs --repo <owner/name> --pr <n> --sha <40-hex> --state PASS|FIX|HOLD [--tier T1|T2|T3] [--scores <text>] [--round <n>] [--url <link>]';

export function parseArgs(argv) {
  const o = { repo: null, pr: null, sha: null, state: null, tier: null, scores: null, round: null, url: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const key = a.replace(/^--/, '');
    if (!a.startsWith('--') || !(key in o)) throw new Error(`unknown argument ${a}`);
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
    o[key] = v;
  }
  for (const k of ['repo', 'pr', 'sha', 'state']) if (!o[k]) throw new Error(`--${k} is required`);
  if (!REPO_RE.test(o.repo)) throw new Error('--repo must be <owner>/<name>');
  if (!/^[1-9]\d*$/.test(o.pr)) throw new Error('--pr must be a pull request number');
  if (!SHA_RE.test(o.sha)) throw new Error('--sha must be the full 40-character commit SHA');
  if (!normalizeState(o.state)) throw new Error('--state must be PASS, FIX or HOLD');
  if (o.tier && !/^T[123]$/.test(o.tier)) throw new Error('--tier must be T1, T2 or T3');
  if (o.round && !/^[1-9]\d*$/.test(o.round)) throw new Error('--round must be a number');
  return o;
}

/** Post the status; returns { state, description, combined }. Throws Error('refused: ...') on a stale sha. */
export function recordCouncil(o, env = process.env) {
  let cfg;
  let postEnv;
  try {
    cfg = requireCouncilApp(councilConfig(env));
    postEnv = appEnv(env, cfg);
    verifyBot(cfg, postEnv);
  } catch (e) {
    throw new Error(`refused: the council app is not usable, so nothing is posted (${e.message})`);
  }
  const pr = prNow(o.repo, o.pr, env);
  if (pr.state !== 'open') throw new Error(`refused: PR #${o.pr} is ${pr.state}, not open`);
  if (pr.head !== o.sha) throw new Error(`refused: --sha ${o.sha.slice(0, 7)} is not the current head of PR #${o.pr} (${String(pr.head).slice(0, 7)}); review the new head first`);
  const state = normalizeState(o.state);
  if (state === 'success' && pr.base !== INTEGRATION_BRANCH) {
    throw new Error(`refused: PR #${o.pr} targets ${pr.base}, not ${INTEGRATION_BRANCH}. A PASS recorded now would approve this commit before it is retargeted (a stacked PR was reviewed against its lower layer). Retarget it to ${INTEGRATION_BRANCH}, then record the PASS on the head that will land`);
  }
  if (!SHA_RE.test(String(pr.baseSha ?? ''))) throw new Error(`refused: cannot read the base commit of PR #${o.pr}`);
  // The binding ends the description, so the cap never cuts it.
  let tier = o.tier;
  let review = null;
  if (state === 'success') {
    const computed = passPreconditions({ repo: o.repo, pr: o.pr, sha: o.sha, declared: o.tier, scores: o.scores, before: pr, reread: () => prNow(o.repo, o.pr, env), env });
    tier = o.tier && o.tier !== computed.tier ? `${o.tier} (computed ${computed.tier})` : computed.tier;
    review = REVIEW_WORD[computed.review];
  }
  const tail = bindingSuffix(o.pr, pr.base, pr.baseSha);
  const lead = [WORD[state], tier, review, o.scores && `scores ${o.scores}`, o.round && `round ${o.round}`].filter(Boolean).join(' ');
  const description = lead.slice(0, 140 - tail.length) + tail;
  postCouncilStatus(o.repo, o.sha, state, description, { env: postEnv, url: o.url });
  let combined;
  try {
    const mine = councilStatusOf(o.repo, o.sha, env);
    if (!mine || mine.creatorId !== cfg.botId) throw new Error(`the newest dodd/council status is not the council app's (creator ${mine?.creator ?? 'none'})`);
    combined = ghApi(`repos/${o.repo}/commits/${o.sha}/status`, { env });
  } catch (e) {
    throw Object.assign(new Error(`posted ${state} on ${o.sha.slice(0, 7)} (${description}), but reading the combined status back failed: ${e.message}`), { readback: true });
  }
  return { state, description, combined };
}

if (isMainModule(import.meta.url)) {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`council-status: ${e.message}\n${USAGE}`);
    process.exit(2);
  }
  try {
    const r = recordCouncil(o);
    console.log(`council-status: posted ${r.state} on ${o.sha.slice(0, 7)} (PR #${o.pr}): ${r.description}`);
    console.log(`combined status of ${o.sha.slice(0, 7)}: ${r.combined.state}`);
    for (const s of r.combined.statuses ?? []) console.log(`  ${s.context}: ${s.state}${s.description ? ` (${s.description})` : ''}`);
  } catch (e) {
    console.error(`council-status: ${e.message}`);
    process.exit(e.readback ? 3 : 1);
  }
}
