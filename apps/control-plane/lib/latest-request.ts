// "Latest request wins": a response is applied only while no newer request has
// started (or the search was cancelled) since it began. A slow earlier answer
// that lands after a later one is dropped instead of replacing it.
//
//   const latest = createLatest();
//   const isCurrent = latest.begin();
//   const rows = await load();
//   if (!isCurrent()) return;
//   apply(rows);
//
// `cancel()` makes every request in flight stale (a cleared search, a closed view).

export interface Latest {
  /** Start a request; the returned check says whether it is still the newest. */
  begin(): () => boolean;
  /** Make every request in flight stale. */
  cancel(): void;
}

export function createLatest(): Latest {
  let current = 0;
  return {
    begin() {
      const mine = ++current;
      return () => mine === current;
    },
    cancel() {
      current++;
    },
  };
}
