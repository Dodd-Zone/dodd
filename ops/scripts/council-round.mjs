// What council-queue-reporter.mjs asks GitHub once per run, and what it remembers from run to run (docs/shipping.md, "What the reporter
// remembers"). The job runs every minute, and in most minutes nothing has changed.
//
// readRound asks one question for everything that can change an answer: the merge queue with its pull requests, their approvals and their CI,
// and the open pull requests whose head is a merge. Anything missing in the answer throws: the run posts nothing and remembers nothing.
//
// The memory (queue-memory.json beside last-run.json) only saves work that ends in "nothing to do". It never leads to a post: what is posted
// is judged from fresh lookups. It is dropped as a whole when the file is missing, damaged or written by another configuration or another
// version of this code, and each entry counts only for exactly the facts it was made from, for one day at most.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { computeLevel } from './lib/council-pass.mjs';
import { COUNCIL_CONTEXT, INTEGRATION_BRANCH, SHA_RE } from './lib/council.mjs';
import { runGh } from './lib/gh.mjs';

const MAX_PAGES = 20;
const ACTIONS_APP = 15368;
/** A head with more CI runs than this is judged in every run: one that is not listed could have changed. */
const MAX_SUITES = 30;
const STATUS = `status{context(name:"${COUNCIL_CONTEXT}"){state description creator{__typename login ...on Bot{databaseId} ...on User{databaseId}}}}`;
const PAGE = 'totalCount pageInfo{hasNextPage endCursor}';
const QUEUE = `mergeQueue(branch:$branch)@include(if:$queue){entries(first:100,after:$after){${PAGE} nodes{state baseCommit{oid} headCommit{oid committedDate parents(first:3){nodes{oid}} ${STATUS}} pullRequest{number state headRefOid baseRefName baseRefOid timelineItems(itemTypes:[BASE_REF_CHANGED_EVENT,AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT],first:1){filteredCount} commits(last:1){nodes{commit{oid ${STATUS} checkSuites(last:${MAX_SUITES},filterBy:{appId:${ACTIONS_APP}}){totalCount nodes{databaseId status conclusion updatedAt}}}}}}}}}`;
const PULLS = `pullRequests(first:100,after:$pullsAfter,states:OPEN,baseRefName:$branch,orderBy:{field:UPDATED_AT,direction:DESC})@include(if:$pulls){${PAGE} nodes{number headRefOid baseRefOid commits(last:1){nodes{commit{oid ${STATUS} parents(first:3){nodes{oid ${STATUS}}}}}}}}`;
const QUERY = `query($owner:String!,$name:String!,$branch:String!,$ref:String!,$queue:Boolean!,$pulls:Boolean!,$after:String,$pullsAfter:String){repository(owner:$owner,name:$name){ref(qualifiedName:$ref){target{oid}} ${QUEUE} ${PULLS}}}`;

export const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The value, unless GitHub left it out (null is an answer, a missing field is not) or it has another type than <type>. */
function given(value, what, type = null) {
  if (value === undefined || (type && typeof value !== type)) throw new Error(`the answer has no usable ${what}`);
  return value;
}
const listOf = (value, what) => {
  if (!Array.isArray(value?.nodes) || value.nodes.some((n) => !n)) throw new Error(`the answer has no usable ${what}`);
  return value.nodes;
};

/** The dodd/council status of a commit in the shape of councilStatusOf (lib/council.mjs), or null when it has none. */
function statusOf(commit) {
  const s = given(commit.status, 'status') && given(commit.status.context, 'status');
  if (!s) return null;
  const by = given(s.creator, 'creator of a status');
  return {
    state: given(s.state, 'state of a status', 'string').toLowerCase(),
    description: given(s.description, 'text of a status') ?? '',
    creator: by ? `${given(by.login, 'creator of a status', 'string')}${by.__typename === 'Bot' ? '[bot]' : ''}` : null,
    creatorId: by?.databaseId == null ? null : String(by.databaseId),
  };
}

/** The commit at the head of a pull request, or null when GitHub's list of its commits is behind its head, or empty. */
function headCommitOf(p) {
  const head = given(p.headRefOid, 'head of a pull request', 'string');
  const [node] = listOf(p.commits, 'commits of a pull request');
  return node && given(node.commit?.oid, 'head commit of a pull request', 'string') === head ? node.commit : null;
}

/** Everything about a queued pull request that its group's verdict depends on, or null when that is not certain (then it is judged in every run). */
function factsOf(p) {
  if (!p) return null;
  const facts = {
    number: given(p.number, 'number of a pull request', 'number'),
    state: given(p.state, 'state of a pull request', 'string').toLowerCase(),
    head: p.headRefOid,
    base: given(p.baseRefName, 'base of a pull request', 'string'),
    baseSha: given(p.baseRefOid, 'base commit of a pull request', 'string'),
    moves: given(p.timelineItems?.filteredCount, 'base changes of a pull request', 'number'), // the CI has to be newer than the last one
  };
  const commit = headCommitOf(p);
  if (!commit) return null;
  const ci = listOf(commit.checkSuites, 'CI runs of a pull request').map((s) => [given(s.databaseId, 'number of a CI run', 'number'), given(s.status, 'state of a CI run', 'string'), given(s.conclusion, 'result of a CI run'), given(s.updatedAt, 'time of a CI run', 'string')]);
  return given(commit.checkSuites.totalCount, 'number of CI runs', 'number') === ci.length ? { ...facts, council: statusOf(commit), ci } : null;
}

/**
 * Did judgeGroup read, for every pull request of the group, just what the listing says? Only then is its verdict the one for these facts:
 * a FIX that was replaced by a PASS between the two would otherwise be remembered as a PASS.
 */
export function sameFacts(facts, prs) {
  const of = (p, council) => digest([p.state, p.head, p.base, p.baseSha, council && [council.state, council.description, council.creatorId]]);
  return !!facts && facts.length === prs.length && facts.every((f) => {
    const seen = prs.find((p) => p.number === f.number)?.seen;
    return !!seen && of(f, f.council) === of(seen.pull, seen.council);
  });
}

/** Add an entry of the merge queue to its group (entries built into one group share the group commit). One without a group commit yet is skipped. */
function addEntry(groups, n) {
  const facts = factsOf(given(n.pullRequest, 'pull request of a queue entry'));
  const head = given(n.headCommit, 'group commit')?.oid;
  const base = given(n.baseCommit, 'base commit of a group')?.oid;
  if (!SHA_RE.test(head ?? '') || !SHA_RE.test(base ?? '')) return;
  if (!groups.has(head)) groups.set(head, { head, base, baseConflict: false, committedAt: n.headCommit.committedDate ?? null, prs: [], states: [], merged: listOf(n.headCommit.parents, 'parents of a group commit')[1]?.oid ?? null, status: statusOf(n.headCommit), facts: [] });
  const g = groups.get(head);
  if (g.base !== base) g.baseConflict = true;
  if (n.pullRequest?.number) g.prs.push(n.pullRequest.number);
  if (n.state) g.states.push(n.state);
  g.facts = facts && g.facts ? [...g.facts, facts] : null;
}

/** An open pull request whose head is a commit with two parents: what council-carry.mjs asks about. Null for any other. */
function mergedPull(p) {
  const commit = headCommitOf(p);
  if (!commit) return null;
  const parents = listOf(commit.parents, 'parents of a commit');
  const council = statusOf(commit);
  if (parents.length !== 2 || ![commit, ...parents].every((c) => SHA_RE.test(c.oid ?? ''))) return null;
  return { number: p.number, head: commit.oid, parents: parents.map((c) => c.oid), baseSha: given(p.baseRefOid, 'base commit of a pull request', 'string'), council, approval: statusOf(parents[0]) };
}

/**
 * The one question of a run. Returns
 *   groups: the groups of the merge queue of <branch> in queue order, one per distinct group commit: [{ head, base, baseConflict,
 *           committedAt, prs: [n], states, merged (the head that its last merge took in), status (the dodd/council status on it), facts (see factsOf; null: judge it in every run) }];
 *   pulls:  the open pull requests into <branch> whose head is a merge (mergedPull), changed last first;
 *   open:   the numbers of all open pull requests into <branch>;
 *   tip:    the commit refs/heads/<branch> points at.
 * <queue> and <pulls> choose the parts; every page is read. A repository with no merge queue has no groups. Throws when gh fails, when
 * something is missing in the answer and when there are more than MAX_PAGES pages: never a partial view.
 */
export function readRound(repo, env, { queue = true, pulls = true, branch = INTEGRATION_BRANCH } = {}) {
  const [owner, name] = repo.split('/');
  const fail = (why) => new Error(`cannot list ${queue ? 'the merge queue' : 'the open pull requests'}: ${why}`);
  const groups = new Map();
  const open = new Map();
  let tip = null;
  // each list: its cursor, how many entries were read, and whether it is still asked for
  const parts = { queue: { field: 'mergeQueue', want: queue, after: null, seen: 0 }, pulls: { field: 'pullRequests', want: pulls, after: null, seen: 0 } };
  for (let page = 0; parts.queue.want || parts.pulls.want; page++) {
    if (page >= MAX_PAGES) throw fail(`more than ${MAX_PAGES} pages of entries`);
    const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `branch=${branch}`, '-f', `ref=refs/heads/${branch}`, '-F', `queue=${parts.queue.want}`, '-F', `pulls=${parts.pulls.want}`];
    if (parts.queue.after) args.push('-f', `after=${parts.queue.after}`);
    if (parts.pulls.after) args.push('-f', `pullsAfter=${parts.pulls.after}`);
    const r = runGh(args, { env, timeoutMs: 60_000 });
    if (r.status !== 0) throw fail((r.stderr || '').split('\n')[0] || `gh exit ${r.status}`);
    let data;
    try {
      data = JSON.parse(r.stdout);
    } catch {
      throw fail('unreadable output');
    }
    if (data?.errors?.length) throw fail(String(data.errors[0]?.message ?? 'GraphQL error').slice(0, 200));
    try {
      const answer = given(data?.data?.repository ?? undefined, 'repository');
      tip = given(answer.ref, 'branch')?.target?.oid ?? null;
      for (const part of Object.values(parts).filter((p) => p.want)) {
        const found = given(answer[part.field], part.field);
        const list = part.field === 'mergeQueue' ? found && given(found.entries ?? undefined, 'entries') : found;
        part.want = false;
        if (!list && part.field === 'mergeQueue') continue; // no merge queue
        const nodes = listOf(list, 'entries');
        part.seen += nodes.length;
        for (const n of nodes) {
          if (part.field === 'mergeQueue') addEntry(groups, n);
          else open.set(given(n.number, 'number of a pull request', 'number'), mergedPull(n));
        }
        if (given(list.pageInfo?.hasNextPage, 'next page', 'boolean')) {
          if (!list.pageInfo.endCursor) throw new Error('a next page without a cursor');
          Object.assign(part, { want: true, after: list.pageInfo.endCursor });
        } else if (given(list.totalCount, 'number of entries', 'number') !== part.seen) throw new Error(`${part.seen} of ${list.totalCount} entries`);
      }
    } catch (e) {
      throw fail(e.message);
    }
  }
  return { groups: [...groups.values()], pulls: [...open.values()].filter(Boolean), open: [...open.keys()], tip: SHA_RE.test(tip ?? '') ? tip : null };
}

/** The JSON object in <file>; {} when there is none that can be read. */
export function readMemory(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** One value for the code that decides: the scripts below with every file of this checkout they import. Any change to it gives another one. */
export function codeVersion(files = ['council-queue-reporter.mjs', 'review-tier.mjs'].map((f) => path.join(HERE, f))) {
  const seen = new Map();
  const add = (file) => {
    if (seen.has(file)) return;
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      // a path that is only named in a comment
    }
    seen.set(file, digest(text));
    for (const m of text.matchAll(/\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g)) add(path.resolve(path.dirname(file), m[1]));
  };
  files.forEach(add);
  return digest([...seen.values()]);
}

const DAY_MS = 24 * 60 * 60_000;
const KINDS = ['app', 'groups', 'levels', 'refused', 'tried', 'unseen', 'waits'];

/**
 * The memory of the reporter in <file>, for exactly this <owner> (repository, configuration and code). <kind> is one of KINDS; an entry is
 * recalled only for the same <key>, the digest of the facts it was made from, and for <maxAge>. Without a file it lives as long as the process.
 */
export function openMemory({ file = null, owner, now = Date.now, warn = console.error }) {
  const stored = file ? readMemory(file) : {};
  const mine = stored.data?.owner === owner && stored.sum === digest(stored.data);
  const data = mine ? stored.data : { owner, ...Object.fromEntries(KINDS.map((k) => [k, {}])) };
  let written = mine ? stored.sum : null;
  const save = () => {
    const sum = digest(data);
    if (!file || sum === written) return;
    try {
      writeJsonAtomic(file, { sum, data });
      written = sum;
    } catch (e) {
      warn(`council-queue-reporter: could not write its memory (${e.code ?? e.message}); the next run asks again`);
    }
  };
  return {
    recall(kind, id, key, maxAge = DAY_MS) {
      const e = data[kind][id];
      return e && e.key === key && e.at <= now() && now() - e.at < maxAge ? e.value : null;
    },
    /** Is there an entry at all, for whatever facts? */
    has: (kind, id) => Object.hasOwn(data[kind], id),
    keep(kind, id, key, value) {
      data[kind][id] = { key, at: now(), value };
      save();
    },
    forget(kind, id) {
      delete data[kind][id];
      save();
    },
    /** Forget every entry of <kind> but those of <ids>. */
    only(kind, ids) {
      const keep = new Set(ids.map(String));
      for (const id of Object.keys(data[kind])) if (!keep.has(id)) delete data[kind][id];
      save();
    },
  };
}

/**
 * computeLevel with the memory: the level of a pull request is a function of its head, its base commit, the map there and this code.
 * <pull> is the pull request as it was just read (prNow); without it, or when the answer is for other commits, nothing is remembered.
 */
export const levelWith = (memory, compute = computeLevel) => (repo, number, env, pull) => {
  const key = pull ? digest([pull.head, pull.base, pull.baseSha]) : null;
  const known = key && memory?.recall('levels', number, key);
  if (known) return known;
  const level = compute(repo, number, env);
  if (key && level.headSha === pull.head && level.baseSha === pull.baseSha) memory?.keep('levels', number, key, { ...level, files: level.files.map(({ path: p, from }) => ({ path: p, from })) });
  return level;
};
