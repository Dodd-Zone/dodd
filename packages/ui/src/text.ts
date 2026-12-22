/** Shown where a text from data is missing. */
export const NO_TEXT = '–';

/** A text or a number from data as text, trimmed; anything else is '', so a value of the wrong type never throws. */
export function textOf(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return typeof value === 'string' ? value.trim() : '';
}
