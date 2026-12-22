// Self-test of the rows and lists: one Row for every kind, what a slot holds, and what missing or broken data says.
import assert from 'node:assert/strict';
import { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { rowExamples } from './examples/rows.tsx';
import { NOW, ZONE } from './examples/status.tsx';
import {
  AgendaRow, Checkbox, Disclosure, disclosureHtml, DISCLOSURE_VARIANTS, GroupHeader, groupHeaderHtml, MissionRow, ProjectRow, progressHtml, RoadmapRow, RoadmapStepRow, Row, RowFact, RowList, rowListHtml, ROW_LAYOUTS, statusOf, Switch, TaskRow,
  type GroupHeaderOptions, type RowLayout, type RowOptions,
} from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, 'soon', 5, -1, 1.5] as never[];
const at = { now: NOW, timeZone: ZONE };
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]*>/g, '|').replace(/\|+/g, '|').replace(/^\||\|$/g, '');
const row = (options: Partial<RowOptions> = {}) => /<li.*<\/li>/.exec(rowListHtml({ label: 'Tasks', rows: [{ title: 'Retry payouts', href: '#1', ...options }] }))![0];
const parts = (html: string) => [...html.matchAll(/data-part="(lead|key|main|title|note|read-only|progress|meta|cell|status|fault|actions)"/g)].map((m) => m[1]).join(' ');

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of rowExamples) {
    const html = render(e.node);
    if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
  }
  assert.deepEqual([...new Set(rowExamples.filter((e) => e.html).map((e) => e.component))], ['Row', 'Disclosure', 'Group header']);
  const names = rowExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

test('Row: slots in one order, the ones left out are not drawn, and an empty column is kept', () => {
  assert.equal(parts(row()), 'main title');
  const all = { lead: 'x', recordKey: 'A-1', note: 'x', readOnly: true, progress: { label: 'x', total: 1 }, meta: ['x', null, 'y'], status: 'Done', actions: 'x' };
  assert.equal(parts(row(all)), 'lead key main title read-only note progress meta cell cell cell status actions');
  assert.match(row({ meta: [null] }), /<span data-part="cell"><\/span>/);
  for (const blank of [null, false as never, ' ']) assert.equal(parts(row({ lead: blank, actions: blank })), 'main title', 'an empty slot');
  assert.equal(parts(render(createElement(Row, { title: 'T', lead: false, actions: false }))), 'main title');
  assert.ok(row({ actions: 'P1' }).includes('data-part="actions">') && render(createElement(Row, { title: 'T', actions: createElement('b') })).includes('data-part="actions" data-own="">'));
  assert.throws(() => row({ meta: Array(9).fill('x') }), /at most 8 metadata entries, not 9/);
});

test('Row: the link holds the title alone, and nothing else is inside it', () => {
  const link = (html: string) => /<a data-part="title".*?<\/a>/.exec(html)?.[0];
  assert.equal(link(row({ recordKey: 'A-1', status: 'Done' })), '<a data-part="title" class="dodd-focus" href="#1"><span data-part="name" dir="auto">Retry payouts</span></a>');
  for (const e of rowExamples) for (const [, inside] of render(e.node).matchAll(/<a [^>]*>(.*?)<\/a>/g)) assert.ok(!/<(?:a|button|input|label)\b/.test(inside), e.name);
  for (const href of [undefined, null, '', 'javascript:x', 5 as never]) assert.ok(!row({ href }).includes('<a') && !row({ href }).includes('data-link'), String(href));
});

test('Row: missing, blank and odd data', () => {
  assert.equal(words(row({ title: ' ', recordKey: null, status: null })), '–|Untitled|?|Unknown');
  assert.equal(words(row({ status: 'Marinating' })), 'Retry payouts|Marinating');
  assert.equal(words(row({ recordKey: 'A-1', meta: ['Me'], progress: { label: 'x', total: 2 }, status: 'Done', actions: 'x', fault: "File can't be read" })), 'A-1|Retry payouts|File can&#x27;t be read|x', 'a fault takes the place of what can not be known');
  for (const odd of ODD) assert.ok(row({ title: odd, recordKey: odd, note: 'x', fault: odd, href: odd, status: typeof odd === 'object' && odd ? null : odd }));
  assert.throws(() => row({ status: { kind: 'purple' as never } }), /unknown status: purple/);
});

test('Row: selected is said, and the props of the host reach the link', () => {
  assert.match(row({ selected: true }), /data-selected="".*<a [^>]*aria-current="true"/);
  assert.match(row({ selected: true, href: null }), /<span data-part="title" aria-current="true">/);
  const Link = (props: ComponentProps<'a'>) => createElement('a', { ...props, 'data-router': '' } as never);
  const html = render(createElement(Row, { title: 'T', href: '#t', as: Link, progress: { label: 'x', total: 1, href: '#p' }, linkProps: { id: 'go', className: 'mine' } }));
  assert.match(html, /<a data-part="title" class="dodd-focus mine" href="#t" id="go" data-router="">/);
  assert.equal(html.match(/data-router/g)?.length, 2);
});

test('Row list: widths for its columns, from a preset or its own', () => {
  const list = (layout?: unknown) => /<ul[^>]*>/.exec(rowListHtml({ label: ' ', layout: layout as RowLayout, rows: [] }))![0];
  assert.equal(list(), '<ul class="dodd-rows" role="list" aria-label="Records">');
  assert.match(list({ lead: 10, key: 20, progress: 30, figure: 35, status: 40, cells: [50, { width: 60, end: true }], statusFirst: true }), /data-status-first="" style="--key-width:20px;--_lead:10px;--_progress:30px;--progress-figure-width:35px;--_status:40px;--_c1:50px;--_c2:60px;--_j2:end"/);
  assert.match(list({ wide: true, progressUnder: true }), /data-wide="" data-progress-under=""/);
  for (const name of Object.keys(ROW_LAYOUTS)) assert.match(list(name), /style="--key-width/);
  for (const bad of ['constructor', 'grid']) assert.throws(() => list(bad), /unknown row layout/);
  for (const bad of [NaN, -1, '5px;color:red']) assert.throws(() => list({ key: bad }), /a row column needs a width/);
});

/** How many cells a preset's rows have; it must be the number of columns of its layout. */
const cells = (node: ReactElement) => render(node).match(/data-part="cell"/g)?.length;
const none = { count: 0 };

test('Presets: they fill the slots of Row, always with the same columns', () => {
  const base = { title: 'T', href: '#t', recordKey: 'A-1', ...at };
  const counts = { open: { count: 9, href: '#o' }, overdue: { count: 1, href: '#l' }, dueToday: none, decisions: { count: 1, href: '#d' } };
  assert.equal(words(render(createElement(TaskRow, { ...base, owner: 'me', due: '2026-12-19', priority: 'P1', status: 'Doing' }))), 'A-1|T|Me|3 days overdue|P1|Doing');
  assert.equal(words(render(createElement(AgendaRow, { ...base, date: '2026-12-23', owner: 'agent', status: 'Running' }))), 'Tomorrow|A-1|T|Agent|Running');
  assert.equal(words(render(createElement(ProjectRow, { ...base, ...counts, description: 'About', lastActivity: '2026-12-21', status: 'On track' }))), 'A-1|T|About|9 open|1 overdue|0 due today|1 decision|yesterday|On track');
  assert.equal(words(render(createElement(MissionRow, { ...base, progress: { total: 8, done: 5 }, session: { startedAt: '2026-12-22T09:53:00Z' }, waiting: { count: 2 }, status: 'Active' }))), 'A-1|T|5 of 8|Checkpoints: 5 of 8 done, 3 to do|Agent working now · 12 min|2 waiting|Active');
  assert.equal(words(render(createElement(RoadmapRow, { ...base, progress: { total: 8, done: 5, running: 1 }, streams: 1, warning: 'Drifting: 3 steps late', lastActivity: '2026-12-21', status: 'Complete' }))), 'A-1|T|5 of 8|Steps: 5 of 8 done, 1 running, 2 to do|1 stream|Drifting: 3 steps late|yesterday|Complete');
  assert.equal(words(render(createElement(RoadmapStepRow, { title: 'T', recordKey: 'A-1', pullRequest: { label: 'PR #412 open', href: 'https://example.com/412' }, warning: '3 days late', decideHref: '#d', status: 'Late' }))), 'A-1|T|PR #412 open|3 days late|Decide in Review|Late');
  const bare = { title: 'T', ...at };
  const unknown = { count: null };
  assert.deepEqual(
    [cells(createElement(TaskRow, { ...bare, owner: null })), cells(createElement(AgendaRow, { ...bare, date: null })), cells(createElement(ProjectRow, { ...bare, open: unknown, overdue: unknown, dueToday: unknown, decisions: unknown })), cells(createElement(MissionRow, { ...bare, progress: { total: null } })), cells(createElement(RoadmapRow, { ...bare, progress: { total: null }, streams: null })), cells(createElement(RoadmapStepRow, { title: 'T' }))],
    [ROW_LAYOUTS.task, ROW_LAYOUTS.agenda, ROW_LAYOUTS.project, ROW_LAYOUTS.mission, ROW_LAYOUTS.roadmap, ROW_LAYOUTS.step].map((l) => l.cells.length),
  );
  assert.deepEqual(['Doing', 'Dropped', 'On track', 'Quiet', 'Complete', 'Draft'].map((word) => statusOf(word).kind), ['running', 'skipped', 'healthy', 'off', 'done', 'todo']);
});

test('Presets: a count links to its list, a zero does not, and an unknown one is never 0', () => {
  const project = (open: unknown) => render(createElement(ProjectRow, { title: 'T', ...at, open: { count: open as number, href: '#open' }, overdue: none, dueToday: none, decisions: none }));
  assert.match(project(9), /<a data-part="fact" data-tone="normal" class="dodd-focus" href="#open">9 open<\/a>/);
  assert.ok(!project(0).includes('<a'));
  for (const odd of [null, undefined, NaN, -1, 1.5, '3']) assert.match(project(odd), />– open</, String(odd));
  assert.equal(render(createElement(RowFact, { text: ' ' })), '');
  assert.ok(!render(createElement(RowFact, { text: 'x', href: 'javascript:x' })).includes('<a'));
  const waiting = (n: unknown) => words(render(createElement(MissionRow, { title: 'T', ...at, progress: { total: 1 }, waiting: { count: n as number } })));
  assert.ok([null, -1, 1.5].every((n) => waiting(n).endsWith('– waiting')) && !waiting(0).includes('waiting'));
});

test('Roadmap and step: what is missing is said or left out, never drawn as 0 or as an empty link', () => {
  const roadmap = (options: object) => words(render(createElement(RoadmapRow, { title: 'T', ...at, progress: { total: null }, streams: null, ...options })));
  assert.equal(roadmap({ warning: ' ' }), 'T|–|Steps: progress unavailable|– streams');
  for (const odd of [undefined, NaN, -1, 1.5, '3']) assert.match(roadmap({ streams: odd }), /– streams/, String(odd));
  assert.match(roadmap({ streams: 0 }), /0 streams/);
  const step = (options: object) => render(createElement(RoadmapStepRow, { title: 'T', ...options }));
  assert.match(step({ pullRequest: { label: 'PR #1', href: 'https://example.com/1' } }), /<a data-part="fact"[^>]* href="https:\/\/example.com\/1" target="_blank" rel="noopener noreferrer">PR #1<svg [^>]*aria-label=", opens in a new tab"/);
  assert.equal(words(step({ pullRequest: { label: ' ', href: '#x' }, warning: '', decideHref: '' })), 'T');
  for (const href of [undefined, null, 'javascript:x']) assert.ok(!step({ pullRequest: { label: 'PR merged', href } }).includes('<a'), String(href));
});

test('Times in a row are text, so that a row has no tab stop beside its links and controls', () => {
  for (const e of rowExamples.filter((x) => x.component === 'Row preset')) assert.ok(!/<button/.test(render(e.node)), e.name);
});

test('Disclosure: a details element, its parts, a heading, and text that is missing', () => {
  const fold = (options: object = {}) => disclosureHtml({ label: 'Details', content: '<p>x</p>', ...options });
  assert.match(fold(), /^<details class="dodd-disclosure" data-variant="box"><summary class="dodd-focus" data-part="header">.*<div data-part="content"><p>x<\/p><\/div><\/details>$/);
  assert.match(fold({ open: true }), /^<details [^>]*open="">/);
  assert.match(fold({ level: 3, mono: true }), /<h3 data-part="label" data-mono=""><span dir="auto">Details<\/span><\/h3>/);
  assert.equal(words(fold({ label: ' ', count: null, detail: 'r4' })), 'Details| · –|r4|x');
  for (const odd of ODD) assert.ok(fold({ label: odd, count: odd, detail: typeof odd === 'object' && odd ? null : odd }));
  for (const variant of DISCLOSURE_VARIANTS) assert.ok(fold({ variant }).includes(`data-variant="${variant}"`));
  assert.throws(() => fold({ variant: 'card' }), /unknown disclosure variant: card/);
  assert.throws(() => fold({ level: 7 }), /unknown heading level: 7/);
  assert.match(render(createElement(Disclosure, { label: 'x', open: true, detail: createElement('b', null, 'node') })), /<details [^>]*open="".*<span data-part="detail"><b>node<\/b><\/span>/);
});

test('Group header: open while work is left, and what stands at its end', () => {
  const group = (options: Partial<GroupHeaderOptions> = {}) => groupHeaderHtml({ label: 'ATLAS', content: '', ...options });
  const opens = (options: Partial<GroupHeaderOptions>) => group(options).includes('open=""');
  assert.deepEqual([{}, { progress: { total: 8, done: 7 } }, { progress: { total: 8, done: 8 } }, { progress: { total: null, done: null } }, { progress: { total: 0, done: 0 } }].map(opens), [true, true, false, true, false]);
  assert.ok(render(createElement(GroupHeader, { label: 'x', defaultOpen: true, progress: { total: 1, done: 1 } })).includes('open=""'));
  assert.equal(words(group({ count: 9, progress: { total: 13, done: 4 }, note: 'read' })), 'ATLAS| · 9|4 of 13|Progress: 4 of 13 done, 9 to do');
  assert.match(group({ note: 'read in part', warns: true }), /<span data-part="detail"><span data-tone="attention">read in part<\/span><\/span>/);
  assert.match(group({ nested: true }), /data-variant="section"/);
  assert.match(progressHtml({ label: 'x', total: 8, done: 5, figure: 'of' }), /data-part="figure" aria-hidden="true">5 of 8</);
});

test('Checkbox and Switch are drawn as before', () => {
  assert.match(render(createElement(Checkbox, { label: 'Pick' })), /^<label class="dodd-choice">/);
  assert.match(render(createElement(Switch, { label: 'On' })), /^<span class="dodd-switch" data-state="idle">/);
  assert.match(render(createElement(RowList, { label: 'x', children: null })), /^<ul class="dodd-rows"/);
});

console.log(`${passed} tests passed`);
