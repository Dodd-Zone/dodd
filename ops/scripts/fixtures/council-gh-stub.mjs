// A stand-in for gh (DODD_GH_BIN) over a JSON state file (STUB_STATE), for the
// council-status and council-gate self-tests. Serves GET repos/<o>/<r>/pulls/<n>,
// GET .../commits/<sha>/status, POST .../statuses/<sha> (recorded in state.posts and
// applied to the commit's statuses) and GET .../compare/<a>...<b> (the commit subjects
// in state.subjects). STUB_FAIL=<substring> fails any call whose endpoint contains it.
import fs from 'node:fs';
const args = process.argv.slice(2);
const file = process.env.STUB_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const endpoint = args.slice(1).find((a) => !a.startsWith('--')) ?? '';
if (process.env.STUB_FAIL && endpoint.includes(process.env.STUB_FAIL)) { process.stderr.write('HTTP 500: stub failure\n'); process.exit(1); }
const out = (v) => { process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)); process.exit(0); };
let m;
if ((m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint))) { const p = st.prs[m[1]]; if (!p) { process.stderr.write('HTTP 404\n'); process.exit(1); } out({ number: Number(m[1]), state: p.state, head: { sha: p.head }, base: { ref: 'stage' } }); }
if ((m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/status$/.exec(endpoint))) out({ state: 'pending', statuses: st.statuses[m[1]] ?? [] });
if ((m = /^repos\/[^/]+\/[^/]+\/statuses\/([0-9a-f]{40})$/.exec(endpoint))) {
  const f = {}; for (let i = 0; i < args.length; i++) if (args[i] === '-f') { const [k, ...v] = args[++i].split('='); f[k] = v.join('='); }
  st.posts.push({ sha: m[1], method: args[args.indexOf('--method') + 1], ...f });
  st.statuses[m[1]] = [...(st.statuses[m[1]] ?? []).filter((s) => s.context !== f.context), { context: f.context, state: f.state, description: f.description, target_url: f.target_url ?? null }];
  fs.writeFileSync(file, JSON.stringify(st)); out({ id: 1 });
}
if (/\/compare\//.test(endpoint)) out(st.subjects.join('\n') + '\n');
process.stderr.write('stub: unhandled ' + args.join(' ') + '\n'); process.exit(1);
