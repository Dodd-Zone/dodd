import type { StateBackup, StateSensitivity, StateStatus } from "./state-layout.mjs";
export const BACKUP_SCHEMA: "dodd.state-backup/1";
export const RESTORE_MARKER: "restore-incomplete.json";
export const BACKUP_RECORD: "state-backup.json";
/** A folder (relative to the state folder) with its file count and size. */
export interface UnknownFolder { folder: string; files: number; bytes: number }
export interface BackupRule {
  status: StateStatus;
  layout?: string;
  backup: StateBackup | "preserve";
  sensitivity?: StateSensitivity;
}
export function backupRuleOf(rel: string): BackupRule & { carry: boolean; restore: boolean };
export function portableSegment(segment: string): boolean;
export interface BackupFile extends BackupRule { path: string; bytes: number; sqlite?: boolean; sha256?: string; method?: "sqlite-online-backup" }
export interface BackupPlan {
  present: boolean;
  files: BackupFile[];
  skipped: { path: string; reason: string }[];
  unknown: string[];
  /** Carried unknown paths by top-level folder. */
  unknownSummary: UnknownFolder[];
  /** Outermost folders holding a .dodd/, .jarvis/ or dodd.config.yaml, anywhere in the state folder. */
  nestedCopies: UnknownFolder[];
  nested: string[];
  /** Links or junctions where a restore location should be: create refuses unless allowLinks. */
  links: string[];
  unportable: string[];
  notSqlite: string[];
}
export function planStateBackup(stateDir: string, opts?: { optional?: boolean }): BackupPlan;
export function createStateBackup(
  stateDir: string,
  dest: string,
  opts?: { backupDb?: (src: string, dest: string) => Promise<void>; optional?: boolean; allowLinks?: boolean; nested?: "refuse" | "include" | "exclude"; now?: () => Date },
): Promise<{ dest: string; files: number; bytes: number; skipped: number; unknown: string[]; unknownSummary: UnknownFolder[]; excluded: UnknownFolder[]; included: UnknownFolder[]; links: string[]; notSqlite: string[]; cleaned: string[] }>;
export function verifyStateBackup(dest: string): { ok: boolean; problems: string[]; notes: string[]; files: BackupFile[]; id?: string };
export interface RestoreResult {
  ok: boolean;
  reason?: "invalid-backup" | "other-restore-incomplete" | "target-not-empty" | "conflicts" | "in-use" | "write-failed" | "verify-failed";
  restored: number;
  already: number;
  /** Existing databases with no rows that the restore replaced. */
  replaced: string[];
  /** Temp files of an interrupted restore removed by the rerun. */
  cleaned: number;
  conflicts: string[];
  /** Paths that run through a link or junction: restore does not write through links. */
  links: string[];
  problems: string[];
}
export type CountRows = (file: string) => number | null;
export function restoreState(
  dest: string,
  stateDir: string,
  opts?: { merge?: boolean; countRows?: CountRows; afterFile?: (n: number, path: string) => void; beforeRename?: (n: number, path: string) => void; rename?: (from: string, to: string) => void },
): RestoreResult;
export function abandonRestore(stateDir: string): { ok: boolean; reason?: "no-incomplete-restore" | "linked-state-folder"; removedTemp: number };
/** When a process started (opaque, stable for its life), or null when it cannot be read. */
export function processStart(pid: number): string | null;
export interface RecoveryStatus {
  schema: "dodd.state-recovery/1";
  state: "absent" | "present" | "restore-incomplete";
  present: string[];
  absent: string[];
  packs: string[];
  /** SQLite databases with no rows (machine-created): not counted as state. */
  empties: string[];
  /** Partial folders an interrupted create left beside its destination. */
  leftoverPartials: string[];
}
export function recoveryStatus(stateDir: string, opts?: { countRows?: CountRows }): RecoveryStatus;
