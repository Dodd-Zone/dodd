export const UNREADABLE_GRACE_MS: number;
export type LockRecord = Record<string, unknown>;
export type LockHolder = LockRecord | { unreadable: true; mtimeMs: number };
export type StaleVerdict = boolean | { stale: boolean; why?: string };
export function tombstonePath(file: string, now?: Date): string;
export function readLock(file: string): LockHolder | null;
export function takeLock<R extends LockRecord>(
  file: string,
  record: R,
  opts?: { isStale?: (holder: LockHolder) => StaleVerdict; now?: () => number },
): { ok: true; record: R; previous: LockHolder | null } | { ok: false; holder: LockHolder | null; why: string };
export function updateLock(file: string, record: LockRecord): void;
export function releaseLock(file: string): boolean;
export function retrying<T>(fn: () => T, options?: { retries?: number }): T;
export function pruneTombstones(dir: string, maxAgeMs?: number, now?: number): void;
/** The time by the clock that dates the files beside `file`. */
export function timeBeside(file: string): number;
