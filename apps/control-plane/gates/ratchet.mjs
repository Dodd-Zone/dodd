// The ratchet (gates/README.md): compared with the merge base, each rule's suppressed total, the
// known-bugs.json entries and the gate rules may only shrink. It fails when it cannot find the base.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { onlyFromPath } from '../../../packages/core-lib/src/program-paths.mjs';

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

const GATES = 'apps/control-plane/gates';
const KNOWN_BUGS = 'apps/control-plane/e2e/known-bugs.json';
/** Growth that is right (a revert, a new ban): { rule, count, reason } entries. Only new ones count. */
const ALLOWED = `${GATES}/allowed-growth.json`;

/** Policy lists that may only gain entries (what is covered or banned) and only lose them (what is exempt). */
export const POLICY_GROWS = [
  'css.roots', 'css.colourFunctions', 'code.roots', 'code.extensions', 'code.rawElements', 'code.bannedImports',
  'code.colourAttributes', 'legacy.prefixes', 'legacy.classes',
];
export const POLICY_SHRINKS = [
  'css.ignores', 'css.tokenFiles', 'css.referenceFiles', 'code.ignores', 'code.uiDirs',
  'edges.neutral',
  // Gone since D66. The base may still have them.
  'edges.allowedWidth', 'edges.allowedColours', 'edges.selectedSelectors',
];
/** Suppression file -> the gate file whose absence at the base makes it a new one. */
const SUPPRESSIONS = { stylelint: 'stylelint.gates.mjs', eslint: 'eslint.gates.mjs', edges: 'edges.mjs' };

function gitIn(cwd) {
  // A fetch must fail, not wait for a login.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 120_000 }).trim();
  const tryGit = (...args) => {
    try {
      return git(...args);
    } catch {
      return null;
    }
  };
  return { git, tryGit };
}

/** The commit to compare with, fetched when a shallow checkout does not hold it. Throws when there is none. */
export function resolveBase({ cwd, env = process.env }) {
  const { git, tryGit } = gitIn(cwd);
  if (tryGit('rev-parse', '--git-dir') === null) throw new Error(`no merge base: ${cwd} is not a git checkout`);
  const shallow = () => git('rev-parse', '--is-shallow-repository') === 'true';
  const has = (sha) => tryGit('cat-file', '-e', `${sha}^{commit}`) !== null;
  const fetched = (sha) => {
    // --depth only in a shallow checkout: in a full one it would cut the history.
    if (!has(sha)) tryGit('fetch', '--quiet', '--no-tags', ...(shallow() ? ['--depth=1'] : []), 'origin', sha);
    return has(sha) ? sha : null;
  };
  const required = (sha, what) => {
    if (sha && fetched(sha)) return { sha, how: what };
    throw new Error(`no merge base: ${what} ${sha ?? '(none)'} is not here and could not be fetched`);
  };
  const mergeBase = (ref) => {
    if (shallow()) tryGit('fetch', '--quiet', '--no-tags', '--unshallow', 'origin');
    tryGit('fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/stage:refs/remotes/origin/stage');
    const sha = tryGit('merge-base', 'HEAD', ref);
    if (sha) return { sha, how: `merge base with ${ref}` };
    throw new Error(`no merge base of HEAD and ${ref}; run "gates" with DODD_GATES_BASE set to the commit to compare with`);
  };

  if (env.DODD_GATES_BASE) return required(env.DODD_GATES_BASE, 'DODD_GATES_BASE');
  if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_PATH) {
    const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (env.GITHUB_EVENT_NAME === 'pull_request') {
      // The checkout is the merge of the PR head into the base; its first parent is that base.
      const parents = [...git('cat-file', '-p', 'HEAD').matchAll(/^parent ([0-9a-f]+)$/gm)].map((match) => match[1]);
      if (parents.length === 2 && parents[1] === event.pull_request.head.sha) return required(parents[0], 'the PR base');
      return required(event.pull_request.base.sha, 'the PR base');
    }
    if (env.GITHUB_EVENT_NAME === 'merge_group') return required(event.merge_group.base_sha, 'the merge group base');
    if (env.GITHUB_EVENT_NAME === 'push' && !/^0+$/.test(event.before ?? '0')) {
      if (fetched(event.before)) return { sha: event.before, how: 'the previous head of this branch' };
      // A force-pushed train branch may have lost it. stage and main never do, and their merge base is themselves.
      if (/^refs\/heads\/(stage|main)$/.test(event.ref)) return required(event.before, 'the previous head of this branch');
    }
  }
  return mergeBase('refs/remotes/origin/stage');
}

const list = (object, key) => key.split('.').reduce((node, part) => node?.[part], object);
const leaves = (node, prefix = '') =>
  Object.entries(node).flatMap(([key, value]) =>
    value && typeof value === 'object' && !Array.isArray(value) ? leaves(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  );

/** How head's policy is looser than base's. A list the base does not have yet is new, not looser. */
export function loosened(base, head) {
  const failures = [];
  const file = `${GATES}/policy.json`;
  for (const key of new Set([...leaves(base), ...leaves(head)])) {
    const was = list(base, key);
    const now = list(head, key);
    if (!POLICY_GROWS.includes(key) && !POLICY_SHRINKS.includes(key)) failures.push(`${file}: ${key}: unknown key; give it a direction in ratchet.mjs`);
    else if (was === undefined) continue;
    else if (POLICY_GROWS.includes(key)) {
      for (const item of was.filter((entry) => !now?.includes(entry))) failures.push(`${file}: ${key}: "${item}" removed, which loosens the gate`);
    } else {
      for (const item of (now ?? []).filter((entry) => !was.includes(entry))) failures.push(`${file}: ${key}: "${item}" added, which loosens the gate`);
    }
  }
  return failures;
}

/** The entries of `head` that `base` does not already have, so each allows its growth once. */
export function newAllowances(base, head) {
  const key = (entry) => JSON.stringify([entry?.rule, entry?.count, entry?.reason]);
  const seen = base.map(key);
  return head.filter((entry) => {
    const at = seen.indexOf(key(entry));
    if (at >= 0) seen.splice(at, 1);
    return at < 0;
  });
}

/**
 * Compare the checkout at `cwd` with `base`. `lint` is this checkout's gate: the base's bad fixtures must
 * still fail at least as often with it, so a rule cannot be weakened in code without saying so here.
 */
export async function ratchet({ cwd, base, lint }) {
  const { git, tryGit } = gitIn(cwd);
  const atBase = (file) => tryGit('cat-file', '-e', `${base}:${file}`) === null ? null : git('show', `${base}:${file}`);
  const jsonAtBase = (file) => JSON.parse(atBase(file) ?? 'null');
  const read = (file) => JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8'));
  const failures = [];
  const notes = [];

  const knownBase = jsonAtBase(KNOWN_BUGS) ?? {};
  const knownHead = fs.existsSync(path.join(cwd, KNOWN_BUGS)) ? read(KNOWN_BUGS) : {};
  for (const id of Object.keys(knownHead).filter((id) => !(id in knownBase))) {
    failures.push(`${KNOWN_BUGS}: ${id} added; the list may only shrink, so fix the bug`);
  }

  const basePolicy = jsonAtBase(`${GATES}/policy.json`);
  if (!basePolicy) {
    notes.push('the base has no gates yet: policy and suppression files are new, nothing to compare them with');
    return { failures, notes };
  }
  failures.push(...loosened(basePolicy, read(`${GATES}/policy.json`)));

  const renamed = new Map(
    git('diff', '--name-status', '--find-renames', base).split('\n').filter((line) => line.startsWith('R')).map((line) => {
      const [, from, to] = line.split('\t');
      return [to, from];
    }),
  );
  const allowances = fs.existsSync(path.join(cwd, ALLOWED)) ? newAllowances(jsonAtBase(ALLOWED) ?? [], read(ALLOWED)) : [];
  const extra = {};
  for (const entry of allowances) {
    const { rule, count, reason } = entry ?? {};
    if (typeof rule !== 'string' || !Number.isInteger(count) || count < 1 || typeof reason !== 'string' || !reason.trim()) {
      failures.push(`${ALLOWED}: ${JSON.stringify(entry)}: needs "rule", a positive whole "count" and a "reason"`);
      continue;
    }
    extra[rule] = (extra[rule] ?? 0) + count;
    notes.push(`allowed growth: ${rule} +${count}: ${reason}`);
  }
  for (const [tool, gate] of Object.entries(SUPPRESSIONS)) {
    const file = `${GATES}/${tool}-suppressions.json`;
    if (atBase(`${GATES}/${gate}`) === null) continue;
    const was = jsonAtBase(file) ?? {};
    const now = read(file);
    for (const rule of new Set(Object.values(now).flatMap(Object.keys))) {
      const total = (counts) => Object.values(counts).reduce((sum, rules) => sum + (rules[rule]?.count ?? 0), 0);
      // The files that hold more than they did, for the message: their count may come from another file.
      const grown = Object.keys(now)
        .map((linted) => ({ linted, from: (was[linted] ?? was[renamed.get(linted)])?.[rule]?.count ?? 0, to: now[linted][rule]?.count ?? 0 }))
        .filter(({ from, to }) => to > from);
      const growth = total(now) - total(was);
      if (growth > (extra[rule] ?? 0)) {
        const where = grown.map(({ linted, from, to }) => `${linted} ${from} -> ${to}`).join(', ');
        failures.push(`${file}: ${rule}: ${total(was)} at the base, ${total(now)} now over all files; suppressions may only shrink. Grown: ${where}`);
        continue;
      }
      const moved = grown.reduce((sum, { from, to }) => sum + to - from, 0) - Math.max(growth, 0);
      if (moved > 0) notes.push(`${moved} ${rule} moved into ${grown.map(({ linted }) => linted).join(', ')}, review`);
    }
  }

  const expected = jsonAtBase(`${GATES}/fixtures/expect.json`) ?? {};
  for (const [name, { as, rules }] of Object.entries(expected)) {
    const problems = await lint(atBase(`${GATES}/fixtures/${name}`), as);
    for (const [rule, count] of Object.entries(rules)) {
      const found = problems.filter((problem) => problem.rule === rule).length;
      if (found < count) failures.push(`${GATES}: ${rule}: the base's ${name} fails ${count} times there and ${found} now; the gate was loosened`);
    }
  }

  const changed = git('diff', '--name-only', base, '--', GATES, 'apps/control-plane/scripts/gates.selftest.mjs');
  if (changed) notes.push(`gate files changed, review them: ${changed.split('\n').join(', ')}`);
  return { failures, notes };
}
