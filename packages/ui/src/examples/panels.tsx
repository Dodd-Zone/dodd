// One example per form and state of the side panel, the record header, the local tabs and the section header (sheet 07 Detail and decisions), with made-up data.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../button/Button.tsx';
import { Checkbox } from '../choice/Choice.tsx';
import { InlineConfirm } from '../confirm/InlineConfirm.tsx';
import { LocalTabs, TabList, TabPanel } from '../local-tabs/LocalTabs.tsx';
import { localTabsHtml, type LocalTab } from '../local-tabs/tree.ts';
import { Metric } from '../metric/Metric.tsx';
import { metricTree, type MetricOptions } from '../metric/tree.ts';
import { Path } from '../path/Path.tsx';
import { Progress } from '../progress/Progress.tsx';
import { progressTree } from '../progress/tree.ts';
import { RecordHeader, type RecordHeaderProps } from '../record-header/RecordHeader.tsx';
import { recordHeaderHtml } from '../record-header/tree.ts';
import { Row, RowList } from '../row/Row.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { SectionHeader } from '../section-header/SectionHeader.tsx';
import { sectionHeaderHtml, type SectionHeaderOptions } from '../section-header/tree.ts';
import { PanelSection, SidePanel, type PanelState, type SidePanelProps } from '../side-panel/SidePanel.tsx';
import { usePanelForm } from '../side-panel/use-panel-form.ts';
import { Tag } from '../tag/Tag.tsx';
import { tagTree } from '../tag/tree.ts';
import { TextLink } from '../text-link/TextLink.tsx';
import { textLinkTree } from '../text-link/tree.ts';
import { Textarea } from '../text-field/TextField.tsx';
import { Toasts, useToasts } from '../toast/Toasts.tsx';
import { emit, type Example } from './actions.tsx';

const nothing = () => {};
const LONG = 'Preserve the idempotency key of every payout across retries, also when the bank answers after the cut-off time and the worker has been restarted in between by a release';
const UNBROKEN = 'services/payments/reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter.yaml';
const ARABIC = 'إعادة محاولة الدفعات (42)';
const more = (label: string) => <TextLink href="#all" label={label} kind="more" />;

const section = (name: string, options: SectionHeaderOptions, frame = 'ex-wide'): Example => ({ component: 'Section header', name, frame, node: <SectionHeader {...(options as object)} title={options.title} />, html: sectionHeaderHtml(options) });
const sections: Example[] = [
  section('title', { title: 'Recent activity' }),
  { component: 'Section header', name: 'with a link', frame: 'ex-wide', node: <SectionHeader title="Upcoming" action={more('All upcoming')} />, html: sectionHeaderHtml({ title: 'Upcoming', action: textLinkTree({ href: '#all', label: 'All upcoming', kind: 'more' }) }) },
  section('with a count', { title: 'Waiting on me', count: 2, level: 2 }),
  section('the title is the link', { title: 'Active missions', href: '#missions', count: 4 }),
  section('words at the end', { title: 'Checklist', action: '2 of 5' }),
  section('count could not be read', { title: 'Comments', count: null }),
  { component: 'Section header', name: 'long and missing text', frame: 'ex-narrow', node: <SectionHeader title={UNBROKEN} count={1204} action={more('All files of the settlement')} /> },
  section('right to left', { title: ARABIC, count: 3, action: '2 of 5' }, 'ex-narrow'),
];

const REVISION: LocalTab[] = [{ id: 'summary', label: 'Summary' }, { id: 'files', label: 'Compare files' }];
const tabs = (name: string, list: readonly LocalTab[], value: string, frame = 'ex-wide'): Example => ({
  component: 'Local tabs', name, frame,
  node: (
    <LocalTabs id={`tabs-${name.replace(/\W+/g, '-')}`} tabs={list} value={value}>
      <TabList label={`Views, ${name}`} />
      {list.map((tab) => <TabPanel key={tab.id} tab={tab.id}><p className="ex-sentence">{`What ${tab.label.trim() || tab.id} shows`}</p></TabPanel>)}
    </LocalTabs>
  ),
});
const HTML_TABS = { id: 'plain', label: 'Revision view', value: 'files' };
/** The host keeps the open tab, as from its address, and a text that must survive a look at the other tab. */
function LiveTabs(): ReactElement {
  const [tab, setTab] = useState('summary');
  return (
    <LocalTabs tabs={REVISION} value={tab} onValueChange={(next) => { emit(`tab ${next}`); setTab(next); }}>
      <TabList label="Revision view, live" />
      <TabPanel tab="summary"><Textarea aria-label="Note" rows={2} defaultValue="" /></TabPanel>
      <TabPanel tab="files"><p className="ex-sentence">3 files</p></TabPanel>
    </LocalTabs>
  );
}
const localTabs: Example[] = [
  {
    component: 'Local tabs', name: 'two views', frame: 'ex-wide',
    node: <><LocalTabs id="plain" tabs={REVISION} value="files"><TabList label="Revision view" /><TabPanel tab="summary">The summary</TabPanel><TabPanel tab="files">3 files</TabPanel></LocalTabs></>,
    html: localTabsHtml({ ...HTML_TABS, tabs: [{ ...REVISION[0], content: 'The summary' }, { ...REVISION[1], content: '3 files' }] }),
  },
  tabs('one view', REVISION.slice(0, 1), 'summary'),
  tabs('with counts', [{ id: 'open', label: 'Open', count: 12 }, { id: 'done', label: 'Done', count: 0 }, { id: 'all', label: 'All', count: null }], 'open'),
  tabs('long and missing labels', [{ id: 'long', label: LONG }, { id: 'unbroken', label: UNBROKEN }, { id: 'evidence', label: ' ' }, { id: 'ar', label: ARABIC }], 'unbroken', 'ex-narrow'),
  { component: 'Local tabs', name: 'live', frame: 'ex-wide', node: <LiveTabs /> },
];

const METRICS: MetricOptions[] = [
  { label: 'Checkpoints', value: '4 of 9', href: '#checkpoints', note: 'Retries and backoff', layout: 'card' },
  { label: 'Open tasks', value: 7, href: '#tasks', note: '4 of them mine', layout: 'card' },
  { label: 'Waiting on me', value: 1, href: '#review', tone: 'amber', note: '1 decision in Review', layout: 'card' },
];
const cards = METRICS.map((m) => <Metric key={m.label} {...m} />);
const pages = (
  <nav aria-label="Pages of ATLAS" className="ex-nav">
    {['Overview', 'Tasks', 'Missions', 'Roadmaps', 'Context', 'Settings'].map((page, i) => <a key={page} className="dodd-focus" href={`#${page}`} aria-current={i === 0 ? 'page' : undefined}>{page}</a>)}
  </nav>
);
const record = (name: string, props: RecordHeaderProps, frame = 'ex-full'): Example => ({ component: 'Record header', name, frame, node: <RecordHeader {...props} /> });
/** Two missions with the same key; a title is saved as the test says. */
function LiveTitle(): ReactElement {
  const [titles, setTitles] = useState<Record<string, string>>({ one: 'Verify webhook retry backoff limits', two: 'Retry once more' });
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState('one');
  const { toasts, show, dismiss } = useToasts();
  const shown = useRef(record);
  shown.current = record;
  (globalThis as { doddMission?: (record: string) => void }).doddMission = (next) => { setError(null); setRecord(next); };
  const rename = (next: string) => {
    emit(`rename ${next}`);
    setError(null);
    setSaving(record);
    (globalThis as { doddTitle?: (end: string) => void }).doddTitle = (end) => {
      setSaving(null);
      if (end === 'saved') setTitles((before) => ({ ...before, [record]: next }));
      else if (shown.current === record) setError(end);
      else show({ text: end }); // under the title it would be about the other mission
    };
  };
  return (
    <>
      <RecordHeader record={record} recordKey="ATLAS-142" status="Doing" title={titles[record]} onRename={rename} renaming={saving === record} renameError={error} />
      <Toasts toasts={toasts} onDismiss={dismiss} label="Messages of the title" />
    </>
  );
}
const MISSION = { recordKey: 'ATLAS', title: 'Payouts reliability', status: 'Active', facts: ['Started 2 Dec', 'last activity 12 min ago'] };
const headers: Example[] = [
  record('project', { recordKey: 'ATLAS', title: 'Payments platform', status: 'Needs attention', facts: ['Last activity 12 min ago'], aside: <div className="ex-line"><Path path="/srv/atlas/atlas-api" /><Path path="/srv/atlas/atlas-web" /></div>, metrics: cards, tabs: pages }),
  { component: 'Record header', name: 'mission', frame: 'ex-full', node: <RecordHeader {...MISSION} metrics={cards} />, html: recordHeaderHtml({ ...MISSION, metrics: METRICS.map(metricTree) }) },
  { component: 'Record header', name: 'task', frame: 'ex-full', node: <div className="ex-phone"><RecordHeader recordKey="ATLAS-142" status="Doing" title="Verify webhook retry backoff limits" facts={[<Tag key="p" label="P1" />, 'in 3 days']} /></div>, html: `<div class="ex-phone">${recordHeaderHtml({ recordKey: 'ATLAS-142', status: 'Doing', title: 'Verify webhook retry backoff limits', facts: [tagTree({ label: 'P1' }), 'in 3 days'] })}</div>` },
  { component: 'Record header', name: 'with progress', frame: 'ex-full', node: <RecordHeader title="Payments 2027" details={<Progress label="Checkpoints" total={9} done={4} figure="of" showLabel />} />, html: recordHeaderHtml({ title: 'Payments 2027', details: progressTree({ label: 'Checkpoints', total: 9, done: 4, figure: 'of', showLabel: true }) }) },
  record('document', { title: 'Retry policy for partner banks', facts: ['Report', 'updated 21 Dec'], aside: <Button icon="external-link">Open the file</Button> }),
  record('title shown elsewhere', { ...MISSION, hideTitle: true }),
  record('missing data', { recordKey: null, title: ' ', status: null, facts: [null, ' ', false], metrics: [] }),
  record('long text', { recordKey: 'INTERNATIONAL-PAYMENTS-104233', title: `${LONG}, see ${UNBROKEN}`, status: { kind: 'waiting', label: LONG }, facts: [UNBROKEN, LONG], aside: <Path path={`/srv/${UNBROKEN}`} />, metrics: cards, tabs: pages }),
  { component: 'Record header', name: 'long text, narrow', frame: 'ex-full', node: <div className="ex-phone"><RecordHeader recordKey="INTERNATIONAL-PAYMENTS-104233" title={`${LONG}, see ${UNBROKEN}`} status={{ kind: 'waiting', label: LONG }} facts={[UNBROKEN]} onRename={nothing} metrics={cards} /></div> },
  record('right to left', { recordKey: 'ATLAS-7', title: ARABIC, status: 'Waiting', facts: ['Started 2 Dec'] }),
  record('title can be edited', { recordKey: 'ATLAS-142', title: 'Verify webhook retry backoff limits', status: 'Doing', onRename: nothing }),
  record('title could not be saved', { recordKey: 'ATLAS-142', title: 'Verify webhook retry backoff limits', onRename: nothing, renameError: 'Could not save the title: the file is locked' }),
  { component: 'Record header', name: 'title, live', frame: 'ex-full', node: <LiveTitle /> },
];

const CHECKS = ['Confirm the longest retry window', 'Log the last attempt', 'Add a test for the Retry-After header', 'Check the alert threshold', 'Update the soak test'];
const FILES = ['services/payments/retry.ts', 'tests/payments/retry.test.ts'];
const comment = (who: string, when: string, text: string, key: number | string = when) => <li key={key}><span className="ex-by">{who} · {when}</span><span>{text}</span></li>;
const task = (
  <>
    <PanelSection title="Notes and brief" action={<Button variant="quiet">Edit</Button>}><p className="ex-sentence">Confirm that the backoff stops growing at 15 minutes, and that the last attempt is logged before the payload goes to dead-letter storage.</p></PanelSection>
    <PanelSection title="Checklist" action="2 of 5">{CHECKS.map((label, i) => <Checkbox key={label} label={label} defaultChecked={i < 2} />)}</PanelSection>
    <PanelSection title="References" count={2}>{FILES.map((path) => <Path key={path} path={path} />)}</PanelSection>
    <PanelSection title="Comments" count={2}>
      <ul className="ex-comments">{comment('Agent', '14:12', 'The backoff now stops at 900 s; the payment suite is green.')}{comment('Me', '14:28', 'Check whether a 429 honors the header of the bank.')}</ul>
      <Textarea aria-label="Add a comment" rows={2} placeholder="Add a comment…" />
    </PanelSection>
  </>
);
const TASK = { recordKey: 'ATLAS-142', status: 'Doing', title: 'Verify webhook retry backoff limits', facts: ['in 3 days'], fullPage: '#full', onClose: nothing } satisfies Partial<SidePanelProps>;
const remove = <div className="ex-end"><Button variant="destructive" onClick={() => emit('delete')}>Delete</Button></div>;
const decision = (
  <div className="ex-stack">
    <span className="ex-by">The answer goes to ATLAS-142</span>
    <div className="ex-line"><Button variant="primary">Retry at once</Button><Button>Next business day</Button></div>
  </div>
);
/** A panel that stands still on the page: a column in every window, that nobody opened. */
const still = (name: string, props: Omit<Partial<SidePanelProps>, 'form'>, frame = ''): Example => ({
  component: 'Side panel', name, frame: 'ex-full', node: <div className={`ex-still ${frame}`}><SidePanel record={name} form="panel" takeFocus={false} {...TASK} {...props} /></div>,
});

/** The status is a button of the host, in the panel and on a page. */
const changes = <Button onClick={() => emit('change status')}>Active</Button>;
const STATUS_CONTROL = { recordKey: 'ATLAS', title: 'Payouts reliability', facts: ['Started 2 Dec'], status: changes, onRename: () => emit('rename') };
const controls = (
  <div className="ex-stack">
    <div className="ex-still"><SidePanel {...STATUS_CONTROL} record="status" form="panel" takeFocus={false} onClose={() => emit('close')} /></div>
    <RecordHeader className="ex-full" {...STATUS_CONTROL} />
  </div>
);

/** The app of a phone: its top bar with the way back, the record, its tab bar. */
const phone = (name: string, content: ReactNode): Example => ({
  component: 'Side panel', name, frame: 'ex-full',
  node: (
    <div className="ex-app dodd-focus" tabIndex={0} role="group" aria-label={`Phone, ${name}`}>
      <div className="ex-top"><Button variant="quiet" icon="chevron-left">Back</Button><strong>Review</strong></div>
      {content}
      <div className="ex-tabbar"><span>Overview</span><span>Review</span><span>Work</span></div>
    </div>
  ),
});

/** What the test tells the host. These stay from record to record: `hideTitle`; `slow`, each record is read first; `late`, it closes a question a second later; `back`, the record is an entry of the history; `answer`, a text field in the footer; `loaded`, a record the page came with: nobody pressed for it and no row shows it. */
interface Told { state?: PanelState; title?: string; retrying?: boolean; footer?: boolean; field?: boolean; hideTitle?: boolean; slow?: boolean; late?: boolean; back?: boolean; answer?: boolean; loaded?: boolean }
type Live = { doddPanel?: (next: Told) => void };
/** Takes itself away: the panel hears nothing of it. */
function Hint(): ReactElement | null {
  const [there, setThere] = useState(true);
  return there ? <Button variant="quiet" onClick={() => setThere(false)}>Hide this hint</Button> : null;
}
const ROWS = ['Verify webhook retry backoff limits', 'Rotate the staging tokens', 'Check dead-letter alerts', 'Index the nightly logs', 'Update the webhook schema'].map((title, i) => ({ id: `ATLAS-14${i}`, title }));
/** What a page does: a list, the open record in the state of the page instead of its address, and Delete in the footer. */
function BesideAList(): ReactElement {
  const [rows, setRows] = useState(ROWS);
  const [open, setOpen] = useState<string | null>(null);
  const [read, setRead] = useState<Told>({});
  const [asks, setAsks] = useState(false);
  const [stops, setStops] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const form = usePanelForm();
  const { toasts, show, dismiss } = useToasts();
  const shown = read.loaded ? { id: 'ATLAS-139', title: 'Read with the page' } : rows.find((row) => row.id === open);
  (globalThis as Live).doddPanel = (next) => setRead((before) => ({ ...before, ...next }));
  const close = () => { emit('close'); setOpen(null); setAsks(false); };
  const openRow = (id: string) => {
    emit(`open ${id}`);
    if (read.back) history[open ? 'replaceState' : 'pushState'](null, '', `#${id}`);
    setRead(({ hideTitle, slow, late, back, answer }) => ({ hideTitle, slow, late, back, answer, state: slow ? 'loading' : undefined }));
    setOpen(id);
  };
  useEffect(() => {
    if (!read.back) return;
    const onBack = () => setOpen(location.hash.slice(1) || null);
    addEventListener('popstate', onBack);
    return () => removeEventListener('popstate', onBack);
  }, [read.back]);
  /** A host that keeps it elsewhere, such as in the address, closes a question a moment later. */
  const soon = (set: (open: boolean) => void) => (next: boolean) => { if (next || !read.late) set(next); else setTimeout(set, 1000, false); };
  return (
    <div className="ex-split">
      <div ref={list} className="ex-list-of" hidden={form === 'page' && shown !== undefined}>
        <RowList label="Tasks of ATLAS, live">
          {rows.map((row) => (
            <Row
              key={row.id} recordKey={row.id} title={row.title} href={`#${row.id}`} selected={row.id === open}
              linkProps={{ onClick: (e) => { e.preventDefault(); refuseSecondPress(e.nativeEvent); openRow(row.id); } }}
            />
          ))}
        </RowList>
        <Button onClick={() => show({ text: 'Copied' })}>Show a message</Button>
      </div>
      {shown ? (
        <SidePanel
          record={shown.id} recordKey={shown.id} status="Doing" title={read.title ?? shown.title} fullPage="#full" list={list} onClose={close} takeFocus={!read.loaded}
          hideTitle={read.hideTitle} state={read.state} retrying={read.retrying} onRetry={() => { emit('retry'); setRead((before) => ({ ...before, retrying: true })); }} sources={[{ name: 'tasks/ATLAS-142.md', reason: 'timed out after 10 s' }]}
          onRename={(title) => { emit(`rename ${shown.id} ${title}`); setRows((all) => all.map((row) => (row.id === shown.id ? { ...row, title } : row))); }}
          footer={read.footer === false ? undefined : (
            <div className={read.answer ? 'ex-stack' : 'ex-end'}>{read.answer ? <Textarea aria-label="Answer" rows={1} /> : null}<InlineConfirm
              question="Move to trash?" confirmLabel="Move" tone="destructive" layout="stacked" open={asks} onOpenChange={soon(setAsks)} trigger={<Button variant="destructive">Delete</Button>}
              onConfirm={() => { emit(`delete ${shown.id}`); setRows(rows.filter((row) => row !== shown)); setOpen(null); setAsks(false); }}
            /></div>
          )}
        >
          <PanelSection title="Comment">{read.field === false ? null : <Textarea aria-label="Comment" rows={2} />}<div className="ex-line"><Button>Send</Button><Hint /></div></PanelSection>
          {task}
          <PanelSection title="Session"><InlineConfirm question="Stop the session?" confirmLabel="Stop it" open={stops} onOpenChange={soon(setStops)} trigger={<Button>Stop</Button>} onConfirm={() => emit(`stop ${shown.id}`)} /></PanelSection>
        </SidePanel>
      ) : null}
      <Toasts toasts={toasts} onDismiss={dismiss} label="Messages of the panel" />
    </div>
  );
}
/** A menu of the host that draws its items at the end of the page, as the dashboard's pickers do. One that `stays` leaves it open. */
function MenuAtTheEnd({ label, items }: { label: string; items: { name: string; stays?: boolean; act: () => void }[] }): ReactElement {
  const [open, setOpen] = useState(false);
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (open) menu.current?.querySelector('button')?.focus(); }, [open]);
  return (
    <>
      <Button aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>{label}</Button>
      {open ? createPortal(<div ref={menu} id={id} role="menu" aria-label={label} className="ex-at-end">{items.map(({ name, stays, act }) => <button key={name} type="button" role="menuitem" onClick={() => { if (!stays) setOpen(false); act(); }}>{name}</button>)}</div>, document.body) : null}
    </>
  );
}
/** A page without a list opens its record in a sheet, in a wide window too, and another one over that. */
function OverThePage(): ReactElement {
  const [seen, setSeen] = useState(0);
  const [open, setOpen] = useState(false);
  const [linked, setLinked] = useState(false);
  return (
    <>
      <Button onClick={(e) => { refuseSecondPress(e.nativeEvent); setOpen(true); }}>Open ATLAS-142</Button>
      <MenuAtTheEnd label="More of ATLAS-142" items={[{ name: 'Open it', act: () => setOpen(true) }, { name: 'Read it first', act: () => { setTimeout(setOpen, 300, true); } }]} />
      {open ? <SidePanel {...TASK} record="ATLAS-142" form="sheet" onClose={() => { emit('close sheet'); setOpen(false); }} footer={remove}>{task}<PanelSection title="Linked"><Button onClick={(e) => { refuseSecondPress(e.nativeEvent); setLinked(true); }}>Open ATLAS-143</Button><MenuAtTheEnd label={`Actions, ${seen} seen`} items={[{ name: 'Seen', stays: true, act: () => setSeen(seen + 1) }, { name: 'Archive', act: () => setOpen(false) }]} /></PanelSection></SidePanel> : null}
      {linked ? <SidePanel record="ATLAS-143" recordKey="ATLAS-143" title="Rotate the staging tokens" form="sheet" onClose={() => { emit('close linked'); setLinked(false); }} /> : null}
    </>
  );
}

/** Drawn on a press: every browser test loads this page, and most have no use for it. */
function Many(): ReactElement {
  const [shown, setShown] = useState(false);
  if (!shown) return <PanelSection title="References and comments"><Button onClick={() => setShown(true)}>Show all of them</Button></PanelSection>;
  return (
    <>
      <PanelSection title="References" count={40}>{Array.from({ length: 40 }, (_, i) => <Path key={i} path={i % 7 ? `services/payments/retry-${i}.ts` : `/srv/atlas/${i}/${UNBROKEN}`} />)}</PanelSection>
      <PanelSection title="Comments" count={200}><ul className="ex-comments">{Array.from({ length: 200 }, (_, i) => comment(i % 3 ? 'Agent' : 'Me', `${i}`, i % 20 ? 'Ran the payment suite again.' : `${LONG}: ${UNBROKEN}`, i))}</ul></PanelSection>
    </>
  );
}
const NAVIGATION = (
  <LocalTabs id="panel-tabs" tabs={REVISION} value="summary">
    <SidePanel
      record="q12" form="panel" takeFocus={false} status={undefined} title="Should failed payouts retry at once or on the next business day?" fullPage="#full" onClose={nothing}
      facts={[<Tag key="kind" label="Question" />, <TextLink key="by" href="#142" label="Asked by ATLAS-142" />, 'waited 5h']} tabs={<TabList label="Views of the question" />} footer={decision}
    >
      <TabPanel tab="summary">
        <PanelSection title="What is asked"><p className="ex-sentence">Should failed payouts retry at once or on the next business day?</p></PanelSection>
        <PanelSection title="Evidence" count={2}>{FILES.map((path) => <Path key={path} path={path} />)}</PanelSection>
      </TabPanel>
      <TabPanel tab="files"><PanelSection title="Files" count={3} /></TabPanel>
    </SidePanel>
  </LocalTabs>
);
const panels: Example[] = [
  still('task', { children: task, footer: remove }, 'ex-high'),
  { component: 'Side panel', name: 'review, 760px', frame: 'ex-full', node: <div className="ex-still ex-review">{NAVIGATION}</div> },
  still('mission', { recordKey: 'ATLAS', title: 'Payouts reliability', status: 'Active', facts: [], details: <Progress label="Checkpoints" total={9} done={4} figure="of" showLabel />, children: <PanelSection title="Waiting on me"><p className="ex-sentence">Should failed payouts retry at once?</p></PanelSection> }),
  { component: 'Side panel', name: 'status as a control', frame: 'ex-full', node: controls },
  still('loading', { state: 'loading' }),
  still('loading, title not known', { state: 'loading', title: null, recordKey: undefined, status: undefined, facts: undefined }),
  still('missing', { state: 'missing', title: null, status: undefined, facts: undefined, fullPage: undefined }),
  still('failed', { state: 'error', title: null, status: undefined, facts: undefined, message: 'Could not read ATLAS-142; try again.', sources: [{ name: 'tasks/ATLAS-142.md', reason: 'timed out after 10 s' }], onRetry: nothing }),
  still('failed, with what is known', { state: 'error', onRetry: nothing }),
  still('empty record', { title: ' ', recordKey: null, status: null, facts: [], children: <><PanelSection title="Notes and brief"><p className="ex-sentence">No notes</p></PanelSection><PanelSection title="Comments" count={0} /></> }),
  still('long text', { recordKey: 'INTERNATIONAL-PAYMENTS-104233', title: `${LONG}, see ${UNBROKEN}`, facts: [UNBROKEN], onRename: nothing, children: <PanelSection title={UNBROKEN} count={1204} action={more('All files')}><p className="ex-sentence">{UNBROKEN}</p></PanelSection>, footer: remove }),
  still('40 references and 200 comments', { children: <Many />, footer: remove }),
  still('right to left', { title: ARABIC, children: <PanelSection title={ARABIC} count={3} /> }),
  { component: 'Side panel', name: 'page of its own', frame: 'ex-full', node: <SidePanel {...TASK} record="page" form="page" takeFocus={false} onClose={undefined} metrics={cards} footer={decision}>{task}</SidePanel> },
  phone('page on a phone', <SidePanel {...TASK} record="phone" form="page" takeFocus={false} onClose={undefined} footer={decision}>{task}</SidePanel>),
  phone('phone, long record', <SidePanel {...TASK} record="phone long" form="page" takeFocus={false} onClose={undefined} title={`${LONG}, see ${UNBROKEN}`} facts={[UNBROKEN]} footer={decision}><Many /></SidePanel>),
  phone('phone, title in the top bar', <SidePanel {...TASK} record="phone title" form="page" hideTitle takeFocus={false} onClose={undefined}>{task}</SidePanel>),
  { component: 'Side panel', name: 'beside a list, live', frame: 'ex-full', node: <BesideAList /> },
  { component: 'Side panel', name: 'over the page, live', node: <OverThePage /> },
];

export const panelExamples: readonly Example[] = [...panels, ...headers, ...localTabs, ...sections];
