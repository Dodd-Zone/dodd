'use client';
import { cloneElement, useEffect, useId, useRef, type KeyboardEvent, type ReactElement } from 'react';
import { Button, type ButtonProps } from '../button/Button.tsx';
import { spinnerTree } from '../button/spinner.ts';
import { toReact } from '../react.ts';
import { useOpen, type OpenProps } from '../use-open.ts';

export interface InlineConfirmProps extends OpenProps {
  /** What happens, and what it costs: "Run now? This spends tokens." */
  question: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** `cost` draws the question in amber; `destructive` puts Cancel first and the action in coral. */
  tone?: 'plain' | 'cost' | 'destructive';
  /** `stacked` puts the buttons under the question, for a side panel. */
  layout?: 'row' | 'stacked';
  /** The action is running. Set it in `onConfirm`; `busyLabel` then takes the place of the question. */
  busy?: boolean;
  busyLabel?: string;
  /** The button that asks, shown while there is no question. Without one the host opens the question itself, with `open`. */
  trigger?: ReactElement<ButtonProps>;
  onConfirm: () => void;
}

/**
 * One question before a costly or risky action. Focus goes to Cancel when it opens and back to where it came
 * from when it closes. Escape cancels. Style it with `confirm.css`, `button.css` and `tooltip.css`.
 */
export function InlineConfirm(props: InlineConfirmProps): ReactElement | null {
  const { question, confirmLabel, cancelLabel = 'Cancel', tone = 'plain', layout = 'row', busy = false, busyLabel = 'Working…', trigger, onConfirm } = props;
  const [open, setOpen] = useOpen(props);
  const view = busy ? 'busy' : open ? 'confirming' : 'idle';
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  /** Set while the question has had focus: the element that had it before, or null when that is gone. */
  const from = useRef<{ element: Element | null } | null>(null);
  const shown = useRef(props.defaultOpen ? 'confirming' : 'idle');
  const pressed = useRef(false);

  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    const active = document.activeElement;
    if (view === 'confirming') {
      from.current ??= { element: active === document.body ? null : active };
      cancel.current?.focus();
      return;
    }
    // Focus that has since moved elsewhere on the page is left there.
    const ours = from.current && (!active || active === document.body || root.current?.contains(active));
    if (view === 'busy') {
      if (ours) status.current?.focus();
      return;
    }
    const back = button.current ?? from.current?.element;
    from.current = null;
    if (ours && back instanceof HTMLElement && back.isConnected) back.focus();
  }, [view]);

  const confirm = () => {
    if (pressed.current) return; // a second press before the page has changed
    pressed.current = true;
    queueMicrotask(() => { pressed.current = false; });
    onConfirm();
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || view !== 'confirming') return;
    // Handled here: the panel around it must not close as well.
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
  };

  if (view === 'idle' && !trigger) return null;
  const yes = <span key="confirm" data-part="confirm"><Button variant={tone === 'destructive' ? 'destructive' : 'primary'} onClick={confirm}>{confirmLabel}</Button></span>;
  const no = <span key="cancel" data-part="cancel"><Button ref={cancel} variant="quiet" onClick={() => setOpen(false)}>{cancelLabel}</Button></span>;
  return (
    <div
      ref={root}
      className="dodd-confirm"
      data-state={view}
      data-tone={tone}
      data-layout={layout}
      {...(view === 'confirming' ? { role: 'group', 'aria-labelledby': id } : {})}
      onFocus={() => { if (view !== 'idle') from.current ??= { element: null }; }}
      onKeyDown={onKeyDown}
    >
      {view === 'idle' ? cloneElement(trigger!, { ref: button, onClick: () => setOpen(true) }) : null}
      {view === 'confirming' ? (
        <>
          <span id={id} data-part="question">{question}</span>
          <span data-part="actions">{tone === 'destructive' ? [no, yes] : [yes, no]}</span>
        </>
      ) : null}
      {view === 'busy' ? (
        <span ref={status} role="status" tabIndex={-1} className="dodd-focus" data-part="busy">
          {toReact(spinnerTree)}
          <span>{busyLabel}</span>
        </span>
      ) : null}
    </div>
  );
}
