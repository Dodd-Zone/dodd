#!/usr/bin/env node
// The `changes` job of ci.yml: which self-test groups this run needs
// (lib/ci-paths.mjs). A pull request selects groups from the paths it changes
// (git diff --no-renames -z BASE...HEAD); every other event selects every group,
// except a landing on stage that a passed full run already covers: a merge-train
// head with the same tree, or the merge-queue run of the very commit the queue
// pushed (lib/release-flow.mjs, reusablePushRun). It then selects none, so the
// suite does not run twice on the same content (owner decision Q38; the merge
// queue, docs/shipping.md, "Landing: merge queue"). A merge_group run itself runs
// every group, like a train.
// Writes `groups` (space-separated, or `none`) and `code` (true when any group
// is selected) to $GITHUB_OUTPUT, and prints them.
//
//   EVENT=pull_request BASE=<sha> HEAD=<sha> node ops/scripts/ci-select.mjs
//   EVENT=push REF=refs/heads/stage SHA=<sha> REPO=<owner/name> GH_TOKEN=... node ops/scripts/ci-select.mjs
//   node ops/scripts/ci-select.mjs --files <path>[,<path>...]   (local check)
//
// The event and SHAs come through env, never through the workflow's script text.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { CI_GROUPS, selectGroups } from './lib/ci-paths.mjs';
import { parseRawDiff } from './lib/path-map.mjs';
import { ciCommands } from './lib/ci-commands.mjs';
import { gitIn, reusablePushRun } from './lib/release-flow.mjs';

const argv = process.argv.slice(2);
const at = argv.indexOf('--files');
let files = null;
let typeChanged = [];
let why;
if (at >= 0) {
  files = String(argv[at + 1] ?? '').split(',').map((file) => file.trim().replace(/\\/g, '/'));
  why = 'the --files list';
} else if (process.env.EVENT === 'pull_request') {
  const { BASE, HEAD } = process.env;
  if (!BASE || !HEAD) {
    console.error('ci-select: a pull request needs BASE and HEAD');
    process.exit(2);
  }
  // A failed diff throws, which fails the job: never a silent "nothing changed".
  ({ files, typeChanged } = parseRawDiff(execFileSync('git', ['diff', '--raw', '--no-renames', '-z', `${BASE}...${HEAD}`, '--'], { encoding: 'utf8', maxBuffer: 1 << 26 })));
  why = `the paths changed in ${BASE.slice(0, 7)}...${HEAD.slice(0, 7)}`;
}

let groups;
if (files) {
  const r = selectGroups(files, typeChanged);
  groups = r.groups;
  console.log(`ci-select: groups from ${why}`);
  if (r.typeChanged.length) console.log(`ci-select: symlink, submodule or mode changes select every group: ${r.typeChanged.slice(0, 10).map((file) => JSON.stringify(file)).join(', ')}${r.typeChanged.length > 10 ? ', ...' : ''}`);
  if (r.protectedPaths.length) console.log(`ci-select: self-protected paths select every group: ${r.protectedPaths.slice(0, 10).map((file) => JSON.stringify(file)).join(', ')}${r.protectedPaths.length > 10 ? ', ...' : ''}`);
  if (r.unmapped.length) console.log(`ci-select: unmapped, so every group: ${r.unmapped.slice(0, 10).map((file) => JSON.stringify(file)).join(', ')}${r.unmapped.length > 10 ? ', ...' : ''}`);
} else {
  groups = [...CI_GROUPS];
  const { EVENT, REF, SHA, REPO } = process.env;
  // Any failure here (no gh, no token, an API error) leaves the full suite.
  let train = null; // the passed run that covers this push, if any
  try {
    if (EVENT === 'push' && REF === 'refs/heads/stage' && SHA && REPO) {
      train = reusablePushRun({ g: gitIn(process.cwd()), repo: REPO, sha: SHA, commands: ciCommands(process.cwd()), env: process.env, stage: false });
    }
  } catch (e) {
    console.log(`ci-select: no train reuse (${e.message})`);
  }
  if (train) {
    groups = [];
    console.log(train.event === 'merge_group'
      ? `ci-select: a merge-queue landing; the merge-group run passed the full suite on ${train.sha.slice(0, 7)}, this very commit: no self-tests`
      : `ci-select: a train landing; ${train.branch} passed the full suite on ${train.sha.slice(0, 7)}, the same tree: no self-tests`);
  } else console.log(`ci-select: event ${EVENT || '(none)'} runs the full suite`);
}

const out = `groups=${groups.length ? groups.join(' ') : 'none'}\ncode=${groups.length > 0}\n`;
process.stdout.write(out);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, out);
