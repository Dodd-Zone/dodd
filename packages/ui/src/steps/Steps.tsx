import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { stepsTree, type StepsOptions } from './tree.ts';

/** Steps: ordered stages with the current one marked. Style it with `steps.css`. */
export function Steps(options: StepsOptions): ReactElement {
  return toReact(stepsTree(options));
}
