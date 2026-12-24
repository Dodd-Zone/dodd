// Self-test of Colour field and Editable collection: colours, odd data.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { parseColour } from './colour-field/ColourField.tsx';
import { fieldExamples } from './examples/fields.tsx';
import { ColourField, EditableCollection } from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

test('examples: each renders without a report of React, and no name is used twice', () => {
  const said: unknown[][] = [];
  const { error } = console;
  console.error = (...args) => { said.push(args); };
  try { for (const e of fieldExamples) render(e.node); } finally { console.error = error; }
  assert.deepEqual(said, []);
  assert.equal(new Set(fieldExamples.map((e) => `${e.component} ${e.name}`)).size, fieldExamples.length);
});

test('a typed colour: with and without #, the short form, and nothing else', () => {
  assert.deepEqual(['#3ddc97', '3DDC97', ' #3d9 ', '000'].map(parseColour), ['#3DDC97', '#3DDC97', '#33DD99', '#000000']);
  for (const text of ['teal', '#12345', '#3ddc9700', 'rgb(1,2,3)', '#ggg', '']) assert.equal(parseColour(text), null, text);
});

test('a sample shows only a colour that was read, so data can write no style', () => {
  assert.match(render(h(ColourField, { 'aria-label': 'Colour', value: '#3ddc97' })), /data-part="sample"[^>]*style="background-color:#3DDC97"/);
  assert.doesNotMatch(render(h(ColourField, { 'aria-label': 'Colour', value: 'red;background:url(x)' })), /style=/);
});

test('a name keeps the space that is on its way to the next word', () => {
  assert.match(render(h(EditableCollection, { label: 'Statuses', noun: 'status', items: [{ id: 'a', name: 'In ' }], onRename: () => undefined })), /value="In "/);
});

test('what takes the place of another one is the end of the chain, and a circle never hangs', () => {
  const shown = (items: { id: string; name: string; replacement?: string }[]) => Array.from(render(h(EditableCollection, { label: 'S', noun: 'status', items, onRemove: () => undefined })).matchAll(/data-part="value"[^>]*>([^<]*)</g), (m) => m[1]);
  assert.deepEqual(shown([{ id: 'a', name: 'A', replacement: 'b' }, { id: 'b', name: 'B', replacement: 'c' }, { id: 'c', name: 'C' }]), ['C', 'C']);
  assert.doesNotThrow(() => shown([{ id: 'a', name: 'A', replacement: 'b' }, { id: 'b', name: 'B', replacement: 'a' }]));
});

test('one that is used can go with none in its place, where the host allows it', () => {
  const shown = (noReplacement?: string) => render(h(EditableCollection, { label: 'P', noun: 'priority', items: [{ id: 'a', name: 'A', usedBy: '3 tasks', replacement: '' }], onRemove: () => undefined, noReplacement }));
  assert.match(shown('No priority'), /data-part="value"[^>]*>No priority</);
  assert.doesNotMatch(shown(), /No priority/);
});

test('one that is to go and still needs a replacement is open and asks for it', () => {
  const html = render(h(EditableCollection, { label: 'S', noun: 'status', items: [{ id: 'a', name: 'A', usedBy: '3 tasks', replacement: null }, { id: 'b', name: 'B' }], onRemove: () => undefined }));
  assert.match(html, /Used by 3 tasks · choose a replacement/);
  assert.match(html, /aria-label="Keep A"/);
});

test('a value that is missing or odd never throws', () => {
  for (const value of [null, undefined, 7, {}]) {
    const odd = value as never;
    assert.doesNotThrow(() => render(h(ColourField, { 'aria-label': 'Colour', value: odd })));
    assert.doesNotThrow(() => render(h(EditableCollection, { label: odd, noun: odd, items: [{ id: 'a', name: odd }], onMove: () => undefined })));
  }
});

console.log(`${passed} field tests passed`);
