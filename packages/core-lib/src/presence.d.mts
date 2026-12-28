import type { folderMemory } from "./file-memory.mjs";

export const WORKING_MS: number;
export const IDLE_MS: number;
export const STALE_MS: number;
export const THROTTLE_MS: number;
export const NOTE_MAX: number;
export const EVENTS: readonly string[];
export type PresenceState = "working" | "idle" | "stale" | "gone";
export interface PresenceNote {
  doing?: string;
  committed?: string;
  next?: string;
  at?: string;
}
export interface PresenceRecord {
  session: string;
  harness?: string;
  instance?: string | null;
  startedAt?: string;
  lastSeen: string;
  lastEvent?: string;
  cwd?: string;
  repo?: string | null;
  gitDir?: string | null;
  worktree?: string | null;
  branch?: string | null;
  task?: string;
  parent?: string;
  note?: PresenceNote;
  noticesSeen?: string;
  /** Checkouts the session's push / wt land commands targeted (git -C, cd), newest first, at most 5. */
  targets?: { repo: string; worktree: string; branch: string | null; at: string }[];
  [key: string]: unknown;
}
export interface PresenceRow extends PresenceRecord {
  state: PresenceState;
}
export function isSessionId(s: unknown): s is string;
export function presenceDir(stateDir: string): string;
export function presenceFile(stateDir: string, session: string): string;
export function readPresence(stateDir: string, session: string): PresenceRecord | null;
export function gitInfo(cwd: string, readRepo?: (address: string) => string | null): { worktree: string | null; gitDir: string | null; branch: string | null; repo: string | null };
export function presenceState(rec: PresenceRecord | null | undefined, now?: number): PresenceState;
export function touchPresence(
  stateDir: string,
  opts: { session: string; event: string; cwd?: string; harness?: string; instance?: string | null; now?: number; throttleMs?: number },
): { written: boolean; record: PresenceRecord | null; created: boolean };
export function patchPresence(stateDir: string, session: string, patch: Record<string, unknown>): boolean;
export function capNote(s: unknown): string;
export function setPresenceNote(
  stateDir: string,
  session: string,
  fields: { doing?: string | null; committed?: string | null; next?: string | null; task?: string | null; parent?: string | null },
  opts?: { harness?: string; now?: number },
): PresenceRecord;
export function listPresence(
  stateDir: string,
  opts?: { now?: number; includeIdle?: boolean; includeStale?: boolean; repo?: string | null; memory?: typeof folderMemory | null },
): PresenceRow[];
export function ago(iso: string, now?: number): string;
export function siblingLine(stateDir: string, me: PresenceRecord | null, now?: number): string | null;
