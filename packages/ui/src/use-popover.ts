import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';

interface Popover {
  /** Shows it and returns the way to hide it, as `showAt` does. */
  show: () => (() => void) | undefined;
  /** What belongs to it: a press there does not close it. */
  owns: (node: Node) => boolean;
  onPressOutside: () => void;
}

/** What opens beside a control: in the top layer while `open`, until a press elsewhere. It is shown again when `form` changes. */
export function usePopover(open: boolean, popover: Popover, form?: string): void {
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
  }, [open, form]);
}

const PHONE = '(max-width: 760px)';
const watch = (changed: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** The window is as narrow as a phone: what opens is a sheet at its lower edge. */
export const usePhone = (): boolean => useSyncExternalStore(watch, () => matchMedia(PHONE).matches, () => false);
