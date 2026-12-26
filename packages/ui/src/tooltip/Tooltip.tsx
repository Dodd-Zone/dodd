'use client';
import { useCallback, useEffect, useRef, type FocusEvent, type PointerEvent, type ReactElement } from 'react';
import { toReact } from '../react.ts';
import { showAt, type Placement } from './place.ts';
import { tipTree } from './tip.ts';

/** Tells tooltip.css that this script shows the tip, so the CSS-only hover of the plain form stays off. */
const markLive = (node: HTMLElement | null) => node?.setAttribute('data-js', '');

/**
 * Shows the tip inside an element while the pointer is over it or its control has keyboard focus. Escape hides
 * it without moving focus; a press hides it too. Spread `root` on the wrapper and put `tip` on the tip, which
 * comes right after its control. With `press: 'toggle'` a press or a tap shows and hides it, for a control that does nothing
 * else; a press anywhere outside hides it as well.
 */
export function useTooltip(placement?: Placement, { press = 'hide' }: { press?: 'hide' | 'toggle' } = {}) {
  const tip = useRef<HTMLSpanElement>(null);
  const stop = useRef<(() => void) | null>(null);
  /** Somebody went to the control by key, or pressed it. When a dialog opens with its focus there, nobody did, and the next Escape is the dialog's. */
  const went = useRef(false);
  /** The pointer is on it. */
  const over = useRef(false);
  /** Only the window lost the focus, which comes back with it: nobody has gone anywhere. */
  const away = useRef(false);
  const hide = useCallback(() => {
    stop.current?.();
    stop.current = null;
  }, []);
  useEffect(() => hide, [hide]);
  /** Its control has opened a popup, such as a menu: that takes the place of the tip, and the next Escape. A control that only stays open, such as "Collapse sidebar", keeps its tip. */
  const popupOpen = () => tip.current?.previousElementSibling?.matches('[aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"]') ?? false;
  const show = () => {
    const popup = tip.current;
    const control = popup?.previousElementSibling;
    if (!popup || !control || stop.current || popupOpen()) return;
    const unplace = showAt(popup, control, placement);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      hide();
      if (!went.current && !over.current) return;
      // This Escape was for the tip: a menu, panel or dialog around it stays open.
      e.preventDefault();
      e.stopPropagation();
    };
    const onPress = (e: Event) => {
      if (!popup.parentElement?.contains(e.target as Node)) hide();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    // While the tip shows, the host may replace the control or take the tip away, or the control may open a popup.
    const wrapper = popup.parentElement!;
    const watcher = new MutationObserver(() => {
      if (popup.previousElementSibling === control && !popupOpen()) return;
      hide();
      if (wrapper.matches(':hover') || wrapper.querySelector(':focus-visible')) show();
    });
    watcher.observe(wrapper, { childList: true, subtree: true, attributeFilter: ['aria-expanded'] });
    stop.current = () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
      watcher.disconnect();
      unplace();
    };
  };
  const root = {
    ref: markLive,
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'touch') return;
      over.current = true;
      show();
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      over.current = false;
      // A finger leaves at the end of every tap, just before its click.
      if (e.pointerType !== 'touch' && !e.currentTarget.querySelector(':focus-visible')) hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (!e.target.matches(':focus-visible')) return;
      if (!away.current || e.relatedTarget) went.current = !e.currentTarget.closest('dialog[data-opening]');
      away.current = false;
      show();
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      away.current = document.activeElement === e.target;
      if (!away.current) went.current = false;
      if (!e.currentTarget.matches(':hover')) hide();
    },
    onClickCapture: () => {
      went.current = true;
      if (press === 'toggle' && !stop.current) show();
      else hide();
    },
  };
  return { root, tip };
}

export interface TooltipProps extends Placement {
  /** What the control's accessible name or description already says; the tooltip is never the only place that says it. */
  text: string;
  /** One control. */
  children: ReactElement;
  className?: string;
  /** `toggle`: a press or a tap shows and hides it, for a control that does nothing else. */
  press?: 'hide' | 'toggle';
}

/** Tooltip: the name of a control, on hover and keyboard focus. An icon-only `Button` brings its own. */
export function Tooltip({ text, children, className, press, ...placement }: TooltipProps): ReactElement {
  const { root, tip } = useTooltip(placement, { press });
  return (
    <span className={className ? `dodd-tooltip ${className}` : 'dodd-tooltip'} data-side={placement.side === 'right' ? 'right' : undefined} {...root}>
      {children}
      {toReact(tipTree(text), { parts: { root: { ref: tip } } })}
    </span>
  );
}
