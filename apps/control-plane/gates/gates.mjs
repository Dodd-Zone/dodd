#!/usr/bin/env node
// The dashboard lint gates (gates/README.md).
//   node gates/gates.mjs         check: fails on a new violation, a stale suppression or a gate that saw no file
//   node gates/gates.mjs prune   lower the suppression counts to today's violations, and move moved ones;
//                                no rule's total ever rises
//   node gates/gates.mjs edges-baseline   write the edge counter's suppression file; the ratchet refuses growth
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import stylelint from 'stylelint';
import { colouredEdges, inlineEdges } from './edges.mjs';
import { ratchet, resolveBase } from './ratchet.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../../..');
export const policy = JSON.parse(fs.readFileSync(path.join(here, 'policy.json'), 'utf8'));
export const BASELINES = { eslint: 'eslint-suppressions.json', stylelint: 'stylelint-suppressions.json', edges: 'edges-suppressions.json' };

const relative = (file) => path.relative(ROOT, file).replaceAll('\\', '/');
const eslint = () => new ESLint({ cwd: ROOT, overrideConfigFile: path.join(here, 'eslint.gates.mjs') });
const styleOptions = () => ({ cwd: ROOT, configFile: path.join(here, 'stylelint.gates.mjs'), ignoreDisables: true });

/** { file, rule, line, message } from ESLint results. A parse error has no rule and is never suppressible. */
const fromEslint = (results) =>
  results.flatMap((result) =>
    result.messages
      .filter((message) => message.severity === 2 || message.fatal)
      .map((message) => ({ file: relative(result.filePath), rule: message.ruleId ?? 'parse-error', line: message.line, message: message.message })),
  );

const fromStylelint = ({ results }) =>
  results.flatMap((result) => {
    const file = relative(result.source);
    if (result.invalidOptionWarnings.length) throw new Error(`stylelint config: ${result.invalidOptionWarnings[0].text}`);
    return result.warnings.map((warning) => ({ file, rule: warning.rule, line: warning.line, message: warning.text }));
  });

/** Lint a text as if it were <file> (repo-relative): what the self-test and the ratchet feed fixtures through. */
export async function lintText(code, file) {
  const filePath = path.join(ROOT, file);
  if (file.endsWith('.css')) {
    const style = fromStylelint(await stylelint.lint({ ...styleOptions(), code, codeFilename: filePath }));
    return [...style, ...colouredEdges(code, file, policy.edges).problems];
  }
  return fromEslint(await eslint().lintText(code, { filePath }));
}

/** Disable comments that name a gate rule, or no rule at all. They have no effect, so they only mislead. */
export function disableComments(text, tool) {
  const found = [];
  const pattern = new RegExp(`(?:/\\*|//)\\s*${tool}-disable(?:-next-line|-line)?(?![\\w-])([^\\n]*)`, 'g');
  for (const match of text.matchAll(pattern)) {
    const named = match[1].split('*/')[0].split(' -- ')[0].split(',').map((name) => name.trim()).filter(Boolean);
    if (tool === 'stylelint' || !named.length || named.some((name) => name.startsWith('dodd/') || name === 'no-restricted-imports')) {
      found.push({ line: text.slice(0, match.index).split('\n').length, message: `${tool}-disable cannot switch a gate off; remove it` });
    }
  }
  return found;
}

/** Each gate must see at least one file under each of its roots. */
function requireFiles(gate, files, roots) {
  for (const root of roots) {
    if (!files.some((file) => file.startsWith(`${root}/`))) throw new Error(`${gate}: found no files under ${root}; a gate that checks nothing fails`);
  }
}

export async function runEslint(code = policy.code) {
  const results = await eslint().lintFiles(code.roots).catch((error) => {
    throw new Error(`eslint: found no files or could not run: ${error.message}`);
  });
  const files = results.map((result) => relative(result.filePath));
  requireFiles('eslint', files, code.roots);
  return { files, problems: fromEslint(results) };
}

export async function runStylelint(css = policy.css) {
  const globs = [...css.roots.map((root) => `${root}/**/*.css`), ...css.ignores.map((glob) => `!${glob}`)];
  const outcome = await stylelint.lint({ ...styleOptions(), files: globs, allowEmptyInput: true });
  const files = outcome.results.map((result) => relative(result.source));
  requireFiles('stylelint', files, css.roots);
  return { files, problems: fromStylelint(outcome) };
}

/** The coloured left edges (P1) in the stylesheets and code files the two linters read. */
export function edgesIn(styles, code, rules = policy.edges) {
  requireFiles('edges', styles, policy.css.roots);
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const found = styles.map((file) => colouredEdges(read(file), file, rules));
  return {
    files: styles,
    problems: [...found.flatMap((entry) => entry.problems), ...code.flatMap((file) => inlineEdges(read(file), file))],
    allowed: found.reduce((sum, entry) => sum + entry.allowed, 0),
  };
}

/** Every gate's files and problems, by the name of its suppression file. */
export async function runAll() {
  const style = await runStylelint();
  const code = await runEslint();
  return Object.entries({ stylelint: style, eslint: code, edges: edgesIn(style.files, code.files) });
}

/** { file: { rule: { count } } }, the format both linters write. */
export function countProblems(problems) {
  const counts = {};
  for (const { file, rule } of problems) {
    ((counts[file] ??= {})[rule] ??= { count: 0 }).count += 1;
  }
  return counts;
}

export function compare(actual, baseline) {
  const over = [];
  const stale = [];
  for (const file of new Set([...Object.keys(actual), ...Object.keys(baseline)])) {
    for (const rule of new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(baseline[file] ?? {})])) {
      const count = actual[file]?.[rule]?.count ?? 0;
      const allowed = baseline[file]?.[rule]?.count ?? 0;
      if (count > allowed) over.push({ file, rule, count, allowed });
      if (count < allowed) stale.push({ file, rule, count, allowed });
    }
  }
  return { over, stale };
}

const gitIn = (cwd) => (...args) => execFileSync('git', ['--literal-pathspecs', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
/** What the working tree is compared with: the merge base with stage, or HEAD where there is none. */
const startOf = (git) => {
  try {
    return git('merge-base', 'HEAD', 'origin/stage').trim();
  } catch {
    return 'HEAD';
  }
};

/** Says whether a problem sits on a line added or edited since the merge base, uncommitted work included. */
export function changedLines(files, cwd = ROOT) {
  const changed = new Set();
  try {
    const git = gitIn(cwd);
    let file;
    for (const line of git('diff', '-U0', '--no-prefix', '--no-ext-diff', '--no-color', startOf(git), '--', ...files).split('\n')) {
      if (line.startsWith('+++ ')) file = line.slice(4).replace(/\t$/, '');
      const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (hunk) for (let n = Number(hunk[1]), end = n + Number(hunk[2] ?? 1); n < end; n += 1) changed.add(`${file}:${n}`);
    }
    // A file git does not track yet is new as a whole.
    for (const added of git('ls-files', '--others', '--exclude-standard', '-z', '--', ...files).split('\0')) changed.add(added);
  } catch {
    // Without git history the lines keep their file order.
  }
  return ({ file, line }) => changed.has(file) || changed.has(`${file}:${line}`);
}

/** [old, new] for each file git sees as renamed since the merge base. It does not see an unstaged rename. */
export function renamedFiles(cwd = ROOT) {
  const renames = [];
  try {
    const git = gitIn(cwd);
    const fields = git('diff', '--name-status', '--find-renames', '-z', startOf(git)).split('\0');
    for (let i = 0; i + 1 < fields.length; i += fields[i].startsWith('R') ? 3 : 2) {
      if (fields[i].startsWith('R')) renames.push([fields[i + 1], fields[i + 2]]);
    }
  } catch {
    // No git history: no renames to carry.
  }
  return renames;
}

/** The baseline with each renamed file's counts under its new name. The totals do not change. */
export function carryRenames(baseline, renames) {
  const next = { ...baseline };
  for (const [from, to] of renames) {
    if (!next[from] || next[to]) continue;
    next[to] = next[from];
    delete next[from];
  }
  return next;
}

/** Files git does not track yet. A file renamed without "git mv" or "git add" is one, so git sees no rename. */
export function untrackedFiles(cwd = ROOT) {
  try {
    return new Set(gitIn(cwd)('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean));
  } catch {
    return new Set();
  }
}

/** Says so when a counted file is gone and an untracked file has violations: probably an unstaged rename. */
export function unstagedRename(actual, baseline, untracked, exists = (file) => fs.existsSync(path.join(ROOT, file))) {
  const gone = Object.keys(baseline).filter((file) => !exists(file));
  const added = Object.keys(actual).filter((file) => !baseline[file] && untracked.has(file));
  return gone.length && added.length
    ? `${gone.join(', ')} is gone and ${added.join(', ')} is untracked: if this is a rename, stage it first ("git add"), then run "${PRUNE}"`
    : null;
}

/** What to do instead, for the rules whose own message does not say. */
const INSTEAD = {
  'color-no-hex': 'Use a token from a tokens.css: var(--...).',
  'color-named': 'Use a token from a tokens.css: var(--...).',
  'function-disallowed-list': 'Use a token from a tokens.css: var(--...).',
  'no-unknown-custom-properties': 'Use a custom property that a tokens.css or this file defines.',
  'selector-disallowed-list': 'Style a component from components/ui or @dodd/ui, or name the class dodd-*.',
};
const LISTED = 10;
const PRUNE = 'pnpm --filter @dodd/control-plane gates:prune';

/** The failure lines for one count that is over: how far, what to use, and at most ten places, changed ones first. */
export function describeOver(tool, { file, rule, count, allowed }, problems, isChanged) {
  const hits = problems.toSorted((a, b) => Number(isChanged(b)) - Number(isChanged(a)) || a.line - b.line);
  const advice = INSTEAD[rule] ?? hits[0].message;
  const lines = [`${tool}: ${file}: ${rule}: ${count - allowed} over (${count} found, ${allowed} suppressed). ${advice}`];
  for (const hit of hits.slice(0, LISTED)) {
    lines.push(`    line ${hit.line}${isChanged(hit) ? ' (changed)' : ''}${hit.message === advice ? '' : `: ${hit.message}`}`);
  }
  if (hits.length > LISTED) lines.push(`    ... and ${hits.length - LISTED} more in this file`);
  return lines;
}

export function prune(actual, baseline) {
  const next = {};
  for (const file of Object.keys(baseline).sort()) {
    for (const [rule, { count }] of Object.entries(baseline[file])) {
      const left = Math.min(count, actual[file]?.[rule]?.count ?? 0);
      if (left > 0) (next[file] ??= {})[rule] = { count: left };
    }
  }
  return next;
}

const ruleTotal = (counts, rule) => Object.values(counts).reduce((sum, rules) => sum + (rules[rule]?.count ?? 0), 0);

/** prune, and where a rule's total did not grow, move its counts to the files that hold the violations now. */
export function rebalance(actual, baseline) {
  const next = prune(actual, baseline);
  const moved = [];
  for (const [file, rules] of Object.entries(actual)) {
    for (const [rule, { count }] of Object.entries(rules)) {
      const kept = next[file]?.[rule]?.count ?? 0;
      if (count <= kept || ruleTotal(actual, rule) > ruleTotal(baseline, rule)) continue;
      (next[file] ??= {})[rule] = { count };
      moved.push(`${count - kept} ${rule} moved into ${file}, review`);
    }
  }
  return { next: Object.fromEntries(Object.keys(next).sort().map((file) => [file, next[file]])), moved };
}

export const readBaseline = (tool) => JSON.parse(fs.readFileSync(path.join(here, BASELINES[tool]), 'utf8'));
export const total = (counts) => Object.values(counts).flatMap(Object.values).reduce((sum, { count }) => sum + count, 0);

/** Run every gate against its suppression file. Returns the failure lines and a one-line summary per gate. */
export async function check({ results, baselineOf = readBaseline, renames = renamedFiles(), untracked = untrackedFiles() } = {}) {
  const failures = [];
  const summary = [];
  for (const [tool, { files, problems, allowed }] of results ?? (await runAll())) {
    const actual = countProblems(problems);
    const baseline = baselineOf(tool);
    const moved = renames.filter(([from, to]) => baseline[from] && !baseline[to]);
    for (const [from, to] of moved) failures.push(`${tool}: ${from}: renamed to ${to}; run "${PRUNE}" to move its counts`);
    const carried = carryRenames(baseline, moved);
    const unstaged = unstagedRename(actual, carried, untracked);
    if (unstaged) failures.push(`${tool}: ${unstaged}`);
    const { over, stale } = compare(actual, carried);
    const isChanged = over.length ? changedLines(over.map(({ file }) => file)) : null;
    for (const entry of over) {
      const hits = problems.filter((problem) => problem.file === entry.file && problem.rule === entry.rule);
      failures.push(...describeOver(tool, entry, hits, isChanged));
      if (ruleTotal(actual, entry.rule) <= ruleTotal(carried, entry.rule)) {
        failures.push(`    the total did not grow: if this code only moved here, run "${PRUNE}" to move its count`);
      }
    }
    for (const { file, rule, count, allowed } of stale) {
      failures.push(`${tool}: ${file}: ${rule}: ${allowed} suppressed, only ${count} left; merge the latest stage, then run "${PRUNE}"`);
    }
    for (const file of tool === 'edges' ? [] : files) {
      for (const { line, message } of disableComments(fs.readFileSync(path.join(ROOT, file), 'utf8'), tool)) {
        failures.push(`${tool}: ${file}: line ${line}: ${message}`);
      }
    }
    const edges = tool === 'edges' ? ` (${problems.filter((problem) => problem.onRow).length} of ${problems.length} found mark a selected or active row), ${allowed} allowed selected-row bars` : '';
    summary.push(`${tool}: ${files.length} files, ${total(baseline)} suppressed violations${edges}`);
  }
  return { failures, summary };
}

/** The ratchet against the merge base, as failure lines and notes. No base is a failure. */
export async function compareWithBase(env = process.env) {
  try {
    const { sha, how } = resolveBase({ cwd: ROOT, env });
    const { failures, notes } = await ratchet({ cwd: ROOT, base: sha, lint: lintText });
    return { failures, notes: [`ratchet: compared with ${sha.slice(0, 12)} (${how})`, ...notes] };
  } catch (error) {
    return { failures: [`ratchet: ${error.message}`], notes: [] };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2] ?? 'check';
  if (command === 'prune') {
    const renames = renamedFiles();
    for (const [tool, { problems }] of await runAll()) {
      const actual = countProblems(problems);
      const baseline = carryRenames(readBaseline(tool), renames);
      const unstaged = unstagedRename(actual, baseline, untrackedFiles());
      if (unstaged) {
        console.error(`${tool}: ${unstaged}`);
        process.exit(1);
      }
      const { next, moved } = rebalance(actual, baseline);
      for (const note of moved) console.log(note);
      fs.writeFileSync(path.join(here, BASELINES[tool]), `${JSON.stringify(next, null, 2)}\n`);
      console.log(`${tool}: ${total(next)} suppressed violations`);
    }
  } else if (command === 'edges-baseline') {
    const { problems } = Object.fromEntries(await runAll()).edges;
    const counts = countProblems(problems);
    const sorted = Object.fromEntries(Object.keys(counts).sort().map((file) => [file, counts[file]]));
    fs.writeFileSync(path.join(here, BASELINES.edges), `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`edges: ${total(sorted)} coloured left edges, ${problems.filter((problem) => problem.onRow).length} of them on a selected or active row`);
  } else if (command === 'check') {
    const { failures, summary } = await check();
    const base = await compareWithBase();
    failures.push(...base.failures);
    console.log([...summary, ...base.notes].join('\n'));
    if (failures.length) {
      console.error(failures.join('\n'));
      process.exit(1);
    }
  } else {
    console.error('usage: gates.mjs [check|prune|edges-baseline]');
    process.exit(2);
  }
}
