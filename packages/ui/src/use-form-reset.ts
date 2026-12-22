import { useEffect, useRef, type RefObject } from 'react';

/** Calls `onReset` when the form around an element is reset, also with a button elsewhere. A reset that the host stops does not count. */
export function useFormReset(inside: RefObject<Element | null>, onReset: () => void): void {
  const act = useRef(onReset);
  useEffect(() => { act.current = onReset; });
  useEffect(() => {
    const hear = (e: Event) => {
      if (!e.defaultPrevented && e.target === inside.current?.closest('form')) act.current();
    };
    // On the window, so that the host's own handlers have run.
    addEventListener('reset', hear);
    return () => removeEventListener('reset', hear);
  }, [inside]);
}
