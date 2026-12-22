import { useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { useFormReset } from '../use-form-reset.ts';
import { valuesOf } from './options.ts';

interface Chosen {
  /** Controlled when it is not undefined. */
  value: unknown;
  defaultValue: unknown;
  name?: string;
  disabled?: boolean;
  /** The id of a form that is not around it. */
  form?: string;
}

/**
 * The chosen values, the host's or its own. `posts` is what a form sees of them: a hidden native select that holds only what is chosen, so
 * submit is the browser's, and the form's own `onChange` hears of a choice.
 */
export function useChosen({ value, defaultValue, name, disabled, form }: Chosen, control: RefObject<Element | null>) {
  const [own, setOwn] = useState(() => valuesOf(defaultValue));
  const [picks, setPicks] = useState(0);
  const select = useRef<HTMLSelectElement>(null);
  const values = value === undefined ? own : valuesOf(value);
  useFormReset(control, () => setOwn(valuesOf(defaultValue)));
  // Once the select holds the new values.
  useLayoutEffect(() => {
    if (picks) select.current?.dispatchEvent(new Event('change', { bubbles: true }));
  }, [picks]);
  const choose = (next: string[]) => {
    if (value === undefined) setOwn(next);
    setPicks((n) => n + 1);
  };
  const posts: ReactElement = (
    // A new one for each choice: its options are then chosen by an attribute, which a form reset keeps.
    <select key={JSON.stringify(values)} ref={select} name={name} form={form} disabled={disabled} multiple hidden defaultValue={values}>
      {values.map((v) => <option key={v} value={v} />)}
    </select>
  );
  return { values, choose, posts };
}
