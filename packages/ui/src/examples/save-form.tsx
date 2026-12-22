// The form in the README's "Feedback and forms", word for word (feedback.selftest.ts compares them).
import { useEffect, useRef, useState } from 'react';
import { Field } from '../field/Field.tsx';
import { FormSection } from '../form-section/FormSection.tsx';
import { SaveBar, type SaveState } from '../save-bar/SaveBar.tsx';
import { TextField } from '../text-field/TextField.tsx';

export function ProjectName({ send, compare }: { send: (name: string) => Promise<'saved' | 'conflict' | 'error'>; compare: (mine: string) => Promise<{ stored: string; chosen: string } | null> }) {
  const [name, setName] = useState('Payments platform');
  const [state, setState] = useState<SaveState>('clean');
  const edits = useRef(0);
  const stored = useRef(name);
  const changed = () => {
    edits.current += 1;
    // While it saves, a second save would overtake the first; a conflict is settled in the comparison.
    setState((now) => (now === 'saving' || now === 'conflict' ? now : 'dirty'));
  };
  const save = async () => {
    const sent = edits.current;
    setState('saving');
    const end = await send(name).catch(() => 'error' as const);
    if (end === 'saved') stored.current = name;
    // What was typed in the meantime is not saved yet.
    setState(end === 'saved' && edits.current !== sent ? 'dirty' : end);
  };
  // The comparison ends with what is stored now and what the reader chose, or with nothing when it was only closed.
  const review = async () => {
    const end = await compare(name).catch(() => null);
    if (!end) return;
    stored.current = end.stored;
    setName(end.chosen);
    setState(end.chosen === end.stored ? 'clean' : 'dirty');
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
          <Field label="Project name"><TextField value={name} onChange={(e) => setName(e.target.value)} /></Field>
        </FormSection>
      </form>
      <SaveBar state={state} change="1 unsaved change: name" form="project" onDiscard={() => { setName(stored.current); setState('clean'); }} onReview={review} />
    </>
  );
}
