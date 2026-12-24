// One example per variant and state of Select, Multi-select and Combobox (sheet 03 Inputs, 3 to 5), with made-up data.
import { useRef, useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { Combobox } from '../combobox/Combobox.tsx';
import { Field } from '../field/Field.tsx';
import { MultiSelect } from '../multi-select/MultiSelect.tsx';
import { Row, RowList } from '../row/Row.tsx';
import type { ListOption } from '../select/options.ts';
import { Select } from '../select/Select.tsx';
import { emit, type Example } from './actions.tsx';
import { posted } from './inputs.tsx';

const LONG = 'Check idempotency keys before retrying webhook deliveries to every connected workspace and its archived projects';
const named = (...labels: string[]): ListOption[] => labels.map((label) => ({ value: label.toLowerCase(), label }));
const PRIORITY = named('P1', 'P2', 'P3');
const STATUS: ListOption[] = [{ value: '', label: 'All' }, ...named('Open', 'On track', 'On hold', 'Blocked', 'Done')];
const TYPES = named('Task', 'Session', 'Job', 'Decision', 'Mission', 'Inbox');
const PROJECTS: ListOption[] = [
  { value: 'atlas', recordKey: 'ATLAS', label: 'Payments' }, { value: 'nova', recordKey: 'NOVA', label: 'Billing' },
  { value: 'orbit', recordKey: 'ORBIT', label: 'Search' }, { value: 'delta', recordKey: 'DELTA', label: 'Data at rest' },
];
/** 200 records, as a picker of tasks has them. */
const MANY: ListOption[] = Array.from({ length: 200 }, (_, i) => ({ value: `t${i + 1}`, recordKey: `ATLAS-${i + 1}`, label: ['Retry failed payouts', 'Audit key lifetime', 'Backfill tax codes', LONG][i % 4], hint: i % 4 === 1 ? 'Waiting' : undefined }));
/** Open at first, but not on a phone, where its sheet would cover the page. */
const wide = (): boolean => typeof matchMedia === 'function' && matchMedia('(min-width: 761px)').matches;
const box = (node: ReactNode) => <div className="ex-input">{node}</div>;

/** The host holds the value: a filter as in the address of a page. `first` may be what a link brought. */
function Filter({ first, options = STATUS }: { first: string | string[]; options?: ListOption[] }): ReactElement {
  const [value, setValue] = useState(first);
  return <Select label="Status" options={options} value={value} onValueChange={(v) => { emit(`status:${v}`); setValue(v); }} />;
}
function Types({ first }: { first: string[] }): ReactElement {
  const [value, setValue] = useState(first);
  return <MultiSelect label="Type" options={TYPES} value={value} onValueChange={(v) => { emit(`types:${v.join()}`); setValue(v); }} />;
}
function Projects({ first = [] }: { first?: string[] }): ReactElement {
  const [value, setValue] = useState(first);
  return <Field label="Projects" help="Those that take part."><Combobox multiple placeholder="Add project…" options={PROJECTS} value={value} onValueChange={(v) => { emit(`projects:${v.join()}`); setValue(v); }} /></Field>;
}

/** Labels as Create task has them: those in use are offered, and a new one is a word without spaces. */
function Labels(): ReactElement {
  const [value, setValue] = useState(['backend']);
  const word = (text: string) => text.replace(/^#/, '').replace(/\s+/g, '-');
  return <Field label="Labels"><Combobox multiple freeText={word} placeholder="Add label…" options={named('backend', 'bug', 'bug-bash', 'payments')} value={value} onValueChange={(v) => { emit(`labels:${v.join()}`); setValue(v); }} /></Field>;
}

/** The options are read when the list opens for the first time, one more comes later, and a search may find none of them. */
function Arrives({ first }: { first?: string }): ReactElement {
  const [options, setOptions] = useState<ListOption[] | null>(null);
  return (
    <div className="ex-input">
      <Combobox aria-label="Task" defaultValue={first} options={options ?? []} loading={!options} onValueChange={(v) => emit(`task:${v}`)} />
      <div className="ex-cluster">
        <Button onClick={() => setOptions(PROJECTS)}>Loaded</Button>
        <Button onClick={() => setOptions([{ value: 'first', label: 'Added first' }, ...PROJECTS])}>One more</Button>
        <Button onClick={() => setOptions([])}>None</Button>
      </div>
    </div>
  );
}

/** The host closes it, a second after it was opened. */
function HostCloses(): ReactElement {
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    setOpen(next);
    if (next) setTimeout(() => setOpen(false), 1000);
  };
  return <Combobox aria-label="Project" options={PROJECTS} open={open} onOpenChange={change} />;
}

/** A dialog that closes on Escape, with the three in it. */
function InDialog(): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button onClick={() => dialog.current?.showModal()}>Open the dialog</Button>
      <dialog ref={dialog} className="ex-dialog" aria-label="Create task" onClose={() => emit('dialog closed')}>
        <div className="ex-input">
          <Field label="Priority"><Select options={PRIORITY} defaultValue="p2" /></Field>
          <Field label="Type"><MultiSelect options={TYPES} defaultValue={['job']} /></Field>
          <Field label="Project"><Combobox options={PROJECTS} /></Field>
        </div>
      </dialog>
    </>
  );
}

function NativeForm(): ReactElement {
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); emit(posted(e.currentTarget)); };
  return (
    <form className="ex-input" aria-label="New task" onSubmit={submit} onChange={(e) => emit(`form:${(e.target as unknown as HTMLSelectElement).name}`)}>
      <Field label="Priority"><Select name="priority" options={PRIORITY} defaultValue="p2" /></Field>
      <Field label="Status"><Select name="status" options={STATUS} /></Field>
      <Field label="Type"><MultiSelect name="type" options={TYPES} defaultValue={['task', 'job']} /></Field>
      <Field label="Project"><Combobox name="project" options={PROJECTS} defaultValue="nova" /></Field>
      <Field label="Watchers"><Combobox multiple name="watch" options={PROJECTS} defaultValue={['atlas']} /></Field>
      <Select aria-label="Locked" name="locked" disabled options={PRIORITY} defaultValue="p1" />
      <div className="ex-cluster"><Button type="submit" variant="primary">Create</Button><Button type="reset">Reset</Button></div>
    </form>
  );
}

/** For a form that is not around them, which is not sent without a watcher. */
function Elsewhere(): ReactElement {
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); emit(posted(e.currentTarget)); };
  return (
    <div className="ex-input">
      <Field label="Watchers" required><Combobox multiple required form="ex-elsewhere" name="watch" options={PROJECTS} /></Field>
      <Field label="Priority"><Select form="ex-elsewhere" name="priority" options={PRIORITY} defaultValue="p2" /></Field>
      <form id="ex-elsewhere" className="ex-cluster" aria-label="Elsewhere" onSubmit={submit}><Button type="submit" variant="primary">Create</Button><Button type="reset">Reset</Button></form>
    </div>
  );
}

const selects: Example[] = [
  { name: 'closed', node: box(<Select aria-label="Priority" options={PRIORITY} defaultValue="p2" onValueChange={(v) => emit(`priority:${v}`)} />) },
  { name: 'open', node: box(<Select aria-label="Priority" options={PRIORITY} defaultValue="p2" defaultOpen={wide()} />), frame: 'ex-tall' },
  { name: 'nothing chosen', node: box(<Select aria-label="Priority" options={PRIORITY} />) },
  { name: 'in a field', node: box(<Field label="Status" help="What the list shows." error="Choose a status." required><Select options={STATUS.slice(1)} placeholder="Choose a status" /></Field>) },
  { name: 'filter', node: <Filter first="open" /> },
  { name: 'filter at its first value', node: <Filter first={[]} /> },
  { name: 'filter with several values from a link', node: <Filter first={['open', 'blocked']} /> },
  { name: 'filter with a value that no option has', node: <Filter first="archived" /> },
  { name: 'disabled', node: box(<Select aria-label="Priority" disabled options={PRIORITY} defaultValue="p2" />) },
  { name: 'disabled options, keys and hints', node: box(<Select aria-label="Project" options={[...PROJECTS.map((o, i) => ({ ...o, hint: String(9 - i) })), { value: 'old', label: 'Archive', disabled: true }, { value: 'late', label: 'Later' }]} defaultValue="nova" />) },
  { name: 'loading', node: box(<Select aria-label="Project" options={[]} loading />) },
  { name: 'loading, with a value from a link', node: <Select label="Project" options={[]} loading value={['p-1029', 'p-1044']} /> },
  { name: 'no options', node: box(<Select aria-label="Project" options={[]} empty="No projects yet" />) },
  { name: '200 options', node: box(<Select aria-label="Task" options={MANY} defaultValue="t150" onValueChange={(v) => emit(`task:${v}`)} />) },
  { name: 'long text', node: box(<Select aria-label="Task" options={[{ value: 'a', label: LONG }, { value: 'b', label: LONG.replaceAll(' ', '_') }, { value: 'c', label: 'Short' }]} defaultValue="a" />) },
  { name: 'a long filter', node: <Select label="Project" options={[{ value: 'a', label: LONG }]} value="a" /> },
  { name: 'right to left, blank and odd data', node: box(<Select aria-label="Labels from data" options={[{ value: 'rtl', label: 'דוח שבועי (טיוטה)' }, { value: 'draft', label: ' ' }, { value: null as never, label: null as never }, { value: 'draft', label: 'Draft again' }]} defaultValue="rtl" />) },
  { name: 'in a row', node: <RowList label="Tasks"><Row href="#task" title="Retry failed payouts" status="Waiting" actions={<Select label="Priority" options={PRIORITY} defaultValue="p2" onValueChange={(v) => emit(`priority:${v}`)} />} /></RowList>, frame: 'ex-wide' },
  { name: 'native form', node: <NativeForm /> },
  { name: 'in a dialog', node: <InDialog /> },
].map((e) => ({ component: 'Select', ...e }));

const multis: Example[] = [
  { name: 'none', node: <Types first={[]} /> },
  { name: 'some', node: <Types first={['task', 'session', 'decision']} /> },
  { name: 'all', node: <Types first={TYPES.map((t) => t.value)} /> },
  { name: 'open', node: <MultiSelect label="Type" options={TYPES} defaultValue={['task', 'session', 'decision']} defaultOpen={wide()} />, frame: 'ex-taller' },
  { name: 'in a field', node: box(<Field label="Type" help="Leave it empty for all."><MultiSelect options={TYPES} defaultValue={['task', 'session', 'decision', 'mission', 'inbox']} /></Field>) },
  { name: 'disabled', node: <MultiSelect label="Type" disabled options={TYPES} defaultValue={['task']} /> },
].map((e) => ({ component: 'Multi-select', ...e }));

const combos: Example[] = [
  { name: 'nothing chosen', node: box(<Combobox aria-label="Project" options={PROJECTS} onValueChange={(v) => emit(`project:${v}`)} />) },
  { name: 'chosen', node: box(<Field label="Project" help="Where the task belongs."><Combobox options={PROJECTS} defaultValue="atlas" onValueChange={(v) => emit(`project:${v}`)} /></Field>) },
  { name: 'open', node: box(<Combobox aria-label="Project" options={PROJECTS} defaultOpen={wide()} />), frame: 'ex-tall' },
  { name: 'multi', node: box(<Projects first={['atlas', 'orbit']} />) },
  { name: 'required, for a form elsewhere', node: <Elsewhere /> },
  { name: 'in a disabled fieldset', node: <fieldset disabled className="ex-input ex-plain"><Field label="Project"><Combobox options={PROJECTS} defaultValue="nova" /></Field></fieldset> },
  { name: 'multi, nothing chosen', node: box(<Projects />) },
  { name: 'labels, also new ones', node: box(<Labels />) },
  { name: 'free text', node: box(<Field label="Area" help="One of these, or your own."><Combobox freeText options={named('Payments', 'Payouts', 'Search')} defaultValue="Ledger" onValueChange={(v) => emit(`area:${v}`)} /></Field>) },
  { name: 'error', node: box(<Field label="Project" error="Choose a project." required><Combobox options={PROJECTS} /></Field>) },
  { name: 'disabled', node: box(<><Combobox aria-label="Project" disabled options={PROJECTS} defaultValue="atlas" /><Combobox aria-label="Projects" multiple disabled options={PROJECTS} defaultValue={['atlas']} /></>) },
  { name: 'loading, then loaded', node: <Arrives /> },
  { name: 'chosen, options on their way', node: <Arrives first="orbit" /> },
  { name: 'closed by its host', node: box(<HostCloses />) },
  { name: '200 options', node: box(<Combobox aria-label="Task" options={MANY} onValueChange={(v) => emit(`task:${v}`)} />) },
  { name: 'long text', node: box(<Combobox aria-label="Tasks" multiple options={[{ value: 'a', label: LONG }, { value: 'b', label: LONG.replaceAll(' ', '_') }, { value: 'c', label: 'Short' }]} defaultValue={['a', 'b', 'gone from the list']} />) },
].map((e) => ({ component: 'Combobox', ...e }));

export const selectExamples: readonly Example[] = [...selects, ...multis, ...combos];
