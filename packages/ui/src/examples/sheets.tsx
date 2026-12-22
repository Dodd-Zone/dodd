// What closes on Back: the Sheet, and a panel of the page with `useCloseRequest`. Made-up data.
import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Combobox } from '../combobox/Combobox.tsx';
import { Field } from '../field/Field.tsx';
import { Menu } from '../menu/Menu.tsx';
import { Select } from '../select/Select.tsx';
import { Sheet } from '../sheet/Sheet.tsx';
import { SidePanel } from '../side-panel/SidePanel.tsx';
import { TextField } from '../text-field/TextField.tsx';
import { useCloseRequest } from '../use-close-request.ts';
import { emit, type Example } from './actions.tsx';

function Note(): ReactElement {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const save = () => { emit('saved'); setOpen(false); };
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add a note</Button>
      {open ? (
        <Sheet title="Add a note" start={field} actions={<Button variant="primary" onClick={save}>Save</Button>} onClose={(press) => { emit(press ? 'by a press' : 'by a key'); setOpen(false); }}>
          <Field label="Note"><TextField ref={field} /></Field>
        </Sheet>
      ) : null}
    </>
  );
}

/** Its host keeps it open until it is told otherwise. */
function Kept(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Edit</Button>
      {open ? <Sheet title="Unsaved text" onClose={() => emit('asked')}><Field label="Note"><TextField /></Field><Button onClick={() => setOpen(false)}>Discard</Button></Sheet> : null}
    </>
  );
}

/** Longer than the window, with two answers in its head. */
function Report(): ReactElement {
  const [open, setOpen] = useState(false);
  const answer = (what: string) => { emit(what); setOpen(false); };
  return (
    <>
      <Button onClick={() => setOpen(true)}>Report</Button>
      {open ? (
        <Sheet title="Unsaved feedback report" done="Keep writing" actions={<Button variant="primary" onClick={() => answer('discarded')}>Discard text</Button>} onClose={() => answer('kept')}>
          <p className="ex-sentence">What you wrote so far.</p>
          {['What happened', 'What you expected', 'Where', 'Since when', 'How often', 'Browser', 'Window', 'Steps', 'Notes', 'Contact'].map((label) => <Field key={label} label={label}><TextField /></Field>)}
        </Sheet>
      ) : null}
    </>
  );
}

/** Around it something that opens on a press, as a row does. */
function InRow(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="ex-row" onClick={() => emit('row pressed')} onKeyDown={(e) => { if (e.key === 'Enter') emit('row by key'); }}>
      <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><Button onClick={() => setOpen(true)}>Capture</Button></span>
      {open ? <Sheet title="Capture" cross onClose={() => { emit('closed'); setOpen(false); }}><p className="ex-sentence">Nothing to press in here.</p></Sheet> : null}
    </div>
  );
}

/** It opens by itself, while somebody writes. */
function Unasked(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="ex-input">
      <Button onClick={() => setTimeout(() => setOpen(true), 1000)}>Lose the session in a second</Button>
      <TextField aria-label="Message" />
      {open ? <Sheet title="You are signed out" onClose={() => { emit('closed'); setOpen(false); }}><Button onClick={() => emit('pressed')}>Sign in</Button></Sheet> : null}
    </div>
  );
}

/** Its host is asked, and keeps the list open until it is told otherwise. */
function KeptList(): ReactElement {
  const [open, setOpen] = useState(false);
  return <Select label="Owner" options={[{ value: 'me', label: 'Me' }, { value: 'agent', label: 'Agent' }]} open={open} onOpenChange={(next) => { emit(`open:${next}`); if (next) setOpen(true); }} />;
}

/** A panel beside the page, which is no dialog. While something is unsaved it stays. */
function Panel(): ReactElement {
  const [open, setOpen] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    emit('panel asked');
    if (unsaved) return;
    setOpen(false);
    opener.current?.focus();
  };
  useCloseRequest(open, close);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    close();
  };
  return (
    <>
      <Button ref={opener} onClick={() => setOpen(true)}>Open the panel</Button>
      {open ? (
        <section className="ex-panel ex-stack" aria-label="Task" onKeyDown={onKeyDown}>
          <Menu label="Task actions" items={[{ id: 'copy', label: 'Copy link', icon: 'copy' }]} onSelect={emit} />
          <Select label="Priority" options={[{ value: 'p1', label: 'P1' }, { value: 'p2', label: 'P2' }]} defaultValue="p2" />
          <TextField aria-label="Note" />
          <Button onClick={() => setUnsaved(true)}>Type something</Button>
          <Button onClick={() => setOpen(false)}>Take it away</Button>
        </section>
      ) : null}
    </>
  );
}

/** The Side panel over the page, with inputs of its own. */
function RecordPanel(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open the task</Button>
      {open ? (
        <SidePanel record="ATLAS-142" title="Retry failed payouts" form="sheet" onClose={() => { emit('record closed'); setOpen(false); }}>
          <div className="ex-stack">
            <Select label="Priority" options={[{ value: 'p1', label: 'P1' }, { value: 'p2', label: 'P2' }]} defaultValue="p2" onValueChange={(v) => emit(`priority:${v}`)} />
            <Field label="Project"><Combobox options={[{ value: 'atlas', recordKey: 'ATLAS', label: 'Payments' }]} /></Field>
            <Menu label="Task actions" items={[{ id: 'copy', label: 'Copy link', icon: 'copy' }]} onSelect={emit} />
          </div>
        </SidePanel>
      ) : null}
    </>
  );
}

export const sheetExamples: readonly Example[] = [
  { component: 'Sheet', name: 'with a text field', node: <Note /> },
  { component: 'Sheet', name: 'kept open by its host', node: <Kept /> },
  { component: 'Sheet', name: 'longer than the window', node: <Report /> },
  { component: 'Sheet', name: 'in a clickable row', node: <InRow /> },
  { component: 'Sheet', name: 'of a list that stays open', node: <KeptList /> },
  { component: 'Sheet', name: 'opened by itself', node: <Unasked /> },
  { component: 'Sheet', name: 'in a side panel', node: <RecordPanel /> },
  { component: 'Close request', name: 'a panel of the page', node: <Panel /> },
];
