import type { ReactElement, ReactNode } from 'react';
import { slot, toReact } from '../react.ts';
import { emptyStateTree, type EmptyStateOptions } from './tree.ts';

export interface EmptyStateProps extends EmptyStateOptions {
  /** At most one: a Button ("Clear filters") or a Text link. */
  action?: ReactNode;
}

/** Empty state: one sentence where the rows would be, for a read that worked and found nothing. Style it with `empty-state.css`. */
export function EmptyState({ action, ...options }: EmptyStateProps): ReactElement {
  const none = action === undefined || action === null || typeof action === 'boolean' || action === '';
  return toReact(emptyStateTree(options, none ? undefined : slot('action')), { slots: { action } });
}
