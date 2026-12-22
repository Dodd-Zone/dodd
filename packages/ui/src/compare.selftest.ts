// Self-test of Compare files: which lines count as changed, and what each state says.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { linesOf, MOST_CHANGES, sideBySide, stretches } from './compare-files/diff.ts';
import { compareExamples, STATES } from './examples/compare.tsx';
import { CompareFiles, diffLines, type ComparedFile, type CompareFilesProps } from './index.ts';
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
  assert.equal(diffLines('a\r\nb\r\n', 'a\nb').lines.every((l) => l.kind === 'same'), true, 'the ends of lines are no change');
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
  assert.match(by('knowledge/line-ends.md'), /\+0−0.*No line differs, only the ends of lines or an empty line at the end\./);
  assert.match(by('knowledge/moved/same.md'), /renamed\+0−0.*The text of this file is the same\./);
  assert.match(by('knowledge/empty.md'), /added\+0.*This file is empty\.$/);
  assert.match(textInMarkup(one({ stale: 'Newer in NOVA.' })), /Newer in NOVA\./);
  assert.match(textInMarkup(compare({ files: [] })), /No files changed.*There is nothing to compare\.$/);
  for (const files of [null, undefined]) assert.match(textInMarkup(compare({ files })), /Changed files.*could not be read\.$/);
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

console.log(`compare: ${passed} passed`);
