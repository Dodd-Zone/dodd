// One example per variant and state of Colour field and Editable collection (sheet 03 Inputs, 11 and 12), with made-up data.
import { useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { ColourField } from '../colour-field/ColourField.tsx';
import { EditableCollection, type CollectionItem, type EditableCollectionProps } from '../editable-collection/EditableCollection.tsx';
import { Field } from '../field/Field.tsx';
import { Select } from '../select/Select.tsx';
import { emit, type Example } from './actions.tsx';
import { posted } from './inputs.tsx';

const box = (node: ReactNode) => <div className="ex-input">{node}</div>;

function ColourForm(): ReactElement {
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); emit(posted(e.currentTarget)); };
  return (
    <form className="ex-input" aria-label="Branding" onSubmit={submit}>
      <Field label="Colour" help="For the mark of the project."><ColourField name="colour" defaultValue="#3DDC97" /></Field>
      <div className="ex-cluster"><Button type="submit" variant="primary">Save</Button><Button type="reset">Reset</Button></div>
    </form>
  );
}

const colours: Example[] = [
  { name: 'empty', node: box(<ColourField aria-label="Colour" onValueChange={(v) => emit(`colour:${v}`)} />) },
  { name: 'chosen', node: box(<ColourField aria-label="Colour" defaultValue="#3DDC97" onValueChange={(v) => emit(`colour:${v}`)} />) },
  { name: 'no colour', node: box(<ColourField aria-label="Colour" defaultValue="teal" />) },
  { name: 'as dark as the field', node: box(<ColourField aria-label="Colour" defaultValue="#0b0f10" />) },
  { name: 'disabled', node: box(<ColourField aria-label="Colour" defaultValue="#3DDC97" disabled />) },
  { name: 'native form', node: <ColourForm /> },
].map((e) => ({ component: 'Colour field', ...e }));

interface StatusItem { id: string; name: string; group: string; usedBy?: string; replacement?: string }
const STATUSES: StatusItem[] = [
  { id: 'backlog', name: 'Backlog', group: 'unstarted' },
  { id: 'doing', name: 'Doing', group: 'started' },
  { id: 'blocked', name: 'Blocked', group: 'blocked', usedBy: '14 tasks' },
  { id: 'done', name: 'Done', group: 'completed' },
];
const GROUPS = ['Unstarted', 'Started', 'Blocked', 'Completed'].map((label) => ({ value: label.toLowerCase(), label }));

/** The host keeps the list. `keeps` leaves one that is replaced in it until everything is saved. */
function Statuses({ first = STATUSES, keeps = false, ...rest }: { first?: StatusItem[]; keeps?: boolean } & Partial<EditableCollectionProps>): ReactElement {
  const [items, setItems] = useState(first);
  const [gone, setGone] = useState<StatusItem[]>([{ id: 'archived', name: 'Archived', group: 'completed' }]);
  const [added, setAdded] = useState(0);
  const set = (id: string, part: Partial<StatusItem>) => setItems(items.map((i) => (i.id === id ? { ...i, ...part } : i)));
  const shown: CollectionItem[] = items.map(({ group, ...item }) => ({
    ...item,
    error: !item.name.trim() ? 'Give it a name.' : items.some((i) => i.id !== item.id && i.name === item.name) ? 'Another status has this name.' : undefined,
    fields: <Select aria-label={`Category of ${item.name || 'the new one'}`} options={GROUPS} value={group} onValueChange={(next) => set(item.id, { group: next })} />,
  }));
  return (
    <EditableCollection
      label="Statuses"
      noun="status"
      items={shown}
      removed={gone}
      onAdd={() => { setAdded(added + 1); setItems([...items, { id: `new-${added}`, name: '', group: 'unstarted' }]); }}
      onRename={(id, name) => set(id, { name })}
      onMove={(id, to) => {
        emit(`move:${id}:${to}`);
        const others = items.filter((i) => i.id !== id);
        setItems([...others.slice(0, to), ...items.filter((i) => i.id === id), ...others.slice(to)]);
      }}
      onRemove={(id, replacement) => {
        emit(`remove:${id}:${replacement}`);
        if (keeps && replacement) return set(id, { replacement });
        setGone([...gone, ...items.filter((i) => i.id === id)]);
        setItems(items.filter((i) => i.id !== id));
      }}
      onRestore={(id) => {
        emit(`restore:${id}`);
        const back = gone.filter((i) => i.id === id);
        if (!back.length) return set(id, { replacement: undefined });
        setGone(gone.filter((i) => i.id !== id));
        setItems([...items, ...back]);
      }}
      {...rest}
    />
  );
}

/** Enter in a name sends the form around it. */
function StatusForm(): ReactElement {
  return (
    <form aria-label="Task settings" onSubmit={(e) => { e.preventDefault(); emit('sent'); }}>
      <Statuses hideLabel />
      <Button type="submit" variant="primary">Save</Button>
    </form>
  );
}

const LONG = 'A status with a very long name that somebody wrote to say everything about it at once';
const same = (id: string, name: string): StatusItem => ({ id, name, group: 'started' });
const collections: Example[] = [
  { name: 'statuses', node: <Statuses />, frame: 'ex-wide' },
  { name: 'replaced when it is saved', node: <Statuses keeps first={STATUSES.map((i) => (i.id === 'blocked' ? { ...i, replacement: 'backlog' } : i))} />, frame: 'ex-wide' },
  { name: 'errors and a long name', node: <Statuses hideLabel first={[same('a', ''), same('b', 'Doing'), same('c', 'Doing'), same('d', LONG)]} />, frame: 'ex-wide' },
  { name: 'in a form', node: <StatusForm />, frame: 'ex-wide' },
  { name: 'none', node: <Statuses first={[]} removed={[]} />, frame: 'ex-wide' },
  { name: 'only to read', node: <EditableCollection label="Priorities" noun="priority" items={[{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }]} />, frame: 'ex-wide' },
].map((e) => ({ component: 'Editable collection', ...e }));

export const fieldExamples: readonly Example[] = [...colours, ...collections];
