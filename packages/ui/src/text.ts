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

/**
 * Characters that show nothing, break the line or turn the text around them: controls, direction marks, zero-width
 * spaces. Shown by their code, so a name cannot pass for another one. The joiners inside emoji and words stay.
 */
const UNSEEN = /[\p{Cc}\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu;
export const visible = (text: string) => text.replace(UNSEEN, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
