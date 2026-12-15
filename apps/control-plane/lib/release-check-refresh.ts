// When Dodd status (/status) must refresh its server data after a release-check
// run. Pure, so the selftest drives it.
//
// The page cannot rely on seeing the run go from running to idle: a run that
// ends before the first poll, or between two polls (started on System > Jobs,
// then back to /status), is never seen running. So it also compares the job's
// latest run with the data the page was rendered from: release-check.json's
// checkedAt is written during a run, so a run that started after the rendered
// checkedAt has produced (or failed to produce) newer data than the page shows.
// `done` holds the run ids already refreshed for, so a run whose result cannot
// change the rendered checkedAt (a failed run writes no file) refreshes once,
// never in a loop.

/** How often /status polls the release-check job: fast while a run is known
 *  (running, or this page is triggering one), slower while idle so a run started
 *  elsewhere (System > Jobs, the scheduler) is noticed, never while hidden. */
export const POLL_RUNNING_MS = 2000;
export const POLL_IDLE_MS = 10_000;
export function pollIntervalMs(s: { running: boolean; posting: boolean; visible: boolean }): number | null {
  if (!s.visible) return null;
  return s.running || s.posting ? POLL_RUNNING_MS : POLL_IDLE_MS;
}

export interface LatestRun {
  id: number;
  status: string;
  startedAt: string;
  endedAt: string | null;
}

export function shouldRefreshForRun(renderedCheckedAt: string | null, run: LatestRun | null, done: ReadonlySet<number>): boolean {
  if (!run || run.status === "running" || done.has(run.id)) return false;
  const started = Date.parse(run.startedAt);
  if (!Number.isFinite(started)) return false;
  if (!renderedCheckedAt) return true; // the page has no check at all; a finished run may have written one
  const rendered = Date.parse(renderedCheckedAt);
  return !Number.isFinite(rendered) || started > rendered;
}
