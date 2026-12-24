// The colour role a state of Review has, and the restore that an applied knowledge update can offer.
// Pure and client-safe, pinned by scripts/review-history.selftest.ts.

import type { ProjectContextService } from "@dodd/project-context";

/** `active`: the owner has begun with it. */
export type ReviewRole = "info" | "active" | "warn" | "danger" | "ok" | "muted";

/** The restore an update offers, with the digest of what its files hold now, or null. One file offers it once applied; a set
 *  when a receipt exists and a file differs from its original, an interrupted set included: Reconcile is the first suggestion,
 *  and restoring is the way out when reconcile says some outcomes still need a decision. */
export function restoreOffer(update: ReturnType<ProjectContextService["getUpdate"]>): { action: "restore" | "propose-related-restore"; expectedDigest: string } | null {
  if (!("files" in update)) return update.status === "applied" ? { action: "restore", expectedDigest: update.currentDigest } : null;
  return update.receipt && update.files.some((f) => f.currentDigest !== f.baseDigest) ? { action: "propose-related-restore", expectedDigest: update.currentRevisionSetDigest } : null;
}
