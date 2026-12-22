'use client';
import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { copyButtonTree, type CopyButtonOptions } from './tree.ts';
import { useCopy, type CopyEvents } from './use-copy.ts';

export interface CopyButtonProps extends Omit<CopyButtonOptions, 'state'>, CopyEvents {}

/** Copy button: copies a whole value and says whether it worked. Style it with `copy.css` and `tooltip.css`. */
export function CopyButton({ value, label, className, write, onResult }: CopyButtonProps): ReactElement {
  const { state, copy } = useCopy(value, { write, onResult });
  const { root, tip } = useTooltip();
  return toReact(copyButtonTree({ value, label, state, className }), { parts: { root, control: { onClick: copy }, tip: { ref: tip } } });
}
