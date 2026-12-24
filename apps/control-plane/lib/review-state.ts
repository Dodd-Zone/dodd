// What the knowledge-update review page says for each engine state
// (contract-review.md, frames 0029, 0031, 0032, 0095, 0096, 0101): the status
// word, its colour role, the per-file outcome words, and the reason Apply is
// unavailable. Pure and client-safe, so scripts/review-view.selftest.ts pins them.
//
// The engine has no "failed" outcome and no "skipped": a file is written, kept
// at its original, changed elsewhere, not attempted, or unknown (an interrupted
// write may have started). Those are the only words used.

import type { ProjectContextService } from "@dodd/project-context";
import { diffLines, type LineDiff } from "@/lib/line-diff";

export type UpdateStatus = "proposed" | "conflict" | "interrupted" | "applied" | "declined" | "unavailable";
/** What the file holds now: the proposed text, its original, or something else. */
export type FileOutcome = "applied" | "base" | "conflict";
export type ReviewRole = "info" | "warn" | "danger" | "ok" | "muted";

export interface ReviewFile {
  path: string;
  baseDigest: string;
  nextDigest: string;
  currentDigest: string;
  outcome: FileOutcome;
  diff: { startLine: number; removed: string; added: string; truncated: boolean };
}

export interface ReviewModel {
  /** "single" is one file (a legacy proposal); "related" is a set approved together. */
  kind: "single" | "related";
  id: string;
  project: string;
  reason: string;
  createdAt: string;
  status: UpdateStatus;
  files: ReviewFile[];
  /** What the approval covers, and what the files hold now. */
  setDigest: string;
  currentSetDigest: string;
  receipt: { status: "intent" | "applied" | "reconciled"; appliedAt?: string } | null;
  /** The projects that share the file, or a file of the set: applying changes what they read, too. */
  sharedWith: string[];
  /** Set when a granted project view made the proposal, e.g. `view:ATLAS/app`. */
  origin?: string;
}

export function toReviewModel(update: ReturnType<ProjectContextService["getUpdate"]>): ReviewModel {
  if ("files" in update) {
    return {
      kind: "related", id: update.id, project: update.project, reason: update.reason, createdAt: update.createdAt,
      status: update.status as UpdateStatus, files: update.files, setDigest: update.revisionSetDigest, currentSetDigest: update.currentRevisionSetDigest,
      receipt: update.receipt ? { status: update.receipt.status, appliedAt: update.receipt.appliedAt } : null, sharedWith: update.projects.length > 1 ? update.projects : [],
      ...(update.origin ? { origin: update.origin } : {}),
    };
  }
  const outcome: FileOutcome = update.currentDigest === update.nextDigest ? "applied" : update.currentDigest === update.baseDigest ? "base" : "conflict";
  return {
    kind: "single", id: update.id, project: update.project, reason: update.reason, createdAt: update.createdAt, status: update.status,
    files: [{ path: update.path, baseDigest: update.baseDigest, nextDigest: update.nextDigest, currentDigest: update.currentDigest, outcome, diff: update.diff }],
    setDigest: update.nextDigest, currentSetDigest: update.currentDigest,
    receipt: update.status === "applied" ? { status: "applied", appliedAt: update.appliedAt } : update.status === "interrupted" ? { status: "intent" } : null,
    sharedWith: update.shared ? update.projects : [],
    ...(update.origin ? { origin: update.origin } : {}),
  };
}

export interface ReviewState {
  id: string;
  word: string;
  role: ReviewRole;
  /** Decoration only: the word carries the meaning. */
  glyph: string;
}

export function reviewState(m: Pick<ReviewModel, "status" | "receipt" | "files">): ReviewState {
  switch (m.status) {
    case "proposed":
      return { id: "pending", word: "Pending: not attempted", role: "info", glyph: "○" };
    case "conflict":
      return m.receipt
        ? { id: "changed-since-applied", word: "Changed since applied", role: "warn", glyph: "▲" }
        : { id: "blocked", word: "Blocked: base changed", role: "warn", glyph: "▲" };
    case "interrupted":
      return { id: "interrupted", word: "Interrupted: needs reconciling", role: "danger", glyph: "■" };
    case "applied":
      // A reconciled receipt exists only when every file already held the proposed text (index.ts reconcileUpdate).
      return m.receipt?.status === "reconciled"
        ? { id: "reconciled", word: "Reconciled", role: "ok", glyph: "✓" }
        : { id: "applied", word: "Applied", role: "ok", glyph: "✓" };
    case "declined":
      return { id: "declined", word: "Declined", role: "muted", glyph: "–" };
    default:
      return { id: "unavailable", word: "Unavailable", role: "muted", glyph: "–" };
  }
}

/** The word for one file in a set. A file that is gone has an empty digest (a declined update still opens then). */
export function fileOutcomeWord(file: Pick<ReviewFile, "outcome"> & Partial<Pick<ReviewFile, "currentDigest">>, receipt: ReviewModel["receipt"]): string {
  if (file.currentDigest === "") return "Not available any more";
  if (file.outcome === "conflict") return "Changed elsewhere";
  if (receipt?.status === "intent") return file.outcome === "applied" ? "Written" : "Unknown: the write may have started";
  if (receipt) return file.outcome === "applied" ? "Written" : "Original kept";
  return file.outcome === "applied" ? "Matches the proposal" : "Not attempted";
}

/** A set is reviewable only when every file's whole change is on the page. */
export const fullyShown = (files: Pick<ReviewFile, "diff">[]) => files.every((f) => !f.diff.truncated);

/** Why Apply is unavailable, or null when it can be used. Shown beside the button. */
export function applyBlock(m: Pick<ReviewModel, "kind" | "status" | "receipt" | "files">): string | null {
  if (m.status === "applied") return "This update is already applied.";
  if (m.status === "declined") return "You declined this update, so it can't be applied. Ask your agent for a new proposal.";
  if (m.status === "conflict") {
    return m.receipt
      ? "The files changed after this was applied, so it can't be applied again."
      : "A file changed after this proposal, so nothing can be applied. Ask your agent for a new proposal.";
  }
  // A single file's interrupted apply is finished by applying again; a set is reconciled first.
  if (m.status === "interrupted" && m.kind === "related") return "Reconcile the interrupted application first.";
  if (m.status === "interrupted" && m.files.some((f) => f.outcome === "conflict")) return "The file changed after the interrupted apply, so applying again would be refused. Ask your agent for a new proposal.";
  if (m.status === "unavailable") return "This proposal is unavailable.";
  if (!fullyShown(m.files)) return "A file's change is too large to show in full, so it can't be approved here.";
  return null;
}

/** The changed block as rows, numbered from the line where it begins in the file. */
export function blockDiff(file: Pick<ReviewFile, "diff">): LineDiff {
  const d = diffLines(file.diff.removed, file.diff.added);
  const by = file.diff.startLine - 1;
  if (by <= 0) return d;
  return { ...d, rows: d.rows.map((r) => ({ ...r, oldNo: r.oldNo === null ? null : r.oldNo + by, newNo: r.newNo === null ? null : r.newNo + by })) };
}

/** Which restore proposal form a review offers, or null. A single file offers it once applied; a set
 *  offers it when a receipt exists and a file differs from its original, an interrupted set included:
 *  Reconcile is the first suggestion, and restoring is the way out when reconcile says some outcomes
 *  still need a decision. */
export function restoreOffer(m: Pick<ReviewModel, "kind" | "status" | "receipt" | "files">): "single" | "related" | null {
  if (m.kind === "single") return m.status === "applied" ? "single" : null;
  return m.receipt && m.files.some((f) => f.currentDigest !== f.baseDigest) ? "related" : null;
}

/** A change whose digest differs but which has no line rows: blank lines or the final newline only. Said instead of an empty diff. */
export const NO_ROWS_NOTE = "No line changes to show: only blank lines or the final newline differ. The digest still changes and the file would be rewritten.";
export const hasNoRows = (file: Pick<ReviewFile, "diff">) => blockDiff(file).rows.length === 0;
