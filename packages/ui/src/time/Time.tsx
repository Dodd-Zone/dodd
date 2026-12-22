'use client';
import type { PointerEvent, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { timeTree, type TimeOptions } from './tree.ts';

/** Time: relative words with the exact time on hover, keyboard focus and tap. Style it with `time.css`, `tooltip.css` and `focus.css`. */
export function Time(options: TimeOptions): ReactElement {
  const { root, tip } = useTooltip({ align: 'start' }, { press: 'toggle' });
  // A pen comes and goes around every tap, so like a finger it shows the tip with the tap alone.
  const hover = (then: (e: PointerEvent<HTMLElement>) => void) => (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'pen') then(e);
  };
  const parts = { root: { ...root, onPointerEnter: hover(root.onPointerEnter), onPointerLeave: hover(root.onPointerLeave) }, tip: { ref: tip } };
  return toReact(timeTree(options), { parts });
}
