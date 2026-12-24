// The form in the README's "Feedback and forms", word for word (feedback.selftest.ts compares them).
import { useEffect, useRef, useState } from 'react';
import { Field } from '../field/Field.tsx';
import { FormSection } from '../form-section/FormSection.tsx';
import { SaveBar, type SaveState } from '../save-bar/SaveBar.tsx';
import { TextField } from '../text-field/TextField.tsx';

export function ProjectName({ send }: { send: (name: string, over: string) => Promise<'saved' | 'error' | { stored: string }> }) {
  const [name, setName] = useState('Payments platform');
  const [state, setState] = useState<SaveState>('clean');
  const [theirs, setTheirs] = useState<string | null>(null);
  const edits = useRef(0);
  const stored = useRef(name);
  const changed = () => {
    edits.current += 1;
    // While it saves, a second save would overtake the first; a conflict is settled in the bar.
    setState((now) => (now === 'saving' || now === 'conflict' ? now : 'dirty'));
  };
  const save = async () => {
    const sent = edits.current;
    setState('saving');
    const end = await send(name, stored.current).catch(() => 'error' as const);
    if (typeof end === 'object') {
      setTheirs(end.stored);
      return setState('conflict');
    }
    if (end === 'saved') {
      stored.current = name;
      setTheirs(null);
    }
    // What was typed in the meantime is not saved yet.
    setState(end === 'saved' && edits.current !== sent ? 'dirty' : end);
  };
  // The reader has seen the other name: the next save goes over it. It stays in view until then.
  const keep = () => {
    stored.current = theirs ?? stored.current;
    setState('dirty');
  };
  const discard = () => {
    stored.current = theirs ?? stored.current;
    setName(stored.current);
    setTheirs(null);
    setState('clean');
  };
  useEffect(() => {
    if (state !== 'saved') return;
    const timer = setTimeout(() => setState('clean'), 4000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <>
      {/* Enter in a field submits the form in every state. */}
      <form id="project" onChange={changed} onSubmit={(e) => { e.preventDefault(); if (state === 'dirty' || state === 'error') void save(); }}>
        <FormSection title="Identity">
          <Field label="Project name" help={theirs === null ? undefined : `Saved now: ${theirs}`}><TextField value={name} onChange={(e) => setName(e.target.value)} /></Field>
        </FormSection>
      </form>
      <SaveBar
        state={state} form="project" onDiscard={discard} onKeep={keep} warns={theirs !== null && state !== 'conflict'}
        change={theirs === null ? '1 unsaved change: name' : state === 'conflict' ? `The name is now “${theirs}”` : `Saving replaces the name “${theirs}”`}
      />
    </>
  );
}
