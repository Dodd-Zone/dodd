// The render contract: loading, empty, error, ready — four states, all
// four required at every call site.
//
// Why this is a primitive and not a convention. In the previous UI these
// states were handled ad hoc per widget, and the results were:
//
//   - Overview's "Open Tickets & PRs" rendered a header count of `0`
//     while three skeleton bars shimmered underneath it. The count had
//     resolved; the body had not. Both were on screen at once.
//   - Library's landing state was `Nothing here. Try a different view
//     or clear filters.` — error-shaped copy for the entirely normal
//     condition of the default view being empty.
//   - A failed shell fetch degraded to an em dash, visually identical
//     to a real zero. "Source is down" and "the answer is none" looked
//     the same.
//
// A discriminated union with an exhaustive renderer makes all three of
// those unwritable: there is no state in which a count and a skeleton
// can both render, and `empty` and `error` cannot share copy because
// they are separate required props.

import type { ReactNode } from "react";

export type AsyncState<T> =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error"; source: string; message: string }
  | { status: "ready"; data: T };

export const loading = <T,>(): AsyncState<T> => ({ status: "loading" });
export const empty = <T,>(): AsyncState<T> => ({ status: "empty" });
export const failed = <T,>(source: string, message: string): AsyncState<T> => ({
  status: "error",
  source,
  message,
});
export const ready = <T,>(data: T): AsyncState<T> => ({ status: "ready", data });

/** Build a state from a resolved fetch. `isEmpty` decides emptiness for
 *  the shape in hand — a list is empty when it has no rows, an object
 *  when its interesting field is missing. Passing it is mandatory so
 *  "empty" is never silently conflated with "falsy". */
export function settle<T>(
  source: string,
  result: { data: T | null; error: unknown; pending: boolean },
  isEmpty: (data: T) => boolean,
): AsyncState<T> {
  if (result.pending) return loading();
  if (result.error) {
    const message = result.error instanceof Error ? result.error.message : String(result.error);
    return failed(source, message);
  }
  if (result.data == null) return failed(source, "no response");
  return isEmpty(result.data) ? empty() : ready(result.data);
}

/** True only in `ready`. Use this to gate counts, badges, and summary
 *  numbers — the count-above-a-skeleton bug is exactly what it prevents. */
export function isReady<T>(state: AsyncState<T>): state is { status: "ready"; data: T } {
  return state.status === "ready";
}

/** Exhaustive renderer. Every branch is required; there is no fallback
 *  and no default, so adding a state later breaks compilation at each
 *  call site rather than silently rendering nothing. */
export function Async<T>({
  state,
  onLoading,
  onEmpty,
  onError,
  children,
}: {
  state: AsyncState<T>;
  onLoading: () => ReactNode;
  /** Say what the surface would contain and, where there is one, what
   *  the user can do. "Nothing here" is not acceptable copy. */
  onEmpty: () => ReactNode;
  /** Name the source that failed. A dash is not an error state. */
  onError: (err: { source: string; message: string }) => ReactNode;
  children: (data: T) => ReactNode;
}): ReactNode {
  switch (state.status) {
    case "loading":
      return onLoading();
    case "empty":
      return onEmpty();
    case "error":
      return onError({ source: state.source, message: state.message });
    case "ready":
      return children(state.data);
  }
}
