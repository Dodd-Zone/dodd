// Register + inspector v2 (R4): the pure part, with no React and no browser, so
// the selftest pins it and a server component can import it.
//
//   splitMode(width)       which form the inspector takes at a viewport width:
//                          "split" beside the list (1241px and up), "sheet" over
//                          the page from the right (761-1240px), "page" a full
//                          detail page with Back (760px and less).
//   resolveSelection(...)  the record the inspector shows: the one named in the
//                          address (?task=, ?mission=, ?note=) when it is in the
//                          list or the page can still show it, else the first
//                          row on a desktop, else none. `implicit` says it was
//                          not asked for: it is shown only beside the list.
//   stepSelection(...)     the record ArrowUp/ArrowDown/Home/End move to.
//
// Pinned by scripts/register-split.selftest.ts.

/** Widths, the same breakpoints as the shell and the v1 Inspector (contract-responsive). */
export const SPLIT_MIN = 1241;
export const PAGE_MAX = 760;

export type SplitMode = "split" | "sheet" | "page";

export function splitMode(width: number): SplitMode {
  if (width >= SPLIT_MIN) return "split";
  if (width > PAGE_MAX) return "sheet";
  return "page";
}

export interface Selection {
  /** The record shown in the inspector, or null. */
  id: string | null;
  /** True when nothing named it: the first row, shown beside the list only (never as a sheet or a page). */
  implicit: boolean;
}

export function resolveSelection({
  ids,
  requested,
  keepUnlisted = false,
  defaultFirst = true,
  dismissed = false,
}: {
  /** The row ids in the order the list shows them (after filters). */
  ids: readonly string[];
  /** The address's value (?task=T-0003), or null. */
  requested: string | null;
  /**
   * The page can show a record that is not in the list (a filter hides it, a deep
   * link to an archived note): keep it selected rather than falling back.
   */
  keepUnlisted?: boolean;
  /** Select the first row on a desktop when the address names none. */
  defaultFirst?: boolean;
  /** The owner closed the inspector on a desktop: no first-row default until they pick a row again. */
  dismissed?: boolean;
}): Selection {
  if (requested && (keepUnlisted || ids.includes(requested))) return { id: requested, implicit: false };
  if (!defaultFirst || dismissed || ids.length === 0) return { id: null, implicit: false };
  return { id: ids[0], implicit: true };
}

export type StepKey = "ArrowDown" | "ArrowUp" | "Home" | "End";

export function isStepKey(key: string): key is StepKey {
  return key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End";
}

/** The id a key moves to from `current`; null when there is nowhere to go (an empty list, or already at the edge). */
export function stepSelection(ids: readonly string[], current: string | null, key: StepKey): string | null {
  if (ids.length === 0) return null;
  const last = ids.length - 1;
  const at = current === null ? -1 : ids.indexOf(current);
  let next: number;
  if (key === "Home") next = 0;
  else if (key === "End") next = last;
  // From nothing (or a record not in the list) Down starts at the top, Up at the bottom.
  else if (at === -1) next = key === "ArrowDown" ? 0 : last;
  else next = key === "ArrowDown" ? Math.min(at + 1, last) : Math.max(at - 1, 0);
  return next === at ? null : ids[next];
}

/** The address of a record: this page's query with `param` set, the rest kept. */
export function recordHref(pathname: string, query: string, param: string, id: string): string {
  const q = new URLSearchParams(query);
  q.set(param, id);
  return `${pathname}?${q.toString()}`;
}
