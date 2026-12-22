import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { skeletonTree, type SkeletonOptions } from './tree.ts';

/** Loading skeleton: rows without content, as high and in the same columns as the list that comes. Style it with `skeleton.css` and `row.css`. */
export const Skeleton = (options: SkeletonOptions): ReactElement => toReact(skeletonTree(options));
