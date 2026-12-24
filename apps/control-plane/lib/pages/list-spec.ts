// What the owner can change on a list page, described once: the search, its filters and its sort. Each field carries its
// address parameter (lib/filter-params.ts), its words and how a row answers it, so the toolbar, the address and the rows
// can't disagree. Pure; pinned by scripts/page-kit.selftest.ts.

import { many, NONE, one, text, type FilterSpec } from "@/lib/filter-params";

/** The value of a filter that keeps every row. */
export const ALL = "all";
/** On a phone a filter with at most this many options is chips; one with more keeps its dropdown. */
const MOST_CHIPS = 4;

export interface ListOption {
  value: string;
  label: string;
  /** What it is, at the end of its line in the list: the name of a project. */
  hint?: string;
}

export interface ListField<R> {
  /** `link`: a filter without a control, which only a link sets. It shows as a chip that takes it away. */
  kind: "search" | "filter" | "sort" | "link";
  label: string;
  param: FilterSpec[string];
  /** In the order they are shown. */
  options: ListOption[];
  /** The values a row answers to. It is kept when one of them is chosen. */
  of?: (row: R) => string | readonly string[];
  words?: (row: R) => readonly (string | null | undefined)[];
  /** Of a search: the words that put a row before the others when all that was typed stands in them, the strongest first. */
  first?: readonly ListField<R>["words"][];
  compare?: Record<string, (a: R, b: R) => number>;
}
/** The fields by the name of their address parameter: `q`, `project`, `status`, `sort`. */
export type ListFields<R> = Record<string, ListField<R>>;
export type ListValues = Record<string, string | string[]>;

/**
 * Free text: a row is kept when its words hold every word that was typed. With `first` the rows that hold them there come first, then the
 * others, each part in the order of the list: words that are found later, such as by the server, then move no row that is there.
 */
export const search = <R>(label: string, words: ListField<R>["words"], ...first: ListField<R>["words"][]): ListField<R> => ({ kind: "search", label, param: text(), options: [], words, ...(first.length ? { first } : {}) });

/** One of a few fixed values, or All. A row may answer to several: a task that is `doing` is also `open`. A link may ask for one that it doesn't have: the list says so. */
export const pick = <R>(label: string, options: Record<string, string>, of: ListField<R>["of"], first = ALL): ListField<R> => ({
  kind: "filter", label, of, param: { ...one([ALL, ...Object.keys(options)], first), any: true },
  options: [{ value: ALL, label: "All" }, ...Object.entries(options).map(([value, name]) => ({ value, label: name }))],
});

/**
 * Named values that come from the data, such as the statuses of the settings, or All. A link may name several of them, and one that no
 * record has: that is an empty list and a filter to take away, never the whole list. `first` is where the list begins, if that is not All.
 */
export const several = <R>(label: string, options: readonly ListOption[], of: ListField<R>["of"], first = ""): ListField<R> => ({
  kind: "filter", label, of, param: { ...many([...(first ? [ALL] : []), ...options.map((o) => o.value)], first ? [first] : []), any: true },
  options: [{ value: first ? ALL : "", label: "All" }, ...options],
});

/** Values that name themselves, such as project keys, by the alphabet. `none` names the choice for the rows that have none (the value NONE). */
export const choose = <R>(label: string, values: readonly string[], of: ListField<R>["of"], none = "None"): ListField<R> =>
  several(label, [...values].sort((a, b) => Number(a === NONE) - Number(b === NONE) || a.localeCompare(b)).map((value) => ({ value, label: value === NONE ? none : value })), of);

/** What only a link asks for: "Due: overdue". One that no record answers to stays, too. */
export const linked = <R>(label: string, options: Record<string, string>, of: ListField<R>["of"]): ListField<R> => ({
  kind: "link", label, of, param: { ...one(Object.keys(options)), any: true }, options: Object.entries(options).map(([value, name]) => ({ value, label: name })),
});

/** The orders a list can have. */
export const order = <R>(options: Record<string, readonly [label: string, compare: (a: R, b: R) => number]>, first: string): ListField<R> => ({
  kind: "sort", label: "Sort", param: one(Object.keys(options), first),
  options: Object.entries(options).map(([value, [label]]) => ({ value, label })),
  compare: Object.fromEntries(Object.entries(options).map(([value, [, compare]]) => [value, compare])),
});

export const specOf = <R>(fields: ListFields<R>): FilterSpec => Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, f.param]));

export const asChips = <R>(field: ListField<R>): boolean => field.param.kind === "one" && field.options.length <= MOST_CHIPS;

/** Every value that hides rows, at the one that hides none. */
export const everything = <R>(fields: ListFields<R>): ListValues => Object.fromEntries(Object.entries(fields).filter(([, f]) => f.kind !== "sort").map(([name, f]) => [name, f.param.kind !== "text" && f.param.values.includes(ALL) ? ALL : ""]));

/** A value in words. A link can name several, and one that no option has stands as it is. */
export const wordsOf = (options: readonly ListOption[], value: string | readonly string[]): string => [value].flat().map((v) => options.find((o) => o.value === v)?.label ?? v).join(", ");

/** A value that leaves rows out: not All. */
export const hides = (value: string | string[]): boolean => [value].flat().some((v) => v && v !== ALL);

/** What a link asks for and the filter doesn't have, in words: 'Status has no "nonsense"'. */
export function notThere<R>(field: ListField<R>, value: string | string[]): string | undefined {
  const missing = field.kind === "filter" ? [value].flat().filter((v) => v && !field.options.some((o) => o.value === v)) : [];
  return missing.length ? `${field.label} has no ${missing.map((v) => `"${v}"`).join(", ")}` : undefined;
}

/** The field is not at its first value. */
export function isSet<R>({ param }: ListField<R>, value: string | string[]): boolean {
  if (param.kind === "many") return [value].flat().join() !== param.fallback.join();
  return value !== (param.kind === "one" ? param.fallback : "");
}

/** Every word of `value` stands in what `words` says of the row. */
function holds<R>(words: NonNullable<ListField<R>["words"]>, value: string | string[], row: R): boolean {
  const said = words(row).filter(Boolean).join(" ").toLowerCase();
  return String(value).toLowerCase().split(/\s+/).every((word) => said.includes(word));
}

function keeps<R>({ words, of }: ListField<R>, value: string | string[], row: R): boolean {
  if (words) return holds(words, value, row);
  const wanted = [value].flat().filter((v) => v && v !== ALL);
  if (!of || !wanted.length) return true;
  const answers = [of(row)].flat();
  return wanted.some((v) => answers.includes(v));
}

/** The rows with the strongest match first; those that match alike stay in their order. */
function strongestFirst<R>(first: NonNullable<ListField<R>["first"]>, value: string | string[], rows: R[]): R[] {
  const parts: R[][] = Array.from({ length: first.length + 1 }, () => []);
  for (const row of rows) {
    const at = first.findIndex((words) => words && holds(words, value, row));
    parts[at < 0 ? first.length : at]!.push(row);
  }
  return parts.flat();
}

/** The rows that answer to `values`, sorted. A field without a value keeps them all. */
export function matching<R>(fields: ListFields<R>, values: ListValues, rows: readonly R[]): R[] {
  const given = Object.entries(fields).filter(([name]) => values[name] !== undefined);
  const kept = rows.filter((row) => given.every(([name, field]) => keeps(field, values[name]!, row)));
  const compare = given.map(([name, field]) => field.compare?.[String(values[name])]).find(Boolean);
  if (compare) kept.sort(compare);
  const [name, box] = given.find(([name, field]) => field.first && String(values[name]).trim()) ?? [];
  return name && box?.first ? strongestFirst(box.first, values[name]!, kept) : kept;
}
