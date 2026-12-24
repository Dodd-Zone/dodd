// Self-test of the number components: what a missing, stale or odd number says, and the words beside every drawing.
import assert from 'node:assert/strict';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { numberExamples } from './examples/numbers.tsx';
import { NOW, ZONE } from './examples/status.tsx';
import { metricHtml, progressHtml, sparklineHtml, stepsHtml, valueWidgetHtml, type MetricOptions, type ProgressOptions, type SparklineOptions, type ValueWidgetOptions } from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const part = (html: string, name: string) => new RegExp(`data-part="${name}"[^>]*>(.*?)</span>`).exec(html)?.[1];
const at = (value: string) => ({ value, now: NOW, timeZone: ZONE });

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of numberExamples) if (e.html !== undefined) assert.equal(e.html, render(e.node), `${e.component} · ${e.name}`);
  assert.deepEqual([...new Set(numberExamples.filter((e) => e.html).map((e) => e.component))], ['Metric', 'Sparkline', 'Value widget', 'Progress bar', 'Steps']);
  const names = numberExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

const metric = (options: Partial<MetricOptions>) => metricHtml({ label: 'Overdue', value: 21, href: '#overdue', history: [3, 1, 2], ...options });
const spoken = (by: number, better?: 'up' | 'down') => part(metric({ change: { by, since: 'since yesterday' }, better }), 'spoken');

test('Metric: says in words how it moved and whether that is good', () => {
  assert.equal(spoken(2, 'up'), 'up 2 since yesterday, better');
  assert.equal(spoken(-3, 'up'), 'down 3 since yesterday, worse');
  assert.equal(spoken(2, 'down'), 'up 2 since yesterday, worse');
  for (const tone of ['neutral', 'amber', 'emerald', 'blue', 'coral'] as const) {
    const verdict = (by: number, better?: 'up' | 'down') => /data-part="trend"(?: data-verdict="(\w+)")?/.exec(metric({ tone, better, change: { by, since: 'since yesterday' } }))![1];
    assert.deepEqual([verdict(2, 'up'), verdict(-2, 'up'), verdict(-2, 'down'), verdict(2, 'down'), verdict(2), verdict(0, 'up')], ['better', 'worse', 'better', 'worse', undefined, undefined], tone);
  }
  assert.equal(spoken(-3, 'down'), 'down 3 since yesterday, better');
  assert.equal(spoken(0, 'down'), 'no change since yesterday');
  assert.equal(spoken(2), 'up 2 since yesterday', 'no verdict when the host gave none');
  assert.equal(part(metric({ better: 'down', note: '7d avg 24' }), 'note'), 'lower is better · 7d avg 24');
  assert.equal(part(metric({ better: 'up' }), 'note'), undefined);
  assert.ok(!metric({ change: { by: NaN, since: 'x' } }).includes('trend'));
  const points = metric({ value: '64%', change: { by: -2.04, amount: '2 points', since: 'since yesterday' }, better: 'up' });
  assert.equal(part(points, 'spoken'), 'down 2 points since yesterday, worse');
  assert.match(points, /<span>2 points<\/span>/);
  assert.equal(spoken(0.1 + 0.2), 'up 0.3 since yesterday', 'no noise of the arithmetic');
  assert.equal(part(metric({ change: { by: 0, amount: '0 points', since: 'since yesterday' } }), 'spoken'), 'no change since yesterday');
  for (const amount of ['0 points', '0.0%']) assert.equal(part(metric({ change: { by: 0.2, amount, since: 'since yesterday' }, better: 'up' }), 'spoken'), 'no change since yesterday', 'rounded to nothing');
  for (const bad of [{ better: 'lower' }, { better: null }, { tone: 'muted' }, { tone: 'red' }, { layout: 'grid' }]) assert.throws(() => metric(bad as never), new RegExp(`unknown metric ${Object.keys(bad)[0]}: ${Object.values(bad)[0]}`));
});

test('Metric: one link, never an unsafe one', () => {
  const html = metric({ change: { by: 1, since: 'since yesterday' } });
  assert.match(html, /^<a class="dodd-metric dodd-focus" [^>]*href="#overdue">/);
  assert.equal(html.match(/<a |<button|tabindex/g)?.length, 1);
  for (const href of ['javascript:x', null, undefined, 5]) assert.match(metric({ href: href as never }), /^<span class="dodd-metric" (?!.*href)/);
});

test('Metric: without a history it is a plain linked count', () => {
  const html = metric({ history: undefined, value: 128 });
  assert.match(html, /^<a [^>]*data-layout="line"/);
  assert.deepEqual([part(html, 'value'), part(html, 'state')], ['128', 'no history yet']);
  for (const history of [[], [null, null], null]) assert.match(metric({ history }), /data-layout="line"/);
  const noted = metric({ history: undefined, better: 'down', note: 'in 4 projects' });
  assert.deepEqual([part(noted, 'state'), part(noted, 'note')], ['no history yet', 'lower is better · in 4 projects'], 'a line keeps its note');
  const moved = metric({ layout: 'line', history: undefined, change: { by: 2, since: 'since yesterday' } });
  assert.deepEqual([part(moved, 'spoken'), part(moved, 'state')], ['up 2 since yesterday', undefined], 'and its change');
  const card = metric({ history: undefined, layout: 'card' });
  assert.ok(card.includes('data-layout="card"') && !card.includes('dodd-sparkline') && !card.includes('no history'));
});

test('Metric: unavailable, loading and stale never read as zero, or as a fresh number', () => {
  for (const value of [null, undefined, NaN, Infinity, '', '  ']) {
    for (const history of [[1, 2], undefined]) {
      const html = metric({ value, history, change: { by: 2, since: 'since yesterday' } });
      assert.match(html, /data-state="unavailable"/);
      assert.deepEqual([part(html, 'value'), part(html, 'state')], ['–', 'unavailable']);
      assert.ok(!/trend|<svg/.test(html), 'no change or line beside an unknown number');
      assert.equal(html.includes('dodd-sparkline'), Boolean(history), 'room for the line stays');
    }
  }
  assert.equal(part(metric({ value: 0 }), 'value'), '0', 'a real zero is a zero');
  const loading = metric({ value: 0, loading: true });
  assert.deepEqual([part(loading, 'value'), part(loading, 'state')], [undefined, 'Loading…']);
  assert.ok(loading.includes('dodd-sparkline') && !metric({ history: undefined, loading: true, layout: 'card' }).includes('dodd-sparkline'));
  for (const layout of ['card', undefined] as const) for (const options of [{ value: 0, loading: true }, { value: 5 }, { value: null }]) {
    const html = metric({ ...options, history: 'loading', layout });
    assert.ok(html.includes('data-layout="card"') && html.includes('dodd-sparkline') && !html.includes('No history'), 'a card keeps the room of a line that is still read');
  }
  assert.ok(!metric({ history: 'loading', layout: 'line' }).includes('no history yet'));
  const stale = metric({ stale: at('2026-12-22T09:23:00Z'), change: { by: 2, since: 'since yesterday' } });
  assert.deepEqual([part(stale, 'value'), part(stale, 'state')], ['21', 'updated 42 min ago · stale']);
  assert.ok(!stale.includes('trend') && stale.includes('dodd-sparkline" data-tone="muted"'));
  assert.equal(part(metric({ stale: at('2026-12-22T10:08:00Z') }), 'state'), 'updated just now · stale');
  for (const when of ['soon', '2026-12-22T10:10:01Z']) assert.equal(part(metric({ stale: at(when) }), 'state'), 'update time unknown · stale');
});

const spark = (values: SparklineOptions['values'], options: Partial<SparklineOptions> = {}) => sparklineHtml({ values, ...options });
const drawn = (html: string) => [...html.matchAll(/ d="([^"]*)"/g)].map((m) => m[1]);

test('Sparkline: the line, its end dot and its text', () => {
  assert.deepEqual(drawn(spark([0, 5, 10])), ['M0 100h0L50 50L100 0', 'M100 0h0']);
  assert.match(spark([2, 5, 3], { label: 'Done' }), /role="img" aria-label="Done, last 3 days: lowest 2, highest 5, latest 3"/);
  assert.match(spark([2, 5, 3]), /aria-label="Last 3 days: lowest 2, highest 5, latest 3"/);
  assert.throws(() => spark([1], { tone: 'red' as never }), /unknown sparkline tone/);
});

test('Sparkline: one point, all zeros, a flat line, gaps, huge numbers and no data', () => {
  assert.deepEqual(drawn(spark([4])), ['M100 50h0', 'M100 50h0']);
  assert.match(spark([4]), /Last day: lowest 4, highest 4, latest 4"/);
  assert.match(spark([1, null, 3, null, null]), /Last 5 days: lowest 1, highest 3, latest 3 \(2 days old\), 3 days without a number"/);
  assert.match(spark([null, 3]), /latest 3, 1 day without a number"/);
  assert.deepEqual(drawn(spark([0, 0, 0]))[0], 'M0 100h0L50 100L100 100');
  assert.deepEqual(drawn(spark([7, 7]))[0], 'M0 50h0L100 50');
  assert.deepEqual(drawn(spark([1, null, 3, NaN, 2])), ['M0 100h0M50 0h0M100 50h0', 'M0 100h0M50 0h0', 'M100 50h0'], 'a day alone is a dot');
  assert.deepEqual(drawn(spark([1, 2, null])), ['M0 100h0L50 0', 'M50 0h0'], 'the dot is on the last day that has a number');
  for (const ends of [[-Number.MAX_VALUE, Number.MAX_VALUE], [0, Number.MIN_VALUE], [-Number.MIN_VALUE, 0]]) assert.equal(drawn(spark(ends))[0], 'M0 100h0L100 0', String(ends));
  for (const values of [[], [null], null, undefined, [NaN], 'soon' as never, 5 as never]) assert.equal(part(spark(values), 'empty'), 'No history yet');
  assert.equal(part(spark([1, 2], { loading: true }), 'empty'), 'Loading…');
});

const value = (options: Partial<ValueWidgetOptions>) => valueWidgetHtml({ label: 'Last backup', ...options });

test('Value widget: unit and time, and a value that is gone is not in the page', () => {
  const text = (html: string) => html.replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
  assert.equal(text(value({ value: 1.8, unit: 'days', asOf: at('2026-12-22T02:00:00Z') })), '|Last backup|1.8 days|· as of |06:00|');
  assert.equal(text(value({ value: 0, asOf: at('2026-12-20T02:00:00Z') })), '|Last backup|0|· as of |20 Dec 06:00|');
  assert.equal(text(value({ value: 1, asOf: at('2026-12-22T10:20:00Z') })), '|Last backup|1|· as of an unknown time|');
  assert.equal(text(value({ value: 1, asOf: at('2026-12-22T10:08:00Z') })), '|Last backup|1|· as of |22 Dec 2026, 14:08|', 'a clock that runs a little ahead');
  for (const when of ['soon', '', null]) assert.equal(text(value({ value: 1, asOf: at(when as never) })), '|Last backup|1|· as of an unknown time|');
  assert.equal(text(value({ value: 1, asOf: null })), '|Last backup|1|');
  for (const bad of [undefined, null, NaN, '', ' ']) assert.match(value({ value: bad }), /data-state="invalid".*Value unavailable/);
  for (const state of ['loading', 'none', 'invalid', 'revoked'] as const) assert.ok(!value({ value: 'secret', unit: 'secret', asOf: at(NOW), state }).match(/secret|as of/), state);
  assert.match(value({ value: 'secret', state: 'revoked' }), /Removed by the project/);
  assert.throws(() => value({ state: 'gone' as never }), /unknown value state/);
  const status = { kind: 'failed', label: 'Problem' } as const;
  assert.match(text(value({ value: 41, unit: 'h', status })), /^\|Last backup\|.*Problem\|41 h\|$/);
  assert.match(text(value({ state: 'none', status })), /^\|Last backup\|.*Problem\|No value yet\|$/, 'what is said of a value that is not there yet stays');
  for (const state of ['loading', 'invalid', 'revoked'] as const) assert.doesNotMatch(value({ state, status }), /Problem/, state);
});

const progress = (options: Partial<ProgressOptions>) => progressHtml({ label: 'Steps', total: 8, ...options });
const segments = (html: string) => [...html.matchAll(/data-part="segment" data-state="([a-z]+)" style="flex-grow:(\d+)"/g)].map((m) => `${m[1]} ${m[2]}`);

test('Progress bar: parts, number and sentence', () => {
  const html = progress({ done: 5, running: 1, waiting: 1 });
  assert.deepEqual(segments(html), ['done 5', 'running 1', 'waiting 1', 'todo 1']);
  assert.deepEqual([part(html, 'figure'), part(html, 'spoken')], ['5/8', 'Steps: 5 of 8 done, 1 running, 1 waiting, 1 to do']);
  assert.ok(!/<a |<button|tabindex/.test(html), 'no tab stop of its own');
  assert.match(progress({ href: '#s' }), /^<a class="dodd-progress dodd-focus" href="#s">/);
  assert.match(progress({ href: 'javascript:x' }), /^<span class="dodd-progress">/);
});

test('Progress bar: nothing to do, unknown, more parts than the total, odd numbers', () => {
  assert.deepEqual([part(progress({ total: 0 }), 'figure'), part(progress({ total: 0, figure: 'percent' }), 'figure')], ['0/0', '–']);
  const odd: object[] = [
    ...[null, undefined, NaN, -1, 8.5, '8', Infinity].map((total) => ({ total, done: 3 })),
    ...[null, NaN, -1, 1.9, '3', Infinity].flatMap((n) => [{ done: n }, { done: 3, blocked: n }]),
    { total: 2, done: 3 }, { total: 4, done: 3, running: 1, blocked: 1 }, { total: 0, waiting: 1 },
  ];
  for (const options of odd) for (const figure of ['fraction', 'percent'] as const) {
    const html = progress({ ...options, figure, legend: true });
    assert.deepEqual([part(html, 'figure'), part(html, 'spoken'), segments(html)], ['–', 'Steps: progress unavailable', ['todo 1']], JSON.stringify(options));
    assert.ok(!html.includes('legend'));
  }
  assert.deepEqual(segments(progress({ total: 4 })), ['todo 4'], 'a count left out is 0');
  assert.throws(() => progress({ figure: 'ratio' as never }), /unknown progress figure: ratio/);
  assert.equal(part(progress({ total: 200, done: 199, figure: 'percent' }), 'figure'), '99%');
});

test('Steps: done, current and upcoming, and the ends', () => {
  const states = (current: unknown) => [...stepsHtml({ label: 'Release', steps: ['a', 'b', 'c'], current: current as never }).matchAll(/data-state="([a-z]+)"/g)].map((m) => m[1]).join(' ');
  assert.equal(states(1), 'done current upcoming');
  assert.equal(states(3), 'done done done');
  for (const odd of [null, -1, undefined, 9, 4, -2, 1.5, NaN, Infinity, '2', {}]) assert.equal(states(odd), 'upcoming upcoming upcoming', String(odd));
  const html = stepsHtml({ label: 'Release', steps: ['a', 'b', 'c'], current: 1 });
  assert.match(html, /^<ol class="dodd-steps" role="list" aria-label="Release">/);
  assert.equal(html.match(/aria-current="step"/g)?.length, 1);
  assert.equal(html.match(/data-part="spoken">done</g)?.length, 1);
});

test('no text from data makes a component throw', () => {
  for (const missing of [null, undefined, NaN, {}, true] as never[]) {
    assert.equal(part(metric({ label: missing, note: missing, change: { by: 1, amount: missing, since: missing } }), 'label'), '–');
    assert.match(spark([1, 2], { label: missing }), /aria-label="Last 2 days: /);
    assert.equal(part(value({ label: missing, unit: missing, value: 1 }), 'label'), '–');
    assert.equal(part(progress({ label: missing, showLabel: true }), 'label'), '–');
    assert.match(stepsHtml({ label: missing, steps: [missing], current: 0 }), /aria-label="–".*>–</);
  }
  assert.equal(part(metric({ label: 5 as never }), 'label'), '5');
});

console.log(`${passed} tests passed`);
