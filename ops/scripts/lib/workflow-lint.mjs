// Lint of .github/workflows/ci.yml against the path map. The map says which jobs always run
// (`always`) and which groups exist; the workflow must agree, or a required check can go
// stuck or a heavy job can run (or be skipped) outside the map:
//   - every job but `ci-summary` is gated by a path-map group or is listed in the map's `always`.
//     A gated job has `needs: changes` and a job-level `if:` in the canonical form only (below);
//     a job gated only through the jobs it needs is refused (see GATED_BY_NEEDS);
//   - an `always` job carries no gate on the changes outputs;
//   - a job's step-level group gates name only groups its own job gate names (a group is "used" by the
//     job that tests it, not by any job in the file), and `CI_GROUPS` is never overridden;
//   - the job with the id `ci-summary` has no other display name, and no other job can display as `ci-summary`
//     (a required check is matched by that name);
//   - a browser suite that runs in parts (`e2e/run.mjs --shard`) is complete: exactly the jobs of ci-summary.mjs run it, each
//     the part its id ends in and no `--only`, and `dashboard-e2e` needs all of them and looks at their results, so no part of
//     the specs can be left out;
//   - every job is in `ci-summary.needs`, and `ci-summary` runs with exactly `if: always()`
//     (anything stricter is skipped when a job fails, and a skipped required check reports success);
//   - every group named in a gate (job- or step-level) is a declared group, and every declared
//     group is gated on somewhere;
//   - a step `if:` that names the groups in ANY form (env['CI_GROUPS'], another case, the needs output) is exactly
//     `contains(env.CI_GROUPS, '<group>')`: another form slips past the per-job subset rule above;
//   - no step writes CI_GROUPS to $GITHUB_ENV (it would override the value the gates read), and no job or step
//     sets `continue-on-error` to anything but false (a failed step or job would count as passed in ci-summary).
// Gates are read from the parsed YAML values (a comment cannot count), not from the raw text.
// Returns a list of problems, empty when the workflow agrees with the map. `yaml` is the
// `yaml` package (migrations.mjs yamlLib), passed in so this file has no dependency of its own.
//
// Canonical gate: a conjunction (`&&`) of these terms, at least one of the last two. A gated job must
// also carry the first two: without `!cancelled()` GitHub's implicit `success()` skips the job whenever
// any job it needs is skipped, and `ci-summary` (which counts a skip as a pass) would still be green.
//   !cancelled()   needs.changes.result == 'success'   needs.changes.outputs.code == 'true'
//   contains(needs.changes.outputs.groups, '<group>')  or  ( contains(...) || contains(...) )
// Nothing else is a gate: `gate && false`, `gate && github.event_name == 'push'`, a negation or
// `always() || gate` can skip or force a job independently of the map.
//
// GATED_BY_NEEDS: a job with no `if:` of its own whose needed jobs are all gated is refused. GitHub
// skips it only while every needed job is skipped and no `!cancelled()` or `always()` sits between,
// which a later edit upstream can break without touching this job; the cost of the explicit `if:`
// is one line, and the lint can then check the job on its own.
import { E2E_JOB, E2E_PARTS, MATRIX_JOB, matrixNodes } from '../ci-summary.mjs';

const SUMMARY = 'ci-summary';
const GATE_CONTAINS = String.raw`contains\(needs\.changes\.outputs\.groups,\s*'([a-z][a-z0-9-]*)'\)`;
const GROUP_REF = /contains\(\s*(?:env\.CI_GROUPS|needs\.changes\.outputs\.groups)\s*,\s*'([^']*)'\s*\)/g;
const TERM = {
  cancelled: /^!cancelled\(\)$/,
  success: /^needs\.changes\.result\s*==\s*'success'$/,
  code: /^needs\.changes\.outputs\.code\s*==\s*'true'$/,
  contains: new RegExp(`^${GATE_CONTAINS}$`),
};

// The one form of a step-level group gate. Anything else that mentions CI_GROUPS or the groups output is refused.
const STEP_GATE = /^contains\(env\.CI_GROUPS, '[a-z][a-z0-9-]*'\)$/;
const NAMES_GROUPS = /CI_GROUPS|outputs\.groups/i;
const isFalse = (v) => v === false || String(v).trim().toLowerCase() === 'false';

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(String);
const stripExpr = (s) => String(s).trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1').trim();

/** Split `text` at a top-level (outside parentheses and quotes) operator. */
function splitTop(text, op) {
  const parts = [];
  let depth = 0;
  let quote = false;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quote = !quote;
    else if (!quote && c === '(') depth++;
    else if (!quote && c === ')') depth--;
    else if (!quote && depth === 0 && text.startsWith(op, i)) {
      parts.push(text.slice(from, i).trim());
      from = i + op.length;
      i += op.length - 1;
    }
  }
  parts.push(text.slice(from).trim());
  return parts;
}

/**
 * Parse a job-level `if:` as a canonical gate: { gate: true, groups } when it is one, else
 * { gate: false, why }. `groups` are the groups its `contains` terms name; `code` says it
 * tests the code output.
 */
export function parseGate(raw) {
  const text = stripExpr(raw ?? '').replace(/\s+/g, ' ');
  if (!text) return { gate: false, why: 'it has no if:' };
  const groups = [];
  let code = false;
  let gateTerm = false;
  let cancelled = false;
  let success = false;
  for (const conj of splitTop(text, '&&')) {
    const inner = conj.startsWith('(') && conj.endsWith(')') && splitTop(conj.slice(1, -1), '||').length > 1 ? conj.slice(1, -1) : conj;
    const alts = splitTop(inner, '||');
    if (alts.length > 1 && !alts.every((a) => TERM.contains.test(a))) return { gate: false, why: `"${conj}" is not a canonical term` };
    if (alts.length > 1 || TERM.contains.test(alts[0])) {
      for (const a of alts) groups.push(TERM.contains.exec(a)[1]);
      gateTerm = true;
    } else if (TERM.code.test(alts[0])) code = gateTerm = true;
    else if (TERM.cancelled.test(alts[0])) cancelled = true;
    else if (TERM.success.test(alts[0])) success = true;
    else return { gate: false, why: `"${alts[0]}" is not a canonical term` };
  }
  if (!gateTerm) return { gate: false, why: 'it tests neither the code output nor a group' };
  return { gate: true, groups, code, cancelled, success };
}

const PART = ` --shard "\${GITHUB_JOB##*-}/${E2E_PARTS.length}" `;
const steps = (job) => (Array.isArray(job?.steps) ? job.steps : []);
const suiteSteps = (job) => steps(job).filter((s) => String(s?.run ?? '').includes('e2e/run.mjs'));

/** The problems of a browser suite in parts: together the parts must be the whole suite, and `dashboard-e2e` must answer for all. */
function shardProblems(jobs) {
  const running = Object.keys(jobs).filter((id) => suiteSteps(jobs[id]).length);
  const sharded = running.some((id) => suiteSteps(jobs[id]).some((s) => String(s.run).includes('--shard')));
  if (!sharded && running.every((id) => id === E2E_JOB)) return []; // the whole suite in the one job
  const problems = [];
  if (running.join() !== E2E_PARTS.join()) problems.push(`a browser suite in parts is run by exactly the jobs ${E2E_PARTS.join(', ')} (found ${running.join(', ')})`);
  for (const id of running) {
    const suite = suiteSteps(jobs[id]);
    const run = suite.length === 1 && suite[0].if === undefined && suite[0].env === undefined ? ` ${suite[0].run.trim()} ` : '';
    if (!run.includes(PART) || run.split('--shard').length !== 2 || /--(only|list)\b/.test(run)) problems.push(`job "${id}" must run e2e/run.mjs in one step without if: or env:, with${PART}and without --only or --list`);
    if (jobs[id].env?.GITHUB_JOB !== undefined || jobs[id].strategy !== undefined) problems.push(`job "${id}" must not set GITHUB_JOB or a strategy: its part is the number its id ends in`);
  }
  const gate = steps(jobs[E2E_JOB]).filter((s) => s?.if === undefined).map((s) => JSON.stringify(s)).join();
  for (const id of E2E_PARTS) {
    if (!list(jobs[E2E_JOB]?.needs).includes(id) || !gate.includes(`needs.${id}.result`)) problems.push(`job "${E2E_JOB}" must need "${id}" and look at needs.${id}.result in a step without if:`);
  }
  return problems;
}

export function lintWorkflow(text, map, yaml) {
  const problems = [];
  const doc = yaml.parse(text);
  const jobs = doc && typeof doc.jobs === 'object' && doc.jobs ? doc.jobs : null;
  if (!jobs) return ['the workflow has no jobs'];
  const names = Object.keys(jobs);
  const known = new Set(map.groups);
  const used = new Set();
  if (doc.env && 'CI_GROUPS' in doc.env) problems.push('the workflow sets CI_GROUPS in its top-level env');
  const displayed = new Map();
  const refs = (src) => [...String(src ?? '').matchAll(GROUP_REF)].map((m) => m[1]);

  for (const name of names.filter((n) => n !== SUMMARY)) {
    const job = jobs[name] ?? {};
    const cond = job.if === undefined ? '' : String(job.if);
    for (const g of refs(cond)) used.add(g);
    const steps = Array.isArray(job.steps) ? job.steps : [];
    const stepGroups = steps.flatMap((step) => refs(step?.if));
    for (const g of stepGroups) used.add(g);
    // CI_GROUPS is what the step gates read: it is the changes output, set once on the job, never overridden.
    if (job.env && 'CI_GROUPS' in job.env && stripExpr(job.env.CI_GROUPS) !== 'needs.changes.outputs.groups') problems.push(`job "${name}" overrides CI_GROUPS in its env`);
    else if (stepGroups.length && stripExpr(job.env?.CI_GROUPS ?? '') !== 'needs.changes.outputs.groups') problems.push(`job "${name}" has step gates on CI_GROUPS but its env does not set CI_GROUPS to the changes output`);
    for (const step of steps) if (step?.env && 'CI_GROUPS' in step.env) problems.push(`a step of job "${name}" overrides CI_GROUPS in its env`);
    for (const step of steps) {
      const gate = step?.if === undefined ? '' : stripExpr(step.if).replace(/\s+/g, ' ');
      if (NAMES_GROUPS.test(gate) && !STEP_GATE.test(gate)) problems.push(`job "${name}" has a step gate that names the groups in a form other than exactly contains(env.CI_GROUPS, '<group>'): ${JSON.stringify(String(step.if)).slice(0, 80)}`);
      if (/GITHUB_ENV/.test(String(step?.run ?? '')) && /CI_GROUPS/i.test(String(step?.run ?? ''))) problems.push(`a step of job "${name}" writes CI_GROUPS to GITHUB_ENV`);
      if (step && 'continue-on-error' in step && !isFalse(step['continue-on-error'])) problems.push(`a step of job "${name}" sets continue-on-error: a failed step would count as passed`);
    }
    if ('continue-on-error' in job && !isFalse(job['continue-on-error'])) problems.push(`job "${name}" sets continue-on-error: a failed job would count as passed in ${SUMMARY}`);
    const shown = job.name === undefined ? name : String(job.name);
    if (/\$\{\{/.test(shown)) problems.push(`job "${name}" has a computed display name (${JSON.stringify(shown)}), which could resolve to "${SUMMARY}"`);
    else if (shown.trim().toLowerCase() === SUMMARY) problems.push(`job "${name}" displays as "${SUMMARY}", the name of the required check`);
    // the check names this job produces: a matrix job shows as "<name> (<leg>)" for each leg (the legs of the `checks` job: ci-summary.mjs)
    let checkNames = [shown];
    if (job.strategy?.matrix !== undefined) {
      if (name !== MATRIX_JOB) problems.push(`job "${name}" is a matrix the lint cannot expand, so its check names are unknown`);
      else checkNames = [...new Set(['pull_request', 'push'].flatMap((ev) => matrixNodes(ev)))].map((n) => `${shown} (${n})`);
    }
    for (const cn of checkNames) {
      const key = cn.trim().toLowerCase();
      if (displayed.has(key) && displayed.get(key) !== name) problems.push(`jobs "${displayed.get(key)}" and "${name}" display as the same name ${JSON.stringify(cn)}, so a check name would not say which one passed`);
      else displayed.set(key, name);
    }
    if (map.always.includes(name)) {
      if (/needs\.changes\.outputs/.test(cond)) problems.push(`job "${name}" is in "always" but is gated on groups`);
    } else {
      const g = parseGate(job.if);
      if (!list(job.needs).includes('changes')) problems.push(`job "${name}" is neither gated by a path-map group nor listed in "always": it lacks needs: changes`);
      else if (!g.gate) problems.push(`job "${name}" is neither gated by a path-map group nor listed in "always": ${g.why}`);
      else {
        if (!g.cancelled || !g.success) problems.push(`job "${name}" is gated but its if: lacks ${[!g.cancelled && '!cancelled()', !g.success && "needs.changes.result == 'success'"].filter(Boolean).join(' and ')}: GitHub would skip it whenever a job it needs is skipped`);
        if (g.groups.length) for (const sg of new Set(stepGroups)) if (!g.groups.includes(sg)) problems.push(`job "${name}" gates a step on group "${sg}", which its own job gate does not name (${g.groups.join(', ')})`);
      }
    }
    if (!list(jobs[SUMMARY]?.needs).includes(name)) problems.push(`job "${name}" is not in ${SUMMARY}.needs`);
  }

  problems.push(...shardProblems(jobs));

  const summary = jobs[SUMMARY];
  if (!summary) problems.push(`the workflow has no ${SUMMARY} job`);
  else {
    if (summary.name !== undefined && String(summary.name) !== SUMMARY) problems.push(`the ${SUMMARY} job displays as ${JSON.stringify(String(summary.name))}, so the required check ${SUMMARY} would not be it`);
    if (stripExpr(summary.if ?? '') !== 'always()') problems.push(`${SUMMARY} must run with exactly if: always() (found ${JSON.stringify(summary.if ?? null)}) so it reports when a job failed`);
    for (const n of list(summary.needs)) if (!names.includes(n) || n === SUMMARY) problems.push(`${SUMMARY}.needs names "${n}", which is not another job of the workflow`);
  }

  for (const g of used) if (!known.has(g)) problems.push(`a gate names group "${g}", which the path map does not declare`);
  for (const g of map.groups) if (!used.has(g)) problems.push(`group "${g}" is declared in the path map but no job or step is gated on it`);
  return problems;
}
