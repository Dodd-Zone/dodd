// Self-test of the chart components: a shape and a sentence for every state, and what a missing run, source or day says.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { chartExamples } from './examples/charts.tsx';
import { NOW, ZONE } from './examples/status.tsx';
import { FlowChart, flowChartHtml, HealthStrip, HEALTH_STATES, RunDots, RUN_STATES, type FlowChartOptions, type HealthLine, type RunDotsProps } from './index.ts';
import { textInMarkup as words } from './markup-text.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, 'soon', 5] as never[];
const part = (html: string, name: string) => new RegExp(`data-part="${name}"[^>]*>(.*?)</`).exec(html)?.[1];
const dots = (options: Partial<RunDotsProps>) => render(createElement(RunDots, { runs: [], ...options }));
const spoken = (html: string) => /role="img" aria-label="([^"]*)"/.exec(html)?.[1];

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of chartExamples) if (e.html !== undefined) assert.equal(e.html, render(e.node), `${e.component} · ${e.name}`);
  assert.deepEqual([...new Set(chartExamples.filter((e) => e.html).map((e) => e.component))], ['Flow chart']);
  const names = chartExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

test('Run dots: each state has a shape and a word of its own', () => {
  const html = dots({ runs: RUN_STATES });
  const shapes = [...html.matchAll(/<svg [^>]*>(.*?)<\/svg>/g)].map((m) => m[1]);
  assert.equal(new Set(shapes).size, RUN_STATES.length);
  assert.equal(spoken(html), 'Last 6 runs, oldest first: ok, failed, degraded, running, skipped, unknown');
  assert.equal(spoken(dots({ runs: [...Array(46).fill('ok'), 'failed'], dense: true })), '47 runs: 46 ok, 1 failed');
  assert.equal(spoken(dots({ runs: ['ok', 'ok'], label: 'Nightly backups' })), 'Nightly backups, last 2 runs, oldest first: ok, ok');
  assert.deepEqual([spoken(dots({ runs: ['ok'] })), spoken(dots({ runs: ['ok'], dense: true }))], ['Last run: ok', '1 run: 1 ok']);
});

test('Run dots: a run that never started or is not known is not ok, and no answer is not "no runs"', () => {
  assert.equal(spoken(dots({ runs: ['skipped', 'ok'], dense: true })), '2 runs: 1 ok, 1 skipped');
  for (const odd of ODD) assert.equal(spoken(dots({ runs: [odd, 'ok'] })), 'Last 2 runs, oldest first: unknown, ok');
  assert.equal(spoken(dots({ runs: Array(2) })), 'Last 2 runs, oldest first: unknown, unknown', 'holes too');
  assert.equal(part(dots({ runs: [] }), 'empty'), 'No runs yet');
  for (const odd of ODD) assert.equal(part(dots({ runs: odd, label: odd }), 'empty'), 'Runs unavailable');
  assert.equal(part(dots({ runs: ['ok'], loading: true }), 'empty'), 'Loading…');
  assert.deepEqual([null, []].map((runs) => spoken(dots({ runs, label: 'Backups' }))), ['Backups, runs unavailable', 'Backups, no runs yet'], 'the label is said without runs too');
  assert.equal(spoken(dots({ runs: null })), undefined);
});

const line = (options: Partial<HealthLine>) => render(createElement(HealthStrip, { lines: [{ name: 'Jobs', state: 'healthy', ...options }] }));

test('Health strip: every line says its state, and what is not known is never healthy', () => {
  assert.deepEqual(HEALTH_STATES.map((state) => words(line({ state }))), ['healthy: Jobs', 'recovered: Jobs · ok since', 'failed: Jobs · failed', 'stale: Jobs · stale', 'unavailable: Jobs · status unavailable', 'Jobs · Loading…']);
  assert.equal(words(line({ state: 'failed', text: '46 of 47 ok', detail: 'review · 03:00' })), 'failed: Jobs · 46 of 47 okreview · 03:00');
  for (const state of [null, undefined]) assert.match(line({ state }), /data-state="unavailable"/);
  assert.equal(words(line({ state: null, text: '46 of 47 ok' })), 'unavailable: Jobs · status unavailable · 46 of 47 ok', 'an old answer does not stand alone');
  assert.equal(words(line({ state: 'unavailable', text: 'status unavailable' })), 'unavailable: Jobs · status unavailable');
  for (const state of ['fine', 'toString', 5, {}] as never[]) assert.equal(words(line({ state })), 'unavailable: Jobs · status unavailable', 'a state from a newer version does not stop the strip');
  const holes = render(createElement(HealthStrip, { lines: [{ name: 'Jobs', state: 'healthy' }, null, ...Array(1)] }));
  assert.deepEqual(holes.split('</li>').slice(0, 3).map(words), ['healthy: Jobs', ...Array(2).fill('unavailable: Unknown source · status unavailable')], 'a source that sent nothing is drawn');
  for (const lines of [null, undefined, [], 'soon', 5, {}] as never[]) {
    const html = render(createElement(HealthStrip, { lines, label: 'Sources' }));
    assert.deepEqual([words(html), html.includes('data-state="unavailable"')], ['unavailable: Sources · status unavailable', true]);
  }
  for (const odd of ODD) assert.ok(line({ name: odd, text: odd, detail: odd, href: odd, runs: { runs: odd, label: odd } }));
});

test('Health strip: a safe link only, and no old runs beside a source that can not be read', () => {
  assert.match(line({ detail: 'run 5', href: '#run' }), /<a data-part="detail" class="dodd-focus" href="#run">run 5<\/a>/);
  assert.ok(!line({ detail: 'run 5', href: 'javascript:x' }).includes('<a'));
  assert.match(line({ text: '3 current', href: '#run' }), /<a data-part="text" class="dodd-focus" href="#run">.*Jobs · 3 current<\/a>/, 'without a detail the words are the link');
  assert.ok(!line({ href: 'javascript:x' }).includes('<a'));
  assert.ok(!line({ href: '#run', state: 'loading' }).includes('<a'));
  const runs = { runs: ['ok' as const] };
  for (const state of ['unavailable', 'loading'] as const) assert.ok(!line({ state, runs }).includes('dodd-run-dots'), state);
  assert.match(line({ runs }), /data-part="end"><span class="dodd-run-dots"/);
  assert.match(line({ runs: { ...runs, dense: true } }), /data-part="below"><span class="dodd-run-dots"/);
});

const days = (...pairs: unknown[][]) => pairs.map(([opened, closed], i) => ({ date: `2026-12-0${i + 1}`, opened, closed })) as never;
const flow = (options: Partial<FlowChartOptions>) => flowChartHtml({ label: 'Tasks', days: days([4, 5], [0, 9]), now: NOW, timeZone: ZONE, ...options });
const totals = (html: string) => [...html.matchAll(/data-part="total"[^>]*>(.*?)</g)].map((m) => m[1]);
const list = (html: string) => [...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
const axis = (html: string) => [...(/data-part="axis"[^>]*>(.*?)<\/span><\/span>/.exec(html)?.[1] ?? '').matchAll(/\d+/g)].map((m) => Number(m[0]));
const shares = (html: string) => [...html.matchAll(/--_share:([\d.]+)%/g)].map((m) => Number(m[1]));

test('Flow chart: totals, axis, bars to scale and a list of the days', () => {
  const html = flow({});
  assert.deepEqual([totals(html), part(html, 'period')], [['Opened 4', 'Closed 14'], 'in 2 days']);
  assert.deepEqual([axis(html), shares(html)], [[9, 6, 3, 0], [44.4, 55.6, 100]], 'a zero has no bar');
  assert.deepEqual(list(html), ['1 Dec: opened 4, closed 5', '2 Dec: opened 0, closed 9']);
  for (const [highest, top] of [[0, 3], [1, 3], [3, 3], [4, 6], [10, 12], [13, 15], [1000, 1200]]) assert.equal(axis(flow({ days: days([highest, 0]) }))[0], top, String(highest));
  for (const highest of [7, 99, 12_345, Number.MAX_SAFE_INTEGER]) assert.ok(shares(flow({ days: days([highest, 1]) })).every((n) => n >= 0 && n <= 100));
});

test('Flow chart: a missing day is marked, counted and called unknown, and is not a zero', () => {
  for (const odd of [null, undefined, NaN, -1, 1.5, '3', {}]) {
    const html = flow({ days: days([4, odd], [2, 1]) });
    assert.deepEqual([totals(html), part(html, 'period')], [['Opened 6', 'Closed 1'], 'in 2 days · 1 without a number']);
    assert.equal(list(html)[0], '1 Dec: opened 4, closed unknown');
    assert.equal(html.match(/data-part="missing"/g)?.length, 1);
  }
});

test('Flow chart: days left out, given twice or without a date are noticed, and the order does not matter', () => {
  const day = (date: string, opened = 1, closed = 1) => ({ date, opened, closed });
  const html = flow({ days: [day('2026-12-05', 2), day('2026-12-01'), day('2026-12-02')] });
  assert.deepEqual([totals(html), part(html, 'period')], [['Opened 4', 'Closed 3'], 'in 5 days · 2 without a number']);
  assert.deepEqual(list(html).slice(1, 4), ['2 Dec: opened 1, closed 1', '3 Dec: opened unknown, closed unknown', '4 Dec: opened unknown, closed unknown']);
  assert.match(html, /<span>1 Dec<\/span><span>5 Dec<\/span>/);
  const twice = flow({ days: [day('2026-12-01'), day('2026-12-02', 5), day('2026-12-02', 7), day('2026-12-02')] });
  assert.deepEqual([totals(twice), part(twice, 'period')], [['Opened 1', 'Closed 1'], 'in 2 days · 1 without a number'], 'which one is right is not known');
  assert.equal(part(flow({ days: [day('2026-11-30'), day('2026-12-01')] }), 'period'), 'in 2 days', 'over the end of a month');
  const undated = flow({ days: [null, day('soon', 9), day('2026-12-01')] as never });
  assert.deepEqual([totals(undated), part(undated, 'period')], [['Opened 1', 'Closed 1'], 'in 1 day · 2 without a date']);
  for (const days of [[day('soon')], [day('2016-12-01'), day('2026-12-01')]]) assert.equal(part(flow({ days }), 'empty'), 'Numbers unavailable');
});

test('Flow chart: no data, unreadable, loading, all zeros and one day', () => {
  const empty = (options: Partial<FlowChartOptions>) => { const html = flow(options); return [...totals(html), part(html, 'empty')]; };
  assert.deepEqual(empty({ days: [] }), ['Opened –', 'Closed –', 'No history yet']);
  for (const odd of ODD) assert.deepEqual(empty({ days: odd, label: odd }), ['Opened –', 'Closed –', 'Numbers unavailable']);
  assert.deepEqual(empty({ days: days([null, null]) }), ['Opened –', 'Closed –', 'Numbers unavailable']);
  assert.deepEqual(empty({ loading: true }), ['Opened –', 'Closed –', 'Loading…'], 'old numbers are not shown');
  const zeros = flow({ days: days([0, 0], [0, 0]) });
  assert.deepEqual([totals(zeros), axis(zeros), shares(zeros)], [['Opened 0', 'Closed 0'], [3, 2, 1, 0], []]);
  const one = flow({ days: days([2, 3]) });
  assert.deepEqual([part(one, 'period'), /data-part="dates"[^>]*>(.*?)<\/div>/.exec(one)?.[1]], ['in 1 day', '<span>1 Dec</span>']);
});

test('Flow chart: only a safe address is a link, and the host picks the link component', () => {
  assert.equal(flow({ openedHref: '#o', closedHref: '#c' }).match(/<a class="dodd-focus" href="#[oc]" data-part="total"/g)?.length, 2);
  for (const href of ['javascript:x', '', null, 5]) assert.ok(!flow({ openedHref: href as never }).includes('<a'));
  const Link = (props: object) => createElement('a', { ...props, 'data-router': '' });
  assert.equal(render(createElement(FlowChart, { label: 'Tasks', days: days([1, 1]), openedHref: '#o', closedHref: '#c', now: NOW, timeZone: ZONE, as: Link })).match(/data-router/g)?.length, 2);
});

console.log(`${passed} tests passed`);
