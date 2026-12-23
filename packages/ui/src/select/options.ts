import { useLayoutEffect, useState } from 'react';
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

export const LOADING = 'Loading…';

/** What each chosen value is called. One that no option has is shown as it was called before, else as it is; a blank one is nothing. */
export function namesOf(values: readonly string[], options: readonly ListOption[], before?: ReadonlyMap<string, string>, loading = false): string[] {
  return values.flatMap((v) => {
    const option = options.find((o) => valueOf(o) === v);
    return option ? nameOf(option) : textOf(v) && (before?.get(v) ?? (loading ? LOADING : textOf(v))) || [];
  });
}

/** The option that a text names in full, by its value, its label or both parts of its name. */
export function namedBy(text: string, options: readonly ListOption[]): ListOption | undefined {
  const typed = text.trim().toLowerCase();
  return typed ? options.find((o) => !o.disabled && [textOf(o.value), labelOf(o), nameOf(o)].some((name) => name.toLowerCase() === typed)) : undefined;
}

/** `namesOf` for options that come and go: a chosen value keeps its name without them, and while they load it is no raw id. */
export function useNames(options: readonly ListOption[], loading?: boolean): (values: readonly string[]) => string[] {
  const [before] = useState(() => new Map<string, string>());
  useLayoutEffect(() => { for (const o of options) before.set(valueOf(o), nameOf(o)); }, [before, options]);
  return (values) => namesOf(values, options, before, loading);
}

/** Whether an option begins with a text, at its key or at its label. */
export const begins = (o: ListOption, text: string): boolean => [nameOf(o), labelOf(o)].some((t) => t.toLowerCase().startsWith(text));

/** The options that hold every word of a text in their key, label or hint; first the one it names, then those that begin with it. */
export function matching(options: readonly ListOption[], text: string): readonly ListOption[] {
  const typed = text.trim().toLowerCase();
  if (!typed) return options;
  const words = typed.split(/\s+/);
  const found = options.filter((o) => {
    const said = `${nameOf(o)} ${textOf(o.hint)}`.toLowerCase();
    return words.every((w) => said.includes(w));
  });
  const named = namedBy(typed, found);
  const rank = (o: ListOption) => (o === named ? 0 : begins(o, typed) ? 1 : 2);
  return found.sort((a, b) => rank(a) - rank(b));
}
