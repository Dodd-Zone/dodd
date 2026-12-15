// @dodd/core-lib — generic shared helpers for Dodd services.
// Consumed as TypeScript source via tsx (no build step); see package.json exports.

export { findRepoRoot, repoRootFrom } from "./paths.ts";
export { resolveWorkspace } from "./workspace.ts";
export { aliasLegacyEnv, withLegacyEnv, stateDirOf, configFileOf, manifestFileOf } from "./legacy-names.ts";
export type { WorkspacePaths } from "./workspace.ts";
export { loadEnv, requireEnv } from "./env.ts";
export { writeFileAtomic } from "./fs-atomic.ts";
export { compareVersions, coreVersion, satisfiesRange } from "./version.mjs";
export { openDb } from "./db.ts";
export type { OpenDbOptions } from "./db.ts";
