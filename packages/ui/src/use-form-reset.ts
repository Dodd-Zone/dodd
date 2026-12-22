import { useEffect, useRef, type RefObject } from 'react';

/** The form of a control, also one that it names by `form`; of any other element the one around it. */
const formOf = (el: Element | null): Element | null | undefined => (el && 'form' in el ? (el as HTMLInputElement).form : el?.closest('form'));

/** Calls `onReset` when the form of an element is reset, also with a button elsewhere. A reset that the host stops does not count. */
export function useFormReset(inside: RefObject<Element | null>, onReset: () => void): void {
  const act = useRef(onReset);
  useEffect(() => { act.current = onReset; });
  useEffect(() => {
    const hear = (e: Event) => {
      if (!e.defaultPrevented && e.target === formOf(inside.current)) act.current();
    };
    // On the window, so that the host's own handlers have run.
    addEventListener('reset', hear);
    return () => removeEventListener('reset', hear);
  }, [inside]);
}
