'use client';
import { cloneElement, useContext, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type RefObject } from 'react';
import { Button, type ButtonProps } from '../button/Button.tsx';
import { spinnerTree } from '../button/spinner.ts';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { OpenQuestions } from '../open-questions.ts';
import { toReact } from '../react.ts';
import { TYPING } from '../typing.ts';
import { useOpen, type OpenProps } from '../use-open.ts';
import { usePressGuard } from '../use-press-guard.ts';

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
  /** The id of the record the action is for. An open question closes when it changes, so the answer cannot reach another record. A Side panel does that by itself, for its own record. */
  record?: string;
  /** The button that asks, shown while there is no question. Without one the host opens the question itself, with `open`. */
  trigger?: ReactElement<ButtonProps>;
  onConfirm: () => void;
  className?: string;
}

/** Whether the question is still open for the record it was opened for. When that changes it is closed at once, and `close` tells the host. `left`: it came up open, but was asked about the record before. */
function useSameRecord(asked: boolean, record: string | undefined, left: () => boolean, close: () => void): boolean {
  const [seen, setSeen] = useState(() => ({ asked, record, stale: left() }));
  if (seen.asked !== asked || seen.record !== record) {
    setSeen({ asked, record, stale: asked && (seen.stale || (seen.asked && seen.record !== record)) });
  }
  useEffect(() => {
    if (seen.stale) close();
  }, [seen.stale]);
  return asked && !seen.stale;
}

/** True while React puts up what came with one change of the page, when an open question went away with that change and its host was only just told. */
let justTold = false;

/** A question that goes away while it is open, such as with the record it stood in, tells its host that it is closed. Otherwise the next one would come up open, and its answer would reach another record. */
function useToldWhenGone(root: RefObject<HTMLElement | null>, asked: boolean, close: () => void): void {
  const panel = useContext(OpenQuestions);
  const last = useRef<{ element: HTMLElement | null; asked: boolean; close: () => void }>({ element: null, asked, close });
  useLayoutEffect(() => {
    last.current = { element: root.current, asked, close };
    if (asked) panel?.asked.set(last, panel.record);
    else panel?.asked.delete(last);
  });
  useEffect(() => () => {
    const { element, asked, close } = last.current;
    // Strict mode runs this once for a question that stays on the page.
    if (!asked || !element || element.isConnected) return;
    justTold = true;
    queueMicrotask(() => { justTold = false; });
    close();
  }, []);
}

/**
 * One question before a costly or risky action. Focus goes to Cancel when it opens and back to where it came
 * from when it closes; to the question itself when the host opens it while somebody types, so that the next key answers nothing. Escape cancels. Style it with `confirm.css`, `button.css` and `tooltip.css`.
 */
export function InlineConfirm(props: InlineConfirmProps): ReactElement | null {
  const { question, confirmLabel, cancelLabel = 'Cancel', tone = 'plain', layout = 'row', busy = false, busyLabel = 'Working…', record, trigger, onConfirm, className } = props;
  const [asked, setOpen] = useOpen(props);
  const panel = useContext(OpenQuestions);
  const left = () => props.open === true && panel !== null && [...panel.asked.values()].some((of) => of !== panel.record);
  const open = useSameRecord(asked, record, left, () => setOpen(false));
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
  const tooSoon = usePressGuard(view === 'confirming');
  const triggerRef = useMergedRef(button, trigger?.props.ref);
  const [looked, lookAgain] = useReducer((n: number) => n + 1, 0);
  useToldWhenGone(root, asked, () => setOpen(false));

  useEffect(() => {
    if (shown.current === view) return;
    // It came up open in place of one that went away open. Its host has just been told, and closes it with the next drawing: no focus before that.
    if (view === 'confirming' && justTold) return lookAgain();
    shown.current = view;
    const active = document.activeElement;
    if (view === 'confirming') {
      from.current ??= { element: active === document.body ? null : active };
      (active?.matches(TYPING) ? root : cancel).current?.focus();
      return;
    }
    // Focus that has since moved elsewhere on the page is left there.
    const ours = from.current && (!active || active === document.body || root.current?.contains(active));
    if (view === 'busy') {
      if (ours) status.current?.focus();
      return;
    }
    const came = from.current?.element;
    const back = came?.isConnected && came.matches(TYPING) ? came : button.current ?? came;
    from.current = null;
    if (ours && back instanceof HTMLElement && back.isConnected) back.focus();
  }, [view, looked]);

  const confirm = (e: MouseEvent) => {
    if (tooSoon(e)) return cancel.current?.focus(); // the press moved focus here: back to the safe choice
    if (pressed.current) return; // a second press before the page has changed
    pressed.current = true;
    queueMicrotask(() => { pressed.current = false; });
    onConfirm();
    setOpen(false);
  };
  const ask = (e: MouseEvent<HTMLButtonElement>) => {
    trigger?.props.onClick?.(e);
    if (!e.defaultPrevented) setOpen(true);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || view !== 'confirming') return ownPresses.onKeyDown(e);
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
      className={['dodd-confirm', view === 'confirming' && 'dodd-focus', className].filter(Boolean).join(' ')}
      data-state={view}
      data-tone={tone}
      data-layout={layout}
      {...(view === 'confirming' ? { role: 'group', 'aria-labelledby': id, tabIndex: -1 } : {})}
      onFocus={() => { if (view !== 'idle') from.current ??= { element: null }; }}
      onClick={ownPresses.onClick}
      onKeyDown={onKeyDown}
    >
      {view === 'idle' ? cloneElement(trigger!, { ref: triggerRef, onClick: ask }) : null}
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
