import type { ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { progressTree, type ProgressOptions } from './tree.ts';

export interface ProgressProps extends ProgressOptions {
  /** The host's router link, so a page change stays in the app. */
  as?: ElementType;
}

/** Progress bar: how much is done, by state, with the number beside it. Style it with `progress.css` and `focus.css`. */
export function Progress({ as, ...options }: ProgressProps): ReactElement {
  return toReact(progressTree(options), { as: options.href !== undefined && isSafeHref(options.href) ? as : undefined });
}
