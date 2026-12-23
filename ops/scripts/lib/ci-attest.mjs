// What the council's trusted side reads about CI, from sources a PR does not control (design note, "The safety rule" 3):
//   - lintHeadWorkflow: the head's ci.yml run through the BASE's workflow lint (lib/workflow-lint.mjs of this checkout, the map of the
//     base commit). A PR's own ci.yml defines the `changes` job and the gates, so only a lint that is not the PR's can check them.
//   - attestHeavyJobs: when the base classifier selects ALL groups for a PR (a self-protected path, an unmapped one, a symlink...), every
//     heavy job of the head's run must have concluded `success` in the Actions API. Skipped, cancelled, failed or missing is no PASS:
//     the PR's ci.yml could have gated those jobs off. The heavy jobs are the ones of the BASE's ci.yml (not in the map's `always`,
//     not ci-summary), so a head that drops a job does not drop it from the expectation.
// Everything is read through the GitHub API (contents at a commit, the runs and jobs of the head), never from a checkout of the PR.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E_JOB, E2E_SHARDS, MATRIX_JOB, matrixNodes } from '../ci-summary.mjs';
import { ghApi } from './council.mjs';
import { yamlLib } from './migrations.mjs';
import { MAP_FILE, contentsText, mapFromContents } from './path-map.mjs';
import { lintWorkflow } from './workflow-lint.mjs';

const CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const CI_FILE = '.github/workflows/ci.yml';
const SUMMARY = 'ci-summary';

/** The text of <file> at <ref> through the contents API; throws (with gh's message) when it cannot be read as a regular file. */
function textAt(repo, ref, file, env) {
  const text = contentsText(ghApi(`repos/${repo}/contents/${file}?ref=${ref}`, { env }));
  if (text === null) throw new Error(`${file} at ${ref.slice(0, 12)} is not a readable regular file`);
  return text;
}

const baseMap = (repo, baseSha, env) => mapFromContents(ghApi(`repos/${repo}/contents/${MAP_FILE}?ref=${baseSha}`, { env }), `${MAP_FILE} at ${baseSha.slice(0, 12)}`);

/** The yaml package of this checkout, or an error that says what to do (a checkout without its dependencies installed has none). */
export function loadYaml(load = () => yamlLib(CORE_ROOT)) {
  try {
    return load();
  } catch (e) {
    throw Object.assign(new Error(`the yaml package cannot be loaded (${String(e?.message ?? e).split('\n')[0]}): run from a checkout with dependencies installed (pnpm install)`), { permanent: true });
  }
}

/** The problems of the head's ci.yml under the base's lint and map ([] when it agrees with the map). Throws when something cannot be read. */
export function lintHeadWorkflow({ repo, headSha, baseSha, env = process.env, load, yaml = loadYaml(load) }) {
  const map = baseMap(repo, baseSha, env);
  let text;
  try {
    text = textAt(repo, headSha, CI_FILE, env);
  } catch (e) {
    if (/HTTP 404/.test(e.message)) return [`the head has no ${CI_FILE}`];
    throw e;
  }
  try {
    return lintWorkflow(text, map, yaml);
  } catch (e) {
    return [`the head's ${CI_FILE} cannot be parsed: ${e.message.split('\n')[0]}`];
  }
}

/** The job names of the base's ci.yml that must succeed in a pull_request run when every group is selected. Throws when it cannot say. */
export function heavyJobNames({ repo, baseSha, env = process.env, load, yaml = loadYaml(load) }) {
  const map = baseMap(repo, baseSha, env);
  const jobs = yaml.parse(textAt(repo, baseSha, CI_FILE, env))?.jobs;
  if (!jobs || typeof jobs !== 'object') throw new Error(`the base's ${CI_FILE} has no jobs`);
  const names = [];
  for (const [id, job] of Object.entries(jobs)) {
    if (id === SUMMARY || map.always.includes(id)) continue;
    const shown = job?.name === undefined ? id : String(job.name);
    if (/\$\{\{/.test(shown)) throw new Error(`the base's job "${id}" has a computed name, so its check name is unknown`);
    if (job?.strategy?.matrix) {
      const legs = id === MATRIX_JOB ? matrixNodes('pull_request') : id === E2E_JOB ? E2E_SHARDS : null;
      if (!legs) throw new Error(`the base's job "${id}" is a matrix this attestation does not know`);
      names.push(...legs.map((n) => `${shown} (${n})`));
    } else names.push(shown);
  }
  if (!names.length) throw new Error(`the base's ${CI_FILE} has no heavy job`);
  return names;
}

const PAGE = 100;
// a base branch change in the timeline: a retarget by hand, or by GitHub itself when the branch a stacked pull request was based on is deleted
const BASE_CHANGES = new Set(['base_ref_changed', 'automatic_base_change_succeeded']);
const MAX_PAGES = 20;

/** The time of the latest base-branch change of pull request #<number> (ms), or null when it never was retargeted. Throws when it cannot be read. */
export function lastBaseChange(repo, number, env = process.env) {
  let latest = null;
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`the timeline of pull request #${number} has more than ${MAX_PAGES * PAGE} events: cannot tell when its base last changed`);
    const events = ghApi(`repos/${repo}/issues/${number}/timeline?per_page=${PAGE}&page=${page}`, { env });
    if (!Array.isArray(events)) throw new Error(`the timeline of pull request #${number} is unreadable`);
    for (const e of events) {
      if (!BASE_CHANGES.has(e?.event)) continue;
      const at = Date.parse(e.created_at);
      if (!Number.isFinite(at)) throw new Error(`a ${e.event} event of pull request #${number} has no readable time`);
      if (latest === null || at > latest) latest = at;
    }
    if (events.length < PAGE) return latest;
  }
}

/**
 * { ok, why } for pull request #<number> at <headSha>: when `ci.all` (the base classifier selected every group), every heavy job of the
 * newest pull_request run of the head's ci.yml that belongs to THIS pull request concluded success, exactly once per job name.
 * GitHub fills a run's `pull_requests` from the pull request as it is NOW (its current base and head), so that list alone proves nothing.
 * A run counts only when it is a `pull_request` run of ci.yml for this head commit, of the pull request's own head branch and repository
 * (a fork's run, or another branch's run of the same commit, is not), lists this pull request and no other, and was created strictly after the
 * pull request's base branch last changed (a run from before a retarget ran against another base). A lookup that fails throws (the caller
 * treats it as a transient failure).
 */
export function attestHeavyJobs({ repo, number, headSha, baseSha, ci, env = process.env, yaml, load }) {
  if (!ci?.all) return { ok: true, why: 'not every group was selected', attested: false };
  const expected = heavyJobNames({ repo, baseSha, env, yaml, load });
  const pull = ghApi(`repos/${repo}/pulls/${number}`, { env });
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  const baseRef = pull?.base?.ref;
  const headRef = pull?.head?.ref;
  if (typeof baseRef !== 'string' || !baseRef || typeof headRef !== 'string' || !headRef) return { ok: false, why: `cannot read the branches of pull request #${number}` };
  if (!same(pull.base?.repo?.full_name, repo) || !same(pull.head?.repo?.full_name, repo)) return { ok: false, why: `pull request #${number} is not from a branch of ${repo} (a fork's runs are not attested)` };
  const since = lastBaseChange(repo, number, env);
  const list = ghApi(`repos/${repo}/actions/runs?head_sha=${headSha}&event=pull_request&per_page=100`, { env });
  const mine = (r) => r?.path === CI_FILE
    && r.event === 'pull_request'
    && String(r.head_sha).toLowerCase() === headSha
    && r.head_branch === headRef
    && same(r.head_repository?.full_name, repo)
    && Array.isArray(r.pull_requests) && r.pull_requests.length === 1
    && r.pull_requests[0]?.number === number && r.pull_requests[0].base?.ref === baseRef && String(r.pull_requests[0].head?.sha).toLowerCase() === headSha
    && (since === null || Date.parse(r.created_at) > since);
  const runs = (Array.isArray(list?.workflow_runs) ? list.workflow_runs : []).filter(mine);
  if (!runs.length) return { ok: false, why: `the head has no ${CI_FILE} run for pull request #${number} into ${baseRef} (the run must be a pull_request run of this pull request's own branch, created after its base last changed, and listing no other pull request; a run of another pull request, base or fork does not count; a retargeted or stacked pull request needs a fresh CI run after the retarget, and a re-run keeps the old creation time and the pull_request trigger does not fire on a retarget: push a new commit, or close and reopen the pull request)` };
  const run = runs.reduce((a, b) => (Number(b.run_number) > Number(a.run_number) ? b : a));
  if (run.status !== 'completed') return { ok: false, why: `its newest ${CI_FILE} run is ${run.status}, not completed` };
  const jobs = ghApi(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, { env });
  if (!Array.isArray(jobs?.jobs) || !Number.isInteger(jobs.total_count) || jobs.jobs.length < jobs.total_count) throw new Error(`cannot read every job of run ${run.id}`);
  // the jobs must be those of this run's latest attempt, not of another run or an earlier attempt
  if (!Number.isInteger(run.run_attempt) || jobs.jobs.some((j) => j?.run_id !== run.id || j.run_attempt !== run.run_attempt)) return { ok: false, why: `the jobs read for run ${run.id} are not all of its attempt ${run.run_attempt}` };
  const bad = expected.flatMap((name) => {
    const found = jobs.jobs.filter((j) => j?.name === name);
    if (found.length !== 1) return [`${name}: ${found.length ? `${found.length} jobs with this name` : 'missing'}`];
    return found[0].conclusion === 'success' ? [] : [`${name}: ${found[0].conclusion ?? found[0].status}`];
  });
  return bad.length ? { ok: false, why: `every group was required but heavy jobs did not succeed (${bad.join(', ')})` } : { ok: true, why: `${expected.length} heavy jobs succeeded`, attested: true };
}
