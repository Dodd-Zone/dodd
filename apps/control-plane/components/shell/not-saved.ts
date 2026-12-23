// What a page holds that is not saved: leave-guard.ts asks before it is lost, page/use-refresh.ts does not load another build over it.

export interface Guard {
  what: string;
  /** An address where the form still stands: only a filter or a tab changed. */
  stays: (to: URL) => boolean;
  freeUntil: number;
}

export const guards = new Set<Guard>();
export const holding = (to?: URL) => [...guards].filter((g) => performance.now() > g.freeUntil && !(to && g.stays(to)));
