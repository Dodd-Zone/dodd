// One example per state of the Properties line, the Property chip, the Decision bar and the Applied confirmation (sheet 07 Detail and decisions), with made-up data.
import { useState, type ReactElement } from 'react';
import { PropertiesLine } from '../properties/PropertiesLine.tsx';
import { PropertyChip, type PropertyChipProps, type PropertyOption, type PropertyState } from '../properties/PropertyChip.tsx';
import { RecordHeader } from '../record-header/RecordHeader.tsx';
import { SidePanel } from '../side-panel/SidePanel.tsx';
import { emit, type Example } from './actions.tsx';

const nothing = () => {};
const LONG = 'Preserve the idempotency key of every payout across retries, also when the bank answers after the cut-off time';

const TASK_STATUS: PropertyOption[] = [
  { value: 'todo', label: 'To do', kind: 'todo' }, { value: 'doing', label: 'Doing', kind: 'running' }, { value: 'waiting', label: 'Waiting', kind: 'waiting' }, { value: 'done', label: 'Done', kind: 'done' },
];
const OWNER: PropertyOption[] = [{ value: 'me', label: 'Me' }, { value: 'agent', label: 'Agent' }];
const PRIORITY: PropertyOption[] = [{ value: 'p1', label: 'P1' }, { value: 'p2', label: 'P2' }, { value: 'p3', label: 'P3' }];
const PROJECT: PropertyOption[] = [{ value: 'atlas', recordKey: 'ATLAS', label: 'Payments' }, { value: 'nova', recordKey: 'NOVA', label: 'Billing' }];
/** The mission's own words: only a change that others notice is asked about. */
const MISSION_STATUS: PropertyOption[] = [
  { value: 'draft', label: 'Draft', kind: 'todo' },
  { value: 'active', label: 'Active', kind: 'active' },
  { value: 'on-hold', label: 'On hold', kind: 'waiting', confirm: { question: 'Put this mission on hold? Its 3 tasks stay open.', confirmLabel: 'Put on hold' } },
  { value: 'complete', label: 'Complete', kind: 'done', confirm: { question: 'Complete this mission? It leaves the active list.', confirmLabel: 'Complete' } },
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
    node: <div className="ex-still"><SidePanel record="chip" form="panel" takeFocus={false} recordKey="ATLAS" title="Payouts reliability" status={<PropertyChip label="Status" value="active" options={MISSION_STATUS} onChoose={(value) => emit(`panel ${value}`)} />} facts={['Started 2 Dec']} details={<Editable of="ATLAS-145" />} onClose={() => emit('close')} /></div>,
  },
];

export const decisionExamples: readonly Example[] = [...lines, ...chips];
