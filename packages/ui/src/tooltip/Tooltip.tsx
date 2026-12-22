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
 * comes right after its control.
 */
export function useTooltip(placement?: Placement) {
  const tip = useRef<HTMLSpanElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const hide = useCallback(() => {
    stop.current?.();
    stop.current = null;
  }, []);
  useEffect(() => hide, [hide]);
  /** Its control has opened something, such as a menu: that takes the place of the tip, and the next Escape. */
  const expanded = () => tip.current?.previousElementSibling?.getAttribute('aria-expanded') === 'true';
  const show = () => {
    const popup = tip.current;
    const control = popup?.previousElementSibling;
    if (!popup || !control || stop.current || expanded()) return;
    const unplace = showAt(popup, control, placement);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // This Escape was for the tip: a menu, panel or dialog around it stays open.
      e.preventDefault();
      e.stopPropagation();
      hide();
    };
    document.addEventListener('keydown', onKey, true);
    // While the tip shows, the host may replace the control or take the tip away, or the control may open something.
    const wrapper = popup.parentElement!;
    const watcher = new MutationObserver(() => {
      if (popup.previousElementSibling === control && !expanded()) return;
      hide();
      if (wrapper.matches(':hover') || wrapper.querySelector(':focus-visible')) show();
    });
    watcher.observe(wrapper, { childList: true, subtree: true, attributeFilter: ['aria-expanded'] });
    stop.current = () => {
      document.removeEventListener('keydown', onKey, true);
      watcher.disconnect();
      unplace();
    };
  };
  const root = {
    ref: markLive,
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch') show();
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.querySelector(':focus-visible')) hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (e.target.matches(':focus-visible')) show();
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.matches(':hover')) hide();
    },
    onClickCapture: hide,
  };
  return { root, tip };
}

export interface TooltipProps extends Placement {
  /** What the control's accessible name or description already says; the tooltip is never the only place that says it. */
  text: string;
  /** One control. */
  children: ReactElement;
  className?: string;
}

/** Tooltip: the name of a control, on hover and keyboard focus. An icon-only `Button` brings its own. */
export function Tooltip({ text, children, className, ...placement }: TooltipProps): ReactElement {
  const { root, tip } = useTooltip(placement);
  return (
    <span className={className ? `dodd-tooltip ${className}` : 'dodd-tooltip'} {...root}>
      {children}
      {toReact(tipTree(text), { parts: { root: { ref: tip } } })}
    </span>
  );
}
