import type { EmbeddedSchedulerStatus } from "./embedded-scheduler.mjs";
import type { LeaseDescription } from "./scheduler-lease.mjs";
export const HEALTH_SCHEMA: string;
export const SUPERVISOR_FRESH_MS: number;
export const MCP_PROBE_TIMEOUT_MS: number;
export const SUPERVISOR_REFUSAL_CODES: readonly string[];
export function safeVersion(v: unknown): string | null;
export function readBuildId(dashboardDir: string, distDir?: string): string | null;
export function readSupervisorStatus(workspace: string, opts?: { now?: number; freshMs?: number; alive?: (pid: unknown) => boolean }): any;
export interface McpProbe { live: boolean; state: string; pid?: number | null; startedAt?: string | null; version?: string | null; reason?: string }
export function probeMcp(port: number, workspace: string, opts?: { timeoutMs?: number }): Promise<McpProbe>;
export interface HealthReport {
  schema: string;
  ok: boolean;
  generatedAt: string;
  scope: "web" | "all";
  mode: "supervised" | "embedded";
  version: string | null;
  buildId: string | null;
  /** How the core was delivered; null when the caller gave no core folder. */
  dist: "artifact" | "source" | null;
  supervisor: { pid: number | null; startedAt: string | null; updatedAt: string | null } | null;
  roles: Record<"web" | "mcp" | "scheduler", Record<string, unknown>>;
  /** Runs a scheduler stop cancelled with their process cleanup not verified (30 days). */
  jobs: { cleanupNotVerified: number } | null;
}
export function buildHealthReport(input: {
  now?: number;
  version?: string | null;
  buildId?: string | null;
  dev?: boolean;
  dist?: "artifact" | "source" | null;
  self: { pid: number; uptimeMs: number };
  embedded?: EmbeddedSchedulerStatus | null;
  supervisor?: any;
  lease?: LeaseDescription | null;
  mcp?: McpProbe | null;
  /** Why DODD_MCP_PORT leaves this dashboard without an MCP server (mcp-ports.mjs mcpPortProblem). */
  mcpProblem?: string | null;
  scope?: "web" | "all";
  jobs?: { cleanupNotVerified: number } | null;
}): HealthReport;
export function collectHealth(input: {
  workspace: string;
  /** The core folder: a `dodd-release.json` at its root makes `dist` "artifact". */
  coreRoot?: string | null;
  dashboardDir: string;
  distDir?: string;
  version: string | null;
  embedded: EmbeddedSchedulerStatus | null;
  mcpPort: number;
  mcpEnabled?: boolean;
  /** "web": answer without probing MCP (the supervisor's web readiness probe). */
  scope?: "web" | "all";
  jobs?: { cleanupNotVerified: number } | null;
  env?: NodeJS.ProcessEnv;
  now?: number;
}): Promise<HealthReport>;
