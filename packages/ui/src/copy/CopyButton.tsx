'use client';
import { useLayoutEffect, useRef, type ReactElement, type Ref } from 'react';
import { ownPresses } from '../host-events.ts';
import { toReact } from '../react.ts';
import { showAt } from '../tooltip/place.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { copyButtonTree, type CopyButtonOptions } from './tree.ts';
import { useCopy, type CopyEvents } from './use-copy.ts';

export interface CopyButtonProps extends Omit<CopyButtonOptions, 'state'>, CopyEvents {
  /** The button, for example to focus it. */
  ref?: Ref<HTMLButtonElement>;
}

/** Copy button: copies a whole value and says whether it worked. Style it with `copy.css` and `tooltip.css`. */
export function CopyButton({ value, label, words, align, className, write, onResult, ref }: CopyButtonProps): ReactElement {
  const { state, copy } = useCopy(value, { write, onResult });
  const { root, tip } = useTooltip();
  const result = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const words = result.current;
    const button = words?.parentElement?.querySelector("[data-part='control']");
    if (words && button) return showAt(words, button);
  }, [state]);
  return toReact(copyButtonTree({ value, label, words, state, align, className }), { parts: { root: { ...root, ...ownPresses }, control: { ref, onClick: copy }, tip: { ref: tip }, result: { ref: result } } });
}
