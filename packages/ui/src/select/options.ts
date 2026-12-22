import type { Option } from '../choice/Options.tsx';
import { textOf, textOr } from '../text.ts';

/** One option of a list. */
export interface ListOption extends Option {
  /** The key of a record, before its label: "ATLAS". */
  recordKey?: string;
  /** A short note at the end: a count, a group. */
  hint?: string;
}

/** The value of an option from data. One that is missing is '', the same as an option for "none". */
export const valueOf = (o: ListOption): string => (typeof o.value === 'string' ? o.value : '');
export const labelOf = (o: ListOption): string => textOr(o.label, textOr(o.value, 'Unnamed'));
/** An option in one text: "ATLAS Payments". */
export const nameOf = (o: ListOption): string => [textOf(o.recordKey), labelOf(o)].filter(Boolean).join(' ');

/** Chosen values from data or a link, each once. Anything that is not a text is left out. */
export const valuesOf = (value: unknown): string[] => [...new Set([value].flat().filter((v): v is string => typeof v === 'string'))];

/** What each chosen value is called. One that no option has is shown as it is; a blank one is nothing. */
export function namesOf(values: readonly string[], options: readonly ListOption[]): string[] {
  return values.flatMap((v) => {
    const option = options.find((o) => valueOf(o) === v);
    return option ? nameOf(option) : textOf(v) || [];
  });
}

/** Whether an option begins with a text, at its key or at its label. */
export const begins = (o: ListOption, text: string): boolean => [nameOf(o), labelOf(o)].some((t) => t.toLowerCase().startsWith(text));

/** The options that hold every word of a text in their key, label or hint; those that begin with it come first. */
export function matching(options: readonly ListOption[], text: string): readonly ListOption[] {
  const typed = text.trim().toLowerCase();
  if (!typed) return options;
  const words = typed.split(/\s+/);
  const found = options.filter((o) => {
    const said = `${nameOf(o)} ${textOf(o.hint)}`.toLowerCase();
    return words.every((w) => said.includes(w));
  });
  return [...found.filter((o) => begins(o, typed)), ...found.filter((o) => !begins(o, typed))];
}
