// Self-test of Path picker: paths of Windows and of the others as text, and data that is missing or odd.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { pathExamples } from './examples/paths.tsx';
import { PathPicker } from './index.ts';
import { cleanPath, inside, isPath, nameOfPath, samePath, splitPath } from './path-picker/paths.ts';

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
  try { for (const e of pathExamples) render(e.node); } finally { console.error = error; }
  assert.deepEqual(said, []);
  assert.equal(new Set(pathExamples.map((e) => e.name)).size, pathExamples.length);
});

test('a pasted path loses its quotes and the separator at its end, but a root keeps it', () => {
  assert.deepEqual(['"D:\\work\\my notes"', ' docs/brand/ ', 'D:\\', '/', 'D:\\work\\\\', ''].map(cleanPath), ['D:\\work\\my notes', 'docs/brand', 'D:\\', '/', 'D:\\work', '']);
});

test('the folder and the name in a text that is being typed', () => {
  assert.deepEqual(['docs/brand/lo', 'docs/brand/', 'lo', 'D:\\wo', '/et', '"D:\\my notes\\a b"', ''].map(splitPath), [['docs/brand', 'lo'], ['docs/brand', ''], ['', 'lo'], ['D:\\', 'wo'], ['/', 'et'], ['D:\\my notes', 'a b'], ['', '']]);
  assert.deepEqual(['docs', 'D:\\work', 'D:\\', '/'].map(inside), ['docs/', 'D:\\work\\', 'D:\\', '/']);
  assert.deepEqual(['docs/brand', 'D:\\work\\', 'D:\\', '/'].map(nameOfPath), ['brand', 'work', 'D:\\', '/']);
  assert.deepEqual(['docs/guides', 'D:\\', 'guides', ''].map(isPath), [true, true, false, false]);
});

test('the same path: either separator, and capitals only outside Windows', () => {
  assert.deepEqual([samePath('D:\\Work', 'd:/work/'), samePath('docs/A', 'docs/a'), samePath('docs/a/', 'docs/a'), samePath('', 'docs')], [true, false, true, false]);
});

test('a value or a listing that is missing or odd never throws', () => {
  for (const value of [null, undefined, 7, {}]) assert.doesNotThrow(() => render(h(PathPicker, { 'aria-label': 'Path', value: value as never })));
  const listing = { path: 'docs', entries: [{ name: null, path: 'docs/x', kind: 'dir' }], places: null, parent: null } as never;
  assert.match(render(h(PathPicker, { 'aria-label': 'Path', open: true, listing })), />x</);
  assert.match(render(h(PathPicker, { 'aria-label': 'Path', open: true, listing })), /data-part="said"> folder</, 'the icon alone says nothing to a screen reader');
  assert.match(render(h(PathPicker, { 'aria-label': 'Path', open: true })), /Loading…/);
  assert.doesNotMatch(render(h(PathPicker, { 'aria-label': 'Path', missing: true })), /not there any more/);
});

console.log(`${passed} path tests passed`);
