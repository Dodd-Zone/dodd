/** Shown where a text from data is missing. */
export const NO_TEXT = '–';

/** A text or a number from data as text, trimmed; anything else is '', so a value of the wrong type never throws. */
export function textOf(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return typeof value === 'string' ? value.trim() : '';
}

/** `textOf`, or the fallback when there is no text, so a blank value from data never leaves a control without a name. */
export const textOr = (value: unknown, fallback: string): string => textOf(value) || fallback;
