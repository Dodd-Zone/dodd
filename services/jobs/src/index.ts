// @dodd/jobs — local node-cron scheduler engine. Consumed as TS source via tsx.

export { nextFireIso, isSeedRecord } from "./catchup.ts";
export { executeJob } from "./execute.ts";
export {
  openJobsService,
  listedJobs,
  listJobsWithState,
  jobDetail,
  triggerJob,
  SettingsUnusable,
  setJobEnabled,
  settlePassedFires,
  jobPackHeld,
  setJobNote,
  isJobEnabled,
  workspaceConfigError,
  effectiveJob,
  cronError,
  setJobSchedule,
  schedulerPaused,
  setSchedulerPaused,
  lockBusy,
  runOutcome,
  reconcileStaleManualRuns,
  cleanupNotVerified,
  restartReason,
  runningJobs,
} from "./service.ts";
export type {
  JobsService,
  JobWithState,
  RunBrief,
  RunOutcome,
  RestartReason,
  JobDetail,
  TriggerResult,
  EnabledResult,
  ScheduleResult,
  PauseResult,
} from "./service.ts";
// The one config.yaml parser. Re-exported so consumers (the dashboard) read job
// definitions through the same schema the scheduler validates against.
export { discoverJobs, effectiveEnabled, isListedJob, loadWorkspaceConfig, listModules, moduleContributions, packGateFiles, resolveModuleConfig } from "@dodd/job-config";
export { discoverJobDefinitions, jobSources } from "./discover.ts";
export { standsAt, unreadableDefinitions } from "./unreadable-definitions.ts";
export type { ModuleInfo, PageContribution } from "@dodd/job-config";
export type {
  JobConfig as JobDefinition,
  LoadedWorkspaceConfig,
} from "@dodd/job-config";
export { startScheduler } from "./scheduler.ts";
