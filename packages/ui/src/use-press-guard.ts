import { useLayoutEffect, useRef, type MouseEvent } from 'react';

/** Longer than the second press of a double-click or double-tap takes. */
const SETTLE_MS = 500;

/**
 * For a control that can appear under the pointer: tells whether a press came too soon after `shown` turned true
 * to be meant for it, such as the second press of a double-click on the button it replaced. Keys always count.
 * The time runs from the moment the control appeared. A refused press does not start it again, so someone who keeps
 * tapping gets through.
 * Where controls change places more than once, pass a text that changes with them.
 */
export function usePressGuard(shown: boolean | string): (e: MouseEvent) => boolean {
  const since = useRef(-Infinity); // not 0, which is when the page began
  useLayoutEffect(() => {
    if (shown) since.current = performance.now();
  }, [shown]);
  // The time of the press itself, not of its handling, so a slow page cannot let it through. A key press has detail 0.
  return (e) => e.detail !== 0 && e.nativeEvent.timeStamp - since.current < SETTLE_MS;
}
