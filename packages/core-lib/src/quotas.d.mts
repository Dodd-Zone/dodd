export type Harness = "claude-code" | "antigravity" | "codex";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type TaskWeight = "quick" | "short" | "medium" | "long";

export const HARNESSES: readonly Harness[];
export const EFFORTS: readonly Effort[];
export const MODEL_NAME_RE: RegExp;
export const FIVE_HOUR_MIN: number;
export const SEVEN_DAY_MIN: number;
export const QUOTA_THRESHOLDS: {
  fiveHour: Record<TaskWeight, number | null>;
  sevenDay: Record<TaskWeight, number | null>;
};

export interface UsageWindow {
  usedPct: number | null;
  resetsAt: string | null;
  reset: boolean;
  stale: boolean;
}
export interface Windows {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
}
export interface ClaudeReading {
  harness: "claude-code";
  model: string | null;
  effort: Effort | null;
  source: "statusline" | "env" | "settings" | null;
  contextUsedPct: number | null;
  windows: Windows;
  pool: "credits" | "5h+7d" | null;
  updatedAt: string | null;
}
export interface CodexReading {
  harness: "codex";
  model: string | null;
  effort: Effort | null;
  source: "rollout" | "config" | null;
  windows: Windows;
  plan: string | null;
  pool: "5h+7d";
  updatedAt: string | null;
}
export interface AgyModel {
  label: string;
  name: string;
  model: string;
  effort: Effort | null;
}
export interface AgyReading {
  harness: "antigravity";
  model: string | null;
  name: string | null;
  label: string | null;
  effort: Effort | null;
  source: "prompt" | "transcript" | null;
  pool: "5h" | "7d" | null;
  windows: Windows;
  tracked: false;
}
export interface QuotaRisk {
  window: "5h" | "7d";
  usedPct: number;
  threshold: number;
}

export function safeModelName(s: unknown): string | null;
export function safeEffort(s: unknown): Effort | null;
export function harnessDirs(env?: NodeJS.ProcessEnv, home?: string): { claude: string; codex: string; antigravity: string };
export function readTail(file: string, bytes: number): { text: string; whole: boolean };
export function toMs(v: unknown): number | null;
export function windowState(w: { usedPct: unknown; resetsAt?: unknown; updatedAt?: unknown; windowMinutes?: number }, nowMs?: number): UsageWindow | null;
export function claudePool(model: string | null): "credits" | "5h+7d";
export function readClaudeCode(opts?: { dir?: string; now?: number; sessionId?: string | null; projectDirs?: string[]; env?: NodeJS.ProcessEnv }): ClaudeReading;
export function parseTomlTop(text: string): Record<string, string>;
export function newestRollout(sessionsDir: string): string | null;
export function isRolloutPath(file: string): boolean;
export function readRollout(file: string | null): { model: string | null; effort: Effort | null; rateLimits: unknown; at: string | null };
export function readCodex(opts?: { dir?: string; now?: number; transcriptPath?: string | null }): CodexReading;
export function parseAgyModelLabel(label: string): AgyModel | null;
export function parseAgySettingsChange(text: string): AgyModel | null;
export function agyModelFromTranscript(file: string | null): AgyModel | null;
export function agyPool(model: string | null): "5h" | "7d" | null;
export function agyTranscriptPath(dir: string, conversationId: string | null): string | null;
export function readAntigravity(opts?: { dir?: string; conversationId?: string | null; rawPrompt?: string | null; transcriptPath?: string | null }): AgyReading;
export function readQuotas(opts?: {
  env?: NodeJS.ProcessEnv;
  now?: number;
  current?: Harness | null;
  sessionId?: string | null;
  transcriptPath?: string | null;
  rawPrompt?: string | null;
  projectDirs?: string[];
  dirs?: { claude: string; codex: string; antigravity: string };
}): { "claude-code": ClaudeReading | null; codex: CodexReading | null; antigravity: AgyReading | null };
export function quotaRisk(reading: { windows?: Windows } | null, weight?: TaskWeight): QuotaRisk | null;
export function quotaHealth(reading: { windows?: Windows } | null): "healthy" | "low" | "untracked";
export function describeWindows(reading: { windows?: Windows } | null): string;
