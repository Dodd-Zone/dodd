// The loader of System > Jobs: every scheduled job with its state, where it comes from, and what the scheduler does now.
// Pinned by scripts/jobs-read.selftest.ts.

import os from "node:os";
import path from "node:path";
import { loadWorkspaceConfig, type LoadedWorkspaceConfig, type RestartReason } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks } from "@/lib/data/packs";
import { inJobOrder, sourceForDir, type JobSource } from "@/lib/job-groups";
import { allJobsPaused, jobsWithState, restartReasons, workspaceConfigStatus } from "@/lib/jobs";
import { jobDefinitions, loadJobsConfig } from "@/lib/scan";
import { schedulerRunning, schedulerState } from "@/lib/scheduler-state";
import type { JobState, JobSummary } from "@/lib/types";
import { pageLoader, type PageError } from "./page-view";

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
}
export interface JobsView {
  rows: ListedJob[];
  /** Null: not known. */
  paused: boolean | null;
  scheduler: { running: boolean; state: string; reason: string | null; message: string | null };
  /** Why dodd.config.yaml can't be used. */
  configError: string | null;
}

const BLANK: JobsView = { rows: [], paused: null, scheduler: { running: true, state: "unknown", reason: null, message: null }, configError: null };

/** The words of an error without the folders of this computer: a file is told from the workspace, the core or the folder they lie in. */
function plain(text: string): string {
  const dirs = [WORKSPACE_ROOT, ROOT, path.dirname(WORKSPACE_ROOT), path.dirname(ROOT), os.homedir()].sort((a, b) => b.length - a.length);
  return dirs.flatMap((dir) => [dir, dir.replaceAll("\\", "/")]).reduce((said, dir) => said.replaceAll(`${dir}\\`, "").replaceAll(`${dir}/`, ""), text);
}

function definitions() {
  try {
    return jobDefinitions();
  } catch (err) {
    throw new Error(`The folders of the jobs can't be read: ${plain((err as Error).message)}`);
  }
}

/** From the definition, with what the workspace sets, for a job whose state can't be read. */
function fromDefinition(id: string, config: ReturnType<typeof loadJobsConfig>[string], ws: LoadedWorkspaceConfig): JobAbout {
  const { display, description, runner } = config as unknown as JobAbout;
  const set = ws.error ? undefined : ws.config.jobs?.[id];
  const agent = runner === "claude" && set?.agent ? { harness: set.agent.harness } : undefined;
  return { display: { ...display, category: set?.category?.trim() || display.category, group: set?.group?.trim() || display.group }, description, runner, agent };
}

export const loadJobsPage = pageLoader("Jobs", BLANK, () => {
  const partial: PageError[] = [];
  /** One source that fails is named, and the others stay. */
  const read = <T,>(name: string, without: string, from: () => T, otherwise: T): T => {
    try {
      return from();
    } catch (err) {
      partial.push({ name, reason: `${without} The system says: ${plain((err as Error).message)}` });
      return otherwise;
    }
  };

  const packs = read("Packs", "All jobs stand under Core.", () => listPacks().map(({ id, label, dir }) => ({ id, label, dir })), []);
  const found = definitions();
  const { states, restart, paused, configError } = read("Run state", "Which jobs are on, whether all are paused, their schedules and their runs are not known.", () => ({
    states: new Map(jobsWithState().map((s) => [s.name, s as JobState])),
    restart: restartReasons(found.jobs),
    paused: allJobsPaused() as boolean | null,
    configError: workspaceConfigStatus().error,
  }), { states: new Map<string, JobState>(), restart: new Map<string, RestartReason>(), paused: null, configError: null });

  const jobs = Object.entries(loadJobsConfig(found)).map(([id, config]): ListedJob => {
    const invalid = config.invalid ? plain(String(config.invalid)) : undefined;
    if (invalid) partial.push({ name: id, reason: invalid, item: true });
    const state = states.get(id) ?? null;
    const about = state ?? (invalid ? null : fromDefinition(id, config, loadWorkspaceConfig(WORKSPACE_ROOT)));
    return { id, name: String(config.name), state, about, invalid, restart: invalid ? null : restart.get(id) ?? null, source: sourceForDir(typeof config.defDir === "string" ? config.defDir : null, packs) };
  });
  const { state = "unknown", reason = null, message = null } = schedulerState() ?? {};
  return {
    rows: inJobOrder(jobs),
    paused,
    scheduler: { running: schedulerRunning(), state, reason, message },
    configError: configError && plain(configError),
    partial,
  };
});
