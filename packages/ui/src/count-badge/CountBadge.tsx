import type { ReactElement } from 'react';

export interface CountBadgeProps {
  /** How many things need the owner, from the one shared counter. Missing or unreadable: "–", never 0. */
  count: number | null | undefined;
  /** What is counted, for assistive technology: "to review" reads as "4 to review". */
  label: string;
  /** Some sources could not be read: the count is a lower bound, "12+". */
  partial?: boolean;
  /** `coral` when something failed. */
  tone?: 'amber' | 'coral';
  className?: string;
}

/** Count badge: how many things need the owner. Nothing to do draws nothing. Style it with `count-badge.css`. */
export function CountBadge({ count, label, partial = false, tone = 'amber', className }: CountBadgeProps): ReactElement | null {
  // "At least none" says nothing, so a partial zero is as unknown as a missing count.
  const known = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && !(partial && count === 0);
  if (known && count === 0) return null;
  return (
    <span
      className={className ? `dodd-count-badge ${className}` : 'dodd-count-badge'}
      data-tone={tone}
      data-state={known ? (partial ? 'partial' : 'exact') : 'unavailable'}
    >
      <span data-part="value" aria-hidden="true">{known ? `${count}${partial ? '+' : ''}` : '–'}</span>
      <span data-part="name">{known ? `${partial ? 'at least ' : ''}${count} ${label}` : `count ${label} unavailable`}</span>
    </span>
  );
}
