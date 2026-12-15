// The filesystem side of the Inbound contract: where a pack's files go and what an existing install holds.
// Server and script use only (it imports Node built-ins); the rules that client code needs are in
// inbound-contract.mjs. Paths follow state-layout.mjs, the .dodd/ map.
// Selftest: node packages/core-lib/src/inbound-contract.selftest.mjs

import fs from "node:fs";
import path from "node:path";
import { HOST_STATE_FILES, isSafeCachePath } from "./inbound-contract.mjs";
import { isValidPackId, packStatePath } from "./state-layout.mjs";

/** The absolute path of a pack's cache file under the legacy cache root (.dodd/cache), or null when it would leave it.
 *  The cache root is a sibling of the host state (.dodd/cache next to .dodd/inbound), so a safe
 *  cache path can never name host state. */
export function packCachePath(cacheRoot, relative) {
  if (!isSafeCachePath(relative)) return null;
  const root = path.resolve(cacheRoot);
  const file = path.resolve(root, relative);
  return file.startsWith(root + path.sep) ? file : null;
}

/** Where a pack keeps new local state: <state root>/packs/<pack id>/<relative>, the folder state-layout.mjs gives each pack.
 *  null for an invalid pack id or an unsafe relative path. */
export function packStateFile(stateDir, packId, relative) {
  if (!isValidPackId(packId) || !isSafeCachePath(relative)) return null;
  return path.join(packStatePath(stateDir, packId), relative);
}

/**
 * What an existing install already holds, by existence only: the host archive and the declared cache files that
 * are present under <state root>/cache (legacy pack caches: state-layout.mjs keeps them there). Nothing is read
 * or moved, so an install is detected without a migration. Unsafe cache paths are skipped.
 */
export function detectInboundState(stateDir, cacheFiles = []) {
  const archive = fs.existsSync(path.join(stateDir, ...HOST_STATE_FILES[0].split("/")));
  const caches = cacheFiles.filter((rel) => {
    const file = packCachePath(path.join(stateDir, "cache"), rel);
    return !!file && fs.existsSync(file);
  });
  return { archive, caches };
}
