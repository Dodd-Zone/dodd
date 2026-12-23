#!/usr/bin/env node
// What the review rule means for the changes that landed (docs/shipping.md, "Which review a change needs"): the last pull requests merged into
// `stage`, each with the review it needs by the map and the rule of THIS checkout, and which small ones to look at later. It only reads: git here,
// (fetch first), and GitHub for the list and for who wrote them.
//
//   node ops/scripts/council-report.mjs [--repo <owner/name>] [--count 60]
//
// "Before" is the rule without the one for package manifests that change only `exports`. The sample is chosen by the merge commit
// (lib/review-gate.mjs, inSample): until a change has landed, nobody knows whether it will be in it.
// Exit 0: the report is printed. Exit 2: usage, or something could not be read.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { INTEGRATION_BRANCH, REPO_RE, ghApi } from './lib/council.mjs';
import { RULE_FILE, inSample, notSmall, parseReviewRule, patchRuns } from './lib/review-gate.mjs';
import { classifyDiff, entriesFromGit, historyProblem } from './review-tier.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', '-c', 'diff.external=', '-c', 'diff.renames=true', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${String(r.stderr ?? r.error?.message ?? '').split('\n')[0]}`);
  return r.stdout;
}

/** The last <count> pull requests merged into `stage`, newest first: [{ number, merge, base, head, author }]. <page>(n) gives a page of the closed ones, the last updated first. */
export function lastMerges({ cwd = ROOT, count, page }) {
  let merged = [];
  for (let n = 1; ; n++) {
    const list = page(n);
    if (!Array.isArray(list)) throw new Error('cannot list the merged pull requests');
    merged = [...merged, ...list.filter((p) => p.merged_at)].sort((a, b) => (a.merged_at < b.merged_at ? 1 : -1));
    // Nothing on a later page was merged after its last update.
    if (list.length < 100 || (merged.length >= count && merged[count - 1].merged_at >= list.at(-1).updated_at)) break;
  }
  return merged.slice(0, count).map((p) => {
    const [merge, base, head, more] = git(cwd, ['rev-list', '--no-walk', '--parents', p.merge_commit_sha, '--']).trim().split(' ');
    if (!head || more) throw new Error(`#${p.number} did not land as a merge of two commits`);
    return { number: p.number, merge, base, head, author: p.user?.id };
  });
}

/** The review one merged pull request needs: { before, after, reason }. <people>(merge) says why its authors rule a small change out, or null. */
export function reviewOfMerge({ cwd = ROOT, merge, rule, map, people }) {
  const { entries } = entriesFromGit({ base: merge.base, head: merge.head, cwd });
  const options = map ? { map } : {};
  const before = classifyDiff(entries.map(({ manifest, ...e }) => e), options).tier === 'T1' ? 'full' : 'one';
  const now = classifyDiff(entries, options);
  if (now.tier === 'T1') return { before, after: 'full', reason: now.reasons[0] };
  // One part per file, in the order of the entries; a file that is not text has no "@@".
  const parts = git(cwd, ['diff', '--no-color', '--find-renames', '--no-ext-diff', '--no-textconv', `${merge.base}...${merge.head}`, '--']).split(/^diff --git .*\n/m).slice(1);
  if (parts.length !== entries.length) throw new Error(`#${merge.number}: git lists ${entries.length} files, but ${parts.length} patches`);
  const patches = new Map(entries.map((e, i) => [e.path, /^@@ [\s\S]*/m.exec(parts[i])?.[0].replace(/\n$/, '')]));
  const changes = (p) => patchRuns(patches.get(p) ?? '').reduce((n, r) => n + r.added.length + r.removed.length, 0);
  const files = now.files.map((f, i) => ({ ...f, status: entries[i].status, changes: changes(f.path) }));
  const why = notSmall({ files, limits: rule.small, patches: () => patches }) ?? people(merge);
  return { before, after: why ? 'one' : 'none', reason: why ?? 'a small change' };
}

/** The report as text lines. <rows>: [{ number, merge, before, after, reason }]. */
export function reportLines(rows, oneIn) {
  const share = (key, value) => {
    const n = rows.filter((r) => r[key] === value).length;
    return `${n} (${rows.length ? Math.round((n / rows.length) * 100) : 0}%)`;
  };
  const list = (picked) => (picked.length ? picked.map((r) => `  #${r.number}: ${r.reason}`) : ['  none']);
  const small = rows.filter((r) => r.after === 'none');
  return [
    `${rows.length} merged pull requests`,
    `before: full ${share('before', 'full')}, one ${share('before', 'one')}`,
    `now:    full ${share('after', 'full')}, one ${share('after', 'one')}, none ${share('after', 'none')}`,
    'no longer a full review:', ...list(rows.filter((r) => r.before === 'full' && r.after !== 'full')),
    'no review needed:', ...list(small),
    `to look at later (one in ${oneIn}):`, ...list(small.filter((r) => inSample(r.merge, oneIn))),
  ];
}

function main(argv) {
  const o = { '--repo': 'Dodd-Zone/dodd', '--count': '60' };
  for (let i = 0; i < argv.length; i += 2) {
    if (!(argv[i] in o) || argv[i + 1] === undefined) throw new Error(`unknown or empty argument ${argv[i]}`);
    o[argv[i]] = argv[i + 1];
  }
  if (!REPO_RE.test(o['--repo']) || !/^[1-9]\d{0,3}$/.test(o['--count'])) throw new Error('bad --repo or --count');
  const repo = o['--repo'];
  const rule = parseReviewRule(fs.readFileSync(path.join(ROOT, RULE_FILE), 'utf8'));
  const people = ({ number, head, author }) => (rule.accounts.has(author) ? historyProblem({ repo, pr: number, head, accounts: rule.accounts, verdicts: false }) : 'it does not come from our own accounts');
  const rows = lastMerges({ count: Number(o['--count']), page: (n) => ghApi(`repos/${repo}/pulls?state=closed&base=${INTEGRATION_BRANCH}&sort=updated&direction=desc&per_page=100&page=${n}`) }).map((merge) => ({ ...merge, ...reviewOfMerge({ merge, rule, people }) }));
  console.log(reportLines(rows, rule.small.sampleOneIn).join('\n'));
}

if (isMainModule(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`council-report: ${e.message}`);
    process.exit(2);
  }
}
