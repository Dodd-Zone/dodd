// Self-test of the Board: its columns and cards as they are drawn. What the keys and the pointer do is apps/control-plane/e2e/specs/34-ui-board.spec.mjs.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { boardExamples } from './examples/boards.tsx';
import { Board, type BoardProps } from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const board = (options: Partial<BoardProps> = {}) =>
  render(createElement(Board, {
    label: 'Tasks by status', columns: [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done', note: 'last 14 days', empty: 'Nothing finished' }],
    cards: [{ id: 'a', column: 'todo', recordKey: 'NOVA-1', title: 'One', href: '#a' }], ...options,
  }));

test('examples: each is drawn, and no name is used twice', () => {
  for (const e of boardExamples) assert.match(render(e.node), /class="dodd-board"/);
  assert.equal(new Set(boardExamples.map((e) => e.name)).size, boardExamples.length);
});

test('Board: every column is there with its count, also an empty one, and a card of an unknown column is not', () => {
  const html = board({ cards: [{ id: 'a', column: 'todo', recordKey: 'NOVA-1', title: 'One', href: '#a' }, { id: 'b', column: 'gone', title: 'Two', href: '#b' }] });
  assert.deepEqual([...html.matchAll(/<h2 [^>]*>([^<]*)<\/h2>.*?data-part="count">(\d+)</g)].map((m) => [m[1], m[2]]), [['To do', '1'], ['Done', '0']]);
  assert.match(html, /last 14 days.*<p data-part="empty">Nothing finished<\/p>/);
  assert.ok(!html.includes('Two'));
  assert.ok(board({ cards: [], headingLevel: 3 }).includes('<p data-part="empty">Nothing here</p>'));
});

test('Board: only a card that can move has a handle, and one that can’t says why', () => {
  const fixed = [{ id: 'a', column: 'todo', recordKey: 'NOVA-1', title: 'One', href: '#a', fixed: 'Read-only' }];
  const moves = (html: string) => [/aria-label="Move NOVA-1" aria-describedby="([^"]+)" aria-pressed="false"/.test(html), html.includes('data-movable'), html.includes('aria-label="Read-only"')];
  assert.deepEqual([moves(board({ onMove: () => {} })), moves(board()), moves(board({ onMove: () => {}, cards: fixed }))], [[true, true, false], [false, false, false], [false, false, true]]);
  assert.ok(board({ onMove: () => {}, cards: [{ id: 'a', column: 'todo', title: 'One', href: '#a' }] }).includes('aria-label="Move One"'));
});

test('Board: missing words from data never leave a card or a column without a name', () => {
  const html = board({ label: ' ', columns: [{ id: 'todo', label: '' }], cards: [{ id: 'a', column: 'todo', title: '', href: '#a', recordKey: null }] });
  assert.match(html, /aria-label="Board".*>Untitled<\/h2>.*>–<.*>Untitled<\/a>/);
});

console.log(`${passed} tests passed`);
