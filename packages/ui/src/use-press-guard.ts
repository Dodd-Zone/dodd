import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { isKeyPress } from './is-key-press.ts';

/** Longer than the second press of a double-click or double-tap takes. */
const SETTLE_MS = 500;

/**
 * For a control that can appear under the pointer: tells whether a press came too soon after `shown` turned true
 * to be meant for it, such as the second press of a double-click on the button it replaced. Keys count, but for `around`.
 * The time runs from the moment the control appeared. A refused press does not start it again, so someone who keeps
 * tapping gets through.
 * Where controls change places more than once, pass a text that changes with them.
 * `around`: for a button that becomes another one under the focus. A key that was meant for the first one comes too soon then, too.
 */
export function usePressGuard(shown: boolean | string, around?: RefObject<HTMLElement | null>): (e: MouseEvent) => boolean {
  const since = useRef(-Infinity); // not 0, which is when the page began
  const keysToo = useRef(false);
  useLayoutEffect(() => {
    if (!shown) return;
    since.current = performance.now();
    keysToo.current = Boolean(around?.current?.contains(document.activeElement));
  }, [shown, around]);
  // The time of the press itself, not of its handling, so a slow page cannot let it through.
  return (e) => (!isKeyPress(e.nativeEvent) || keysToo.current) && e.nativeEvent.timeStamp - since.current < SETTLE_MS;
}
