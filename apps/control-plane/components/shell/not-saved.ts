// What a page holds that is not saved: leave-guard.ts asks before it is lost, page/use-refresh.ts does not load another build over it.

export interface Guard {
  what: string;
  /** The title of the record it belongs to. */
  of?: string;
  /** An address where the form still stands: only a filter or a tab changed. */
  stays: (to: URL) => boolean;
  freeUntil: number;
}

export const guards = new Set<Guard>();
/** Open forms with text that their record keeps. Leaving asks nothing then. */
export const kept = new Set<object>();
export const holding = (to?: URL) => [...guards].filter((g) => performance.now() > g.freeUntil && !(to && g.stays(to)));
