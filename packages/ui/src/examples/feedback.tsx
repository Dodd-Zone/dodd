// One example per kind and state of the feedback and form components (sheet 09 Feedback and 10 Forms), with made-up data.
import { useRef, useState, type FormEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { ChoiceChips } from '../choice-chips/ChoiceChips.tsx';
import { Field } from '../field/Field.tsx';
import { FormRow, FormSection } from '../form-section/FormSection.tsx';
import { Freshness } from '../freshness/Freshness.tsx';
import { freshnessHtml, type FreshnessOptions } from '../freshness/tree.ts';
import { InlineAlert } from '../inline-alert/InlineAlert.tsx';
import { inlineAlertHtml, type AlertSource, type InlineAlertOptions } from '../inline-alert/tree.ts';
import { Row, RowList } from '../row/Row.tsx';
import { SaveBar, type SaveBarProps, type SaveState } from '../save-bar/SaveBar.tsx';
import { TextField, Textarea } from '../text-field/TextField.tsx';
import { TextLink } from '../text-link/TextLink.tsx';
import { Toasts, useToasts, type ToastItem } from '../toast/Toasts.tsx';
import { emit, type Example } from './actions.tsx';
import { ProjectName } from './save-form.tsx';
import { NOW, ZONE } from './status.tsx';

const at = { now: NOW, timeZone: ZONE };
const LONG = 'Could not save the settings of the regional payment gateways, because another program holds the file open; close it and try again, or copy your text first';
const UNBROKEN = 'services/payments/reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter.yaml';
const ARABIC = 'تعذر حفظ الملف (42)';

/** What a page does with toasts. */
function LiveToasts(): ReactElement {
  const { toasts, show, dismiss } = useToasts();
  return (
    <div className="ex-window">
      <div className="ex-line">
        <Button onClick={() => show({ text: 'Copied' })}>Copy</Button>
        <Button onClick={() => show({ text: 'Moved to trash', action: { label: 'Undo', onSelect: () => emit('undo') } })}>Trash</Button>
        <Button onClick={() => show({ tone: 'error', text: 'Could not save' })}>Fail</Button>
      </div>
      <Toasts toasts={toasts} onDismiss={(id) => { emit(`dismiss ${id}`); dismiss(id); }} />
    </div>
  );
}
const toast = (name: string, ...toasts: Omit<ToastItem, 'id'>[]): Example => ({
  component: 'Toast', name, node: <div className="ex-window"><Toasts label={`Messages, ${name}`} toasts={toasts.map((t, id) => ({ ...t, id }))} onDismiss={() => {}} /></div>,
});
const nothing = () => {};
const toasts: Example[] = [
  toast('success', { text: 'Copied' }),
  toast('error', { tone: 'error', text: 'Could not save' }),
  toast('with an action', { text: 'Moved to trash', action: { label: 'Undo', onSelect: nothing } }, { tone: 'error', text: 'Could not send the answer', action: { label: 'Open', onSelect: nothing } }),
  toast('long and missing text', { text: LONG, action: { label: 'Open the settings', onSelect: nothing } }, { tone: 'error', text: UNBROKEN }, { tone: 'error', text: ARABIC }, { text: ' ' }),
  { component: 'Toast', name: 'live', node: <LiveToasts /> },
];

const SOURCES: readonly AlertSource[] = [{ name: 'feeds/bank-b.json', reason: 'timed out after 10 s' }, { name: 'feeds/partner-forms.json' }];
const alert = (name: string, options: InlineAlertOptions): Example => ({
  component: 'Inline alert', name, frame: 'ex-wide', node: <InlineAlert {...(options as object)} tone={options.tone} text={options.text} />, html: inlineAlertHtml(options),
});

/** A read that failed for a part. It fails once more, then all of it is there; the rows it got stay the whole time. */
function PartialRead(): ReactElement {
  const [read, setRead] = useState<'partial' | 'reading' | 'whole'>('partial');
  const tries = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const retry = () => {
    emit('retry');
    setRead('reading');
    (globalThis as { doddRead?: () => void }).doddRead = () => setRead((tries.current += 1) > 1 ? 'whole' : 'partial');
  };
  return (
    <div className="ex-stack">
      {read === 'whole' ? null : <InlineAlert className="ex-full" tone="partial" text="Partner forms read in part: 2 feeds could not be opened." sources={SOURCES} onRetry={retry} retrying={read === 'reading'} focusAfter={list} />}
      <div ref={list} tabIndex={-1} className="ex-full dodd-focus">
        <RowList label="Partner forms">
          <Row title="Tax form of Bank A" href="#a" status="Done" />
          <Row title="Contract of Bank C" href="#c" status="Waiting" />
          {read === 'whole' ? <Row title="Tax form of Bank B" href="#b" status="To do" /> : null}
        </RowList>
      </div>
    </div>
  );
}

/** An error in the place of a page, opened by a button. */
function BrokenPage(): ReactElement {
  const [broken, setBroken] = useState(false);
  if (broken) return <InlineAlert tone="error" text="This page could not be drawn; try again or go back to Overview." takeFocus onRetry={() => { emit('reset'); setBroken(false); }} action={<TextLink href="#overview" label="Overview" kind="page" />} />;
  return <Button onClick={() => setBroken(true)}>Open a broken page</Button>;
}
const alerts: Example[] = [
  alert('info', { tone: 'info', text: 'Scheduled sync runs every 15 minutes; refresh by hand if you need changes sooner.' }),
  alert('warning', { tone: 'warning', text: 'Two ATLAS tasks have no owner; assign one before the next run.' }),
  alert('error', { tone: 'error', text: 'Could not reach the staging runner; check that it is on and try again.' }),
  alert('error from a source', { tone: 'error', text: 'Could not read the job list.', sources: [{ name: 'jobs/index.json', reason: 'not valid JSON, line 12' }] }),
  alert('partial', { tone: 'partial', text: 'Could not read 2 sources; try again or see which ones timed out.', sources: SOURCES }),
  alert('partial, unknown', { tone: 'partial', text: 'The list may be incomplete', sources: null }),
  alert('long and missing text', { tone: 'error', text: `${LONG}: ${UNBROKEN}`, sources: [{ name: UNBROKEN, reason: LONG }, { name: ' ', reason: null }], action: 'since 09:40' }),
  alert('blank', { tone: 'warning', text: ' ' }),
  alert('right to left', { tone: 'error', text: ARABIC }),
  { component: 'Inline alert', name: 'with an action', frame: 'ex-wide', node: <InlineAlert tone="warning" text="The scheduler is off: no job runs until it is on." action={<Button onClick={() => emit('turn on')}>Turn on</Button>} /> },
  { component: 'Inline alert', name: 'retrying', frame: 'ex-wide', node: <InlineAlert tone="error" text="Could not read the job list; try again." onRetry={nothing} retrying /> },
  { component: 'Inline alert', name: 'partial read, live', frame: 'ex-wide', node: <PartialRead /> },
  { component: 'Inline alert', name: 'instead of a page', frame: 'ex-wide', node: <BrokenPage /> },
];

const fresh = (name: string, options: Partial<FreshnessOptions>): Example => {
  const all: FreshnessOptions = { updatedAt: '2026-12-22T10:02:00Z', staleAfter: 30, ...at, ...options };
  return { component: 'Freshness line', name, node: <Freshness {...all} />, html: freshnessHtml(all) };
};
const OLD = '2026-12-22T09:23:00Z';
const freshness: Example[] = [
  fresh('current', {}),
  fresh('just now', { updatedAt: NOW }),
  fresh('refreshing', { refreshing: true }),
  fresh('stale', { updatedAt: OLD }),
  fresh('stale, refreshing', { updatedAt: OLD, refreshing: true }),
  fresh('days old', { updatedAt: '2026-12-17T09:00:00Z' }),
  fresh('unknown', { updatedAt: null }),
  fresh('unknown, refreshing', { updatedAt: 'soon', refreshing: true }),
  fresh('inside a link', { exact: false }),
];

const PRIORITIES = ['P1', 'P2', 'P3'].map((value) => ({ value, label: value }));
const createTask = (
  <FormSection>
    <Field label="Title"><TextField defaultValue="Verify webhook retry backoff limits" /></Field>
    <FormRow>
      <Field label="Priority" group><ChoiceChips options={PRIORITIES} defaultValue="P2" /></Field>
      <Field label="Estimate"><TextField mono defaultValue="2h" /></Field>
    </FormRow>
    <FormRow>
      <Field label="Due" help="A day, such as 24 Dec."><TextField mono defaultValue="24 Dec" /></Field>
      <Field label="Scheduled" error="This day has passed."><TextField mono defaultValue="2 Dec" /></Field>
    </FormRow>
    <Field label="Notes"><Textarea rows={3} defaultValue="Confirm that the backoff stops growing at 15 minutes." /></Field>
  </FormSection>
);
const forms: Example[] = [
  { component: 'Form section', name: 'create a task', frame: 'ex-full', node: <div className="ex-form">{createTask}</div> },
  { component: 'Form section', name: 'create a task, narrow', frame: 'ex-full', node: <div className="ex-phone">{createTask}</div> },
  { component: 'Form section', name: 'with a title', frame: 'ex-full', node: <div className="ex-form"><FormSection title="Identity" note="Shown wherever the project is named."><Field label="Name"><TextField defaultValue="Payments platform" /></Field></FormSection></div> },
  {
    component: 'Form section', name: 'long text', frame: 'ex-full',
    node: <div className="ex-phone"><FormSection title={UNBROKEN} level={3} note={LONG}><FormRow><Field label={LONG} error={UNBROKEN}><TextField /></Field><Field label="Key"><TextField mono /></Field></FormRow></FormSection></div>,
  },
];

const CHANGE = '2 unsaved changes: description, default tab';
const bar = (name: string, props: SaveBarProps): Example => ({ component: 'Save bar', name, frame: 'ex-full', node: <div className="ex-form"><SaveBar onSave={nothing} onDiscard={nothing} onReview={nothing} {...props} /></div> });

/** A form whose save ends as the test says. One field belongs to React, the other to the browser. */
function LiveForm({ name, submits = false }: { name: string; submits?: boolean }): ReactElement {
  const [state, setState] = useState<SaveState>('clean');
  const [title, setTitle] = useState('Payments platform');
  const form = useRef<HTMLFormElement>(null);
  const save = () => {
    emit(`save ${title}`);
    setState('saving');
    (globalThis as { doddSave?: (end: SaveState) => void }).doddSave = setState;
  };
  const discard = () => { emit('discard'); form.current?.reset(); setTitle('Payments platform'); setState('clean'); };
  const changed = () => setState('dirty');
  return (
    <div className="ex-form ex-scroll">
      <form ref={form} id={name} onChange={changed} onSubmit={(e: FormEvent) => { e.preventDefault(); save(); }}>
        <FormSection title={`Form ${name}`}>
          <Field label="Name"><TextField value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Description"><Textarea rows={6} defaultValue="Payouts and refunds" /></Field>
        </FormSection>
      </form>
      <SaveBar state={state} change="1 unsaved change: name" form={submits ? name : undefined} onSave={submits ? undefined : save} onDiscard={discard} onReview={() => emit('review')} savedAt={{ value: NOW, ...at }} />
    </div>
  );
}
/** Saving ends as the test says. */
const send = (name: string) => {
  emit(`save ${name}`);
  return new Promise<'saved' | 'conflict' | 'error'>((end, fail) => { (globalThis as { doddSend?: (how: string) => void }).doddSend = (how) => (how === 'broken' ? fail(new Error(how)) : end(how as 'saved')); });
};
/** So does the comparison. */
const compare = (mine: string) => {
  emit(`compare ${mine}`);
  return new Promise<{ stored: string; chosen: string } | null>((end) => { Object.assign(globalThis, { doddCompare: end }); });
};
const bars: Example[] = [
  bar('clean', { state: 'clean' }),
  bar('dirty', { state: 'dirty', change: CHANGE }),
  bar('dirty, without words', { state: 'dirty' }),
  bar('dirty with a consequence', { state: 'dirty', change: 'Blocked removed; its 14 tasks move to Waiting', warns: true, saveLabel: 'Save changes' }),
  bar('saving', { state: 'saving', change: CHANGE }),
  bar('saved', { state: 'saved', change: CHANGE, savedAt: { value: NOW, ...at } }),
  bar('conflict', { state: 'conflict', change: CHANGE }),
  bar('conflict, nothing to compare', { state: 'conflict', change: CHANGE, onReview: undefined }),
  bar('error', { state: 'error', change: CHANGE }),
  bar('long text', { state: 'error', message: `${LONG}: ${UNBROKEN}`, change: `9 unsaved changes: ${UNBROKEN}, ${LONG}, ${LONG}, ${LONG}`, saveLabel: LONG }),
  bar('right to left', { state: 'conflict', message: ARABIC, change: ARABIC }),
  { component: 'Save bar', name: 'across a page', frame: 'ex-full', node: <SaveBar layout="page" state="dirty" change={CHANGE} saveLabel="Save changes" onSave={nothing} onDiscard={nothing} /> },
  { component: 'Save bar', name: 'live', frame: 'ex-full', node: <LiveForm name="live" /> },
  { component: 'Save bar', name: 'submits its form', frame: 'ex-full', node: <LiveForm name="submits" submits /> },
  { component: 'Save bar', name: 'the form of the README', frame: 'ex-full', node: <div className="ex-form"><ProjectName send={send} compare={compare} /></div> },
];

export const feedbackExamples: readonly Example[] = [...toasts, ...alerts, ...freshness, ...forms, ...bars];
