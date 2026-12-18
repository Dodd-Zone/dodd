#!/usr/bin/env node
// Merge train (owner decision Q38; docs/shipping.md, "Merge train"): council-passed
// PRs merge into train/<n>, the full CI runs once on the train, then the train
// merges into stage with a merge commit and GitHub marks the member PRs merged.
//
//   node ops/scripts/train.mjs create <n> --prs <pr>[@<sha>],... [--replace] [--dry-run]
//   node ops/scripts/train.mjs status <n>
//   node ops/scripts/train.mjs land <n> [--dry-run]
//   node ops/scripts/train.mjs drop <n> <pr> [--dry-run]
//   common: [--dir <checkout>] [--remote origin] [--repo <owner>/<name>]
//
// create   from <remote>/stage, merge each PR head (pinned: <pr>@<sha>, else its head
//          now) with --no-ff, in order, and push train/<n> (refused if it exists,
//          unless --replace). Each merge commit carries a "Train-PR: <pr> <sha>"
//          trailer: the train branch itself is the record of its members and base.
// status   the members, whether stage moved, and the ci run on the train head.
// land     only when stage is still the train's base, every member is open at its
//          pinned head with a trusted `dodd/council` success on it (created by the council GitHub
//          App's bot, DODD_COUNCIL_APP_BOT_ID in the owner's environment, see lib/council.mjs; bound to
//          that PR into stage, its base covered by stage; there is no way to skip it), and a full ci
//          run passed on the train head: merge train/<n>
//          into stage (a merge commit, the same tree), push stage, delete the train
//          branch, then check that GitHub marked each member merged.
// drop     rebuild train/<n> from the current stage without <pr> (deleted if empty).
//
// Git work happens in a temporary detached worktree of --dir (default: this
// checkout), so the checkout's own branch and files are never touched.
// Exit 0 ok (status: CI passed), 1 refused or failed, 2 usage, 3 status: CI not done.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runGh } from './lib/gh.mjs';
import { parseCiCommands } from './lib/ci-commands.mjs';
import { STAGE, passedPushChecks, sleepSync } from './lib/release-flow.mjs';
import { baseCovered, councilConfig, councilStatusOf, requireCouncilIdentity, trustedCouncilPass, trustedPosters, verifyBot } from './lib/council.mjs';

const SELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = 'usage: train.mjs create <n> --prs <pr>[@<sha>],... [--replace] | status <n> | land <n> | drop <n> <pr>  [--dry-run] [--dir <checkout>] [--remote origin] [--repo <owner>/<name>]';

class Refusal extends Error {}
const refuse = (msg) => {
  throw new Refusal(msg);
};

function parseArgs(argv) {
  const o = { pos: [], dir: SELF, remote: 'origin', repo: null, prs: null, replace: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Refusal(`${a} needs a value`);
      return v;
    };
    if (a === '--dir') o.dir = path.resolve(val());
    else if (a === '--remote') o.remote = val();
    else if (a === '--repo') o.repo = val();
    else if (a === '--prs') o.prs = val();
    else if (a === '--replace') o.replace = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a.startsWith('--')) throw new Refusal(`unknown option ${a}`);
    else o.pos.push(a);
  }
  return o;
}

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim();
const tryGit = (cwd, ...a) => {
  try {
    return git(cwd, ...a);
  } catch {
    return null;
  }
};

/** <owner>/<name> from the remote's GitHub URL. */
function repoOf(dir, remote) {
  const url = tryGit(dir, 'remote', 'get-url', remote) ?? '';
  const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
  if (!m) refuse(`cannot tell the GitHub repo from remote ${remote}; pass --repo <owner>/<name>`);
  return m[1];
}

function gh(args) {
  const r = runGh(args);
  if (r.status !== 0) refuse(`gh ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  return r.stdout;
}

function prInfo(repo, n) {
  try {
    return JSON.parse(gh(['pr', 'view', String(n), '--repo', repo, '--json', 'number,state,baseRefName,headRefOid,title,url']));
  } catch (e) {
    if (e instanceof Refusal) throw e;
    refuse(`unreadable gh answer for PR #${n}`);
  }
}

/** "12,13@abc" -> [{ pr: 12, pin: null }, { pr: 13, pin: 'abc' }] */
function parsePrs(text) {
  const list = String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^#?(\d+)(?:@([0-9a-f]{7,40}))?$/i.exec(s);
    if (!m) refuse(`--prs: "${s}" is not <pr> or <pr>@<sha>`);
    return { pr: Number(m[1]), pin: m[2]?.toLowerCase() ?? null };
  });
  if (!list.length) refuse('--prs needs at least one PR');
  if (new Set(list.map((x) => x.pr)).size !== list.length) refuse('--prs names a PR twice');
  return list;
}

const trainRef = (n) => `refs/heads/train/${n}`;

/** Fetch stage and (when present) train/<n>; returns { stage, head } SHAs (head null when absent). */
function fetchRefs(o, n) {
  git(o.dir, 'fetch', '-q', o.remote, `+refs/heads/${STAGE}:refs/remotes/${o.remote}/${STAGE}`);
  const remoteHas = tryGit(o.dir, 'ls-remote', '--heads', o.remote, trainRef(n));
  let head = null;
  if (remoteHas) {
    git(o.dir, 'fetch', '-q', o.remote, `+${trainRef(n)}:refs/remotes/${o.remote}/train/${n}`);
    head = git(o.dir, 'rev-parse', `refs/remotes/${o.remote}/train/${n}`);
  }
  return { stage: git(o.dir, 'rev-parse', `refs/remotes/${o.remote}/${STAGE}`), head };
}

/**
 * The train's members (oldest first) and base: the first-parent chain of
 * "Merge #<pr> (...) into train/<n>" commits with a Train-PR trailer.
 */
function readTrain(dir, n, head) {
  const members = [];
  let at = head;
  for (;;) {
    // Git's own trailer parsing (the last paragraph only), so a PR title in the
    // message body cannot pose as a trailer.
    const subject = git(dir, 'log', '-1', '--format=%s', at);
    const trailers = git(dir, 'log', '-1', '--format=%(trailers:key=Train-PR,valueonly)', at).split('\n').filter(Boolean);
    const m = trailers.length === 1 ? /^(\d+) ([0-9a-f]{40})$/.exec(trailers[0].trim()) : null;
    if (!m || !subject.endsWith(` into train/${n}`)) break;
    // The graph must agree: the merged commit is the pinned head.
    if (tryGit(dir, 'rev-parse', '--verify', '--quiet', `${at}^2`) !== m[2]) refuse(`train/${n}: ${at.slice(0, 7)} names PR #${m[1]} at ${m[2].slice(0, 7)} but does not merge that commit: not a train made by train.mjs`);
    members.unshift({ pr: Number(m[1]), pin: m[2] });
    at = git(dir, 'rev-parse', `${at}^1`);
  }
  if (!members.length) refuse(`train head ${head.slice(0, 7)} has no Train-PR merges: not a train made by train.mjs`);
  return { members, base: at };
}

/** Check the PRs on GitHub and resolve each pin to the PR's full head SHA. */
function checkMembers(repo, list) {
  return list.map(({ pr, pin }) => {
    const info = prInfo(repo, pr);
    if (info.state !== 'OPEN') refuse(`PR #${pr} is ${String(info.state).toLowerCase()}, not open`);
    if (info.baseRefName !== STAGE) refuse(`PR #${pr} targets ${info.baseRefName}, not ${STAGE}`);
    const head = String(info.headRefOid).toLowerCase();
    if (pin && !head.startsWith(pin)) refuse(`PR #${pr} head is ${head.slice(0, 12)}, not the pinned ${pin.slice(0, 12)}: it moved since it was pinned (review the new commits, then pin the new head)`);
    return { pr, pin: head, title: info.title };
  });
}

/**
 * Every member's pinned head must carry a trusted council PASS (lib/council.mjs, trustedCouncilPass):
 * bound to that PR into stage, with its base covered by <stageTip> (the train's base = stage now),
 * from the council app's bot (the owner's machine configuration, never a repository value). Not skippable. Refuses
 * naming each failing PR.
 */
function requireCouncil(repo, members, stageTip) {
  // the configured identity must be real: app id, bot login and bot id name one app (looked up, public endpoints)
  const cfg = councilConfig(process.env);
  try {
    requireCouncilIdentity(cfg);
    verifyBot(cfg, process.env);
  } catch (e) {
    refuse(`the council app is not usable, so no council PASS can be trusted (${e.message}). See docs/shipping.md, "Council verdict as a commit status".`);
  }
  const posters = trustedPosters(process.env, cfg);
  const bad = members.map((m) => {
    let t;
    try {
      t = trustedCouncilPass(councilStatusOf(repo, m.pin, process.env), posters, m.pr);
      if (t.ok && !baseCovered(repo, t.binding.baseSha, stageTip, process.env)) t = { ok: false, reason: `its council PASS was given against ${t.binding.baseSha.slice(0, 7)}, which is not in the history of ${STAGE}` };
    } catch (e) {
      t = { ok: false, reason: `council status lookup failed (${e.message})` };
    }
    return t.ok ? null : `#${m.pr} ${t.reason} (head ${m.pin.slice(0, 7)})`;
  }).filter(Boolean);
  if (bad.length) refuse(`no trusted dodd/council success on every member's pinned head:\n${bad.map((b) => `  - ${b}`).join('\n')}\nRecord the PASS with ops/scripts/council-status.mjs (see docs/shipping.md, "Council verdict as a commit status").`);
}

/** Run fn(worktree) in a temporary detached worktree at <at>, always removed after. */
function inWorktree(dir, at, fn) {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-train-'));
  git(dir, 'worktree', 'add', '-q', '--detach', wt, at);
  try {
    return fn(wt);
  } finally {
    tryGit(dir, 'worktree', 'remove', '--force', wt);
    fs.rmSync(wt, { recursive: true, force: true });
    tryGit(dir, 'worktree', 'prune');
  }
}

/** Merge the members onto <base> in a worktree and return the new train head. */
function build(o, n, base, members) {
  return inWorktree(o.dir, base, (wt) => {
    for (const m of members) {
      git(o.dir, 'fetch', '-q', o.remote, `refs/pull/${m.pr}/head`);
      if (tryGit(o.dir, 'cat-file', '-e', `${m.pin}^{commit}`) === null) refuse(`the pinned head ${m.pin.slice(0, 12)} of PR #${m.pr} is not on ${o.remote}`);
      if (tryGit(wt, 'merge-base', '--is-ancestor', m.pin, 'HEAD') !== null) refuse(`PR #${m.pr} (${m.pin.slice(0, 12)}) is already in ${STAGE} or the train: nothing to merge`);
      const msg = `Merge #${m.pr} (${m.pin.slice(0, 12)}) into train/${n}\n\n${String(m.title ?? '').replace(/\s+/g, ' ')}\n\nTrain-PR: ${m.pr} ${m.pin}`;
      if (tryGit(wt, 'merge', '--no-ff', '-q', '-m', msg, m.pin) === null) {
        tryGit(wt, 'merge', '--abort');
        refuse(`PR #${m.pr} conflicts with ${STAGE} or an earlier member of the train: leave it out (or have it rebased) and create the train again`);
      }
    }
    return git(wt, 'rev-parse', 'HEAD');
  });
}

const pinsArg = (members) => members.map((m) => `${m.pr}@${m.pin.slice(0, 12)}`).join(',');

function pushTrain(o, n, sha, expect) {
  const lease = `--force-with-lease=${trainRef(n)}:${expect ?? ''}`;
  if (sha) git(o.dir, 'push', '-q', lease, o.remote, `${sha}:${trainRef(n)}`);
  else git(o.dir, 'push', '-q', lease, o.remote, `:${trainRef(n)}`);
}

function create(o, repo) {
  const [n] = o.pos;
  const { stage, head } = fetchRefs(o, n);
  if (head && !o.replace) refuse(`train/${n} exists (${head.slice(0, 7)}): pick another number, or pass --replace to rebuild it`);
  const list = parsePrs(o.prs);
  const unpinned = list.filter((x) => !x.pin);
  if (unpinned.length) refuse(`pin every PR to the head its review passed: ${unpinned.map((x) => `${x.pr}@<sha>`).join(',')}`);
  const members = checkMembers(repo, list);
  const sha = build(o, n, stage, members);
  console.log(`train/${n}: ${STAGE} ${stage.slice(0, 7)} + ${members.map((m) => `#${m.pr}@${m.pin.slice(0, 7)}`).join(' + ')} = ${sha.slice(0, 7)}`);
  if (o.dryRun) return console.log('dry run: nothing pushed');
  pushTrain(o, n, sha, head);
  console.log(`pushed train/${n}. The full ci runs on it; check with: node ops/scripts/train.mjs status ${n}`);
}

function drop(o, repo) {
  const [n, prArg] = o.pos;
  const pr = Number(String(prArg ?? '').replace(/^#/, ''));
  if (!Number.isInteger(pr) || pr < 1) refuse('drop needs <n> <pr>');
  const { stage, head } = fetchRefs(o, n);
  if (!head) refuse(`no train/${n} on ${o.remote}`);
  const { members } = readTrain(o.dir, n, head);
  if (!members.some((m) => m.pr === pr)) refuse(`PR #${pr} is not in train/${n} (members: ${members.map((m) => `#${m.pr}`).join(', ')})`);
  const rest = members.filter((m) => m.pr !== pr);
  if (!rest.length) {
    console.log(`train/${n} has no other member: deleting it`);
    if (!o.dryRun) pushTrain(o, n, null, head);
    return;
  }
  const sha = build(o, n, stage, checkMembers(repo, rest));
  console.log(`train/${n} without #${pr}: ${STAGE} ${stage.slice(0, 7)} + ${pinsArg(rest)} = ${sha.slice(0, 7)}`);
  if (o.dryRun) return console.log('dry run: nothing pushed');
  pushTrain(o, n, sha, head);
  console.log(`pushed train/${n}; the full ci runs again`);
}

/** The latest ci.yml push run of <sha> on <branch>, or null. */
function latestRun(repo, branch, sha) {
  const r = runGh(['api', `repos/${repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&event=push&head_sha=${sha}&per_page=1`]);
  if (r.status !== 0) return null;
  try {
    return JSON.parse(r.stdout).workflow_runs?.[0] ?? null;
  } catch {
    return null;
  }
}

function describeRun(run) {
  if (!run) return 'no ci run yet';
  return run.status === 'completed' ? `${run.conclusion} (${run.html_url ?? `run ${run.id}`})` : `${run.status} (${run.html_url ?? `run ${run.id}`})`;
}

function status(o, repo) {
  const [n] = o.pos;
  const { stage, head } = fetchRefs(o, n);
  if (!head) refuse(`no train/${n} on ${o.remote}`);
  const { members, base } = readTrain(o.dir, n, head);
  const run = latestRun(repo, `train/${n}`, head);
  console.log(`train/${n} at ${head.slice(0, 7)}: ${members.map((m) => `#${m.pr}@${m.pin.slice(0, 7)}`).join(' + ')}`);
  console.log(`  base ${base.slice(0, 7)}; ${STAGE} is ${stage === base ? 'still there' : `now ${stage.slice(0, 7)}: rebuild before landing`}`);
  console.log(`  ci: ${describeRun(run)}`);
  let membersOk = true;
  try {
    checkMembers(repo, members);
    console.log('  members: open into stage, at their pins');
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    membersOk = false;
    console.log(`  members: ${e.message}`);
  }
  if (!membersOk || (run?.status === 'completed' && run.conclusion !== 'success')) return 1;
  return run?.status === 'completed' ? 0 : 3;
}

function land(o, repo) {
  const [n] = o.pos;
  const { stage, head } = fetchRefs(o, n);
  if (!head) refuse(`no train/${n} on ${o.remote}`);
  const { members, base } = readTrain(o.dir, n, head);
  if (stage !== base) {
    refuse(`${STAGE} moved since train/${n} was built (base ${base.slice(0, 7)}, ${STAGE} now ${stage.slice(0, 7)}): its CI no longer covers what would land. Rebuild it and wait for CI again:\n` +
      `  node ops/scripts/train.mjs create ${n} --replace --prs ${pinsArg(members)}`);
  }
  const checked = checkMembers(repo, members);
  requireCouncil(repo, checked, stage);
  // The branch must be exactly base + the pinned merges: rebuild it and compare trees.
  const rebuilt = build(o, n, base, checked);
  if (git(o.dir, 'rev-parse', `${rebuilt}^{tree}`) !== git(o.dir, 'rev-parse', `${head}^{tree}`)) {
    refuse(`train/${n} at ${head.slice(0, 7)} is not base + its pinned PRs (a rebuild gives another tree): it was changed by hand. Rebuild it:\n` +
      `  node ops/scripts/train.mjs create ${n} --replace --prs ${pinsArg(members)}`);
  }
  const commands = parseCiCommands(git(o.dir, 'show', `${head}:.github/workflows/ci.yml`));
  const before = parseCiCommands(tryGit(o.dir, 'show', `${base}:.github/workflows/ci.yml`) ?? '');
  const removed = before.filter((c) => !commands.includes(c));
  if (removed.length) console.log(`note: the train removes ${removed.length} CI command(s) that ${STAGE} runs; they are not checked:\n${removed.map((c) => `  - ${c}`).join('\n')}`);
  if (!passedPushChecks({ repo, branch: `train/${n}`, sha: head, commands, env: process.env })) {
    refuse(`no passed full ci run on train/${n} at ${head.slice(0, 7)} (${describeRun(latestRun(repo, `train/${n}`, head))}): wait for it, or fix and rebuild`);
  }
  const prs = members.map((m) => `#${m.pr}`).join(', ');
  const merge = inWorktree(o.dir, stage, (wt) => {
    git(wt, 'merge', '--no-ff', '-q', '-m', `Merge train/${n}: ${prs}\n\n${members.map((m) => `Landed-PR: ${m.pr} ${m.pin}`).join('\n')}`, head);
    return git(wt, 'rev-parse', 'HEAD');
  });
  if (git(o.dir, 'rev-parse', `${merge}^{tree}`) !== git(o.dir, 'rev-parse', `${head}^{tree}`)) refuse('the landing merge does not have the train\'s tree (internal error): nothing pushed');
  console.log(`land train/${n} (${prs}): ${STAGE} ${stage.slice(0, 7)} -> ${merge.slice(0, 7)}, the same tree as the train head ${head.slice(0, 7)}`);
  if (o.dryRun) return console.log('dry run: nothing pushed');
  // The lease: stage must still be the commit the checks saw, else nothing lands.
  if (tryGit(o.dir, 'push', '-q', `--force-with-lease=refs/heads/${STAGE}:${stage}`, o.remote, `${merge}:refs/heads/${STAGE}`) === null) {
    refuse(`${STAGE} moved while train/${n} was landing (it was ${stage.slice(0, 7)}): nothing landed. Rebuild it on the new ${STAGE} and wait for CI again:\n` +
      `  node ops/scripts/train.mjs create ${n} --replace --prs ${pinsArg(members)}`);
  }
  console.log(`landed: ${STAGE} is ${merge.slice(0, 7)} (${prs})`);
  // From here on the train is in stage: report what is left, never "nothing landed".
  const left = [];
  try {
    pushTrain(o, n, null, head);
  } catch (e) {
    left.push(`train/${n} was not deleted (${String(e.stderr ?? e.message).trim().split('\n')[0]}): git push ${o.remote} --delete train/${n}`);
  }
  const wait = Number(process.env.DODD_TRAIN_POLL_MS ?? 5000);
  let open = members.map((m) => m.pr);
  try {
    for (let i = 0; i < 12 && open.length; i++) {
      if (i) sleepSync(wait);
      open = open.filter((pr) => prInfo(repo, pr).state !== 'MERGED');
    }
  } catch (e) {
    left.push(`could not read the PRs (${e.message})`);
  }
  if (open.length) left.push(`GitHub has not marked ${open.map((p) => `#${p}`).join(', ')} merged: check them by hand (each head must be in ${STAGE} at ${merge.slice(0, 7)})`);
  if (left.length) {
    console.error(`train: landed, but:\n${left.map((l) => `  - ${l}`).join('\n')}`);
    return 1;
  }
  console.log(`all merged: ${prs}`);
}

function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`train: ${e.message}\n${USAGE}`);
    return 2;
  }
  const [cmd, ...rest] = o.pos;
  o.pos = rest;
  const n = rest[0];
  const need = { create: 1, status: 1, land: 1, drop: 2 }[cmd];
  if (!need || rest.length !== need || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n ?? '') || (cmd === 'create') !== Boolean(o.prs)) {
    console.error(USAGE);
    return 2;
  }
  try {
    const repo = o.repo ?? repoOf(o.dir, o.remote);
    const r = { create, status, land, drop }[cmd](o, repo);
    return typeof r === 'number' ? r : 0;
  } catch (e) {
    console.error(`train: ${e instanceof Refusal ? e.message : `failed: ${e.stderr?.toString().trim() || e.message}`}`);
    return 1;
  }
}

process.exit(main());
