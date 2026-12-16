// How this core was delivered: "artifact" when the folder is a release artifact
// (a `dodd-release.json` manifest file at its root and no `.git`, docs/shipping.md
// "Release artifacts"), else "source" (a git clone or another source tree). An artifact
// runs its shipped build with `next start` and needs no pnpm install; a source tree
// installs and runs `next dev`. The launcher, /api/health and doctor all decide with
// this one check. A manifest inside a git checkout is a stray file, never a reason to
// skip the install: the checkout stays "source" and `strayManifest` names it.
import fs from "node:fs";
import path from "node:path";

/** The manifest's file name; ops/scripts/lib/release-artifact.mjs MANIFEST_FILE is the same name. */
export const RELEASE_MANIFEST = "dodd-release.json";

const hasManifest = (coreRoot) => fs.statSync(path.join(coreRoot, RELEASE_MANIFEST), { throwIfNoEntry: false })?.isFile() === true;
const isGitCheckout = (coreRoot) => fs.existsSync(path.join(coreRoot, ".git"));

/** "artifact" or "source". */
export function coreDist(coreRoot) {
  return hasManifest(coreRoot) && !isGitCheckout(coreRoot) ? "artifact" : "source";
}

/** A release manifest in a git checkout: ignored, and worth a warning. */
export function strayManifest(coreRoot) {
  return hasManifest(coreRoot) && isGitCheckout(coreRoot);
}
