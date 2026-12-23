// @dodd/jobs — local node-cron scheduler engine. Consumed as TS source via tsx.

export { toCron, parseTime } from "./derive-cron.ts";
export { planRuns, nextFireIso, isSeedRecord } from "./catchup.ts";
export type { PlanItem, PlanReason } from "./catchup.ts";
export { executeJob, REFUSED_PREFIX } from "./execute.ts";
export type { ExecuteDeps, JobRunner } from "./execute.ts";
export { buildNodeInvocation, interpretNodeResult, runNodeJob } from "./run-node.ts";
export type { NodeInvocation } from "./run-node.ts";
export {
  openJobsService,
  listJobsWithState,
  jobDetail,
  ownedJobs,
  triggerJob,
  setJobEnabled,
  settlePassedFires,
  jobPackHeld,
  setJobNote,
  isJobEnabled,
  workspaceConfigError,
  isLate,
  effectiveJob,
  effectiveJobs,
  findJob,
  cronError,
  setJobSchedule,
  schedulerPaused,
  setSchedulerPaused,
  failureStreak,
  lockBusy,
  runOutcome,
  RUN_OUTCOMES,
  liveRunJob,
  reconcileStaleManualRuns,
  cleanupNotVerified,
  restartReason,
  runningJobs,
} from "./service.ts";
export type {
  JobsService,
  JobsServiceOptions,
  JobWithState,
  RunBrief,
  RestartReason,
  RunOutcome,
  Window30d,
  JobDetail,
  TriggerOptions,
  TriggerResult,
  EnabledResult,
  ScheduleResult,
  PauseResult,
} from "./service.ts";
// The one config.yaml parser. Re-exported so consumers (the dashboard) read job
// definitions through the same schema the scheduler validates against.
export { discoverJobs, effectiveEnabled, loadWorkspaceConfig, listModules, moduleContributions, packGateFiles, resolveModuleConfig } from "@dodd/job-config";
export { discoverJobDefinitions, jobSources } from "./discover.ts";
export { standsAt, unreadableDefinitions } from "./unreadable-definitions.ts";
export type { ModuleInfo, ModuleManifest, InboundContribution, PageContribution } from "@dodd/job-config";
export type {
  JobConfig as JobDefinition,
  JobConfigError,
  WorkspaceConfig,
  LoadedWorkspaceConfig,
} from "@dodd/job-config";
export { startScheduler } from "./scheduler.ts";
export type { SchedulerHandle, SchedulerOptions } from "./scheduler.ts";
export { isoWeekOf, isoWeekParity, shouldSkipWeek } from "./week-rules.ts";
export { resolveCapabilities } from "./capabilities.ts";
export { renderPrompt, moduleConfigFor } from "./render.ts";
