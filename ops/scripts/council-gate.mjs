#!/usr/bin/env node
// Judge a merge-queue group against the council: the pure part of the out-of-band reporter
// (council-queue-reporter.mjs, which posts the verdict) and a diagnostic CLI that only reads and
// prints. It posts nothing and is not part of ci.yml any more: a job of the group's own ci.yml is
// the PR's to edit, so it cannot be the trust root (docs/shipping.md, "Landing: merge queue").
//
//   node ops/scripts/council-gate.mjs --repo <owner/name> --base <sha> --head <sha>
//   (--base/--head: the merge group's base and head commits; the council app is read from
//    DODD_COUNCIL_APP_BOT_ID, see lib/council.mjs; exit 0 passed, 1 not passed, 2 usage)
//
// The entries of a group are the merge commits on the FIRST-PARENT chain from head to base
// (merge method MERGE: "Merge pull request #<n> from ...", parents = previous tip + the PR head
// at the time). Commits inside a PR's own history (a lower stacked PR merged into its branch,
// a PR number in a message) are on the second-parent side and never read. For each entry:
//   - the PR is open and its CURRENT head equals the entry's second parent (the head the group
//     tested is the head that was reviewed: a push after the PASS fails the group), and
//   - that head has `dodd/council` = success created by the council app's bot (its id; an app that
//     is not configured trusts nobody), and bound to THIS PR into `stage`
//     (its description ends "pr=<n> base=stage@<sha>"): a PASS, or exactly the text of a small change (council-small.mjs), and
//   - the base commit of that verdict is part of the history the entry merged onto (the entry's
//     first parent), so a PASS given against anything else does not count, and
//   - when the base classifier (the installed code over the base commit's map) selects EVERY group for the PR, every heavy job of the
//     head's run concluded `success` in the Actions API (lib/ci-attest.mjs): a PR that edits ci.yml defines its own gates, and a
//     skipped, cancelled or missing heavy job means no PASS.
// A first-parent commit that is not such a merge, a chain that does not reach the base, a group
// with no entry, or any failed lookup fails: unknown is not a pass.
// A failed lookup is reported as `retry`: the reporter posts nothing for it and tries again.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { attestPr } from './lib/council-pass.mjs';
import { runGh } from './lib/gh.mjs';
import { REPO_RE, SHA_RE, baseCovered, councilStatusOf, prNow, trustedCouncilPass, trustedPosters } from './lib/council.mjs';

const USAGE = 'usage: council-gate.mjs --repo <owner/name> --base <sha> --head <sha>';

/** "<sha>\t<parent>[,<parent>]\t<subject>" lines to [{ sha, parents, subject }]. */
export function parseCommitLines(text) {
  return String(text ?? '').split('\n').filter((l) => l.trim()).map((line) => {
    const [sha, parents = '', ...subject] = line.split('\t');
    return { sha, parents: parents.split(',').filter(Boolean), subject: subject.join('\t') };
  });
}

/** The commits between base and head with their parents (paged, so any group size). */
export function groupCommits(repo, base, head, env) {
  const jq = '.commits[] | [.sha, (.parents | map(.sha) | join(",")), (.commit.message | split("\\n")[0])] | @tsv';
  const r = runGh(['api', '--paginate', `repos/${repo}/compare/${base}...${head}?per_page=100`, '--jq', jq], { env, timeoutMs: 60_000 });
  if (r.status !== 0) throw new Error(`cannot list the group's commits: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  return parseCommitLines(r.stdout);
}

/**
 * Walk the first-parent chain head -> base. Returns { entries: [{ sha, number, first, second }] (oldest
 * first), problems }. Only a two-parent "Merge pull request #<n> from ..." commit is an entry.
 */
export function queueEntries(commits, base, head) {
  const byId = new Map(commits.map((c) => [c.sha, c]));
  const entries = [];
  const problems = [];
  const seen = new Set();
  for (let cur = head; cur !== base;) {
    const c = byId.get(cur);
    if (!c || seen.has(cur)) {
      problems.push(`the first-parent chain does not reach the group base (stopped at ${String(cur).slice(0, 7)})`);
      break;
    }
    seen.add(cur);
    const m = /^Merge pull request #(\d+) from /.exec(c.subject);
    if (c.parents.length === 2 && m) entries.push({ sha: c.sha, number: Number(m[1]), first: c.parents[0], second: c.parents[1] });
    else problems.push(`${c.sha.slice(0, 7)} on the group's first-parent chain is not a merge of one pull request ("${c.subject.slice(0, 50)}")`);
    cur = c.parents[0];
  }
  return { entries: entries.reverse(), problems };
}

/** A lookup error that will not go away by retrying: the object is gone or unprocessable (HTTP 404 or 422). */
export const isPermanentError = (e) => /\bHTTP (404|422)\b/.test(String(e?.message ?? e));

/**
 * Judge a group. `expected` (optional): the PR numbers the merge queue lists for this group; the group's own
 * merge commits must name exactly these (a subject says "Merge pull request #n", which nothing signs).
 * Returns { ok, retry, settled, prs: [{ number, head, problem, transient, small, settled, seen }], summary }: ok when every
 * entry passes; retry when a lookup failed (nothing is known: do not post a verdict on it); settled when the same facts give the same
 * verdict again (no lookup failed, and no CI is missing: a rerun can change that), so that the reporter may remember it
 * for exactly what was read (seen: the pull request and its status).
 */
export function judgeGroup({ repo, base, head, env, posters = trustedPosters(env), commits, pr = prNow, council = councilStatusOf, covered = baseCovered, attest = attestPr, expected }) {
  const { entries, problems } = queueEntries(commits ?? groupCommits(repo, base, head, env), base, head);
  if (expected) {
    const want = new Set(expected.map(Number));
    const got = new Set(entries.map((e) => e.number));
    for (const n of got) if (!want.has(n)) problems.push(`the group's commits name PR #${n}, which the merge queue does not list for this group`);
    for (const n of want) if (!got.has(n)) problems.push(`the merge queue lists PR #${n} for this group, but no commit of the group merges it`);
  }
  const prs = entries.map(({ number, first, second }) => {
    let step = 'pr';
    let small = false;
    let settled = true;
    let seen = null;
    try {
      const p = pr(repo, number, env);
      let problem = null;
      if (p.state !== 'open') problem = `is ${p.state}, not open`;
      else if (p.head !== second) problem = `was merged at ${second.slice(0, 7)} but its head is now ${String(p.head).slice(0, 7)} (a push after the council PASS)`;
      else {
        step = 'council';
        seen = { pull: p, council: council(repo, p.head, env) };
        const t = trustedCouncilPass(seen.council, posters, number);
        small = t.small === true;
        step = 'base';
        if (!t.ok) problem = `${t.reason} (head ${p.head.slice(0, 7)})`;
        else if (!covered(repo, t.binding.baseSha, first, env)) problem = `its council PASS was given against ${t.binding.baseSha.slice(0, 7)}, which is not in the history it merged onto (head ${p.head.slice(0, 7)})`;
        else {
          // When the base classifier selects every group (the PR may have edited ci.yml, so its own run could have skipped them), every
          // heavy job of the head's run must have succeeded, read from the Actions API (lib/ci-attest.mjs).
          step = 'attest';
          const a = attest({ repo, number, head: p.head, baseSha: t.binding.baseSha, env, pull: p });
          settled = a.ok;
          if (!a.ok) problem = `heavy jobs are not attested: ${a.why} (head ${p.head.slice(0, 7)})`;
        }
      }
      return { number, head: p.head, problem, transient: false, small, settled, seen };
    } catch (e) {
      return { number, head: null, problem: `lookup failed (${e.message})`, transient: !((isPermanentError(e) || e.permanent === true) && step !== 'council'), settled: false };
    }
  });
  const bad = prs.filter((p) => p.problem);
  const ok = prs.length > 0 && bad.length === 0 && problems.length === 0;
  const names = (list) => list.map((p) => `#${p.number}`).join(', ');
  const small = prs.filter((p) => p.small);
  const summary = ok
    ? `council PASS on ${names(prs)}${small.length ? ` (no review needed: ${names(small)})` : ''}`
    : `not passed: ${[...problems, ...(prs.length ? [] : ['no pull request merge found in the group']), ...bad.map((p) => `#${p.number} ${p.problem}`)].join('; ')}`;
  return { ok, retry: prs.some((p) => p.transient), settled: prs.every((p) => p.settled), prs, summary };
}

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  const o = { repo: null, base: null, head: null };
  for (let i = 0; i < argv.length; i++) {
    if (['--repo', '--base', '--head'].includes(argv[i])) o[argv[i].slice(2)] = argv[++i];
    else {
      console.error(`council-gate: unknown argument ${argv[i]}\n${USAGE}`);
      process.exit(2);
    }
  }
  if (!REPO_RE.test(o.repo ?? '') || !SHA_RE.test(o.base ?? '') || !SHA_RE.test(o.head ?? '')) {
    console.error(`council-gate: --repo, --base and --head (full SHAs) are required\n${USAGE}`);
    process.exit(2);
  }
  let verdict;
  try {
    verdict = judgeGroup({ repo: o.repo, base: o.base, head: o.head, env: process.env });
  } catch (e) {
    verdict = { ok: false, retry: true, prs: [], summary: e.message };
  }
  console.log(`council-gate: ${verdict.ok ? 'pass' : verdict.retry ? 'retry' : 'fail'}: ${verdict.summary}`);
  process.exit(verdict.ok ? 0 : 1);
}
