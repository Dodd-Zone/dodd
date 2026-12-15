export type StateOwner = "core" | "workspace" | `pack:${string}`;
export type StateLifetime = "durable" | "log" | "rebuildable" | "transient" | "machine";
export type StateSensitivity = "secret" | "private" | "local";
export type StateBackup = "required" | "optional" | "never";
export interface StateLayoutEntry {
  path: string;
  owner: StateOwner;
  lifetime: StateLifetime;
  sensitivity: StateSensitivity;
  backup: StateBackup;
  restore: boolean;
  note: string;
  legacy?: boolean;
  target?: string;
}
export const STATE_LAYOUT: readonly StateLayoutEntry[];
export const PACK_STATE_POLICY: {
  readonly root: "packs";
  readonly pattern: "packs/<id>/";
  readonly idPattern: RegExp;
  readonly owner: "pack";
  readonly sensitivity: "private";
  readonly backup: "required";
  readonly restore: true;
  readonly disable: "keep";
  readonly rules: readonly string[];
};
/** A lock file's final name: classified as LOCK_ENTRY (never backed up) wherever it is. */
export const LOCK_NAME: RegExp;
export const LOCK_ENTRY: StateLayoutEntry;
export function isValidPackId(id: unknown): id is string;
export function packStatePath(stateDir: string, id: string): string;
export type StateStatus = "known" | "legacy" | "pack" | "invalid-pack" | "unknown";
export function classifyStatePath(rel: string): { status: StateStatus; entry?: StateLayoutEntry; packId?: string };
export interface StateInventoryEntry {
  path: string;
  type: "file" | "dir" | "symlink" | "other";
  status: StateStatus;
  owner?: string;
  lifetime?: StateLifetime;
  sensitivity?: StateSensitivity;
  backup?: StateBackup;
  restore?: boolean;
  layout?: string;
  target?: string;
  bytes?: number;
  files?: number;
  truncated?: boolean;
  /** "present" when anything is in it, "empty" when it exists with nothing in it. Unmeasured entries have none. */
  state?: "empty" | "present" | "invalid";
}
/** Absent: nothing there. Empty: there, with nothing in it. Present: there, with content. Invalid: a file or link where a folder belongs. */
export type FolderState = "absent" | "invalid" | "empty" | "present";
export interface StateInventory {
  schema: "dodd.state-inventory/1";
  root: string;
  legacyRoot: boolean;
  present: boolean;
  /** The state folder itself: absent, empty (no entries) or present. */
  state: FolderState;
  entries: StateInventoryEntry[];
  /** Top-level locations a complete private state normally holds that are not there at all. */
  absent: string[];
  /** True when any folder had more files than the inventory counts (each is counted up to 5000); such an entry is never `empty`. */
  truncated: boolean;
  unknown: string[];
  summary: { known: number; legacy: number; pack: number; invalidPack: number; unknown: number; packs: string[] };
}
export function fileState(abs: string): FolderState;
export function folderState(abs: string, accept?: (name: string) => boolean): FolderState;
export function inventoryState(stateDir: string, opts?: { rootName?: string }): StateInventory;
