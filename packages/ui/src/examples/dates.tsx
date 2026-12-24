// One example per variant and state of Date picker and Time picker (sheet 03 Inputs, 7 and 8), with made-up data and a day that stands still.
import { useRef, useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { DatePicker, type DatePickerProps } from '../date-picker/DatePicker.tsx';
import { Field } from '../field/Field.tsx';
import { TimePicker } from '../time-picker/TimePicker.tsx';
import { emit, type Example } from './actions.tsx';
import { posted } from './inputs.tsx';

const TODAY = '2026-12-20';
/** Open at first, but not on a phone, where its sheet would cover the page. */
const wide = (): boolean => typeof matchMedia === 'function' && matchMedia('(min-width: 761px)').matches;
const box = (node: ReactNode) => <div className="ex-input">{node}</div>;
const Day = (props: DatePickerProps) => <DatePicker today={TODAY} onValueChange={(v) => emit(`date:${v}`)} {...props} />;

/** The host holds the value, saves each change and may bring another one while somebody types. */
function Saved(): ReactElement {
  const [due, setDue] = useState<string | null>('2026-12-24');
  return (
    <div className="ex-input">
      <Day label="Due" value={due} onValueChange={(v) => { emit(`saved:${v}`); setDue(v || null); }} />
      <Button onClick={() => setDue('2027-01-05')}>Another one from the host</Button>
    </div>
  );
}

function DateForm(): ReactElement {
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); emit(posted(e.currentTarget)); };
  return (
    <form className="ex-input" aria-label="Plan" onSubmit={submit} onChange={(e) => emit(`form:${(e.target as unknown as HTMLSelectElement).name}`)}>
      <Field label="Due" help="Leave it empty for none."><DatePicker name="due" today={TODAY} defaultValue="2026-12-24" /></Field>
      <Field label="Planned for"><DatePicker name="on" today={TODAY} /></Field>
      <Field label="Start"><TimePicker name="start" defaultValue="11:00" /></Field>
      <div className="ex-cluster"><Button type="submit" variant="primary">Create</Button><Button type="reset">Reset</Button></div>
    </form>
  );
}

function DateDialog(): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button onClick={() => dialog.current?.showModal()}>Open the dialog</Button>
      <dialog ref={dialog} className="ex-dialog" aria-label="Create task" onClose={() => emit('dialog closed')}>
        <div className="ex-input">
          <Field label="Due"><DatePicker today={TODAY} /></Field>
          <Field label="Start"><TimePicker /></Field>
        </div>
      </dialog>
    </>
  );
}

const dates: Example[] = [
  { name: 'chosen', node: box(<Day aria-label="Due" defaultValue="2026-12-24" />) },
  { name: 'open', node: box(<Day label="Due" defaultValue="2026-12-24" defaultOpen={wide()} />), frame: 'ex-tallest' },
  { name: 'overdue', node: box(<Day aria-label="Due" defaultValue="2026-12-18" overdue />) },
  { name: 'empty', node: box(<Field label="Planned for" help="When you want to start."><Day /></Field>) },
  { name: 'another year', node: box(<Day aria-label="Due" defaultValue="2027-02-28" />) },
  { name: 'saved by its host', node: <Saved /> },
  { name: 'error of its host', node: box(<Field label="Due" error="Choose a day after the start." required><Day defaultValue="2026-12-01" /></Field>) },
  { name: 'no day of the calendar', node: box(<Day aria-label="Due" defaultValue="2027-02-30" />) },
  { name: 'disabled', node: box(<Day aria-label="Due" defaultValue="2026-12-24" disabled />) },
  { name: 'native form', node: <DateForm /> },
  { name: 'in a dialog', node: <DateDialog /> },
].map((e) => ({ component: 'Date picker', ...e }));

const times: Example[] = [
  { name: 'chosen', node: box(<TimePicker aria-label="Start" defaultValue="11:00" onValueChange={(v) => emit(`time:${v}`)} />) },
  { name: 'open', node: box(<TimePicker aria-label="Start" defaultValue="11:00" defaultOpen={wide()} />), frame: 'ex-taller' },
  { name: 'empty', node: box(<Field label="Start"><TimePicker onValueChange={(v) => emit(`time:${v}`)} /></Field>) },
  { name: 'a minute between the steps', node: box(<TimePicker aria-label="Start" defaultValue="23:59" step={5} />) },
  { name: 'disabled', node: box(<TimePicker aria-label="Start" defaultValue="11:00" disabled />) },
].map((e) => ({ component: 'Time picker', ...e }));

export const dateExamples: readonly Example[] = [...dates, ...times];
