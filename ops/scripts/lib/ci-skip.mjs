// The tests a CI run leaves out: CI_SKIP, a JSON list of names that ci-select.mjs makes for a pull request (lib/ci-tests.mjs).
// It names what is left out, never what runs, so a test that nobody told ci-select.mjs about always runs. No list, or one that
// cannot be read, leaves nothing out. The list is taken out of the environment: a test that starts a runner of its own gets a
// whole one.
import { runBatch } from './parallel-runner.mjs';

let taken = null;

/** The names to leave out. Reads and removes CI_SKIP the first time. */
export function skipList(env = process.env) {
  if (env === process.env && taken) return taken;
  const text = env.CI_SKIP ?? '';
  delete env.CI_SKIP;
  let names = [];
  if (text.trim()) {
    try {
      names = JSON.parse(text);
      if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) throw new Error('not a list of names');
    } catch (e) {
      console.error(`ci-skip: CI_SKIP cannot be read (${e.message}), so nothing is left out`);
      names = [];
    }
  }
  const set = new Set(names);
  if (env === process.env) taken = set;
  return set;
}

const nameOf = (suite) => (typeof suite === 'string' ? suite : suite.name);

/** { run, left }: the suites of a list that run, and the names of those left out. */
export function chosen(list, skip = skipList()) {
  return { run: list.filter((s) => !skip.has(nameOf(s))), left: list.map(nameOf).filter((n) => skip.has(n)) };
}

/** runBatch() without the suites this run leaves out. All of them left out is a pass; an empty list is still an error. */
export async function runChosen(list, options, skip = skipList()) {
  const { run, left } = chosen(list, skip);
  if (left.length) console.log(`${options.label}: ${left.length} of ${list.length} left out: not near the change, so the merge queue runs them`);
  return left.length && !run.length ? 0 : runBatch(run, options);
}

/** True, with a line in the log, when a single step of CI (a build, a smoke test) is left out. */
export function stepLeftOut(name, skip = skipList()) {
  if (skip.has(name)) console.log(`${name}: left out: not near the change, so the merge queue runs it`);
  return skip.has(name);
}
