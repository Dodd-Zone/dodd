// Types for the parts of versions.mjs the dashboard imports (lib/data/install.ts).
export interface VersionFolder {
  /** <org>/versions, the folder that holds state.json. */
  root: string;
  /** The repo name: dodd-core, dodd-acme. */
  name: string;
  version: string;
  /** A -legacy folder: the checkout from before the layout. */
  legacy: boolean;
  /** The junction the rest of Dodd names (<org>/dodd-core). */
  link: string;
  /** The release folder's real path. */
  dir: string;
}
/** The release folder a path is (through its junction), or null outside the versions layout. */
export function versionInfo(p: string): VersionFolder | null;
/** The repo name of a checkout: dodd-acme for versions/dodd-acme@0.7.0, else the folder name. */
export function repoName(p: string): string;
/** Same path, compared on the native real path (junctions and 8.3 short names resolved). */
export function samePath(a: string, b: string): boolean;
