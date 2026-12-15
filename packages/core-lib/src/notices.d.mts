export const NOTICE_HEADER: string;
export const MAX_LINES: number;
export const DEFAULT_TTL_MS: number;
export const CHECK_EVERY_MS: number;
export interface Notice {
  id: string;
  at: string;
  kind: string;
  repo: string | null;
  data: Record<string, unknown>;
  text: string;
  by: string | null;
  session: string | null;
  to?: string;
  expires?: string;
}
export function noticesDir(stateDir: string): string;
export function appendNotice(
  stateDir: string,
  n: { kind: string; repo?: string | null; data?: Record<string, unknown>; text: string; by?: string | null; session?: string | null; to?: string | null; ttlMs?: number; now?: number },
): Notice;
export function readNotices(stateDir: string, opts?: { now?: number }): Notice[];
export function unreadFor(stateDir: string, opts?: { cursor?: string | null; repo?: string | null; repos?: (string | null | undefined)[] | null; session?: string | null; now?: number }): Notice[];
export function formatNotices(list: Notice[], max?: number): string;
export function activeHold(stateDir: string, repo: string | null | undefined, opts?: { now?: number }): Notice | null;
export function markSeen(stateDir: string, key: string): boolean;
export function readHeads(stateDir: string): { heads: Record<string, { sha?: string; seenAt?: string; checkedAt?: string }> };
export function recordRemoteHead(stateDir: string, o: { repo: string; branch?: string; sha: string; by?: string | null; now?: number }): Notice | null;
export function lsRemoteHead(cwd: string, branch?: string, opts?: { remote?: string; timeoutMs?: number }): string | null;
export function checkStageNow(
  stateDir: string,
  o: { cwd: string; repo: string | null; branch?: string; by?: string; now?: number; lsRemote?: (cwd: string, branch: string) => string | null },
): Notice | null;
