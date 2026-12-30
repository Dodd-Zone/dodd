// Self-test of Path picker: paths of Windows and of the others as text, and data that is missing or odd.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { pathExamples } from './examples/paths.tsx';
import { PathPicker } from './index.ts';
import { cleanPath, inside, instead, isPath, nameOfPath, samePath, splitPath } from './path-picker/paths.ts';
import { test } from './test-runner.ts';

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

test('a whole path behind the folder that stood there takes its place, any other text goes on from it', () => {
  for (const [text, start, is] of [
    ['/ws//srv/app', '/ws/', '/srv/app'], ['/ws/~/app', '/ws/', '~/app'], ['D:\\ws\\C:\\app', 'D:\\ws\\', 'C:\\app'], ['D:\\ws\\\\\\server\\share', 'D:\\ws\\', '\\\\server\\share'],
    ['D:\\ws\\"C:\\my app"', 'D:\\ws\\', '"C:\\my app"'], ['/ws/ /srv/app', '/ws/', ' /srv/app'], ['/ws//', '/ws/', '/'],
    ['/ws/app/src', '/ws/', '/ws/app/src'], ['/ws/~draft', '/ws/', '/ws/~draft'], ['/srv//app', '/ws/', '/srv//app'], ['/srv//app', '', '/srv//app'],
  ] as const) assert.equal(instead(text, start), is, text);
});

test('what a deletion leaves behind the folder is no whole path', () => {
  for (const [was, text] of [
    ['/ws/app/src', '/ws//src'], // the first folder selected and deleted, or cut
    ['/ws/a/src', '/ws//src'], // its last letter deleted
    ['/ws//src', '/ws//srcx'], // and typing on
    ['D:\\ws\\app\\src', 'D:\\ws\\\\src'],
  ] as const) assert.equal(instead(text, was.startsWith('D:') ? 'D:\\ws\\' : '/ws/', was), text, `${was} to ${text}`);
  // By hand, a letter at a time, and over a selected name, it still takes the place.
  assert.deepEqual([instead('/ws/~/', '/ws/', '/ws/~'), instead('D:\\ws\\C:\\', 'D:\\ws\\', 'D:\\ws\\C:'), instead('/ws//srv/app', '/ws/', '/ws/content')], ['~/', 'C:\\', '/srv/app']);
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
