#!/usr/bin/env node
// Self-test for move-content.mjs and lib/content-move.mjs. Temp workspaces only.
//
//   node ops/scripts/move-content.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyContentMove, planContentMove, rewriteText } from './lib/content-move.mjs';
import { readQueue, runIntake } from '../../packages/lessons/src/queue.mjs';
import { readProposals, runProposalsIntake } from '../../packages/lessons/src/proposals.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-move-content-'));
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${String(detail).slice(0, 800)}` : ''}`);
  }
};
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const read = (file) => fs.readFileSync(file, 'utf8');
const script = (args) => {
  const r = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'move-content.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, DODD_HOME: '' } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const snapshot = (ws) => {
  const out = {};
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (r === '.dodd' || r.startsWith('.dodd/content-moves')) {
        if (r === '.dodd') walk(path.join(dir, e.name), r); // its other files count, the folder itself (made for the backups) does not
        continue;
      }
      if (e.isDirectory()) {
        out[`${r}/`] = 'dir';
        walk(path.join(dir, e.name), r);
      } else out[r] = { text: read(path.join(dir, e.name)), ns: fs.statSync(path.join(dir, e.name), { bigint: true }).mtimeNs };
    }
  };
  walk(ws, '');
  return out;
};
// Times to the nanosecond on Windows, where the copy from the backup keeps the exact time and
// the rollback leaves it. Elsewhere the rollback sets it with utimes, which takes seconds as a
// double (Linux keeps whole microseconds), so allow 2 µs; a file written after the restore is
// still off by milliseconds. Not Math.floor(mtimeMs): a time within a microsecond of a ms
// boundary (…695.9998) came back on it (…696.0000) about once in 400 runs.
const SLACK_NS = process.platform === 'win32' ? 0n : 2000n;
const differs = (x, y) => {
  if (typeof x !== 'object' || typeof y !== 'object') return x !== y;
  const d = x.ns > y.ns ? x.ns - y.ns : y.ns - x.ns;
  return x.text !== y.text || d > SLACK_NS;
};
const show = (v) => (typeof v === 'object' ? `mtime ${v.ns} ns, ${v.text.length} chars` : String(v));
const differences = (a, b) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => differs(a[k], b[k]))
    .map((k) => `${k}: before ${show(a[k])}, after ${show(b[k])}${typeof a[k] === 'object' && typeof b[k] === 'object' && a[k].text !== b[k].text ? ' (text differs)' : ''}`);

const SIG = '```yaml\nfriction-signals:\n  - type: retry\n    skill: x\n    severity: low\n    what: w\n    root-cause: r\n    improvement: i\n    lesson-candidate:\n      title: Retry less\n      summary: Retry less often.\n      category: action\n      severity: low\n```\n';
const IDEA = '```yaml\nimprovement-candidates:\n  - title: Faster brief\n    summary: Cache the brief.\n    layer: core\n```\n';

function workspace(name) {
  const ws = path.join(TMP, name);
  const c = (...p) => path.join(ws, 'content', ...p);
  put(c('missions', '2026-01-01-dodd-tasks', 'README.md'), '---\ntype: mission\nstatus: active\n---\n# Tasks\n\n- [ ] Ship it\n\nSee [the docs](../../../../core/docs/tasks.md) and [a sibling](../2026-02-02-other/README.md), [spaced](sessions/2026-01-02-build/summary.md#top).\n');
  put(c('missions', '2026-01-01-dodd-tasks', 'sessions', '2026-01-02-build', 'summary.md'), '---\nsession_id: aaaaaaaa-1111\n---\n# Build\n\n[up](../../README.md)\n');
  put(c('missions', '2026-01-01-dodd-tasks', 'sessions', '2026-01-02-build', 'interaction-log.md'), `---\ntype: interaction-log\nschema: 2\nsession: 2026-01-02-build\n---\n\n${SIG}\n${IDEA}`);
  put(c('missions', '2026-02-02-other', 'README.md'), '---\ntype: mission\nstatus: active\n---\n# Other\n\nRelated: [tasks](../2026-01-01-dodd-tasks/README.md), `content/missions/2026-01-01-dodd-tasks/sessions/2026-01-02-build/summary.md`, and missions/2026-01-01-dodd-tasks.\nNot this: missions/2026-01-01-dodd-tasks-extra, Lab/missions/2026-01-01-dodd-tasks.\n');
  put(c('brain', 'snapshot.md'), 'missions/2026-01-01-dodd-tasks/README.md\n');
  put(c('tasks', 'T-0001-x.md'), '---\nid: T-0001\nproject: 2026-01-01-dodd-tasks\nsource: missions/2026-01-01-dodd-tasks/README.md\n---\n# X\n');
  return ws;
}

try {
  // ---- the rewrite rules on their own
  {
    const moves = [{ from: 'missions/a', to: 'meta/initiatives/a' }];
    const r = rewriteText('[x](../b/README.md) [y](sessions/s/summary.md) [z](https://example.com/missions/a)', 'missions/a/README.md', 'meta/initiatives/a/README.md', moves);
    check('a moved file keeps pointing at the same targets', r.text === '[x](../../../missions/b/README.md) [y](sessions/s/summary.md) [z](https://example.com/missions/a)', r.text);
    const w = rewriteText('C:\\Lab\\dodd\\content\\missions\\a\\README.md and content/missions/a/x', 'vault/n.md', 'vault/n.md', moves);
    check('backslash and absolute forms of a content path are rewritten', w.text === 'C:\\Lab\\dodd\\content\\meta\\initiatives\\a\\README.md and content/meta/initiatives/a/x', w.text);
    const t = rewriteText('---\ntype: mission\nstatus: active\n---\n# A\n', 'missions/a/README.md', 'meta/initiatives/a/README.md', moves);
    check('a mission moved under meta/initiatives becomes an initiative', t.text.startsWith('---\ntype: initiative\n'), t.text);
  }

  // ---- a real move: links, paths, state, tasks; intakes see nothing new
  {
    const ws = workspace('move');
    runIntake(ws, { memDir: null });
    runProposalsIntake(ws);
    const lessonsBefore = readQueue(ws);
    const proposalsBefore = readProposals(ws);
    check('fixture: the intakes queued the candidate and the idea', lessonsBefore.items.length === 1 && proposalsBefore.items.length === 1, JSON.stringify([lessonsBefore.items.length, proposalsBefore.items.length]));
    const dry = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=meta/initiatives/2026-01-01-dodd-tasks']);
    check('a dry run changes nothing', dry.status === 0 && /Dry run/.test(dry.out) && fs.existsSync(path.join(ws, 'content', 'missions', '2026-01-01-dodd-tasks')), dry.out);
    const mtime = fs.statSync(path.join(ws, 'content', 'missions', '2026-01-01-dodd-tasks', 'sessions', '2026-01-02-build', 'interaction-log.md')).mtimeMs;
    const run = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=meta/initiatives/2026-01-01-dodd-tasks', '--apply', '--allow-running']);
    check('--apply moves the folder', run.status === 0 && fs.existsSync(path.join(ws, 'content', 'meta', 'initiatives', '2026-01-01-dodd-tasks', 'README.md')), run.out);
    const c = (...p) => path.join(ws, 'content', ...p);
    const readme = read(c('meta', 'initiatives', '2026-01-01-dodd-tasks', 'README.md'));
    check('outward links get the new depth, inward ones stay', readme.includes('](../../../../../core/docs/tasks.md)') && readme.includes('](../../../missions/2026-02-02-other/README.md)') && readme.includes('](sessions/2026-01-02-build/summary.md#top)') && readme.includes('type: initiative'), readme);
    const other = read(c('missions', '2026-02-02-other', 'README.md'));
    check('links and paths into the moved folder are rewritten, look-alikes are not', other.includes('](../../meta/initiatives/2026-01-01-dodd-tasks/README.md)') && other.includes('`content/meta/initiatives/2026-01-01-dodd-tasks/sessions/2026-01-02-build/summary.md`') && other.includes('and meta/initiatives/2026-01-01-dodd-tasks.') && other.includes('missions/2026-01-01-dodd-tasks-extra') && other.includes('Lab/missions/2026-01-01-dodd-tasks.'), other);
    check('brain/ keeps its text', read(c('brain', 'snapshot.md')) === 'missions/2026-01-01-dodd-tasks/README.md\n');
    check('a task source follows', read(c('tasks', 'T-0001-x.md')).includes('source: meta/initiatives/2026-01-01-dodd-tasks/README.md'));
    check('a moved file keeps its mtime', fs.statSync(c('meta', 'initiatives', '2026-01-01-dodd-tasks', 'sessions', '2026-01-02-build', 'interaction-log.md')).mtimeMs === mtime);
    const li = runIntake(ws, { memDir: null });
    const pi = runProposalsIntake(ws);
    const lessonsAfter = readQueue(ws);
    const proposalsAfter = readProposals(ws);
    check('the lesson intake reads nothing again and adds nothing', li.logsRead === 0 && lessonsAfter.items.length === 1 && lessonsAfter.items[0].source.path.startsWith('meta/initiatives/'), JSON.stringify({ li, items: lessonsAfter.items }));
    check('the proposals intake adds no item or mention', pi.read === 0 && proposalsAfter.items.length === 1 && proposalsAfter.items[0].mentions.length === 0, JSON.stringify({ pi, items: proposalsAfter.items }));
    const back = /--rollback "([^"]+)"/.exec(run.out)?.[1];
    const rb = script(['--rollback', back]);
    check('--rollback puts the folder back', rb.status === 0 && fs.existsSync(c('missions', '2026-01-01-dodd-tasks', 'README.md')) && !fs.existsSync(c('meta')), rb.out);
  }

  // ---- refusals and a failure part-way
  {
    const ws = workspace('refuse');
    const before = snapshot(ws);
    const exists = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=missions/2026-02-02-other', '--apply', '--allow-running']);
    check('a target that exists is refused', exists.status === 2 && /already exists/.test(exists.out), exists.out);
    const outside = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=../escape', '--apply', '--allow-running']);
    check('a target outside content/ is refused', outside.status === 2 && /inside content/.test(outside.out), outside.out);
    const plan = planContentMove(ws, [{ from: 'missions/2026-01-01-dodd-tasks', to: 'meta/initiatives/2026-01-01-dodd-tasks' }, { from: 'missions/2026-02-02-other', to: 'meta/initiatives/2026-02-02-other' }]);
    let msg = '';
    try {
      applyContentMove(ws, plan, { allowRunning: true, failAfter: 3 });
    } catch (e) {
      msg = e.message;
    }
    const diff = differences(before, snapshot(ws));
    check('a failure part-way puts everything back, times included', /forced failure/.test(msg) && /put back/.test(msg) && diff.length === 0, `${msg}\n${diff.join('\n')}`);
  }

  // ---- a folder another tool checksums (the Operating Brain) keeps its links
  {
    const ws = workspace('managed');
    // Not content/brain itself (skipped by name): a brain kept anywhere else.
    const brain = path.join(ws, 'content', 'labs', 'team-brain');
    fs.mkdirSync(path.join(brain, 'wiki'), { recursive: true });
    fs.writeFileSync(path.join(brain, 'wiki', 'index.md'), 'See [tasks](../../../missions/2026-01-01-dodd-tasks/README.md).\n');
    const move = [{ from: 'missions/2026-01-01-dodd-tasks', to: 'meta/initiatives/2026-01-01-dodd-tasks' }];
    const plain = planContentMove(ws, move).files.some((f) => f.oldRel === 'labs/team-brain/wiki/index.md');
    fs.mkdirSync(path.join(brain, '.operating-brain'));
    const managed = planContentMove(ws, move).files.some((f) => f.oldRel.startsWith('labs/team-brain/'));
    check('a move rewrites links in a plain folder but not in an Operating Brain folder', plain && !managed, JSON.stringify({ plain, managed }));
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`${passed}/${passed + failed} move-content checks passed`);
process.exit(failed ? 1 : 0);
