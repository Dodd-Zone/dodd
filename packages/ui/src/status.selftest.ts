// Self-test of the status and label components: tones, labels from data, counts, and the words of a time.
import assert from 'node:assert/strict';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { NOW, statusExamples, ZONE } from './examples/status.tsx';
import {
  CountBadge, elapsed, iconSvg, keyHtml, OwnerMark, RiskMark, STATUS_KINDS, STATUS_TONES, statusHtml, statusOf, tagHtml, TAG_KINDS, timeHtml, timeWords,
  TIME_FORMATS, WorkingNow, type CountBadgeProps, type TimeFormat, type TimeInput,
} from './index.ts';
import { textInMarkup as text } from './markup-text.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  const plain = new Set(['Status', 'Key', 'Tag', 'Time']);
  for (const e of statusExamples) {
    const html = render(e.node);
    assert.ok(html.length > 0, e.name);
    if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
  }
  assert.deepEqual(new Set(statusExamples.filter((e) => e.html !== undefined).map((e) => e.component)), plain);
  const names = statusExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

test('Status: every state on the component list, drawn with the eight glyphs, a Tabler lock or a question mark', () => {
  const drawing = (html: string) => /<svg.*<\/svg>/.exec(html)?.[0];
  const states = { done: 'Done', healthy: 'Healthy', active: 'Active', waiting: 'Waiting', attention: 'Needs attention', late: 'Late', failed: 'Failed', blocked: 'Blocked', running: 'Running', off: 'Off', protected: 'Protected', unknown: 'Unknown' } as const;
  for (const [kind, word] of Object.entries(states)) assert.match(statusHtml(kind as keyof typeof states), new RegExp(`data-kind="${kind}".*<span data-part="label">${word}</span>`), kind);
  const eight = new Set(STATUS_KINDS.map((k) => drawing(statusHtml(k))));
  assert.equal(eight.size, 8);
  for (const [tone, glyph] of [['healthy', 'done'], ['active', 'running'], ['attention', 'late'], ['off', 'skipped']] as const) assert.equal(drawing(statusHtml(tone)), drawing(statusHtml(glyph)), tone);
  assert.equal(drawing(statusHtml('protected')), iconSvg('lock'));
  assert.match(statusHtml('unknown'), /<span data-part="glyph" aria-hidden="true"><svg /, 'a drawing, as every other state has: no character');
  assert.ok(!eight.has(drawing(statusHtml('unknown'))), 'its own drawing');
  assert.ok(!statusHtml('attention').includes(iconSvg('alert-triangle')), 'attention is the circle, not the triangle');
});

test('statusOf: the words of the design, a map for one place, neutral for the rest, and never an error on data', () => {
  const kinds = {
    done: ['Applied', 'Approved', 'Answered', 'Kept', 'Sent as an issue', 'Done'], failed: ['Rejected', 'failed'], off: ['Withdrawn'],
    healthy: ['On'], active: ['Active'], todo: ['Open', 'To do'], attention: ['Returned', 'needs attention'],
  };
  for (const [kind, words] of Object.entries(kinds)) for (const word of words) assert.deepEqual(statusOf(word), { kind, label: word });
  assert.deepEqual(statusOf('  SENT  as an\nissue '), { kind: 'done', label: 'SENT  as an\nissue' });
  assert.deepEqual(statusOf('Drifting', { drifting: 'late' }), { kind: 'late', label: 'Drifting' });
  assert.deepEqual(statusOf('open', { Open: 'waiting' }), { kind: 'waiting', label: 'open' }, 'the map wins');
  assert.equal(statusOf('Drifting', { drifting: 'purple' as never }).kind, 'todo', 'a bad entry in the map is ignored');
  for (const word of ['Marinating', 'constructor', '__proto__', 'toString', '<b>', '💤', 'x'.repeat(5000)]) assert.deepEqual(statusOf(word), { kind: 'todo', label: word });
  for (const value of [null, undefined, '', '  ', 0, 42, NaN, true, {}, [], ['Done'], new Date(), Symbol('x'), () => 'Done']) {
    assert.deepEqual(statusOf(value), { kind: 'unknown', label: 'Unknown' });
  }
  for (const word of ['Marinating', null]) assert.ok(statusHtml(statusOf(word).kind, { label: statusOf(word).label }));
});

const badge = (props: Partial<CountBadgeProps>) => render(createElement(CountBadge, { count: 4, label: 'to review', ...props }));

test('Count badge: exact, partial, unavailable, and nothing at all for zero', () => {
  assert.match(badge({}), /data-tone="amber" data-state="exact"><span data-part="value" aria-hidden="true">4<\/span><span data-part="name">4 to review</);
  assert.match(badge({ count: 12, partial: true }), /data-state="partial".*>12\+<.*>at least 12 to review</);
  assert.match(badge({ count: 120, max: 99 }), />99\+<.*>120 to review</, 'a narrow badge is cut, its name is not');
  assert.match(badge({ count: 120, max: 99, partial: true }), />99\+<.*>at least 120 to review</);
  assert.match(badge({ count: 99, max: 99 }), />99<.*>99 to review</);
  assert.equal(badge({ count: 0 }), '');
  for (const props of [{ count: null }, { count: undefined }, { count: NaN }, { count: -1 }, { count: 1.5 }, { count: '4' as never }, { count: 0, partial: true }]) {
    const html = badge(props);
    assert.match(html, /data-state="unavailable".*>–<.*>count to review unavailable</, JSON.stringify(props));
    assert.ok(!/\d/.test(text(html)), 'an unknown count is never a number');
  }
  for (const count of [0, 4]) assert.throws(() => badge({ count, tone: 'red' as never }), /unknown count badge tone: red/);
});

test('Tag, Key, Owner mark, Risk mark: their words, escaped', () => {
  for (const kind of TAG_KINDS) assert.match(tagHtml({ label: 'x', kind }), new RegExp(`data-kind="${kind}"`));
  assert.equal(tagHtml({ label: ' a & b ', note: ' ' }), '<span class="dodd-tag" data-kind="label"><span data-part="label">a &amp; b</span></span>');
  assert.throws(() => tagHtml({ label: 'x', kind: 'status' as never }), /unknown tag kind/);
  assert.equal(keyHtml({ value: 'META-65', className: 'wide' }), '<span class="dodd-key wide">META-65</span>');
  const owners: [unknown, string][] = [['me', 'Me'], ['agent', 'Agent'], ['ai', 'Agent'], ...['Me', 'human', '', 'constructor', null, undefined, 0, {}].map((o): [unknown, string] => [o, 'Unknown owner'])];
  for (const [owner, want] of owners) assert.equal(text(render(createElement(OwnerMark, { owner } as never))), want, String(owner));
  assert.equal(text(render(createElement(OwnerMark, { owner: 'ai', readOnly: true }))), 'Agent: read-only');
  assert.deepEqual((['public', 'posted', 'outside'] as const).map((risk) => text(render(createElement(RiskMark, { risk })))), ['Posts publicly', 'Posted publicly', 'Writes outside the workspace']);
  for (const risk of ['high', 'constructor', undefined]) assert.throws(() => render(createElement(RiskMark, { risk } as never)), /unknown risk: /);
  for (const value of [null, undefined, '', '  ', NaN, {}, true]) {
    assert.equal(text(keyHtml({ value: value as never })), '–');
    assert.equal(text(tagHtml({ label: value as never, note: value as never })), '–');
  }
  assert.deepEqual([keyHtml({ value: 142 }), tagHtml({ label: 0, note: 7 })].map(text), ['142', '07']);
  assert.match(statusHtml('done', { label: 5 as never }), />5</);
});

test('Working now: how long, when it ended, and no link to an unsafe address', () => {
  const html = (props: object) => render(createElement(WorkingNow, { now: NOW, timeZone: ZONE, ...props } as never) as ReactElement);
  assert.match(html({ href: '#s', startedAt: '2026-12-22T10:00:59Z' }), /^<a class="dodd-working-now dodd-focus" data-state="active" href="#s">.*Agent working now · 4 min</);
  assert.equal(text(html({ href: '#s', startedAt: '2026-12-21T06:05:00Z' })), 'Agent working now · 28h');
  for (const startedAt of ['2026-12-22T10:04:30Z', '2026-12-22T10:10:00Z']) assert.equal(text(html({ href: '#s', startedAt })), 'Agent working now', 'less than a minute, and clocks that disagree');
  // A full record: the value of `finishedAt` decides, not whether the key is there.
  for (const finishedAt of [null, undefined, '']) assert.match(html({ href: '#s', startedAt: '2026-12-22T10:00:00Z', finishedAt }), /^<a .*data-state="active" href="#s">.*Agent working now · 5 min</);
  assert.equal(text(html({ href: '#s', startedAt: '2026-12-22T09:00:00Z', finishedAt: '2026-12-22T09:53:00Z' })), 'Finished 12 min ago');
  const unknown = [{ startedAt: null }, {}, { startedAt: 'soon' }, { startedAt: '2026-12-22T10:10:01Z' }, { startedAt: '2026-12-22T09:00:00Z', finishedAt: '2026-12-22T08:00:00Z' }];
  for (const record of unknown) assert.match(html({ href: '#s', ...record }), /^<a .*data-state="unknown" href="#s"><span data-part="label">Session state unknown</, JSON.stringify(record));
  for (const href of ['javascript:x', null, undefined, 5]) assert.match(html({ href, startedAt: NOW }), /^<span class="dodd-working-now" data-state="active">/);
  assert.equal(text(html({ finishedAt: '2026-12-22T10:08:00Z' })), 'Finished just now');
  for (const finishedAt of ['soon', '2026-12-22T10:10:01Z']) assert.equal(text(html({ startedAt: '2026-12-22T09:00:00Z', finishedAt })), 'Finished, time unknown');
  assert.equal(text(html({ finishedAt: NOW, timeZone: undefined })), 'Finished, time unknown');
});

/** The words for `value`, seen from `now` in `timeZone`. */
const words = (value: TimeInput['value'], format: TimeFormat = 'relative', now: TimeInput['now'] = NOW, timeZone = ZONE) => timeWords({ value, now, timeZone, format });
const said = (...args: Parameters<typeof words>) => words(...args)?.text;

test('Time, relative: each step, and the edges between them', () => {
  const from = Date.parse(NOW);
  const MIN = 60_000;
  const H = 60 * MIN;
  const past: [number, string][] = [
    [0, 'just now'], [59_999, 'just now'], [MIN, '1 min ago'], [H - 1, '59 min ago'], [H, '1h ago'], [2 * H - 1, '1h ago'], [24 * H - 1, '23h ago'],
    [24 * H, 'yesterday'], [48 * H, '2 days ago'], [13 * 24 * H, '13 days ago'], [14 * 24 * H, '2 weeks ago'], [29 * 24 * H, '4 weeks ago'],
    [30 * 24 * H, '1 month ago'], [364 * 24 * H, '12 months ago'], [365 * 24 * H, '1 year ago'], [800 * 24 * H, '2 years ago'],
  ];
  for (const [ms, want] of past) assert.equal(said(from - ms), want, `${ms} ms ago`);
  const future: [number, string][] = [
    [1, 'in 1 min'], [18 * MIN, 'in 18 min'], [59 * MIN, 'in 59 min'], [59 * MIN + 1, 'in 1h'], [H, 'in 1h'], [3 * H + 5 * MIN, 'in 3h'],
    [24 * H - 1, 'tomorrow'], [24 * H, 'tomorrow'], [72 * H, 'in 3 days'], [21 * 24 * H, 'in 3 weeks'],
  ];
  for (const [ms, want] of future) assert.equal(said(from + ms), want, `in ${ms} ms`);
  assert.deepEqual(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-25'].map((d) => said(d)), ['2 days ago', 'yesterday', 'today', 'tomorrow', 'in 3 days']);
});

test('Time, the other formats: due, agenda, date, clock, time, waited', () => {
  assert.deepEqual(['2026-12-19', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-25'].map((d) => said(d, 'due')), ['3 days overdue', '1 day overdue', 'Today', 'Tomorrow', 'in 3 days']);
  assert.deepEqual(['2026-12-22T10:04:59Z', '2026-12-22T07:30:00Z', '2026-12-21T10:05:00Z', '2026-12-22T10:06:00Z'].map((d) => said(d, 'due')), ['1 min overdue', '2h overdue', '1 day overdue', 'Today'], 'a clock time that has passed');
  assert.deepEqual([words('2026-12-22T07:30:00Z', 'due')?.tone, said('2026-12-22T07:30:00Z', 'agenda')], ['attention', '2h overdue']);
  assert.deepEqual(['2026-12-19', '2026-12-22', '2026-12-23', '2026-12-24', '2027-01-02'].map((d) => said(d, 'agenda')), ['3 days overdue', 'Today', 'Tomorrow', 'Thu 24 Dec', 'Sat 2 Jan 2027']);
  assert.deepEqual(['2026-12-19', '2026-12-23', '2026-12-24'].map((d) => words(d, 'agenda')?.tone), ['attention', 'attention', 'normal']);
  assert.deepEqual(['2026-12-19', '2026-12-23'].map((d) => words(d, 'due')?.tone), ['attention', 'normal'], 'tomorrow is amber in an agenda only');
  assert.deepEqual(['2026-12-24', '2025-12-24'].map((d) => said(d, 'date')), ['24 Dec', '24 Dec 2025']);
  const clock = ['2026-12-21T14:05:00Z', '2026-12-21T23:00:00Z', '2026-12-22T10:05:00Z', '2026-12-22T10:23:00Z', '2026-12-22T11:05:00Z', '2026-12-22T23:00:00Z', '2026-12-28T04:00:00Z', '2025-12-28T04:00:00Z'];
  assert.deepEqual(clock.map((v) => said(v, 'clock')), ['yesterday 18:05', 'today 03:00', 'today 14:05', 'in 18 min', 'today 15:05', 'tomorrow 03:00', '28 Dec 08:00', '28 Dec 2025 08:00']);
  assert.equal(said('2026-12-23', 'clock'), 'tomorrow', 'a plain date has no clock time to invent');
  assert.deepEqual([said('2026-12-21T19:59:00Z', 'time'), said('2026-12-20T19:59:00Z', 'time'), said('2026-12-23', 'time')], ['23:59', '23:59', '23 Dec'], 'under a heading that names the day');
  const waited = ['2026-12-22T10:04:50Z', '2026-12-22T09:50:00Z', '2026-12-22T05:00:00Z', '2026-12-20T08:00:00Z', '2026-11-20', '2026-12-22', '2026-12-22T10:10:00Z'];
  assert.deepEqual(waited.map((v) => said(v, 'waited')), ['waited 1 min', 'waited 15 min', 'waited 5h', 'waited 2 days', 'waited 32 days', 'waited less than a day', 'waited 1 min']);
});

test('Time: what has happened is never ahead, but two clocks may differ by five minutes', () => {
  assert.deepEqual(['2026-12-22T07:00:00Z', '2026-12-22T10:10:00Z', '2026-12-22', '2026-12-21'].map((v) => said(v, 'ago')), ['3h ago', 'just now', 'today', 'yesterday']);
  assert.equal(said('2026-12-22T20:02:00Z', 'ago', '2026-12-22T19:58:00Z'), 'just now', 'also across midnight');
  for (const format of ['ago', 'waited'] as const) for (const value of ['2026-12-22T10:10:01Z', '2026-12-24T00:00:00Z', '2026-12-23']) assert.equal(said(value, format), undefined, value);
});

test('Time: both sides of midnight are counted in the given zone', () => {
  // 23:59 and 00:01 in Yerevan, seen from 00:30 on the 23rd there (20:30Z on the 22nd).
  const now = '2026-12-22T20:30:00Z';
  assert.deepEqual(['2026-12-22T19:59:00Z', '2026-12-22T20:01:00Z'].map((v) => said(v, 'clock', now)), ['yesterday 23:59', 'today 00:01']);
  assert.deepEqual(['2026-12-22T19:59:00Z', '2026-12-22T20:01:00Z'].map((v) => said(v, 'due', now)), ['31 min overdue', '29 min overdue']);
  assert.deepEqual([said('2026-12-23', 'due', '2026-12-22T19:59:59Z'), said('2026-12-23', 'due', '2026-12-22T20:00:00Z')], ['Tomorrow', 'Today']);
  // The same moments and the same `now` in another zone.
  assert.deepEqual(['2026-12-22T19:59:00Z', '2026-12-22T20:01:00Z'].map((v) => said(v, 'clock', now, 'UTC')), ['today 19:59', 'today 20:01']);
  assert.equal(said('2026-12-22T19:59:00Z', 'clock', now, 'America/Los_Angeles'), 'today 11:59');
});

test('Time: a plain date is the same day in every zone', () => {
  for (const zone of ['Pacific/Kiritimati', 'Asia/Yerevan', 'UTC', 'America/Los_Angeles', 'Pacific/Pago_Pago']) {
    const w = words('2026-12-24', 'date', NOW, zone);
    assert.deepEqual([w?.text, w?.exact, w?.dateTime], ['24 Dec', '24 Dec 2026', '2026-12-24'], zone);
  }
  assert.deepEqual(['2028-02-29', '1000-01-02'].map((d) => words(d)?.dateTime), ['2028-02-29', '1000-01-02']);
});

test('Time: a daylight-saving change moves the clock, not the day', () => {
  const NY = 'America/New_York';
  // The clock goes back on 1 November 2026: that day has 25 hours, and 01:30 comes twice.
  assert.deepEqual(['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z'].map((v) => said(v, 'clock', '2026-11-01T18:00:00Z', NY)), ['today 01:30', 'today 01:30']);
  assert.equal(said('2026-11-01T04:10:00Z', 'relative', '2026-11-02T04:40:00Z', NY), '24h ago', '00:10 and 23:40 of one day');
  assert.equal(said('2026-11-01T04:10:00Z', 'waited', '2026-11-02T04:40:00Z', NY), 'waited 24h');
  assert.equal(said('2026-11-01T04:10:00Z', 'relative', '2026-11-02T05:10:00Z', NY), 'yesterday');
  // The clock goes forward on 14 March 2027: that day has 23 hours.
  assert.equal(said('2027-03-14', 'due', '2027-03-15T03:59:00Z', NY), 'Today');
  assert.equal(said('2027-03-14', 'due', '2027-03-15T04:00:00Z', NY), '1 day overdue');
  assert.equal(said('2027-03-14T07:00:00Z', 'clock', '2027-03-14T18:00:00Z', NY), 'today 03:00');
});

test('Time: 31 December', () => {
  const eve = '2026-12-31T19:59:00Z'; // 23:59 in Yerevan
  const newYear = '2026-12-31T20:00:00Z'; // midnight
  assert.deepEqual([said('2026-12-31', 'date', eve), said('2027-01-01', 'date', eve)], ['31 Dec', '1 Jan 2027']);
  assert.deepEqual([said('2026-12-31', 'date', newYear), said('2027-01-01', 'date', newYear)], ['31 Dec 2026', '1 Jan']);
  assert.deepEqual([said('2027-01-01', 'agenda', eve), said('2026-12-31', 'due', newYear)], ['Tomorrow', '1 day overdue']);
  assert.equal(said(eve, 'clock', newYear), 'yesterday 23:59');
  assert.equal(words(eve)?.exact, '31 Dec 2026, 23:59');
});

test('Time: an unreadable value, `now` or zone says so and never throws', () => {
  const bad = [null, undefined, '', 'next Tuesday', '5', '2026-02-30', '2026-13-01', '2026-2-3', '2026-02-30T10:00:00Z', '2026-12-22T25:00:00Z', '2026-12-22T10:00', '2026-12-22 10:00', '2026-12-22T10:00:00+04', '2026-12-22T10:00:00+9900', '0001-01-01T00:00:00Z', NaN, Infinity, 8.64e15, new Date(NaN), {}, true];
  for (const value of bad) for (const format of TIME_FORMATS) assert.equal(words(value as never, format), undefined, `${String(value)} ${format}`);
  assert.equal(words(NOW, 'relative', 'now'), undefined);
  assert.equal(words(NOW, 'relative', '2026-12-22'), undefined, '`now` is a moment, not a day');
  for (const zone of ['Mars/Olympus', '', undefined, null, 4, {}]) for (const value of [NOW, '2026-12-22']) assert.equal(timeWords({ value, now: NOW, timeZone: zone as never }), undefined, String(zone));
  assert.equal(timeHtml({ value: null, now: NOW, timeZone: ZONE }), '<span class="dodd-time" data-tone="muted"><span data-part="text" aria-hidden="true">–</span><span data-part="exact">Time unknown</span></span>');
  assert.throws(() => words(NOW, 'fuzzy' as never), /unknown time format/);
  // The ways to give one moment; the third is what git prints.
  for (const value of ['2026-12-22T11:00:00+04:00', '2026-12-22T11:00:00+0400', '2026-12-22 11:00:00 +0400', '2026-12-22T02:30:00-0430', '2026-12-22 07:00:00.000Z', Date.parse('2026-12-22T07:00:00Z'), new Date('2026-12-22T07:00:00Z')]) assert.equal(said(value), '3h ago');
});

test('Time: <time datetime>, and the exact time in the name of a control', () => {
  const html = timeHtml({ value: '2026-12-22T07:00:00Z', now: NOW, timeZone: ZONE });
  assert.match(html, /<button type="button" class="dodd-focus" data-part="control"><time data-part="text" dateTime="2026-12-22T07:00:00\.000Z">3h ago<\/time><span data-part="exact"> \(22 Dec 2026, 11:00\)<\/span><\/button>/);
  assert.match(html, /<span class="dodd-tip" data-part="tip" data-mono="true" popover="manual" aria-hidden="true">22 Dec 2026, 11:00<\/span>/);
  const bare = timeHtml({ value: '2026-12-22T07:00:00Z', now: NOW, timeZone: ZONE, exact: false });
  assert.equal(bare, '<span class="dodd-time" data-tone="normal"><time data-part="text" dateTime="2026-12-22T07:00:00.000Z">3h ago</time></span>');
  assert.ok(!timeHtml({ value: '2025-12-24', now: NOW, timeZone: ZONE, format: 'date' }).includes('<button'), 'the text already is the exact time');
});

test('elapsed: whole minutes and hours, nothing for less or for a start in the future', () => {
  assert.deepEqual(['2026-12-22T10:04:01Z', '2026-12-22T10:04:00Z', '2026-12-22T09:05:01Z', '2026-12-22T09:05:00Z', '2026-12-22T11:00:00Z', null].map((v) => elapsed(v, NOW)), [undefined, '1 min', '59 min', '1h', undefined, undefined]);
});

console.log(`${passed} tests passed`);
