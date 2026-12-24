// One example per variant and state of the number components (sheet 05 Numbers and charts), with made-up data.
import type { CSSProperties, ReactElement } from 'react';
import { Metric } from '../metric/Metric.tsx';
import { metricHtml, type MetricOptions } from '../metric/tree.ts';
import { Progress } from '../progress/Progress.tsx';
import { progressHtml, type ProgressOptions } from '../progress/tree.ts';
import { Sparkline } from '../sparkline/Sparkline.tsx';
import { sparklineHtml, type SparklineOptions } from '../sparkline/tree.ts';
import { Steps } from '../steps/Steps.tsx';
import { stepsHtml, type StepsOptions } from '../steps/tree.ts';
import { ValueWidget } from '../value-widget/ValueWidget.tsx';
import { valueWidgetHtml, type ValueWidgetOptions } from '../value-widget/tree.ts';
import { emit, type Example } from './actions.tsx';
import { NOW, ZONE } from './status.tsx';

const at = (value: string) => ({ value, now: NOW, timeZone: ZONE });
const DONE = [2, 3, 1, 4, 2, 5, 3, 2, 4, 3, 2, 1, 3, 2];
const RISING = [1, 1, 1, 2, 1, 2, 2, 3, 2, 3, 2, 3, 2, 4];
const FALLING = [28, 27, 28, 26, 26, 25, 25, 24, 24, 23, 24, 22, 24, 21];
const SPIKE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2];

const metric = (name: string, options: MetricOptions): Example => ({ component: 'Metric', name, node: <Metric {...options} />, html: metricHtml(options) });
const decisions: MetricOptions = { label: 'Decisions waiting', value: 4, href: '#decisions', tone: 'amber', change: { by: 2, since: 'since yesterday' }, better: 'down', note: '2 lessons · 1 update · 1 question', history: RISING };
const overdue: MetricOptions = { label: 'Overdue tasks', value: 21, href: '#overdue', tone: 'emerald', change: { by: -3, since: 'since yesterday' }, better: 'down', note: '7d avg 24', history: FALLING };
const done: MetricOptions = { label: 'Done this week', value: 37, href: '#done', tone: 'blue', change: { by: 5, since: 'since yesterday' }, better: 'up', note: '14 tasks · 9 docs · 14 checks', history: DONE };
const failing: MetricOptions = { label: 'Failing jobs', value: 2, href: '#jobs', tone: 'coral', change: { by: 2, since: 'since yesterday' }, better: 'down', note: 'maintenance-review · sync-index', history: SPIKE };
const sessions: MetricOptions = { label: 'Active sessions', value: 3, href: '#sessions', history: DONE, note: '2 active · 1 idle' };
const cards = [decisions, overdue, done, failing];

const metrics: Example[] = [
  metric('amber', decisions),
  metric('emerald, lower is better', overdue),
  metric('blue', done),
  metric('coral', failing),
  metric('neutral, no change', { label: 'Open', value: 9, href: '#open', change: { by: 0, since: 'since yesterday' }, note: '4 active missions', history: [9, 9, 9, 9, 9] }),
  metric('stale', { ...sessions, stale: at('2026-12-22T09:23:00Z') }),
  metric('unavailable', { ...sessions, value: null }),
  metric('loading', { ...sessions, value: undefined, loading: true }),
  metric('a change with its unit', { label: 'On time', value: '64%', href: '#on-time', change: { by: 2.04, amount: '2 points', since: 'since last week' }, better: 'up', history: RISING }),
  metric('history loading', { ...sessions, history: 'loading' }),
  metric('no history', { label: 'Open tasks', value: 128, href: '#open-tasks' }),
  metric('no history, stale', { label: 'Open tasks', value: 128, href: '#open-tasks', stale: at('2026-12-22T09:23:00Z') }),
  metric('no history, with a note', { label: 'Open tasks', value: 128, href: '#open-tasks', note: 'in 4 projects' }),
  metric('a change, as a line', { ...done, layout: 'line' }),
  metric('stale, time unknown', { ...sessions, stale: at('soon') }),
  metric('no history, as a card', { label: 'Waiting on me', value: 2, href: '#waiting', tone: 'amber', layout: 'card', note: '1 decision · 1 review' }),
  metric('long text', { ...overdue, label: 'Overdue tasks in every project that has a named owner', value: '1 204 118', note: 'the average of the last seven days was twenty-four' }),
  { component: 'Metric', name: 'four in a row, two on a phone', node: <div className="ex-cards">{cards.map((m) => <Metric key={m.label} {...m} as={(p) => <a {...p} onClick={() => emit(m.label)} />} />)}</div> },
];

const spark = (name: string, options: SparklineOptions): Example => ({ component: 'Sparkline', name, node: <Sparkline {...options} />, html: sparklineHtml(options) });
const sparklines: Example[] = [
  spark('emerald', { values: DONE, tone: 'emerald', label: 'Done' }),
  spark('amber', { values: RISING, tone: 'amber', label: 'Waiting' }),
  spark('blue', { values: [...DONE].reverse(), tone: 'blue', label: 'Runs' }),
  spark('coral', { values: SPIKE, tone: 'coral', label: 'Failing' }),
  spark('a day without a number', { values: [3, 4, null, 5, null, null, 2, 3], label: 'Runs' }),
  spark('no number for two days', { values: [3, 4, 2, 5, null, null], label: 'Runs' }),
  spark('one point', { values: [4] }),
  spark('all zeros', { values: Array(14).fill(0) }),
  spark('no data', { values: [] }),
  spark('loading', { values: null, loading: true }),
];

const value = (name: string, options: Omit<ValueWidgetOptions, 'label'>): Example => {
  const all = { label: 'Last backup', ...options };
  return { component: 'Value widget', name, node: <ValueWidget {...all} />, html: valueWidgetHtml(all) };
};
const values: Example[] = [
  value('default', { value: '02:00 · 3.2 GB' }),
  value('unit and time', { value: 1.8, unit: 'days', asOf: at('2026-12-22T02:00:00Z') }),
  value('time on another day', { value: 0, unit: 'errors', asOf: at('2026-12-20T02:00:00Z') }),
  value('time unknown', { value: 0, unit: 'errors', asOf: at('soon') }),
  value('with a status', { value: 41, unit: 'h', asOf: at('2026-12-22T02:00:00Z'), status: { kind: 'attention', label: 'Warning' } }),
  value('loading', { state: 'loading' }),
  value('none yet', { state: 'none' }),
  value('invalid', { value: NaN }),
  value('revoked', { value: 'secret', state: 'revoked' }),
  value('long text', { value: 'every file of the three connected workspaces', unit: 'and their history', asOf: at('2026-12-20T02:00:00Z') }),
];

const progress = (name: string, options: ProgressOptions): Example => ({ component: 'Progress bar', name, node: <Progress {...options} />, html: progressHtml(options) });
const bars: Example[] = [
  progress('checkpoints', { label: 'Checkpoints', total: 8, done: 5, running: 1, waiting: 1, legend: true }),
  progress('stream', { label: 'Payments', total: 20, done: 12, showLabel: true }),
  progress('stream, as a link', { label: 'Webhook retries', total: 14, done: 12, showLabel: true, href: '#stream-1' }),
  progress('project', { label: 'Payments', total: 50, done: 32, showLabel: true, figure: 'percent' }),
  progress('one of two hundred', { label: 'Steps', total: 200, done: 1, blocked: 1 }),
  progress('not started', { label: 'Audit export', total: 6, showLabel: true }),
  progress('finished', { label: 'Payout ledger', total: 6, done: 6, showLabel: true }),
  progress('nothing to do', { label: 'Steps', total: 0 }),
  progress('unavailable', { label: 'Steps', total: null }),
  progress('more parts than the total', { label: 'Steps', total: 2, done: 3, legend: true }),
  progress('long text', { label: 'Reconcile every partner settlement before the freeze', total: 12, done: 4, waiting: 2, showLabel: true, legend: true }),
].map((e) => ({ ...e, node: <div className="ex-bar">{e.node}</div>, html: `<div class="ex-bar">${e.html}</div>` }));

const steps = (name: string, options: Partial<StepsOptions>): Example => {
  const all = { label: 'Release', steps: ['Plan', 'Build', 'Review', 'Ship', 'Measure'], current: 2, ...options };
  return { component: 'Steps', name, node: <Steps {...all} />, html: stepsHtml(all) };
};
const stages: Example[] = [
  steps('the third of five', {}),
  steps('not started', { current: null }),
  steps('all done', { current: 5 }),
  steps('past the end', { current: 9 }),
  steps('long text', { steps: ['Agree the checks with everybody involved', 'Build it in small steps that can be reviewed', 'Ship'], current: 1 }),
];

/** A list whose rows are links: nothing else in a row may take keyboard focus. */
const Rows = (): ReactElement => (
  <ul className="ex-rows" style={{ '--progress-figure-width': '40px' } as CSSProperties}>
    {['Payout retries', 'Refund ledger', 'Audit export'].map((name, i) => (
      <li key={name}>
        <a href={`#row-${i}`} className="ex-row-link dodd-focus">{name}</a>
        <Progress label="Checkpoints" total={8} done={i * 3} running={1} />
        <Sparkline values={DONE} label="Done" />
        <ValueWidget label="Last run" value={i} unit="errors" asOf={at('2026-12-22T02:00:00Z')} />
        <Steps label="Stages" steps={['Plan', 'Build', 'Ship']} current={i} />
      </li>
    ))}
  </ul>
);

export const numberExamples: readonly Example[] = [
  ...metrics, ...sparklines, ...values, ...bars, ...stages,
  { component: 'Numbers', name: 'in a list', node: <Rows /> },
];
