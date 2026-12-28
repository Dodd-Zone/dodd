// The tests of this repository by name, and the files behind each: which of them can a pull request leave out? The graph is
// lib/affected.mjs; the coarse groups of .github/path-map.json stay above it (a group that is not selected runs nothing).
//
// The answer is a list of tests to LEAVE OUT, never one to run: a test nobody listed here (a new one of the pull request)
// runs. The runners read it from CI_SKIP (lib/ci-skip.mjs).
//
// Shared code (a component, the store of the tasks) reaches nearly every test, so a pull request runs only the nearest of them:
// a quick answer while the work goes on. The merge queue still runs everything, so nothing reaches stage without the whole suite.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chain, createGraph, reached } from './affected.mjs';
import { secondsOf as specSeconds } from '../../../apps/control-plane/e2e/lib/shard.mjs';

const APP = 'apps/control-plane';
const OPS = 'ops/scripts';

/**
 * A change to one of these says nothing about which test it touches: every test runs. The path map's own two rules (a path it
 * does not know, a self-protected one) come on top (ci-select.mjs).
 */
const EVERYTHING = [
  /^[^/]+$/, // files of the root: the lockfile, the workspace, the package manager
  /^patches\//,
  /^\.[^/]+\//,
  /^ops\/scripts\/(?:ci-|lib\/(?:ci-|affected|parallel-runner|path-map))/, // what runs and chooses the tests
  /^apps\/control-plane\/(?:scripts\/run-by-name|e2e\/(?:run|part|lib\/(?:chosen|names|pieces|shard)))\.mjs$/,
  /^packages\/core-lib\/src\/(?:test-env|is-main)\.mjs$/, // every runner stands on them
];
/** Types beside plain JavaScript: nothing runs them, and the type check runs for every change. */
const TYPES = /\.d\.[cm]?ts$/;
const SELFTEST = /\.?selftest\.[cm]?[jt]sx?$/;
/**
 * A self-test that no runner lists may be a step of its own in ci.yml, or part of a package's `selftest` that is one: both always
 * run. When neither is so, nobody starts it: that is a doubt, and the log names the file.
 */
function hasOwnStep(graph, file) {
  const lines = graph.text('.github/workflows/ci.yml').split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => `${l.trim()} `);
  if (lines.some((l) => l.includes(`node ${file} `))) return true;
  for (let d = path.posix.dirname(file); d !== '.'; d = path.posix.dirname(d)) {
    if (!graph.files.has(`${d}/package.json`)) continue;
    const { name, scripts } = JSON.parse(graph.text(`${d}/package.json`));
    return `${scripts?.selftest ?? ''} `.includes(` ${file.slice(d.length + 1)} `) && lines.some((l) => l.includes(`pnpm --filter ${name} selftest `));
  }
  return false;
}
/** Text for people, with all that lies in docs/ (the sources of its pictures). A test that lists or names such a file still runs; one that nobody names touches no test. */
const PROSE = /\.(?:md|png|jpg|jpeg|gif|webp|svg)$|^docs\/|^\.env\.example$/;

export const isEverything = (file) => EVERYTHING.some((re) => re.test(file)) && !PROSE.test(file);

/** Files that only record paths: the rules and the old changes that the path map is checked with. They use none of them. */
const RECORDS = /^ops\/scripts\/(?:lib\/path-map\.mjs|path-map\.selftest\.mjs|fixtures\/path-map-history\.json)$/;
/** Files in which a name in a string is a real use: tests, their helpers, and scripts, which start each other by path. */
const SPEAKS = (file) => !RECORDS.test(file) && (/selftest|\/fixtures?\//.test(file) || /^(?:ops|plugins|apps\/control-plane\/(?:e2e|scripts|gates)|services\/mcp\/bin)\//.test(file));
/**
 * Whose named folders count: every one in a test that lists it. A script that knows the word "packages" mostly works in a
 * workspace, so of its folders only the small ones count, three levels deep or more ("services/mcp/src").
 */
const LISTS = (file, folder) => /selftest|\/fixtures?\//.test(file) || (SPEAKS(file) && folder.split('/').length > 3);
/** For a browser spec only the suite's own files: the scripts behind its harness are not what it tests. */
const SPEAKS_IN_SPEC = (file) => file.startsWith(`${APP}/e2e/`) && ![`${APP}/e2e/run.mjs`, `${APP}/e2e/lib/chosen.mjs`].includes(file);
/** The folder of the suite and the one of the spec files are only named to find a file in them: one spec does not stand on the others. */
const LISTS_IN_SPEC = (file, folder) => SPEAKS_IN_SPEC(file) && ![`${APP}/e2e/`, `${APP}/e2e/specs/`].includes(folder);
/** Product code that starts a program of another package by its path. */
const STARTS = (file) => /^apps\/control-plane\/lib\/mcp-(?:bridge-)?launch\.ts$/.test(file);

/**
 * Steps and self-tests whose files no import names. `build` is not here: it runs when something that stands on .next runs
 * (NEEDS_BUILD), see affectedTests().
 */
const STEPS = [
  { name: 'core-only-smoke', entry: `${OPS}/core-only-smoke.mjs`, also: [`${APP}/next.config.mjs`, `${APP}/runtime-import-meta.mjs`] },
  { name: 'relocated-build-smoke', entry: `${OPS}/relocated-build-smoke.mjs`, also: [`${APP}/next.config.mjs`, `${APP}/runtime-import-meta.mjs`] },
];
const ALSO = {
  // It builds AGENTS.md from the real texts of this checkout, whose names only the scripts behind it know.
  'agy-sync.selftest.mjs': () => ['CLAUDE.core.md', 'Codex.core.md'],
  // It serves the built dashboard and asks its pack pages.
  'scripts/pack-routes.selftest.mjs': (files) => files.filter((f) => f.startsWith(`${APP}/app/packs/`) || f.startsWith(`${APP}/app/api/packs/`)),
};
/**
 * Self-tests that read whole folders of the source, or load a file by a name put together at run time: no graph sees which files.
 * They always run. To find such a test, compare the files it opens (strace) with behind(). Four more are like that but take 12 to
 * 53 seconds, so a pull request runs them only when they are near its change, and the merge queue always: `review-history`,
 * `review-queue-route`, `e2e/fixtures/lab` and `pretool-equivalence`.
 */
export const ALWAYS = [
  'scripts/gates.selftest.mjs', 'scripts/e2e-shard.selftest.mjs', 'scripts/state-outcomes.acceptance.selftest.ts',
  ...['dashboard-startup', 'feed', 'feed-page', 'frontmatter-safety', 'outside-pictures', 'page-errors', 'page-kit', 'phone-install', 'project-branding', 'proposals-route',
    'render-safety', 'review-old-addresses', 'round-routes', 'theme'].map((n) => `scripts/${n}.selftest.ts`),
  '../../plugins/dodd/hooks/installed-claude.selftest.mjs', '../../packages/core-lib/src/pack-contributions.selftest.mjs',
  '@dodd/jobs pack fire selftest', '@dodd/job-config pack acceptance selftest',
];
const BUILD = 'build';
const NEEDS_BUILD = ['core-only-smoke', 'relocated-build-smoke', 'scripts/pack-routes.selftest.mjs', 'scripts/page-answer-build.selftest.mjs'];

/** What stands under every page: a change here is a change to every spec that opens one. */
const FRAME = ['app/layout.tsx', 'app/error.tsx', 'app/global-error.tsx', 'app/not-found.tsx', 'middleware.ts', 'instrumentation.ts', 'next.config.mjs', 'views.yaml'].map((f) => `${APP}/${f}`);

/** A component spec stands on the whole kit: the page of the examples lists the folder. */
const KIT = ['packages/ui/', 'packages/view-kit/', `${APP}/e2e/lab/`];
/** The specs of the suite's own helpers: they open no page of the dashboard. */
const NO_PAGE = ['00-assertions-selftest.spec.mjs', '00-names-selftest.spec.mjs'];
/** How a spec gets to a page of the dashboard: the suite's flow() and page helpers, a dashboard of its own, or an address. */
const OPENS = /lib\/(?:spec|page|list-page|sessions-page|record)\.mjs|dashboardEnv|startDashboard|\bgoto\(|\/lab\//;

/** The graph over the files of the checkout at `root` (or over `read`, for a commit that is not checked out). */
export function repoGraph({ files, read, mention }) {
  return createGraph({ files, read, mention, aliases: { '@/': `${APP}/` }, routes: [{ folder: `${APP}/app`, api: /^route\.ts$/, page: /^page(?:\.example)?\.tsx$/ }] });
}

/** The files behind one browser spec: itself with its helpers, the suite's runner and its workspaces, and the pages it opens. */
export function behindSpec(graph, spec) {
  const own = graph.behind([spec], { strings: SPEAKS_IN_SPEC, folders: LISTS_IN_SPEC });
  const set = new Map(own);
  const add = (entries, options) => { for (const [f, from] of graph.behind(entries, options)) if (!set.has(f)) set.set(f, from ?? spec); };
  add([`${APP}/e2e/run.mjs`, `${APP}/e2e/fixtures/e2e-workspace.ts`], { strings: SPEAKS_IN_SPEC, folders: LISTS_IN_SPEC });
  // The component specs draw the examples of the kit on a page of their own; the lab opens every page.
  const text = graph.text(spec);
  const kit = own.has(`${APP}/e2e/lib/open-examples.mjs`);
  if (NO_PAGE.includes(path.posix.basename(spec))) return set;
  if (kit || /\/lab\//.test(text)) for (const f of KIT) set.set(f, spec);
  if (kit && !OPENS.test(text)) return set;
  const pages = graph.pagesNamedIn([spec]);
  const all = pages.length && !/\/lab\//.test(text) ? pages : [...graph.files].filter((f) => f.startsWith(`${APP}/app/`) && /\/page(?:\.example)?\.tsx$/.test(f));
  const frame = FRAME.filter((f) => graph.files.has(f));
  add([...all, ...all.flatMap((p) => siblings(graph, p)), ...frame], { strings: STARTS, folders: () => false, apiCalls: true });
  return set;
}
/** loading.tsx, error.tsx and not-found.tsx beside a page and above it. */
function siblings(graph, page) {
  const out = [];
  for (let d = path.posix.dirname(page); d.length >= `${APP}/app`.length; d = path.posix.dirname(d)) for (const n of ['loading', 'error', 'not-found', 'layout', 'template']) if (graph.files.has(`${d}/${n}.tsx`)) out.push(`${d}/${n}.tsx`);
  return out;
}

/** The files behind a self-test or a step of CI. */
export function behindScript(graph, test) {
  const more = test.also ?? ALSO[test.name]?.([...graph.files]) ?? [];
  return graph.behind([test.entry, ...more], { strings: SPEAKS, folders: LISTS });
}

/** Every test a pull request may leave out: [{ name, entry, kind }]. `suites`: the runners' own lists (runnerSuites()). */
export function listTests({ graph, suites }) {
  const specs = [...graph.files].filter((f) => f.startsWith(`${APP}/e2e/specs/`) && f.endsWith('.spec.mjs')).sort();
  return [
    ...[...suites, ...STEPS].filter((s) => graph.files.has(s.entry)).map((s) => ({ ...s, kind: 'script' })),
    ...specs.map((f) => ({ name: `e2e/${path.posix.basename(f)}`, entry: f, kind: 'spec' })),
  ];
}

/**
 * The seconds of browser specs and of self-tests that one changed file brings, the nearest first; a direct user with a like name
 * always. The parts of the browser suite run side by side, three specs at a time, so four minutes of specs take little longer than one.
 */
const NEAR = { spec: 240, script: 60 };
/** Self-tests that take 30 seconds or more; the others count as 5. Only the choice uses it: a stale figure changes how many come along. */
const SLOW = {
  'background-start.selftest.mjs': 288,
  'scripts/feed-sources.selftest.ts': 155,
  'scripts/project-page.selftest.ts': 138,
  'council-round.selftest.mjs': 113,
  'council-queue-reporter.selftest.mjs': 103,
  'scripts/versions-sources.selftest.ts': 99,
  'council-gate.selftest.mjs': 82,
  'dodd.selftest.mjs': 81,
  'council-status.selftest.mjs': 68,
  'scripts/names.selftest.ts': 63,
  '../../plugins/dodd/hooks/guard-forms.selftest.mjs': 60,
  'upgrade-txn.selftest.mjs --part 2': 54,
  'e2e/fixtures/lab.selftest.mjs': 53,
  'upgrade-txn.selftest.mjs --part 4': 48,
  'scripts/project-context-tab.selftest.ts': 48,
  'scripts/health.selftest.ts': 47,
  'review-tier.selftest.mjs': 42,
  'scripts/job-facts.selftest.ts': 40,
  '../../plugins/dodd/hooks/guard-relief.selftest.mjs': 39,
  'scripts/missions.selftest.ts': 39,
  '@dodd/view-kit selftest': 38,
  'scripts/pack-routes.selftest.mjs': 37,
  'stock-launch-port.selftest.mjs': 33,
  'supervised-start.selftest.mjs --part 3': 32,
  'scripts/inbound-promote.selftest.ts': 30,
  'scripts/sessions-extra-homes.selftest.ts': 30,
};
const secondsOf = (t) => (t.kind === 'spec' ? specSeconds(path.posix.basename(t.entry)) ?? 40 : SLOW[t.name] ?? 5);
const COMMON = new Set(['spec', 'selftest', 'route', 'page', 'index', 'list', 'apps', 'control', 'plane', 'packages', 'scripts', 'test', 'data', 'pages', 'tests', 'components']);
/** The words of a path that say what it is about: "components/tasks/TaskPanel.tsx" -> task, panel. */
const words = (text) => new Set(text.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && !COMMON.has(w)).map((w) => w.replace(/ies$/, 'y').replace(/s$/, '')));

/** The name that a file and its own test share: "src/settings-text.ts" and "src/settings-text.selftest.ts". */
const nameOf = (file) => path.posix.basename(file).replace(/^\d+-/, '').replace(/(?:\.selftest|\.spec)?\.[^.]+$/, '').toLowerCase().replaceAll('-', '');

/**
 * Does the test itself import the file, or a file that imports it? Such a test checks what the changed code does for its user
 * (codex-sync.selftest.mjs runs the Codex hook, which takes its failure names from facts.mjs). A package's index stands for the
 * whole package and says nothing about one file of it.
 */
function importsUserOf(graph, test, file) {
  const own = graph.uses(test.entry).imports;
  return own.has(file) || [...own].some((user) => !/\/index\.[cm]?[jt]sx?$/.test(user) && graph.uses(user).imports.has(file));
}

/**
 * The nearest of the tests that reach a file: [{ test, at, steps }] -> tests. `steps`: how many files lie between, a listed folder
 * half a step more. Up to a minute of self-tests more for those that import a user of the file: the first minute can be full of others.
 */
function nearest(graph, file, users) {
  const about = words(file.split('/').slice(-3).join('/'));
  const out = [];
  for (const kind of ['spec', 'script']) {
    let left = NEAR[kind];
    // What starts a changed self-test is as near as that test itself (dodd.selftest.mjs imports setting-names.selftest.mjs).
    const starts = (u) => SELFTEST.test(file) && u.steps <= 1;
    const list = users.filter((u) => u.test.kind === kind).map((u) => ({ ...u, far: starts(u) || nameOf(u.test.entry) === nameOf(file) ? -2 : u.steps - ([...words(u.test.name)].some((w) => about.has(w)) ? 1.5 : 0) }));
    for (const u of list.sort((a, b) => a.far - b.far || secondsOf(a.test) - secondsOf(b.test) || (a.test.name < b.test.name ? -1 : 1))) {
      if (left <= 0 && u.far > 0) break;
      out.push(u.test);
      left -= secondsOf(u.test);
    }
    if (kind === 'spec') continue;
    left = NEAR.script;
    for (const { test } of list) {
      if (left <= 0) break;
      if (out.includes(test) || SLOW[test.name] || !importsUserOf(graph, test, file)) continue;
      out.push(test);
      left -= secondsOf(test);
    }
  }
  return out;
}

/** Files that only a listing reaches by design. Any other file that no test reaches by its own name stays unknown: tools list whole trees ("packages/"). */
const LISTED = /\/fixtures?\/|\/e2e\/lab\//;
const sets = new WeakMap(); // graph -> test name -> its files: made once for a graph, whatever is asked
function behind(graph, test) {
  if (!sets.has(graph)) sets.set(graph, new Map());
  const known = sets.get(graph);
  if (!known.has(test.name)) known.set(test.name, test.kind === 'spec' ? behindSpec(graph, test.entry) : behindScript(graph, test));
  return known.get(test.name);
}
/** Why a test runs: the files from the test to <file>. */
export const chainTo = (graph, test, file) => chain(behind(graph, test), file);

/**
 * Which of `tests` the changed files can affect: { run, skip, why, far }. `why` names the first changed file for each test that
 * runs. A file that no test reaches is "unknown" and makes every test run, unless it is text for people. With `nearest`, only
 * the nearest tests of each file run and `far` names the others.
 */
export function affectedTests({ graph, tests, changed, nearest: near = false }) {
  const all = (reason) => ({ run: [...tests.map((t) => t.name), BUILD], skip: [], why: {}, far: [], everything: reason });
  const files = changed.filter(Boolean);
  const whole = files.find(isEverything);
  if (whole) return all(`${whole} can touch every test`);
  const why = {};
  const users = new Map(files.map((f) => [f, []]));
  const known = new Set();
  for (const t of tests) {
    const set = behind(graph, t);
    for (const f of files) {
      // A package.json or tsconfig.json counts for everything in its folder.
      const at = reached(set, f);
      const own = /(?:^|\/)(?:package|tsconfig)\.json$/.test(f) ? path.posix.dirname(f) : null;
      if (at || (own && [...set.keys()].some((x) => x.startsWith(`${own}/`)))) {
        users.get(f).push({ test: t, steps: at ? chain(set, f).length - 1 + (at === f ? 0 : 0.5) : 1 });
        // A file that is only somewhere below a listed folder: that test runs, but who uses the file is still not known.
        if (at === f || own || KIT.includes(at) || LISTED.test(f)) known.add(f);
      }
    }
  }
  const unknown = files.find((f) => !known.has(f) && !PROSE.test(f) && !TYPES.test(f) && !(SELFTEST.test(f) && hasOwnStep(graph, f)));
  if (unknown) return all(SELFTEST.test(unknown) ? `no runner, step of ci.yml or other test starts ${unknown}` : `no test is known to use ${unknown}`);
  for (const [f, list] of users) for (const t of near ? nearest(graph, f, list) : list.map((u) => u.test)) why[t.name] ??= f;
  for (const t of tests) if (ALWAYS.includes(t.name)) why[t.name] ??= 'always: it reads the source itself';
  // The self-test jobs build the dashboard only for a test that reads the build. A changed page is built by the browser jobs.
  const standing = NEEDS_BUILD.find((name) => why[name]);
  if (standing) why[BUILD] = why[standing];
  const names = [...tests.map((t) => t.name), BUILD];
  return { run: names.filter((n) => why[n]), skip: names.filter((n) => !why[n]), why, far: [...new Set([...users.values()].flat().map((u) => u.test.name))].filter((n) => !why[n]), everything: null };
}

const HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/**
 * What the runners of ci.yml run: [{ name, entry }], the names as lib/ci-skip.mjs compares them. The runners' own lists are the ones beside
 * this file. The dashboard's self-tests are found by their names, here and in `checkout`: a pull request may add one or take one away.
 */
export async function runnerSuites(checkout = HOME) {
  const lists = await Promise.all([
    ...['checks-scripts', 'dashboard-scripts', 'hooks', 'selftests'].map((n) => import(`../ci-parallel-${n}.mjs`).then((m) => m.SUITES)),
    import('../ci-parallel-packages.mjs').then((m) => m.buildPackageSuites()),
  ]);
  const { buildSuites } = await import('../../../apps/control-plane/scripts/run-by-name.mjs');
  const from = path.join(HOME, OPS);
  const entry = (suite) => {
    if (typeof suite === 'string') return path.resolve(from, suite);
    const file = suite.args.find((a) => /\.[cm]?tsx?$|\.[cm]?js$/.test(a));
    return path.resolve(from, suite.cwd ?? '', file ?? '');
  };
  return [
    ...lists.flat().map((s) => ({ name: typeof s === 'string' ? s : s.name, entry: path.relative(HOME, entry(s)).split(path.sep).join('/') })),
    ...[...new Set([HOME, checkout].flatMap((root) => buildSuites(path.join(root, APP)).map((s) => s.name)))].map((name) => ({ name, entry: `${APP}/${name}` })),
  ];
}

export const readFrom = (root) => (file) => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
