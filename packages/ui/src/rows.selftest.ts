// Self-test of the rows and lists: one Row for every kind, what a slot holds, and what missing or broken data says.
import assert from 'node:assert/strict';
import { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { rowExamples } from './examples/rows.tsx';
import { NOW, ZONE } from './examples/status.tsx';
import {
  AgendaRow, Checkbox, Disclosure, disclosureHtml, DISCLOSURE_VARIANTS, GroupHeader, groupHeaderHtml, iconSvg, MissionRow, ProjectRow, progressHtml, RoadmapRow, Row, RowFact, RowList, rowListHtml, ROW_LAYOUTS, statusOf, Switch, TaskRow, Time, timeHtml,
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
    const html = render(e.node).replace(/<span class="dodd-tip"[^>]*data-row-tip="text">[^<]*<\/span>/g, ''); // only React has a script to show it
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
  assert.equal(words(render(createElement(TaskRow, { ...base, owner: 'me', due: '2026-12-19', priority: 'P1', status: 'Doing' }))), 'A-1|T|Me|3 days overdue|19 Dec 2026|P1|Doing');
  assert.equal(words(render(createElement(AgendaRow, { ...base, date: '2026-12-23', owner: 'agent', status: 'Running' }))), 'Tomorrow|23 Dec 2026|A-1|T|Agent|Running');
  assert.equal(words(render(createElement(ProjectRow, { ...base, ...counts, description: 'About', lastActivity: '2026-12-21', status: 'On track' }))), 'A-1|T|About|9 open|1 overdue|0 due today|1 decision|yesterday|21 Dec 2026|On track');
  assert.equal(words(render(createElement(MissionRow, { ...base, progress: { total: 8, done: 5 }, session: { startedAt: '2026-12-22T09:53:00Z' }, waiting: { count: 2 }, status: 'Active' }))), 'A-1|T|5 of 8|Checkpoints: 5 of 8 done, 3 to do|5 done · 3 to do|Agent working now · 12 min|2 waiting|Active');
  assert.equal(words(render(createElement(RoadmapRow, { ...base, progress: { total: 8, done: 5, running: 1 }, streams: 1, warning: 'Drifting: 3 steps', lastActivity: '2026-12-21', status: 'Complete' }))), 'A-1|T|5 of 8|Steps: 5 of 8 done, 1 running, 2 to do|5 done · 1 running · 2 to do|1 stream|Drifting: 3 steps|yesterday|21 Dec 2026|Complete');
  assert.equal(words(render(createElement(MissionRow, { ...base, progress: { total: 0 }, status: 'Active' }))), 'A-1|T|Active', 'no checkpoints: no bar');
  const bare = { title: 'T', ...at };
  const unknown = { count: null };
  assert.deepEqual(
    [cells(createElement(TaskRow, { ...bare, owner: null })), cells(createElement(AgendaRow, { ...bare, date: null })), cells(createElement(ProjectRow, { ...bare, open: unknown, overdue: unknown, dueToday: unknown, decisions: unknown })), cells(createElement(MissionRow, { ...bare, progress: { total: null } })), cells(createElement(RoadmapRow, { ...bare, progress: { total: null }, streams: null }))],
    [ROW_LAYOUTS.task, ROW_LAYOUTS.agenda, ROW_LAYOUTS.project, ROW_LAYOUTS.mission, ROW_LAYOUTS.roadmap].map((l) => l.cells.length),
  );
  assert.deepEqual(['Doing', 'Dropped', 'On track', 'Quiet', 'Active', 'Complete', 'Draft'].map((word) => statusOf(word).kind), ['running', 'skipped', 'healthy', 'off', 'active', 'done', 'todo']);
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

test('Presets: a count that may be too low says so and why, and a zero of that kind is unknown', () => {
  const partial = "Questions can't be read";
  const mission = (waiting: object) => render(createElement(MissionRow, { title: 'T', ...at, progress: { total: 0 }, waiting: { count: 2, partial, ...waiting } }));
  assert.equal(words(mission({})), `T|2+ waiting| (At least 2: ${partial})|At least 2: ${partial}`.replaceAll("'", '&#x27;'));
  assert.match(mission({ href: '#w' }), /<a data-part="fact" data-tone="attention" class="dodd-focus" href="#w">2\+ waiting<span data-part="why">/, 'also in the name of a link');
  assert.ok(!mission({ count: 0 }).includes('waiting'), 'the list says it once for all of its rows');
  assert.ok(!mission({ partial: ' ' }).includes('+'));
  const project = (open: object) => words(render(createElement(ProjectRow, { title: 'T', ...at, open: { partial: 'why', ...open } as never, overdue: none, dueToday: none, decisions: none }))).split('|0 overdue')[0];
  assert.deepEqual([project({ count: 4 }), project({ count: 0 }), project({ count: null })], ['T|4+ open| (At least 4: why)|At least 4: why', 'T|– open| (why)|why', 'T|– open| (why)|why']);
});

test('Roadmap: what is missing is said or left out, never drawn as 0', () => {
  const roadmap = (options: object) => words(render(createElement(RoadmapRow, { title: 'T', ...at, progress: { total: null }, streams: null, ...options })));
  assert.equal(roadmap({ warning: ' ' }), 'T|–|Steps: progress unavailable|Progress unavailable|– streams');
  for (const odd of [undefined, NaN, -1, 1.5, '3']) assert.match(roadmap({ streams: odd }), /– streams/, String(odd));
  assert.match(roadmap({ streams: 0 }), /0 streams/);
  assert.match(render(createElement(RowFact, { text: 'Drifting', tone: 'warning' })), new RegExp(`^<span data-part="fact" data-tone="warning"><svg .*</svg>Drifting</span>$`));
  assert.ok(render(createElement(RowFact, { text: 'Drifting', tone: 'warning', href: '#d' })).includes(iconSvg('alert-triangle')) && !render(createElement(RowFact, { text: 'x', tone: 'attention' })).includes('<svg'), 'the triangle marks a warning only');
});

test('Times in a row are text, so that a row has no tab stop beside its links and controls', () => {
  for (const e of rowExamples.filter((x) => x.component === 'Row preset')) assert.ok(!/<button/.test(render(e.node)), e.name);
});

test('Row tips: the counts of the bar and the exact time in the zone given; the plain form has neither', () => {
  const tips = (html: string) => [...html.matchAll(/data-part="tip"[^>]*>([^<]*)</g)].map((m) => m[1]);
  const bar = (progress: object) => tips(render(createElement(Row, { title: 'T', progress: { label: 'Steps', total: 332, ...progress } })))[0];
  assert.equal(bar({ done: 70, running: 12, waiting: 3 }), '70 done · 12 running · 3 waiting · 247 to do');
  assert.equal(bar({ done: 1, blocked: 2, total: 3 }), '1 done · 2 blocked', 'a state without any is left out, as in the bar');
  assert.equal(bar({ total: 0 }), '0 to do');
  for (const bad of [{ total: null }, { done: 333 }, { done: 1.5 }]) assert.equal(bar(bad), 'Progress unavailable', JSON.stringify(bad));
  assert.deepEqual(tips(render(createElement(Row, { title: 'T', fault: 'x', progress: { label: 'x', total: 1 } }))), []);
  assert.deepEqual(tips(row({ progress: { label: 'x', total: 1 } })), []);
  const value = '2026-12-22T09:53:00Z';
  const inZone = (timeZone: string) => render(createElement(Time, { value, now: NOW, timeZone, exact: 'row' }));
  assert.deepEqual([tips(inZone('Asia/Yerevan')), tips(inZone('America/Lima'))], [['22 Dec 2026, 13:53'], ['22 Dec 2026, 04:53']]);
  assert.ok(!inZone(ZONE).includes('<button'));
  assert.equal(timeHtml({ value, ...at, exact: 'row' }), timeHtml({ value, ...at, exact: false }));
  // Outside the current year the words of a date are the exact date already.
  for (const exact of ['row', false] as const) assert.deepEqual(tips(render(createElement(Time, { value: '2025-12-24', ...at, format: 'date', exact }))), []);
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
  assert.match(group({ urgent: true, count: 2 }), /^<details [^>]*data-urgent="".*<span class="dodd-count-badge">2<\/span>/);
  assert.deepEqual([0, null].map((count) => words(group({ urgent: true, count }))), ['ATLAS', 'ATLAS| · –'], 'nothing that needs the owner is no badge, and an unknown number stays one');
  assert.match(progressHtml({ label: 'x', total: 8, done: 5, figure: 'of' }), /data-part="figure" aria-hidden="true">5 of 8</);
});

test('Checkbox and Switch are drawn as before', () => {
  assert.match(render(createElement(Checkbox, { label: 'Pick' })), /^<label class="dodd-choice">/);
  assert.match(render(createElement(Switch, { label: 'On' })), /^<span class="dodd-switch" data-state="idle">/);
  assert.match(render(createElement(RowList, { label: 'x', children: null })), /^<ul class="dodd-rows"/);
});

console.log(`${passed} tests passed`);
