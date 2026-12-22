'use client';
import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { useMergedRef } from '../host-events.ts';
import { refuseSecondPress } from '../second-press.ts';
import { showSheet } from '../tooltip/place.ts';

export interface SheetProps extends Omit<ComponentPropsWithRef<'dialog'>, 'title' | 'open' | 'onClose' | 'onCancel' | 'closedby'> {
  /** Names the sheet and stands at its top. */
  title: ReactNode;
  /** Somebody wants to close it: by its button or a press beside it (then with the press), by Escape or by Back. The host then no longer renders it. */
  onClose: (press?: MouseEvent) => void;
  /** The word of its button. */
  done?: string;
  /** Other buttons, before that one. */
  actions?: ReactNode;
  /** What has the focus at first. Without it, the first control in the sheet. */
  start?: RefObject<HTMLElement | null>;
}

/**
 * Sheet: what a phone opens over the page, at its lower edge. It is a modal `<dialog>`, open as long as it is rendered, so the page behind it
 * is out of reach for keys and screen readers, and Back closes it. The focus goes back by itself. Style it with `sheet.css` and `button.css`.
 */
export function Sheet({ title, onClose, done = 'Close', actions, start, className, children, ref, onKeyDown, ...rest }: SheetProps): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogRef = useMergedRef(dialog, ref);
  const id = useId();
  /** How often it was closed although its host keeps it open. */
  const [kept, setKept] = useState(0);

  useLayoutEffect(() => {
    const sheet = dialog.current;
    if (!sheet) return;
    start?.current?.setAttribute('autofocus', ''); // what `showModal` looks for; React has no such attribute
    const hide = showSheet(sheet);
    if (!kept) return hide;
    // Shown again. Only after another press does it take Back once more, so nobody is caught in it.
    const again = () => sheet.removeAttribute('closedby');
    sheet.setAttribute('closedby', 'none');
    document.addEventListener('pointerup', again, true);
    document.addEventListener('keydown', again, true);
    return () => {
      document.removeEventListener('pointerup', again, true);
      document.removeEventListener('keydown', again, true);
      again();
      hide();
    };
  }, [kept, start]);

  const leave = (e: MouseEvent) => {
    refuseSecondPress(e.nativeEvent); // the second one of a double click would hit what was under the sheet
    onClose(e);
  };
  return (
    <dialog
      aria-labelledby={id}
      {...rest}
      ref={dialogRef}
      className={className ? `dodd-sheet ${className}` : 'dodd-sheet'}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
        // Handled here: a panel or dialog around the sheet must not act on the same key.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      // React hands both on to a dialog around this one, for which they are not.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.stopPropagation();
        if (!e.cancelable) return; // there was no press since the last time: the browser closes it, see below
        e.preventDefault();
        onClose();
      }}
      // Closed and still rendered: the browser did it without asking, or the host refused.
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        e.stopPropagation();
        if (e.currentTarget.open) return;
        onClose();
        setKept((n) => n + 1);
      }}
    >
      <div data-part="scrim" onClick={leave} />
      <div data-part="box">
        <div data-part="head">
          <span id={id} data-part="title" dir="auto">{title}</span>
          <span data-part="actions">
            {actions}
            <Button variant="quiet" onClick={leave}>{done}</Button>
          </span>
        </div>
        {children}
      </div>
    </dialog>
  );
}
