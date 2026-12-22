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
  /** Whether a pack with this id is installed here. It need not have come from the repository. */
  installed: boolean;
  /** False when the installed pack with this id is a Dodd-Zone release, which no trust record can change. */
  used: boolean;
  /** The line every surface shows: "Community: <owner>/<repo>, trusted on <day>". */
  text: string;
}
export interface TrustView {
  /** Whether the workspace has a trust file. */
  present: boolean;
  /** Why the file is broken, or null. A broken file trusts nothing, so `packs` is empty then. */
  problem: string | null;
  packs: TrustedPack[];
}
/** `packs` are the packs installed here; `release` marks a verified Dodd-Zone release (one the lock pins as such counts by itself). */
export function trustView(workspaceRoot: string, packs: { id: string; release?: boolean }[]): TrustView;
