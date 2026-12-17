#!/usr/bin/env node
// The `council-gate` job of ci.yml (merge_group runs only): the merge queue asks
// GitHub for the required `dodd/council` status on the merge-group commit, and a
// group commit is made by GitHub, so nobody could have posted it. This script
// posts it: success only when every PR the group merged was merged at a head that
// carries a trusted council PASS (docs/shipping.md, "Landing: merge queue").
//
//   node ops/scripts/council-gate.mjs --repo <owner/name> --base <sha> --head <sha> [--dry-run]
//   (--base/--head: github.event.merge_group.base_sha / head_sha; GH_TOKEN in env, statuses: write,
//    pull-requests: read; COUNCIL_STATUS_POSTERS = the repository variable, passed by the workflow)
//
// The entries of a group are the merge commits on the FIRST-PARENT chain from head to base
// (merge method MERGE: "Merge pull request #<n> from ...", parents = previous tip + the PR head
// at the time). Commits inside a PR's own history (a lower stacked PR merged into its branch,
// a PR number in a message) are on the second-parent side and never read. For each entry:
//   - the PR is open and its CURRENT head equals the entry's second parent (the head the group
//     tested is the head that was reviewed: a push after the PASS fails the group), and
//   - that head has `dodd/council` = success created by a user ID in COUNCIL_STATUS_POSTERS (empty
//     or unset trusts nobody) that is not github-actions[bot], and bound to THIS PR into `stage`
//     (its description ends "pr=<n> base=stage@<sha>"), and
//   - the base commit of that verdict is part of the history the entry merged onto (the entry's
//     first parent), so a PASS given against anything else does not count.
// INTERIM: this job runs from the group's own ci.yml, so a PR that edits ci.yml decides what it
// does. It is a diagnostic, not a trust root; the trust root is council-queue-reporter.mjs
// (docs/shipping.md, "Landing: merge queue").
// A first-parent commit that is not such a merge, a chain that does not reach the base, a group
// with no entry, or any failed lookup fails: unknown is not a pass.
// Exit 0 success posted, 1 failure posted (or a lookup failed), 2 usage.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';
import { REPO_RE, SHA_RE, baseCovered, councilStatusOf, parsePosters, postCouncilStatus, prNow, trustedCouncilPass } from './lib/council.mjs';

const USAGE = 'usage: council-gate.mjs --repo <owner/name> --base <sha> --head <sha> [--dry-run]';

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

/** Judge a group. Returns { ok, prs: [{ number, head, problem }], summary }. */
export function judgeGroup({ repo, base, head, env, posters = parsePosters(env?.COUNCIL_STATUS_POSTERS), commits, pr = prNow, council = councilStatusOf, covered = baseCovered }) {
  const { entries, problems } = queueEntries(commits ?? groupCommits(repo, base, head, env), base, head);
  const prs = entries.map(({ number, first, second }) => {
    try {
      const p = pr(repo, number, env);
      let problem = null;
      if (p.state !== 'open') problem = `is ${p.state}, not open`;
      else if (p.head !== second) problem = `was merged at ${second.slice(0, 7)} but its head is now ${String(p.head).slice(0, 7)} (a push after the council PASS)`;
      else {
        const t = trustedCouncilPass(council(repo, p.head, env), posters, number);
        if (!t.ok) problem = `${t.reason} (head ${p.head.slice(0, 7)})`;
        else if (!covered(repo, t.binding.baseSha, first, env)) problem = `its council PASS was given against ${t.binding.baseSha.slice(0, 7)}, which is not in the history it merged onto (head ${p.head.slice(0, 7)})`;
      }
      return { number, head: p.head, problem };
    } catch (e) {
      return { number, head: null, problem: `lookup failed (${e.message})` };
    }
  });
  const bad = prs.filter((p) => p.problem);
  const ok = prs.length > 0 && bad.length === 0 && problems.length === 0;
  const summary = ok
    ? `council PASS on ${prs.map((p) => `#${p.number}`).join(', ')}`
    : `not passed: ${[...problems, ...(prs.length ? [] : ['no pull request merge found in the group']), ...bad.map((p) => `#${p.number} ${p.problem}`)].join('; ')}`;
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
