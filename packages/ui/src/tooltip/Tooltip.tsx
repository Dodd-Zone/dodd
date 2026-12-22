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
  const hide = useCallback(() => {
    stop.current?.();
    stop.current = null;
  }, []);
  useEffect(() => hide, [hide]);
  const show = () => {
    const popup = tip.current;
    const control = popup?.previousElementSibling;
    if (!popup || !control || stop.current) return;
    const unplace = showAt(popup, control, placement);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    const onPress = (e: Event) => {
      if (!popup.parentElement?.contains(e.target as Node)) hide();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    stop.current = () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
      unplace();
    };
  };
  const root = {
    ref: markLive,
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch') show();
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      // A finger leaves at the end of every tap, just before its click.
      if (e.pointerType !== 'touch' && !e.currentTarget.querySelector(':focus-visible')) hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (e.target.matches(':focus-visible')) show();
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.matches(':hover')) hide();
    },
    onClickCapture: () => (press === 'toggle' && !stop.current ? show() : hide()),
  };
  return { root, tip };
}

export interface TooltipProps extends Placement {
  /** What the control's accessible name or description already says; the tooltip is never the only place that says it. */
  text: string;
  /** One control. */
  children: ReactElement;
}

/** Tooltip: the name of a control, on hover and keyboard focus. An icon-only `Button` brings its own. */
export function Tooltip({ text, children, ...placement }: TooltipProps): ReactElement {
  const { root, tip } = useTooltip(placement);
  return (
    <span className="dodd-tooltip" {...root}>
      {children}
      {toReact(tipTree(text), { parts: { root: { ref: tip } } })}
    </span>
  );
}
