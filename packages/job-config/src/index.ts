// @dodd/job-config — schema, loader, and auto-discovery for scheduled-job
// definitions. Consumed as TypeScript source via tsx (no build step).

export {
  JobConfigSchema,
  DisplaySchema,
  RunnerSchema,
  JobTypeSchema,
  defaultJobGroup,
} from "./schema.ts";
export type { JobConfig, Runner, JobType } from "./schema.ts";

export {
  loadJobConfig,
  discoverJobs,
  formatZodError,
} from "./load.ts";
export type { DiscoveryResult, DiscoverJobsOptions, JobConfigError } from "./load.ts";

export {
  MODULE_MANIFEST_FILE,
  ModuleManifestSchema,
  ModuleConfigFieldSchema,
  InboundContributionSchema,
  OverviewContributionSchema,
  AttentionContributionSchema,
  PageContributionSchema,
  discoverModules,
  listModules,
  moduleContributions,
} from "./modules.ts";
export type {
  ModuleManifest,
  ModuleInfo,
  ModuleDiscovery,
  DiscoverModulesOptions,
  InboundContribution,
  OverviewContribution,
  AttentionContribution,
  PageContribution,
  ContributionKind,
  ModuleContributions,
} from "./modules.ts";

export { PACK_MANIFEST_FILE, HOST_CAPABILITIES, gateModules, installedIdentity, packGateFiles } from "./pack-gate.ts";
export type { PackNote, PackStatus, PackGateOptions } from "./pack-gate.ts";

export {
  WORKSPACE_CONFIG_FILE,
  WorkspaceConfigSchema,
  loadWorkspaceConfig,
  resolveModuleConfig,
  effectiveEnabled,
  writeJobEnabled,
  writeJobSchedule,
  writeSchedulerPaused,
  scheduleOverride,
  timezoneOverride,
  categoryOverride,
  groupOverride,
  jobNote,
  writeJobNote,
  isSchedulerPaused,
} from "./workspace-config.ts";
export type { WorkspaceConfig, LoadedWorkspaceConfig } from "./workspace-config.ts";
