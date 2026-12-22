import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useCloseRequest } from './use-close-request.ts';

interface Popover {
  /** Shows it and returns the way to hide it, as `showAt` does. */
  show: () => (() => void) | undefined;
  /** What belongs to it: a press there does not close it. */
  owns: (node: Node) => boolean;
  onPressOutside: () => void;
  /** The device's way to close it (Back), which means the same as Escape. */
  onCloseRequest: () => void;
}

/** What opens beside a control: in the top layer while `open`, until a press elsewhere or Back. A `Sheet` does all of this by itself. */
export function usePopover(open: boolean, popover: Popover): void {
  const now = useRef(popover);
  useLayoutEffect(() => { now.current = popover; });
  useLayoutEffect(() => {
    if (!open) return;
    const hide = now.current.show();
    const onPress = (e: PointerEvent) => {
      if (!now.current.owns(e.target as Node)) now.current.onPressOutside();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      hide?.();
    };
  }, [open]);
  useCloseRequest(open, () => now.current.onCloseRequest());
}

const PHONE = '(max-width: 760px)';
const watch = (changed: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** The window is as narrow as a phone: what opens is a `Sheet`. */
export const usePhone = (): boolean => useSyncExternalStore(watch, () => matchMedia(PHONE).matches, () => false);
