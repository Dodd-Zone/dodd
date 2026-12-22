// Runs the dashboard's self-tests. It finds them by name, so a new page brings its self-test as a file and no list
// changes: every *.selftest.{ts,tsx,mjs} in scripts/ and e2e/fixtures/. What a test needs stands on its first line,
// in exactly this form, with one or more of the words in MARKS:
//
//   // @selftest react-server, slow
//
// `pnpm --filter @dodd/control-plane selftest` runs it. A bounded number of tests runs at a time, each with a time
// limit and without the caller's DODD_* switches (ops/scripts/lib/parallel-runner.mjs).
// coverage() compares the files Git knows with what the jobs of CI run; ops/scripts/ci-select.selftest.mjs calls it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../../packages/core-lib/src/is-main.mjs';
import { ciCommands } from '../../../ops/scripts/lib/ci-commands.mjs';
import { runBatch } from '../../../ops/scripts/lib/parallel-runner.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_IN_REPO = 'apps/control-plane';
const FOLDERS = ['scripts', 'e2e/fixtures'];
const NAME = /\.selftest\.(?:ts|tsx|mjs)$/;

export const MARKS = {
  'react-server': 'runs with --conditions=react-server',
  slow: 'starts first, so that it does not run alone at the end',
  'own-step': 'has a step of its own in ci.yml, so this runner leaves it out',
};

/** The words on a self-test's first line; throws when the line is there but not in the one form, or not first. */
export function marksOf(text) {
  const [first, ...rest] = text.split(/\r?\n/);
  const words = /^\/\/ @selftest ([a-z-]+(?:, [a-z-]+)*)$/.exec(first)?.[1].split(', ') ?? [];
  const wrong = words.length ? words.some((w) => !Object.hasOwn(MARKS, w)) : /@self-?test/i.test(first);
  if (wrong) throw new Error(`wrong first line ${JSON.stringify(first)}: write "// @selftest <word>, <word>" with words of ${Object.keys(MARKS).join(', ')}`);
  if (rest.some((line) => /^\s*\/\/\s*@self-?test/i.test(line))) throw new Error('the @selftest line must be the first line');
  return words;
}

/** Every self-test of the app folder, the slow ones first: [{ file, marks }]. Throws on a wrong first line and when there is none. */
export function findSelftests(app = APP) {
  const files = FOLDERS.flatMap((dir) => (fs.existsSync(path.join(app, dir)) ? fs.readdirSync(path.join(app, dir)) : [])
    .filter((name) => NAME.test(name)).sort().map((name) => `${dir}/${name}`));
  if (!files.length) throw new Error(`no self-test found in ${FOLDERS.join(' or ')}`);
  const found = files.map((file) => {
    try {
      return { file, marks: marksOf(fs.readFileSync(path.join(app, file), 'utf8')) };
    } catch (e) {
      throw new Error(`${file}: ${e.message}`);
    }
  });
  const slow = (t) => t.marks.includes('slow');
  return [...found.filter(slow), ...found.filter((t) => !slow(t))];
}

/** The entries for the worker pool: every self-test without a step of its own. */
export function buildSuites(app = APP) {
  return findSelftests(app).filter((t) => !t.marks.includes('own-step')).map(({ file, marks }) => ({
    name: file,
    cwd: app,
    args: [...(marks.includes('react-server') ? ['--conditions=react-server'] : []), ...(/\.tsx?$/.test(file) ? ['--import', 'tsx'] : []), file],
  }));
}

/**
 * Which of `files` (repo-relative, as Git lists them) with "selftest" in the name under apps/control-plane run in CI, and
 * how often: { files, problems }. A problem is a file that no job runs or that runs twice, a wrong first line, or no file at all.
 */
export function coverage(root, files) {
  const mine = files.filter((f) => f.startsWith(`${APP_IN_REPO}/`) && /self-?test/i.test(path.posix.basename(f)));
  if (!mine.length) return { files: mine, problems: ['Git knows no self-test of the dashboard'] };
  const runs = new Map(mine.map((f) => [f, []]));
  const add = (file, where) => runs.get(`${APP_IN_REPO}/${file}`)?.push(where);
  // Files named in a command or in a runner's list: scripts/x, ../../apps/control-plane/scripts/x or apps/control-plane/scripts/x.
  const addNamed = (text, where) => {
    for (const [word] of text.matchAll(/[\w@./-]+/g)) add(word.replace(/^(?:\.\.?\/)*(?:apps\/control-plane\/)?/, ''), where);
  };
  const problems = [];
  for (const command of ciCommands(root)) {
    const runner = /^node (ops\/scripts\/ci-parallel-[\w-]+\.mjs)$/.exec(command)?.[1];
    if (runner) addNamed(fs.readFileSync(path.join(root, runner), 'utf8'), runner);
    else if (command === 'pnpm --filter @dodd/control-plane selftest') {
      const script = JSON.parse(fs.readFileSync(path.join(root, APP_IN_REPO, 'package.json'), 'utf8')).scripts?.selftest ?? '';
      addNamed(script, 'the selftest line of package.json');
      if (!/^node scripts\/run-by-name\.mjs(?:\s|$)/.test(script)) problems.push('the selftest line of package.json does not start scripts/run-by-name.mjs (after a conflict take the version of stage)');
      else {
        try {
          for (const suite of buildSuites(path.join(root, APP_IN_REPO))) add(suite.name, 'run-by-name.mjs');
        } catch (e) {
          problems.push(e.message);
        }
      }
    } else addNamed(command, `the step "${command}"`);
  }
  // The browser specs: e2e/run.mjs finds every e2e/specs/*.spec.mjs. Its step is a named one, which ciCommands() leaves out.
  if (/^\s+run: node apps\/control-plane\/e2e\/run\.mjs\b/m.test(fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8'))) {
    for (const f of mine) if (/\/e2e\/specs\/[^/]+\.spec\.mjs$/.test(f)) runs.get(f).push('e2e/run.mjs');
  }
  for (const [file, where] of runs) {
    if (!where.length) problems.push(`${file}: no job of CI runs it`);
    else if (where.length > 1) problems.push(`${file}: runs ${where.length} times (${where.join(', ')})`);
  }
  return { files: mine, problems };
}

if (isMainModule(import.meta.url)) {
  try {
    const suites = buildSuites();
    console.log(`run-by-name: ${suites.length} self-tests found`);
    process.exitCode = await runBatch(suites, { label: 'run-by-name' });
    if (process.exitCode === 0) console.log(`run-by-name: ${suites.length}/${suites.length} passed`);
  } catch (e) {
    console.error(`run-by-name: ${e.message}`);
    process.exitCode = 1;
  }
}
