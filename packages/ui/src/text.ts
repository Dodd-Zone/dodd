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

/** Hidden characters with a use: the parts of an emoji or a flag, and joiners inside words of scripts that need them. */
const HIDDEN_PARTS = [
  /\u{1f3f4}[\u{e0030}-\u{e0039}\u{e0061}-\u{e007a}]{1,6}\u{e007f}/u,
  /(?<=\p{Extended_Pictographic})[\ufe0e\ufe0f]|(?<=[#*0-9])\ufe0f(?=\u20e3)/u,
  /(?<=[\p{Extended_Pictographic}\ufe0f\u{1f3fb}-\u{1f3ff}])\u200d(?=\p{Extended_Pictographic})/u,
  /(?<=(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])[\p{L}\p{M}])[\u200c\u200d]/u,
].map((part) => part.source).join('|');
/**
 * Characters that show nothing, break the line or turn the text around them: controls, direction marks, zero-width
 * spaces, fillers. Shown by their code, so a name cannot pass for another one.
 */
const UNSEEN = new RegExp(`(${HIDDEN_PARTS})|[\\p{Cc}\\p{Default_Ignorable_Code_Point}\\u2028\\u2029\\u2800\\ufff9-\\ufffb]`, 'gu');
/** A character by its code: "[U+200B]". */
export const codeOf = (c: string) => `[U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`;
export const visible = (text: string) => text.replace(UNSEEN, (c, part?: string) => part ?? codeOf(c));
