// Types for the part of pack-trust.mjs the dashboard imports (lib/data/pack-trust.ts).
export interface TrustedPack {
  id: string;
  /** <owner>/<repo> on GitHub. */
  repository: string;
  /** The day the owner trusted it, as 2026-01-31. */
  trustedOn: string;
  /** The GitHub account that was signed in then, if any. */
  trustedBy: string | null;
  /** Whether GitHub attested the newest release the owner confirmed. */
  attested: boolean;
  /** The copies of this pack installed here. */
  copies: TrustedCopy[];
  /** The record's own line. Each copy has a more exact one. */
  text: string;
}
export interface TrustedCopy {
  dir: string;
  /**
   * What the copy's own Git origin says: this repository, another place, or nothing Dodd can read (`unknown`: show
   * that it is not checked). `dodd-zone` is a Dodd-Zone pack, which no trust record can change.
   */
  from: "repository" | "elsewhere" | "unknown" | "dodd-zone";
  /** The origin, without sign-in data, when it can be read. */
  where: string | null;
  /** The sentence every surface shows for this copy. */
  text: string;
}
export interface TrustView {
  /** Whether the workspace has a trust file. */
  present: boolean;
  /** Why the file is broken, or null. A broken file trusts nothing, so `packs` is empty then. */
  problem: string | null;
  packs: TrustedPack[];
}
/** `packs` are the pack folders installed here. */
export function trustView(workspaceRoot: string, packs: { id: string; dir: string }[]): TrustView;
/** `core` and every pack of the public catalog: ids that name no one. */
export function reservedPackIds(): Set<string>;
