// Which review a change needs (docs/shipping.md, "Which review a change needs"): `none`, `one` (one reviewer, one round) or `full` (two
// reviewers). review-tier.mjs collects the facts and asks here; this file only decides, and reads nothing itself.
//   - full: a T1 file, an author outside `accounts`, or a rule that cannot be used.
//   - none: a small change (notSmall says why something is not one). Only a pull request into `stage` can be small.
//   - one:  everything else.
// The limits and the accounts are data, .github/review-rule.json, taken from the pull request's BASE commit like the path map. They are a
// file of their own because an installed core refuses a path map with a key it does not know.
import { duplicateKey, foldPath, globRegex } from './path-map.mjs';

export const RULE_FILE = '.github/review-rule.json';
/** What council-status.mjs writes into the verdict. */
export const REVIEW_WORD = { full: 'full review', one: 'one review', none: 'one review' };

// A test counts by its name, never by its folder; fixture data is JSON, text or a picture.
export const TEST_NAME = /\.(?:selftest|test|spec)\.(?:[cm]?[jt]sx?)$|(?:^|\/)selftest\.[cm]?[jt]sx?$/;
export const FIXTURE_DATA = /(?:^|\/)(?:fixtures|__fixtures__)\/.+\.(?:json|txt|csv|md|png|jpe?g|gif|webp)$/i;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v > 0;
const hasKeys = (o, keys) => isObject(o) && Object.keys(o).sort().join() === [...keys].sort().join();

/** Read the text of the rule file: { accounts: Set of user ids, small: { maxLines, maxLineChars, sampleOneIn, never: [RegExp] } }. Throws on anything it does not know. */
export function parseReviewRule(text) {
  const json = JSON.parse(text);
  if (duplicateKey(text) !== null) throw new Error('a key appears twice');
  if (!hasKeys(json, ['schema', 'accounts', 'small']) || json.schema !== 1) throw new Error('unknown schema or key');
  if (!Array.isArray(json.accounts) || !json.accounts.length || !json.accounts.every((a) => hasKeys(a, ['id', 'login']) && isCount(a.id))) throw new Error('"accounts" must be a list of { id, login }');
  const s = json.small;
  if (!hasKeys(s, ['max_lines', 'max_line_chars', 'sample_one_in', 'never']) || ![s.max_lines, s.max_line_chars, s.sample_one_in].every(isCount)) throw new Error('"small" needs its three numbers and "never"');
  if (!Array.isArray(s.never) || !s.never.length || !s.never.every((g) => typeof g === 'string' && g)) throw new Error('"small.never" must be a list of globs');
  return {
    accounts: new Set(json.accounts.map((a) => a.id)),
    small: { maxLines: s.max_lines, maxLineChars: s.max_line_chars, sampleOneIn: s.sample_one_in, never: s.never.map((g) => globRegex(g.toLowerCase())) },
  };
}

/** The added and removed lines of a patch, in runs: [{ added: [text], removed: [text] }], one per place that changed. */
export function patchRuns(patch) {
  const runs = [];
  let run = null;
  for (const line of patch.split('\n')) {
    const kind = line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : null;
    if (line[0] === '\\') continue; // "\ No newline at end of file"
    if (!kind) run = null;
    else {
      if (!run) runs.push(run = { added: [], removed: [] });
      run[kind].push(line.slice(1));
    }
  }
  return runs;
}

const CODE_LINE = /^\s*(?!\/\/|\*|\/\*)\S/;
const SKIPS = /\b(?:skip|only|todo|fixme|fails|skipIf|runIf)\s*[(.:[]|\bx(?:it|test|describe)\b/i;
// What ends a test early, hides a part of it or resets its count. A new test file needs some of these itself.
const ENDS = /\bprocess\.\w*(?:exit|abort|kill)\w*|\bexitCode\b|\/\*|\*\/|\breturn\s*;|\breturn\s*$|\b(?:failed|failures|errors)\s*(?:=(?!=)|-=|--)/i;

/** Could these added lines of a test change what the lines around them do? Only whole statements with closed brackets cannot. */
function opensOrCloses(added) {
  const last = added.filter((l) => CODE_LINE.test(l)).at(-1);
  if (last === undefined) return false;
  if (!/[;,}]\s*(?:\/\/.*)?$/.test(last)) return true;
  const depth = { '(': 0, '[': 0, '{': 0 };
  const opener = { ')': '(', ']': '[', '}': '{' };
  let ticks = 0;
  for (const c of added.join('\n')) {
    if (c in depth) depth[c]++;
    else if (c in opener && --depth[opener[c]] < 0) return true;
    else if (c === '`') ticks++;
  }
  return ticks % 2 === 1 || Object.values(depth).some((n) => n !== 0);
}

/** Why a change of a test file could weaken it, or null: a small change may add to a test and nothing else. */
function weakened(f) {
  if (f.status !== 'added' && f.status !== 'modified') return `${f.path}: a test or its data is removed or moved`;
  if (!TEST_NAME.test(f.path)) return f.status === 'modified' ? `${f.path}: the data of a test changes` : null;
  const runs = patchRuns(f.patch);
  if (runs.some((r) => r.removed.length)) return `${f.path}: a test loses or changes a line`;
  if (runs.some((r) => r.added.some((l) => SKIPS.test(l)))) return `${f.path}: a line that can switch a test off`;
  if (f.status === 'added') return null;
  return runs.some((r) => r.added.some((l) => ENDS.test(l)) || opensOrCloses(r.added)) ? `${f.path}: added lines that can change the test around them` : null;
}

/**
 * Why a change is not small, or null. <files>: every changed file as { path, from?, class, tier, status, changes }; <patches> gives the patch
 * texts, a Map by path, and is asked only when nothing else decides. A file whose lines cannot be counted from its patch is not small.
 */
export function notSmall({ files, limits, patches }) {
  if (!files.length) return 'no changed files';
  const heavy = files.find((f) => f.tier === 'T1');
  if (heavy) return `${heavy.path} is T1`;
  if (!files.every((f) => Number.isInteger(f.changes) && f.changes >= 0)) return 'the number of changed lines is not known';
  const lines = files.reduce((n, f) => n + f.changes, 0);
  if (lines > limits.maxLines) return `${lines} changed lines (a small change has at most ${limits.maxLines})`;
  const isTest = (p) => TEST_NAME.test(p) || FIXTURE_DATA.test(p);
  for (const f of files) {
    if (f.class === 'instruction') return `${f.path}: instructions that agents follow`;
    const held = [f.path, f.from].find((p) => p && !isTest(p) && limits.never.some((re) => re.test(foldPath(p))));
    if (held) return `${held}: it decides what is tested or checked`;
  }
  const texts = patches();
  for (const f of files) {
    const patch = texts.get(f.path);
    if (typeof patch !== 'string') return `${f.path}: its changed lines cannot be read`;
    const changed = patchRuns(patch).flatMap((r) => [...r.added, ...r.removed]);
    if (!changed.length || changed.length !== f.changes) return `${f.path}: its changed lines cannot be counted`;
    if (changed.some((l) => l.length > limits.maxLineChars)) return `${f.path}: a line is longer than ${limits.maxLineChars} characters`;
    const why = [f.path, f.from].some((p) => p && isTest(p)) ? weakened({ ...f, patch }) : null;
    if (why) return why;
  }
  if (files.every((f) => f.tier === 'T3')) return null; // only documentation, tests and CSS
  const tested = files.some((f) => TEST_NAME.test(f.path) && patchRuns(texts.get(f.path)).some((r) => r.added.some((l) => CODE_LINE.test(l))));
  return tested ? null : 'code without a new check in a test';
}

/** Is the small change that landed with <mergeSha> one of those that are looked at later? Decided by the merge commit, which nobody chooses. */
export const inSample = (mergeSha, oneIn) => Number.parseInt(mergeSha.slice(0, 8), 16) % oneIn === 0;
