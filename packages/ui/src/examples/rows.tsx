// One example per kind and state of the rows and lists (sheets 06 Rows and 06 Lists), with made-up data.
import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactElement } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { Checkbox } from '../choice/Choice.tsx';
import { CopyButton } from '../copy/CopyButton.tsx';
import { Disclosure, GroupHeader } from '../disclosure/Disclosure.tsx';
import { disclosureHtml, groupHeaderHtml, type DisclosureOptions, type GroupHeaderOptions } from '../disclosure/tree.ts';
import { Button } from '../button/Button.tsx';
import { Menu } from '../menu/Menu.tsx';
import { AgendaRow, MissionRow, ProjectRow, RoadmapRow, TaskRow, type TaskRowProps } from '../row/presets.tsx';
import { Row, RowFact, RowList, type RowProps } from '../row/Row.tsx';
import { rowListHtml, type RowListOptions, type RowOptions } from '../row/tree.ts';
import { SidePanel } from '../side-panel/SidePanel.tsx';
import { Switch } from '../switch/Switch.tsx';
import { emit, type Example } from './actions.tsx';
import { NOW, ZONE } from './status.tsx';

const at = { now: NOW, timeZone: ZONE };
/** Stands for the host's router link: it reports instead of leaving the page. */
const Go = (props: ComponentProps<'a'>): ReactElement => <a {...props} onClick={(e) => { props.onClick?.(e); emit(`open ${props.href}`); }} />;
const full = (component: string, name: string, node: ReactElement, html?: string): Example => ({ component, name, node, html, frame: 'ex-full' });

/** The same rows in both forms. */
const both = (name: string, rows: readonly RowOptions[], list: Partial<RowListOptions> = {}): Example => {
  const options = { label: 'Tasks', ...list };
  return full('Row', name, <RowList {...options}>{rows.map((row, i) => <Row key={i} {...(row as RowProps)} />)}</RowList>, rowListHtml({ ...options, rows }));
};

const RETRY: RowOptions = { recordKey: 'ATLAS-142', title: 'Retry failed payouts', href: '#atlas-142', status: 'Doing' };
const LONG = 'Add idempotency key checks before retrying failed payout webhooks across regional payment gateways, and write down which of them answer a repeated call with an error';
const UNBROKEN = 'reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter_and_send_the_report';

/** Everything beside the link is a target of its own. */
function Controls(): ReactElement {
  const [on, setOn] = useState(true);
  return (
    <RowList label="Jobs">
      <Row
        as={Go} href="#nightly" recordKey="ATLAS" title="Nightly backup" status="On" linkProps={{ id: 'nightly-link', onClick: () => emit('host click') }}
        lead={<Checkbox label="Pick" onChange={(e) => emit(`picked ${e.currentTarget.checked}`)} />}
        note={<>Archives the workspace, asked by <RowFact text="Weekly improve" href="#requester" as={Go} /></>}
        meta={[<RowFact text="2 waiting" href="#waiting" tone="attention" as={Go} />, 'Daily at 02:00']}
        actions={(
          <>
            <Switch label="Nightly backup" checked={on} onChange={(e) => { setOn(e.currentTarget.checked); emit(`switched ${e.currentTarget.checked}`); }} />
            <CopyButton value="backup-nightly" label="Copy name" write={async () => emit('copied')} />
            <Menu items={[{ id: 'run', label: 'Run now', icon: 'player-play' }]} onSelect={(id) => emit(`menu ${id}`)} />
          </>
        )}
      />
    </RowList>
  );
}

/** A native select, a button that is words after its press, and a menu that stays open while the row changes. */
function Changing(): ReactElement {
  const [saved, setSaved] = useState(false);
  const [broken, setBroken] = useState(false);
  const pick = (name: string) => <select className="ex-select" aria-label={name}><option>P1</option><option>P2</option></select>;
  return (
    <RowList label="Drafts">
      <Row as={Go} href="#draft" title="Payout retry draft" status="Waiting" meta={[pick('Priority')]}
        actions={<>{pick('Phase')}{saved ? <span className="ex-saved">Saved</span> : <Button className="ex-saved" onClick={() => { setSaved(true); emit('saved'); }}>Save</Button>}</>} />
      <Row as={Go} href="#changing" title="Refund flow draft" status={broken ? undefined : 'Waiting'} progress={broken ? null : { label: 'Checks', total: 3, done: 1 }} fault={broken ? "File can't be read" : null}
        actions={<Menu label="Draft actions" items={[{ id: 'open', label: 'Open', icon: 'external-link' }]} onSelect={() => {}} onOpenChange={(open) => { if (open) setTimeout(() => setBroken(true), 50); }} />} />
    </RowList>
  );
}

/** A list for the browser tests, drawn when asked for as a server sends it, then taken over. Every third row has no time. */
function Many(): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  const root = useRef<Root>(null);
  const draw = (count: number) => {
    const list = (
      <RowList label={`${count} roadmap rows`} layout="mission">
        {Array.from({ length: count }, (_, i) => (
          <MissionRow key={i} {...at} as={Go} recordKey={`N-${i + 1}`} title={`Stream ${i + 1}`} href={`#n-${i + 1}`} status="Active"
            progress={{ total: 332, done: 70, running: 12, waiting: 3 }} lastActivity={i % 3 === 1 ? null : '2026-12-22T09:53:00Z'}
            waiting={i ? undefined : { count: 2, href: '#n-waiting' }} actions={i ? undefined : <Switch label="Watch stream 1" />} />
        ))}
      </RowList>
    );
    root.current?.unmount();
    place.current!.innerHTML = renderToString(list);
    root.current = hydrateRoot(place.current!, list, { onRecoverableError: (e) => console.error(e) });
  };
  return (
    <div>
      <div className="ex-cluster">{[10, 500].map((count) => <Button key={count} onClick={() => draw(count)}>{`Draw ${count} rows`}</Button>)}</div>
      <div ref={place} />
    </div>
  );
}

/** Rows that open a sheet, which takes the focus and gives it back. The host moves the focus down the list with the arrow key. */
function Opens(): ReactElement {
  const [open, setOpen] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const down = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown') return;
    e.preventDefault();
    const links = [...list.current!.querySelectorAll<HTMLElement>('[data-part=title]')];
    links[links.indexOf(e.target as HTMLElement) + 1]?.focus();
  };
  return (
    <div ref={list} onKeyDown={down}>
      <RowList label="Missions that open" layout="mission">
        {[1, 2, 3].map((n) => (
          <MissionRow key={n} {...at} recordKey={`O-${n}`} title={`Opens ${n}`} href={`#o-${n}`} selected={open === n} progress={{ total: 9, done: 4 }}
            lastActivity="2026-12-22T09:53:00Z" linkProps={{ onClick: (e) => { e.preventDefault(); setOpen(n); } }} />
        ))}
      </RowList>
      {open ? <SidePanel record={`O-${open}`} title={`Opens ${open}`} form="sheet" list={list} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

const rows: Example[] = [
  both('states', [
    RETRY,
    { ...RETRY, recordKey: 'ATLAS-161', title: 'Audit ledger reconciliation', href: '#atlas-161', selected: true },
    { recordKey: 'NOVA-7', title: 'Backfill invoice tax codes', href: '#nova-7', status: 'Running', readOnly: true },
    { recordKey: null, title: 'Decide fraud vendor · no task yet' },
    { title: 'Broken task file: T-0142.md', recordKey: null, fault: "File can't be read" },
  ]),
  both('every slot', [
    { ...RETRY, lead: 'Tomorrow', note: 'Payouts, refunds and bank connectors', meta: ['Me', 'due tomorrow'], progress: { label: 'Checkpoints', total: 8, done: 5, running: 1 }, actions: 'P1' },
    { recordKey: 'NOVA', title: 'A row with fewer of them', href: '#nova', meta: [null, 'due today'], status: 'Waiting' },
  ]),
  both('odd data', [
    { title: LONG, recordKey: 'ATLAS-158', href: '#long', status: 'Waiting', meta: ['Me', 'due tomorrow'] },
    { title: UNBROKEN, recordKey: 'ATLAS-159', href: '#unbroken', status: 'Marinating since the last review of the payout rules', meta: ['Me', UNBROKEN] },
    { title: ' ', recordKey: undefined, href: '#blank', status: null, meta: [null, null] },
    { title: 'مراجعة الدفعات (42)', recordKey: 'ATLAS-160', href: '#rtl', status: 'Done', meta: ['Agent', ''] },
    { title: 'Broken task file: T-0151.md', recordKey: 'T-0151', fault: 'The front matter is not valid: a mapping entry has the wrong indentation at line 7, column 12, and the title holds a colon that needs quotes' },
    { title: 'An address that is refused', recordKey: 'ATLAS-162', href: 'javascript:alert(1)', status: 'To do', meta: ['Me', 'due tomorrow'] },
  ]),
  full('Row', 'with controls', <Controls />),
  full('Row', 'controls that change', <Changing />),
  full('Row', 'many rows', <Many />),
  full('Row', 'rows that open', <Opens />),
  {
    component: 'Row', name: 'controls in a clickable box',
    node: <div className="ex-line" onClick={() => emit('box pressed')}><Checkbox label="Pick this one" /><Switch label="Keep it on" defaultChecked /><span>beside them</span></div>,
  },
];

const TASKS: readonly Omit<TaskRowProps, 'now' | 'timeZone'>[] = [
  { recordKey: 'ATLAS-143', title: 'Audit idempotency key TTL in webhook worker', owner: 'agent', due: '2026-12-19', priority: 'P1', status: 'Waiting' },
  { recordKey: 'ATLAS-148', title: 'Verify dead-letter queue alert threshold', owner: 'me', due: '2026-12-22', priority: 'P2', status: 'To do' },
  { recordKey: 'ATLAS-142', title: 'Retry failed payouts after bank timeout', owner: 'me', due: '2026-12-25', priority: 'P1', status: 'Doing', selected: true },
  { recordKey: 'ATLAS-154', title: 'Add 429 Retry-After header unit tests', owner: 'me', priority: 'P2', status: 'To do' },
  { recordKey: 'ATLAS-157', title: 'Normalize regional gateway error codes', owner: 'agent', due: '2026-12-27', status: 'To do', readOnly: true },
  { recordKey: null, title: 'Broken task file: T-0142.md', owner: null, status: null, fault: "File can't be read" },
];
const NOVA: typeof TASKS = [
  { recordKey: 'NOVA-7', title: 'Backfill invoice tax codes', owner: 'agent', due: '2026-12-22', priority: 'P1', status: 'Doing' },
  { recordKey: 'NOVA-12', title: 'Export the tax ledger summary', owner: 'me', due: '2026-12-29', priority: 'P3', status: 'To do' },
];
const taskList = (label: string, tasks: typeof TASKS) => (
  <RowList label={label} layout="task">
    {tasks.map((task, i) => <TaskRow key={i} as={Go} href={task.fault ? null : `#${String(task.recordKey).toLowerCase()}`} {...task} {...at} />)}
  </RowList>
);

const count = (n: number | null, href: string, partial?: string) => ({ count: n, href, partial });
const projects = (
  <RowList label="Projects" layout="project">
    <ProjectRow {...at} as={Go} recordKey="ATLAS" title="Payments platform" description="Payouts, refunds and bank connectors" href="#atlas" status="Needs attention" lastActivity="2026-12-22T09:53:00Z"
      open={count(9, '#open')} overdue={count(1, '#overdue')} dueToday={count(2, '#today')} decisions={count(2, '#decisions')} />
    <ProjectRow {...at} as={Go} recordKey="HELIX" title="Identity service" description="Sign-in, sessions and tokens" href="#helix" status="On track" lastActivity="2026-12-22T05:00:00Z"
      open={count(15, '#open')} overdue={count(0, '#overdue')} dueToday={count(1, '#today')} decisions={count(1, '#decisions')} />
    <ProjectRow {...at} as={Go} recordKey="ORBIT" title="Webhook relay" description="A task file of this one is damaged" href="#orbit" status="Unknown" lastActivity="2026-12-21T05:00:00Z"
      open={count(4, '#open', 'A task file can’t be read')} overdue={count(0, '#overdue', 'A task file can’t be read')} dueToday={{ count: 1, partial: 'A task file can’t be read' }} decisions={count(0, '#decisions')} />
    <ProjectRow {...at} as={Go} recordKey="KITE" title="Partner portal" href="#kite" status="Quiet"
      open={count(null, '#open')} overdue={count(null, '#overdue')} dueToday={count(0, '#today')} decisions={count(0, '#decisions')} />
  </RowList>
);
const agenda = (
  <RowList label="Coming up" layout="agenda">
    <AgendaRow {...at} as={Go} date="2026-12-23" recordKey="ATLAS-142" title="Retry failed payouts" owner="me" href="#atlas-142" status="Doing" />
    <AgendaRow {...at} as={Go} date="2026-12-24" recordKey="NOVA-7" title="Backfill invoice tax codes" owner="agent" href="#nova-7" status="Running" />
    <AgendaRow {...at} as={Go} date="2026-12-24" recordKey="ATLAS" title="Step 3 · Idempotent webhooks" href="#step-3" status="Waiting" />
  </RowList>
);
const missions = (
  <RowList label="Missions" layout="mission">
    <MissionRow {...at} as={Go} recordKey="ATLAS" title="Payouts reliability" href="#payouts" status="Active" progress={{ total: 9, done: 4 }} selected
      session={{ startedAt: '2026-12-22T09:53:00Z', href: '#session' }} lastActivity="2026-12-22T09:53:00Z" waiting={count(1, '#waiting')} />
    <MissionRow {...at} as={Go} recordKey="ZEPHYR" title="Docs refresh" href="#docs" status="Active" progress={{ total: 120, done: 80, blocked: 2 }} lastActivity="2026-12-17" waiting={count(0, '#waiting')} />
    <MissionRow {...at} as={Go} recordKey="ORBIT" title="Webhook replays" href="#replays" status="Active" progress={{ total: 6, done: 2 }} lastActivity="2026-12-21" waiting={{ count: 2, partial: 'Questions can’t be read' }} />
    <MissionRow {...at} as={Go} recordKey="LUMEN" title="Search speed" href="#search" status={null} progress={{ total: null }} waiting={count(null, '#waiting')} />
  </RowList>
);
const roadmaps = (
  <RowList label="Roadmaps" layout="roadmap">
    <RoadmapRow {...at} as={Go} recordKey="ATLAS" title="Payments 2027" href="#payments" status="Active" progress={{ total: 56, done: 23, running: 8, waiting: 6 }} streams={5} warning="Drifting: 3 steps" lastActivity="2026-12-22T09:53:00Z" />
    <RoadmapRow {...at} as={Go} recordKey="NOVA" title="E-invoicing pilot" href="#pilot" status="Draft" progress={{ total: 10 }} streams={2} lastActivity="2026-12-21" />
    <RoadmapRow {...at} as={Go} recordKey="HELIX" title="Sign-in without passwords" href="#sign-in" status="Complete" progress={{ total: 18, done: 18 }} streams={1} lastActivity="2026-12-04" />
    <RoadmapRow {...at} title="Broken roadmap file: kite.json" recordKey="KITE" progress={{ total: null }} streams={null} fault="File can't be read" />
    <RoadmapRow {...at} as={Go} recordKey={null} title={LONG} href="#long" status={null} progress={{ total: null }} streams={null} />
  </RowList>
);
const presets: Example[] = [
  full('Row preset', 'task', taskList('Tasks', TASKS)),
  full('Row preset', 'project', projects),
  full('Row preset', 'agenda', agenda),
  full('Row preset', 'mission', missions),
  full('Row preset', 'roadmap', roadmaps),
  ...([['task', taskList('Tasks', TASKS)], ['project', projects], ['agenda', agenda], ['mission', missions], ['roadmap', roadmaps]] as const).map(([name, node]) => (
    { component: 'Row preset', name: `${name}, narrow`, node: <div className="ex-phone">{node}</div>, frame: 'ex-full' })),
];

const HIDDEN = '<p class="ex-sentence">Target: rules/verify-before-claiming.md</p>';
const hidden = <p className="ex-sentence">Target: rules/verify-before-claiming.md</p>;
const fold = (name: string, options: DisclosureOptions, open = false): Example => ({
  component: 'Disclosure', name, frame: 'ex-wide',
  node: <Disclosure {...(options as object)} label={options.label} defaultOpen={open} onOpenChange={(next) => emit(`${name} ${next ? 'open' : 'closed'}`)}>{hidden}</Disclosure>,
  html: disclosureHtml({ ...options, content: HIDDEN, open }),
});
const group = (name: string, options: GroupHeaderOptions): Example => ({
  component: 'Group header', name, frame: 'ex-wide',
  node: <GroupHeader {...options}>{hidden}</GroupHeader>, html: groupHeaderHtml({ ...options, content: HIDDEN }),
});

/** The host decides: it refuses to open the first one, and closes the second from outside. */
function HostControlled(): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <div className="ex-cluster">
      <div className="ex-phone"><Disclosure label="Stays closed" open={false} onOpenChange={(next) => emit(`asked ${next}`)}>{hidden}</Disclosure></div>
      <div className="ex-phone"><Disclosure label="Closed by its content" open={open} onOpenChange={setOpen}><Button onClick={() => setOpen(false)}>Close from inside</Button></Disclosure></div>
    </div>
  );
}

/** The server's HTML, opened by the reader before React takes it over. */
function Early(): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fold = <Disclosure label="Opened early">{hidden}</Disclosure>;
    place.current!.innerHTML = disclosureHtml({ label: 'Opened early', content: HIDDEN });
    place.current!.querySelector('details')!.open = true;
    const root = hydrateRoot(place.current!, fold);
    return () => { setTimeout(() => root.unmount()); };
  }, []);
  return <div ref={place} />;
}

const folds: Example[] = [
  fold('closed', { label: 'Revision details', detail: 'r4 · 2 files' }),
  fold('open', { label: 'Revision details', detail: 'r4 · 2 files', level: 3 }, true),
  fold('long and missing text', { label: ' ', detail: UNBROKEN, count: null }),
  { component: 'Disclosure', name: 'opened before the script', node: <Early />, frame: 'ex-wide' },
  { component: 'Disclosure', name: 'the host decides', node: <HostControlled />, frame: 'ex-full' },
];
const groups: Example[] = [
  group('work left', { label: 'ATLAS', mono: true, count: 9, level: 2, progress: { total: 13, done: 4, running: 2, waiting: 2 } }),
  group('finished, so folded', { label: 'NOVA', mono: true, count: 8, progress: { total: 8, done: 8 } }),
  group('second level', { label: 'Learning loop', count: 4, nested: true, progress: { total: 4, done: 2 } }),
  group('read time', { label: 'Support mail', count: 9, note: 'read 4 min ago' }),
  group('read in part', { label: 'Partner forms', count: null, note: 'read in part', warns: true }),
  full('Group header', 'groups of tasks', (
    <div>
      <GroupHeader label="ATLAS" mono count={6} level={2} progress={{ total: 13, done: 4, running: 2, waiting: 1 }}>{taskList('Tasks of ATLAS', TASKS)}</GroupHeader>
      <GroupHeader label="NOVA" mono count={2} level={2} progress={{ total: 10, done: 3, running: 1 }}>{taskList('Tasks of NOVA', NOVA)}</GroupHeader>
      <GroupHeader label="ORBIT" mono count={0} level={2} progress={{ total: 12, done: 12 }}>{hidden}</GroupHeader>
    </div>
  )),
  { component: 'Group header', name: 'groups of tasks, narrow', frame: 'ex-full', node: <div className="ex-phone"><GroupHeader label="NOVA" mono count={2} progress={{ total: 10, done: 3, running: 1 }}>{taskList('Tasks of NOVA', NOVA)}</GroupHeader></div> },
];

export const rowExamples: readonly Example[] = [...rows, ...presets, ...folds, ...groups];
