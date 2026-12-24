// The question before a restart or an update that would stop a running job. Pure; pinned by scripts/restart-asks.selftest.ts.

/** The job that ends with the dashboard. `job` is null when it can't be read whether one runs. */
export interface RunningJob {
  job: string | null;
}

/** What a yes to `running` lets the server stop: only the job that the question named. */
export const allowed = (running: RunningJob | null, yes: unknown): boolean =>
  !running || (typeof yes === "object" && yes !== null && "job" in yes && yes.job === running.job);

const STOPS = {
  restart: ["Restarting stops it.", "Restarting stops one that is."],
  update: ["The update stops it if it has not finished by then.", "The update stops one that is."],
} as const;

export const stopsJob = ({ job }: RunningJob, by: keyof typeof STOPS): string =>
  job === null ? `Dodd can't read whether a job is running. ${STOPS[by][1]}` : `${job} is still running. ${STOPS[by][0]}`;
