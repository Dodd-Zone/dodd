// One example per kind and state of what stands around the rows (sheets 06 Lists and 06 Rows), with made-up data.
import { useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Checkbox } from '../choice/Choice.tsx';
import { ChoiceChips } from '../choice-chips/ChoiceChips.tsx';
import { EmptyState } from '../empty-state/EmptyState.tsx';
import { emptyStateHtml, type EmptyStateOptions } from '../empty-state/tree.ts';
import { Menu } from '../menu/Menu.tsx';
import { Row, RowList } from '../row/Row.tsx';
import { SearchField } from '../search-field/SearchField.tsx';
import { ShowMore } from '../show-more/ShowMore.tsx';
import { showMoreHtml, type ShowMoreOptions } from '../show-more/tree.ts';
import { Skeleton } from '../skeleton/Skeleton.tsx';
import { skeletonHtml, type SkeletonOptions } from '../skeleton/tree.ts';
import { TextField } from '../text-field/TextField.tsx';
import { RegisterToolbar, type RegisterToolbarProps, type ToolbarFilter } from '../toolbar/RegisterToolbar.tsx';
import { emit, type Example } from './actions.tsx';

const full = (component: string, name: string, node: ReactElement, html?: string): Example => ({ component, name, node, html, frame: 'ex-full' });
const options = (...labels: string[]) => labels.map((label) => ({ value: label.toLowerCase(), label }));
const OWNERS = options('All', 'Me', 'Agent');
const STATES = options('Open', 'Overdue', 'Today');

/** Stands for the Select of the inputs family: its value is in its text. */
function Pick({ name, value, onChange, from }: { name: string; value: string; onChange: (value: string) => void; from: { value: string; label: string }[] }): ReactElement {
  return (
    <select className="ex-select" aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>
      {from.map((o) => <option key={o.value} value={o.value}>{`${name}: ${o.label}`}</option>)}
    </select>
  );
}

const TASKS = [
  { id: 'ATLAS-142', title: 'Retry failed payouts', owner: 'me', state: 'open' },
  { id: 'ATLAS-143', title: 'Audit idempotency key TTL', owner: 'agent', state: 'overdue' },
  { id: 'NOVA-7', title: 'Backfill invoice tax codes', owner: 'agent', state: 'today' },
];

/** A register as a page would build it: the values are here, the toolbar only shows and reports them. */
function Register({ choose = false, ...rest }: Partial<RegisterToolbarProps> & { choose?: boolean }): ReactElement {
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('all');
  const [due, setDue] = useState('open');
  const [sort, setSort] = useState('due');
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const active = Number(owner !== 'all') + Number(due !== 'open');
  const shown = TASKS.filter((t) => (owner === 'all' || t.owner === owner) && (due === 'open' || t.state === due) && t.title.toLowerCase().includes(query.toLowerCase()));
  const filters: ToolbarFilter[] = [
    { id: 'owner', label: 'Owner', control: <Pick name="Owner" value={owner} onChange={setOwner} from={OWNERS} />, chips: <ChoiceChips options={OWNERS} value={owner} onValueChange={setOwner} /> },
    { id: 'due', label: 'Due', control: <Pick name="Due" value={due} onChange={setDue} from={STATES} />, chips: <ChoiceChips options={STATES} value={due} onValueChange={setDue} /> },
  ];
  const clear = () => { setQuery(''); setOwner('all'); setDue('open'); emit('cleared'); };
  return (
    <div className="ex-register">
      <RegisterToolbar
        label="Filter tasks" search={<SearchField label="Search tasks" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />}
        filters={filters} sort={<Pick name="Sort" value={sort} onChange={setSort} from={options('Due', 'Updated')} />}
        active={active} onClear={active || query ? clear : undefined} shown={shown.length} total={TASKS.length}
        action={<Button variant="primary" onClick={() => emit('create')}>Create task</Button>}
        onSelect={choose ? () => setPicked([]) : undefined}
        selection={picked && {
          count: picked.length,
          children: <Button variant="destructive" onClick={() => { emit(`reject ${picked.length}`); setPicked(null); }}>{`Reject ${picked.length}`}</Button>,
          onCancel: () => { setPicked(null); emit('cancelled'); },
        }}
        {...rest}
      />
      <RowList label="Tasks" layout={{ key: 96, status: 96 }}>
        {shown.map((t) => (
          <Row
            key={t.id} recordKey={t.id} title={t.title} href={`#${t.id.toLowerCase()}`} status="To do" selected={picked?.includes(t.id)}
            lead={picked && <Checkbox className="ex-mark" label={`Choose ${t.id}`} checked={picked.includes(t.id)} onChange={(e) => setPicked(e.currentTarget.checked ? [...picked, t.id] : picked.filter((id) => id !== t.id))} />}
          />
        ))}
      </RowList>
    </div>
  );
}

const choice = (name: string) => <Pick name={name} value="all" onChange={() => {}} from={options('All')} />;
const search = <SearchField label="Search tasks" placeholder="Search tasks, keys, notes…" />;
const more = <Menu items={[{ id: 'settings', label: 'Task settings', icon: 'settings' }]} onSelect={() => {}} />;
const create = <Button variant="primary">Create task</Button>;
const three = ['Project', 'Owner', 'Status'].map((name) => ({ id: name, control: choice(name) }));
const noop = () => {};
const toolbars: Example[] = [
  full('Register toolbar', 'flat', <RegisterToolbar label="Filter tasks" search={search} filters={three} sort={choice('Sort')} shown={24} total={61} action={create} more={more} />),
  full('Register toolbar', 'box', <RegisterToolbar label="Filter documents" variant="box" search={search} filters={three} sort={choice('Sort')} active={1} onClear={noop} shown={12} total={128} />),
  full('Register toolbar', 'in use', <Register />),
  full('Register toolbar', 'in use, narrow', <div className="ex-phone"><Register /></div>),
  full('Register toolbar', 'with choosing', <Register choose />),
  full('Register toolbar', 'without a search', <Register search={undefined} />),
  full('Register toolbar', 'choosing several', (
    <RegisterToolbar label="Filter review" search={search} selection={{ count: 2, onCancel: noop, children: <><TextField aria-label="Reason" placeholder="Reason (sent to the agents)" className="ex-reason" /><Button variant="destructive">Reject 2</Button></> }} />
  )),
  full('Register toolbar', 'choosing several, narrow', (
    <div className="ex-phone"><RegisterToolbar label="Filter review" selection={{ count: 2, onCancel: noop, children: <><TextField aria-label="Reason" placeholder="Reason (sent to the agents)" className="ex-reason" /><Button variant="destructive">Reject 2</Button></> }} /></div>
  )),
  full('Register toolbar', 'counts that can not be read', <RegisterToolbar label="Filter notes" search={search} filters={three.slice(0, 1)} shown={18} total={null} />),
];

/** The rows come after a moment, and there are two pages. */
function Pages(): ReactElement {
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const load = () => { emit('more'); setLoading(true); setTimeout(() => { setLoading(false); setPage((n) => n + 1); }, 150); };
  return (
    <>
      <RowList label="History">{Array.from({ length: page * 2 }, (_, i) => <Row key={i} title={`Answer ${i + 1}`} href={`#answer-${i + 1}`} />)}</RowList>
      <ShowMore count={2} state={page === 3 ? 'end' : loading ? 'loading' : 'idle'} onMore={load} />
    </>
  );
}
const showMore = (name: string, o: ShowMoreOptions): Example => ({ component: 'Show more', name, node: <ShowMore {...o} onMore={noop} />, html: showMoreHtml(o) });
const empty = (name: string, o: EmptyStateOptions, action?: string): Example =>
  ({ component: 'Empty state', name, frame: 'ex-wide', node: <EmptyState {...o} action={action && <Button>{action}</Button>} />, html: emptyStateHtml({ ...o, action }) });
const skeleton = (name: string, o: SkeletonOptions): Example => full('Loading skeleton', name, <Skeleton {...o} />, skeletonHtml(o));

export const listExamples: readonly Example[] = [
  ...toolbars,
  showMore('idle', { count: 50 }), showMore('loading', { count: 50, state: 'loading' }), showMore('end', { state: 'end' }), showMore('without a number', {}),
  full('Show more', 'three pages', <Pages />),
  empty('filtered', { text: 'No tasks match these filters' }, 'Clear filters'),
  empty('nothing yet', { text: 'No reports yet' }),
  empty('long and unbroken', { text: 'reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter_and_send_the_report has no records in this project, and nothing was filed under it before' }, 'Show the records of every project'),
  skeleton('rows', { label: 'Loading tasks' }), skeleton('task', { label: 'Loading tasks', layout: 'task', rows: 3 }), skeleton('project', { label: 'Loading projects', layout: 'project', rows: 2, note: true }), skeleton('agenda', { label: 'Loading the agenda', layout: 'agenda', rows: 2 }), skeleton('mission', { label: 'Loading missions', layout: 'mission', rows: 2 }), skeleton('roadmap', { label: 'Loading roadmaps', layout: 'roadmap', rows: 2 }), skeleton('step', { label: 'Loading the steps', layout: 'step', rows: 2 }),
  ...(['task', 'project', 'agenda', 'mission', 'roadmap', 'step'] as const).map((layout) => full('Loading skeleton', `${layout}, narrow`, <div className="ex-phone"><Skeleton label="Loading" layout={layout} rows={2} note={layout === 'project'} /></div>)),
];
