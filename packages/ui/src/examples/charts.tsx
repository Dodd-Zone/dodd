// One example per variant and state of the chart components (sheet 05 Numbers and charts), with made-up data.
import { FlowChart } from '../flow-chart/FlowChart.tsx';
import { flowChartHtml, type FlowChartOptions } from '../flow-chart/tree.ts';
import { HealthStrip, type HealthLine } from '../health-strip/HealthStrip.tsx';
import { Progress } from '../progress/Progress.tsx';
import { RunDots, type RunDotsProps, type RunState } from '../run-dots/RunDots.tsx';
import { emit, type Example } from './actions.tsx';
import { NOW, ZONE } from './status.tsx';

const dots = (name: string, options: RunDotsProps): Example => ({ component: 'Run dots', name, node: <RunDots {...options} /> });
const TEN: RunState[] = ['ok', 'ok', 'skipped', 'ok', 'degraded', 'ok', 'failed', 'ok', 'ok', 'running'];
const DAY: RunState[] = Array.from({ length: 47 }, (_, i) => (i === 42 ? 'failed' : 'ok'));
const runDots: Example[] = [
  dots('ten runs', { runs: TEN }),
  dots('dense', { runs: DAY, dense: true }),
  dots('dense, every state', { runs: [...TEN, 'unknown'], dense: true }),
  dots('a state it does not know', { runs: ['ok', 'cancelled' as never, null] }),
  dots('one run', { runs: ['failed'], label: 'Nightly backup' }),
  dots('no runs', { runs: [] }),
  dots('unavailable', { runs: null }),
  dots('loading', { runs: undefined, loading: true }),
];

const strip = (name: string, lines: readonly (HealthLine | null)[] | null): Example => ({
  component: 'Health strip', name,
  node: <div className="ex-chart"><HealthStrip label="Sources" lines={lines} as={(p) => <a {...p} onClick={() => emit(p.href)} />} /></div>,
});
const jobs: HealthLine = { name: 'Jobs', state: 'failed', text: '46 of 47 ok in 24h', detail: 'maintenance-review · 03:00', href: '#job-failure', runs: { runs: DAY, dense: true, label: 'Jobs' } };
const packs: HealthLine = { name: 'Packs', state: 'healthy', text: '3 current', detail: ['core@2.4.1', 'search@1.8.0', 'agents@0.12.3'] };
const backups: HealthLine = { name: 'Backups', state: 'healthy', text: 'nightly', detail: 'last 02:00', runs: { runs: Array(7).fill('ok'), label: 'Nightly backups' } };
const strips: Example[] = [
  strip('one failed', [jobs, packs, backups]),
  strip('one failed and is well since', [{ name: 'Link check', state: 'recovered', text: 'failed yesterday 06:06, ok since', href: '#link-check' }, packs]),
  strip('stale and unavailable', [{ name: 'Inbound', state: 'stale', text: 'stale for 2h', detail: 'last sync 14:12' }, { name: 'Backups', state: 'unavailable', detail: 'retry in 5m' }]),
  strip('an old answer, a newer state and nothing', [{ name: 'Jobs', state: 'unavailable', text: '46 of 47 ok in 24h' }, { name: 'Packs', state: 'paused' as never, text: '3 current' }, null, { name: 'Backups', state: 'healthy', text: 'nightly', href: '#backups' }]),
  strip('all quiet', [{ name: 'All healthy', state: 'healthy' }]),
  strip('loading', [{ name: 'Jobs', state: 'loading' }, { name: 'Packs', state: 'loading' }]),
  strip('no lines', null),
  strip('long text', [{ ...jobs, name: 'Scheduled jobs of every connected workspace', text: '1204 of 1318 ok since the first of December', detail: 'reconcile-every-partner-settlement-before-the-freeze · 03:00' }]),
];

const OPENED = [4, 5, 3, 6, 2, 1, 5, 7, 4, 6, 8, 5, 3, 5];
const CLOSED = [5, 4, 4, 5, 3, 0, 6, 8, 5, 7, 9, 6, 4, 5];
const days = (opened: readonly (number | null)[], closed: readonly (number | null)[]) =>
  opened.map((n, i) => ({ date: `2026-12-${String(i + 7).padStart(2, '0')}`, opened: n, closed: closed[i] }));
const flow = (name: string, options: Partial<FlowChartOptions>): Example => {
  const all = { label: 'Tasks opened and closed', days: days(OPENED, CLOSED), openedHref: '#opened', closedHref: '#closed', now: NOW, timeZone: ZONE, ...options };
  return {
    component: 'Flow chart', name, html: `<div class="ex-chart">${flowChartHtml(all)}</div>`,
    node: <div className="ex-chart"><FlowChart {...all} /></div>,
  };
};
const flows: Example[] = [
  flow('two weeks', {}),
  flow('days without a number', { days: days(OPENED.map((n, i) => (i === 4 ? null : n)), CLOSED.map((n, i) => (i === 4 || i === 9 ? null : n))) }),
  flow('days left out', { days: days(OPENED, CLOSED).filter((_, i) => ![2, 3, 8].includes(i)) }),
  flow('all zeros', { days: days(Array(14).fill(0), Array(14).fill(0)) }),
  flow('one day', { days: days([2], [3]) }),
  flow('large numbers', { days: days(OPENED.map((n) => n * 1370), CLOSED.map((n, i) => (i ? n * 1370 : 1))) }),
  flow('no history', { days: [] }),
  flow('unavailable', { days: null }),
  flow('loading', { days: undefined, loading: true }),
  { component: 'Flow chart', name: 'with a router link', node: <div className="ex-chart"><FlowChart label="Tasks" days={days(OPENED, CLOSED)} openedHref="#opened" now={NOW} timeZone={ZONE} as={(p) => <a {...p} onClick={() => emit(p.href)} />} /></div> },
];

/** A summary of streams is a composition: a list of linked Progress bars. */
const streams = (
  <ul className="ex-chart ex-streams">
    {[['Payout ledger', 14, 12], ['Refund ledger', 9, 9], ['Webhook retries', 11, 4], ['Audit export', 6, 0]].map(([label, total, done]) => (
      <li key={label}><Progress label={String(label)} total={Number(total)} done={Number(done)} showLabel href={`#stream-${label}`} /></li>
    ))}
  </ul>
);

export const chartExamples: readonly Example[] = [...runDots, ...strips, ...flows, { component: 'Stream summary', name: 'a list of streams', node: streams }];
