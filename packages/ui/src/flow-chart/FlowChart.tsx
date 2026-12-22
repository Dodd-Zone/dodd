import type { ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { flowChartTree, type FlowChartOptions } from './tree.ts';

export interface FlowChartProps extends FlowChartOptions {
  /** The host's router link, for both totals. */
  as?: ElementType;
}

/** Flow chart: opened against closed, day by day. Style it with `flow-chart.css` and `focus.css`. */
export function FlowChart({ as, ...options }: FlowChartProps): ReactElement {
  return toReact(flowChartTree(options), { link: as });
}
