import type { ReactElement } from 'react';
import { slot, toReact } from '../react.ts';
import { Time } from '../time/Time.tsx';
import { freshnessTree, type FreshnessOptions } from './tree.ts';

/** Freshness line: how old the data on the page is. Style it with `freshness.css`, `time.css`, `tooltip.css`, `focus.css` and `button.css` (the spinner). */
export function Freshness(options: FreshnessOptions): ReactElement {
  const { updatedAt, now, timeZone, exact } = options;
  return toReact(freshnessTree(options, slot('time')), { slots: { time: <Time value={updatedAt} now={now} timeZone={timeZone} exact={exact} format="ago" /> } });
}
