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

export const empty = <T,>(): AsyncState<T> => ({ status: "empty" });
export const failed = <T,>(source: string, message: string): AsyncState<T> => ({
  status: "error",
  source,
  message,
});
export const ready = <T,>(data: T): AsyncState<T> => ({ status: "ready", data });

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
