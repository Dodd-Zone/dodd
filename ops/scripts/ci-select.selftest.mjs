#!/usr/bin/env node
// Self-test for ops/scripts/ci-select.mjs and lib/ci-paths.mjs: the path map
// (unmapped selects everything, docs-only nothing), the gates in ci.yml agree
// with it (each command's own file selects its step, a job runs when any of its
// steps can), and the CLI against a temp git repo (no network).
//
//   node ops/scripts/ci-select.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CI_GROUPS, ruleFor, selectGroups } from './lib/ci-paths.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { gitIn, reusablePushRun, trainCandidate } from './lib/release-flow.mjs';
import { buildPackageSuites } from './ci-parallel-packages.mjs';
import { buildSuites, coverage } from '../../apps/control-plane/scripts/run-by-name.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SCRIPT = path.join(HERE, 'ci-select.mjs');

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};
const groups = (files) => selectGroups(files).groups.join(' ');

// --- the map
check('no changed files: no group', groups([]) === '');
check('docs-only: no group', groups(['docs/shipping.md', 'changelog/unreleased/x.md', 'CHANGELOG.md', 'README.md']) === '');
check('a .md outside the docs folders is unmapped: every group', groups(['apps/README.md']) === CI_GROUPS.join(' '));
for (const f of ['package.json', 'pnpm-lock.yaml', '.github/workflows/ci.yml', 'templates/workspace/x.md', 'modules/updates/module.yaml']) {
  check(`unmapped ${f}: every group`, groups([f]) === CI_GROUPS.join(' '), selectGroups([f]));
}
check('unmapped beside a dashboard file: still every group', groups(['apps/control-plane/app/page.tsx', 'package.json']) === CI_GROUPS.join(' '));
check('control-plane-only: every group but hooks', groups(['apps/control-plane/app/page.tsx', 'apps/control-plane/lib/x.ts']) === 'packages scripts dashboard');
check('Git paths with leading spaces or literal backslashes are not classified as docs',
  [' docs/a.md', 'docs\\a.md'].every((file) => groups([file]) === CI_GROUPS.join(' ')));
check('no group name contains another (ci.yml matches by substring)', CI_GROUPS.every((a) => CI_GROUPS.every((b) => a === b || !a.includes(b))));
check('plugins: every group', groups(['plugins/dodd/hooks/git-guard.mjs']) === CI_GROUPS.join(' '));
check('ops: every group', groups(['ops/scripts/train.mjs']) === CI_GROUPS.join(' '));
check('packages: every group', groups(['packages/core-lib/src/x.mjs']) === CI_GROUPS.join(' '));
check('the unmapped files are reported', selectGroups(['docs/a.md', 'x.txt']).unmapped.join() === 'x.txt');

// --- ci.yml: the gates
const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8').split(/\r?\n/);
const jobs = {};
let job = null;
let inJobIf = false;
for (let i = 0; i < ci.length; i++) {
  const line = ci[i];
  const head = /^ {2}([\w-]+):$/.exec(line);
  if (head) {
    job = jobs[head[1]] = { ifText: '', steps: [] };
    continue;
  }
  if (!job) continue;
  if (/^ {4}if:/.test(line)) inJobIf = true;
  else if (/^ {4}\S/.test(line)) inJobIf = false;
  if (inJobIf) job.ifText += line;
  const run = /^\s*- run: (.+)$/.exec(line);
  if (run) {
    // The gate is one of the step's own keys: the next line, or the one after a timeout-minutes.
    const GATE = /^\s+if: contains\(env\.CI_GROUPS, '(\w+)'\)$/;
    const gate = GATE.exec(ci[i + 1] ?? '') ?? (/^\s+timeout-minutes:/.test(ci[i + 1] ?? '') ? GATE.exec(ci[i + 2] ?? '') : null);
    job.steps.push({ command: run[1].trim(), group: gate?.[1] ?? null });
  }
}
const HEAVY = ['checks', 'checks-scripts', 'checks-dashboard', 'checks-dashboard-2', 'checks-dashboard-scripts'];
const ALWAYS = /^pnpm install|^pnpm -r typecheck$|ensure-native/;
// The second half of the dashboard's self-tests has two `- run:` lines only: the install and its half.
check('the five self-test jobs are found', HEAVY.every((j) => jobs[j]?.steps.length >= (j === 'checks-dashboard-2' ? 2 : 5)), Object.keys(jobs));
const jobGroups = (j) => [...jobs[j].ifText.matchAll(/contains\(needs\.changes\.outputs\.groups, '(\w+)'\)/g)].map((m) => m[1]);
// A job's gate is code == 'true' plus, when present, an OR of groups.
const jobRuns = (j, sel) => sel.length > 0 && (jobGroups(j).length === 0 || jobGroups(j).some((g) => sel.includes(g)));
for (const j of HEAVY) {
  for (const s of jobs[j].steps) {
    if (ALWAYS.test(s.command)) check(`${j}: "${s.command}" is not gated`, s.group === null, s);
    else check(`${j}: "${s.command}" is gated on a known group`, CI_GROUPS.includes(s.group), s);
  }
  const stepGroups = [...new Set(jobs[j].steps.map((s) => s.group).filter(Boolean))];
  check(`${j}: the job runs whenever one of its steps would`, jobGroups(j).length === 0 || stepGroups.every((g) => jobGroups(j).includes(g)), { job: jobGroups(j), steps: stepGroups });
  check(`${j}: needs the changes job and passes CI_GROUPS to its steps`,
    jobs[j].ifText.includes("needs.changes.result == 'success'") && ci.join('\n').includes('CI_GROUPS: ${{ needs.changes.outputs.groups }}'));
}

// Fail-safe: a change to the file a command runs selects that command.
const pkgDirs = {};
for (const top of ['packages', 'services', 'apps']) {
  for (const d of fs.readdirSync(path.join(ROOT, top))) {
    const pj = path.join(ROOT, top, d, 'package.json');
    if (fs.existsSync(pj)) pkgDirs[JSON.parse(fs.readFileSync(pj, 'utf8')).name] = `${top}/${d}`;
  }
}
for (const j of HEAVY) {
  for (const s of jobs[j].steps.filter((x) => x.group)) {
    const filter = /^pnpm --filter (\S+) (?:exec \S+ (\S+)|\S+)/.exec(s.command);
    const file = filter ? `${pkgDirs[filter[1]]}/${filter[2] ?? 'package.json'}` : s.command.split(/\s+/)[1];
    check(`changing ${file} selects "${s.command}"`, selectGroups([file]).groups.includes(s.group), { file, group: s.group });
  }
}

// Sources a command tests but does not run itself.
const stepGroup = (command) => HEAVY.flatMap((j) => jobs[j].steps).find((s) => s.command === command)?.group;
// Paths built at run time and scanned folders, which the import guard below cannot see.
for (const [file, command] of [
  ['migrations/0001-x.mjs', 'node ops/scripts/migrations.selftest.mjs'],
  ['plugins/dodd/hooks/lessons-hook.mjs', 'pnpm --filter @dodd/lessons selftest'], // spawned by the lessons selftests
  ['plugins/dodd/hooks/hooks.json', 'node packages/core-lib/src/state-layout.selftest.mjs'], // scans plugins/
  ['plugins/dodd/skills/x/SKILL.md', 'pnpm --filter @dodd/control-plane selftest --shard 1/2'], // frontmatter-safety scans plugins/
  ['migrations/0001-x.mjs', 'pnpm --filter @dodd/control-plane selftest --shard 1/2'], // and migrations/
]) {
  check(`changing ${file} selects "${command}"`, !!stepGroup(command) && selectGroups([file]).groups.includes(stepGroup(command)), { file, group: stepGroup(command) });
}

const mig = selectGroups(['migrations/0001-x.mjs']).groups;
check('migrations-only: no package or hook step runs, the script and dashboard steps do',
  HEAVY.flatMap((j) => jobs[j].steps).every((s) => !s.group || ['scripts', 'dashboard'].includes(s.group) === mig.includes(s.group)));
check('a job with no selected step is skipped', !jobRuns('checks-scripts', ['hooks']) && jobRuns('checks', ['hooks']));
check('docs-only: no self-test job runs', HEAVY.every((j) => !jobRuns(j, [])));
check('every group (a push): every job runs', HEAVY.every((j) => jobRuns(j, CI_GROUPS)));

const text = ci.join('\n');
check('PRs run Node 26 only; pushes 24 and 26', text.includes("node: ${{ fromJSON(github.event_name == 'pull_request' && '[26]' || '[24, 26]') }}"));
const workflows = path.join(ROOT, '.github', 'workflows');
const yaml = yamlLib(ROOT);
// windows.yml is for information only: on the head of a pull request evidence.mjs would count it, and a group of ci.yml's would cancel that.
const win = yaml.parse(fs.readFileSync(path.join(workflows, 'windows.yml'), 'utf8'));
check('windows.yml runs in the merge queue and by hand only', Object.keys(win.on).join() === 'merge_group,workflow_dispatch', Object.keys(win.on));
check('windows.yml has a concurrency group of its own', win.concurrency.group.startsWith('windows-'), win.concurrency.group);
check('windows.yml leaves places at the runners for ci.yml', win.jobs.windows.strategy['max-parallel'] <= 2, win.jobs.windows.strategy);
const winTests = win.jobs.windows.strategy.matrix.include.flatMap((part) => part.tests.split(' ').filter(Boolean));
check('windows.yml names only self-tests that exist', winTests.length > 0 && winTests.every((t) => fs.existsSync(path.join(ROOT, 'ops', 'scripts', `${t}.selftest.mjs`))), winTests);
const pins = {}; // an action -> the lines "commit # version" that the workflows have for it
for (const file of fs.readdirSync(workflows).filter((name) => /\.ya?ml$/.test(name))) {
  for (const [, action, pin] of fs.readFileSync(path.join(workflows, file), 'utf8').matchAll(/^[\s-]*uses:\s*([^\s.@][^\s@]*)(.*)$/gm)) (pins[action] ??= new Set()).add(pin.trim());
  const workflow = yaml.parse(fs.readFileSync(path.join(workflows, file), 'utf8'));
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const matrix = { 'ci.yml': ['checks'], 'macos-flow.yml': ['released', 'commit'] }[file]?.includes(name);
    const expected = matrix ? '${{ matrix.node }}'
      : ({ 'release-artifacts.yml': ['build', 'mac'], 'macos-flow.yml': ['build'] })[file]?.includes(name) ? '24' : '26';
    const steps = job.steps ?? [];
    // Include shell blocks and command substitutions such as $(node -p ...).
    const firstUse = steps.findIndex((step) => /(?:^|[\s(;|&])(?:node|npm|npx|pnpm)(?=\s|$)/.test(step.run ?? ''));
    if (firstUse >= 0) {
      check(`${file} / ${name} sets up Node before running it`,
        steps.slice(0, firstUse).some((step) => step.uses?.startsWith('actions/setup-node@') && step.if == null));
    }
    for (const step of steps) {
      if (!step.uses?.startsWith('actions/setup-node@')) continue;
      const version = step.with?.['node-version'];
      check(`${file} / ${name} uses Node ${expected}`, String(version) === expected, version);
    }
  }
}
check('every action is pinned to a commit, with its full version beside it',
  Object.keys(pins).length >= 7 && Object.values(pins).every((set) => [...set].every((pin) => /^@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(pin))), Object.fromEntries(Object.entries(pins).map(([k, v]) => [k, [...v]])));
check('every workflow has the same version of an action', Object.values(pins).every((set) => set.size === 1), Object.fromEntries(Object.entries(pins).map(([k, v]) => [k, [...v]])));
{
  const parsed = (file) => yaml.parse(fs.readFileSync(path.join(workflows, file), 'utf8'));
  const always = (s) => String(s?.if).replace(/\s+/g, ' ');
  const first = parsed('ci.yml').jobs.changes;
  const [select, leak] = ['Which self-tests does the change need?', 'Leak scan'].map((n) => first.steps.find((s) => s.name === n));
  check('ci.yml: the first job shows as "leak-scan" (the council looks for that name), chooses the tests and scans, the scan also after a failed choice',
    first.name === 'leak-scan' && first.if === undefined && select?.if === undefined && always(leak) === '${{ !cancelled() }}', first);
  check('ci.yml: outside a pull request the leak scan needs the denylist',
    leak?.run.trim() === 'if [ "$EVENT_NAME" != "pull_request" ]; then\n  node ops/scripts/leak-scan.mjs --require-denylist\nelse\n  node ops/scripts/leak-scan.mjs\nfi' &&
    leak.env.EVENT_NAME === '${{ github.event_name }}' && leak.env.LEAK_SCAN_DENYLIST === '${{ secrets.LEAK_SCAN_DENYLIST }}', leak);
  check('ci.yml: the leak scan reads the commit of the run itself: the checkout names no other one', Object.keys(first.steps[0].with ?? {}).join() === 'fetch-depth', first.steps[0]);
  const prText = parsed('pr-text.yml');
  const job = prText.jobs['pr-text'];
  const entry = job.steps.find((s) => s.name === 'Changelog entry');
  check('pr-text.yml: runs again when the text or the target of a pull request changes',
    ['opened', 'edited', 'reopened', 'synchronize'].every((e) => prText.on.pull_request.types.includes(e)) && job.if === undefined && job.name === undefined, prText.on);
  check('pr-text.yml: asks for the changelog entry in every pull request but the release one, also after a failed scan, with the whole history',
    always(entry) === "${{ !cancelled() && github.event.pull_request.base.ref != 'main' }}" && entry.run === 'node ops/scripts/changelog-check.mjs --base "$BASE"' &&
    entry.env.BASE === 'origin/${{ github.event.pull_request.base.ref }}' && /'skip-changelog'\)/.test(entry.env.SKIP) && job.steps[0].with?.['fetch-depth'] === 0, entry);
  const textScan = job.steps.find((s) => s.name === 'Leak scan of the PR title and body');
  check('pr-text.yml: only a fork and Dependabot, which get no secrets, are scanned without the denylist',
    textScan?.run.includes('if [ "$HEAD_REPO" = "$REPO" ] && [ "$ACTOR" != "dependabot[bot]" ]; then\n  node ops/scripts/leak-scan.mjs --require-denylist --text') &&
    textScan.env.ACTOR === '${{ github.actor }}' && textScan.env.REPO === '${{ github.repository }}' && textScan.env.HEAD_REPO === '${{ github.event.pull_request.head.repo.full_name }}', textScan);
  check('pr-text.yml: nothing leaves the check out or makes a red step green',
    Object.keys(prText.on).join() === 'pull_request' && Object.keys(prText.on.pull_request).join() === 'types' &&
    [job, ...job.steps].every((x) => x['continue-on-error'] === undefined) && entry.env.SKIP === "${{ contains(github.event.pull_request.labels.*.name, 'skip-changelog') }}", prText);
  check('no other workflow job runs the changelog check', !text.includes('changelog-check.mjs'));
}
check('pushes to train branches run CI', text.includes("branches: [main, stage, 'train/**']"));
check('the changes job may read Actions runs (train reuse) and fetches the landing\'s parents',
  /\n  changes:\n    name: leak-scan\n    runs-on: [^\n]+\n    permissions:\n      contents: read\n      actions: read\n/.test(text) && text.includes("fetch-depth: ${{ github.event_name == 'pull_request' && '0' || '2' }}"));
check('a PR is classified by its base\'s ci-select.mjs; a base without it selects every group',
  text.includes('elif git cat-file -e "$BASE:ops/scripts/ci-select.mjs" 2>/dev/null; then') &&
  text.includes('git worktree add -q --detach "$RUNNER_TEMP/ci-base" "$BASE"') &&
  text.includes('node "$RUNNER_TEMP/ci-base/ops/scripts/ci-select.mjs"') &&
  text.includes(`printf 'groups=${CI_GROUPS.join(' ')}\\ncode=true\\n' | tee -a "$GITHUB_OUTPUT"`));
check('a train push cancels the older run of the same train; stage and main never',
  /group: ci-\$\{\{ github\.event\.pull_request\.number \|\| \(github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/heads\/train\/'\) && github\.ref\) \|\| github\.sha \}\}/.test(text) &&
  /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \|\| \(github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/heads\/train\/'\)\) \}\}/.test(text));

// --- the import guard: every file a gated command loads (following relative,
// @dodd/* and @/ imports, and script paths named in string literals) must be
// mapped to that command's group, or be unmapped (which selects every group).
const CODE = /\.(mjs|cjs|js|ts|tsx|mts)$/;
const SKIP = /(^|\/)(node_modules|\.next[^/]*|dist)\//;
const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
function resolveFile(base) {
  const tries = [base, ...['.ts', '.tsx', '.mts', '.mjs', '.js', '.cjs'].map((e) => base + e),
    base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), base.replace(/\.mjs$/, '.mts'),
    ...['index.ts', 'index.tsx', 'index.mjs', 'index.js'].map((i) => path.join(base, i))];
  return tries.find((p) => CODE.test(p) && isFile(p)) ?? null;
}
const pkgJson = {};
for (const [name, dir] of Object.entries(pkgDirs)) pkgJson[name] = JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'package.json'), 'utf8'));
function resolvePackage(spec) {
  const m = /^(@dodd\/[^/]+)(\/.*)?$/.exec(spec);
  if (!m || !pkgDirs[m[1]]) return null;
  const pj = pkgJson[m[1]];
  const sub = m[2] ? `.${m[2]}` : '.';
  let target = typeof pj.exports === 'string' && sub === '.' ? pj.exports : pj.exports?.[sub];
  // A pattern ("./*.css": "./src/*/*.css"), as Node picks it: an own line wins, then the longest part before the star, then the longest key.
  if (target === undefined && pj.exports && typeof pj.exports === 'object') {
    const key = Object.keys(pj.exports).filter((k) => {
      const [before, after, more] = k.split('*');
      return after !== undefined && more === undefined && sub.length >= k.length && sub.startsWith(before) && sub.endsWith(after);
    }).sort((a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length)[0];
    if (key && typeof pj.exports[key] === 'string') target = pj.exports[key].replaceAll('*', () => sub.slice(key.indexOf('*'), sub.length - (key.length - key.indexOf('*') - 1)));
  }
  while (target && typeof target === 'object') target = target.import ?? target.default ?? target.types ?? Object.values(target)[0];
  target ??= sub === '.' ? pj.main ?? 'src/index' : sub;
  return resolveFile(path.join(ROOT, pkgDirs[m[1]], target));
}
function deps(file) {
  const text = fs.readFileSync(file, 'utf8');
  const dir = path.dirname(file);
  const out = new Set();
  const specs = [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g)].map((m) => m[1]);
  for (const s of specs) {
    let f = null;
    if (s.startsWith('.')) f = resolveFile(path.resolve(dir, s));
    else if (s.startsWith('@dodd/')) f = resolvePackage(s);
    else if (s.startsWith('@/') && rel(file).startsWith('apps/control-plane/')) f = resolveFile(path.join(ROOT, 'apps/control-plane', s.slice(2)));
    if (f) out.add(f);
  }
  // Scripts a file runs by path: string literals naming a code file, from this
  // folder, the repo root, or a `cwd:` folder the file names.
  const cwds = [dir, ROOT, ...[...text.matchAll(/cwd:\s*['"]([^'"]+)['"]/g)].map((m) => path.resolve(dir, m[1]))];
  for (const m of text.matchAll(/['"]([\w@./-]+\.(?:mjs|cjs|js|ts|tsx))['"]/g)) {
    const f = cwds.map((c) => path.resolve(c, m[1])).find(isFile);
    if (f) out.add(f);
  }
  return [...out].filter((f) => rel(f) && !rel(f).startsWith('..') && !SKIP.test(rel(f)));
}
const walkDir = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  if (SKIP.test(`${rel(p)}/`)) return [];
  return e.isDirectory() ? walkDir(p) : CODE.test(e.name) ? [p] : [];
});
// Runners that build their suite list at run time (from package.json, or by file name), which the
// static import walk cannot see. Each maps to the files it will actually run.
const suiteFiles = (suites) => suites.map((s) => (typeof s === 'string' ? path.resolve(HERE, s) : path.resolve(s.cwd, s.args.at(-1))));
const RUNTIME_SUITES = {
  'ops/scripts/ci-parallel-packages.mjs': () => suiteFiles(buildPackageSuites()),
  'apps/control-plane/scripts/run-by-name.mjs': () => suiteFiles(buildSuites()),
  'ops/scripts/ci-build.mjs': () => walkDir(path.join(ROOT, 'apps/control-plane')), // it builds the whole app
};
// Every run-time suite must resolve to a real file, or it would drop out of the guard silently.
for (const [runner, list] of Object.entries(RUNTIME_SUITES)) {
  const missing = list().filter((f) => !fs.existsSync(f) || !fs.statSync(f).isFile());
  check(`every suite ${runner} runs resolves to a file the import guard can follow`, missing.length === 0, missing.map((f) => path.relative(ROOT, f)));
}
/** The files a ci.yml command starts from. */
function roots(command) {
  const filter = /^pnpm --filter (\S+) (.+)$/.exec(command);
  if (!filter) {
    const file = command.split(/\s+/)[1];
    return [path.join(ROOT, file), ...(RUNTIME_SUITES[file]?.() ?? [])];
  }
  const dir = path.join(ROOT, pkgDirs[filter[1]]);
  const [verb, ...rest] = filter[2].split(/\s+/);
  if (verb === 'exec') return [path.join(dir, rest.at(-1))];
  if (verb === 'build') return walkDir(dir);
  const script = pkgJson[filter[1]].scripts?.[verb] ?? '';
  return [...script.matchAll(/(\S+\.(?:mjs|js|ts|tsx))/g)].map((m) => path.join(dir, m[1])).flatMap((f) => [f, ...(RUNTIME_SUITES[rel(f)]?.() ?? [])]);
}
const reach = new Map();
function closure(command) {
  const seen = new Set();
  const stack = roots(command).filter(isFile);
  check(`the import guard finds the files of "${command}"`, stack.length > 0);
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (!reach.has(f)) reach.set(f, deps(f));
    stack.push(...reach.get(f));
  }
  return seen;
}
// Pinned: the package runner's run-time suite list stays inside the guard.
{
  const pkgClosure = [...closure('node ops/scripts/ci-parallel-packages.mjs')].map(rel);
  for (const f of ['services/jobs/src/selftest.ts', 'services/mcp/src/selftest.ts', 'packages/content-index/src/selftest.ts', 'packages/core-lib/src/quotas.selftest.mjs']) {
    check(`the import guard follows the package runner into ${f}`, pkgClosure.includes(f));
  }
}
// The dashboard's self-tests are found by name, so here is where one that nobody runs is noticed. This file is a
// step of its own in ci.yml: the comparison runs even when a merge brings an old version of a list back.
{
  const known = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0');
  const { files, problems } = coverage(ROOT, known);
  check('every self-test of the dashboard runs in exactly one job', problems.length === 0, problems);
  console.log(`dashboard self-tests: Git knows ${files.length}, ${buildSuites().length} of them run by name`);
  const nav = 'apps/control-plane/scripts/nav.selftest.ts';
  check('the import guard follows the runner by name into a self-test', [...closure('pnpm --filter @dodd/control-plane selftest --shard 1/2')].map(rel).includes(nav));
  check('a new self-test of the dashboard selects its job', selectGroups(['apps/control-plane/scripts/new-page.selftest.ts']).groups.includes(stepGroup('pnpm --filter @dodd/control-plane selftest --shard 1/2')));
}
const gaps = new Map();
for (const j of HEAVY) {
  for (const s of jobs[j].steps.filter((x) => x.group)) {
    for (const f of closure(s.command)) {
      const rule = ruleFor(rel(f));
      if (rule && !rule.groups.includes(s.group)) {
        const key = `${rule.glob} lacks ${s.group}`;
        if (!gaps.has(key)) gaps.set(key, `${rel(f)} <- ${s.command}`);
      }
    }
  }
}
check('every file a gated command loads selects that command\'s group', gaps.size === 0, Object.fromEntries(gaps));

// --- the CLI
const cli = (args, env = {}) => {
  const out = path.join(tmp, `out-${Math.random().toString(36).slice(2)}`);
  const base = { ...process.env, GITHUB_OUTPUT: out };
  for (const k of ['EVENT', 'BASE', 'HEAD']) delete base[k];
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: 'utf8', env: { ...base, ...env } });
  return { status: r.status, out: r.stdout + r.stderr, file: fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '' };
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-select-'));
const repo = path.join(tmp, 'repo');
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const put = (rel, s) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), s);
};
try {
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'stage');
  git('config', 'core.quotepath', 'true');
  put('ops/scripts/a.mjs', 'a\n');
  put('docs/a.md', 'a\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  put('docs/a.md', 'b\n');
  git('commit', '-q', '-am', 'docs');
  const docs = git('rev-parse', 'HEAD');
  let r = cli([], { EVENT: 'pull_request', BASE: base, HEAD: docs });
  check('CLI, docs-only PR: groups=none code=false in GITHUB_OUTPUT', r.status === 0 && r.file === 'groups=none\ncode=false\n', r);
  put('docs/naïve.md', '# Unicode filename\n');
  git('add', 'docs');
  git('commit', '-qm', 'Docs with a Unicode filename');
  r = cli([], { EVENT: 'pull_request', BASE: docs, HEAD: git('rev-parse', 'HEAD') });
  check('CLI, a non-ASCII docs path remains docs-only with core.quotePath=true', r.status === 0 && r.file === 'groups=none\ncode=false\n', r);
  git('mv', 'ops/scripts/a.mjs', 'apps-moved.mjs');
  git('commit', '-q', '-m', 'move');
  r = cli([], { EVENT: 'pull_request', BASE: base, HEAD: git('rev-parse', 'HEAD') });
  check('CLI, a rename counts both paths (the unmapped new one: every group)', r.status === 0 && r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = cli([], { EVENT: 'push' });
  check('CLI, a push: every group', r.status === 0 && r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = cli(['--files', ' migrations\\a.mjs ']);
  check('CLI --files normalizes Windows separators and surrounding spaces', r.status === 0 && /groups=scripts dashboard\ncode=true/.test(r.out), r);
  r = cli([], { EVENT: 'pull_request', BASE: base, HEAD: '0'.repeat(40) });
  check('CLI, an unreadable diff fails the job', r.status !== 0 && !r.file, r);
  r = cli([], { EVENT: 'pull_request' });
  check('CLI, a PR without SHAs is a usage error', r.status === 2, r);

  // The whole pull request counts, not its last push: red code followed by a commit of text must never run nothing and be green.
  const here = git('rev-parse', '--abbrev-ref', 'HEAD');
  const chooses = (from, to) => cli([], { EVENT: 'pull_request', BASE: from, HEAD: to });
  const migration = (r) => r.status === 0 && /groups=scripts dashboard\ncode=true/.test(r.file);
  git('checkout', '-q', '-b', 'code-then-text', docs);
  put('migrations/a.mjs', 'red\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'code');
  const code = git('rev-parse', 'HEAD');
  put('docs/a.md', 'c\n');
  git('commit', '-q', '-am', 'text');
  check('CLI, a commit of text after one of code: the groups of the code', migration(chooses(docs, git('rev-parse', 'HEAD'))), chooses(docs, git('rev-parse', 'HEAD')));
  // A forced push: another history with the same code, and the base has moved on meanwhile.
  git('reset', '-q', '--soft', docs);
  git('commit', '-q', '-m', 'one commit, pushed over the two');
  const forced = git('rev-parse', 'HEAD');
  put('docs/a.md', 'd\n');
  git('commit', '-q', '-am', 'text again');
  check('CLI, after a forced push: the groups of the code', migration(chooses(docs, git('rev-parse', 'HEAD'))) && git('merge-base', forced, code) === docs);
  // On top of another pull request's branch: its own change, and all of both once the base is stage.
  git('checkout', '-q', '-b', 'on-top', code);
  put('docs/b.md', 'b\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'text on top');
  const top = git('rev-parse', 'HEAD');
  check('CLI, a pull request of text on top of a branch with code: nothing against that branch, the groups of the code against stage',
    chooses(code, top).file === 'groups=none\ncode=false\n' && migration(chooses(docs, top)), [chooses(code, top), chooses(docs, top)]);
  git('checkout', '-q', here);

  // A train landing on stage: stub gh answers the train run (DODD_GH_BIN).
  put('.github/workflows/ci.yml', 'jobs:\n  checks:\n    steps:\n      - run: node ok.mjs\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'ci');
  const stage = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'train/7');
  put('apps/control-plane/x.ts', 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'pr');
  git('checkout', '-q', '-b', 'tr', stage);
  git('merge', '-q', '--no-ff', '-m', 'Merge #5 (abc) into train/7', 'train/7');
  const trainHead = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'stage');
  git('merge', '-q', '--no-ff', '-m', 'Merge train/7: #5', trainHead);
  const landing = git('rev-parse', 'HEAD');
  const stub = path.join(tmp, 'gh-stub.mjs');
  fs.writeFileSync(stub, [
    "const a = process.argv.slice(2);",
    "const mode = process.env.STUB_MODE;",
    "if (mode === 'down') { process.stderr.write('gh: no network\\n'); process.exit(1); }",
    "if (a[1].includes('/workflows/ci.yml/runs?')) {",
    "  const q = new URLSearchParams(a[1].split('?')[1]);",
    "  const ok = mode !== 'failure';",
    "  const group = q.get('event') === 'merge_group';",
    "  const hit = q.get('head_sha') === (group ? process.env.STUB_GROUP : process.env.STUB_TRAIN);",
    "  console.log(JSON.stringify({ workflow_runs: hit ? [{ id: 3, run_attempt: 1, path: '.github/workflows/ci.yml', event: q.get('event'), head_branch: group ? (process.env.STUB_GROUP_BRANCH || 'gh-readonly-queue/stage/pr-9-abc') : q.get('branch'), head_sha: q.get('head_sha'), status: 'completed', conclusion: ok ? 'success' : 'failure' }] : [] }));",
    "} else console.log(JSON.stringify({ jobs: [{ head_sha: process.env.STUB_GROUP || process.env.STUB_TRAIN, status: 'completed', conclusion: 'success', steps: [{ name: 'Run node ok.mjs', status: 'completed', conclusion: 'success' }] }] }));",
  ].join('\n'));
  const land = (sha, extra = {}) => cli([], { EVENT: 'push', REF: 'refs/heads/stage', SHA: sha, REPO: 'o/r', GH_TOKEN: 'x', DODD_GH_BIN: stub, STUB_TRAIN: trainHead, ...extra });
  r = land(landing);
  check('CLI, a train landing on stage with a passed train run: no self-tests', r.status === 0 && r.file === 'groups=none\ncode=false\n' && /train\/7 passed/.test(r.out), r);
  r = land(landing, { STUB_MODE: 'failure' });
  check('CLI, a train landing whose train run failed: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = land(landing, { STUB_MODE: 'down' });
  check('CLI, a train landing when gh fails: full suite', r.status === 0 && r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = land(landing, { REF: 'refs/heads/main' });
  check('CLI, the same commit pushed to main: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  put('extra.txt', 'drift\n');
  git('add', '-A');
  git('commit', '-q', '--amend', '--no-edit');
  r = land(git('rev-parse', 'HEAD'));
  check('CLI, a landing whose tree differs from the train head: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = land(trainHead);
  check('CLI, a train head pushed to stage as is (fast-forward): no self-tests', r.file === 'groups=none\ncode=false\n', r);
  // release.mjs --prepare: the stage run, else the train run of the same tree.
  const g = gitIn(repo);
  const env = { ...process.env, GH_TOKEN: 'x', DODD_GH_BIN: stub, STUB_TRAIN: trainHead };
  check('trainCandidate: a landing names the train head; an ordinary commit nothing',
    JSON.stringify(trainCandidate(g, landing)) === JSON.stringify({ branch: 'train/7', sha: trainHead }) && trainCandidate(g, stage) === null);
  check('reusablePushRun: no stage run, so the train run of the same tree',
    JSON.stringify(reusablePushRun({ g, repo: 'o/r', sha: landing, commands: ['node ok.mjs'], env })) === JSON.stringify({ branch: 'train/7', sha: trainHead }));
  check('reusablePushRun: a command the train run did not pass: nothing',
    reusablePushRun({ g, repo: 'o/r', sha: landing, commands: ['node ok.mjs', 'node other.mjs'], env }) === null);
  // A merge-queue landing (docs/shipping.md, "Landing: merge queue"): the queue fast-forwards stage to the
  // merge-group commit it tested, so the group's own passed run covers the push.
  put('queued.txt', 'queued\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'Merge pull request #9 from o/x');
  const queued = git('rev-parse', 'HEAD');
  const group = { STUB_GROUP: queued, STUB_TRAIN: '' };
  r = land(queued, group);
  check('CLI, a merge-queue landing with a passed merge-group run of that commit: no self-tests', r.status === 0 && r.file === 'groups=none\ncode=false\n' && /merge-queue landing/.test(r.out), r);
  r = land(queued, { ...group, STUB_MODE: 'failure' });
  check('CLI, a merge-queue landing whose group run failed: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = land(queued, { ...group, STUB_GROUP_BRANCH: 'feature/x' });
  check('CLI, a merge_group-event run on a branch outside gh-readonly-queue/stage/: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = land(queued, { STUB_GROUP: 'f'.repeat(40), STUB_TRAIN: '' });
  check('CLI, no merge-group run for that commit: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  r = land(queued, { ...group, REF: 'refs/heads/main' });
  check('CLI, the same commit pushed to main: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
  check('reusablePushRun: the merge-group run of the same commit (release.mjs --prepare)',
    JSON.stringify(reusablePushRun({ g, repo: 'o/r', sha: queued, commands: ['node ok.mjs'], env: { ...env, ...group } })) === JSON.stringify({ branch: 'stage', sha: queued, event: 'merge_group' }));
  check('reusablePushRun: a command the group run did not pass: nothing',
    reusablePushRun({ g, repo: 'o/r', sha: queued, commands: ['node ok.mjs', 'node other.mjs'], env: { ...env, ...group } }) === null);
  r = land(stage);
  check('CLI, an ordinary stage push: full suite', r.file === `groups=${CI_GROUPS.join(' ')}\ncode=true\n`, r);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`ci-select selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
