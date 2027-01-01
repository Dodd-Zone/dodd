// Selftest for evidence.mjs, kept in its own file so each skill file stays under the 64 KiB
// activation limit. Run it through `node <path>/evidence.mjs selftest`; it spawns evidence.mjs.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function selftest({ SELF, OPEN, CLOSE, quoteArg }) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-selftest-'));
  const results = [];
  const baseEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
  delete baseEnv.EVIDENCE_NO_GH;
  delete baseEnv.EVIDENCE_GH_JS;
  const node = (args, cwd, extra) => spawnSync(process.execPath, [SELF, ...args], { cwd, encoding: 'utf8', env: { ...baseEnv, ...extra } });
  const sh = (args, cwd, extra) => {
    const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...baseEnv, ...extra } });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (dir, msg, epoch) => {
    fs.writeFileSync(path.join(dir, 'f.txt'), msg + '\n');
    sh(['add', 'f.txt'], dir);
    const d = `${epoch} +0000`;
    sh(['commit', '-q', '-m', msg], dir, { GIT_COMMITTER_DATE: d, GIT_AUTHOR_DATE: d });
    return sh(['rev-parse', 'HEAD'], dir);
  };
  const criteria = {
    criteria: [{ criterion: 'works', covered_by: 'node -v' }],
    failure_paths: [{ path: 'bad input', test: 'node -v' }],
    unverified: ['macOS not run'],
  };

  function fixture(name) {
    const dir = path.join(tmpRoot, name);
    fs.mkdirSync(dir);
    sh(['init', '-q'], dir);
    const head = commit(dir, 'c1', Math.floor(Date.now() / 1000) - 600);
    fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), '.evidence/\n');
    const run = node(['run', '--', 'node', '-v'], dir);
    fs.writeFileSync(path.join(dir, '.evidence', 'criteria.json'), JSON.stringify(criteria));
    const built = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json'], dir);
    const pack = JSON.parse(fs.readFileSync(path.join(dir, '.evidence', 'pack.json'), 'utf8'));
    return { dir, head, run, built, pack };
  }
  const bodyOf = (pack) => `PR text\n\n${OPEN}\n\`\`\`json\n${JSON.stringify(pack, null, 2)}\n\`\`\`\n${CLOSE}\n`;
  const writeText = (f, text) => {
    const p = path.join(f.dir, '.evidence', 'body.md');
    fs.writeFileSync(p, text);
    return p;
  };
  const clone = (p) => JSON.parse(JSON.stringify(p));
  const expect = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? '' : detail });
  const OFF = ['--offline', '--allow-no-ci'];
  const checkWith = (f, pack, flags = OFF, extra) => node(['check', '--body-file', writeText(f, bodyOf(pack)), ...flags], f.dir, extra);
  const checkText = (f, text, flags = OFF) => node(['check', '--body-file', writeText(f, text), ...flags], f.dir);
  const wants = (name, r, code, tag, mustHave) => {
    const out = r.stdout + r.stderr;
    const ok = r.status === code
      && (!tag || out.includes(`FAIL ${tag}`))
      && (tag || code !== 0 || !out.includes('FAIL '))
      && (code === 0 ? out.includes('PASS') : !out.includes('PASS'))
      && (!mustHave || out.includes(mustHave));
    expect(name, ok, `exit ${r.status}, output: ${out.trim()}`);
  };
  const wantsFail = (name, r, tag) => wants(name, r, 1, tag);

  // fake gh for the CI scenarios
  const fakeGh = path.join(tmpRoot, 'fake-gh.cjs');
  fs.writeFileSync(fakeGh, [
    "const fs = require('node:fs');",
    "const scen = JSON.parse(fs.readFileSync(process.env.EVIDENCE_FAKE_GH, 'utf8'));",
    'const p = process.argv[process.argv.length - 1];',
    "const hit = Object.keys(scen).find((k) => p.endsWith(k)) ?? Object.keys(scen).find((k) => p.split('?')[0].endsWith(k));",
    'for (const [k, v] of Object.entries(scen)) {',
    '  if (k !== hit) continue;',
    "  if (v.fail) { process.stderr.write('gh: ' + v.fail + '\\n'); process.exit(1); }",
    "  if (v.mb) return void process.stdout.write('x'.repeat(v.mb << 20));",
    '  return void process.stdout.write(v.raw !== undefined ? v.raw : JSON.stringify(v.json));', // no exit: it would cut a large answer
    '}',
    "process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1);",
    '',
  ].join('\n'));
  // CI is read live only for a local .evidence/pack.json or a PR; a body file never verifies CI.
  const ghEnv = (f, scen) => {
    const sf = path.join(f.dir, '.evidence', 'gh.json');
    fs.writeFileSync(sf, JSON.stringify(scen));
    return { EVIDENCE_GH_JS: fakeGh, EVIDENCE_FAKE_GH: sf };
  };
  const ciCheck = (f, scen, flags = [], pack = f.pack) => {
    fs.writeFileSync(path.join(f.dir, '.evidence', 'pack.json'), JSON.stringify(pack, null, 2));
    return node(['check', ...flags], f.dir, ghEnv(f, scen));
  };
  const elsewhere = path.join(tmpRoot, 'elsewhere'); // not a git repo: forces the commit-API fallback
  fs.mkdirSync(elsewhere);
  const prCheck = (f, scen, { cwd = f.dir, pr = '7' } = {}) => node(['check', '--pr', pr], cwd, ghEnv(f, scen));
  const prScen = (f, o = {}) => {
    const H = o.head || f.head;
    return {
      'pulls/7': { json: { head: { sha: o.prHead || H }, body: bodyOf(o.pack || f.pack) } },
      [`commits/${H}`]: { json: { sha: o.apiSha || H, commit: { committer: { date: new Date(Date.now() - 600e3).toISOString() } } } },
      ...mkScen(H, [okRun(H)]),
    };
  };
  const R1 = 'check-runs?per_page=100&page=1';
  const R2 = 'check-runs?per_page=100&page=2';
  const mkScen = (head, runs, o = {}) => ({
    [R1]: { json: { total_count: o.total ?? runs.length, check_runs: runs } },
    [R2]: { json: { total_count: o.total ?? runs.length, check_runs: [] } },
    '/status': o.status || { json: { state: 'pending', sha: head, total_count: 0, statuses: [] } },
  });
  let runIds = 0;
  const okRun = (head, o = {}) => ({ id: ++runIds, name: 'ci', status: 'completed', conclusion: 'success', head_sha: head, html_url: 'https://example.invalid/run/1', ...o });

  try {
    // 1. good pack, read from a PR-body style block
    let f = fixture('good');
    expect('run exits 0 and records', f.run.status === 0 && fs.existsSync(path.join(f.dir, '.evidence', 'checks.jsonl')), f.run.stderr);
    expect('build prints markers', f.built.status === 0 && f.built.stdout.includes(OPEN) && f.built.stdout.includes(CLOSE), f.built.stderr);
    wants('good pack passes (body file, offline + allow-no-ci)', checkWith(f, f.pack), 0, null, 'CI: unverified');
    wants('good pack passes (.evidence/pack.json)', node(['check', ...OFF], f.dir), 0);
    const body = path.join(f.dir, '.evidence', 'built-body.md');
    fs.writeFileSync(body, f.built.stdout);
    wants('build stdout block is checkable', node(['check', '--body-file', body, ...OFF], f.dir), 0);

    // 2. wrong head
    f = fixture('wronghead');
    wantsFail('wrong head fails', checkWith(f, { ...f.pack, head: 'a'.repeat(40) }), 'HEAD_MISMATCH');

    // 3. stale check: a later commit makes the earlier check predate the head
    f = fixture('stale');
    const head2 = commit(f.dir, 'c2', Math.floor(Date.now() / 1000) + 3600);
    wantsFail('stale check fails', checkWith(f, { ...f.pack, head: head2 }), 'STALE_CHECK');
    const rebuilt = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json'], f.dir);
    expect('build drops stale checks and warns', rebuilt.stderr.includes('dropped') && rebuilt.stderr.includes('no fresh checks'), rebuilt.stderr);
    wantsFail('pack built without fresh checks fails', node(['check', ...OFF], f.dir), 'NO_CHECKS');

    // 4. criterion without covered_by
    f = fixture('uncovered');
    wantsFail('criterion without covered_by fails', checkWith(f, { ...f.pack, criteria: [{ criterion: 'works', result: 'pass' }] }), 'UNCOVERED_CRITERION');

    // 5. T2 without failure_paths
    f = fixture('nofp');
    wantsFail('T2 without failure_paths fails', checkWith(f, { ...f.pack, failure_paths: [] }), 'NO_FAILURE_PATHS');
    wants('T3 without failure_paths passes', checkWith(f, { ...f.pack, tier: 'T3', failure_paths: [] }), 0);

    // 6. missing unverified field
    f = fixture('nounv');
    const { unverified, ...rest } = f.pack;
    wantsFail('missing unverified fails', checkWith(f, rest), 'MISSING_UNVERIFIED');
    wants('empty unverified is accepted', checkWith(f, { ...f.pack, unverified: [] }), 0);

    // 7. CI not success as recorded in the pack
    f = fixture('ci');
    wantsFail('recorded CI failure fails', checkWith(f, { ...f.pack, ci: { conclusion: 'failure', sha: f.head } }), 'CI_NOT_SUCCESS');

    // 8. failing check passes its exit code through and breaks the pack
    f = fixture('failing');
    const bad = node(['run', '--', 'node', '-e', 'process.exit(3)'], f.dir);
    expect('run passes exit code through', bad.status === 3, `exit ${bad.status}`);
    const recs = fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect('failing run is recorded', recs.length === 2 && recs[1].exit_code === 3 && recs[1].head === f.head && recs[1].clean === true, JSON.stringify(recs));
    node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json'], f.dir);
    wantsFail('pack with a failing check fails', node(['check', ...OFF], f.dir), 'CHECK_FAILED');

    // 9. dirty tree refuses to build
    f = fixture('dirty');
    fs.writeFileSync(path.join(f.dir, 'f.txt'), 'edited\n');
    const d = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json'], f.dir);
    expect('dirty tree refuses to build', d.status === 1 && d.stderr.includes('uncommitted'), `exit ${d.status} ${d.stderr}`);

    // ---- fix round 1 ----

    // blocker 1: a non-object or incomplete pack never passes
    f = fixture('shape');
    for (const [label, json] of [['false', 'false'], ['null', 'null'], ['a number', '7'], ['a string', '"ok"'], ['an array', '[]'], ['an empty object', '{}']]) {
      wantsFail(`pack that is ${label} fails (block)`, checkText(f, `${OPEN}${json}${OPEN.replace('evidence', '/evidence')}`), null);
    }
    fs.writeFileSync(path.join(f.dir, '.evidence', 'pack.json'), 'false');
    wantsFail('pack.json holding false fails', node(['check', ...OFF], f.dir), 'BAD_PACK');
    wantsFail('block "false" fails with gh disabled too', node(['check', '--body-file', writeText(f, `${OPEN}false${CLOSE}`), ...OFF], f.dir, { EVIDENCE_NO_GH: '1' }), 'BAD_PACK');
    for (const [label, mut] of [
      ['criteria as a string', (p) => { p.criteria = 'all good'; }],
      ['checks as an object', (p) => { p.checks = {}; }],
      ['a non-object check', (p) => { p.checks = [1]; }],
      ['a missing tier', (p) => { delete p.tier; }],
      ['a numeric head', (p) => { p.head = 5; }],
      ['a wrong schema', (p) => { p.schema = 2; }],
      ['a non-object ci', (p) => { p.ci = 'ok'; }],
    ]) {
      const p = clone(f.pack); mut(p);
      wantsFail(`pack with ${label} fails`, checkWith(f, p), 'BAD_PACK');
    }

    // blocker 2: CI must be complete, successful and on the pack head
    f = fixture('cichecks');
    const H = f.head;
    fs.writeFileSync(path.join(f.dir, '.evidence', 'pack.json'), JSON.stringify(f.pack, null, 2));
    wantsFail('gh disabled and no --offline fails', node(['check'], f.dir, { EVIDENCE_NO_GH: '1' }), 'CI_UNAVAILABLE');
    wantsFail('--offline without --allow-no-ci fails as unverified', node(['check', '--body-file', writeText(f, bodyOf(f.pack)), '--offline'], f.dir), 'CI_UNVERIFIED');
    wants('verdict says CI: unverified offline', node(['check', '--body-file', writeText(f, bodyOf(f.pack)), '--offline'], f.dir), 1, 'CI_UNVERIFIED', 'CI: unverified');
    wants('successful CI on the head passes', ciCheck(f, mkScen(H, [okRun(H)]), []), 0, null, 'CI: verified');
    wants('success plus a skipped run passes', ciCheck(f, mkScen(H, [okRun(H), okRun(H, { conclusion: 'skipped' })]), []), 0);
    wantsFail('HTTP 422 on check-runs fails', ciCheck(f, { [R1]: { fail: 'Unprocessable Entity (HTTP 422)' } }, []), 'CI_UNAVAILABLE');
    wantsFail('HTTP 404 on check-runs fails', ciCheck(f, { [R1]: { fail: 'Not Found (HTTP 404)' } }, []), 'CI_UNAVAILABLE');
    wantsFail('network error fails', ciCheck(f, { [R1]: { fail: 'dial tcp: connection refused' } }, []), 'CI_UNAVAILABLE');
    wantsFail('invalid JSON from gh fails', ciCheck(f, { [R1]: { raw: '<html>' } }, []), 'CI_UNAVAILABLE');
    wantsFail('status endpoint error fails', ciCheck(f, { ...mkScen(H, [okRun(H)]), '/status': { fail: 'Not Found (HTTP 404)' } }, []), 'CI_UNAVAILABLE');
    wantsFail('missing status field fails', ciCheck(f, mkScen(H, [okRun(H, { status: undefined })]), []), 'CI_NOT_SUCCESS');
    wantsFail('in-progress run fails', ciCheck(f, mkScen(H, [okRun(H, { status: 'in_progress', conclusion: null })]), []), 'CI_NOT_SUCCESS');
    wantsFail('failed run fails', ciCheck(f, mkScen(H, [okRun(H), okRun(H, { conclusion: 'failure' })]), []), 'CI_NOT_SUCCESS');
    // a cancelled run is excused only by a newer successful run of the same check
    const app = { id: 1 };
    let suites = 0;
    const textRun = (o = {}) => okRun(H, { app, name: 'pr-text', check_suite: { id: ++suites }, ...o });
    const cancelledRun = (o = {}) => textRun({ conclusion: 'cancelled', ...o });
    wants('a cancelled run replaced by a newer successful run passes', ciCheck(f, mkScen(H, [cancelledRun(), textRun()]), []), 0, null, 'CI: verified');
    { const older = cancelledRun(); const newer = textRun(); wants('... in either order in the answer', ciCheck(f, mkScen(H, [newer, older]), []), 0, null, 'CI: verified'); }
    wantsFail('a cancelled run alone fails', ciCheck(f, mkScen(H, [okRun(H), cancelledRun()]), []), 'CI_NOT_SUCCESS');
    wantsFail('a cancelled run newer than the successful one fails', ciCheck(f, mkScen(H, [textRun(), cancelledRun()]), []), 'CI_NOT_SUCCESS');
    wantsFail('a newer success of another check does not excuse it', ciCheck(f, mkScen(H, [cancelledRun(), textRun({ name: 'ci' })]), []), 'CI_NOT_SUCCESS');
    wantsFail('a newer success of the same name from another app does not excuse it', ciCheck(f, mkScen(H, [cancelledRun(), textRun({ app: { id: 2 } })]), []), 'CI_NOT_SUCCESS');
    wantsFail('runs without an app are never matched', ciCheck(f, mkScen(H, [cancelledRun({ app: undefined }), textRun({ app: undefined })]), []), 'CI_NOT_SUCCESS');
    wantsFail('a newer skipped run does not excuse it', ciCheck(f, mkScen(H, [okRun(H), cancelledRun(), textRun({ conclusion: 'skipped' })]), []), 'CI_NOT_SUCCESS');
    { const old = textRun({ conclusion: 'cancelled' }); wants('a re-run of the cancelled run itself passes', ciCheck(f, mkScen(H, [old, textRun({ check_suite: old.check_suite })]), []), 0, null, 'CI: verified'); }
    { const first = textRun(); const second = cancelledRun(); wantsFail('a re-run of an older run does not excuse a newer cancelled one', ciCheck(f, mkScen(H, [first, second, textRun({ check_suite: first.check_suite })]), []), 'CI_NOT_SUCCESS'); }
    wantsFail('a cancelled run without a check suite is never excused', ciCheck(f, mkScen(H, [cancelledRun({ check_suite: undefined }), textRun()]), []), 'CI_NOT_SUCCESS');
    wantsFail('a success without a check suite excuses nothing', ciCheck(f, mkScen(H, [cancelledRun(), textRun({ check_suite: undefined })]), []), 'CI_NOT_SUCCESS');
    wantsFail('a failed run is not excused by a newer success', ciCheck(f, mkScen(H, [cancelledRun({ conclusion: 'failure' }), textRun()]), []), 'CI_NOT_SUCCESS');
    wantsFail('a newer run that failed does not excuse it', ciCheck(f, mkScen(H, [cancelledRun(), textRun({ conclusion: 'failure' })]), []), 'CI_NOT_SUCCESS');
    wantsFail('skipped-only CI fails', ciCheck(f, mkScen(H, [okRun(H, { conclusion: 'skipped' })]), []), 'CI_NOT_SUCCESS');
    wantsFail('missing conclusion fails', ciCheck(f, mkScen(H, [okRun(H, { conclusion: undefined })]), []), 'CI_NOT_SUCCESS');
    wantsFail('truncated results fail', ciCheck(f, mkScen(H, [okRun(H)], { total: 150 }), []), 'CI_NOT_SUCCESS');
    wantsFail('CI on another SHA fails', ciCheck(f, mkScen(H, [okRun(H, { head_sha: 'b'.repeat(40) })]), []), 'CI_NOT_SUCCESS');
    wantsFail('combined status on another SHA fails', ciCheck(f, mkScen(H, [okRun(H)], { status: { json: { state: 'success', sha: 'b'.repeat(40), total_count: 1 } } }), []), 'CI_NOT_SUCCESS');
    wantsFail('failing combined status fails', ciCheck(f, mkScen(H, [okRun(H)], { status: { json: { state: 'failure', sha: H, total_count: 1 } } }), []), 'CI_NOT_SUCCESS');
    wantsFail('no CI at all fails by default', ciCheck(f, mkScen(H, []), []), 'CI_NONE');
    wants('no CI passes only with --allow-no-ci and says so', ciCheck(f, mkScen(H, []), ['--allow-no-ci']), 0, null, 'CI: none (--allow-no-ci)');
    wantsFail('--allow-no-ci does not excuse failing CI', ciCheck(f, mkScen(H, [okRun(H, { conclusion: 'failure' })]), ['--allow-no-ci']), 'CI_NOT_SUCCESS');
    wantsFail('--allow-no-ci does not excuse unreadable CI', ciCheck(f, { [R1]: { fail: 'HTTP 422' } }, ['--allow-no-ci']), 'CI_UNAVAILABLE');

    // blocker 3: every check carries head, clean tree, sane times; coverage must be real
    f = fixture('checkfields');
    for (const [label, tag, mut] of [
      ['a check from a dirty tree', 'DIRTY_CHECK', (p) => { p.checks[0].clean = false; }],
      ['a check with unknown cleanliness', 'BAD_PACK', (p) => { p.checks[0].clean = null; }],
      ['a check without clean', 'BAD_PACK', (p) => { delete p.checks[0].clean; }],
      ['a check without head', 'BAD_PACK', (p) => { delete p.checks[0].head; }],
      ['a check on another head', 'STALE_CHECK', (p) => { p.checks[0].head = 'c'.repeat(40); }],
      ['a check ending in the future', 'BAD_TIMESTAMP', (p) => { p.checks[0].ended_at = new Date(Date.now() + 3600e3).toISOString(); }],
      ['a check starting in the future', 'BAD_TIMESTAMP', (p) => { p.checks[0].started_at = new Date(Date.now() + 3600e3).toISOString(); p.checks[0].ended_at = new Date(Date.now() + 3601e3).toISOString(); }],
      ['a check ending before it starts', 'BAD_TIMESTAMP', (p) => { p.checks[0].ended_at = new Date(Date.parse(p.checks[0].started_at) - 1000).toISOString(); }],
      ['a check without ended_at', 'BAD_PACK', (p) => { delete p.checks[0].ended_at; }],
      ['a check before the head commit', 'STALE_CHECK', (p) => { p.checks[0].started_at = new Date(Date.now() - 3600e3).toISOString(); }],
      ['a string exit code', 'BAD_PACK', (p) => { p.checks[0].exit_code = '0'; }],
      ['empty criteria', 'NO_CRITERIA', (p) => { p.criteria = []; }],
      ['covered_by naming no check', 'UNCOVERED_CRITERION', (p) => { p.criteria[0].covered_by = 'npm run does-not-exist'; }],
      ['a failure path naming no check', 'NO_FAILURE_PATHS', (p) => { p.failure_paths[0].test = 'no such test'; }],
      ['a non-pass criterion result', 'CRITERION_FAILED', (p) => { p.criteria[0].result = 'fail'; }],
    ]) {
      const p = clone(f.pack); mut(p);
      wantsFail(`${label} fails`, checkWith(f, p), tag);
    }
    const p3 = clone(f.pack); p3.criteria[0].covered_by = 'v'; // not the whole recorded command
    wantsFail('partial covered_by fails', checkWith(f, p3), 'UNCOVERED_CRITERION');
    const rec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n')[0]);
    const pTid = clone(f.pack); pTid.checks[0].command = 'node --test tests/alpha.test.mjs'; pTid.checks[0].argv = ['node', '--test', 'tests/alpha.test.mjs'];
    const tidRef = { check: 'node --test tests/alpha.test.mjs', test: 'tests/alpha.test.mjs' };
    pTid.criteria[0].covered_by = tidRef; pTid.failure_paths[0].test = tidRef;
    wants('an exact test id inside a recorded command is accepted', checkWith(f, pTid), 0);
    expect('recorded checks carry clean=true and the head', rec.clean === true && rec.head === f.head && rec.dirty === false, JSON.stringify(rec));

    // blocker 4: unknown tree state is not clean
    f = fixture('badstatus');
    fs.writeFileSync(path.join(f.dir, '.git', 'index'), 'garbage');
    const badRun = node(['run', '--', 'node', '-v'], f.dir);
    const badRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('failed git status records dirty:null, clean:false', badRun.status === 0 && badRec.dirty === null && badRec.clean === false, JSON.stringify(badRec));
    const badBuild = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json'], f.dir);
    expect('failed git status refuses to build', badBuild.status === 1 && badBuild.stderr.includes('cannot determine'), `exit ${badBuild.status} ${badBuild.stderr}`);

    // blocker 4: run keeps argument boundaries and the exit code, without a shell
    f = fixture('runargs');
    const probe = node(['run', '--', 'node', '-e', 'console.log(process.argv[1]); process.exit(7)', '%ARG_PROBE%'], f.dir, { ARG_PROBE: 'EXPANDED' });
    expect('run does not expand %VAR% and passes exit 7', probe.status === 7 && probe.stdout.includes('%ARG_PROBE%') && !probe.stdout.includes('EXPANDED'), `exit ${probe.status} out ${probe.stdout}`);
    const spaced = node(['run', '--', 'node', '-e', 'process.exit(process.argv[1] === \'a b "c" & d\' ? 0 : 9)', 'a b "c" & d'], f.dir);
    expect('run keeps spaces, quotes and & inside one argument', spaced.status === 0, `exit ${spaced.status} ${spaced.stderr}`);
    const metaOnly = node(['run', '--', 'node', '-e', 'process.exit(process.argv.length === 3 ? 0 : 8)', 'x', 'y;z'], f.dir);
    expect('run does not split on ; or interpret metacharacters', metaOnly.status === 0, `exit ${metaOnly.status}`);
    const missing = node(['run', '--', 'definitely-not-a-command-xyz'], f.dir);
    const missRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('missing executable exits 127 and is recorded', missing.status === 127 && missRec.exit_code === 127, `exit ${missing.status} rec ${JSON.stringify(missRec)}`);
    if (process.platform === 'win32') {
      const tools = path.join(tmpRoot, 'tools');
      fs.mkdirSync(tools);
      const cmdFile = path.join(tools, 't.cmd');
      fs.writeFileSync(cmdFile, '@echo off\r\necho cmdarg=%~1\r\nexit /b 5\r\n');
      const viaCmd = node(['run', '--', cmdFile, 'hello world'], f.dir);
      expect('.cmd runs through cmd.exe with its exit code', viaCmd.status === 5 && viaCmd.stdout.includes('cmdarg=hello world'), `exit ${viaCmd.status} out ${viaCmd.stdout} ${viaCmd.stderr}`);
      const refused = node(['run', '--', cmdFile, '100%'], f.dir, {});
      expect('.cmd with an unsafe argument is refused', refused.status === 2 && refused.stderr.includes('cmd.exe'), `exit ${refused.status} ${refused.stderr}`);

      // fix round 2, blocker 5: a trailing backslash would merge argv and turn exit 7 into 0
      const exit7 = path.join(tools, 'e7.cmd');
      fs.writeFileSync(exit7, '@echo off\r\nexit /b 7\r\n');
      for (const [label, args] of [
        ['a trailing backslash then another argument', ['C:\\ending slash\\', 'next']],
        ['a trailing backslash', ['dir\\']],
        ['a caret', ['a^b']],
        ['an exclamation mark', ['hi!']],
        ['a double quote', ['a"b']],
        ['a newline', ['a\nb']],
      ]) {
        const r = node(['run', '--', exit7, ...args], f.dir);
        expect(`.cmd with ${label} is refused, never run (exit 2)`, r.status === 2 && r.stderr.includes('cmd.exe'), `exit ${r.status} ${r.stderr}`);
      }
    }
    if (process.platform === 'win32') {
      // As on a machine whose owner did not set it: git is the installed one, also where the folder holds a program of that name.
      const ONLY = 'NoDefaultCurrentDirectoryInExePath';
      const open = Object.fromEntries(Object.entries(baseEnv).filter(([k]) => k.toUpperCase() !== ONLY.toUpperCase()));
      const start = (args, cwd, extra) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...open, ...extra } });
      const own = fixture('own-git');
      fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), path.join(own.dir, 'git.exe'));
      const plain = start(['-e', "process.stdout.write(require('child_process').spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout)"], own.dir);
      expect('the stand-in works: plain Node starts the git of the folder', !plain.stdout.startsWith('git version'), plain.stdout);
      const last = () => JSON.parse(fs.readFileSync(path.join(own.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
      const says = (want) => ['run', '--', 'node', '-e', `process.exit((process.env.${ONLY} ?? 'none') === '${want}' ? 0 : 9)`];
      const without = start([SELF, ...says('none')], own.dir);
      expect('run records the head with the installed git, not with a program of the folder', last().head === own.head, JSON.stringify(last()));
      expect('the recorded command gets the environment it has without this script', without.status === 0, `exit ${without.status}`);
      expect("a person's own setting stays", start([SELF, ...says('1')], own.dir, { [ONLY]: '1' }).status === 0);
    }
    const bs = node(['run', '--', 'node', '-e', 'process.exit(process.argv[1] === "C:\\\\a b\\\\" && process.argv[2] === "next" ? 0 : 9)', 'C:\\a b\\', 'next'], f.dir);
    expect('a real executable keeps a trailing-backslash argument intact', bs.status === 0, `exit ${bs.status} ${bs.stderr}`);

    // follow-ups: exactly one evidence block, one pack file name
    f = fixture('markers');
    wantsFail('body without an evidence block fails', checkText(f, `PR text\n${JSON.stringify(f.pack)}\n`), 'NO_PACK');
    wantsFail('body with two evidence blocks fails', checkText(f, bodyOf(f.pack) + bodyOf(f.pack)), 'NO_PACK');
    wantsFail('body with an unclosed block fails', checkText(f, `${OPEN}\n${JSON.stringify(f.pack)}\n`), 'NO_PACK');
    wantsFail('body with markers in the wrong order fails', checkText(f, `${CLOSE}\n${JSON.stringify(f.pack)}\n${OPEN}\n`), 'NO_PACK');
    expect('build writes .evidence/pack.json', fs.existsSync(path.join(f.dir, '.evidence', 'pack.json')), 'missing');
    const emptySpec = path.join(f.dir, '.evidence', 'empty.json');
    fs.writeFileSync(emptySpec, JSON.stringify({ criteria: [], unverified: [] }));
    const eb = node(['build', '--tier', 'T3', '--criteria', emptySpec], f.dir);
    expect('build refuses empty criteria', eb.status === 2, `exit ${eb.status} ${eb.stderr}`);

    // ---- fix round 2 (each adversarial case must FAIL) ----

    // blocker 1: one head SHA through the pack, the PR, CI and the commit API
    f = fixture('r2head');
    wants('PR mode: pack, PR head, CI and commit agree: passes', prCheck(f, prScen(f)), 0, null, 'CI: verified');
    wants('PASS line states the self-attestation limit', prCheck(f, prScen(f)), 0, null, 'local runs self-attested');
    wantsFail('PR head differs from pack head fails', prCheck(f, prScen(f, { prHead: 'e'.repeat(40) })), 'HEAD_MISMATCH');
    wantsFail('pack.ci.sha differs from pack head fails (offline)', checkWith(f, { ...clone(f.pack), ci: { conclusion: 'unverified', sha: 'd'.repeat(40) } }), 'HEAD_MISMATCH');
    const pCi = clone(f.pack); pCi.ci.sha = 'd'.repeat(40);
    wantsFail('pack.ci.sha differs from the PR head fails', prCheck(f, prScen(f, { pack: pCi })), 'HEAD_MISMATCH');
    wants('commit API for the same SHA passes (no local clone)', prCheck(f, prScen(f), { cwd: elsewhere }), 0);
    const large = prScen(f);
    large[`commits/${f.head}`].json.files = [{ patch: 'x'.repeat(2 << 20) }];
    wants('a commit with many changes passes (an answer of 2 MB)', prCheck(f, large, { cwd: elsewhere }), 0);
    wants('an answer over 64 MB fails and says so', prCheck(f, { ...prScen(f), [`commits/${f.head}`]: { mb: 65 } }, { cwd: elsewhere }), 1, 'STALE_CHECK', 'gh wrote more than 64 MB');
    if (process.platform !== 'win32') { // the same through a `gh` on the PATH: the stand-in above is another call. Windows starts no script by this name
      const bin = path.join(tmpRoot, 'bin');
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${fakeGh}' "$@"\n`, { mode: 0o755 });
      const { EVIDENCE_GH_JS, ...onPath } = ghEnv(f, large);
      wants('a commit with many changes passes through gh itself', node(['check', '--pr', '7'], elsewhere, { ...onPath, PATH: `${bin}${path.delimiter}${process.env.PATH}` }), 0);
    }
    wantsFail('commit API answering for another SHA fails', prCheck(f, prScen(f, { apiSha: 'f'.repeat(40) }), { cwd: elsewhere }), 'HEAD_MISMATCH');
    wantsFail('PR without an evidence block fails', prCheck(f, { ...prScen(f), 'pulls/7': { json: { head: { sha: f.head }, body: 'no block' } } }), 'NO_PACK');

    // blocker 2: coverage is exact, never substring or prefix
    f = fixture('r2cover');
    const withChecks = (argv, ref, fpRef = argv.map(quoteArg).join(' ')) => {
      const p = clone(f.pack);
      p.checks[0].argv = argv;
      p.checks[0].command = argv.map(quoteArg).join(' ');
      p.criteria[0].covered_by = ref;
      p.failure_paths[0].test = fpRef;
      return p;
    };
    const VER = ['node', '--version'];
    const AUTH = ['node', '--test', 'tests/authz/not.auth.spec.mjs'];
    for (const [label, argv, ref] of [
      ['a prefix command string', VER, 'node'],
      ['a prefix argv array', VER, ['node']],
      ['the executable as a test id', VER, { check: 'node --version', test: 'node' }],
      ['a prefix check selector', VER, { check: 'node', test: '--version' }],
      ['a substring of a file name', AUTH, { check: 'node --test tests/authz/not.auth.spec.mjs', test: 'auth' }],
      ['a substring of a path segment', AUTH, { check: 'node --test tests/authz/not.auth.spec.mjs', test: 'authz/not' }],
      ['a partial path', AUTH, { check: 'node --test tests/authz/not.auth.spec.mjs', test: 'tests/auth' }],
      ['a too-short test id', AUTH, { check: 0, test: 'te' }],
      ['an index out of range', VER, { check: 5 }],
      ['a negative index', VER, { check: -1 }],
      ['a number as the reference', VER, 0],
    ]) {
      wantsFail(`covered_by ${label} fails`, checkWith(f, withChecks(argv, ref)), label === 'a number as the reference' ? 'BAD_PACK' : 'UNCOVERED_CRITERION');
    }
    wantsFail('failure path test as a prefix fails', checkWith(f, withChecks(VER, 'node --version', 'node')), 'NO_FAILURE_PATHS');
    wants('exact command string is accepted', checkWith(f, withChecks(VER, 'node --version')), 0);
    wants('exact argv array is accepted', checkWith(f, withChecks(VER, ['node', '--version'])), 0);
    wants('check index is accepted', checkWith(f, withChecks(VER, { check: 0 })), 0);
    wants('a whole file name as test id is accepted', checkWith(f, withChecks(AUTH, { check: 0, test: 'not.auth.spec.mjs' })), 0);
    wants('whole path segments as test id are accepted', checkWith(f, withChecks(AUTH, { check: 0, test: 'tests/authz' })), 0);

    // blocker 3: CI pagination must be consistent
    f = fixture('r2ci');
    const H2 = f.head;
    const stat0 = { json: { state: 'pending', sha: H2, total_count: 0, statuses: [] } };
    const page = (total, runs) => ({ json: { total_count: total, check_runs: runs } });
    const ciScen = (r1, r2) => ({ [R1]: r1, [R2]: r2, '/status': stat0 });
    wants('two consistent pages pass', ciCheck(f, ciScen(page(2, [okRun(H2)]), page(2, [okRun(H2)])), []), 0, null, 'CI: verified');
    wantsFail('the same page repeated to satisfy the total fails', ciCheck(f, ciScen(page(2, [okRun(H2, { id: 9001 })]), page(2, [okRun(H2, { id: 9001 })])), []), 'CI_NOT_SUCCESS');
    wantsFail('a shrinking total_count fails', ciCheck(f, ciScen(page(3, [okRun(H2)]), page(1, [okRun(H2)])), []), 'CI_NOT_SUCCESS');
    wantsFail('a growing total_count fails', ciCheck(f, ciScen(page(2, [okRun(H2)]), page(5, [okRun(H2)])), []), 'CI_NOT_SUCCESS');
    wantsFail('a negative total_count fails', ciCheck(f, ciScen(page(-1, []), page(-1, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('a negative total_count with runs fails', ciCheck(f, ciScen(page(-1, [okRun(H2)]), page(-1, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('more runs than total_count fails', ciCheck(f, ciScen(page(1, [okRun(H2), okRun(H2)]), page(1, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('runs although total_count is 0 fails', ciCheck(f, ciScen(page(0, [okRun(H2)]), page(0, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('a run without an id fails', ciCheck(f, ciScen(page(1, [okRun(H2, { id: undefined })]), page(1, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('a fractional total_count fails', ciCheck(f, ciScen(page(1.5, [okRun(H2)]), page(1.5, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('a negative status total_count fails', ciCheck(f, { ...ciScen(page(1, [okRun(H2)]), page(1, [])), '/status': { json: { state: 'success', sha: H2, total_count: -1 } } }, []), 'CI_NOT_SUCCESS');

    // round 3: status contents and string fields
    const st = (state, total, statuses) => ({ json: { state, sha: H2, total_count: total, statuses } });
    const green = { state: 'success', context: 'ci/ext' };
    wants('one green commit status and no runs passes', ciCheck(f, { ...ciScen(page(0, []), page(0, [])), '/status': st('success', 1, [green]) }, []), 0, null, 'CI: verified');
    wantsFail('a success status with total_count 1 but no statuses fails', ciCheck(f, { ...ciScen(page(0, []), page(0, [])), '/status': st('success', 1, []) }, []), 'CI_NOT_SUCCESS');
    wantsFail('a failing status hidden by total_count 0 fails', ciCheck(f, { ...ciScen(page(1, [okRun(H2)]), page(1, [])), '/status': st('pending', 0, [{ state: 'failure', context: 'ci/ext' }]) }, []), 'CI_NOT_SUCCESS');
    wantsFail('a failing status under a success state fails', ciCheck(f, { ...ciScen(page(0, []), page(0, [])), '/status': st('success', 1, [{ state: 'failure', context: 'ci/ext' }]) }, []), 'CI_NOT_SUCCESS');
    wantsFail('statuses missing fails', ciCheck(f, { ...ciScen(page(1, [okRun(H2)]), page(1, [])), '/status': { json: { state: 'pending', sha: H2, total_count: 0 } } }, []), 'CI_NOT_SUCCESS');
    wantsFail('an array head_sha fails', ciCheck(f, ciScen(page(1, [okRun(H2, { head_sha: [H2] })]), page(1, [])), []), 'CI_NOT_SUCCESS');
    wantsFail('a non-string run name fails without crashing', ciCheck(f, ciScen(page(1, [okRun(H2, { name: { toString: null } })]), page(1, [])), []), 'CI_NOT_SUCCESS');

    // round 3: a check that leaves the tree dirty or moves HEAD is not clean
    f = fixture('r3dirty');
    const touch = node(['run', '--', 'node', '-e', "require('fs').appendFileSync('f.txt','x\\n')"], f.dir);
    const touchRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a check that edits a tracked file records clean:false', touch.status === 0 && touchRec.clean === false && touchRec.dirty === true, JSON.stringify(touchRec));
    sh(['checkout', '-q', '--', 'f.txt'], f.dir);
    const moved = node(['run', '--', 'git', 'commit', '-q', '--allow-empty', '-m', 'moved'], f.dir);
    const movedRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a check that moves HEAD records clean:false', moved.status === 0 && movedRec.clean === false, JSON.stringify(movedRec));

    // round 4: PR head type, combined state, .evidence contents, empty --pr, CI still running at build time
    f = fixture('r4');
    const H4 = f.head;
    wantsFail('an array PR head.sha fails', prCheck(f, { ...prScen(f), 'pulls/7': { json: { head: { sha: [H4] }, body: bodyOf(f.pack) } } }), 'PR_UNREADABLE');
    wantsFail('a PR head.sha with toString:null fails without crashing', prCheck(f, { ...prScen(f), 'pulls/7': { json: { head: { sha: { toString: null } }, body: bodyOf(f.pack) } } }), 'PR_UNREADABLE');
    const st4 = (o) => ({ json: { sha: H4, total_count: 0, statuses: [], ...o } });
    wantsFail('a failure state with no statuses fails', ciCheck(f, { ...mkScen(H4, [okRun(H4)]), '/status': st4({ state: 'failure' }) }, []), 'CI_NOT_SUCCESS');
    wantsFail('a missing combined state fails', ciCheck(f, { ...mkScen(H4, [okRun(H4)]), '/status': st4({}) }, []), 'CI_NOT_SUCCESS');
    wants('a pack built while CI was running passes once live CI is green', prCheck(f, prScen(f, { pack: { ...f.pack, ci: { conclusion: 'failure', reason: 'check run "ci" is "in_progress", not completed', sha: H4 } } })), 0, null, 'CI: verified');
    wants('a pending combined state with no statuses passes', ciCheck(f, mkScen(H4, [okRun(H4)]), []), 0, null, 'CI: verified');
    const emptyPr = node(['check', '--pr', ''], f.dir, ghEnv(f, prScen(f)));
    expect('an empty --pr value is refused', emptyPr.status === 2 && emptyPr.stderr.includes('missing value'), `exit ${emptyPr.status} ${emptyPr.stderr}`);
    fs.writeFileSync(path.join(f.dir, '.evidence', 'sample.cjs'), 'process.exit(0)\n');
    const evRun = node(['run', '--', 'node', '.evidence/sample.cjs'], f.dir);
    const evRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a script under ignored .evidence/ makes the run not clean', evRun.status === 0 && evRec.clean === false, JSON.stringify(evRec));
    fs.rmSync(path.join(f.dir, '.evidence', 'sample.cjs'));
    fs.writeFileSync(path.join(f.dir, 'staged.cjs'), 'process.exit(0)\n');
    fs.writeFileSync(path.join(f.dir, '.git', 'info', 'exclude'), '');
    fs.renameSync(path.join(f.dir, 'staged.cjs'), path.join(f.dir, '.evidence', 'staged.cjs'));
    sh(['add', '-f', '.evidence/staged.cjs'], f.dir);
    const stRun = node(['run', '--', 'node', '.evidence/staged.cjs'], f.dir);
    const stRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a staged file under .evidence/ makes the run not clean', stRun.status === 0 && stRec.clean === false, JSON.stringify(stRec));

    // round 5: folders, submodule ignore settings, paged commit statuses
    f = fixture('r5');
    const H5 = f.head;
    const many = Array.from({ length: 31 }, (_, i) => ({ state: 'success', context: 'ci/' + i }));
    const stP = (statuses, page) => ({ json: { state: 'success', sha: H5, total_count: 31, statuses: page === 1 ? statuses.slice(0, 30) : statuses.slice(30) } });
    wants('31 green statuses over two pages pass', ciCheck(f, { ...mkScen(H5, [okRun(H5)]), 'status?per_page=100&page=1': stP(many, 1), 'status?per_page=100&page=2': stP(many, 2) }, []), 0, null, 'CI: verified');
    const bad31 = many.map((x, i) => (i === 30 ? { ...x, state: 'failure' } : x));
    wantsFail('a failing status on page two fails', ciCheck(f, { ...mkScen(H5, [okRun(H5)]), 'status?per_page=100&page=1': stP(bad31, 1), 'status?per_page=100&page=2': stP(bad31, 2) }, []), 'CI_NOT_SUCCESS');
    for (const d of ['a', 'b']) fs.mkdirSync(path.join(f.dir, d));
    fs.writeFileSync(path.join(f.dir, 'a', 't.cjs'), 'process.exit(1)\n');
    fs.writeFileSync(path.join(f.dir, 'b', 't.cjs'), 'process.exit(0)\n');
    sh(['add', 'a', 'b'], f.dir);
    sh(['commit', '-q', '-m', 'dirs'], f.dir, { GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000`, GIT_AUTHOR_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000` });
    node(['run', '--', 'node', 't.cjs'], path.join(f.dir, 'a'));
    node(['run', '--', 'node', 't.cjs'], path.join(f.dir, 'b'));
    fs.writeFileSync(path.join(f.dir, '.evidence', 'criteria.json'), JSON.stringify({ criteria: [{ criterion: 'works', covered_by: 'node t.cjs' }], failure_paths: [{ path: 'bad', test: 'node t.cjs' }], unverified: [] }));
    const b5 = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json'], f.dir);
    const p5 = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'pack.json'), 'utf8'));
    expect('the same command in two folders is kept as two checks', b5.status === 0 && p5.checks.length === 2 && p5.checks.map((c) => c.cwd).sort().join() === 'a,b', JSON.stringify(p5.checks.map((c) => [c.cwd, c.exit_code])));
    wantsFail('a failing run in one folder is not hidden by a passing one in another', node(['check', ...OFF], f.dir), 'CHECK_FAILED');
    wantsFail('an absolute or parent cwd in a pack fails', checkWith(f, { ...p5, checks: p5.checks.map((c) => ({ ...c, cwd: '../x' })) }), 'BAD_PACK');
    // a submodule whose edits .gitmodules says to ignore still makes the tree dirty
    f = fixture('r5sub');
    const subSrc = path.join(tmpRoot, 'r5src');
    fs.mkdirSync(subSrc); sh(['init', '-q'], subSrc); commit(subSrc, 's1', Math.floor(Date.now() / 1000) - 900);
    sh(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSrc, 'dep'], f.dir);
    sh(['config', '-f', '.gitmodules', 'submodule.dep.ignore', 'dirty'], f.dir);
    sh(['add', '.gitmodules'], f.dir);
    sh(['commit', '-q', '-m', 'sub'], f.dir, { GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000`, GIT_AUTHOR_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000` });
    fs.appendFileSync(path.join(f.dir, 'dep', 'f.txt'), 'edited\n');
    node(['run', '--', 'node', '-v'], f.dir);
    const subRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('an edited submodule with ignore=dirty makes the run not clean', subRec.clean === false, JSON.stringify(subRec));

    // round 6: index flags that hide edits, a combined state that changes between pages, an unwritable --out
    f = fixture('r6');
    const H6 = f.head;
    sh(['update-index', '--assume-unchanged', 'f.txt'], f.dir);
    fs.appendFileSync(path.join(f.dir, 'f.txt'), 'hidden\n');
    node(['run', '--', 'node', '-v'], f.dir);
    const auRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('an assume-unchanged edit makes the run not clean', auRec.clean === false, JSON.stringify(auRec));
    sh(['update-index', '--no-assume-unchanged', 'f.txt'], f.dir);
    sh(['checkout', '-q', '--', 'f.txt'], f.dir);
    sh(['update-index', '--skip-worktree', 'f.txt'], f.dir);
    node(['run', '--', 'node', '-v'], f.dir);
    const swRec = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a skip-worktree entry makes the run not clean', swRec.clean === false, JSON.stringify(swRec));
    sh(['update-index', '--no-skip-worktree', 'f.txt'], f.dir);
    const m101 = Array.from({ length: 101 }, (_, i) => ({ state: 'success', context: 'ci/' + i }));
    const pg = (state, page) => ({ json: { state, sha: H6, total_count: 101, statuses: page === 1 ? m101.slice(0, 100) : m101.slice(100) } });
    wantsFail('a combined state that turns to failure on page two fails', ciCheck(f, { ...mkScen(H6, [okRun(H6)]), 'status?per_page=100&page=1': pg('success', 1), 'status?per_page=100&page=2': pg('failure', 2) }, []), 'CI_NOT_SUCCESS');
    fs.mkdirSync(path.join(f.dir, 'outdir'));
    const outDir = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json', '--out', 'outdir'], f.dir);
    expect('build --out onto a directory exits 2 with a message, no crash', outDir.status === 2 && outDir.stderr.includes('cannot write the pack') && !outDir.stderr.includes('at '), `exit ${outDir.status} ${outDir.stderr}`);
    const outFile = node(['build', '--tier', 'T2', '--criteria', '.evidence/criteria.json', '--out', 'f.txt/pack.json'], f.dir);
    expect('build --out under a regular file exits 2 with a message, no crash', outFile.status === 2 && outFile.stderr.includes('cannot write the pack'), `exit ${outFile.status} ${outFile.stderr}`);
    wantsFail('a status page two for another SHA fails', ciCheck(f, { ...mkScen(H6, [okRun(H6)]), 'status?per_page=100&page=1': pg('success', 1), 'status?per_page=100&page=2': { json: { ...pg('success', 2).json, sha: 'c'.repeat(40) } } }, []), 'CI_NOT_SUCCESS');
    // round 7: index flags inside a submodule; a large clean repository stays clean
    f = fixture('r7sub');
    const sub7 = path.join(tmpRoot, 'r7src');
    fs.mkdirSync(sub7); sh(['init', '-q'], sub7); commit(sub7, 's1', Math.floor(Date.now() / 1000) - 900);
    sh(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub7, 'dep'], f.dir);
    sh(['commit', '-q', '-m', 'sub'], f.dir, { GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000`, GIT_AUTHOR_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000` });
    sh(['update-index', '--assume-unchanged', 'f.txt'], path.join(f.dir, 'dep'));
    fs.appendFileSync(path.join(f.dir, 'dep', 'f.txt'), 'hidden\n');
    node(['run', '--', 'node', '-v'], f.dir);
    const s7 = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('an assume-unchanged edit inside a submodule makes the run not clean', s7.clean === false, JSON.stringify(s7));
    // a clean sparse checkout (skip-worktree entries absent from disk), inside a submodule and at the top level
    sh(['update-index', '--no-assume-unchanged', 'f.txt'], path.join(f.dir, 'dep'));
    sh(['checkout', '-q', '--', 'f.txt'], path.join(f.dir, 'dep'));
    const twoDirs = (repo, epoch) => {
      fs.mkdirSync(path.join(repo, 'kept')); fs.mkdirSync(path.join(repo, 'omitted'));
      fs.writeFileSync(path.join(repo, 'kept', 'k.txt'), 'k\n'); fs.writeFileSync(path.join(repo, 'omitted', 'o.txt'), 'o\n');
      sh(['add', 'kept', 'omitted'], repo);
      sh(['commit', '-q', '-m', 'dirs'], repo, { GIT_COMMITTER_DATE: `${epoch} +0000`, GIT_AUTHOR_DATE: `${epoch} +0000` });
    };
    const now7 = Math.floor(Date.now() / 1000);
    twoDirs(path.join(f.dir, 'dep'), now7 - 40);
    sh(['add', 'dep'], f.dir);
    sh(['commit', '-q', '-m', 'bump'], f.dir, { GIT_COMMITTER_DATE: `${now7 - 30} +0000`, GIT_AUTHOR_DATE: `${now7 - 30} +0000` });
    sh(['sparse-checkout', 'set', 'kept'], path.join(f.dir, 'dep'));
    node(['run', '--', 'node', '-v'], f.dir);
    const sp = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a sparse checkout inside a submodule is not verifiable: clean:false', sp.clean === false, JSON.stringify(sp));
    f = fixture('r7sparse');
    twoDirs(f.dir, Math.floor(Date.now() / 1000) - 30);
    sh(['sparse-checkout', 'set', 'kept'], f.dir);
    node(['run', '--', 'node', '-v'], f.dir);
    const sp2 = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a top-level sparse checkout is not verifiable: clean:false', sp2.clean === false, JSON.stringify(sp2));
    f = fixture('r8');
    sh(['update-index', '--skip-worktree', 'f.txt'], f.dir);
    fs.rmSync(path.join(f.dir, 'f.txt'));
    node(['run', '--', 'node', '-v'], f.dir);
    const r8 = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a deleted skip-worktree file makes the run not clean', r8.clean === false, JSON.stringify(r8));
    f = fixture('r8space');
    const src8 = path.join(tmpRoot, 'r8src');
    fs.mkdirSync(src8); sh(['init', '-q'], src8); commit(src8, 's1', Math.floor(Date.now() / 1000) - 900);
    sh(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', src8, ' lead space'], f.dir);
    sh(['commit', '-q', '-m', 'sub'], f.dir, { GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) - 30} +0000`, GIT_AUTHOR_DATE: `${Math.floor(Date.now() / 1000) - 30} +0000` });
    node(['run', '--', 'node', '-v'], f.dir);
    const r8s = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a clean repo with a leading-space submodule path records clean:true', r8s.clean === true, JSON.stringify(r8s));
    // round 9: a deinitialized submodule folder with stale files; a .evidence file instead of a folder
    sh(['submodule', 'deinit', '-q', '-f', ' lead space'], f.dir);
    fs.writeFileSync(path.join(f.dir, ' lead space', 'stale.cjs'), 'process.exit(0)\n');
    node(['run', '--', 'node', '-v'], f.dir);
    const r9 = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('an uninitialized submodule folder holding files makes the run not clean', r9.clean === false, JSON.stringify(r9));
    f = fixture('r9file');
    fs.rmSync(path.join(f.dir, '.evidence'), { recursive: true, force: true });
    fs.writeFileSync(path.join(f.dir, '.evidence'), 'x\n');
    const r9f = node(['run', '--', 'node', '-v'], f.dir);
    expect('a .evidence file instead of a folder exits 2 with a message, no crash', r9f.status === 2 && r9f.stderr.includes('is not a folder'), `exit ${r9f.status} ${r9f.stderr}`);
    f = fixture('r7big');
    const bigDir = path.join(f.dir, 'many'); // over 1 MiB of ls-files -v output (the old default buffer)
    fs.mkdirSync(bigDir);
    for (let k = 0; k < 6200; k++) fs.writeFileSync(path.join(bigDir, `${String(k).padStart(5, '0')}-${'x'.repeat(165)}.txt`), ''); // 6200 lines of ~180 bytes
    sh(['add', 'many'], f.dir);
    sh(['commit', '-q', '-m', 'many'], f.dir, { GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000`, GIT_AUTHOR_DATE: `${Math.floor(Date.now() / 1000) - 60} +0000` });
    node(['run', '--', 'node', '-v'], f.dir);
    const b7 = JSON.parse(fs.readFileSync(path.join(f.dir, '.evidence', 'checks.jsonl'), 'utf8').trim().split('\n').pop());
    expect('a clean repository with over 1 MB of ls-files output records clean:true', b7.clean === true, JSON.stringify(b7));

    // blocker 4: one strict schema for the whole pack, before any rule
    f = fixture('r2shape');
    for (const [label, mut] of [
      ['a missing after_last_edit', (p) => { delete p.checks[0].after_last_edit; }],
      ['a non-boolean after_last_edit', (p) => { p.checks[0].after_last_edit = 'yes'; }],
      ['a missing ci', (p) => { delete p.ci; }],
      ['a null ci', (p) => { p.ci = null; }],
      ['a missing platforms', (p) => { delete p.platforms; }],
      ['a platform entry with a string ran', (p) => { p.platforms[0].ran = 'true'; }],
      ['an array started_at', (p) => { p.checks[0].started_at = [p.checks[0].started_at]; }],
      ['a numeric ended_at', (p) => { p.checks[0].ended_at = Date.now(); }],
      ['a non-ISO started_at string', (p) => { p.checks[0].started_at = 'yesterday'; }],
      ['a numeric built_at', (p) => { p.built_at = 1; }],
      ['an array result', (p) => { p.criteria[0].result = ['pass']; }],
      ['a mixed-case result', (p) => { p.criteria[0].result = 'Pass'; }],
      ['an unknown top-level key', (p) => { p.extra = 1; }],
      ['an unknown check key', (p) => { p.checks[0].note = 'x'; }],
      ['an unknown criterion key', (p) => { p.criteria[0].note = 'x'; }],
      ['an unknown ci key', (p) => { p.ci.note = 'x'; }],
      ['a ci without sha', (p) => { delete p.ci.sha; }],
      ['a ci with an unknown conclusion', (p) => { p.ci.conclusion = 'maybe'; }],
      ['a missing argv', (p) => { delete p.checks[0].argv; }],
      ['an argv that does not match the command', (p) => { p.checks[0].argv = ['node', '-x']; }],
      ['an empty argv', (p) => { p.checks[0].argv = []; }],
      ['a fractional exit_code', (p) => { p.checks[0].exit_code = 0.5; }],
      ['a numeric covered_by', (p) => { p.criteria[0].covered_by = 5; }],
      ['a numeric failure path test', (p) => { p.failure_paths[0].test = 5; }],
      ['an unknown key in a covered_by object', (p) => { p.criteria[0].covered_by = { check: 0, extra: 1 }; }],
    ]) {
      const p = clone(f.pack); mut(p);
      wantsFail(`pack with ${label} fails`, checkWith(f, p), 'BAD_PACK');
    }
    const pTier = clone(f.pack); pTier.tier = 'T9';
    wantsFail('pack with an unknown tier fails', checkWith(f, pTier), 'BAD_TIER');
    const shapeOnly = checkWith(f, (() => { const p = clone(f.pack); delete p.ci; p.criteria[0].covered_by = 'nothing'; return p; })());
    expect('schema errors stop before any rule runs', shapeOnly.stdout.includes('FAIL BAD_PACK') && !shapeOnly.stdout.includes('UNCOVERED_CRITERION'), shapeOnly.stdout);

    // blocker 6: a body file never overrides a PR pack and never verifies CI
    f = fixture('r2body');
    const bodyPath = writeText(f, bodyOf(f.pack));
    const both = node(['check', '--pr', '7', '--body-file', bodyPath], f.dir, ghEnv(f, prScen(f)));
    expect('--body-file with --pr is rejected (exit 2)', both.status === 2 && !both.stdout.includes('PASS') && both.stderr.includes('--body-file'), `exit ${both.status} ${both.stdout} ${both.stderr}`);
    const bothNoPack = node(['check', '--pr', '7', '--body-file', bodyPath], f.dir, ghEnv(f, { ...prScen(f), 'pulls/7': { json: { head: { sha: f.head }, body: '' } } }));
    expect('--body-file cannot stand in for a missing PR pack (exit 2)', bothNoPack.status === 2 && !bothNoPack.stdout.includes('PASS'), `exit ${bothNoPack.status} ${bothNoPack.stdout}`);
    const bfOnly = node(['check', '--body-file', bodyPath], f.dir, ghEnv(f, mkScen(f.head, [okRun(f.head)])));
    wants('--body-file alone never verifies CI, even when CI is green', bfOnly, 1, 'CI_UNVERIFIED', 'CI: unverified');
    wants('--body-file --allow-no-ci says CI is unverified', node(['check', '--body-file', bodyPath, '--allow-no-ci'], f.dir, ghEnv(f, mkScen(f.head, [okRun(f.head)]))), 0, null, 'CI: unverified (--body-file --allow-no-ci)');
  } catch (e) {
    expect('selftest harness', false, e.stack || String(e));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) process.stdout.write(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : `\n     ${r.detail}`}\n`);
  process.stdout.write(`selftest: ${results.length - failed.length}/${results.length} passed on ${process.platform}, node ${process.version}\n`);
  process.exit(failed.length ? 1 : 0);
}

// Standalone entry (evidence.mjs does not import this file): the constants and quoteArg mirror evidence.mjs;
// the self-test fails if quoteArg drifts from what `run` records.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const quoteArg = (a) => (/[^\w@%+=:,./\\-]/.test(a) || a === '' ? `"${a.replace(/"/g, '\\"')}"` : a);
  selftest({ SELF: path.join(path.dirname(fileURLToPath(import.meta.url)), 'evidence.mjs'), OPEN: '<!-- evidence -->', CLOSE: '<!-- /evidence -->', quoteArg });
}
