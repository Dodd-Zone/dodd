// One way to keep a page's filters in the address (D21), for every page.
//
// A page describes its parameters once, as a FilterSpec:
//
//   const SPEC = {
//     q: text(),
//     project: projectFilter(keys),                      // ?project=CSA,none
//     status: many([...ids, "open", "all"], ["open"]),   // open is the default
//     owner: many(["me", "agent"]),                      // nothing chosen: both
//     sort: one(["due", "title"], "due"),
//     view: one(["list", "board"], "list"),              // a page's own parameter
//   };
//
//   readFilters(SPEC, useSearchParams())   every value: defaults filled in, unknown values dropped (not where `any` is set)
//   filterHref(SPEC, here, patch)          the address with the patch applied, for a link
//   writeFilters(SPEC, patch)              the same, written with replaceState: no history entry
//   pushFilters(SPEC, patch)               the same with one, for Back
//
// Several values are comma separated (so a value cannot hold a comma), `none`
// is the unfiled project, and a default is left out of the address. What the
// spec does not name (the open record, a tab) stays as it is. Pinned by
// scripts/detail-param.selftest.ts.

/** The project value for "no project". */
export const NONE = "none";

export type TextParam = { kind: "text" };
/** `any`: the values come from the data, so one that is not among them stays: it answers to nothing, which is not the same as no filter. */
export type OneParam = { kind: "one"; values: readonly string[]; fallback: string; any?: true };
export type ManyParam = { kind: "many"; values: readonly string[]; fallback: readonly string[]; any?: true };
export type FilterSpec = Record<string, TextParam | OneParam | ManyParam>;

/** A parameter's value is a list when it takes several, else a string ("" for none). */
export type FilterValues<S extends FilterSpec> = { [K in keyof S]: S[K] extends ManyParam ? string[] : string };

/** Free text (the search box, `q`). Kept as typed, so a box bound to it takes a space; only spaces is nothing. */
export const text = (): TextParam => ({ kind: "text" });
/** One of `values`; `fallback` is the default. */
export const one = (values: readonly string[], fallback = ""): OneParam => ({ kind: "one", values, fallback });
/** Any of `values`, comma separated; `fallback` is the default. */
export const many = (values: readonly string[], fallback: readonly string[] = []): ManyParam => ({ kind: "many", values, fallback });
/** `project`: any of the page's project keys, and `none` for unfiled. */
export const projectFilter = (keys: readonly string[]): ManyParam => many([...keys, NONE]);

/** A query string, the browser's or useSearchParams' parameters, or a server page's searchParams. */
export type FilterSource = string | { get(name: string): string | null } | Record<string, string | string[] | undefined>;

function raw(source: FilterSource, name: string): string {
  if (typeof source === "string") return new URLSearchParams(source).get(name) ?? "";
  if (typeof source.get === "function") return (source as { get(name: string): string | null }).get(name) ?? "";
  const v = (source as Record<string, string | string[] | undefined>)[name];
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

/** A value as the page may use it: unknown ones dropped, except where `any` may stand, and the default when nothing is left. "all" is no value of the data. */
function clean(param: FilterSpec[string], value: string | readonly string[]): string | string[] {
  const parts = typeof value === "string" ? (param.kind === "text" || (param.kind === "one" && param.any) ? [value] : value.split(",")) : value;
  if (param.kind === "text") return (parts[0] ?? "").trim() ? parts[0]! : "";
  const trimmed = parts.map((v) => v.trim());
  const known = [...new Set(trimmed.filter((v) => param.values.includes(v) || (param.any && v && v !== "all")))];
  if (param.kind === "one") return known[0] ?? param.fallback;
  return known.length ? known : [...param.fallback];
}

/** True when the value is what an address without the parameter means. */
function isDefault(param: FilterSpec[string], value: string | string[]): boolean {
  if (param.kind === "text") return value === "";
  if (param.kind === "one") return value === param.fallback || value === "";
  return value.length === param.fallback.length && param.fallback.every((v) => value.includes(v));
}

export function readFilters<S extends FilterSpec>(spec: S, source: FilterSource): FilterValues<S> {
  return Object.fromEntries(Object.entries(spec).map(([name, p]) => [name, clean(p, raw(source, name))])) as FilterValues<S>;
}

/** `here` (absolute or relative) with `patch` applied, as path, query and #fragment. "" or [] restores a default. */
export function filterHref<S extends FilterSpec>(spec: S, here: string, patch: Partial<FilterValues<S>> = {}): string {
  const u = new URL(here, "http://x/");
  for (const [name, p] of Object.entries(spec)) {
    const next = (patch as Record<string, string | string[] | undefined>)[name];
    const value = clean(p, next ?? raw(u.searchParams, name));
    if (isDefault(p, value)) u.searchParams.delete(name);
    else u.searchParams.set(name, typeof value === "string" ? value : value.join(","));
  }
  // A comma is legal in a query, and project=A,B reads better than A%2CB.
  const query = u.searchParams.toString().replace(/%2C/g, ",");
  return `${u.pathname}${query ? `?${query}` : ""}${u.hash}`;
}

/** The same with an entry of its own in the history, for a change that Back should undo, such as another view of the page. */
export function pushFilters<S extends FilterSpec>(spec: S, patch: Partial<FilterValues<S>>): void {
  window.history.pushState(null, "", filterHref(spec, window.location.href, patch));
}

/**
 * Write a filter change into the address: replaceState, so no history entry, and the open record stays.
 * Next keeps useSearchParams in step, so a page that filters in the browser re-renders without a fetch.
 */
export function writeFilters<S extends FilterSpec>(spec: S, patch: Partial<FilterValues<S>>): void {
  window.history.replaceState(null, "", filterHref(spec, window.location.href, patch));
}
