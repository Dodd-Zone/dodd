// Self-test of what stands around the rows: the toolbar, Show more, Empty state and the loading skeleton.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { listExamples } from './examples/lists.tsx';
import {
  Button, EmptyState, emptyStateHtml, RegisterToolbar, ROW_LAYOUTS, ShowMore, showMoreHtml, SHOW_MORE_STATES, skeletonHtml,
  type RegisterToolbarProps, type RowPreset, type SkeletonOptions,
} from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, 'soon', -1, 1.5] as never[];

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of listExamples) {
    const html = render(e.node);
    if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
  }
  assert.deepEqual([...new Set(listExamples.filter((e) => e.html).map((e) => e.component))], ['Show more', 'Empty state', 'Loading skeleton']);
  const names = listExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

const bar = (options: Partial<RegisterToolbarProps> = {}) => render(createElement(RegisterToolbar, { label: 'Filter tasks', ...options }));
const filters = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), control: `filter ${i}` }));

test('Toolbar: at most four filters, or three and an order, and only the parts that are given', () => {
  assert.throws(() => bar({ filters: filters(5) }), /at most 4 filters, the order counted as one, not 5/);
  assert.throws(() => bar({ filters: filters(4), sort: 's' }), /not 5/);
  assert.match(bar({ filters: filters(4) }) + bar({ filters: filters(3), sort: 's' }), /filter 3.*filter 2/);
  assert.match(bar(), /^<div role="group" aria-label="Filter tasks" class="dodd-toolbar" data-variant="flat"><div data-part="tools"><div data-part="end"><\/div><\/div><span data-part="live" role="status"><\/span><\/div>$/);
  assert.match(bar({ filters: filters(3) }), /aria-expanded="false" aria-controls="([^"]+)".*>Filters<.*<div id="\1" data-part="filters">/);
  assert.match(bar({ sort: 's', active: 2 }), />Filters · 2</);
  for (const none of [0, ...ODD]) assert.match(bar({ sort: 's', active: none }), />Filters</);
  assert.ok(!bar({ filters: filters(1) }).includes('>Clear<') && bar({ onClear: () => {} }).includes('>Clear<'));
  assert.ok(!bar().includes('>Select<') && bar({ onSelect: () => {} }).includes('>Select<'));
  assert.match(bar({ view: 'VIEW', action: 'ACT', more: 'MORE', shown: 1, total: 2 }), /1 of 2<\/span>VIEWACTMORE<\/div>/);
});

test('Toolbar: the count, also when a number is missing, is seen and announced', () => {
  const said = (options: Partial<RegisterToolbarProps>) => { const html = bar(options); return [/data-part="count"[^>]*>([^<]*)/.exec(html)?.[1], /role="status">([^<]*)/.exec(html)?.[1]]; };
  assert.deepEqual(said({ shown: 24, total: 61 }), ['24 of 61', '24 of 61 shown']);
  assert.deepEqual(said({ shown: 0, total: 61 }), ['0 of 61', '0 of 61 shown']);
  assert.deepEqual(said({ shown: 24 }), ['24', '24 shown']);
  assert.deepEqual(said({ shown: 24, total: null }), ['24 of –', '24 of – shown']);
  assert.deepEqual(said({ shown: null, total: 61 }), ['–', 'Count unavailable']);
  assert.deepEqual(said({ total: 61 }), [undefined, '']);
  assert.deepEqual(said({ shown: 24, total: 61, atLeast: true }), ['24 of 61+', '24 of at least 61 shown']);
  assert.deepEqual(said({ shown: 24, atLeast: true }), ['24+', 'at least 24 shown']);
  assert.deepEqual(said({ shown: 24, total: null, atLeast: true }), ['24 of –', '24 of – shown']);
  for (const odd of ODD.filter((o) => o !== undefined)) assert.equal(said({ shown: odd, total: 3 })[0], '–', String(odd));
});

test('Toolbar: choosing several takes the place of the tools, which stay in the page', () => {
  const html = bar({ search: 'SEARCH', shown: 3, selection: { count: 2, children: 'REJECT', onCancel: () => {} } });
  assert.match(html, /<div data-part="tools" hidden="">.*SEARCH.*<div role="group" aria-label="Selection" tabindex="-1"[^>]*data-part="selection"><span[^>]*>2 selected<\/span>REJECT<.*>Cancel</);
  assert.match(html, /role="status">2 selected<\/span><\/div>$/);
});

test('Show more: its words, its states, and a button that is the package button', () => {
  assert.ok(showMoreHtml({ count: 50 }).includes('>Show 50 more<'));
  for (const odd of [0, ...ODD]) assert.ok(showMoreHtml({ count: odd }).includes('>Show more<'), String(odd));
  for (const state of SHOW_MORE_STATES) assert.equal(showMoreHtml({ state }).includes('<button'), state !== 'end', state);
  assert.match(showMoreHtml({ state: 'loading' }), /aria-busy="true" aria-disabled="true".*Loading…/);
  assert.match(showMoreHtml({ state: 'end' }), /role="status" tabindex="-1">That&#x27;s everything</);
  assert.throws(() => showMoreHtml({ state: 'done' as never }), /unknown state of Show more: done/);
  assert.equal(render(createElement(ShowMore, { count: 5, className: 'x', onMore: () => {} })), showMoreHtml({ count: 5, className: 'x' }));
});

test('Empty state: one sentence, and an action only when there is one', () => {
  assert.equal(emptyStateHtml({ text: 'No tasks yet', className: 'x' }), '<div class="dodd-empty x"><p data-part="text" dir="auto">No tasks yet</p></div>');
  for (const odd of [...ODD, ' ']) assert.ok(emptyStateHtml({ text: odd, action: ' ' }).endsWith('</p></div>'));
  assert.ok(emptyStateHtml({ text: null }).includes('>Nothing to show<'));
  for (const none of [null, undefined, false, '']) assert.ok(!render(createElement(EmptyState, { text: 'x', action: none })).includes('data-part="action"'));
  assert.ok(render(createElement(EmptyState, { text: 'x', action: createElement(Button, { children: 'Go' } as never) })).includes('<div data-part="action"><span class="dodd-button"'));
});

test('Loading skeleton: the slots of the layout it stands for, a safe number of rows, and one sentence for assistive technology', () => {
  const html = (options: Partial<SkeletonOptions> = {}) => skeletonHtml({ label: 'Loading tasks', ...options });
  const slots = (layout: RowPreset) => [...new Set([...html({ layout, rows: 1 }).matchAll(/data-part="(lead|key|main|progress|meta|status)"/g)].map((m) => m[1]))].join(' ');
  assert.deepEqual((['task', 'agenda', 'project', 'mission'] as const).map(slots), ['key main meta status', 'lead key main meta status', 'key main meta status', 'key main progress meta status']);
  for (const name of Object.keys(ROW_LAYOUTS) as RowPreset[]) assert.equal(html({ layout: name, rows: 1 }).match(/data-part="cell"/g)?.length, ROW_LAYOUTS[name].cells.length);
  // On a card: a tag and links make their line higher, and what most records don't have is not drawn.
  const holds = (layout: RowPreset) => [...html({ layout, rows: 1 }).matchAll(/data-part="cell"(?: data-holds="(\w+)")?/g)].map((m) => m[1] ?? 'text').join(' ');
  assert.deepEqual((['task', 'agenda', 'project', 'mission'] as const).map(holds), ['text text tag', 'text', 'link link link link text', 'nothing text nothing']);
  const many = (rows: unknown) => html({ rows: rows as number }).match(/<li/g)?.length;
  assert.deepEqual([undefined, 1, 0, -5, 900, 1.5, NaN, '3'].map(many), [4, 1, 1, 1, 20, 4, 4, 4]);
  assert.match(html(), /^<div class="dodd-skeleton" role="status"><span data-part="name">Loading tasks<\/span><div aria-hidden="true"><ul/);
  assert.ok(html({ label: ' ' }).includes('>Loading</span>') && html({ note: true }).includes('data-part="note"'));
  assert.throws(() => html({ layout: 'grid' as never }), /unknown row layout/);
});

console.log(`${passed} tests passed`);
