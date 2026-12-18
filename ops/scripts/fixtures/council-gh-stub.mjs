// A stand-in for gh (DODD_GH_BIN) over a JSON state file (STUB_STATE), for the
// council-status and council-gate self-tests. Serves (query strings ignored):
//   GET repos/<o>/<r>/pulls/<n>                state.prs[n] = { state, head, base?, baseSha? }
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
//   GET .../actions/variables/<name>           state.variables[name]
//   GET .../compare/<a>...<b>?per_page=1       { status: state.compare["<a>...<b>"] ?? "ahead" }
//   GET .../compare/<a>...<b> with --jq        state.commits = [{ sha, parents: [..], subject }], printed as the
//                                              "sha<TAB>parents<TAB>subject" lines the gate's jq produces
// STUB_FAIL=<substring> fails any call whose endpoint contains it.
import fs from 'node:fs';
const args = process.argv.slice(2);
const file = process.env.STUB_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const full = args.slice(1).find((a) => !a.startsWith('--')) ?? '';
const endpoint = full.split('?')[0];
if (process.env.STUB_404 && full.includes(process.env.STUB_404)) { process.stderr.write('HTTP 404: Not Found\n'); process.exit(1); }
if (process.env.STUB_FAIL && full.includes(process.env.STUB_FAIL)) { process.stderr.write('HTTP 500: stub failure\n'); process.exit(1); }
const out = (v) => { process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)); process.exit(0); };
let m;
if (endpoint === 'graphql') {
  const f = {}; for (let i = 0; i < args.length; i++) if (args[i] === '-f') { const [k, ...v] = args[++i].split('='); f[k] = v.join('='); }
  if (st.queuePages) {
    const k = f.after ? Number(f.after.slice(1)) : 0;
    st.graphqlCalls = (st.graphqlCalls ?? 0) + 1;
    fs.writeFileSync(file, JSON.stringify(st));
    out({ data: { repository: { mergeQueue: { entries: { pageInfo: { hasNextPage: k + 1 < st.queuePages.length, endCursor: 'p' + (k + 1) }, nodes: st.queuePages[k] ?? [] } } } } });
  }
  out({ data: { repository: { mergeQueue: st.queue == null ? null : { entries: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: st.queue } } } } });
}
if ((m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint))) {
  const p = st.prs[m[1]];
  if (!p) { process.stderr.write('HTTP 404\n'); process.exit(1); }
  out({ number: Number(m[1]), state: p.state, head: { sha: p.head }, base: { ref: p.base ?? 'stage', sha: p.baseSha ?? 'b'.repeat(40) } });
}
if ((m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/statuses$/.exec(endpoint))) out(st.statuses[m[1]] ?? []);
if ((m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/status$/.exec(endpoint))) {
  const seen = new Set();
  out({ state: 'pending', statuses: (st.statuses[m[1]] ?? []).filter((s) => !seen.has(s.context) && seen.add(s.context)) });
}
if ((m = /^repos\/[^/]+\/[^/]+\/statuses\/([0-9a-f]{40})$/.exec(endpoint))) {
  const f = {}; for (let i = 0; i < args.length; i++) if (args[i] === '-f') { const [k, ...v] = args[++i].split('='); f[k] = v.join('='); }
  if (process.env.STUB_TOKEN && process.env.GH_TOKEN !== process.env.STUB_TOKEN) { process.stderr.write('HTTP 403: Resource not accessible by integration\n'); process.exit(1); }
  st.posts.push({ sha: m[1], method: args[args.indexOf('--method') + 1], token: !!process.env.STUB_TOKEN && process.env.GH_TOKEN === process.env.STUB_TOKEN, ...f });
  st.statuses[m[1]] = [{ context: f.context, state: f.state, description: f.description, target_url: f.target_url ?? null, creator: { login: process.env.STUB_CREATOR || 'council-app[bot]', id: Number(process.env.STUB_CREATOR_ID || 5001) } }, ...(st.statuses[m[1]] ?? [])];
  fs.writeFileSync(file, JSON.stringify(st)); out({ id: 1 });
}
if ((m = /^repos\/[^/]+\/[^/]+\/compare\/([0-9a-f]{40}\.\.\.[0-9a-f]{40})$/.exec(endpoint))) {
  if (args.includes('--jq')) out((st.commits ?? []).map((c) => `${c.sha}\t${c.parents.join(',')}\t${c.subject}`).join('\n') + '\n');
  out({ status: st.compare?.[m[1]] ?? 'ahead' });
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
