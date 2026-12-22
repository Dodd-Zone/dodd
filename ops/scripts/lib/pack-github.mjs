// A single fixed host. Never run a pack, follow redirects, or send tokens to response URLs.
import { createHash } from 'node:crypto';
import { requireThat, sha } from './pack-bump.mjs';

// The only writes the batch may make, to a pack repo only: branch objects and refs, its own PR body, the
// dispatches of the pilot rehearsal and of ci.yml on a compatibility branch, and the annotated release tag.
// A tag ref must point at a tag object this adapter created, under the same name, so no lightweight tag can be made.
// The ruleset on v* tags lets only the repository owner create them, so the two tag writes carry the owner's own
// login (`tagToken`) and every other write the App token. A tag write without an owner token is refused.
const branch = /^compat\/core-\d+\.\d+\.\d+-[0-9a-f]{40}$/;
const tagName = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const exact = (value, ...keys) => Object.keys(value ?? {}).sort().join() === keys.join();
const writes = (repo, method, path, body, made) => /^Dodd-Zone\/dodd-pack-[a-z0-9-]+$/.test(repo) && (method === 'POST'
  ? /^(git\/(trees|commits)|pulls)$/.test(path) ||
    (path === 'git/tags' && exact(body, 'message', 'object', 'tag', 'type') && body.type === 'commit' && tagName.test(body.tag)) ||
    (path === 'git/refs' && exact(body, 'ref', 'sha') && (body.ref.startsWith('refs/heads/') && branch.test(body.ref.slice(11)) ||
      body.ref.startsWith('refs/tags/') && tagName.test(body.ref.slice(10)) && made.get(body.sha) === body.ref.slice(10))) ||
    (path === 'actions/workflows/pack-release.yml/dispatches' && exact(body, 'ref') && branch.test(body.ref)) ||
    (path === 'actions/workflows/ci.yml/dispatches' && exact(body, 'inputs', 'ref') && branch.test(body.ref) &&
      exact(body.inputs, 'core-ref') && /^v\d+\.\d+\.\d+$/.test(body.inputs['core-ref']))
  : method === 'PATCH' && ((path.startsWith('git/refs/heads/') && branch.test(path.slice(15)) && exact(body, 'force', 'sha') && body.force === false) ||
    (/^pulls\/\d+$/.test(path) && exact(body, 'body'))));

const OWNER_LOGIN = 'release tags are created with the repository owner\'s own gh login, never the App token: ' +
  'run `gh auth login` as the owner (a repository admin), or `gh auth switch` if another account is active, and repeat the command';
const tagStep = (method, path, body) => method === 'POST' && (path === 'git/tags' || (path === 'git/refs' && body.ref.startsWith('refs/tags/')));

export function github(token, writable, request = fetch, tagToken = undefined) {
  const made = new Map();
  return async (repo, path, method = 'GET', body) => {
    requireThat(writable || method === 'GET', 'preview is read-only');
    requireThat(method === 'GET' || writes(repo, method, path, body, made), `${method} ${path} is not allowed`);
    const tagging = tagStep(method, path, body);
    requireThat(!tagging || tagToken, OWNER_LOGIN);
    const bearer = tagging ? tagToken : token;
    const response = await request(`https://api.github.com/repos/${repo}/${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: {
        Accept: 'application/vnd.github+json', 'Content-Type': 'application/json',
        ...(bearer && { Authorization: 'Bearer ' + bearer }),
      },
      body: body && JSON.stringify(body),
    });
    if (response.status === 404 && method === 'GET') return null;
    requireThat(response.ok, `${method} ${path} returned HTTP ${response.status}`);
    const result = response.status === 204 ? null : await response.json();
    if (method === 'POST' && path === 'git/tags') made.set(result?.sha, body.tag);
    return result;
  };
}

// Run before a release writes anything: the tag token must be a user login with admin on every pack repo, which is
// who the ruleset lets create a v* tag. An App installation token has no `user`, so it is refused here, not at the tag.
export async function ownerPreflight(request, tagToken, repos) {
  requireThat(tagToken, OWNER_LOGIN);
  const get = async path => {
    const response = await request('https://api.github.com/' + path, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + tagToken },
    });
    requireThat(response.ok, `the owner login was refused by GET ${path} (HTTP ${response.status}): ${OWNER_LOGIN}`);
    return response.json();
  };
  const who = await get('user');
  requireThat(who?.type === 'User' && who.login, 'the tag token is not a user login: ' + OWNER_LOGIN);
  for (const repo of repos) {
    requireThat((await get('repos/' + repo))?.permissions?.admin === true, `${who.login} is not an admin of ${repo}: ${OWNER_LOGIN}`);
  }
}

export function oid(value) {
  requireThat(sha.test(value), 'expected a full commit SHA');
  return value;
}

export async function list(api, path, key) {
  const rows = [];
  for (let page = 1; page <= 30; page++) {
    const result = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
    const items = key ? result?.[key] : result;
    requireThat(Array.isArray(items), 'missing ' + path);
    rows.push(...items);
    if (items.length < 100) {
      requireThat(!key || rows.length === result.total_count, 'incomplete ' + path);
      return rows;
    }
  }
  throw Error('too many pages: ' + path);
}

export async function ref(api, name, optional = false) {
  let obj = (await api('git/ref/' + name))?.object;
  if (!obj && optional) return null;
  for (let i = 0; i < 3 && obj?.type === 'tag'; i++) obj = (await api('git/tags/' + oid(obj.sha)))?.object;
  requireThat(obj?.type === 'commit', 'missing or invalid ref ' + name);
  return oid(obj.sha);
}

export async function read(api, commit, path) {
  const blob = await api(`contents/${path}?ref=${oid(commit)}`);
  requireThat(blob?.type === 'file' && blob.encoding === 'base64', 'missing file ' + path);
  return new TextDecoder('utf8', { fatal: true }).decode(Buffer.from(blob.content, 'base64'));
}

// GitHub resolves a commit in git/trees but echoes the requested SHA, so read the commit's tree first:
// callers compare `tree` with a merge commit's tree and pass it as `base_tree`.
export async function tree(api, commit) {
  const object = await api(`git/commits/${oid(commit)}`);
  const sha = oid(object?.tree?.sha);
  const result = await api(`git/trees/${sha}?recursive=1`);
  requireThat(result && !result.truncated && result.sha === sha, 'missing or truncated pack tree');
  return { tree: sha, entries: new Map(result.tree.filter(e => e.type !== 'tree')
    .map(e => [e.path, e.mode + ':' + oid(e.sha)])) };
}

// Compare every leaf, including modes, without creating Git objects in preview.
export function matches(base, head, files) {
  const expected = new Map(base.entries);
  for (const [file, content] of Object.entries(files)) {
    requireThat(!expected.has(file) || expected.get(file).startsWith('100644:'), 'unexpected mode ' + file);
    if (content === null) expected.delete(file);
    else expected.set(file, '100644:' + createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest('hex'));
  }
  return expected.size === head.entries.size && [...expected].every(([p, blob]) => head.entries.get(p) === blob);
}

export async function writeBranch(api, branch, base, previous, files, message, stage, main, joined = null) {
  const changes = Object.entries(files).map(([path, content]) => ({
    path, mode: '100644', type: 'blob', ...(content === null ? { sha: null } : { content }),
  }));
  const next = await api('git/trees', 'POST', { base_tree: base.tree, tree: changes });
  const commit = await api('git/commits', 'POST', { tree: oid(next.sha), parents: previous ? [previous] : [base.commit, ...(joined ? [oid(joined)] : [])], message });
  const head = oid(commit.sha);
  requireThat(await ref(api, 'heads/stage') === stage && await ref(api, 'heads/main') === main &&
    await ref(api, 'heads/' + branch, true) === previous, 'branch moved during preparation');
  if (previous) await api('git/refs/heads/' + branch, 'PATCH', { sha: head, force: false });
  else await api('git/refs', 'POST', { ref: 'refs/heads/' + branch, sha: head });
  return head;
}

export class Pending extends Error {}

// Only a completed run on this exact head counts. Never substitute the most recent green run.
export async function workflow(api, { file, event, head, branch, candidate, dispatch, inputs, wait, evidence }) {
  const path = 'actions/workflows/' + file;
  let sent = false;
  for (;;) {
    const result = await api(`${path}/runs?event=${event}&head_sha=${head}&per_page=100`);
    requireThat(result && result.total_count <= 100, 'missing workflow or ambiguous run history');
    const run = result.workflow_runs.filter(r => r.head_sha === head && r.event === event &&
      r.head_repository?.full_name === r.repository?.full_name &&
      r.head_branch === branch)
      .sort((a, b) => b.id - a.id)[0];
    const label = `${file} ${event} ${branch}`;
    if (run) evidence[label] = { id: run.id, attempt: run.run_attempt, head, status: run.conclusion || run.status };
    if (run?.status === 'completed') {
      requireThat(run.conclusion === 'success', label + ' ' + run.conclusion);
      if (candidate) {
        const jobs = await list(api, `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, 'jobs');
        const green = name => jobs.some(j => (j.name === name || j.name.endsWith(' / ' + name)) && j.conclusion === 'success');
        for (const os of ['ubuntu-latest', 'windows-latest']) for (const node of [24, 26]) {
          for (const core of ['v0.60.0', 'v0.61.0', candidate]) {
            const name = `Checks (${os}, Node ${node}, core ${core})`;
            requireThat(green(name), 'missing successful ' + name);
          }
        }
        requireThat(green(event === 'release' ? 'release / publish' : 'rehearse / build'), 'producer job missing');
      }
      return run;
    }
    if (!run && dispatch && !sent) {
      requireThat(await ref(api, 'heads/' + branch) === head, 'dispatch ref moved');
      await api(path + '/dispatches', 'POST', { ref: branch, ...(inputs && { inputs }) });
      sent = true;
      continue;
    }
    if (!await wait()) throw new Pending(label + ' pending');
  }
}

export async function checks(api, head) {
  const checks = await list(api, `commits/${head}/check-runs?filter=latest`, 'check_runs');
  const status = await api(`commits/${head}/status`);
  requireThat(status && (!status.total_count || ['success', 'pending'].includes(status.state)) &&
    checks.every(c => c.status !== 'completed' || ['success', 'skipped', 'neutral'].includes(c.conclusion)),
  'failing checks on ' + head);
  if (!checks.length || checks.some(c => c.status !== 'completed') || (status.total_count && status.state === 'pending')) {
    throw new Pending('missing or pending checks on ' + head);
  }
}
