// What was read is one of four things: still loading, nothing there, an error with its source, or the data. "The
// source is down" and "the answer is none" never look the same, because they are different states.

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
