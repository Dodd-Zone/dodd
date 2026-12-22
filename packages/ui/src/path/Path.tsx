'use client';
import type { ReactElement, Ref } from 'react';
import { useCopy, type CopyEvents } from '../copy/use-copy.ts';
import { ownPresses } from '../host-events.ts';
import { toReact } from '../react.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { isBlankPath, pathTree, type PathOptions } from './tree.ts';

export interface PathProps extends Omit<PathOptions, 'state'>, CopyEvents {
  /** The path's button, or its text without copy, for example to focus it. */
  ref?: Ref<HTMLElement>;
}

/** Path: the end of a file or folder path; hover and focus show all of it, a press copies it. Style it with `path.css`, `copy.css` and `tooltip.css`. */
export function Path({ path, copy: canCopy = true, missing, className, write, onResult, ref }: PathProps): ReactElement {
  const { state, copy } = useCopy(path, { write, onResult });
  const { root, tip } = useTooltip({ align: 'start' });
  const pressable = canCopy && !isBlankPath(path);
  return toReact(pathTree({ path, copy: canCopy, missing, state, className }), {
    parts: { root: pressable ? { ...root, ...ownPresses } : root, control: pressable ? { ref, onClick: copy } : { ref }, tip: { ref: tip } },
  });
}
