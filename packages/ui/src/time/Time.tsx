'use client';
import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { timeTree, type TimeOptions } from './tree.ts';

/** Time: relative words with the exact time on hover, keyboard focus and tap. Style it with `time.css`, `tooltip.css` and `focus.css`. */
export function Time(options: TimeOptions): ReactElement {
  const { root, tip } = useTooltip({ align: 'start' }, { press: 'toggle' });
  return toReact(timeTree(options), { parts: { root, tip: { ref: tip } } });
}
