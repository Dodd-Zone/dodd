// Lint of .github/workflows/ci.yml against the path map. The map says which jobs always run
// (`always`) and which groups exist; the workflow must agree, or a required check can go
// stuck or a heavy job can run (or be skipped) outside the map:
//   - every job but `ci-summary` is gated by a path-map group (a job-level `if:` on
//     `needs.changes.outputs.code == 'true'` or `contains(needs.changes.outputs.groups, '<group>')`,
//     with `needs: changes`) or is listed in the map's `always`;
//   - an `always` job carries no such group gate;
//   - every job is in `ci-summary.needs`, and `ci-summary` runs `if: always()`;
//   - every group named in a gate (job- or step-level) is a declared group, and every declared
//     group is gated on somewhere.
// Returns a list of problems, empty when the workflow agrees with the map. `yaml` is the
// `yaml` package (migrations.mjs yamlLib), passed in so this file has no dependency of its own.
const SUMMARY = 'ci-summary';
const GATE = /contains\(\s*(?:env\.CI_GROUPS|needs\.changes\.outputs\.groups)\s*,\s*'([^']*)'\s*\)/g;
const CODE_GATE = /needs\.changes\.outputs\.code\s*==\s*'true'/;

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(String);

export function lintWorkflow(text, map, yaml) {
  const problems = [];
  const doc = yaml.parse(text);
  const jobs = doc && typeof doc.jobs === 'object' && doc.jobs ? doc.jobs : null;
  if (!jobs) return ['the workflow has no jobs'];
  const names = Object.keys(jobs);
  const known = new Set(map.groups);
  const gatesOf = (src) => [...String(src).matchAll(GATE)].map((m) => m[1]);

  for (const name of names.filter((n) => n !== SUMMARY)) {
    const job = jobs[name] ?? {};
    const cond = String(job.if ?? '');
    const groupGates = gatesOf(cond);
    const gated = CODE_GATE.test(cond) || groupGates.length > 0;
    if (map.always.includes(name)) {
      if (gated) problems.push(`job "${name}" is in "always" but is gated on groups`);
    } else if (!gated || !list(job.needs).includes('changes')) {
      problems.push(`job "${name}" is neither gated by a path-map group (needs: changes and an if: on its code or groups output) nor listed in "always"`);
    }
    if (!list(jobs[SUMMARY]?.needs).includes(name)) problems.push(`job "${name}" is not in ${SUMMARY}.needs`);
  }

  const summary = jobs[SUMMARY];
  if (!summary) problems.push(`the workflow has no ${SUMMARY} job`);
  else {
    if (!/\balways\(\)/.test(String(summary.if ?? ''))) problems.push(`${SUMMARY} must run with if: always() so it reports when a job failed`);
    for (const n of list(summary.needs)) if (!names.includes(n) || n === SUMMARY) problems.push(`${SUMMARY}.needs names "${n}", which is not another job of the workflow`);
  }

  const used = new Set(gatesOf(text));
  for (const g of used) if (!known.has(g)) problems.push(`a gate names group "${g}", which the path map does not declare`);
  for (const g of map.groups) if (!used.has(g)) problems.push(`group "${g}" is declared in the path map but no job or step is gated on it`);
  return problems;
}
