export const PACK_MANIFEST_SCHEMA: "dodd.pack/1";
export type PacksLockSchema = "dodd.packs.lock/1" | "dodd.packs.lock/2";
/** The lock schemas this core reads; anything else is invalid. */
export const PACKS_LOCK_SCHEMAS: readonly PacksLockSchema[];
/** The schema the lock writer writes. */
export const PACKS_LOCK_SCHEMA: "dodd.packs.lock/2";
export interface TrustedSource { kind: "github"; host: string; owner: string }
/** Where a `release` entry may come from. Code, not configuration. */
export const TRUSTED_SOURCES: Readonly<Record<string, Readonly<TrustedSource>>>;
/** The reserved source of an `adopted` entry. */
export const LOCAL_SOURCE: "local";
export const LOCK_FILE_NAME: "dodd.packs.lock.json";
export const HOST_PACK_APIS: readonly number[];
export const CONTRIBUTION_TYPES: readonly string[];
export const PLATFORMS: readonly string[];
export const CONFIG_SCOPES: readonly string[];
export const MAX_DOCUMENT_BYTES: number;

export interface Problem { path: string; code: string; message: string }
export interface ArtifactIdentity { algorithm: "sha256"; digest: string; bytes: number }
/** `files`: more pack paths (files or folders) the installed identity covers. */
export interface Contribution { id: string; type: string; entry?: string; needs: string[]; files?: string[] }
export interface PackManifest {
  schema: "dodd.pack/1";
  id: string;
  version: string;
  label?: string;
  description?: string;
  packApi: number;
  host: { core: string };
  platforms: string[];
  requires: { capabilities: string[]; secrets: string[] };
  dependencies: { required: Record<string, string>; optional: Record<string, string> };
  contributions: Contribution[];
  config?: { scope: string; fields: Record<string, Record<string, unknown>> };
  issues?: { destination: string };
  artifact?: ArtifactIdentity;
}
/**
 * `origin`: `release` (verified against a trusted repo at tag `v<version>`), `adopted` (the owner confirmed the
 * installed bytes; `source: "local"`) or `unknown` (read from a `/1` lock). `repo` and `commit` come with a release;
 * an adopted entry may record `commit`. `modules`: the module names the pack contributes, so a lost manifest can be
 * traced to its folder; always present (maybe empty) in `/2`, optional and maybe partial in `/1`.
 */
export interface LockEntry {
  version: string;
  source: string;
  repo?: string;
  commit?: string;
  /** The reader always sets it; a hand-built `/1` entry may leave it out. */
  origin?: "release" | "adopted" | "unknown";
  modules?: string[];
  artifact: ArtifactIdentity;
  enabled: boolean;
}
export interface PacksLock { schema: PacksLockSchema; packs: Map<string, LockEntry> }
export interface HostFacts { coreVersion: string; packApis?: number[]; platform?: string; capabilities?: string[] }
export interface Reason { code: string; message: string }
export type PackState = "active" | "disabled" | "incompatible" | "broken";
export interface ResolvedPack {
  id: string;
  version: string;
  state: PackState;
  reasons: Reason[];
  contributions: Map<string, { type: string; state: "active" | "disabled"; reason?: Reason }>;
}

export function isValidPackId(id: unknown): boolean;
export function parsePackManifest(input: string | Uint8Array | object): { ok: boolean; errors: Problem[]; manifest?: PackManifest };
export function parsePacksLock(input: string | Uint8Array | object, opts?: { sources?: Readonly<Record<string, unknown>> }): { ok: boolean; errors: Problem[]; lock?: PacksLock };
/** Writes `/2` unless `lock.schema` is `/1` (an existing file read back). Throws when the output would not read back, or a `/1` write would drop `repo`, `commit` or `origin`. */
export function stringifyPacksLock(lock: Omit<PacksLock, "schema"> & { schema?: PacksLockSchema }, opts?: { sources?: Readonly<Record<string, unknown>> }): string;
export function readPackManifestFile(file: string): { ok: boolean; errors: Problem[]; manifest?: PackManifest };
export function readPacksLockFile(file: string): { ok: boolean; errors: Problem[]; lock?: PacksLock; missing?: boolean };
export function artifactIdentityOf(bytes: Uint8Array): ArtifactIdentity;
export function verifyArtifact(bytes: Uint8Array, identity: ArtifactIdentity): { ok: boolean; code?: string; message?: string };
export function checkHostCompatibility(manifest: PackManifest, host: HostFacts): { compatible: boolean; reasons: Reason[] };
export function resolvePacks(input: {
  host: HostFacts;
  installed: { manifest: PackManifest; artifact?: ArtifactIdentity; enabled?: boolean }[];
  lock?: PacksLock | null;
}): { order: string[]; packs: Map<string, ResolvedPack> };
export function planDisable(
  resolution: { packs: Map<string, ResolvedPack> },
  id: string,
): { ok: boolean; stops?: { pack: string; contribution: string; type: string }[]; preserved?: string[]; code?: string; message?: string };
export function chooseVersion(input: {
  host: HostFacts;
  available: PackManifest[];
  lockedVersion?: string | null;
}): { chosen: PackManifest | null; locked: PackManifest | null; fallback: boolean; reasons: Reason[] };
