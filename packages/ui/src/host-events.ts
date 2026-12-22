import { useCallback, type KeyboardEvent, type Ref, type RefCallback, type SyntheticEvent } from 'react';

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** Spread on a component's outer element: its presses stay its own and do not also open a clickable row around it. */
export const ownPresses = {
  onClick: stop,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') stop(e);
  },
};

/** One ref for the component's own use and the host's. */
export function useMergedRef<T>(own: Ref<T> | undefined, host: Ref<T> | undefined): RefCallback<T> {
  return useCallback((node: T | null) => {
    const undo = [own, host].map((ref) => {
      if (typeof ref === 'function') {
        const done = ref(node);
        return typeof done === 'function' ? done : () => { ref(null); };
      }
      if (ref) ref.current = node;
      return () => { if (ref) ref.current = null; };
    });
    return () => { for (const clear of undo) clear(); };
  }, [own, host]);
}
