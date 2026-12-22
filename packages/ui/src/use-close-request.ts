import { useLayoutEffect, useRef } from 'react';

/** What a browser calls when somebody wants to close the topmost thing: Back on Android, or an Escape that no code handled. `cancel` comes first. */
interface Watcher {
  oncancel: ((e: Event) => void) | null;
  onclose: (() => void) | null;
  destroy: () => void;
}
// Not in TypeScript's DOM types yet, and not in every browser.
declare const CloseWatcher: (new () => Watcher) | undefined;

const PRESSES = ['pointerup', 'keydown'] as const;

/**
 * While `open`, the device's own way to close things (Back on Android) calls `onRequest` instead of leaving the page. It adds nothing to the
 * history. Of several the one opened last gets it. For what is no modal `<dialog>`, which browsers close by themselves. An Escape that the
 * component handled (`preventDefault`) does not count. Where a browser has no `CloseWatcher`, nothing changes.
 */
export function useCloseRequest(open: boolean, onRequest: () => void): void {
  const now = useRef(onRequest);
  useLayoutEffect(() => { now.current = onRequest; });
  useLayoutEffect(() => {
    if (!open || typeof CloseWatcher !== 'function') return;
    let watcher: Watcher | undefined;
    const rest = () => { for (const press of PRESSES) document.removeEventListener(press, watch, true); };
    const watch = () => {
      rest();
      watcher = new CloseWatcher();
      // The host decides, and what it keeps open keeps its watcher. A new one could share its Back with a list that the same press opens.
      watcher.oncancel = (e) => {
        if (!e.cancelable) return;
        e.preventDefault();
        now.current();
      };
      watcher.onclose = () => {
        // Nobody pressed anything since the last Back, so the browser no longer asks. If the host still keeps this open, the next press starts it anew.
        for (const press of PRESSES) document.addEventListener(press, watch, true);
        now.current();
      };
    };
    watch();
    return () => {
      rest();
      watcher?.destroy();
    };
  }, [open]);
}
