// What a page holds that is not saved: leave-guard.ts asks before it is lost, page/use-refresh.ts does not load another build over it.

export interface Guard {
  what: string;
  /** The title of the record it belongs to. */
  of?: string;
  /** An address where the form still stands: only a filter or a tab changed. */
  stays: (to: URL) => boolean;
  freeUntil: number;
  /** The address of the page for which it was given up ("Discard changes"). The next question takes that back, and a changed text is another guard. */
  gone?: string;
}

/** After a yes the way is free: going back takes a moment, and comes by the question again. */
const FREE_MS = 3000;
export const address = (to: URL | Location) => to.pathname + to.search;
export const free = (g: Guard): void => void (g.freeUntil = performance.now() + FREE_MS);

export const guards = new Set<Guard>();
/** Open forms with text that their record keeps. Leaving asks nothing then. */
export const kept = new Set<object>();
/** A page is asked for: what was just given up is given up for this one, however long it takes. */
export function giveUpFor(to: URL): void {
  for (const g of guards) if (performance.now() <= g.freeUntil && !g.stays(to)) g.gone = address(to);
}
export const holding = (to?: URL) => [...guards].filter((g) => performance.now() > g.freeUntil && !(to && g.stays(to)));
