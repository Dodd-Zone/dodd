// How this core was delivered: "artifact" when the folder is a release artifact
// (a `dodd-release.json` manifest at its root, docs/shipping.md "Release artifacts"),
// else "source" (a git clone or another source tree). An artifact runs its shipped
// build with `next start` and needs no pnpm install; a source tree installs and runs
// `next dev`. The launcher, /api/health and doctor all decide with this one check.
import fs from "node:fs";
import path from "node:path";

/** The manifest's file name; ops/scripts/lib/release-artifact.mjs MANIFEST_FILE is the same name. */
export const RELEASE_MANIFEST = "dodd-release.json";

/** "artifact" or "source". */
export function coreDist(coreRoot) {
  return fs.existsSync(path.join(coreRoot, RELEASE_MANIFEST)) ? "artifact" : "source";
}
