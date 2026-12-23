// One example per state of the Properties line, the Property chip, the Decision bar and the Applied confirmation (sheet 07 Detail and decisions), with made-up data.
import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { InlineConfirm } from '../confirm/InlineConfirm.tsx';
import { AppliedConfirmation, type AppliedConfirmationProps } from '../applied-confirmation/AppliedConfirmation.tsx';
import { DecisionBar, type DecisionBarProps, type DecisionChoice, type DecisionState } from '../decision-bar/DecisionBar.tsx';
import { PropertiesLine } from '../properties/PropertiesLine.tsx';
import { PropertyChip, type PropertyChipProps, type PropertyOption, type PropertyState } from '../properties/PropertyChip.tsx';
import { RecordHeader } from '../record-header/RecordHeader.tsx';
import { Select } from '../select/Select.tsx';
import { SidePanel } from '../side-panel/SidePanel.tsx';
import { LinkButton } from '../link-button/LinkButton.tsx';
import { emit, type Example } from './actions.tsx';

const nothing = () => {};
const LONG = 'Preserve the idempotency key of every payout across retries, also when the bank answers after the cut-off time';

const TASK_STATUS: PropertyOption[] = [
  { value: 'todo', label: 'To do', status: 'todo' }, { value: 'doing', label: 'Doing', status: 'running' }, { value: 'waiting', label: 'Waiting', status: 'waiting' }, { value: 'done', label: 'Done', status: 'done' },
];
const OWNER: PropertyOption[] = [{ value: 'me', label: 'Me' }, { value: 'agent', label: 'Agent' }];
const PRIORITY: PropertyOption[] = [{ value: 'p1', label: 'P1' }, { value: 'p2', label: 'P2' }, { value: 'p3', label: 'P3' }];
const PROJECT: PropertyOption[] = [{ value: 'atlas', recordKey: 'ATLAS', label: 'Payments' }, { value: 'nova', recordKey: 'NOVA', label: 'Billing' }];
/** The mission's own words: only a change that others notice is asked about. */
const MISSION_STATUS: PropertyOption[] = [
  { value: 'draft', label: 'Draft', status: 'todo' },
  { value: 'active', label: 'Active', status: 'active' },
  { value: 'on-hold', label: 'On hold', status: 'waiting', confirm: { question: 'Put this mission on hold? Its 3 tasks stay open.', confirmLabel: 'Put on hold' } },
  { value: 'complete', label: 'Complete', status: 'done', confirm: { question: 'Complete this mission? It leaves the active list.', confirmLabel: 'Complete' } },
];

const line = (name: string, node: ReactElement, frame = ''): Example => ({ component: 'Properties line', name, frame, node });
const READ_ONLY = (
  <PropertiesLine label="Properties of ATLAS-142, read-only">
    <PropertyChip label="Status" value="Doing" />
    <PropertyChip label="Owner" value="Agent" />
    <PropertyChip label="Priority" value="P1" mono />
    <PropertyChip label="Due" value="24 Dec" />
    <PropertyChip label="Project" value="ATLAS" mono />
  </PropertiesLine>
);
/** What a page does with a task of the owner: it keeps each value and saves at once. */
function Editable({ of }: { of: string }): ReactElement {
  const [task, setTask] = useState<Record<string, string>>({ status: 'doing', owner: 'me', priority: 'p1', project: 'atlas' });
  const chip = (id: string, label: string, options: PropertyOption[], more: Partial<PropertyChipProps> = {}) => (
    <PropertyChip label={label} value={task[id]} options={options} onChoose={(value, from) => { emit(`${id} ${from} ${value}`); setTask({ ...task, [id]: value }); }} {...more} />
  );
  return (
    <PropertiesLine label={`Properties of ${of}`}>
      {chip('status', 'Status', TASK_STATUS)}
      {chip('owner', 'Owner', OWNER)}
      {chip('priority', 'Priority', PRIORITY, { mono: true })}
      <PropertyChip label="Due" value="24 Dec" />
      {chip('project', 'Project', PROJECT, { text: task.project === 'atlas' ? 'ATLAS' : 'NOVA', mono: true })}
    </PropertiesLine>
  );
}
const lines: Example[] = [
  line('read-only', READ_ONLY),
  line('editable', <Editable of="ATLAS-143" />),
  line('one could not be saved', (
    <PropertiesLine label="Properties of ATLAS-144">
      <PropertyChip label="Status" value="doing" options={TASK_STATUS} onChoose={nothing} />
      <PropertyChip label="Owner" value="me" options={OWNER} onChoose={nothing} state="failed" message="Could not save the owner: the file is locked" onRetry={() => emit('retry owner')} />
      <PropertyChip label="Priority" value="p1" options={PRIORITY} onChoose={nothing} mono />
    </PropertiesLine>
  ), 'ex-wide'),
  line('missing and long values', (
    <PropertiesLine label="Properties without values">
      <PropertyChip label="Status" value={null} kind="unknown" text="Unknown" />
      <PropertyChip label="Owner" value={null} options={OWNER} onChoose={nothing} />
      <PropertyChip label="Mission" value={LONG} />
      <PropertyChip label="Next step" value="long" options={[{ value: 'long', label: LONG }]} onChoose={nothing} />
    </PropertiesLine>
  ), 'ex-narrow'),
];

const chip = (name: string, props: Partial<PropertyChipProps>, frame = ''): Example => ({
  component: 'Property chip', name, frame, node: <PropertyChip label="Status" value="active" options={MISSION_STATUS} onChoose={nothing} {...props} />,
});
type Live = { doddStatus?: (next: { value?: string; state?: PropertyState; message?: string; record?: string; readOnly?: boolean }) => void };
/** The status of a mission, in its panel or on its page. The test says how each change ends. */
function LiveStatus({ children }: { children: (status: ReactElement) => ReactElement }): ReactElement {
  const [now, setNow] = useState<{ value: string; state: PropertyState; next?: string; message?: string; record: string; readOnly?: boolean }>({ value: 'draft', state: 'idle', record: 'payouts' });
  (globalThis as Live).doddStatus = (next) => setNow((before) => ({ ...before, ...next }));
  const save = (next: string) => setNow((before) => ({ ...before, state: 'saving', next, message: undefined }));
  return children(
    <PropertyChip
      label="Status" value={now.value} options={MISSION_STATUS} state={now.state} next={now.next} message={now.message} record={now.record}
      onChoose={now.readOnly ? undefined : (value, from) => { emit(`status ${from} ${value}`); save(value); }}
      onRetry={() => { emit(`retry ${now.next}`); save(now.next!); }}
    />,
  );
}
/** The status, the properties and a question that the host holds do not say whose they are: the panel does. */
function NextRecord(): ReactElement {
  const [record, setRecord] = useState('ATLAS-145');
  const [asks, setAsks] = useState(false);
  (globalThis as { doddNext?: (record: string) => void }).doddNext = setRecord;
  return (
    <div className="ex-still">
      <SidePanel
        record={record} form="panel" takeFocus={false} recordKey="ATLAS" title="Payouts reliability" facts={['Started 2 Dec']} onClose={() => emit('close')}
        status={<PropertyChip label="Status" value="active" options={MISSION_STATUS} onChoose={(value) => emit(`panel ${record} ${value}`)} />} details={<Editable of={record} />}
        aside={<InlineConfirm question="Archive it?" confirmLabel="Archive now" open={asks} onOpenChange={setAsks} trigger={<Button>Archive</Button>} onConfirm={() => emit(`archive ${record}`)} />}
      />
    </div>
  );
}
const chips: Example[] = [
  chip('closed', {}),
  chip('saving', { state: 'saving', next: 'on-hold' }),
  chip('failed', { state: 'failed', message: 'Could not save the status: the file is locked', onRetry: () => emit('retry') }, 'ex-wide'),
  chip('changed elsewhere', { value: 'complete', state: 'changed' }, 'ex-wide'),
  chip('read-only', { onChoose: undefined }),
  {
    component: 'Property chip', name: 'status of a mission, live', frame: 'ex-full',
    node: <LiveStatus>{(status) => <RecordHeader recordKey="ATLAS" title="Payouts reliability" status={status} facts={['Started 2 Dec', 'last activity 12 min ago']} />}</LiveStatus>,
  },
  {
    component: 'Property chip', name: 'in a panel', frame: 'ex-full',
    node: <NextRecord />,
  },
];

const REVIEWED = [{ id: 'reviewed', label: 'I reviewed this revision' }];
const LESSON: DecisionChoice[] = [
  { id: 'approve', label: 'Approve', effect: 'Delivered to every session', tone: 'primary', needs: ['reviewed'] },
  { id: 'decline', label: 'Decline', effect: 'The change is dropped' },
  { id: 'changes', label: 'Ask for changes', effect: 'The note goes to the agent', tone: 'quiet', needsNote: true },
];
const QUESTION: DecisionChoice[] = [
  { id: 'once', label: 'Retry at once', effect: 'The answer goes to ATLAS-142', tone: 'primary' },
  { id: 'next', label: 'Next business day', effect: 'The answer goes to ATLAS-142' },
  { id: 'other', label: 'Other answer', effect: 'What you write goes to ATLAS-142', field: { label: 'Another answer', placeholder: 'Write another answer…' } },
  { id: 'dismiss', label: 'Dismiss', effect: 'The question is withdrawn', tone: 'quiet', confirm: 'Withdraw this question? ATLAS-142 goes on without an answer.' },
];
const PROPOSAL: DecisionChoice[] = [
  { id: 'merge', label: 'Merge', effect: 'It becomes a part of “Prefer idempotency keys”', tone: 'primary' },
  { id: 'task', label: 'Make a task', effect: 'A task in this workspace' },
  { id: 'reject', label: 'Reject', effect: 'It is not offered again', tone: 'destructive', confirm: 'Reject this proposal? It is not offered again.' },
];
const NOTE = { label: 'Note', placeholder: 'Optional note…' };
const decision = (name: string, props: Partial<DecisionBarProps>, frame = 'ex-wide'): Example => ({
  component: 'Decision bar', name, frame, node: <DecisionBar label={`Decision, ${name}`} choices={LESSON} checks={REVIEWED} note={NOTE} onDecide={(d) => emit(`${name}: ${JSON.stringify(d)}`)} {...props} />,
});
/** The revision moves on after the bar was drawn. */
function Moved(): ReactElement {
  const [revision, setRevision] = useState('r4');
  useEffect(() => setRevision('r5'), []);
  return <DecisionBar label="Decision, stale" choices={LESSON} checks={REVIEWED} note={NOTE} onDecide={nothing} revision={revision} revisionLabel={revision} revisionNote="An agent updated this change" />;
}

const QUEUE = ['verify-before-claiming', 'confirm-webhook-signatures', 'prefer-idempotency-keys'];
type LiveBar = { doddDecision?: (next: { state?: DecisionState; message?: string; revision?: string }) => void };
/** What Review does: one waiting item after the other in the panel. The test says how each decision ends. */
function LiveReview(): ReactElement {
  const [at, setAt] = useState(0);
  const [now, setNow] = useState<{ state: DecisionState; message?: string; revision: string }>({ state: 'open', revision: 'r4' });
  (globalThis as LiveBar).doddDecision = (next) => setNow((before) => ({ ...before, ...next }));
  const waiting = QUEUE.length - 1 - at;
  const next = (how: string) => {
    if (!waiting) return;
    emit(how);
    setAt(at + 1);
    setNow({ state: 'open', revision: 'r1' });
  };
  return (
    <div className="ex-still">
      <SidePanel
        record={QUEUE[at]} form="panel" takeFocus={at > 0} title={QUEUE[at]} facts={['Lesson change']} onClose={() => emit('close')}
        footer={(
          <DecisionBar
            revision={now.revision} revisionLabel={now.revision} revisionNote="An agent updated this change" onReview={(r) => emit(`review ${r}`)}
            choices={[...LESSON.slice(0, 1), { ...LESSON[1], tone: 'destructive', confirm: 'Decline this change? It is dropped.' }, LESSON[2]]} checks={REVIEWED} note={NOTE} state={now.state} message={now.message}
            onDecide={(d) => { emit(`${d.choice} ${d.revision} ${d.checks.join()} ${d.note}`.trim()); setNow({ ...now, state: 'busy', message: undefined }); }}
            onCheck={() => emit('check')}
            after={{ waiting, onNext: () => next('next'), onAnnounced: () => next('by itself'), action: <LinkButton href="#overview" label="Back to Overview" /> }}
          />
        )}
      />
    </div>
  );
}
/** A host that asks something of its own before it says `busy`. The test says when the work on each decision is over, and what the state is. */
function LateBusy(): ReactElement {
  const [state, setState] = useState<DecisionState>('open');
  const host = globalThis as { doddWorked?: (() => void)[]; doddLate?: (state: DecisionState) => void };
  host.doddLate = setState;
  return (
    <DecisionBar
      label="Decision, late busy" choices={LESSON} checks={REVIEWED} note={NOTE} state={state}
      onDecide={async (d) => { emit(`late ${d.choice}`); await new Promise<void>((done) => { (host.doddWorked ??= []).push(done); }); }}
    />
  );
}
const decisions: Example[] = [
  decision('open', {}),
  decision('question', { choices: QUESTION, checks: undefined, note: undefined }),
  { component: 'Decision bar', name: 'in a narrow place', frame: 'ex-full', node: <div className="ex-phone"><DecisionBar label="Decision, narrow" choices={LESSON} checks={REVIEWED} note={NOTE} onDecide={nothing} /></div> },
  decision('needs more of the host', { choices: PROPOSAL, checks: undefined, note: undefined, children: <div className="ex-input"><Select label="Merge into" defaultValue="keys" options={[{ value: 'keys', label: 'Prefer idempotency keys' }]} /></div> }),
  decision('question about a note', { choices: [{ ...LESSON[2], tone: undefined, confirm: 'Send it back to the agent?' }, LESSON[1]], checks: undefined }),
  decision('blocked', { choices: [{ ...LESSON[0], blocked: 'Needs core 0.66' }, LESSON[1]], checks: undefined, note: undefined }),
  decision('busy', { state: 'busy', revisionLabel: 'r4' }),
  decision('applied', { state: 'applied', message: 'Applied: verify-before-claiming is now delivered to every session', after: { waiting: 3, onNext: () => emit('next') } }),
  decision('already applied', { state: 'already', after: { waiting: 1, onNext: () => emit('next') } }),
  { component: 'Decision bar', name: 'stale', frame: 'ex-wide', node: <Moved /> },
  decision('failed', { state: 'failed', message: 'Could not apply this decision: the store is busy' }),
  { component: 'Decision bar', name: 'a host that is late', frame: 'ex-wide', node: <LateBusy /> },
  decision('uncertain', { state: 'uncertain', onCheck: () => emit('check') }),
  { component: 'Decision bar', name: 'long and missing words', frame: 'ex-full', node: <div className="ex-phone"><DecisionBar label="Decision, long" choices={[{ id: 'a', label: LONG, effect: LONG, tone: 'primary', needs: ['long'] }, { id: 'b', label: ' ', effect: ' ' }]} checks={[{ id: 'long', label: LONG }]} onDecide={nothing} /></div> },
  { component: 'Decision bar', name: 'review, live', frame: 'ex-full', node: <LiveReview /> },
];

const applied = (name: string, props: Partial<AppliedConfirmationProps>, frame = 'ex-wide'): Example => ({ component: 'Applied confirmation', name, frame, node: <AppliedConfirmation text="Weekly report now runs on Mondays" {...props} /> });
const confirmations: Example[] = [
  applied('applied', {}),
  applied('next item', { waiting: 3, onNext: () => emit('next') }),
  applied('already applied', { text: '', already: true }),
  applied('end of queue', { text: 'The answer went to ATLAS-142', waiting: 0, action: <LinkButton href="#overview" label="Back to Overview" /> }),
  applied('long text', { text: LONG, waiting: 12, onNext: nothing }, 'ex-narrow'),
];

export const decisionExamples: readonly Example[] = [...lines, ...chips, ...decisions, ...confirmations];
