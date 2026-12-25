#!/usr/bin/env node
// CI gate for pull requests into main (.github/workflows/release-pr.yml): main
// takes only the release PR from stage, titled "Release x.y.z", which
// release.mjs <version> --prepare opens (docs/shipping.md, "Releasing"). main's
// ruleset does not require this check, so a red run alone does not block a merge
// (docs/shipping.md, "Releasing", Enforcement).
//
//   BASE_REF=main HEAD_REF=stage HEAD_REPO=o/r REPO=o/r TITLE="Release 1.2.3" node ops/scripts/release-pr-check.mjs
//
// Everything comes from the environment (the workflow passes the PR's fields
// through env:, never interpolated into the script). Exit 0 pass, 1 not a release PR.
import { releasePrProblems } from './lib/release-flow.mjs';

const e = process.env;
const pr = { baseRef: e.BASE_REF, headRef: e.HEAD_REF, headRepo: e.HEAD_REPO, repo: e.REPO, title: e.TITLE };
const problems = releasePrProblems(pr);
if (!problems.length) {
  console.log(pr.baseRef && pr.baseRef !== 'main' ? `release-pr-check: base is ${pr.baseRef}, not main: nothing to check.` : `release-pr-check: "${pr.title}" from ${pr.headRef}: a release PR. ok`);
  process.exit(0);
}
console.log(`release-pr-check: this PR may not merge into main:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
process.exit(1);
