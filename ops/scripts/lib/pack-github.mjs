// A single fixed host. Never run a pack, follow redirects, or send tokens to response URLs.
import { requireThat, sha } from './pack-bump.mjs';

export function github(token, request = fetch) {
  return async (repo, path, method = 'GET', body) => {
    requireThat(method === 'GET', 'preview is read-only');
    const response = await request(`https://api.github.com/repos/${repo}/${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: {
        Accept: 'application/vnd.github+json', 'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: body && JSON.stringify(body),
    });
    if (response.status === 404 && method === 'GET') return null;
    requireThat(response.ok, `${method} ${path} returned HTTP ${response.status}`);
    return response.status === 204 ? null : response.json();
  };
}

export function oid(value) {
  requireThat(sha.test(value), 'expected a full commit SHA');
  return value;
}

export async function list(api, path, key) {
  const rows = [];
  for (let page = 1; ; page++) {
    const result = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
    const items = key ? result?.[key] : result;
    requireThat(Array.isArray(items), 'missing ' + path);
    rows.push(...items);
    if (items.length < 100) {
      requireThat(!key || rows.length === result.total_count, 'incomplete ' + path);
      return rows;
    }
  }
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

export async function tree(api, commit) {
  const result = await api(`git/trees/${oid(commit)}?recursive=1`);
  requireThat(result && !result.truncated, 'missing or truncated pack tree');
  return { tree: oid(result.sha), entries: new Map(result.tree.filter(e => e.type !== 'tree')
    .map(e => [e.path, e.mode + ':' + oid(e.sha)])) };
}

export class Pending extends Error {}
