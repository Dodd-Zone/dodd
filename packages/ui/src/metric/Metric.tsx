import type { ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { metricTree, type MetricOptions } from './tree.ts';

export interface MetricProps extends MetricOptions {
  /** The host's router link, so a page change stays in the app. */
  as?: ElementType;
}

/** Metric: a number, how it moved, and a link to exactly what is counted. Style it with `metric.css`, `sparkline.css` and `focus.css`. */
export function Metric({ as, ...options }: MetricProps): ReactElement {
  return toReact(metricTree(options), { as: isSafeHref(options.href) ? as : undefined });
}
