'use client';
import { useCallback, useEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { glyphTree } from '../status/glyphs.ts';
import { textOr } from '../text.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { usePressGuard } from '../use-press-guard.ts';

export const TOAST_TONES = ['success', 'error'] as const;
export type ToastTone = (typeof TOAST_TONES)[number];

export interface ToastItem {
  id: string | number;
  /** `success`, the default, goes away by itself; `error` stays until it is closed. */
  tone?: ToastTone;
  text: string;
  /** At most one: "Open", "Undo". Pressing it also closes the toast. */
  action?: { label: string; onSelect: () => void };
}

export interface ToastsProps {
  /** Oldest first. `useToasts` keeps such a list. */
  toasts: readonly ToastItem[];
  /** Its time is over, or it was closed or used: take it out of `toasts`. */
  onDismiss: (id: ToastItem['id']) => void;
  /** Names the place, for assistive technology. */
  label?: string;
  className?: string;
}

/** How long a toast stays, in ms; one with an action longer, because it has to be reached. */
const STAYS = 6000;
const STAYS_WITH_ACTION = 10_000;

interface CardProps extends Pick<ToastsProps, 'onDismiss'> {
  toast: ToastItem;
  tooSoon: (e: MouseEvent) => boolean;
}

function Card({ toast: { id, tone = 'success', text, action }, onDismiss, tooSoon }: CardProps): ReactElement {
  const card = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  useEffect(() => { dismiss.current = onDismiss; });
  const failed = tone === 'error';
  const stays = action ? STAYS_WITH_ACTION : STAYS;
  useEffect(() => {
    if (failed) return;
    // Asked when the time is over, not followed by events: a toast taken away under the pointer reports no leave.
    const inUse = () => card.current?.closest('.dodd-toasts')?.querySelector("[data-part='toast']:is(:hover, :focus-within)");
    const over = () => { if (inUse()) timer = setTimeout(over, stays); else dismiss.current(id); };
    let timer = setTimeout(over, stays);
    return () => clearTimeout(timer);
  }, [id, text, failed, stays]);
  const press = (then?: () => void) => (e: MouseEvent) => {
    if (tooSoon(e)) return;
    refuseSecondPress(e.nativeEvent);
    then?.();
    onDismiss(id);
  };
  return (
    <div ref={card} data-part="toast" data-tone={tone}>
      <span data-part="glyph" aria-hidden="true">{toReact(glyphTree(failed ? 'failed' : 'done'))}</span>
      <span data-part="text">
        {failed ? <span data-part="spoken">Error: </span> : null}
        <span dir="auto">{textOr(text, failed ? 'Something went wrong' : 'Done')}</span>
      </span>
      {action ? <Button variant="quiet" onClick={press(action.onSelect)}>{textOr(action.label, 'Action')}</Button> : null}
      {failed ? <Button variant="quiet" icon="x" label="Dismiss" onClick={press()} /> : null}
    </div>
  );
}

/**
 * Toasts: brief messages in the corner of the window. One for each page, always mounted, because a live region announces only what is
 * added to it later. Style it with `toast.css`, `button.css`, `tooltip.css` and `focus.css`.
 */
export function Toasts({ toasts, onDismiss, label, className }: ToastsProps): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  /** What had focus before it came here. */
  const from = useRef<Element | null>(null);
  // Every toast that comes or goes moves the others, maybe one under a pointer that is pressing.
  const tooSoon = usePressGuard(toasts.map((t) => t.id).join(' '));
  const { onFocus, onBlur } = useLostFocus(() => {
    const next = place.current?.querySelector<HTMLElement>("[data-part='toast'] button");
    return next ?? (from.current instanceof HTMLElement && from.current.isConnected ? from.current : place.current);
  });
  for (const { tone = 'success' } of toasts) if (!TOAST_TONES.includes(tone)) throw new Error(`unknown toast tone: ${String(tone)}`);
  return (
    <div
      ref={place}
      role="region"
      tabIndex={-1}
      aria-label={textOr(label, 'Messages')}
      className={className ? `dodd-toasts ${className}` : 'dodd-toasts'}
      onFocus={(e: FocusEvent) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) from.current = e.relatedTarget;
        onFocus(e);
      }}
      onBlur={onBlur}
    >
      {TOAST_TONES.map((tone) => (
        // Not atomic: a new toast is read alone, not together with those that are still there.
        <div key={tone} data-part="list" role={tone === 'error' ? 'alert' : 'status'} aria-atomic="false">
          {toasts.filter((t) => (t.tone ?? 'success') === tone).map((t) => <Card key={t.id} toast={t} onDismiss={onDismiss} tooSoon={tooSoon} />)}
        </div>
      ))}
    </div>
  );
}

/** The list for `Toasts`: `<Toasts toasts={toasts} onDismiss={dismiss} />`, and `show({ text: 'Saved' })` from any handler. */
export function useToasts() {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);
  const last = useRef(0);
  const show = useCallback((toast: Omit<ToastItem, 'id'>): number => {
    const id = (last.current += 1);
    // The same failure again takes the place of the first one, and is announced again. One with an action stays: it may be about another record.
    const same = (t: ToastItem) => !toast.action && !t.action && t.text === toast.text && (t.tone ?? 'success') === (toast.tone ?? 'success');
    setToasts((all) => [...all.filter((t) => !same(t)), { ...toast, id }]);
    return id;
  }, []);
  const dismiss = useCallback((id: ToastItem['id']) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  return { toasts, show, dismiss };
}
