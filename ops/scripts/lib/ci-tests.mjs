// The tests of this repository by name, and the files behind each: which of them can a pull request leave out? The graph is
// lib/affected.mjs; the coarse groups of .github/path-map.json stay above it (a group that is not selected runs nothing).
//
// The answer is a list of tests to LEAVE OUT, never one to run: a test nobody listed here (a new one of the pull request)
// runs. The runners read it from CI_SKIP (lib/ci-skip.mjs). Only the pull request's own run is shorter; the merge queue, a
// push and a manual run still do everything, so nothing reaches stage without the whole suite.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chain, createGraph, reached } from './affected.mjs';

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
  /^apps\/control-plane\/(?:scripts\/run-by-name|e2e\/(?:run|part|lib\/(?:chosen|names|shard)))\.mjs$/,
  /^packages\/core-lib\/src\/(?:test-env|is-main)\.mjs$/, // every runner stands on them
];
/** Text for people. A test that lists or names such a file still runs; one that nobody names touches no test. */
const PROSE = /\.(?:md|png|jpg|jpeg|gif|webp|svg)$/;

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
  // It serves the built dashboard and asks its pack pages.
  'scripts/pack-routes.selftest.mjs': (files) => files.filter((f) => f.startsWith(`${APP}/app/packs/`) || f.startsWith(`${APP}/app/api/packs/`)),
};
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
 * Which of `tests` the changed files can affect: { run, skip, why }. `why` names the first changed file for each test that
 * runs. A file that no test reaches is "unknown" and makes every test run, unless it is text for people.
 */
export function affectedTests({ graph, tests, changed }) {
  const all = (reason) => ({ run: [...tests.map((t) => t.name), BUILD], skip: [], why: {}, everything: reason });
  const files = changed.filter(Boolean);
  const whole = files.find(isEverything);
  if (whole) return all(`${whole} can touch every test`);
  const why = {};
  const known = new Set();
  for (const t of tests) {
    const set = behind(graph, t);
    for (const f of files) {
      // A package.json or tsconfig.json counts for everything in its folder.
      const at = reached(set, f);
      const own = /(?:^|\/)(?:package|tsconfig)\.json$/.test(f) ? path.posix.dirname(f) : null;
      if (at || (own && [...set.keys()].some((x) => x.startsWith(`${own}/`)))) {
        why[t.name] ??= f;
        // A file that is only somewhere below a listed folder: that test runs, but who uses the file is still not known.
        if (at === f || own || KIT.includes(at) || LISTED.test(f)) known.add(f);
      }
    }
  }
  const unknown = files.find((f) => !known.has(f) && !PROSE.test(f));
  if (unknown) return all(`no test is known to use ${unknown}`);
  // The self-test jobs build the dashboard only for a test that reads the build. A changed page is built by the browser jobs.
  const standing = NEEDS_BUILD.find((name) => why[name]);
  if (standing) why[BUILD] = why[standing];
  const names = [...tests.map((t) => t.name), BUILD];
  return { run: names.filter((n) => why[n]), skip: names.filter((n) => !why[n]), why, everything: null };
}

/** What the runners of ci.yml run: [{ name, entry }], the names as lib/ci-skip.mjs compares them. */
export async function runnerSuites() {
  const lists = await Promise.all([
    ...['checks-scripts', 'dashboard-scripts', 'hooks', 'selftests'].map((n) => import(`../ci-parallel-${n}.mjs`).then((m) => m.SUITES)),
    import('../ci-parallel-packages.mjs').then((m) => m.buildPackageSuites()),
    import('../../../apps/control-plane/scripts/run-by-name.mjs').then((m) => m.buildSuites()),
  ]);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const from = path.join(root, OPS);
  const entry = (suite) => {
    if (typeof suite === 'string') return path.resolve(from, suite);
    const file = suite.args.find((a) => /\.[cm]?tsx?$|\.[cm]?js$/.test(a));
    return path.resolve(from, suite.cwd ?? '', file ?? '');
  };
  return lists.flat().map((s) => ({ name: typeof s === 'string' ? s : s.name, entry: path.relative(root, entry(s)).split(path.sep).join('/') }));
}

export const readFrom = (root) => (file) => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
