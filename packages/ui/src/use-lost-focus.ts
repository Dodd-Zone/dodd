import { useLayoutEffect, useRef, type FocusEvent } from 'react';

/**
 * When the focused control inside an element goes away, focus would fall back to the page: `rescue` says where it goes instead.
 * Spread the result on the element. Focus that has moved on by itself is left alone.
 */
export function useLostFocus(rescue: () => HTMLElement | null | undefined) {
  // React reports no blur for an element it removes, so this still names one that is gone.
  const held = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (!document.activeElement || document.activeElement === document.body) rescue()?.focus({ preventScroll: true });
  });
  return {
    onFocus: (e: FocusEvent) => { held.current = e.target; },
    onBlur: () => { held.current = null; },
  };
}
