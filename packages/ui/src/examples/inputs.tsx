// One example per variant and state of the input components (sheet 03 Inputs), with made-up data.
// The self-test, the browser tests and the examples page all draw from this list.
import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { Checkbox, CheckboxGroup, RadioGroup } from '../choice/Choice.tsx';
import { ChoiceChips } from '../choice-chips/ChoiceChips.tsx';
import { Field } from '../field/Field.tsx';
import { SearchField } from '../search-field/SearchField.tsx';
import { searchFieldHtml, type SearchFieldOptions } from '../search-field/tree.ts';
import { Switch } from '../switch/Switch.tsx';
import { Textarea, TextField } from '../text-field/TextField.tsx';
import { emit, type Example } from './actions.tsx';

const LONG = 'Check idempotency keys before retrying webhook deliveries to every connected workspace and its archived projects';
const box = (node: ReactNode) => <div className="ex-input">{node}</div>;
const noop = () => {};

const OWNER = [{ value: 'all', label: 'All' }, { value: 'me', label: 'Me' }, { value: 'agent', label: 'Agent' }];
const DUE = [{ value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue' }, { value: 'today', label: 'Today' }];

/** Checks the key at every keystroke, as a form does after a first failed save. */
function KeyField(): ReactElement {
  const [key, setKey] = useState('ATLAS');
  const error = /^[A-Z]{2,6}$/.test(key) ? undefined : 'Key must be 2 to 6 uppercase letters.';
  return (
    <Field label="Project key" help="Short uppercase key used in task IDs." error={error} required>
      <TextField mono value={key} onChange={(e) => setKey(e.target.value)} />
    </Field>
  );
}

const TASKS = ['Loan report', 'Loan limits', 'Retry failed payouts'];

/** Filters as you type; the box around it stands for a dialog that closes on an Escape nobody handled. */
function TaskSearch(): ReactElement {
  const [text, setText] = useState('');
  const found = TASKS.filter((t) => t.toLowerCase().includes(text.toLowerCase()));
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) emit('dialog closed'); };
  return (
    <div className="ex-input" onKeyDown={onKeyDown}>
      <SearchField label="Search tasks" value={text} results={text ? found.length : undefined} onChange={(e) => { emit(`search:${e.target.value}`); setText(e.target.value); }} />
    </div>
  );
}

/** Saves when pressed: the browser tests end the work with the two buttons. */
function SavingSwitch(): ReactElement {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const end = (failed: boolean) => {
    setBusy(false);
    if (failed) setError(`Could not turn ${on ? 'off' : 'on'}; reverted`);
    else setOn((v) => !v);
  };
  return (
    <div className="ex-stack">
      <Switch label="Nightly report" checked={on} busy={busy} error={error} onChange={(e) => { emit(`switch:${e.target.checked}`); setError(undefined); setBusy(true); }} />
      <Button onClick={() => end(false)}>Saved</Button>
      <Button onClick={() => end(true)}>Failed</Button>
    </div>
  );
}

/** Turns at once and saves behind it: when that fails, the host puts back what is saved. */
function RevertingSwitch(): ReactElement {
  const [saved, setSaved] = useState(true);
  const [on, setOn] = useState(true);
  const [error, setError] = useState<string>();
  return (
    <div className="ex-stack">
      <Switch label="Weekly digest" checked={on} error={error} onChange={(e) => { setOn(e.target.checked); setError(undefined); }} />
      <Button onClick={() => setSaved(on)}>Saved</Button>
      <Button onClick={() => { setOn(saved); setError('Not saved; reverted'); }}>Failed</Button>
    </div>
  );
}

/** What a form sends, in one text. */
export const posted = (form: HTMLFormElement): string => {
  const all: string[] = [];
  new FormData(form).forEach((v, k) => all.push(`${k}=${String(v)}`));
  return all.join('&');
};

/** An uncontrolled group whose options come and go, as they do when a list is loaded again. */
function ChangingOptions(): ReactElement {
  const [options, setOptions] = useState(OWNER);
  return (
    <form className="ex-stack" aria-label="Changing options" onSubmit={(e) => { e.preventDefault(); emit(posted(e.currentTarget)); }}>
      <Field label="Owner" group><RadioGroup name="owner" options={options} onValueChange={(v) => emit(`changed:${v}`)} /></Field>
      <div className="ex-cluster">
        <Button onClick={() => setOptions([{ value: 'nobody', label: 'Nobody' }, ...options])}>Add first</Button>
        <Button onClick={() => setOptions(options.slice(1))}>Remove first</Button>
        <Button type="submit">Post</Button>
      </div>
    </form>
  );
}

/** Its default option comes after the others, as when a list is loaded in two steps. */
function LateDefault(): ReactElement {
  const [options, setOptions] = useState(OWNER.slice(1));
  return (
    <form className="ex-stack" aria-label="Late default" onSubmit={(e) => { e.preventDefault(); emit(posted(e.currentTarget)); }}>
      <Field label="Owner" group><ChoiceChips name="owner" options={options} defaultValue="all" /></Field>
      <div className="ex-cluster">
        <Button onClick={() => setOptions(OWNER)}>Load the default</Button>
        <Button onClick={() => setOptions(OWNER.slice(1))}>Take it away</Button>
        <Button type="reset">Reset</Button>
        <Button type="submit">Post</Button>
      </div>
    </form>
  );
}

/** Every input of this family in one native form, none of them controlled. */
function NativeForm(): ReactElement {
  const title = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    emit(posted(e.currentTarget));
  };
  return (
    <form className="ex-input ex-stack" aria-label="New task" onSubmit={submit}>
      <Field label="Title" required><TextField ref={title} name="title" defaultValue="Retry payouts" /></Field>
      <Field label="Notes"><Textarea name="notes" defaultValue="Two lines" /></Field>
      <SearchField label="Search projects" name="q" defaultValue="atlas" />
      <Field label="Owner" group><ChoiceChips name="owner" options={OWNER} defaultValue="me" /></Field>
      <Field label="View" group><ChoiceChips options={DUE} defaultValue="open" /></Field>
      <Field label="Visibility" group><RadioGroup name="visibility" options={[{ value: 'team', label: 'Team' }, { value: 'private', label: 'Only me' }]} defaultValue="team" /></Field>
      <Field label="Attach" group>
        <CheckboxGroup><Checkbox name="attach" value="log" label="Log" defaultChecked /><Checkbox name="attach" value="picture" label="Picture" /></CheckboxGroup>
      </Field>
      <Field label="Notify me"><Switch name="notify" value="yes" defaultChecked /></Field>
      <div className="ex-cluster"><Button type="submit" variant="primary">Create</Button><Button type="reset">Reset</Button><Button onClick={() => title.current?.focus()}>Edit title</Button></div>
    </form>
  );
}

const field: Example[] = [
  { name: 'help text', node: box(<Field label="Project key" help="Short uppercase key used in task IDs."><TextField mono defaultValue="ATLAS" /></Field>) },
  { name: 'error', node: box(<Field label="Project key" error="Key must be 2 to 6 uppercase letters."><TextField mono defaultValue="atlas-1" /></Field>) },
  { name: 'help, error and required, checked while typing', node: box(<KeyField />) },
  { name: 'native form', node: <NativeForm /> },
  { name: 'long text', node: box(<Field label={LONG} help={LONG} error={LONG}><TextField defaultValue={LONG} /></Field>) },
  { name: 'right to left', node: box(<Field label="שם המשימה (חובה)" help="עד 80 תווים."><TextField defaultValue="דוח שבועי (טיוטה)" /></Field>) },
].map((e) => ({ component: 'Field', ...e }));

const text: Example[] = [
  { name: 'empty', node: box(<><TextField aria-label="Task title" placeholder="Task title" /><Textarea aria-label="Notes" placeholder="Notes for the agent" /></>) },
  { name: 'filled', node: box(<><TextField aria-label="Task title" defaultValue="Retry failed payouts" /><Textarea aria-label="Notes" defaultValue="Check idempotency keys before retrying webhook deliveries." /></>) },
  { name: 'error', node: box(<><Field label="Title" error="Title is required"><TextField placeholder="Task title" /></Field><Field label="Description" error="Description is required"><Textarea /></Field></>) },
  { name: 'disabled', node: box(<><TextField aria-label="Task title" disabled defaultValue="Locked by agent" /><Textarea aria-label="Notes" disabled defaultValue="Generated by ATLAS night-reconcile." /></>) },
  { name: 'read only', node: box(<Field label="Key" help="The key cannot change"><TextField mono readOnly defaultValue="ATLAS" /></Field>) },
  { name: 'long text', node: box(<><TextField aria-label="Task title" defaultValue={LONG} /><Textarea aria-label="Notes" defaultValue={`${LONG}. ${LONG}. ${LONG}.`} /></>) },
].map((e) => ({ component: 'Text field and Textarea', ...e }));

const search = (name: string, { value, ...options }: SearchFieldOptions & { value?: string }): Example => ({
  component: 'Search field', name, node: box(<SearchField {...options} defaultValue={value} />), html: `<div class="ex-input">${searchFieldHtml({ ...options, value })}</div>`,
});

const searches: Example[] = [
  search('empty', { label: 'Search tasks' }),
  search('typing', { label: 'Search tasks', value: 'loan', results: 12 }),
  search('one result', { label: 'Search tasks', value: 'loan', results: 1 }),
  search('no results', { label: 'Search tasks', placeholder: 'Search tasks, keys, notes…', value: 'zebra', results: 0 }),
  search('right to left', { label: 'Search tasks', value: 'דוח שבועי על תשלומים שנכשלו ועל כל סביבות העבודה המחוברות אליהם', results: 3 }),
  search('long text', { label: 'Search every task, mission and roadmap in this workspace', value: LONG, results: 1204 }),
  { component: 'Search field', name: 'filters as you type', node: <TaskSearch /> },
];

const choices: Example[] = [
  { name: 'checkbox states', node: <div className="ex-stack"><Checkbox label="Checked" defaultChecked /><Checkbox label="Unchecked" onChange={(e) => emit(`checkbox:${e.target.checked}`)} /><Checkbox label="Disabled" disabled /><Checkbox label="Disabled, checked" disabled defaultChecked /></div> },
  { name: 'radio states', node: <Field label="Radio states" group><RadioGroup defaultValue="checked" onValueChange={(v) => emit(`radio:${v}`)} options={[{ value: 'checked', label: 'Checked' }, { value: 'unchecked', label: 'Unchecked' }, { value: 'disabled', label: 'Disabled', disabled: true }, { value: 'last', label: 'Last' }]} /></Field> },
  { name: 'checkbox group with an error', node: <Field label="Before you apply" help="Both are needed." error="Confirm both to go on." group><CheckboxGroup><Checkbox label="I reviewed this revision" defaultChecked /><Checkbox label="The files are saved" /></CheckboxGroup></Field> },
  { name: 'radio group with an error', node: <Field label="Visibility" error="Choose who can see it." required group><RadioGroup options={[{ value: 'team', label: 'Team' }, { value: 'private', label: 'Only me' }]} /></Field> },
  { name: 'disabled radio group', node: <RadioGroup aria-label="Visibility" disabled value="team" options={[{ value: 'team', label: 'Team' }, { value: 'private', label: 'Only me' }]} /> },
  { name: 'options that change', node: <ChangingOptions /> },
  { name: 'long text', node: box(<Checkbox label={LONG} />) },
  { name: 'blank and right-to-left labels', node: <RadioGroup aria-label="Labels from data" options={[{ value: 'draft', label: ' ' }, { value: '', label: '' }, { value: 'rtl', label: 'דוח שבועי (טיוטה)' }]} /> },
].map((e) => ({ component: 'Checkbox and Radio', ...e }));

const chips: Example[] = [
  { name: 'group', node: <div className="ex-cluster"><Field label="Owner" group><ChoiceChips options={OWNER} defaultValue="all" onValueChange={(v) => emit(`owner:${v}`)} /></Field><Field label="Due" group><ChoiceChips options={DUE} defaultValue="open" /></Field></div> },
  { name: 'controlled by a host that says no', node: <Field label="Owner" group><ChoiceChips options={OWNER} value="all" onValueChange={(v) => emit(`asked:${v}`)} /></Field> },
  { name: 'disabled', node: <Field label="Due" group><ChoiceChips options={[{ value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue', disabled: true }]} value={null} onValueChange={noop} /></Field> },
  { name: 'all disabled', node: <Field label="Due" group><ChoiceChips disabled options={DUE} defaultValue="open" /></Field> },
  { name: 'a default that comes late', node: <LateDefault /> },
  { name: 'long text', node: box(<Field label="Kind" group><ChoiceChips options={[{ value: 'a', label: LONG }, { value: 'b', label: 'Idea' }]} defaultValue="a" /></Field>) },
].map((e) => ({ component: 'Choice chips', ...e }));

const switches: Example[] = [
  { name: 'on', node: <Switch label="Nightly report" defaultChecked /> },
  { name: 'off', node: <Switch label="Nightly report" onChange={(e) => emit(`plain:${e.target.checked}`)} /> },
  { name: 'busy', node: <Switch label="Nightly report" checked={false} busy onChange={() => emit('busy')} /> },
  { name: 'error', node: <Switch label="Nightly report" checked={false} error="Could not turn on; reverted" onChange={noop} /> },
  { name: 'disabled', node: <Switch label="Nightly report" disabledReason="Managed by workspace policy" onChange={() => emit('disabled')} /> },
  { name: 'disabled while on', node: <Switch label="Nightly report" defaultChecked disabledReason="Managed by workspace policy" /> },
  { name: 'in a field', node: <Field label="Run every night" help="Uses the time zone of the workspace."><Switch defaultChecked /></Field> },
  { name: 'saves when pressed', node: <SavingSwitch /> },
  { name: 'turns at once, goes back on an error', node: <RevertingSwitch /> },
  { name: 'refused in a form', node: <form className="ex-stack" aria-label="Refused" onChange={() => emit('form changed')}><Switch label="Saving" checked={false} busy /><Switch label="Locked" disabledReason="Managed by workspace policy" /><Switch label="Free" /></form> },
  { name: 'long text', node: box(<Switch label="Nightly report" checked={false} error={`Could not turn on; reverted. ${LONG}.`} onChange={noop} />) },
].map((e) => ({ component: 'Switch', ...e }));

export const inputExamples: readonly Example[] = [...field, ...text, ...searches, ...choices, ...chips, ...switches];
