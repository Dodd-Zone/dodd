// The loaders of System > Jobs: every scheduled job with its state, where it comes from, and what the scheduler does now; and one job with its
// last runs. Both are the same read, so a row and its panel say the same. Pinned by scripts/jobs-read.selftest.ts and scripts/job-record.selftest.ts.

import os from "node:os";
import path from "node:path";
import { loadWorkspaceConfig, unreadableDefinitions, type LoadedWorkspaceConfig, type RestartReason } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { recheckContributions } from "@/lib/data/contributions";
import { runningFacts } from "@/lib/data/job-facts";
import { listPacks } from "@/lib/data/packs";
import { withoutContent } from "@/lib/format/invalid-file";
import { CORE_SOURCE, inJobOrder, sourceForDir, type JobSource } from "@/lib/job-groups";
import { allJobsPaused, jobRun, jobsWithState, recentRunsFor, restartReasons, workspaceConfigStatus } from "@/lib/jobs";
import type { JobRun } from "@/lib/jobs-data-types";
import type { OutsideRow, UnreadTool } from "@/lib/outside-rows";
import { jobDefinitions, loadJobsConfig } from "@/lib/scan";
import { schedulerRunning, schedulerState } from "@/lib/scheduler-state";
import type { JobState, JobSummary } from "@/lib/types";
import { readOutside } from "./outside";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";

/** What a job is and what runs it: known from its definition, too. */
export interface JobAbout extends Pick<JobState, "description" | "runner"> {
  display: { summary?: string; category?: string; group?: string };
  agent?: { harness: string };
}
/** `state` is null when it could not be read; `invalid` says why the definition can't be used, and then there is no `about`. */
export interface ListedJob extends Pick<JobSummary, "id" | "name" | "state" | "invalid"> {
  source: JobSource;
  about: JobAbout | null;
  /** The definition on the disk takes effect only after Dodd is started again: its config.yaml was "changed" since the start, or the
   *  job was "added" since, and then it has no `state` yet. Null: nothing waits for a restart, or it is not known. */
  restart: RestartReason | null;
  /** No definition of this name can be used, so the scheduler leaves its starts out (jobPackHeld). One that is `invalid` and not held has a
   *  second definition that can be used: its starts go on, until the restart by the definition that was read at the start. */
  held: boolean;
  /** This scheduler starts jobs now: it isn't off, and they aren't paused. Only then can one be late. */
  starts: boolean;
}
export interface Scheduling {
  /** Null: not known. */
  paused: boolean | null;
  scheduler: { running: boolean; state: string; reason: string | null; message: string | null };
}
export interface JobsView extends Scheduling {
  /** Dodd's own jobs, then the schedules that other tools keep. */
  rows: (ListedJob | OutsideRow)[];
  /** The tools whose schedules could not be read, or not all of them. */
  unread: UnreadTool[];
  /** Why dodd.config.yaml can't be used. */
  configError: string | null;
}
/** One job, for the panel. */
export interface JobRecord extends ListedJob, Scheduling {
  /** The last 20, newest first; null when they could not be read. */
  runs: JobRun[] | null;
  /** Since when it is on; null when it is off or that is not known. */
  onSince: string | null;
  /** What the last run of an agent took, where that is known. */
  lastTokens: number | null;
  /** The state and the runs are the ones of an earlier reading, because this one could not read them. */
  before?: true;
}

const RUNS = 20;
const BLANK: JobsView = { rows: [], unread: [], paused: null, scheduler: { running: true, state: "unknown", reason: null, message: null }, configError: null };

/** A text without the folders of this computer: a file is told from the workspace, the core or the folder they lie in. */
function plain(text: string): string {
  const dirs = [WORKSPACE_ROOT, ROOT, path.dirname(WORKSPACE_ROOT), path.dirname(ROOT), os.homedir()].sort((a, b) => b.length - a.length);
  return dirs.flatMap((dir) => [dir, dir.replaceAll("\\", "/")]).reduce((said, dir) => said.replaceAll(`${dir}\\`, "").replaceAll(`${dir}/`, ""), text);
}
/** The same for an error, without what a parser quotes from a file. */
const says = (err: unknown) => plain(withoutContent((err as Error).message));

/** A definition in the core's own folder. The one of a pack lies elsewhere. */
const inCore = (dir: string) => !path.relative(ROOT, dir).startsWith("..") && !path.isAbsolute(path.relative(ROOT, dir));

function definitions() {
  try {
    return jobDefinitions();
  } catch (err) {
    throw new Error(`The folders of the jobs can't be read: ${says(err)}`);
  }
}

/** From the definition, with what the workspace sets, for a job whose state can't be read. */
function fromDefinition(id: string, config: ReturnType<typeof loadJobsConfig>[string], ws: LoadedWorkspaceConfig): JobAbout {
  const { display, description, runner } = config as unknown as JobAbout;
  const set = ws.error ? undefined : ws.config.jobs?.[id];
  const agent = runner === "claude" && set?.agent ? { harness: set.agent.harness } : undefined;
  return { display: { ...display, category: set?.category?.trim() || display.category, group: set?.group?.trim() || display.group }, description, runner, agent };
}

/** One source that fails is named, and the others stay. */
const readsInto = (partial: PageError[]) => <T,>(name: string, without: string, from: () => T, otherwise: T): T => {
  try {
    return from();
  } catch (err) {
    partial.push({ name, reason: `${without} The system says: ${says(err)}` });
    return otherwise;
  }
};

/** All jobs, or only the one with this name. */
function readJobs(only?: string): Omit<JobsView, "rows" | "unread"> & { rows: ListedJob[]; partial: PageError[] } {
  const partial: PageError[] = [];
  const read = readsInto(partial);
  const known = () => read("Packs", "All jobs stand under Core.", () => {
    recheckContributions(); // the definitions are read anew, too: one that knows its pack and one that doesn't would stand in two places
    return listPacks().map(({ id, label, dir }) => ({ id, label, dir }));
  }, []);
  let packs = known();
  const found = definitions();
  // The packs were read while another program wrote dodd.config.yaml or held a file of theirs: once more, or their jobs would stand under Core.
  if (!partial.length && found.jobs.some(({ defDir }) => !inCore(defDir) && sourceForDir(defDir, packs) === CORE_SOURCE)) packs = known();
  const { states, restart, paused, configError } = read("Job states and runs", "Which jobs are on, whether all are paused, their schedules and their runs are not known.", () => ({
    states: new Map(jobsWithState(only).map((s) => [s.name, s as JobState])),
    restart: restartReasons(found.jobs),
    paused: allJobsPaused() as boolean | null,
    configError: workspaceConfigStatus().error,
  }), { states: new Map<string, JobState>(), restart: new Map<string, RestartReason>(), paused: null, configError: null });
  const { state: how = "unknown", reason = null, message = null } = schedulerState() ?? {};
  const scheduler = { running: schedulerRunning(), state: how, reason, message };

  const usable = new Set(found.jobs.map((j) => j.name));
  const jobs = Object.entries(loadJobsConfig(found)).filter(([id]) => only === undefined || id === only).map(([id, config]): ListedJob => {
    const invalid = config.invalid ? plain(String(config.invalid)) : undefined;
    if (invalid) partial.push({ name: id, reason: invalid, item: true });
    const state = states.get(id) ?? null;
    const about = state ?? (invalid ? null : fromDefinition(id, config, loadWorkspaceConfig(WORKSPACE_ROOT)));
    return {
      id, name: String(config.name), state, about, invalid, restart: invalid ? null : restart.get(id) ?? null, starts: scheduler.running && paused !== true, held: !usable.has(id),
      source: sourceForDir(typeof config.defDir === "string" ? config.defDir : null, packs),
    };
  });
  return { rows: inJobOrder(jobs), paused, scheduler, configError: configError && plain(configError), partial };
}

export const loadJobsPage = pageLoader("Jobs", BLANK, async () => {
  const { rows, ...own } = readJobs();
  const { outside, unread } = await readOutside();
  return { ...own, rows: [...rows, ...outside], unread };
});

/** One job with its last runs. */
export const loadJob = recordLoader<JobRecord>("This job", async (id) => {
  const { rows: [job], partial, paused, scheduler, configError } = readJobs(id);
  // Without that file nobody knows which packs there are, so a job of a pack is not gone: it can't be read.
  if (!job && configError) throw new Error(`dodd.config.yaml can't be used, so the jobs of the packs are not known: ${configError}`);
  // Nor is one whose folder nobody may look into.
  if (!job && unreadableDefinitions(ROOT, WORKSPACE_ROOT)) throw new Error("Some folders of job definitions can't be read, so it is not known whether this job is still there.");
  if (!job) return null;
  // Its switch, schedule and note stand in that file, too. What the scheduler goes by without it are the defaults, and they are not what the owner has set.
  const unset = configError !== null && job.state?.managedBy === "jobs";
  if (unset) partial.push({ name: "dodd.config.yaml", reason: `The file can't be used, so the switch, the schedule and the note of this job are not known. Correct it. ${configError}` });
  const more = readsInto(partial)<Pick<JobRecord, "runs" | "onSince" | "lastTokens">>("Runs", "Its runs, and since when it is on, are not known.", () => ({ runs: recentRunsFor(id, RUNS).map(jobRun), ...runningFacts(id) }), { runs: null, onSince: null, lastTokens: null });
  // Its own definition is what the panel says first, and not something missing beside the rest.
  return { ...job, ...(unset ? { state: null } : {}), paused, scheduler, ...more, partial: partial.filter((p) => !p.item) };
});
