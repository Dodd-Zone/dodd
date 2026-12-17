#!/usr/bin/env node
// The `council-gate` job of ci.yml (merge_group runs only): the merge queue asks
// GitHub for the required `dodd/council` status on the merge-group commit, and a
// group commit is made by GitHub, so nobody could have posted it. This script
// posts it: success only when every PR in the group still has `dodd/council` =
// success on its CURRENT head (docs/shipping.md, "Landing: merge queue").
//
//   node ops/scripts/council-gate.mjs --repo <owner/name> --base <sha> --head <sha> [--dry-run]
//   (--base/--head: github.event.merge_group.base_sha / head_sha; GH_TOKEN in env,
//    statuses: write, pull-requests: read)
//
// The PRs of a group are the "Merge pull request #<n> from ..." commits GitHub
// makes (merge method MERGE) between base and head. A group with no such commit,
// or a PR that is not open at the head the council passed, fails: unknown is not a pass.
// Exit 0 success posted, 1 failure posted (or a lookup failed), 2 usage.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';
import { REPO_RE, SHA_RE, councilStatusOf, postCouncilStatus, prNow } from './lib/council.mjs';

const USAGE = 'usage: council-gate.mjs --repo <owner/name> --base <sha> --head <sha> [--dry-run]';

/** PR numbers named by "Merge pull request #<n> from ..." subjects, in order, no repeats. */
export function prNumbersFromSubjects(subjects) {
  const seen = new Set();
  for (const s of subjects) {
    const m = /^Merge pull request #(\d+) from /.exec(s);
    if (m) seen.add(Number(m[1]));
  }
  return [...seen];
}

/** First lines of the commit messages between base and head (paged, so any group size). */
export function groupSubjects(repo, base, head, env) {
  const r = runGh(['api', '--paginate', `repos/${repo}/compare/${base}...${head}?per_page=100`, '--jq', '.commits[].commit.message | split("\n")[0]'], { env, timeoutMs: 60_000 });
  if (r.status !== 0) throw new Error(`cannot list the group's commits: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** Judge every PR of the group. Returns { ok, prs: [{ number, head, council, problem }], summary }. */
export function judgeGroup({ repo, base, head, env, subjects = groupSubjects(repo, base, head, env), pr = prNow, council = councilStatusOf }) {
  const numbers = prNumbersFromSubjects(subjects);
  const prs = numbers.map((number) => {
    try {
      const p = pr(repo, number, env);
      const c = p.head ? council(repo, p.head, env) : null;
      let problem = null;
      if (p.state !== 'open') problem = `is ${p.state}, not open`;
      else if (!c) problem = `has no dodd/council status on its head ${p.head.slice(0, 7)}`;
      else if (c.state !== 'success') problem = `council is ${c.state} on its head ${p.head.slice(0, 7)}`;
      return { number, head: p.head, council: c?.state ?? null, problem };
    } catch (e) {
      return { number, head: null, council: null, problem: `lookup failed (${e.message})` };
    }
  });
  const bad = prs.filter((p) => p.problem);
  const ok = prs.length > 0 && bad.length === 0;
  const summary = !prs.length
    ? 'no pull request found in the merge group'
    : ok ? `council PASS on ${prs.map((p) => `#${p.number}`).join(', ')}` : `not passed: ${bad.map((p) => `#${p.number} ${p.problem}`).join('; ')}`;
  return { ok, prs, summary };
}

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  const o = { repo: null, base: null, head: null, dryRun: argv.includes('--dry-run') };
  for (let i = 0; i < argv.length; i++) {
    if (['--repo', '--base', '--head'].includes(argv[i])) o[argv[i].slice(2)] = argv[++i];
    else if (argv[i] !== '--dry-run') {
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
    verdict = { ok: false, prs: [], summary: e.message };
  }
  console.log(`council-gate: ${verdict.ok ? 'success' : 'failure'}: ${verdict.summary}`);
  if (!o.dryRun) {
    try {
      postCouncilStatus(o.repo, o.head, verdict.ok ? 'success' : 'failure', `merge group: ${verdict.summary}`, { env: process.env });
      console.log(`council-gate: posted ${verdict.ok ? 'success' : 'failure'} on ${o.head.slice(0, 7)}`);
    } catch (e) {
      console.error(`council-gate: ${e.message}`);
      process.exit(1);
    }
  }
  process.exit(verdict.ok ? 0 : 1);
}
