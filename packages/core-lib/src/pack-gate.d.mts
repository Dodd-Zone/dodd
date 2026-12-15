import type { ArtifactIdentity, PackManifest, PackState, Reason } from "./pack-host.mjs";

export const PACK_MANIFEST_FILE: "dodd.pack.yaml";
export const MACHINE_FILE: ".dodd/machine.yaml";
export const HOST_CAPABILITIES: readonly string[];

export interface PackFolder {
  dir: string;
  file: string | null;
  /** core: the core's own modules; legacy: naming file or none; contract: has a schema (maybe damaged); unpacked: no pack folder found. */
  kind: "core" | "legacy" | "contract" | "unpacked";
  id: string;
  idSource: "core" | "manifest" | "naming" | "folder" | "damaged";
  version: string | null;
  state: PackState | "legacy" | "core";
  reasons: Reason[];
  held: boolean;
  manifest?: PackManifest;
  /** The installed identity computed for the lock check, if available. Check the gate decision before use. */
  artifact?: ArtifactIdentity;
  contributions?: Map<string, { type: string; state: "active" | "disabled"; reason?: Reason }>;
}
export interface GateError { job: string; configPath: string; message: string }

export function folderKey(dir: string): string;
export function locatePackFolder(root: string): { dir: string; tooDeep?: number } | null;
export function packDirOf(root: string): string | null;
/** The folder name and the manifest `name` of a module folder (the manifest is read tolerantly). */
export function moduleNamesOfFolder(moduleDir: string): string[];
export function classifyPackFolder(dir: string):
  | { kind: "legacy"; dir: string; file: string | null; idSource: "naming" | "folder"; namingId: string }
  | { kind: "contract"; dir: string; file: string; manifest?: PackManifest; invalid?: string };
export function readPackOverrides(workspaceRoot: string): { ok: boolean; overrides: Record<string, { enabled: boolean }>; message?: string };
export const IDENTITY_SKIPPED: { readonly files: readonly string[]; readonly folders: readonly string[] };
export const MAX_IDENTITY_FILES: number;
export function identityFiles(packDir: string, manifest: PackManifest, opts?: { maxFiles?: number }): {
  files: string[];
  dirs: string[];
  problem: { code: "too-many-files" | "linked-folder"; path: string; message: string } | null;
};
export function installedIdentity(packDir: string, manifest: PackManifest): ArtifactIdentity | undefined;
export function packGateFiles(workspaceRoot: string, moduleRoots: string[]): string[];
export function gatePacks(input: {
  workspaceRoot: string;
  coreRoot?: string | null;
  coreVersion?: string | null;
  platform?: string;
  capabilities?: readonly string[];
  /** A lock to check instead of <workspaceRoot>/dodd.packs.lock.json, such as the updater's candidate lock. Relative to workspaceRoot; a missing file is `lock-invalid`. Trusted callers only, never a path from a request, config or pack. */
  lockFile?: string | null;
  /** `aliases`: the other names a module goes by, such as its manifest name when it differs from the folder name. */
  modules: { name: string; root: string; aliases?: string[] }[];
}): {
  decisions: { held: boolean; folder: PackFolder; reason?: Reason }[];
  folders: PackFolder[];
  errors: GateError[];
  /** Not errors: lock entries for packs that are not installed on this machine, and leftover "off" overrides (`kind: "stale-override"`). */
  notes: { id: string; message: string; kind?: "stale-override" }[];
};
