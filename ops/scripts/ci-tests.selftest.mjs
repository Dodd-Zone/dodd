#!/usr/bin/env node
// Self-test for the choice of tests in a pull request: lib/affected.mjs (the graph, on a small made-up repository),
// lib/ci-tests.mjs (this repository's tests, on the checkout) and lib/ci-skip.mjs (how the runners read the list).
// The rule behind every check: a doubt makes a test run, it never leaves one out.
//
//   node ops/scripts/ci-tests.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chain, createGraph, mentions, reached } from './lib/affected.mjs';
import { chosen, runChosen, skipList } from './lib/ci-skip.mjs';
import { ALWAYS, affectedTests, chainTo, listTests, readFrom, repoGraph, runnerSuites } from './lib/ci-tests.mjs';
import { partsWorth, shard } from '../../apps/control-plane/e2e/lib/shard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let passed = 0;
let failed = 0;
const check = (name, cond, detail) => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${JSON.stringify(detail)}`}`);
  }
};

// --- the graph
const REPO = {
  'package.json': '{ "name": "repo" }',
  'packages/kit/package.json': JSON.stringify({ name: '@x/kit', exports: { '.': './src/index.ts', './*.css': './src/*/*.css', './*': './src/*/index.ts' } }),
  'packages/kit/src/index.ts': "export { size } from './size.js';\n",
  'packages/kit/src/size.ts': 'export const size = 1;\n',
  'packages/kit/src/button/index.ts': "import './button.css';\n",
  'packages/kit/src/button/button.css': "@import './colours.css';\n",
  'packages/kit/src/button/colours.css': '',
  'web/lib/data.ts': "import { size } from '@x/kit';\n// import './never.ts'\nexport const run = () => spawn('scripts/tool.mjs');\n",
  'web/lib/never.ts': '',
  'web/app/layout.tsx': "import '@x/kit/button.css';\n",
  'web/app/(home)/page.tsx': "import { run } from '@/lib/data';\n",
  'web/app/items/[id]/page.tsx': "import Row from '@/components/Row';\n",
  'web/components/Row.tsx': "export default () => fetch(`/api/items/${id}`);\n",
  'web/app/api/items/[id]/route.ts': "import '@/lib/store';\n",
  'web/lib/store.ts': '',
  'web/tests/items.spec.mjs': "await page.goto('/items/7');\n",
  'web/tests/scan.test.mjs': "for (const f of fs.readdirSync(path.join(ROOT, 'docs'))) read(f);\nconst word = 'web';\n",
  'docs/a/b.md': '',
  'scripts/tool.mjs': "import './part.mjs';\n",
  'scripts/part.mjs': '',
  'scripts/tool.test.mjs': "spawnSync(process.execPath, [path.join(HERE, 'tool.mjs')]);\n",
};
const small = (repo = REPO) => createGraph({ files: Object.keys(repo), read: (f) => repo[f] ?? '', aliases: { '@/': 'web/' }, routes: [{ folder: 'web/app', api: /^route\.ts$/, page: /^page\.tsx$/ }] });
const g = small();
const behind = (entry, options) => [...g.behind([entry], options).keys()].sort();
check('imports are followed: relative, an alias and a package through its exports', ['packages/kit/src/index.ts', 'packages/kit/src/size.ts', 'web/lib/data.ts'].every((f) => behind('web/app/(home)/page.tsx').includes(f)), behind('web/app/(home)/page.tsx'));
check('a stylesheet of a package with a pattern, and what it imports', behind('web/app/layout.tsx').includes('packages/kit/src/button/colours.css'), behind('web/app/layout.tsx'));
{
  const repo = { ...REPO, 'web/package.json': '{ "name": "web" }', 'web/tests/inline.test.mjs': `spawnSync(process.execPath, ["-e", "import('./lib/store.ts')"]);\n` };
  check('a program written into a test imports from the folder of the package', small(repo).behind(['web/tests/inline.test.mjs']).has('web/lib/store.ts'), [...small(repo).behind(['web/tests/inline.test.mjs']).keys()]);
}
check('a line of comment names nothing', !behind('web/app/(home)/page.tsx').includes('web/lib/never.ts'));
check('a script that a test starts by its name counts, with its own imports', behind('scripts/tool.test.mjs').includes('scripts/part.mjs'), behind('scripts/tool.test.mjs'));
check('a script that product code only names does not count, unless the caller says so', !behind('web/app/(home)/page.tsx').includes('scripts/tool.mjs') && behind('web/app/(home)/page.tsx', { strings: () => true }).includes('scripts/tool.mjs'));
const scan = g.behind(['web/tests/scan.test.mjs']);
check('a test that lists a folder stands on every file below it, a new one too', reached(scan, 'docs/a/b.md') === 'docs/' && reached(scan, 'docs/new.md') === 'docs/');
check('a single word that is also a folder is not taken for one', reached(scan, 'web/lib/store.ts') === null, [...scan.keys()]);
check('the page behind an address, with [id]', g.pagesNamedIn(['web/tests/items.spec.mjs']).join() === 'web/app/items/[id]/page.tsx', g.pagesNamedIn(['web/tests/items.spec.mjs']));
check('an API that a component calls counts when asked for', behind('web/app/items/[id]/page.tsx', { apiCalls: true }).includes('web/lib/store.ts') && !behind('web/app/items/[id]/page.tsx').includes('web/lib/store.ts'));
check('a folder with a name put behind it in a template', mentions('a.test.mjs', 'read(`../styles/${name}.css`)').built.join() === '../styles/');
check('chain() says how a test gets to a file', chain(g.behind(['scripts/tool.test.mjs']), 'scripts/part.mjs').join(' > ') === 'scripts/tool.test.mjs > scripts/tool.mjs > scripts/part.mjs');
{
  const { 'packages/kit/src/size.ts': _gone, ...left } = REPO;
  const after = createGraph({ files: [...Object.keys(left), 'packages/kit/src/size.ts'], read: (f) => left[f] ?? '', aliases: { '@/': 'web/' } });
  check('a deleted file still has its users', after.behind(['web/lib/data.ts']).has('packages/kit/src/size.ts'));
}
check('mentions(): require, import() and export from', mentions('a.cjs', "require('./a');\nimport('./b');\nexport * from './c';\n").imports.join() === './a,./b,./c');

// --- this repository
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
const graph = repoGraph({ files: tracked, read: readFrom(ROOT) });
const suites = await runnerSuites();
const tests = listTests({ graph, suites });
const chooses = (...changed) => affectedTests({ graph, tests, changed });
const specs = tests.filter((t) => t.kind === 'spec');
check('the runners and the spec files are all known', suites.length > 200 && specs.length > 80, [suites.length, specs.length]);
check('every suite of a runner starts from a tracked file', suites.every((s) => tracked.includes(s.entry)), suites.filter((s) => !tracked.includes(s.entry)));
check('no name stands for two tests', new Set(tests.map((t) => t.name)).size === tests.length, tests.map((t) => t.name).filter((n, i, all) => all.indexOf(n) !== i));
const alone = tests.filter((t) => { const r = chooses(t.entry); return !r.everything && !r.why[t.name]; });
check('a change to a test runs that test', alone.length === 0, alone.map((t) => t.name));
for (const f of ['pnpm-lock.yaml', 'package.json', '.github/workflows/ci.yml', 'patches/x.patch', 'ops/scripts/ci-select.mjs', 'ops/scripts/lib/affected.mjs', 'ops/scripts/ci-parallel-hooks.mjs']) {
  check(`${f}: every test`, chooses(f).everything && chooses(f).skip.length === 0, chooses(f).everything);
}
check('a new code file that nothing uses: every test', chooses('packages/tasks/src/nobody-knows-this.ts').skip.length === 0);
check('one unknown file among known ones: every test', chooses('apps/control-plane/app/tasks/page.tsx', 'ops/scripts/nobody-knows-this.ps1').skip.length === 0);
check('a text that no test reads: no test', chooses('docs/shipping.md', 'packages/ui/README.md').everything === null, chooses('docs/shipping.md', 'packages/ui/README.md').everything);
const texts = ['.env.example', 'CLAUDE.core.md', 'Codex.core.md', 'docs/assets/src/render.mjs', 'docs/assets/src/fonts/x.woff2', 'docs/licences.md'];
const forTexts = affectedTests({ graph, tests, changed: texts, nearest: true });
check('the texts of the core and the files in docs/ start only the tests near them', forTexts.everything === null && forTexts.run.length < tests.length / 4 && !forTexts.run.some((n) => n.startsWith('e2e/')), forTexts.everything ?? forTexts.run);
check('each instruction text alone starts the self-test that builds AGENTS.md from it', ['CLAUDE.core.md', 'Codex.core.md'].every((f) => affectedTests({ graph, tests, changed: [f], nearest: true }).why['agy-sync.selftest.mjs']));
check('they hide nothing: code beside them brings its tests', chooses(...texts, 'packages/ui/src/button/Button.tsx').why['e2e/20-ui-actions.spec.mjs'] !== undefined && chooses(...texts, 'pnpm-lock.yaml').skip.length === 0);
check('only docs/ of the root and the one example count as text', ['apps/control-plane/docs/x.mjs', 'packages/tasks/.env.example', '.env', '.env.example.local'].every((f) => chooses(f).everything), ['apps/control-plane/docs/x.mjs', 'packages/tasks/.env.example', '.env', '.env.example.local'].filter((f) => !chooses(f).everything));
const page = chooses('apps/control-plane/app/tasks/page.tsx');
check('a page runs the specs that open it', ['e2e/30-tasks-list.spec.mjs', 'e2e/03-tasks-crud.spec.mjs', 'e2e/42-tasks-board.spec.mjs'].every((n) => page.why[n]), page.run);
check('a page leaves out the specs of other pages and of the component library', ['e2e/12-inbound.spec.mjs', 'e2e/21-ui-status.spec.mjs'].every((n) => page.skip.includes(n)), page.run);
const frame = chooses('apps/control-plane/app/layout.tsx');
check('the layout runs every spec that opens a page', ['e2e/12-inbound.spec.mjs', 'e2e/30-tasks-list.spec.mjs', 'e2e/36-health.spec.mjs'].every((n) => frame.why[n]), frame.run);
check('a component of the library runs its specs', chooses('packages/ui/src/button/Button.tsx').why['e2e/20-ui-actions.spec.mjs'] !== undefined);
for (const [file, ...names] of [
  ['packages/view-kit/kit.css', 'scripts/project-documents.selftest.ts', 'e2e/42-report-lines.spec.mjs', 'e2e/42-pack-pages.spec.mjs'],
  ['packages/view-kit/height.js', '@dodd/view-kit selftest', 'e2e/42-report-lines.spec.mjs'],
  ['packages/core-lib/src/models.json', '../../packages/core-lib/src/quotas.selftest.mjs'],
  ['apps/control-plane/app/inbox/page.tsx', 'e2e/32-inbox-list.spec.mjs'],
  ['apps/control-plane/app/missions/page.tsx', 'e2e/36-missions-list.spec.mjs'],
  ['apps/control-plane/app/packs/[pack]/[page]/page.tsx', 'e2e/42-pack-pages.spec.mjs'],
  ['services/jobs/fixtures/modules/briefing/dodd.module.yaml', '@dodd/jobs selftest', '@dodd/claude-runner selftest'],
  ['services/mcp/bin/dodd-mcp.mjs', 'e2e/36-health.spec.mjs'],
  ['services/mcp/src/http.ts', '../parity/capabilities.selftest.mjs'],
  ['apps/control-plane/app/styles/dodd-tasks.css', 'scripts/status-tones.selftest.ts'],
  ['apps/control-plane/lib/data/tasks.ts', 'scripts/zone-time.selftest.ts'],
]) check(`a file that code reads by its name runs the tests of that code: ${file}`, names.every((n) => chooses(file).why[n]), names.filter((n) => !chooses(file).why[n]));
const notice = 'apps/control-plane/components/review/PausedNotice.tsx';
for (const n of ALWAYS) check(`${n} reads the source itself, so it always runs`, tests.some((t) => t.name === n) && chooses(notice).run.includes(n) && affectedTests({ graph, tests, changed: [notice], nearest: true }).run.includes(n));
for (const [spec, file] of [['28-roadmaps-list', 'components/review/ReviewPanel.tsx'], ['29-projects-list', 'app/tasks/page.tsx'], ['33-jobs-list', 'components/activity/Feed.tsx'], ['18-phone-shell', 'components/inbox/InboxList.tsx']]) check(`a page that a spec reaches by a click runs it: ${spec}`, chooses(`apps/control-plane/${file}`).why[`e2e/${spec}.spec.mjs`] !== undefined);
check('a picture that a self-test measures runs it', !chooses('apps/control-plane/public/icons/icon-192.png').skip.includes('scripts/phone-install.selftest.ts'));
check('one spec file does not run the others', chooses('apps/control-plane/e2e/specs/12-inbound.spec.mjs').run.filter((n) => n.startsWith('e2e/')).length < 5, chooses('apps/control-plane/e2e/specs/12-inbound.spec.mjs').run);
check('a fixture that spec files share runs them', chooses('apps/control-plane/e2e/fixtures/tasks.mjs').why['e2e/30-tasks-list.spec.mjs'] !== undefined);
check('what starts the browser suite runs all of it', specs.every((t) => chooses('ops/scripts/lib/dashboard-harness.mjs').why[t.name]));
check('chainTo() says why', chainTo(graph, tests.find((t) => t.name === 'e2e/30-tasks-list.spec.mjs'), 'apps/control-plane/e2e/fixtures/tasks.mjs').length === 2);
check('the build runs with the tests that read it, not for a page (the browser jobs build that)', chooses('ops/scripts/core-only-smoke.mjs').why.build !== undefined && page.skip.includes('build'), page.why.build);

// --- the runners' side
check('CI_SKIP: a list, and it is gone from the environment', (() => { const env = { CI_SKIP: '["a","b --part 1"]' }; return skipList(env).has('b --part 1') && !('CI_SKIP' in env); })());
for (const text of ['', 'none', '{"a":1}', '[1]', '["a"']) check(`CI_SKIP ${JSON.stringify(text)}: nothing is left out`, skipList({ CI_SKIP: text }).size === 0);
const list = ['a', { name: 'b --part 1', args: ['b', '--part', '1'] }, 'new'];
check('a suite that the list does not name runs', chosen(list, new Set(['a', 'b --part 1'])).run.join() === 'new');
const quiet = { label: 't', log: () => {}, error: () => {} };
check('every suite left out is a pass, an empty runner is not', await runChosen(['a'], quiet, new Set(['a'])) === 0 && await runChosen([], quiet, new Set(['a'])) === 1);

// --- the parts of the browser suite
const seconds = { a: 200, b: 50, c: 40, d: 30, e: 20, f: 10 };
const files = Object.keys(seconds);
check('a short list takes only the parts it is worth', partsWorth(['e', 'f'], 6, seconds) === 1 && partsWorth(files, 6, seconds) === 1 && partsWorth(files.slice(1).concat(files.slice(1)), 6, seconds) === 2);
const short = (names, part) => shard(names, `${part}/6`, seconds, { short: true });
check('every file of a short list is in exactly one part', [1, 2, 3, 4, 5, 6].flatMap((n) => short(files, n)).sort().join() === files.join());
check('a part without a file is empty, not an error, only for a short list', short(['a'], 2).length === 0 && short([], 1).length === 0 && (() => { try { shard(['a'], '2/6', seconds); return false; } catch { return true; } })());

// setup-node saves the pnpm store when the job ends and fails the job when there is none, so a part that ends before the install must not ask for that.
const e2eSteps = readFrom(ROOT)('.github/workflows/ci.yml').split('steps: &e2e-steps')[1].split(/\n {2}\S/)[0].split(/\n {6}- /);
const caching = e2eSteps.filter((s) => /^\s+cache: pnpm$/m.test(s));
check('a browser part without specs asks for no pnpm cache', caching.length === 1 && caching[0].includes("if: steps.part.outputs.work == 'true'"), caching);

// --- the nearest tests
const nearBy = (...changed) => affectedTests({ graph, tests, changed, nearest: true });
const specsOf = (r) => r.run.filter((n) => n.startsWith('e2e/'));
const store = nearBy('packages/tasks/src/store.ts');
check('shared code: only the nearest tests run, the others are named as far away', specsOf(store).length > 0 && specsOf(store).length < 30 && store.far.length > 100, [specsOf(store), store.far.length]);
check('a far test is left out, not unknown', store.everything === null && store.far.every((n) => store.skip.includes(n)));
check('types and a self-test with a step of its own are no doubt', nearBy('packages/lessons/src/index.d.ts', 'packages/lessons/src/selftest.mjs').everything === null, nearBy('packages/lessons/src/index.d.ts', 'packages/lessons/src/selftest.mjs').everything);
check('a self-test that is a step of ci.yml is no doubt', nearBy('ops/scripts/move-content.selftest.mjs').everything === null, nearBy('ops/scripts/move-content.selftest.mjs').everything);
for (const f of ['ops/scripts/nobody-starts-this.selftest.mjs', 'apps/control-plane/scripts/nobody-starts-this.selftest.ts', 'packages/lessons/src/nobody-starts-this.selftest.mjs']) {
  const r = nearBy('apps/control-plane/app/tasks/page.tsx', f);
  check(`a new self-test that nobody starts: every test, and the reason names it: ${f}`, r.skip.length === 0 && r.everything?.endsWith(`starts ${f}`), r.everything);
}
{
  // A pull request is judged by its base's copy of these files, which does not have its new test. The dashboard finds its own by their names.
  const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-tests-')), added = 'apps/control-plane/scripts/added-here.selftest.ts', gone = 'apps/control-plane/scripts/feed.selftest.ts';
  fs.mkdirSync(path.join(checkout, path.dirname(added)), { recursive: true });
  fs.writeFileSync(path.join(checkout, added), '// @selftest react-server\n');
  const files = [...tracked, added], own = repoGraph({ files, read: readFrom(ROOT) }), list = listTests({ graph: own, suites: await runnerSuites(checkout) });
  const adds = affectedTests({ graph: own, tests: list, changed: ['apps/control-plane/app/tasks/page.tsx', added], nearest: true });
  check('a dashboard self-test that the pull request adds is known and runs, and is no reason to run every test', adds.everything === null && adds.run.includes('scripts/added-here.selftest.ts') && adds.skip.length > 100, [adds.everything, adds.skip.length]);
  const removes = affectedTests({ graph: own, tests: list, changed: [gone], nearest: true });
  check('nor is one that it takes away', removes.everything === null && removes.skip.length > 100, [removes.everything, removes.skip.length]);
  check('every other test is listed as before', suites.every((s) => list.some((t) => t.name === s.name && t.entry === s.entry)));
  fs.rmSync(checkout, { recursive: true, force: true });
}
check('near a page are the specs with its name', nearBy('apps/control-plane/app/tasks/page.tsx').why['e2e/30-tasks-list.spec.mjs'] !== undefined);
check('a changed test always runs', nearBy('apps/control-plane/e2e/specs/38-review-list.spec.mjs').why['e2e/38-review-list.spec.mjs'] !== undefined);
for (const [file, starter] of [['ops/scripts/setting-names.selftest.mjs', 'dodd.selftest.mjs'], ['ops/scripts/command-options.selftest.mjs', 'dodd.selftest.mjs'], ['ops/scripts/pack-trust.selftest.mjs', 'packs.selftest.mjs'], ['ops/scripts/release-packs.selftest.mjs', 'release.selftest.mjs --part 1'], ['packages/ui/src/lists.selftest.ts', '@dodd/ui selftest']]) {
  check(`a changed self-test that another one starts runs through it: ${file}`, nearBy(file).run.includes(starter), nearBy(file).run);
}
// One more self-test in the package must not push a file's own test out: they all share the package's name ("tasks").
const crowded = [...tests, ...['aa', 'ab'].map((n) => ({ name: `@dodd/tasks src/${n}.selftest.ts`, entry: 'packages/tasks/src/list-memory.selftest.ts', kind: 'script' }))];
for (const n of ['settings-text', 'task-usage']) check(`the test with the file's own name always runs: ${n}`, affectedTests({ graph, tests: crowded, changed: [`packages/tasks/src/${n}.ts`], nearest: true }).run.includes(`@dodd/tasks src/${n}.selftest.ts`));
for (const f of ['packages/lessons/src/facts.mjs', 'packages/lessons/src/session-home.mjs', 'plugins/dodd/hooks/verify-hook.mjs']) check(`a quick self-test that imports a user of the changed file runs: ${f}`, nearBy(f).run.includes('codex-sync.selftest.mjs'), nearBy(f).run);
for (const [f, n] of [['activation', '../../plugins/dodd/hooks/pretool-timing.selftest.mjs'], ['small', 'scripts/lesson-delivery.selftest.ts']]) check(`a command that a test only holds as a text pushes no other test out: ${f}.mjs`, nearBy(`packages/lessons/src/${f}.mjs`).run.includes(n), nearBy(`packages/lessons/src/${f}.mjs`).run);
{
  // Half the repository stands on this file: a minute of such tests more, not all of them.
  const r = nearBy('packages/core-lib/src/fs-atomic.mjs');
  check('a file that everything uses still leaves most self-tests to the merge queue', r.run.filter((n) => !n.startsWith('e2e/')).length < 60 && r.far.filter((n) => !n.startsWith('e2e/')).length > 100, [r.run.length, r.far.length]);
}
check('a doubt still means every test', nearBy('pnpm-lock.yaml').skip.length === 0 && nearBy('packages/tasks/src/nobody-knows-this.ts').skip.length === 0);
check('without `nearest` nothing is far away', affectedTests({ graph, tests, changed: ['packages/tasks/src/store.ts'] }).far.length === 0);

console.log(`ci-tests selftest: ${passed}/${passed + failed} passed`);
if (failed) process.exitCode = 1;
