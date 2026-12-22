#!/usr/bin/env node
// The dashboard lint gates (gates/README.md).
//   node gates/gates.mjs         check: fails on a new violation, a stale suppression or a gate that saw no file
//   node gates/gates.mjs prune   lower the suppression counts to today's violations; never adds or raises one
//   node gates/gates.mjs edges-baseline   write the edge counter's suppression file; the ratchet refuses growth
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

export const readBaseline = (tool) => JSON.parse(fs.readFileSync(path.join(here, BASELINES[tool]), 'utf8'));
export const total = (counts) => Object.values(counts).flatMap(Object.values).reduce((sum, { count }) => sum + count, 0);

/** Run every gate against its suppression file. Returns the failure lines and a one-line summary per gate. */
export async function check() {
  const failures = [];
  const summary = [];
  for (const [tool, { files, problems, allowed }] of await runAll()) {
    const actual = countProblems(problems);
    const baseline = readBaseline(tool);
    const { over, stale } = compare(actual, baseline);
    for (const { file, rule, count, allowed } of over) {
      failures.push(`${tool}: ${file}: ${rule}: ${count} found, ${allowed} suppressed`);
      for (const problem of problems.filter((entry) => entry.file === file && entry.rule === rule)) {
        failures.push(`    line ${problem.line}: ${problem.message}`);
      }
    }
    for (const { file, rule, count, allowed } of stale) {
      failures.push(`${tool}: ${file}: ${rule}: ${allowed} suppressed, only ${count} left; run "pnpm --filter @dodd/control-plane gates:prune"`);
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
    for (const [tool, { problems }] of await runAll()) {
      const next = prune(countProblems(problems), readBaseline(tool));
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
