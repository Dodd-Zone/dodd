#!/usr/bin/env node
// Self-test for move-content.mjs and lib/content-move.mjs. Temp workspaces only.
//
//   node ops/scripts/move-content.selftest.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyContentMove, normalizeMoves, planContentMove, rewriteText } from './lib/content-move.mjs';
import { markdownTargets, relativeMarkdownTarget } from '../../packages/core-lib/src/content-links.mjs';
import { readQueue, runIntake } from '../../packages/lessons/src/queue.mjs';
import { readProposals, runProposalsIntake } from '../../packages/lessons/src/proposals.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-move-content-'));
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
    const moves = [{ from: 'missions/a', to: 'projects/work/a' }];
    const r = rewriteText('[x](../b/README.md) [y](sessions/s/summary.md) [z](https://example.com/missions/a)', 'missions/a/README.md', 'projects/work/a/README.md', moves);
    check('a moved file keeps pointing at the same targets', r.text === '[x](../../../missions/b/README.md) [y](sessions/s/summary.md) [z](https://example.com/missions/a)', r.text);
    const w = rewriteText('C:\\Lab\\dodd\\content\\missions\\a\\README.md and content/missions/a/x', 'vault/n.md', 'vault/n.md', moves);
    check('backslash and absolute forms of a content path are rewritten', w.text === 'C:\\Lab\\dodd\\content\\projects\\work\\a\\README.md and content/projects/work/a/x', w.text);
  }

  // ---- a file that isn't UTF-8 would lose letters when it is written back
  {
    const ws = workspace('not-utf8');
    const from = 'missions/2026-01-01-dodd-tasks';
    const args = ['--ws', ws, '--move', `${from}=projects/tasks`, '--apply', '--allow-running'];
    const pointing = path.join(ws, 'content', 'vault', 'old.md');
    const inside = Buffer.from('The caf\xe9, no link\n', 'latin1');
    put(path.join(ws, 'content', ...from.split('/'), 'old.md'), inside);
    put(pointing, Buffer.from(`Caf\xe9: ${from}/README.md\n`, 'latin1'));
    const before = snapshot(ws);
    const refused = script(args);
    check('a file that names the folder and is not UTF-8 stops the move before it changes anything, and is named', refused.status !== 0 && refused.out.includes("content/vault/old.md isn't saved as UTF-8") && !refused.out.includes(ws + path.sep + 'content') && !differences(before, snapshot(ws)).length, refused.out + differences(before, snapshot(ws)).join('\n'));
    put(pointing, `Café: ${from}/README.md\n`);
    const moved = script(args);
    check('saved as UTF-8 it follows the move; one that only moves keeps every byte', moved.status === 0 && read(pointing) === 'Café: projects/tasks/README.md\n' && fs.readFileSync(path.join(ws, 'content', 'projects', 'tasks', 'old.md')).equals(inside), moved.out);
  }

  // ---- also where the path or the key is found only in the file's own encoding
  {
    const ws = workspace('not-utf8-hidden');
    const from = 'missions/caf\u00e9';
    const at = (rel) => path.join(ws, 'content', ...rel.split('/'));
    put(at(`${from}/README.md`), '# Caf\u00e9\n\n- [ ] Call Ann\n');
    const key = crypto.createHash('sha1').update(`${from}/README.md\nCall Ann`).digest('hex').slice(0, 12);
    const wide = (s) => Buffer.from(`\uFEFF${s}`, 'utf16le');
    const hidden = {
      'vault/accent.md': Buffer.from(`[m](../${from}/README.md)\n`, 'latin1'),
      'vault/wide.md': wide(`[m](../${from}/README.md)\n`),
      'vault/wide-be.md': wide(`[m](../${from}/README.md)\n`).swap16(),
      'tasks/T-9001-latin.md': Buffer.from(`---\nid: T-9001\ntitle: \u00fc\nsource: next-step:${key}\n---\n`, 'latin1'),
      'tasks/T-9002-wide.md': wide(`---\nid: T-9002\ntitle: \u00fc\nsource: next-step:${key}\n---\n`),
    };
    for (const [rel, bytes] of Object.entries(hidden)) put(at(rel), bytes);
    put(at('vault/quiet.md'), wide('The caf\u00e9, no link\n'));
    const before = snapshot(ws);
    const { status, out } = script(['--ws', ws, '--move', `${from}=projects/cafe`, '--apply', '--allow-running']);
    const named = [...out.matchAll(/content\/(\S+) isn't saved as UTF-8/g)].map((m) => m[1]).sort();
    check('a link or step key that shows only in UTF-16 or with an accent stops the move, too, each file named once', status !== 0 && JSON.stringify(named) === JSON.stringify(Object.keys(hidden).sort()) && !differences(before, snapshot(ws)).length, out);
  }

  // ---- what a move must not change, and what it keeps as it was written
  {
    const moves = [{ from: 'missions/m', to: 'archive/x/m' }];
    const back = [{ from: 'archive/x/m', to: 'missions/m' }];
    const names = ['c#.md', 'a).md', 'a b#.md', 'with space.md'];
    const there = new Set(['missions/m', 'missions/o'].flatMap((dir) => names.map((name) => `${dir}/${name}`)));
    const exists = (rel) => there.has(rel.replace('archive/x/m', 'missions/m'));
    const inMoved = (text, give = exists) => rewriteText(text, 'missions/m/README.md', 'archive/x/m/README.md', moves, undefined, give).text;
    const pointing = (text, give = exists) => rewriteText(text, 'missions/o/README.md', 'missions/o/README.md', moves, undefined, give).text;
    // [name, the text in a file that moves, the text in a file that points into the moved folder]
    const stays = [
      ['a tag after an empty line', '[Demo]:\n\n<img src="../../projects/p/a.png" width="300">\n', '[Demo]:\n\n<img src="../m/a.png" width="300">\n'],
      ['a tag on the next line', '[Demo]:\n<img src="../../projects/p/a.png">\n', '[Demo]:\n<img src="../m/a.png">\n'],
      ['words after an empty line', '[Note]:\n\nSee the plan.\n', '[Note]:\n\n../m/plan.md\n'],
      ['a tag as an address', '[Demo]: <img src="https://example.com/a.png">\n[Demo](<img src="https://example.com/a.png">)\n', '[Demo]: <img src="../m/a.png">\n[Demo](<img src="../m/a.png">)\n'],
      ['a citation', '[1]: <Smith, https://example.com/paper>\n[1](<Smith, https://example.com/paper>)\n', '[1]: <Smith, ../m/paper>\n[1](<Smith, ../m/paper>)\n'],
      ['a component in code', '```jsx\nrender[0](<Image src="https://example.com/i.png" />)\n[0]: <Image src="https://example.com/i.png" />\n```\n', '    render[0](<Image src="../m/i.png" />)\n'],
      ['an open angle mark', '[g]: <img alt="a>b" src=x>\n[h](<i "t")\n', '[g]: <../m/x <y>>\n'],
    ];
    for (const [name, moved, into] of stays) {
      check(`${name} stays in a moved file`, inMoved(moved) === moved, JSON.stringify(inMoved(moved)));
      check(`${name} stays in a file that points into the folder`, pointing(into) === into, JSON.stringify(pointing(into)));
    }
    const forms = (at) => `[x](${at}c%23.md 'T') [x](${at}a%29.md 'T') [x](<${at}a b%23.md>)\n[r]: ${at}c%23.md 'T'\n[s]: <${at}a b%23.md>\n[t]: ${at}a%29.md (T)\n`;
    check('encoded names that move with their file are not touched', inMoved(forms('')) === forms(''), inMoved(forms('')));
    check('encoded names stay encoded in a moved file', inMoved(forms('../o/')) === forms('../../../missions/o/'), inMoved(forms('../o/')));
    check('encoded names stay encoded in a file that points into the folder', pointing(forms('../m/')) === forms('../../archive/x/m/'), pointing(forms('../m/')));
    const spaced = '[a](<../m/with space.md>)\n[b]: <../m/with space.md>\n[c](<../m/no such.md>)\n';
    check('words in angle marks are a link only when the file is there', pointing(spaced) === '[a](<../../archive/x/m/with space.md>)\n[b]: <../../archive/x/m/with space.md>\n[c](<../m/no such.md>)\n', pointing(spaced));
    check('and stay when nobody can say', pointing(spaced, null) === spaced, pointing(spaced, null));
    const odd = rewriteText('[a](../m/x.md) [b](<../m/y.md>)', 'missions/o/README.md', 'missions/o/README.md', [{ from: 'missions/m', to: 'archive/my (old) #1 100%' }], undefined, exists).text;
    check('a new folder name is written so that it reads back', odd === '[a](../../archive/my%20(old)%20%231%20100%25/x.md) [b](<../../archive/my (old) %231 100%25/y.md>)', odd);
    const all = [
      "[a](c%23.md) [b](../o/c%23.md \"t\") [c](<../o/with space.md> 't') [d](../o/a%29.md (t)) ![i](./pic.png) [e](./sub/) [f](../o/paren(1).md#h) [g](x.md?q=1#h)",
      '[h](../o/a%20b.md) [i](../o/100%25.md) [j](../o/why%3F.md) [k](../o/%28x%29.md) [web](https://example.com/a(b)) [own](#top)',
      '[r]: ../o/c%23.md "t"',
      '[s]: <../o/with space.md>',
      '[u]:\n  ../o/next.md',
      '<img src="../o/a.png"> and [w](<img src="../o/a.png">)',
      '',
    ].join('\n');
    const gone = inMoved(all);
    const home = rewriteText(gone, 'archive/x/m/README.md', 'missions/m/README.md', back, undefined, exists).text;
    check('a move there and back gives the same bytes', gone !== all && home === all, JSON.stringify([gone, home]));
    // The plan itself looks whether such a file is there.
    const ws = path.join(TMP, 'angle');
    put(path.join(ws, 'content', 'missions', 'm', 'a b.md'), 'x\n');
    put(path.join(ws, 'content', 'vault', 'v.md'), '[a](<../missions/m/a b.md>) [n](<../missions/m/no b.md>)\n');
    const plan = planContentMove(ws, moves);
    check('a plan rewrites words in angle marks only for a file that is there', plan.files.length === 1 && plan.files[0].text === '[a](<../archive/x/m/a b.md>) [n](<../missions/m/no b.md>)\n', JSON.stringify(plan.files));
  }

  // ---- a definition is rewritten only when nothing but a title follows its address
  {
    // One file to another depth: here the path of everything beside it changes.
    const one = [{ from: 'missions/m/README.md', to: 'archive/x/m.md' }];
    const moved = (text) => rewriteText(text, 'missions/m/README.md', 'archive/x/m.md', one).text;
    for (const words of ['[TODO]: check the plan\n', '[^1]: See the log\n', '[a]: other.md is old\r\n', '[a]: other.md "t" and more\n']) {
      check(`words after an address stay: ${words.trim()}`, moved(words) === words, JSON.stringify(moved(words)));
    }
    const definitions = (at) => `[a]: ${at}a.md "t"\n[b]: ${at}b.md 't'\r\n[c]: ${at}c.md (t)\n[d]: ${at}d.md\n[e]: <${at}e.md>  \n[f]:\n  ${at}f.md\n"a title below"\n`;
    check('a definition with any title, or none, is rewritten', moved(definitions('')) === definitions('../../missions/m/'), JSON.stringify(moved(definitions(''))));
    const long = (at) => `[a]: ${at}a.md "The \\"big\\" plan"\n[b]: ${at}b.md "a title\nthat goes on"\n[c]: ${at}c.md 'it\\'s'\r\n[d]: ${at}d.md (a \\) b)\n`;
    check('a title with an escaped quote, or over two lines, is a title', moved(long('')) === long('../../missions/m/'), JSON.stringify(moved(long(''))));
    const open = '[e]: e.md "never\n\nclosed"\n[f]: f.md "t" "u"\n';
    check('a title that an empty line cuts, or two titles, are words', moved(open) === open, JSON.stringify(moved(open)));
  }

  // ---- a footnote or definition that holds a link or code keeps its label; the link inside follows
  {
    const moves = [{ from: 'missions/m', to: 'archive/x/m' }];
    const notes = (at) => `[^1]: [paper](${at}v.md)\n[S]: [paper title](${at}v.md "t")\n[Source]: [paper](${at}v.md)\n[i]: ![a](${at}p.png)\n[TODO]: \`../../../tools/a.ts\`\n[^2]: **\`../../../tools/a.ts\`**\n[^3]: (\`../../../tools/a.ts\`)\n[^4]: (../../../tools/a.ts)\n[^5]: **../../../tools/a.ts**\n`;
    const out = rewriteText(notes('../'), 'missions/m/README.md', 'archive/x/m/README.md', moves).text;
    check('labels and code stay, the links inside are rewritten', out === notes('../../../missions/'), JSON.stringify(out));
  }

  // ---- a new name is written so that the link reads back and names the same file
  {
    for (const name of ['a) (b', '#1', 'q?', '100%', '[draft]', '!note', '`tick`', 'p](q', 'n:1', 'x y', 'a%20b', 'm<n>']) {
      for (const file of ['x.md', 'g%.md']) {
        const text = `[a](m/${file}) [c](<m/${file}>)\n[b]: m/${file}\n[d]: <m/${file}>\n`;
        const out = rewriteText(text, 'missions/README.md', 'missions/README.md', [{ from: 'missions/m', to: `missions/${name}` }]).text;
        const named = [...markdownTargets(out)].map((t) => relativeMarkdownTarget(t, 'missions/README.md')?.resolved);
        check(`${name}/${file} reads back as itself`, named.length === 4 && named.every((n) => n === `missions/${name}/${file}`), JSON.stringify([out, named]));
      }
    }
  }

  // ---- angle marks: "=" is like a space, and nothing outside content/ is asked for
  {
    const moves = [{ from: 'missions/m', to: 'archive/x/m' }];
    const equals = (there) => rewriteText('[a](<../m/l=m.md>)', 'missions/o/README.md', 'missions/o/README.md', moves, undefined, () => there).text;
    check('an address with "=" is rewritten when the file is there, and only then', equals(true) === '[a](<../../archive/x/m/l=m.md>)' && equals(false) === '[a](<../m/l=m.md>)', JSON.stringify([equals(true), equals(false)]));
    const ws = path.join(TMP, 'outside');
    put(path.join(ws, 'content', 'missions', 'm', 'a b.md'), 'x\n');
    put(path.join(ws, 'content', 'vault', 'v.md'), '[x](<../../../../outside dir/s f.md>) [y](<../missions/m/a b.md>)\n');
    const asked = [];
    const real = fs.existsSync;
    fs.existsSync = (p) => { asked.push(String(p)); return real(p); };
    let plan;
    try { plan = planContentMove(ws, moves); } finally { fs.existsSync = real; }
    check('a path that leaves content/ is never asked for', !asked.some((p) => p.includes('outside dir')), JSON.stringify(asked.filter((p) => p.includes('outside dir'))));
    check('the link beside it is still rewritten', plan.files[0]?.text === '[x](<../../../../outside dir/s f.md>) [y](<../archive/x/m/a b.md>)\n', JSON.stringify(plan.files));
  }

  // ---- a real move: links, paths, state, tasks; intakes see nothing new
  {
    const ws = workspace('move');
    runIntake(ws, { memDir: null });
    runProposalsIntake(ws);
    const lessonsBefore = readQueue(ws);
    const proposalsBefore = readProposals(ws);
    check('fixture: the intakes queued the candidate and the idea', lessonsBefore.items.length === 1 && proposalsBefore.items.length === 1, JSON.stringify([lessonsBefore.items.length, proposalsBefore.items.length]));
    const dry = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=projects/work/2026-01-01-dodd-tasks']);
    check('a dry run changes nothing', dry.status === 0 && /Dry run/.test(dry.out) && fs.existsSync(path.join(ws, 'content', 'missions', '2026-01-01-dodd-tasks')), dry.out);
    const mtime = fs.statSync(path.join(ws, 'content', 'missions', '2026-01-01-dodd-tasks', 'sessions', '2026-01-02-build', 'interaction-log.md')).mtimeMs;
    const run = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=projects/work/2026-01-01-dodd-tasks', '--apply', '--allow-running']);
    check('--apply moves the folder', run.status === 0 && fs.existsSync(path.join(ws, 'content', 'projects', 'work', '2026-01-01-dodd-tasks', 'README.md')), run.out);
    const c = (...p) => path.join(ws, 'content', ...p);
    const readme = read(c('projects', 'work', '2026-01-01-dodd-tasks', 'README.md'));
    check('outward links get the new depth, inward ones stay', readme.includes('](../../../../../core/docs/tasks.md)') && readme.includes('](../../../missions/2026-02-02-other/README.md)') && readme.includes('](sessions/2026-01-02-build/summary.md#top)') && readme.includes('type: mission'), readme);
    const other = read(c('missions', '2026-02-02-other', 'README.md'));
    check('links and paths into the moved folder are rewritten, look-alikes are not', other.includes('](../../projects/work/2026-01-01-dodd-tasks/README.md)') && other.includes('`content/projects/work/2026-01-01-dodd-tasks/sessions/2026-01-02-build/summary.md`') && other.includes('and projects/work/2026-01-01-dodd-tasks.') && other.includes('missions/2026-01-01-dodd-tasks-extra') && other.includes('Lab/missions/2026-01-01-dodd-tasks.'), other);
    check('brain/ keeps its text', read(c('brain', 'snapshot.md')) === 'missions/2026-01-01-dodd-tasks/README.md\n');
    check('a task source follows', read(c('tasks', 'T-0001-x.md')).includes('source: projects/work/2026-01-01-dodd-tasks/README.md'));
    check('a moved file keeps its mtime', fs.statSync(c('projects', 'work', '2026-01-01-dodd-tasks', 'sessions', '2026-01-02-build', 'interaction-log.md')).mtimeMs === mtime);
    const li = runIntake(ws, { memDir: null });
    const pi = runProposalsIntake(ws);
    const lessonsAfter = readQueue(ws);
    const proposalsAfter = readProposals(ws);
    check('the lesson intake reads nothing again and adds nothing', li.logsRead === 0 && lessonsAfter.items.length === 1 && lessonsAfter.items[0].source.path.startsWith('projects/work/'), JSON.stringify({ li, items: lessonsAfter.items }));
    check('the proposals intake adds no item or mention', pi.read === 0 && proposalsAfter.items.length === 1 && proposalsAfter.items[0].mentions.length === 0, JSON.stringify({ pi, items: proposalsAfter.items }));
    const back = /--rollback "([^"]+)"/.exec(run.out)?.[1];
    const rb = script(['--rollback', back, '--allow-running']);
    check('--rollback puts the folder back', rb.status === 0 && fs.existsSync(c('missions', '2026-01-01-dodd-tasks', 'README.md')) && !fs.existsSync(c('projects')), rb.out);
  }

  // ---- going back after work went on: what was written since the move is kept
  {
    const ws = workspace('later');
    const c = (...p) => path.join(ws, 'content', ...p);
    const other = c('missions', '2026-02-02-other', 'README.md');
    const inside = c('projects', 'work', '2026-01-01-dodd-tasks', 'README.md');
    const move = () => /--rollback "([^"]+)"/.exec(script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=projects/work/2026-01-01-dodd-tasks', '--apply', '--allow-running']).out)?.[1];
    const copies = () => fs.readdirSync(ws, { recursive: true }).map(String).filter((f) => f.includes('.changed-since-move-'));
    const before = read(other);
    let back = move();
    fs.appendFileSync(other, 'Written later.\n');
    fs.appendFileSync(inside, 'Written later, inside.\n');
    fs.mkdirSync(c('missions', '2026-01-01-dodd-tasks'));
    const taken = script(['--rollback', back, '--allow-running']);
    check('rollback: a folder at the old place is refused before anything changes', taken.status === 2 && /is there again/.test(taken.out) && read(other).endsWith('Written later.\n') && fs.existsSync(inside), taken.out);
    fs.rmdirSync(c('missions', '2026-01-01-dodd-tasks'));
    const rb = script(['--rollback', back, '--allow-running']);
    const kept = copies();
    check('rollback: the old text is back, and each later one is kept and named', rb.status === 0 && read(other) === before && kept.length === 2 && kept.every((f) => read(path.join(ws, f)).includes('Written later') && rb.out.includes(path.basename(f))), `${rb.out}\n${kept.join('\n')}`);
    const again = script(['--rollback', back, '--allow-running']);
    check('rollback: a second one changes nothing and says so', again.status === 2 && /rolled back already/.test(again.out) && read(other) === before, again.out);
    for (const f of kept) fs.rmSync(path.join(ws, f));

    // Cut off halfway, as by a file that a program holds open: the next try ends it.
    back = move();
    fs.appendFileSync(other, 'Written later.\n');
    const saved = JSON.parse(read(back)).files.at(-1).backup;
    fs.renameSync(saved, `${saved}.away`);
    const cut = script(['--rollback', back, '--allow-running']);
    fs.renameSync(`${saved}.away`, saved);
    const next = script(['--rollback', back, '--allow-running']);
    check('rollback: one that was cut off can be ended by the next', cut.status === 2 && next.status === 0 && read(other) === before && !fs.existsSync(c('projects')) && fs.existsSync(c('missions', '2026-01-01-dodd-tasks', 'README.md')) && copies().length === 1, `${cut.out}\n${next.out}\n${copies().join('\n')}`);
    for (const f of copies()) fs.rmSync(path.join(ws, f));

    // One move into a folder that another move of the same call takes away.
    const list = () => fs.readdirSync(c(), { recursive: true }).map(String).sort().join('\n');
    const whole = list();
    const cross = (inner, outer) => script(['--ws', ws, '--move', `${inner}=${outer}/inside`, '--move', `${outer}=projects/work`, '--apply', '--allow-running']);
    const failed = cross('missions/2026-01-01-dodd-tasks', 'missions/2026-02-02-other');
    check('moves through each other\'s folders that fail halfway are put back', failed.status === 2 && /was put back/.test(failed.out) && list() === whole && read(other) === before, `${failed.out}\n${list()}`);
    const both = cross('missions/2026-02-02-other', 'missions/2026-01-01-dodd-tasks');
    const apart = list();
    const joined = script(['--rollback', /--rollback "([^"]+)"/.exec(both.out)?.[1], '--allow-running']);
    check('rollback: moves through each other\'s folders come back', both.status === 0 && apart !== whole && joined.status === 0 && list() === whole && read(other) === before, `${both.out.slice(-300)}\n${joined.out}\n${list()}`);

    // A manifest of an older core has no hashes: the time of the content tells.
    back = move();
    const manifest = JSON.parse(read(back));
    for (const f of manifest.files) delete f.after;
    put(back, JSON.stringify(manifest));
    fs.appendFileSync(other, 'Written later.\n');
    const old = script(['--rollback', back, '--allow-running']);
    check('rollback: also with a manifest of an older core', old.status === 0 && read(other) === before && copies().some((f) => f.includes('2026-02-02-other')), `${old.out}\n${copies().join('\n')}`);
  }

  // ---- going back when the folders went on, a move was cut off, or a copy is hard to make
  {
    const roll = (back) => script(['--rollback', back, '--allow-running']);
    const move = (ws, from, to) => /--rollback "([^"]+)"/.exec(script(['--ws', ws, '--move', `${from}=${to}`, '--apply', '--allow-running']).out)?.[1];
    const tasks = 'missions/2026-01-01-dodd-tasks';
    const other = 'missions/2026-02-02-other';
    {
      const ws = workspace('went-on');
      const first = move(ws, tasks, 'missions/b');
      move(ws, 'missions/b', 'missions/d');
      move(ws, other, tasks);
      const before = snapshot(ws);
      const rb = roll(first);
      const diff = differences(before, snapshot(ws));
      check('rollback: another folder at the old place is not taken for the one that moved on', rb.status === 2 && /missions\/b is gone/.test(rb.out) && diff.length === 0, `${rb.out}\n${diff.join('\n')}`);
    }
    {
      const ws = workspace('new-place');
      const first = move(ws, tasks, 'missions/b');
      move(ws, 'missions/b', 'missions/d');
      move(ws, other, 'missions/b');
      const before = snapshot(ws);
      const rb = roll(first);
      const diff = differences(before, snapshot(ws));
      check('rollback: another folder at the new place is not taken for the one that moved on', rb.status === 2 && /missions\/b is another folder now.*missions\/d/.test(rb.out) && diff.length === 0, `${rb.out}\n${diff.join('\n')}`);
      const copy = path.join(TMP, 'copied');
      const one = workspace('to-copy');
      const back = move(one, tasks, 'missions/b');
      fs.cpSync(one, copy, { recursive: true, preserveTimestamps: true });
      fs.rmSync(one, { recursive: true });
      fs.renameSync(copy, one);
      check('rollback: a workspace that came back from a copy, with other numbers, can be undone', roll(back).status === 0 && fs.existsSync(path.join(one, 'content', ...tasks.split('/'))));
    }
    // The same after an undo that failed halfway, for one move and for two through each other's folders.
    for (const [name, moves] of [['one move', [[tasks, 'missions/b']]], ['two moves through each other\'s folders', [[tasks, 'projects/work/tasks'], [other, `${tasks}/inside`]]]]) {
      const ws = workspace(`went-on-${moves.length}`);
      const { manifest } = applyContentMove(ws, planContentMove(ws, moves.map(([from, to]) => ({ from, to }))), { allowRunning: true });
      const saved = JSON.parse(read(manifest)).files.at(-1).backup;
      fs.renameSync(saved, `${saved}.away`);
      const failed = roll(manifest);
      fs.renameSync(`${saved}.away`, saved);
      move(ws, tasks, 'missions/d');
      move(ws, other, tasks);
      const before = snapshot(ws);
      const rb = roll(manifest);
      const diff = differences(before, snapshot(ws));
      check(`rollback: also not after an undo that failed halfway (${name})`, failed.status === 2 && rb.status === 2 && /Nothing was changed/.test(rb.out) && diff.length === 0, `${failed.out}\n${rb.out}\n${diff.join('\n')}`);
    }
    {
      const ws = workspace('went-on-inside');
      const { manifest } = applyContentMove(ws, planContentMove(ws, [{ from: tasks, to: 'projects/work/tasks' }, { from: other, to: `${tasks}/inside` }]), { allowRunning: true });
      move(ws, 'projects/work/tasks', 'missions/d');
      const before = snapshot(ws);
      const rb = roll(manifest);
      const diff = differences(before, snapshot(ws));
      check('rollback: of two moves through each other\'s folders, one that went on is seen before anything changes', rb.status === 2 && /projects\/work\/tasks is gone/.test(rb.out) && diff.length === 0, `${rb.out}\n${diff.join('\n')}`);
    }
    {
      const ws = workspace('by-hand');
      const first = move(ws, tasks, 'missions/b');
      fs.renameSync(path.join(ws, 'content', 'missions', 'b'), path.join(ws, 'content', ...tasks.split('/')));
      const rb = roll(first);
      check('rollback: a folder that somebody put back by hand is known again', rb.status === 0 && !/missions\/b/.test(read(path.join(ws, 'content', ...other.split('/'), 'README.md'))), rb.out);
    }
    {
      const ws = workspace('long');
      // 213 characters, 228 bytes: the file fits on every system (255 of them), its copy's name of 44 more on none.
      const long = path.join(ws, 'content', 'missions', `${'n'.repeat(195)}${'ü'.repeat(15)}.md`);
      put(long, `${tasks}/README.md\n`);
      const back = move(ws, tasks, 'missions/b');
      fs.appendFileSync(long, 'Written later.\n');
      const rb = roll(back);
      const kept = fs.readdirSync(path.dirname(long)).filter((f) => f.includes('.changed-since-move-'));
      check('rollback: a copy of a file with a long name can be made', rb.status === 0 && read(long) === `${tasks}/README.md\n` && kept.length === 1 && read(path.join(path.dirname(long), kept[0])).endsWith('Written later.\n'), `${rb.out}\n${kept}`);
    }
    {
      const ws = workspace('made');
      const c = (...p) => path.join(ws, 'content', ...p);
      const edits = [{ file: c('missions', 'b', 'index.md'), text: 'made\n' }, { file: c('missions', 'same.md'), text: 'made\n' }];
      const { manifest } = applyContentMove(ws, planContentMove(ws, [{ from: tasks, to: 'missions/b' }]), { edits, allowRunning: true });
      fs.appendFileSync(edits[0].file, 'Written later.\n');
      const rb = roll(manifest);
      const copy = /kept: (.*index\.md\.changed-since-move-.*)/.exec(rb.out)?.[1];
      check('rollback: a file that the move made is kept only when it was changed', rb.status === 0 && copy && read(copy) === 'made\nWritten later.\n' && !fs.existsSync(c('missions', 'same.md')) && !/same\.md/.test(rb.out), rb.out);
    }
    {
      const ws = workspace('cut');
      const before = snapshot(ws);
      const { renameSync } = fs;
      // As a kill right after the folder's rename: nothing later reaches the disk, the record neither.
      const saved = {};
      fs.renameSync = (a, b) => {
        renameSync(a, b);
        if (path.basename(b) !== 'b') return;
        const dir = path.join(ws, '.dodd', 'content-moves');
        saved.file = path.join(dir, fs.readdirSync(dir)[0], 'manifest.json');
        saved.text = read(saved.file);
        throw new Error('cut off');
      };
      try {
        applyContentMove(ws, planContentMove(ws, [{ from: tasks, to: 'missions/b' }]), { allowRunning: true });
      } catch { /* the kill */ } finally {
        fs.renameSync = renameSync;
      }
      if (!fs.existsSync(path.join(ws, 'content', 'missions', 'b'))) renameSync(path.join(ws, 'content', ...tasks.split('/')), path.join(ws, 'content', 'missions', 'b'));
      fs.writeFileSync(saved.file, saved.text);
      const rb = roll(saved.file);
      const diff = differences(before, snapshot(ws));
      check('rollback: a move that was cut off right after a rename is put back whole', rb.status === 0 && diff.length === 0, `${rb.out}\n${diff.join('\n')}`);
    }
    // A move cut off after it made the folder for the next one, where another one stood: its undo is not in its own way.
    {
      const ws = workspace('cut-made');
      const before = snapshot(ws);
      const { mkdirSync, renameSync } = fs;
      let file;
      let text;
      fs.mkdirSync = (dir, o) => {
        const r = mkdirSync(dir, o);
        if (!text && String(dir).endsWith(path.join('2026-01-01-dodd-tasks', 'deep'))) {
          const all = path.join(ws, '.dodd', 'content-moves');
          file = path.join(all, fs.readdirSync(all)[0], 'manifest.json');
          text = read(file);
        }
        return r;
      };
      try {
        applyContentMove(ws, planContentMove(ws, [{ from: tasks, to: 'projects/work/tasks' }, { from: other, to: `${tasks}/deep/inside` }]), { allowRunning: true });
      } finally {
        fs.mkdirSync = mkdirSync;
      }
      // Numbers go with the folders, so the cut state is made again by hand: the second folder at its old place, an empty one made.
      renameSync(path.join(ws, 'content', ...tasks.split('/'), 'deep', 'inside'), path.join(ws, 'content', ...other.split('/')));
      for (const f of JSON.parse(text).files) fs.cpSync(f.backup, path.join(ws, ...f.rel.replace(`content/${tasks}`, 'content/projects/work/tasks').split('/')), { preserveTimestamps: true });
      fs.writeFileSync(file, text);
      const rb = roll(file);
      const diff = differences(before, snapshot(ws));
      check('rollback: a move cut off after it made a folder for the next one is put back whole', rb.status === 0 && diff.length === 0, `${rb.out}\n${diff.join('\n')}`);
    }
    // An undo that stops at any of its writes and is started again ends where one that was not stopped does.
    {
      const stop = path.join(TMP, 'stop.mjs');
      put(stop, `import fs from 'node:fs';\nlet n = 0;\nfor (const k of ['renameSync', 'rmdirSync', 'mkdirSync', 'copyFileSync', 'rmSync']) {\n  const real = fs[k];\n  fs[k] = (...a) => {\n    const r = real(...a);\n    if (++n === Number(process.env.STOP_AT)) process.exit(77);\n    return r;\n  };\n}\n`);
      const wrong = [];
      let stops = 0;
      for (let at = 1; at < 60; at++) {
        const ws = workspace(`stop-${at}`);
        fs.mkdirSync(path.join(ws, 'content', ...tasks.split('/'), 'empty'));
        const before = snapshot(ws);
        // The second folder goes to a place inside the one that the first left.
        const moves = [{ from: tasks, to: 'projects/work/tasks' }, { from: other, to: `${tasks}/inside` }];
        const { manifest } = applyContentMove(ws, planContentMove(ws, moves), { edits: [{ file: path.join(ws, 'content', 'projects', 'work', 'tasks', 'empty'), remove: true }], allowRunning: true });
        const run = spawnSync(process.execPath, ['--import', pathToFileURL(stop).href, path.join(CORE, 'ops', 'scripts', 'move-content.mjs'), '--rollback', manifest, '--allow-running'], { encoding: 'utf8', env: { ...process.env, DODD_HOME: '', STOP_AT: String(at) } });
        if (run.status !== 77) break;
        stops++;
        const next = roll(manifest);
        const diff = differences(before, snapshot(ws));
        if ((next.status !== 0 && !/rolled back already/.test(next.out)) || diff.length) wrong.push(`${at}: ${next.out.trim()} ${diff.join('; ')}`);
      }
      check('rollback: stopped at any point, the next one ends it', stops > 8 && !wrong.length, `${stops} stops\n${wrong.join('\n')}`);
    }
  }

  // ---- refusals and a failure part-way
  {
    const ws = workspace('refuse');
    const before = snapshot(ws);
    const exists = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=missions/2026-02-02-other', '--apply', '--allow-running']);
    check('a target that exists is refused', exists.status === 2 && /already exists/.test(exists.out), exists.out);
    const outside = script(['--ws', ws, '--move', 'missions/2026-01-01-dodd-tasks=../escape', '--apply', '--allow-running']);
    check('a target outside content/ is refused', outside.status === 2 && /inside content/.test(outside.out), outside.out);
    const plan = planContentMove(ws, [{ from: 'missions/2026-01-01-dodd-tasks', to: 'projects/work/2026-01-01-dodd-tasks' }, { from: 'missions/2026-02-02-other', to: 'projects/work/2026-02-02-other' }]);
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
    const brain = path.join(ws, 'content', 'vault', 'team-brain');
    fs.mkdirSync(path.join(brain, 'wiki'), { recursive: true });
    fs.writeFileSync(path.join(brain, 'wiki', 'index.md'), 'See [tasks](../../../missions/2026-01-01-dodd-tasks/README.md).\n');
    const move = [{ from: 'missions/2026-01-01-dodd-tasks', to: 'projects/work/2026-01-01-dodd-tasks' }];
    const plain = planContentMove(ws, move).files.some((f) => f.oldRel === 'vault/team-brain/wiki/index.md');
    fs.mkdirSync(path.join(brain, '.operating-brain'));
    const managed = planContentMove(ws, move).files.some((f) => f.oldRel.startsWith('vault/team-brain/'));
    check('a move rewrites links in a plain folder but not in an Operating Brain folder', plain && !managed, JSON.stringify({ plain, managed }));
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

check('a move written with trailing slashes names the same folder', JSON.stringify(normalizeMoves([{ from: 'content/missions/a/', to: 'content/projects/b//' }])) === JSON.stringify([{ from: 'missions/a', to: 'projects/b' }]));

console.log(`${passed}/${passed + failed} move-content checks passed`);
process.exit(failed ? 1 : 0);
