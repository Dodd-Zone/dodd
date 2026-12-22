import type { ReactElement } from 'react';

const TONES = ['amber', 'coral'] as const;

export interface CountBadgeProps {
  /** How many things need the owner, from the one shared counter. Missing or unreadable: "–", never 0. */
  count: number | null | undefined;
  /** What is counted, for assistive technology: "to review" reads as "4 to review". */
  label: string;
  /** Some sources could not be read: the count is a lower bound, "12+". */
  partial?: boolean;
  /** The largest number drawn, for a narrow place: with 99, 120 shows as "99+". The name keeps the full number. */
  max?: number;
  /** `coral` when something failed. The words near the badge say so too: a colour alone tells nobody. */
  tone?: (typeof TONES)[number];
  className?: string;
}

/** Count badge: how many things need the owner. Nothing to do draws nothing. Style it with `count-badge.css`. */
export function CountBadge({ count, label, partial = false, max = Infinity, tone = 'amber', className }: CountBadgeProps): ReactElement | null {
  if (!TONES.includes(tone)) throw new Error(`unknown count badge tone: ${String(tone)}`);
  // "At least none" says nothing, so a partial zero is as unknown as a missing count.
  const known = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && !(partial && count === 0);
  if (known && count === 0) return null;
  const shown = known && count > max ? `${max}+` : `${count}${partial ? '+' : ''}`;
  return (
    <span
      className={className ? `dodd-count-badge ${className}` : 'dodd-count-badge'}
      data-tone={tone}
      data-state={known ? (partial ? 'partial' : 'exact') : 'unavailable'}
    >
      <span data-part="value" aria-hidden="true">{known ? shown : '–'}</span>
      <span data-part="name">{known ? `${partial ? 'at least ' : ''}${count} ${label}` : `count ${label} unavailable`}</span>
    </span>
  );
}
