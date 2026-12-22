// Self-test of Colour field, Editable collection and Schedule editor: colours, cron expressions there and back, zones, odd data.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { parseColour } from './colour-field/ColourField.tsx';
import { fieldExamples } from './examples/fields.tsx';
import { ColourField, EditableCollection, ScheduleEditor } from './index.ts';
import { cronOf, draftOf, problemOf, wordsOf, zoneWords } from './schedule-editor/schedule.ts';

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

test('schedules that the choices can make are read and written back the same', () => {
  const words: Record<string, string> = {
    '5 * * * *': 'Hourly at minute 5', '0 11 * * *': 'Daily at 11:00', '30 9 * * 1-5': 'Weekdays at 09:30', '0 14 * * 1': 'Mondays at 14:00',
    '59 23 * * 0': 'Sundays at 23:59', '0 8 * * 1,3,5': 'Mondays, Wednesdays and Fridays at 08:00', '0 0 * * 0,6': 'Saturdays and Sundays at 00:00',
  };
  for (const [cron, line] of Object.entries(words)) {
    assert.equal(cronOf(draftOf(cron)), cron);
    assert.equal(wordsOf(draftOf(cron))?.line, line);
    assert.equal(problemOf(draftOf(cron)), undefined);
  }
  assert.deepEqual(draftOf('0 9 * * 7').days, [6], 'Sunday is 0 and 7');
  assert.deepEqual(draftOf('0 9 * * 2-4').days, [1, 2, 3]);
  assert.equal(cronOf({ ...draftOf('0 9 * * 1'), days: [0, 1, 2, 3, 4, 5, 6] }), '0 9 * * *');
});

test('any other expression stays as it is', () => {
  for (const cron of ['*/30 * * * *', '10,40 * * * *', '0 9 1 * *', '0 9 1-7 * 1', '0 9 * 12 *', '0 9 * * MON', '0 9 * * 5-1', '0 9 * * 1-', '60 9 * * *', '0 24 * * *', '5 * * * 1', '0 0 9 * * *', '@daily', '0 9 * *', '0 9 * * 1,,2', '0 9 * * 8', '']) {
    assert.equal(draftOf(cron).mode, 'custom', cron);
    assert.equal(cronOf(draftOf(cron)), cron);
  }
});

test('what is missing is said', () => {
  const draft = draftOf('0 14 * * 1');
  assert.match(problemOf({ ...draft, days: [] }) ?? '', /at least one day/);
  assert.match(problemOf({ ...draft, time: '' }) ?? '', /Choose a time/);
  for (const minute of ['60', '', '-1', '1.5']) assert.match(problemOf({ ...draft, mode: 'hourly', minute }) ?? '', /0 to 59/, minute);
  assert.match(problemOf({ ...draft, mode: 'custom', custom: ' ' }) ?? '', /cron/);
});

test('the clock: local, of another place, with the offset of the season, and one that nobody knows', () => {
  const [winter, summer] = ['2026-12-22T08:00:00Z', '2026-07-01T08:00:00Z'];
  assert.equal(zoneWords('Asia/Yerevan', 'Asia/Yerevan', winter), 'local time (UTC+4)');
  assert.deepEqual([winter, summer].map((now) => zoneWords('America/New_York', 'Asia/Yerevan', now)), ['New York time (UTC-5)', 'New York time (UTC-4)']);
  assert.deepEqual([zoneWords('UTC', 'Asia/Yerevan', winter), zoneWords('Mars/Base', undefined, winter), zoneWords('', undefined, winter)], ['UTC', 'Base time', 'in an unknown time zone']);
});

test('a value that is missing or odd never throws', () => {
  for (const value of [null, undefined, 7, {}]) {
    const odd = value as never;
    assert.doesNotThrow(() => render(h(ColourField, { 'aria-label': 'Colour', value: odd })));
    for (const defaultOpen of [false, true]) assert.doesNotThrow(() => render(h(ScheduleEditor, { label: odd, cron: odd, timezone: odd, now: odd, defaultOpen, onSave: () => undefined })));
    assert.doesNotThrow(() => render(h(EditableCollection, { label: odd, noun: odd, items: [{ id: 'a', name: odd }], onMove: () => undefined })));
  }
  assert.match(render(h(ScheduleEditor, { label: 'x', cron: '0 9 1-7 * 1', timezone: 'UTC', now: 0, onSave: () => undefined })), /<code[^>]*>0 9 1-7 \* 1<\/code>/);
});

console.log(`${passed} field tests passed`);
