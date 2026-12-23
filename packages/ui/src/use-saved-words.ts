import { useEffect, useRef, useState } from 'react';
import type { PropertyState } from './properties/PropertyChip.tsx';

/**
 * What is said of one save: "Saving Due: 27 Dec" while it is on its way, "Due: 27 Dec" once it has worked, and nothing otherwise, because
 * a failure is said by its own alert. Put it into a `role="status"` that is always there, so that the words are announced when they come.
 * `sent`: what is being saved and its new value, while `state` is `saving`; null where that is not known. These words are kept and said
 * after the save: what stands in the record then may be from before, or a change of somebody else. `record`: another one, and what was
 * said of the one before is over.
 */
export function useSavedWords(state: PropertyState, sent: string | null, record?: unknown): string {
  const [saved, setSaved] = useState<{ record: unknown; words: string } | null>(null);
  const before = useRef<{ state: PropertyState; record: unknown; sent: string | null }>({ state, record, sent: null });
  useEffect(() => {
    const was = before.current;
    const same = was.state === state && was.record === record;
    if (!same) setSaved(was.record === record && was.state === 'saving' && state === 'idle' && was.sent !== null ? { record, words: was.sent } : null);
    before.current = { state, record, sent: state !== 'saving' ? null : sent ?? (same ? was.sent : null) };
  }, [state, record, sent]);
  if (state === 'saving') return sent === null ? '' : `Saving ${sent}`;
  return saved && saved.record === record ? saved.words : '';
}
