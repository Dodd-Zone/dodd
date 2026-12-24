// Self-test of Select, Multi-select and Combobox: names and values, what a form posts, and values and options that are blank or odd.
import assert from 'node:assert/strict';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { selectExamples } from './examples/selects.tsx';
import { sheetExamples } from './examples/sheets.tsx';
import { Combobox, Field, MultiSelect, Select, Sheet } from './index.ts';
import { matching, namesOf, valuesOf, type ListOption } from './select/options.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const TRIGGER = /<(button|input)[^>]*data-part="control"[^>]*>/;
const attr = (html: string, tag: RegExp, name: string): string | undefined => new RegExp(` ${name}="([^"]*)"`).exec(tag.exec(html)?.[0] ?? '')?.[1];
/** The words of the button: all that is seen, and what is spoken as its value. */
const words = (html: string) => {
  const line = /<span data-part="line">(.*?)<\/span><svg/.exec(html)?.[1] ?? '';
  const text = (s: string) => s.split(/<[^>]*>/).join('');
  return { seen: text(line.replace(/<span data-part="spoken">.*?<\/span>/, '')), value: text(line.replace(/<span[^>]*aria-hidden="true"[^>]*>.*?<\/span>/g, '')) };
};
const posts = (html: string) => Array.from(html.matchAll(/<option[^>]*value="([^"]*)"[^>]*>/g), (m) => [m[1], m[0].includes('selected')]);

const STATUS: ListOption[] = [{ value: '', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }];
const PROJECTS: ListOption[] = [{ value: 'a', recordKey: 'ATLAS', label: 'Payments' }, { value: 'n', recordKey: 'NOVA', label: 'Billing', hint: 'atlas' }];

test('examples: each renders without a report of React, and no name is used twice', () => {
  const said: unknown[][] = [];
  const { error } = console;
  console.error = (...args) => { said.push(args); };
  try { for (const e of [...selectExamples, ...sheetExamples]) render(e.node); } finally { console.error = error; }
  assert.deepEqual(said, []);
  const names = selectExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

test('Select: the name stands before the value and is spoken once', () => {
  const html = render(h(Select, { label: 'Status', options: STATUS, value: 'open' }));
  assert.deepEqual([words(html), attr(html, TRIGGER, 'aria-label'), attr(html, TRIGGER, 'role')], [{ seen: 'Status: Open', value: 'Open' }, 'Status', 'combobox']);
  assert.equal(words(render(h(Select, { label: 'Status', options: STATUS, value: null }))).seen, 'Status');
  assert.equal(words(render(h(Select, { 'aria-label': 'Status', options: STATUS }))).seen, 'Choose');
  assert.equal(words(render(h(Select, { label: ' ', options: STATUS, value: 'open' }))).seen, 'Unnamed field: Open');
});

test('Select: a list of values from a link, an empty one, and a value that no option has', () => {
  const seen = (value: string | string[]) => words(render(h(Select, { label: 'Status', options: STATUS, value }))).seen;
  assert.deepEqual([['open', 'done'], [], 'archived', ['open', 'archived']].map((v) => seen(v)), ['Status: Open, Done', 'Status: All', 'Status: archived', 'Status: Open, archived']);
  assert.equal(words(render(h(Select, { label: 'Status', options: STATUS.slice(1), value: [] }))).seen, 'Status');
});

test('Multi-select: none, some and all, seen and spoken', () => {
  const say = (value: string[], label?: string) => words(render(h(MultiSelect, { label, 'aria-label': 'Type', options: PROJECTS, value })));
  assert.deepEqual(say([], 'Type'), { seen: 'Type', value: '' });
  assert.deepEqual(say(['n'], 'Type'), { seen: 'Type: NOVA Billing', value: 'NOVA Billing' }, 'one is named, as in a Select');
  assert.deepEqual(say(['a', 'n'], 'Type'), { seen: 'Type · All 2', value: 'All 2 chosen' });
  assert.equal(say(['a', 'gone']).seen, 'ATLAS Payments, gone');
  const filter = (value: string[]) => words(render(h(MultiSelect, { label: 'Type', none: 'All', options: PROJECTS, value }))).seen;
  assert.deepEqual([filter([]), filter(['n']), filter(['a', 'n'])], ['Type: All', 'Type: NOVA Billing', 'Type · All 2'], 'nothing chosen has a name, too');
});

test('Field: label, help and error reach each of the three', () => {
  const controls: ReactElement[] = [h(Select, { options: STATUS }), h(MultiSelect, { options: STATUS }), h(Combobox, { options: STATUS }), h(Combobox, { options: STATUS, multiple: true })];
  for (const control of controls) {
    const html = render(h(Field, { label: 'Status', help: 'Help', error: 'Wrong', required: true, children: control }));
    const id = attr(html, TRIGGER, 'id');
    assert.ok(id && html.includes(`for="${id}"`));
    const described = attr(html, TRIGGER, 'aria-describedby')?.split(' ') ?? [];
    assert.deepEqual(described.slice(0, 2), [`${id}-help`, `${id}-error`]);
    for (const d of described) assert.ok(html.includes(`id="${d}"`), d);
    assert.deepEqual([attr(html, TRIGGER, 'aria-invalid'), attr(html, TRIGGER, 'aria-required')], ['true', 'true']);
  }
});

test('a form gets each chosen value under the name, also one that no option has; without a name nothing', () => {
  const html = render(h(MultiSelect, { label: 'Type', name: 'type', options: PROJECTS, defaultValue: ['a', 'gone'] }));
  assert.match(html, /<select[^>]*name="type"/);
  assert.deepEqual(posts(html), [['a', true], ['gone', true]]);
  assert.deepEqual(posts(render(h(Select, { label: 'Status', name: 's', options: STATUS }))), []);
  assert.doesNotMatch(render(h(Select, { label: 'Status', options: STATUS, value: 'open' })), /<select[^>]* name=/);
});

test('Combobox: shows what is chosen as its text, or as chips with a button each', () => {
  assert.equal(attr(render(h(Combobox, { 'aria-label': 'P', options: PROJECTS, value: 'a' })), TRIGGER, 'value'), 'ATLAS Payments');
  assert.equal(attr(render(h(Combobox, { 'aria-label': 'P', options: PROJECTS, value: null })), TRIGGER, 'value'), '');
  const chips = render(h(Combobox, { 'aria-label': 'P', multiple: true, options: PROJECTS, value: ['a', 'gone', 'a'] }));
  assert.deepEqual(Array.from(chips.matchAll(/aria-label="(Remove [^"]*)"/g), (m) => m[1]), ['Remove ATLAS Payments', 'Remove gone']);
  assert.match(chips, /Chosen: ATLAS Payments, gone/);
});

test('names: the option, else what it was called before, else "Loading…" while options load, else the value', () => {
  const before = new Map([['gone', 'ORBIT Search'], ['a', 'Old name']]);
  assert.deepEqual(namesOf(['a', 'gone', 'x', ''], PROJECTS, before), ['ATLAS Payments', 'ORBIT Search', 'x']);
  assert.deepEqual(namesOf(['gone', 'x', ''], [], before, true), ['ORBIT Search', 'Loading…']);
  const seen = (props: object) => words(render(h(MultiSelect, { 'aria-label': 'Type', options: [], loading: true, value: ['p1', 'p2'], ...props })));
  assert.deepEqual([seen({}).seen, seen({ label: 'Type' })], ['Loading…', { seen: 'Type · 2', value: '2 chosen: Loading…' }]);
});

test('Sheet: a dialog with its title as its name, closed until a browser shows it', () => {
  const html = render(h(Sheet, { title: 'Status', done: 'Done', onClose: () => {}, className: 'mine' }, 'Text'));
  const id = attr(html, /<dialog[^>]*>/, 'aria-labelledby');
  assert.ok(id && html.includes(`<span id="${id}" data-part="title" dir="auto">Status</span>`));
  assert.match(html, /^<dialog [^>]*class="dodd-sheet mine"/);
  assert.doesNotMatch(html, /<dialog[^>]* open/);
  const cross = render(h(Sheet, { title: 'Capture', cross: true, onClose: () => {} }));
  assert.match(cross, /<button[^>]* aria-label="Close"/, 'a cross has the word as its name');
});

test('data that is missing or odd never throws and never leaves an empty name', () => {
  const odd = [{ value: null, label: null }, { value: 'x', label: ' ', recordKey: 7, hint: {} }, { value: 'x', label: 'Twice' }] as never;
  for (const value of [null, undefined, 7, {}, ['x', null, 'x']] as never[]) {
    for (const part of [Select, MultiSelect, Combobox]) assert.doesNotThrow(() => render(h(part as typeof Select, { 'aria-label': 'Odd', options: odd, value })));
  }
  assert.deepEqual(namesOf(['', 'x', ' '], odd), ['Unnamed', '7 x']);
  assert.deepEqual(valuesOf([1, 'a', null, 'a', ['b']]), ['a']);
});

test('typing finds every word in key, label or hint, those that begin with it first', () => {
  const found = (text: string) => matching(PROJECTS, text).map((o) => o.value);
  assert.deepEqual(['', '  ', 'atlas', 'BILL', 'pay atlas', 'atlas pay', 'zz', '(['].map(found), [['a', 'n'], ['a', 'n'], ['a', 'n'], ['n'], ['a'], ['a'], [], []]);
  assert.deepEqual(matching([{ value: '1', label: 'Old bills' }, { value: '2', label: 'Bills' }], 'bill').map((o) => o.value), ['2', '1']);
});

console.log(`${passed} select tests passed`);
