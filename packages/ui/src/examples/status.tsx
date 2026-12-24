// One example per variant and state of the status and label components (sheet 04 Status and labels), with made-up data.
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { CountBadge } from '../count-badge/CountBadge.tsx';
import { Key } from '../key/Key.tsx';
import { keyHtml } from '../key/tree.ts';
import { OwnerMark } from '../owner-mark/OwnerMark.tsx';
import { RiskMark } from '../risk-mark/RiskMark.tsx';
import { STATUS_KINDS, STATUS_TONES, statusHtml } from '../status/glyphs.ts';
import { statusOf } from '../status/label.ts';
import { Status } from '../status/Status.tsx';
import { Tag } from '../tag/Tag.tsx';
import { tagHtml, type TagOptions } from '../tag/tree.ts';
import { Time } from '../time/Time.tsx';
import { timeHtml, type TimeOptions } from '../time/tree.ts';
import { WorkingNow } from '../working-now/WorkingNow.tsx';
import { emit, type Example } from './actions.tsx';

/** The moment every example is seen from: Tuesday 22 December 2026, 14:05 in Yerevan. */
export const NOW = '2026-12-22T10:05:00Z';
export const ZONE = 'Asia/Yerevan';
const at = { now: NOW, timeZone: ZONE };

const LONG = 'Waiting for the second reviewer of the payout retry rules to answer';
const WORDS = ['Applied', 'Approved', 'Answered', 'Kept', 'Sent as an issue', 'Rejected', 'Withdrawn', 'On', 'Active', 'Open', 'Returned'];

const line = (children: ReactNode, style?: CSSProperties): ReactElement => <span className="ex-line" style={style}>{children}</span>;
const example = (component: string, name: string, node: ReactElement, html?: string): Example => ({ component, name, node, html });

const statuses: Example[] = [
  ...[...STATUS_KINDS, ...STATUS_TONES].map((kind) => example('Status', kind, <Status kind={kind} />, statusHtml(kind))),
  ...WORDS.map((word) => {
    const { kind, label } = statusOf(word);
    return example('Status', `label ${word}`, <Status kind={kind} label={label} />, statusHtml(kind, { label }));
  }),
  example('Status', 'a word nobody mapped', <Status {...statusOf('Marinating')} />),
  example('Status', 'a word this place maps', <Status {...statusOf('Drifting', { drifting: 'late' })} />),
  example('Status', 'no value', <Status {...statusOf(null)} />),
  example('Status', 'long text', <Status {...statusOf(LONG, { [LONG]: 'waiting' })} />),
];

const badges: Example[] = [
  example('Count badge', 'amber', <CountBadge count={4} label="to review" />),
  example('Count badge', 'coral', <CountBadge count={2} label="failed" tone="coral" />),
  example('Count badge', 'partial', <CountBadge count={12} partial label="to review" />),
  example('Count badge', 'unavailable', <CountBadge count={null} label="to review" />),
  example('Count badge', 'large', <CountBadge count={1204} label="to review" />),
];

const key = (name: string, value: string) => example('Key', name, <Key value={value} />, keyHtml({ value }));
const keys: Example[] = [
  key('task', 'ATLAS-142'),
  key('project', 'ATLAS'),
  key('short', 'NOVA-7'),
  key('long', 'PARTNER-SETTLEMENT-RECONCILIATION-AND-PAYOUTS-10482'),
  example('Key', 'one width in a list', line(<><Key value="ATLAS" /><Key value="NOVA-7" /></>, { '--key-width': '80px' } as CSSProperties)),
];

const tag = (name: string, options: TagOptions) => example('Tag', name, <Tag {...options} />, tagHtml(options));
const tags: Example[] = [
  ...['Lesson', 'Knowledge update', 'Activation', 'Proposal', 'Inbound'].map((label) => tag(`kind ${label}`, { label, kind: 'kind' })),
  ...['Capture', 'MCP', 'Agent'].map((label) => tag(`source ${label}`, { label, kind: 'source' })),
  tag('runner node', { label: 'node', kind: 'runner' }),
  tag('runner agent', { label: 'Agent · claude', kind: 'runner', note: 'spends tokens' }),
  ...['P1', 'P2', 'P3'].map((label) => tag(`priority ${label}`, { label, kind: 'priority' })),
  tag('plain label', { label: 'payments' }),
  tag('long text', { label: 'A label somebody typed that is much longer than a label should ever be' }),
  example('Tag', 'one width in a list', line(<><Tag kind="kind" label="Lesson" /><Tag kind="kind" label="Proposal" /></>, { '--tag-width': '112px' } as CSSProperties)),
];

const marks: Example[] = [
  example('Owner mark', 'me', <OwnerMark owner="me" />),
  example('Owner mark', 'agent', <OwnerMark owner="agent" />),
  example('Owner mark', 'unknown', <OwnerMark owner="somebody" />),
  example('Owner mark', 'agent, read-only', <OwnerMark owner="agent" readOnly />),
  example('Working now', 'live', <WorkingNow href="#session" startedAt="2026-12-22T10:00:40Z" finishedAt={null} {...at} />),
  example('Working now', 'just started', <WorkingNow href="#session" startedAt="2026-12-22T10:04:40Z" {...at} />),
  example('Working now', 'finished', <WorkingNow href="#session" startedAt="2026-12-22T09:00:00Z" finishedAt="2026-12-22T09:53:00Z" {...at} />),
  example('Working now', 'finished, time unknown', <WorkingNow finishedAt="soon" {...at} />),
  example('Working now', 'unknown', <WorkingNow href="#session" startedAt={null} {...at} />),
  example('Risk mark', 'posts publicly', <RiskMark risk="public" />),
  example('Risk mark', 'posted publicly', <RiskMark risk="posted" />),
  example('Risk mark', 'writes outside', <RiskMark risk="outside" />),
];

const time = (name: string, options: Omit<TimeOptions, 'now' | 'timeZone'>) => example('Time', name, <Time {...at} {...options} />, timeHtml({ ...at, ...options }));
const times: Example[] = [
  time('just now', { value: '2026-12-22T10:04:30Z' }),
  time('minutes ago', { value: '2026-12-22T09:53:00Z' }),
  time('hours ago', { value: '2026-12-22T07:00:00Z' }),
  time('yesterday', { value: '2026-12-21T09:20:00Z' }),
  time('days ago', { value: '2026-12-17T09:20:00Z' }),
  time('weeks ago', { value: '2026-12-01T09:20:00Z' }),
  time('months ago', { value: '2026-10-04T09:20:00Z' }),
  time('future', { value: '2026-12-22T13:10:00Z' }),
  time('today', { value: '2026-12-22', format: 'due' }),
  time('due tomorrow', { value: '2026-12-23', format: 'due' }),
  time('in days', { value: '2026-12-25', format: 'due' }),
  time('overdue', { value: '2026-12-19', format: 'due' }),
  time('agenda tomorrow', { value: '2026-12-23', format: 'agenda' }),
  time('date label', { value: '2026-12-24', format: 'agenda' }),
  time('date', { value: '2026-12-24', format: 'date' }),
  time('date in another year', { value: '2025-12-24', format: 'date' }),
  time('clock today', { value: '2026-12-21T23:00:00Z', format: 'clock' }),
  time('clock tomorrow', { value: '2026-12-22T23:00:00Z', format: 'clock' }),
  time('clock on a date', { value: '2026-12-28T04:00:00Z', format: 'clock' }),
  time('clock soon', { value: '2026-12-22T10:23:00Z', format: 'clock' }),
  time('due earlier today', { value: '2026-12-22T07:30:00Z', format: 'due' }),
  time('ago, clocks apart', { value: '2026-12-22T10:08:00Z', format: 'ago' }),
  time('waited', { value: '2026-12-20T08:00:00Z', format: 'waited' }),
  time('inside a link', { value: '2026-12-22T07:00:00Z', exact: false }),
  time('unreadable', { value: 'next Tuesday' }),
  example('Time', 'in a sentence', <p className="ex-sentence">Backed up <Time value="2026-12-22T07:00:00Z" {...at} /> on this computer.</p>),
];

/** Example ids the browser tests press; the link reports itself. */
const live = example('Working now', 'router link', <WorkingNow href="#session" startedAt="2026-12-22T09:00:00Z" {...at} as={(props) => <a {...props} onClick={() => emit('session')} />} />);

export const statusExamples: readonly Example[] = [...statuses, ...badges, ...keys, ...tags, ...marks, live, ...times];
