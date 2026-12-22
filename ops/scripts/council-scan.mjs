#!/usr/bin/env node
// Check the content of a pull request's exact head against this machine's private word list and save the result
// (lib/council-scan.mjs; docs/shipping.md, "Content check before a PASS"). council-status.mjs runs the same check before a PASS.
//
//   node ops/scripts/council-scan.mjs --repo <owner/name> --pr <n> --sha <40-hex>
//
// It reads GitHub and posts nothing. The pull request is data: its commits are fetched as objects and never checked out or run.
// Run it from the installed core. Settings: LEAK_SCAN_DENYLIST_FILE, LEAK_SCAN_DENYLIST_MIN_TERMS and DODD_HOME (docs/configuration.md).
// Exit: 0 clean, 1 found, 2 usage error, 3 not checked. For a pull request from outside the text is the same for every outcome;
// the result file has the details.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runsFromHead } from './lib/council-pass.mjs';
import { PUBLIC_MESSAGE, REASONS, isPrivate, resultFile, runScan, scanPullRequest } from './lib/council-scan.mjs';
import { REPO_RE, SHA_RE } from './lib/council.mjs';

const USAGE = 'usage: council-scan.mjs --repo <owner/name> --pr <n> --sha <40-hex>';

export function parseArgs(argv) {
  const o = { repo: null, pr: null, sha: null, worker: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--worker') o.worker = true;
    else if (['--repo', '--pr', '--sha'].includes(argv[i]) && argv[i + 1]) o[argv[i].slice(2)] = argv[++i];
    else throw new Error(`cannot read the argument ${argv[i]}`);
  }
  if (!REPO_RE.test(o.repo ?? '')) throw new Error('--repo must be <owner>/<name>');
  if (!/^[1-9]\d*$/.test(o.pr ?? '')) throw new Error('--pr must be a pull request number');
  if (!SHA_RE.test(o.sha ?? '')) throw new Error('--sha must be the full 40-character commit SHA');
  return o;
}

/** What is printed about a result: one text for every outcome when only the result file may say it. */
export function report(r, file) {
  const what = `council-scan: PR #${r.pr} of ${r.repo} at ${r.head.slice(0, 7)}`;
  const saved = file ? [`result: ${file}`] : [];
  if (isPrivate(r)) return [`${what}: it may come from outside, so the outcome is only in the result file. On the pull request say nothing but this:`, PUBLIC_MESSAGE, ...saved];
  if (r.verdict === 'not-checked') return [`${what}: NOT CHECKED, ${REASONS[r.reason]}`, ...saved];
  const { files, binary, commits } = r.counts;
  return [
    `${what}: ${r.verdict === 'clean' ? 'clean' : `FOUND a listed word in ${r.findings.length} place(s); do not quote them in the pull request`}`,
    ...r.findings.map((f) => `  ${f.file.replace(/\p{C}/gu, '?')}:${f.line}`),
    `read: ${files} changed file(s) (${binary} binary, not searched), ${commits} commit(s), title and body, with ${r.list.terms} listed word(s)`,
    ...(r.allowlist_changed ? ['note: this pull request changes the allowlist; the check used the one of the base commit'] : []),
    ...saved,
  ];
}

if (isMainModule(import.meta.url)) {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`council-scan: ${e.message}\n${USAGE}`);
    process.exit(2);
  }
  if (o.worker) process.stdout.write(JSON.stringify(runScan({ repo: o.repo, pr: o.pr, head: o.sha, fromHead: runsFromHead(o.sha) })));
  else {
    const r = scanPullRequest({ repo: o.repo, pr: o.pr, head: o.sha });
    let file = null;
    try {
      file = resultFile(process.env, o.repo, o.pr);
    } catch { /* no workspace: the reason says so */ }
    for (const line of report(r, file)) console.log(line);
    process.exitCode = { clean: 0, found: 1 }[r.verdict] ?? 3;
  }
}
