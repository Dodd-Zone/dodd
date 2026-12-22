'use client';
import type { ReactElement } from 'react';
import { useCopy, type CopyEvents } from '../copy/use-copy.ts';
import { toReact } from '../react.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { pathTree, type PathOptions } from './tree.ts';

export interface PathProps extends Omit<PathOptions, 'state'>, CopyEvents {}

/** Path: the end of a file or folder path; hover and focus show all of it, a press copies it. Style it with `path.css`, `copy.css` and `tooltip.css`. */
export function Path({ path, copy: canCopy = true, missing, className, write, onResult }: PathProps): ReactElement {
  const { state, copy } = useCopy(path, { write, onResult });
  const { root, tip } = useTooltip({ align: 'start' });
  return toReact(pathTree({ path, copy: canCopy, missing, state, className }), {
    parts: { root, control: canCopy ? { onClick: copy } : {}, tip: { ref: tip } },
  });
}
