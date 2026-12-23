// Self-test of Compare files and Log: which lines count as changed, what a log may offer to copy, and what each state says.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { linesOf, MOST_CHANGES, sideBySide, stretches } from './compare-files/diff.ts';
import { compareExamples, STATES } from './examples/compare.tsx';
import { CompareFiles, diffLines, Log, type ComparedFile, type CompareFilesProps, type LogProps } from './index.ts';
import { linesGone, logLines } from './log/lines.ts';
import { textInMarkup } from './markup-text.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const SIGNS = { same: ' ', removed: '-', added: '+' };
const shape = (before: string, after: string, first?: number) => diffLines(before, after, first).lines.map((l) => `${SIGNS[l.kind]}${l.before ?? '.'}:${l.after ?? '.'} ${l.text}`);
const compare = (props: CompareFilesProps) => render(createElement(CompareFiles, props));
const one = (file: Partial<ComparedFile>, props: Partial<CompareFilesProps> = {}) => compare({ files: [{ path: 'a.md', before: 'a\n', after: 'b\n', ...file }], ...props });

test('examples: each one draws, and no name is used twice', () => {
  for (const e of compareExamples) assert.ok(render(e.node).length > 0, e.name);
  assert.equal(new Set(compareExamples.map((e) => `${e.component} ${e.name}`)).size, compareExamples.length);
});

test('lines: removed before added, with their numbers before and after', () => {
  assert.deepEqual(shape('a\nb\n', 'a\nb\n'), [' 1:1 a', ' 2:2 b']);
  assert.deepEqual(shape('a\nc', 'a\nb\nc'), [' 1:1 a', '+.:2 b', ' 2:3 c']);
  assert.deepEqual(shape('a\nb\nc', 'a\nc'), [' 1:1 a', '-2:. b', ' 3:2 c']);
  assert.deepEqual(shape('a\nold\nc', 'a\nnew\nc', 12), [' 12:12 a', '-13:. old', '+.:13 new', ' 14:14 c']);
  assert.deepEqual([shape('', ''), shape('', 'x\ny'), shape('x\ny', '')], [[], ['+.:1 x', '+.:2 y'], ['-1:. x', '-2:. y']]);
  assert.deepEqual([linesOf('a\r\nb\r\n'), linesOf('a\n\n'), linesOf('')], [['a', 'b'], ['a', ''], []]);
  assert.equal(diffLines('a\r\nb\r\n', 'a\nb').lines.every((l) => l.kind === 'same'), true, 'a line end alone changes no line');
  const ends = (before: string, after: string) => { const { count, changes } = diffLines(before, after).ends; return [count, ...changes]; };
  assert.deepEqual([ends('a\r\nb\r\n', 'a\nb'), ends('a\nb', 'a\nb\n'), ends('a\nb\n', 'a\r\nb\n')], [[2, 'CRLF to LF', 'CRLF to none'], [1, 'none to LF'], [1, 'LF to CRLF']]);
  assert.deepEqual([ends('a\nb', 'a\nb\nc'), ends('a\nb\nc', 'a\nb'), ends('a\n', 'a\n'), ends('', 'x\r\n')], [[0], [0], [0], [0]], 'a last line that is not the last one any more is no change');
  assert.deepEqual(ends('old\nkept\r\nend\n', 'new\nkept\nend\n'), [1, 'CRLF to LF'], 'beside other changes too');
  // A blank line that could be the one before or the one after: one change, not two.
  assert.deepEqual(shape('old\n\nend', 'new\n\nmore\n\nend').map((l) => l[0]).join(''), '-+++  ');
  assert.deepEqual(shape('new\n\nmore\n\nend', 'old\n\nend').map((l) => l[0]).join(''), '---+  ');
  // Two changes that touch become one: all removed lines first.
  assert.deepEqual(shape('a\nb\nc\nd', 'x\ny\nc\nz').map((l) => l[0]).join(''), '--++ -+');
});

test('lines: any two texts lead from one to the other, by a shortest way', () => {
  // A small generator of its own, so that a failure repeats.
  let seed = 7;
  const next = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * below); };
  for (let round = 0; round < 400; round += 1) {
    const [a, b] = [0, 1].map(() => Array.from({ length: next(14) }, () => 'abc'[next(3)]));
    const { lines, added, removed, exact } = diffLines(a.join('\n'), b.join('\n'));
    const side = (without: string, number: 'before' | 'after') => lines.filter((l) => l.kind !== without).map((l, i) => { assert.equal(l[number], i + 1); return l.text; });
    assert.deepEqual([side('added', 'before'), side('removed', 'after'), exact], [a, b, true]);
    // The longest common part, counted the slow way.
    const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    a.forEach((x, i) => b.forEach((y, j) => { common[i + 1][j + 1] = x === y ? common[i][j] + 1 : Math.max(common[i][j + 1], common[i + 1][j]); }));
    assert.equal(added + removed, a.length + b.length - 2 * common[a.length][b.length], JSON.stringify([a, b]));
  }
});

test('lines: thousands of them take no time, and too many changes are said to be a guess', () => {
  const lines = Array.from({ length: 5_000 }, (_, i) => `line ${i}`);
  const some = lines.map((line, i) => (i % 5 ? line : `${line} changed`));
  const start = performance.now();
  const diff = diffLines(lines.join('\n'), some.join('\n'));
  assert.deepEqual([diff.exact, diff.added, diff.removed], [true, 1_000, 1_000]);
  const all = diffLines(['same', ...lines, 'end'].join('\n'), ['same', ...lines.map((line) => `${line}!`), 'end'].join('\n'));
  assert.ok(performance.now() - start < 3_000);
  assert.ok(5_000 * 2 > MOST_CHANGES);
  // A new or a removed text leaves nothing to find out, however long it is.
  for (const [before, after] of [['', lines.join('\n')], [lines.join('\n'), ''], ['line 0\nline 4999', lines.join('\n')]]) assert.equal(diffLines(before, after).exact, true);
  assert.doesNotMatch(textInMarkup(one({ before: null, after: lines.join('\n') })), /Too much has changed/);
  assert.deepEqual([all.exact, all.added, all.removed, all.lines[0].kind, all.lines.at(-1)?.kind, all.lines[1].kind, all.lines[5_001].kind], [false, 5_000, 5_000, 'same', 'same', 'removed', 'added']);
});

test('side by side: kept lines on both sides, the shorter side left empty', () => {
  const pairs = sideBySide(diffLines('a\nb\nc\n', 'a\nx\ny\nc\nd\n').lines).map(([l, r]) => [l?.text ?? null, r?.text ?? null]);
  assert.deepEqual(pairs, [['a', 'a'], ['b', 'x'], [null, 'y'], ['c', 'c'], [null, 'd']]);
});

test('folds: long stretches without a change, but never a changed line or the three beside it', () => {
  const changed = Array.from({ length: 1_000 }, (_, i) => i === 100 || i === 110 || i === 900);
  const parts = stretches(changed, new Set());
  assert.deepEqual(parts.filter((p) => p.folded).map((p) => [p.from, p.to]), [[0, 98 - 1], [114, 897], [904, 1_000]]);
  assert.deepEqual(parts.filter((p) => !p.folded).map((p) => [p.from, p.to]), [[97, 114], [897, 904]]);
  for (const opened of [new Set<number>(), new Set([0]), new Set([0, 114, 904])]) {
    let at = 0;
    for (const { from, to, folded } of stretches(changed, opened)) {
      assert.equal(from, at, 'no line is left out');
      assert.ok(to > from && (folded || to - from <= 200) && !(folded && opened.has(from)));
      at = to;
    }
    assert.equal(at, changed.length);
  }
  assert.deepEqual(stretches([true, ...new Array<boolean>(10).fill(false)], new Set()), [{ from: 0, to: 11, folded: false }], 'a few lines are not worth a button');
  assert.deepEqual(stretches([], new Set()), []);
});

test('Compare files: a changed line has a sign with a name, and its text is never markup', () => {
  const html = one({ before: '<b>old</b>\n', after: '<img src=x onerror=1> **new**\n' });
  assert.match(html, /data-kind="removed"><span data-part="number">1<\/span><span data-part="sign" role="img" aria-label="Removed">−<\/span><span data-part="text">&lt;b&gt;old&lt;\/b&gt;</);
  assert.match(html, /data-kind="added"><span data-part="number">1<\/span><span data-part="sign" role="img" aria-label="Added">\+<\/span><span data-part="text">&lt;img src=x onerror=1&gt; \*\*new\*\*</);
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(textInMarkup(one({ after: 'a\u202eb\u200b\tc\n' })), /a\[U\+202E\]b\[U\+200B\]\tc/, 'what can not be seen is shown');
  // An unusual space is marked where the line changed, and left alone where it did not.
  assert.match(textInMarkup(one({ before: 'a b\nc\u00a0d\n', after: 'a\u00a0b\nc\u00a0d\n' })), /a\[U\+00A0\]b.*c\u00a0d/);
  assert.match(one({}, { defaultLayout: 'split' }), /data-layout="split".*<span dir="auto">Before<\/span><span dir="auto">After<\/span>.*data-part="pair"/);
});

test('Compare files: every state of a file says so in words', () => {
  const words = (file: ComparedFile) => textInMarkup(compare({ files: [file] }));
  const by = (path: string) => words(STATES.find((f) => f.path === path)!);
  assert.match(by('knowledge/retry-policy.md'), /1 file changed.*\+11−4/);
  assert.match(by('knowledge/glossary.md'), /added\+4(?!−)/);
  assert.match(by('knowledge/old-policy.md'), /removed−2/);
  assert.match(by('knowledge/retry/limits.md'), /renamed\+1−1.*Renamed from knowledge\/limits\.md/);
  assert.match(by('knowledge/based-on-an-old-version.md'), /out of date.*Warning: This file has changed since this comparison was made\. Compare it again before you decide\./);
  assert.match(by('knowledge/very-long.md'), /cut off.*Warning: This change is too long to show in full\./);
  assert.match(by('assets/retry-chart.png'), /not shown.*A picture has no lines to compare\.$/);
  assert.match(by('knowledge/locked.md'), /not shown.*This file could not be read\.$/);
  assert.match(by('knowledge/old-and-long.md'), /out of date, cut off/);
  assert.match(by('knowledge/line-ends.md'), /\+0−0.*No text differs\. Line ends change on 2 lines that look the same: CRLF to LF, CRLF to none\./);
  assert.match(textInMarkup(one({ before: 'a\r\nb\n', after: 'a\nc\n' })), /\+1−1Line ends change on 1 line that looks the same: CRLF to LF\./);
  assert.match(by('knowledge/moved/same.md'), /renamed\+0−0.*The text of this file is the same\./);
  assert.match(by('knowledge/empty.md'), /added\+0.*This file is empty\.$/);
  assert.match(textInMarkup(one({ stale: 'Newer in NOVA.' })), /Newer in NOVA\./);
  assert.match(textInMarkup(compare({ files: [] })), /No files changed.*There is nothing to compare\.$/);
});

test('Compare files: being fetched is not the same as not readable, which has a reason and a way on', () => {
  const words = (props: CompareFilesProps) => textInMarkup(compare(props));
  const retry = { reason: 'It was moved.', onRetry: () => {} };
  assert.equal(words({ files: undefined }), 'Changed filesFetching the changed files…');
  assert.equal(words({ files: undefined, onRetry: () => {} }), 'Changed filesFetching the changed files…', 'nothing to try again yet');
  assert.equal(words({ files: null }), 'Changed filesThe changed files could not be read.');
  for (const files of [null, undefined]) assert.equal(words({ files, ...retry }), 'Changed filesThe changed files could not be read.It was moved.Try again');
  for (const files of [[], [{ path: 'a', before: 'a', after: 'b' }]]) assert.doesNotMatch(words({ files, ...retry }), /It was moved|Try again/, 'what is there shows');
  assert.match(compare({ files: STATES }), /<div data-part="none" role="status"><\/div>/, 'the place for it is there before it speaks');
});

test('Compare files: the header counts the files that are out of date', () => {
  assert.match(textInMarkup(compare({ files: STATES })), /^12 files changed, 2 out of date/);
  assert.match(textInMarkup(one({ stale: true })), /^1 file changed, 1 out of date/);
  assert.doesNotMatch(textInMarkup(one({})), /out of date/);
});

test('Compare files: a value of the wrong type never throws, and never looks like an empty file', () => {
  for (const odd of [undefined, NaN, {}, true, 5] as never[]) {
    for (const file of [{ before: odd }, { after: odd }]) assert.match(textInMarkup(one(file)), /could not be read\.$/);
    assert.match(textInMarkup(one({ path: odd, from: odd, fault: odd })), odd === (5 as never) ? /5/ : /Unnamed file/);
  }
  assert.match(textInMarkup(one({ before: null, after: null })), /could not be read\.$/);
});

test('Compare files: the list marks the file that shows; one that is not there gives way to the first', () => {
  const marked = (html: string) => /<button[^>]*aria-current="true"[^>]*><span data-part="name" dir="ltr">([^<]*)</.exec(html)?.[1];
  assert.equal(marked(compare({ files: STATES, defaultFile: 2 })), 'knowledge/old-policy.md');
  assert.equal(marked(compare({ files: STATES, file: 1, defaultFile: 2 })), 'knowledge/glossary.md');
  for (const file of [99, -1, NaN]) assert.equal(marked(compare({ files: STATES, file })), 'knowledge/retry-policy.md');
  assert.doesNotMatch(one({}), /data-part="files"/, 'one file needs no list');
  assert.match(textInMarkup(one({ before: 'a\n', after: Array.from({ length: 7_000 }, (_, i) => `n${i}`).join('\n') })), /Show the last 1001 lines$/);
});

const log = (props: Partial<LogProps>) => render(createElement(Log, { label: 'Log', text: '14:06:11 a\nb\n', whole: true, ...props }));

test('Log: its end alone is never offered to copy, and says what it is', () => {
  assert.ok(log({}).includes('data-copy="14:06:11 a\nb\n"'), 'the whole of it, to the letter');
  assert.match(log({}), /data-part="label">Copy whole log</);
  assert.doesNotMatch(log({}), /data-part="note"/);
  // Anything but a clear yes of the host counts as a no.
  for (const whole of [false, undefined, null, 'true', 1] as never[]) {
    assert.doesNotMatch(log({ whole }), /<button|data-copy|Copy/, String(whole));
    assert.match(textInMarkup(log({ whole })), /Only the end of this log: its last 2 lines\. What came before is not shown\./);
  }
  assert.match(textInMarkup(log({ whole: false, text: 'a' })), /its last line\./);
  // The host may say it in its own words, but not leave it out.
  assert.match(textInMarkup(log({ whole: false, note: 'The whole log is in logs/a.log.' })), /^The whole log is in logs\/a\.log\./);
  for (const note of ['', ' ', null, undefined, false, true]) assert.match(textInMarkup(log({ whole: false, note })), /Only the end of this log/, String(note));
  assert.doesNotMatch(log({ note: 'The whole log is in logs/a.log.' }), /logs\/a/, 'the whole log needs no such words');
  for (const text of [undefined, null, '']) assert.doesNotMatch(log({ text }), /data-copy/);
  // A page shows the last lines first, but copies all.
  const long = Array.from({ length: 4_500 }, (_, i) => `n${i + 1}`).join('\n');
  const html = log({ text: long });
  assert.ok(html.includes(`data-copy="${long}"`));
  assert.match(textInMarkup(html), /Show 2000 earlier linesn2501n2502.*n4500$/);
});

test('Log: every state says so in words', () => {
  const words = (props: Partial<LogProps>) => textInMarkup(log(props));
  assert.equal(words({ text: undefined }), 'Fetching the log…');
  assert.equal(words({ text: null }), 'Log unavailable');
  assert.equal(words({ text: null, reason: 'This run kept no log.', onRetry: () => {} }), 'Log unavailableThis run kept no log.Try again');
  assert.equal(words({ text: undefined, onRetry: () => {} }), 'Fetching the log…', 'nothing to try again yet');
  assert.equal(words({ text: undefined, reason: 'It was moved.', onRetry: () => {} }), 'Log unavailableIt was moved.Try again');
  assert.equal(words({ text: '' }), 'This log is empty.');
  assert.match(words({ text: '', status: 'Running' }), /^RunningNothing written yet\.$/);
  assert.match(words({ status: 'Failed' }), /^Failed/);
  for (const status of ['Success', 'success', { kind: 'done', label: 'Success' } as const]) assert.match(log({ status }), /data-kind="done".*success</i);
  assert.match(log({ label: 'Log of nightly' }), /<section class="dodd-log dodd-focus" aria-label="Log of nightly" tabindex="-1">.*role="group" aria-label="Log of nightly, lines"/s);
  assert.match(words({ status: null }), /^\?Unknown/);
  assert.match(log({ status: 'Running' }), /<div data-part="line" data-now="true"><span data-part="text">b</);
  assert.doesNotMatch(log({ status: 'Failed' }), /data-now/);
  for (const odd of [NaN, {}, 5, true] as never[]) assert.match(words({ text: odd }), /^Log unavailable/);
});

test('Log: how many lines a later reading has lost at its beginning', () => {
  const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `n${from + i}\n`).join('');
  assert.deepEqual([linesGone(lines(1, 30), lines(1, 35)), linesGone(lines(1, 30), lines(6, 35)), linesGone('a\nb\nc', 'b\nc\nd'), linesGone('a\nb', 'a\nbc\n')], [0, 5, 1, 0]);
  assert.deepEqual([linesGone(lines(1, 30), `${lines(6, 35).slice(1)}`), linesGone(lines(1, 30), `\ufffd${lines(6, 35).slice(1)}`)], [5, 5], 'cut in the middle of a line, and of a character');
  assert.equal(linesGone('a\nsame\nsame\nsame\n', 'same\nsame\nsame\nb\n'), 1, 'lines that repeat');
  assert.equal(linesGone(lines(6, 35), lines(1, 40)), -5, 'the host has more of it than before');
  assert.equal(linesGone(lines(1, 30), lines(31, 60)), null, 'nothing in common');
  const long = lines(1, 5_000);
  const start = performance.now();
  assert.equal(linesGone(long, long.slice(long.indexOf('n101\n')) + 'more\n'), 100);
  assert.equal(linesGone('\n'.repeat(5_000), `${'\n'.repeat(4_000)}x\n`), 1_000);
  assert.ok(performance.now() - start < 1_000);
});

test('Log: times and errors are told apart, colours of a terminal go, and nothing is markup', () => {
  const shape = (text: string) => logLines(text).map(({ time, text: rest, error }) => [time, rest, error]);
  assert.deepEqual(shape('14:06:18 ERROR gone\n[14:06:18] Error: x\n2026-12-22T03:00:01.481Z ok\n2026-12-22 03:00:01,481 TypeError: x\n14:06 no time'), [
    ['14:06:18 ', 'ERROR gone', true], ['[14:06:18] ', 'Error: x', true], ['2026-12-22T03:00:01.481Z ', 'ok', false], ['2026-12-22 03:00:01,481 ', 'TypeError: x', true], ['', '14:06 no time', false]]);
  for (const calm of ['0 errors', 'ERRORS: none', 'No error: fine', 'errored', 'Checking Error: handling']) assert.equal(logLines(calm)[0].error, false, calm);
  assert.deepEqual(shape('\u001b[1;31mred\u001b[0m\u001b]0;title\u0007!\r\n\ra\tb\u200b\n\n'), [['', 'red!', false], ['', '', false], ['', 'a\tb[U+200B]', false], ['', '', false]]);
  assert.match(log({ text: '<img src=x onerror=1>' }), /<span data-part="text">&lt;img src=x onerror=1&gt;</);
});

console.log(`compare: ${passed} passed`);
