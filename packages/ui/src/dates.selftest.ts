// Self-test of Date picker and Time picker: what a typed text means, the months, and values that are blank or odd.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { addMonths, dayName, dayOfValue, parseDate, shortDate, weeksOf } from './date-picker/calendar.ts';
import { dateExamples } from './examples/dates.tsx';
import { DatePicker, TimePicker, type DatePickerProps } from './index.ts';
import { parseTime } from './time-picker/clock.ts';
import { isoDay } from './time/words.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const day = (iso: string) => dayOfValue(iso)!;
const shown = (html: string) => /<input[^>]* value="([^"]*)"/.exec(html)?.[1];

test('examples: each renders without a report of React, and no name is used twice', () => {
  const said: unknown[][] = [];
  const { error } = console;
  console.error = (...args) => { said.push(args); };
  try { for (const e of dateExamples) render(e.node); } finally { console.error = error; }
  assert.deepEqual(said, []);
  assert.equal(new Set(dateExamples.map((e) => `${e.component} ${e.name}`)).size, dateExamples.length);
});

test('a typed date: many ways to write it, the day before the month, and nothing that is no day', () => {
  const read = (text: string, today = '2026-12-22') => parseDate(text, day(today));
  for (const text of ['2026-12-24', '2026/12/24', '24.12.2026', '24.12.', '24/12', '24-12-26', '24 12', '24 Dec', '24 december', '24dec', '24. Dec 2026', 'Dec 24', 'dec. 24, 2026', '24th Dec', 'Thu 24 Dec', 'thursday, 24 Dec 2026', ' 24  DEC ', '24 Dec · overdue']) assert.equal(read(text), '2026-12-24', text);
  assert.deepEqual(['today', 'Tomorrow', 'yesterday'].map((t) => read(t)), ['2026-12-22', '2026-12-23', '2026-12-21']);
  // 22 December 2026 is a Tuesday.
  assert.deepEqual(['wed', 'mon', 'Tuesday', 'sun.'].map((t) => read(t)), ['2026-12-23', '2026-12-28', '2026-12-29', '2026-12-27']);
  for (const text of ['', '32 Dec', '30 Feb', '12/24', '24 De', '24 Foo', '2027-02-29', '24', 'soon', '1 Dec 1', '2026-13-01', '0/0', '24 Dec · a\n2026']) assert.equal(read(text), null, text);
});

test('without a year it is the first such day from two months ago on, also over the end of a year and for 29 February', () => {
  assert.equal(parseDate('5 Jan', day('2026-12-22')), '2027-01-05');
  assert.equal(parseDate('30 Dec', day('2027-01-02')), '2026-12-30');
  assert.equal(parseDate('15 Oct', day('2027-03-01')), '2027-10-15');
  assert.deepEqual(['2 Jan', '1 Jan', '31 Dec'].map((t) => parseDate(t, day('2027-03-02'))), ['2027-01-02', '2028-01-01', '2027-12-31']);
  assert.equal(parseDate('29 Feb', day('2027-12-01')), '2028-02-29');
  assert.equal(parseDate('29 Feb', day('2026-06-01')), null);
});

test('months: their ends, leap years, six weeks from a Monday', () => {
  const on = (iso: string, months: number) => isoDay(addMonths(day(iso), months));
  assert.deepEqual([on('2027-01-31', 1), on('2028-01-31', 1), on('2027-03-31', -1), on('2026-12-15', 1), on('2027-01-15', -1), on('2028-02-29', 12)], ['2027-02-28', '2028-02-29', '2027-02-28', '2027-01-15', '2026-12-15', '2029-02-28']);
  const weeks = weeksOf(day('2026-12-24'));
  assert.deepEqual([weeks.length, isoDay(weeks[0][0]), isoDay(weeks[5][6])], [6, '2026-11-30', '2027-01-10']);
  for (let month = 0; month < 60; month += 1) assert.match(dayName(weeksOf(addMonths(day('2024-01-01'), month))[0][0]), /^Monday /);
  assert.equal(dayName(day('2026-12-24')), 'Thursday 24 December 2026');
});

test('a date is shown without the year in the year of today; what is shown reads back as the same day', () => {
  assert.deepEqual([shortDate(day('2026-12-24'), day('2026-03-01')), shortDate(day('2027-12-24'), day('2026-12-31'))], ['24 Dec', '24 Dec 2027']);
  assert.deepEqual([shortDate(day('2026-12-24'), day('2026-01-01')), shortDate(day('2026-03-01'), day('2026-12-22'))], ['24 Dec 2026', '1 Mar 2026'], 'without the year these would be last Christmas and next March');
  for (const today of ['2026-12-22', '2026-12-31', '2027-01-01', '2027-03-01', '2028-02-29'].map(day)) {
    for (let d = today - 800; d < today + 800; d += 1) assert.equal(parseDate(shortDate(d, today), today), isoDay(d), `${isoDay(d)} on ${isoDay(today)}`);
  }
  const html = render(h(DatePicker, { 'aria-label': 'Due', today: '2026-12-20', value: '2026-12-18', overdue: true }));
  assert.equal(shown(html), '18 Dec · overdue');
  assert.match(html, /data-attention="true"/);
});

test('a required date can not be cleared, an empty field shows no date, and there is no min or max', () => {
  const open = (props: Partial<DatePickerProps>) => render(h(DatePicker, { 'aria-label': 'Due', today: '2026-12-20', value: '2026-12-18', defaultOpen: true, ...props }));
  assert.match(open({}), />Clear</);
  for (const props of [{ required: true }, { 'aria-required': true }, { value: '' }]) assert.doesNotMatch(open(props), />Clear</);
  assert.match(open({ value: '' }), /placeholder="No date"/);
  // @ts-expect-error -- they would do nothing
  const props: DatePickerProps = { min: '2026-12-01' };
  assert.ok(props);
});

test('a typed time', () => {
  const read = { '14:30': '14:30', '14.30': '14:30', '1430': '14:30', '930': '09:30', '9': '09:00', '9:05': '09:05', '2:30 pm': '14:30', '2pm': '14:00', '12 am': '00:00', '12:15 p.m.': '12:15', '00:00': '00:00' };
  for (const [text, time] of Object.entries(read)) assert.equal(parseTime(text), time, text);
  for (const text of ['', '24:00', '14:60', '14:3', '13 pm', '0 am', 'noon', '-1', '143000']) assert.equal(parseTime(text), null, text);
});

test('a value that is missing or odd never throws; one that can not be read is shown with the reason, and is posted as it is', () => {
  for (const part of [DatePicker, TimePicker]) {
    for (const value of [null, undefined, 7, {}, ['2026-12-24'], ' ']) assert.doesNotThrow(() => render(h(part, { 'aria-label': 'Odd', value: value as never })));
    assert.equal(shown(render(h(part, { 'aria-label': 'Odd', value: null }))), '');
  }
  const html = render(h(DatePicker, { 'aria-label': 'Due', name: 'due', value: '2027-02-30' }));
  assert.equal(shown(html), '2027-02-30');
  assert.match(html, /role="alert">Not a date/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /<option[^>]*value="2027-02-30"/);
  assert.match(render(h(TimePicker, { 'aria-label': 'Start', name: 'start' })), /<select[^>]*name="start"[^>]*><option[^>]*value=""/);
});

console.log(`${passed} date tests passed`);
