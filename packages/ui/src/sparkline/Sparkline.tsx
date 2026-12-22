import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { sparklineTree, type SparklineOptions } from './tree.ts';

/** Sparkline: the last days as a small line. Style it with `sparkline.css`. */
export function Sparkline(options: SparklineOptions): ReactElement {
  return toReact(sparklineTree(options));
}
