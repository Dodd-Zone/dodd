// A stand-in for gh (DODD_GH_BIN) over a JSON state file (STUB_STATE), for the
// council-status and council-gate self-tests. Serves (query strings ignored):
//   GET repos/<o>/<r>/pulls/<n>                state.prs[n] = { state, head, base?, baseSha?, headRepo?, headRef? (default branch-<n>), baseRepo?, body?, changedFiles?, headSeq?, baseSeq?, title?, association? (default MEMBER) }; headSeq and baseSeq = the
//                                              author = the id of who opened it (default: the first account of .github/review-rule.json);
//                                              head or base to answer on the 1st, 2nd, ... read (the last one sticks): a PR that moves
//   GET .../commits/<sha>/statuses             state.statuses[sha], newest first, each { context, state,
//                                              description, creator: { login, id } }
//   GET .../commits/<sha>/status               the combined status (newest status of each context)
//   POST .../statuses/<sha>                    recorded in state.posts, put first in state.statuses[sha] with
//                                              creator STUB_CREATOR / STUB_CREATOR_ID (default "council-app[bot]", 5001);
//                                              refused with 403 unless GH_TOKEN equals STUB_TOKEN (when that is set);
//                                              posts record `token: true|false` (the fake token matched), never the token
//   GET apps/<slug>                            state.apps[slug] = { id } (default: council-app = 9001)
//   GET users/<login>                          (403 when STUB_USERS_NEED_TOKEN is set and GH_TOKEN is not STUB_TOKEN) state.users[login] = { id, type } (default: council-app[bot] = 5001 Bot)
//   graphql (merge queue)                      state.queue = null (no queue) or the entries' nodes
//                                              [{ state, baseCommit: { oid }, headCommit: { oid, committedDate }, pullRequest: { number } }];
//                                              state.queuePages = [[nodes], [nodes], ...] pages them (cursor "p<k>", -f after=p<k>)
//                                              state.queueSeq = [[nodes], [nodes], ...] answers the 1st listing with the 1st, the 2nd with the 2nd, ... (the last sticks); an entry null = a queue with
//                                              no merge queue, 'fail' = the listing fails (HTTP 500): a queue that changes between two runs' reads (a group that merges while it is judged)
//   graphql (open pull requests)               state.openPrs = [{ number, head, parents: [..], ...more fields of the pull request, status? }] (council-carry.mjs, council-small.mjs)
//   graphql (one pull request's history)        state.history = { headRefOid?, authors: [ids], verdicts: [the text of the council status of each commit], moves } (review-tier.mjs; default: its head, one own commit, no status, never retargeted); logged in state.calls as "history"
//   GET .../actions/variables/<name>           state.variables[name]
//   GET .../compare/<a>...<b>?per_page=1       { status: state.compare["<a>...<b>"] ?? "ahead" }
//   GET .../compare/stage...<sha>?per_page=1   { status: state.compare["stage...<sha>"] ?? "ahead" } (the bare name: what a tag named stage could answer)
//   GET .../git/ref/heads/<name>               state.refs["heads/<name>"]: a SHA = { ref: "refs/heads/<name>", object: { sha, type: "commit" } },
//                                              any other value is answered as it is; missing = HTTP 404
//   GET .../compare/<a>...<b> with --jq        state.commits = [{ sha, parents: [..], subject }], printed as the
//                                              "sha<TAB>parents<TAB>subject" lines the gate's jq produces
//   state.canned[<endpoint or endpoint?query>]  a fixed answer for any other GET (checked first): a value; { lines: [..] } printed one
//                                              JSON object per line (a --jq listing); { seq: [v1, v2, ..] } v1 on the 1st read, v2 on the 2nd, ...
//                                              (the last one sticks); { fail: "text" } fails with that text. Every canned read is logged in state.calls.
// STUB_FAIL=<substring> fails any call whose endpoint contains it.
// STUB_COMPARE_BYTES=<n> puts a patch of n characters into every comparison read without --jq.
import fs from 'node:fs';
const args = process.argv.slice(2);
const file = process.env.STUB_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const rest = args[1] === '-X' ? args.slice(3) : args.slice(1); // evidence.mjs calls: gh api -X GET <endpoint>
const full = rest.find((a) => !a.startsWith('--')) ?? '';
const endpoint = full.split('?')[0];
if (process.env.STUB_404 && full.includes(process.env.STUB_404)) { process.stderr.write('HTTP 404: Not Found\n'); process.exit(1); }
if (process.env.STUB_FAIL && full.includes(process.env.STUB_FAIL)) { process.stderr.write('HTTP 500: stub failure\n'); process.exit(1); }
const out = (v) => { process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)); process.exit(0); };
const hit = st.canned?.[full] ?? st.canned?.[endpoint];
if (hit !== undefined) {
  let v = hit;
  st.counts ??= {};
  if (v?.seq) { const k = st.counts[endpoint] ?? 0; st.counts[endpoint] = k + 1; v = v.seq[Math.min(k, v.seq.length - 1)]; }
  // GitHub fills a run's pull_requests from the pull requests as they are NOW (open, same head commit and branch; none for a fork's run),
  // not as they were when the run ran: a run that does not set pull_requests gets that list here.
  const runsOf = /^repos\/([^/]+\/[^/]+)\/actions\/runs$/.exec(endpoint);
  if (runsOf && Array.isArray(v?.workflow_runs)) {
    const now = (r) => (r.head_repository?.full_name !== runsOf[1] ? [] : Object.entries(st.prs ?? {})
      .filter(([n, p]) => p.state === 'open' && p.head === r.head_sha && (p.headRef ?? `branch-${n}`) === r.head_branch)
      .map(([n, p]) => ({ number: Number(n), head: { sha: p.head, ref: r.head_branch }, base: { ref: p.base ?? 'stage', sha: p.baseSha ?? 'b'.repeat(40) } })));
    v = { ...v, workflow_runs: v.workflow_runs.map((r) => (r.pull_requests === undefined ? { ...r, pull_requests: now(r) } : r)) };
  }
  st.calls = [...(st.calls ?? []), full];
  fs.writeFileSync(file, JSON.stringify(st));
  if (v?.fail) { process.stderr.write(v.fail + '\n'); process.exit(1); }
  out(v?.lines ? v.lines.map((l) => JSON.stringify(l)).join('\n') + '\n' : v);
}
let m;
if (endpoint === 'graphql') {
  const f = {}; for (let i = 0; i < args.length; i++) if (args[i] === '-f' || args[i] === '-F') { const [k, ...v] = args[++i].split('='); f[k] = v.join('='); }
  if (/\bpullRequest\(/.test(f.query ?? '')) {
    const h = { authors: [53573740], moves: 0, ...st.history };
    st.calls = [...(st.calls ?? []), 'history'];
    fs.writeFileSync(file, JSON.stringify(st));
    out({ data: { repository: { pullRequest: { headRefOid: h.headRefOid ?? st.prs[f.number].head, commits: { totalCount: h.commits ?? h.authors.length, nodes: h.authors.map((id, i) => ({ commit: { author: { user: id === null ? null : { databaseId: id } }, status: h.verdicts?.[i] ? { context: { description: h.verdicts[i] } } : null } })) }, timelineItems: { totalCount: h.moves + 8, filteredCount: h.moves } } } } });
  }
  if (/\bpullRequests\(/.test(f.query ?? '')) out({ data: { repository: { pullRequests: { nodes: (st.openPrs ?? []).map(({ head, parents = [], status = null, ...more }) => ({ headRefOid: head, commits: { nodes: [{ commit: { oid: head, status, parents: { nodes: parents.map((oid) => ({ oid })) } } }] }, ...more })) } } } });
  if (st.queuePages) {
    const k = f.after ? Number(f.after.slice(1)) : 0;
    st.graphqlCalls = (st.graphqlCalls ?? 0) + 1;
    fs.writeFileSync(file, JSON.stringify(st));
    out({ data: { repository: { mergeQueue: { entries: { pageInfo: { hasNextPage: k + 1 < st.queuePages.length, endCursor: 'p' + (k + 1) }, nodes: st.queuePages[k] ?? [] } } } } });
  }
  if (st.queueSeq) {
    st.counts ??= {};
    const k = st.counts.queueSeq ?? 0;
    st.counts.queueSeq = k + 1;
    fs.writeFileSync(file, JSON.stringify(st));
    const at = st.queueSeq[Math.min(k, st.queueSeq.length - 1)];
    if (at === 'fail') { process.stderr.write('HTTP 500: stub failure\n'); process.exit(1); }
    out({ data: { repository: { mergeQueue: at === null ? null : { entries: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: at } } } } });
  }
  out({ data: { repository: { mergeQueue: st.queue == null ? null : { entries: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: st.queue } } } } });
}
if ((m = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(endpoint))) {
  const p = st.prs[m[2]];
  if (!p) { process.stderr.write('HTTP 404\n'); process.exit(1); }
  let [head, baseSha] = [p.head, p.baseSha ?? 'b'.repeat(40)];
  if (p.headSeq || p.baseSeq) {
    st.counts ??= {};
    const k = st.counts['pr' + m[2]] ?? 0;
    st.counts['pr' + m[2]] = k + 1;
    const at = (seq, d) => (seq ? seq[Math.min(k, seq.length - 1)] : d);
    [head, baseSha] = [at(p.headSeq, head), at(p.baseSeq, baseSha)];
    fs.writeFileSync(file, JSON.stringify(st));
  }
  out({ number: Number(m[2]), state: p.state, user: { id: p.author ?? 53573740 }, head: { sha: head, ref: p.headRef ?? `branch-${m[2]}`, repo: { full_name: p.headRepo ?? m[1] } }, base: { ref: p.base ?? 'stage', sha: baseSha, repo: { full_name: p.baseRepo ?? m[1] } }, title: p.title ?? `Pull request ${m[2]}`, author_association: p.association ?? 'MEMBER', body: p.body ?? '', changed_files: p.changedFiles });
}
if ((m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/statuses$/.exec(endpoint))) out(st.statuses[m[1]] ?? []);
if ((m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/status$/.exec(endpoint))) {
  const seen = new Set();
  const cur = (st.statuses[m[1]] ?? []).filter((s) => !seen.has(s.context) && seen.add(s.context));
  out({ sha: m[1], total_count: cur.length, state: !cur.length || cur.some((s) => s.state === 'pending') ? 'pending' : cur.every((s) => s.state === 'success') ? 'success' : 'failure', statuses: cur });
}
if ((m = /^repos\/[^/]+\/[^/]+\/statuses\/([0-9a-f]{40})$/.exec(endpoint))) {
  const f = {}; for (let i = 0; i < args.length; i++) if (args[i] === '-f') { const [k, ...v] = args[++i].split('='); f[k] = v.join('='); }
  if (process.env.STUB_TOKEN && process.env.GH_TOKEN !== process.env.STUB_TOKEN) { process.stderr.write('HTTP 403: Resource not accessible by integration\n'); process.exit(1); }
  st.posts.push({ sha: m[1], method: args[args.indexOf('--method') + 1], token: !!process.env.STUB_TOKEN && process.env.GH_TOKEN === process.env.STUB_TOKEN, ...f });
  st.statuses[m[1]] = [{ context: f.context, state: f.state, description: f.description, target_url: f.target_url ?? null, creator: { login: process.env.STUB_CREATOR || 'council-app[bot]', id: Number(process.env.STUB_CREATOR_ID || 5001) } }, ...(st.statuses[m[1]] ?? [])];
  fs.writeFileSync(file, JSON.stringify(st)); out({ id: 1 });
}
if ((m = /^repos\/[^/]+\/[^/]+\/compare\/([0-9a-f]{40}\.\.\.[0-9a-f]{40}|stage\.\.\.[0-9a-f]{40})$/.exec(endpoint))) {
  if (args.includes('--jq')) out((st.commits ?? []).map((c) => `${c.sha}\t${c.parents.join(',')}\t${c.subject}`).join('\n') + '\n');
  const answer = { status: st.compare?.[m[1]] ?? 'ahead' };
  if (!process.env.STUB_COMPARE_BYTES) out(answer);
  // written before the exit: process.stdout.write to a pipe is asynchronous on Windows, and exit would cut it off
  const bytes = Buffer.from(JSON.stringify({ ...answer, files: [{ patch: 'x'.repeat(Number(process.env.STUB_COMPARE_BYTES)) }] }));
  for (let at = 0; at < bytes.length;) at += fs.writeSync(1, bytes, at);
  process.exit(0);
}
if ((m = /^repos\/[^/]+\/[^/]+\/git\/ref\/(heads\/[^/]+)$/.exec(endpoint))) {
  const v = st.refs?.[m[1]];
  if (v === undefined) { process.stderr.write('HTTP 404: Not Found\n'); process.exit(1); }
  out(typeof v === 'string' ? { ref: `refs/${m[1]}`, object: { sha: v, type: 'commit' } } : v);
}
if ((m = /^apps\/([^/]+)$/.exec(endpoint))) {
  const slug = decodeURIComponent(m[1]);
  const a = st.apps?.[slug] ?? (slug === 'council-app' ? { id: 9001 } : null);
  if (!a) { process.stderr.write('HTTP 404\n'); process.exit(1); }
  out({ id: a.id, slug });
}
if ((m = /^users\/([^/]+)$/.exec(endpoint))) {
  if (process.env.STUB_TOKEN && process.env.STUB_USERS_NEED_TOKEN && process.env.GH_TOKEN !== process.env.STUB_TOKEN) { process.stderr.write('HTTP 403: not the app token\n'); process.exit(1); }
  const login = decodeURIComponent(m[1]);
  const u = st.users?.[login] ?? (login === 'council-app[bot]' ? { id: 5001, type: 'Bot' } : null);
  if (!u) { process.stderr.write('HTTP 404\n'); process.exit(1); }
  out({ login, id: u.id, type: u.type });
}
if ((m = /^repos\/[^/]+\/[^/]+\/actions\/variables\/([A-Z_]+)$/.exec(endpoint))) {
  const v = st.variables?.[m[1]];
  if (v === undefined) { process.stderr.write('HTTP 404\n'); process.exit(1); }
  out({ name: m[1], value: v });
}
process.stderr.write('stub: unhandled ' + args.join(' ') + '\n'); process.exit(1);
