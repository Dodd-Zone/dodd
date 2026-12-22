/** Shown where a text from data is missing. */
export const NO_TEXT = '–';

/** A text or a number from data as text, trimmed; anything else is '', so a value of the wrong type never throws. */
export function textOf(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return typeof value === 'string' ? value.trim() : '';
}

/** A count from data; undefined for anything that is missing or can not be a count, so it is never drawn as 0. */
export const countOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined);

/** `textOf`, or the fallback when there is no text, so a blank value from data never leaves a control without a name. */
export const textOr = (value: unknown, fallback: string): string => textOf(value) || fallback;
