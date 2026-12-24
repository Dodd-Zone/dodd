// Self-test for run-by-name.mjs: what it finds, the one form of the first line, and that a self-test nobody runs is
// noticed. Made-up files in a temp folder; the real repository is checked by ops/scripts/ci-select.selftest.mjs.
//
//   node scripts/run-by-name.selftest.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSuites, coverage, findSelftests, marksOf } from "./run-by-name.mjs";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "run-by-name-"));
const APP = "apps/control-plane";
const RUNNER_LIST = "ops/scripts/ci-parallel-selftests.mjs";
const base = {
  ".github/workflows/ci.yml": [
    "jobs:", "  one:", "    steps:",
    "      - run: node ops/scripts/ci-parallel-selftests.mjs",
    "      - run: pnpm --filter @dodd/control-plane selftest",
    "      - run: pnpm --filter @dodd/control-plane exec tsx scripts/alone.selftest.ts",
    "      - name: End-to-end suite",
    "        run: node apps/control-plane/e2e/run.mjs --out x", "",
  ].join("\n"),
  [RUNNER_LIST]: "const suites = ['versions.selftest.mjs'];\n",
  [`${APP}/package.json`]: JSON.stringify({ scripts: { selftest: "node scripts/run-by-name.mjs" } }),
  [`${APP}/scripts/a.selftest.ts`]: "// About a.\n",
  [`${APP}/scripts/b.selftest.tsx`]: "// @selftest react-server\r\n// About b.\r\n",
  [`${APP}/scripts/z.selftest.mjs`]: "// @selftest react-server, slow\n",
  [`${APP}/scripts/alone.selftest.ts`]: "// @selftest own-step\n",
  [`${APP}/scripts/helper.ts`]: "export {};\n",
  [`${APP}/e2e/fixtures/made.selftest.mjs`]: "// About the made-up workspace.\n",
  [`${APP}/e2e/specs/00-selftest.spec.mjs`]: "// A browser spec.\n",
};
let n = 0;
/** A made-up repository: `base` with `change` on top (null removes a file). Returns its root and its file list. */
function repo(change = {}) {
  const root = path.join(temp, String(n++));
  const files = Object.entries({ ...base, ...change }).filter(([, text]) => text !== null);
  for (const [file, text] of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, files: files.map(([file]) => file) };
}
const problems = (change) => {
  const { root, files } = repo(change);
  return coverage(root, files).problems;
};
const without = (pattern) => Object.fromEntries(Object.keys(base).filter((f) => pattern.test(f)).map((f) => [f, null]));

try {
  // What it finds, in which order and with which arguments.
  const { root, files } = repo();
  const app = path.join(root, APP);
  assert.deepEqual(findSelftests(app).map((t) => t.file), ["scripts/z.selftest.mjs", "scripts/a.selftest.ts", "scripts/alone.selftest.ts", "scripts/b.selftest.tsx", "e2e/fixtures/made.selftest.mjs"]);
  assert.deepEqual(buildSuites(app).map((s) => s.args.join(" ")), [
    "--conditions=react-server scripts/z.selftest.mjs",
    "--import tsx scripts/a.selftest.ts",
    "--conditions=react-server --import tsx scripts/b.selftest.tsx",
    "e2e/fixtures/made.selftest.mjs",
  ]);
  assert.deepEqual(coverage(root, files), { files: files.filter((f) => f.includes("selftest.") && f.startsWith(APP)), problems: [] });

  // A new self-test needs no other change.
  assert.deepEqual(problems({ [`${APP}/scripts/new-page.selftest.ts`]: "// New.\n" }), []);

  // Nobody runs it: another folder, a name the runner does not know, a step that is not there, no runner at all.
  for (const file of [`${APP}/components/x.selftest.tsx`, `${APP}/scripts/x-selftest.ts`, `${APP}/scripts/x.selftests.ts`, `${APP}/scripts/deep/x.selftest.ts`, `${APP}/scripts/x.self-test.ts`]) {
    assert.deepEqual(problems({ [file]: "// Lost.\n" }), [`${file}: no job of CI runs it`]);
  }
  assert.deepEqual(problems({ [`${APP}/scripts/x.selftest.ts`]: "// @selftest own-step\n" }), [`${APP}/scripts/x.selftest.ts: no job of CI runs it`]);
  const noStep = problems({ ".github/workflows/ci.yml": base[".github/workflows/ci.yml"].replace(/.*control-plane selftest\n/, "").replace(/ +run: node apps.*\n/, "") });
  assert.equal(noStep.length, 5, noStep.join("\n"));

  // An old branch brings its version of the long line back: the lost file is named, and so is the line.
  const oldLine = problems({ [`${APP}/package.json`]: JSON.stringify({ scripts: { selftest: "node ../../ops/scripts/run-scripts.mjs scripts/a.selftest.ts --rs scripts/b.selftest.tsx scripts/z.selftest.mjs" } }) });
  assert.match(oldLine[0], /does not start scripts\/run-by-name\.mjs/);
  assert.deepEqual(oldLine.slice(1), [`${APP}/e2e/fixtures/made.selftest.mjs: no job of CI runs it`]);

  // It runs twice: still in the other list, still a step of its own, also named behind the runner.
  const twice = (change, where) => {
    const found = problems(change);
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], /a\.selftest\.ts: runs 2 times/);
    assert.ok(found[0].includes(where), found[0]);
  };
  twice({ [RUNNER_LIST]: "const suites = [{ cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/a.selftest.ts'] }];\n" }, RUNNER_LIST);
  twice({ [RUNNER_LIST]: "const suites = ['../../apps/control-plane/scripts/a.selftest.ts'];\n" }, RUNNER_LIST);
  twice({ ".github/workflows/ci.yml": `${base[".github/workflows/ci.yml"]}      - run: pnpm --filter @dodd/control-plane exec tsx scripts/a.selftest.ts\n` }, "the step");
  twice({ [`${APP}/package.json`]: JSON.stringify({ scripts: { selftest: "node scripts/run-by-name.mjs scripts/a.selftest.ts" } }) }, "package.json");

  // A wrong first line stops the run and is a problem of the comparison.
  assert.deepEqual(marksOf("// Self-test: about something.\n"), []);
  for (const text of ["// @selftest", "// @selftest react-sever", "//@selftest react-server", "// @selftest react-server slow", "// @selftest: react-server", "// @self-test react-server", "// @Selftest react-server", "// @selftest react-server ", "\uFEFF// @selftest slow", "// About.\n// @selftest react-server"]) {
    assert.throws(() => marksOf(text), /first line/, text);
    const change = { [`${APP}/scripts/x.selftest.ts`]: text };
    assert.throws(() => buildSuites(path.join(repo(change).root, APP)), /scripts\/x\.selftest\.ts: .*first line/, text);
    assert.match(problems(change)[0], /scripts\/x\.selftest\.ts: .*first line/, text);
  }

  // In halves, as CI runs them: together every self-test once. A half that no job runs, or that two jobs run, is named.
  const whole = buildSuites(app).map((s) => s.name).sort();
  assert.deepEqual(["1/2", "2/2"].flatMap((part) => buildSuites(app, part).map((s) => s.name)).sort(), whole);
  assert.throws(() => buildSuites(app, "3/2"), /is not <part>\/<parts>/);
  const halves = (...parts) => ({ ".github/workflows/ci.yml": base[".github/workflows/ci.yml"].replace(/.*control-plane selftest\n/, parts.map((part) => `      - run: pnpm --filter @dodd/control-plane selftest --shard ${part}\n`).join("")) });
  assert.deepEqual(problems(halves("1/2", "2/2")), []);
  const lost = problems(halves("1/2"));
  assert.equal(lost.length, buildSuites(app, "2/2").length, lost.join("\n"));
  assert.ok(lost.every((line) => line.endsWith("no job of CI runs it")), lost.join("\n"));
  const doubled = problems(halves("1/2", "2/2", "2/2"));
  assert.equal(doubled.length, buildSuites(app, "2/2").length, doubled.join("\n"));
  assert.ok(doubled.every((line) => line.includes("runs 2 times")), doubled.join("\n"));

  // An empty result is a failure, not a pass.
  const none = repo(without(/selftest\.(ts|tsx|mjs)$|specs/));
  assert.throws(() => buildSuites(path.join(none.root, APP)), /no self-test found/);
  assert.throws(() => buildSuites(path.join(temp, "missing")), /no self-test found/);
  assert.deepEqual(coverage(none.root, none.files).problems, ["Git knows no self-test of the dashboard"]);
  assert.match(coverage(none.root, [...none.files, `${APP}/scripts/a.selftest.ts`]).problems[0], /no self-test found/);
  console.log("run-by-name selftest passed");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
