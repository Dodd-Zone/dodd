import { useEffect, useRef, useState } from 'react';
import type { PropertyState } from './properties/PropertyChip.tsx';

/**
 * What is said of one save: "Saving Due: 27 Dec" while it is on its way, "Due: 27 Dec" once it has worked, and nothing otherwise, because
 * a failure is said by its own alert. Put it into a `role="status"` that is always there, so that the words are announced when they come.
 * `words`: what was saved and its new value. `record`: another one, and what was said of the one before is over.
 */
export function useSavedWords(state: PropertyState, words: string, record?: unknown): string {
  const [saved, setSaved] = useState<{ record: unknown } | null>(null);
  const before = useRef({ state, record });
  useEffect(() => {
    const was = before.current;
    if (was.state === state && was.record === record) return;
    setSaved(was.record === record && was.state === 'saving' && state === 'idle' ? { record } : null);
    before.current = { state, record };
  }, [state, record]);
  return state === 'saving' ? `Saving ${words}` : saved && saved.record === record ? words : '';
}
