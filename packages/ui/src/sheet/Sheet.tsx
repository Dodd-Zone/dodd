'use client';
import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { refuseSecondPress } from '../second-press.ts';
import { showSheet } from '../tooltip/place.ts';

export interface SheetProps extends Omit<ComponentPropsWithRef<'dialog'>, 'title' | 'open' | 'onClose' | 'onCancel' | 'closedby'> {
  /** Names the sheet and stands at its top. */
  title: ReactNode;
  /** Somebody wants to close it: by its button or a press beside it (then with the press), by Escape or by Back. The host then no longer renders it. */
  onClose: (press?: MouseEvent) => void;
  /** The word of its button. */
  done?: string;
  /** A cross in place of that word, which is then its name. */
  cross?: boolean;
  /** Other buttons, before that one. */
  actions?: ReactNode;
  /** What stays at the lower edge while the content scrolls. */
  footer?: ReactNode;
  /**
   * What has the focus at first. Without it, the first control of the content, else the button that closes the sheet. When the sheet opens
   * without a press while somebody types in the page, only a text field given here takes the focus; else the sheet itself has it.
   */
  start?: RefObject<HTMLElement | null>;
}

const CONTROLS = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';
const isTyped = (e: Element | null | undefined): boolean => e instanceof HTMLTextAreaElement
  || (e instanceof HTMLInputElement && !/^(?:button|checkbox|color|file|image|radio|range|reset|submit)$/.test(e.type))
  || (e instanceof HTMLElement && e.isContentEditable);
/** Whether what happens now comes from a press or a key, and not from an answer, a clock or a letter that was typed. */
const isPressed = (): boolean => /^(?:click|key|mouse|pointer|submit|touch)/.test(window.event?.type ?? '');

/**
 * Sheet: what a phone opens over the page, at its lower edge. It is a modal `<dialog>`, open as long as it is rendered, so the page behind it
 * is out of reach for keys and screen readers, and Back closes it. The focus goes back by itself. Its presses stay its own.
 * Style it with `sheet.css` and `button.css`, with a cross also `tooltip.css`.
 */
export function Sheet({ title, onClose, done = 'Close', cross = false, actions, footer, start, className, children, ref, onClick, onKeyDown, ...rest }: SheetProps): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogRef = useMergedRef(dialog, ref);
  const body = useRef<HTMLDivElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const id = useId();
  /** How often it was closed although its host keeps it open. */
  const [kept, setKept] = useState(0);
  /** Code called `close()`: whoever did that needs no question about it. */
  const told = useRef(false);

  useLayoutEffect(() => {
    const sheet = dialog.current;
    if (!sheet) return;
    // It came by itself while somebody types: the next space or Enter must not press anything in it.
    const surprise = !kept && isTyped(document.activeElement) && !isPressed();
    start?.current?.setAttribute('autofocus', ''); // what `showModal` looks for; React has no such attribute
    sheet.close = (result) => {
      if (sheet.open) told.current = true;
      HTMLDialogElement.prototype.close.call(sheet, result);
    };
    sheet.setAttribute('data-opening', ''); // the focus it gives now is nobody's doing: see useTooltip
    const hide = showSheet(sheet);
    // The browser would take the first control of all, which may be an action such as "Discard".
    const inside = Array.from(body.current?.querySelectorAll<HTMLElement>(CONTROLS) ?? []).filter((e) => e.tabIndex >= 0);
    if (surprise) sheet.tabIndex = -1;
    for (const control of surprise ? [isTyped(start?.current) ? start?.current : null, sheet] : [start?.current, ...inside, closer.current]) {
      control?.focus();
      if (control && control === document.activeElement) break;
    }
    sheet.removeAttribute('data-opening');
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
      onClick={(e) => {
        onClick?.(e);
        ownPresses.onClick(e);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        ownPresses.onKeyDown(e);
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
        if (!e.cancelable) return; // it was refused too often, or nobody pressed anything since: the browser closes it, see below
        e.preventDefault();
        onClose();
      }}
      // Closed and still rendered: the browser did it without asking, or the host refused after it had called `close()`.
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        e.stopPropagation();
        const known = told.current;
        told.current = false;
        if (e.currentTarget.open) return;
        if (!known) onClose();
        setKept((n) => n + 1);
      }}
    >
      <div data-part="scrim" onClick={leave} />
      <div data-part="box">
        <div data-part="head">
          <span id={id} data-part="title" dir="auto">{title}</span>
          <span data-part="actions">
            {actions}
            {cross
              ? <Button ref={closer} icon="x" label={done} variant="quiet" onClick={leave} />
              : <Button ref={closer} variant="quiet" onClick={leave}>{done}</Button>}
          </span>
        </div>
        <div ref={body} data-part="body">{children}</div>
        {footer ? <div data-part="foot">{footer}</div> : null}
      </div>
    </dialog>
  );
}
