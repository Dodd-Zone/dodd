// Small pieces that Review and the shared counter use: which knowledge update waits, a lesson change in words, the decision
// requests among the rows of Inbound, and a cache with no timer. Pure and client-safe, pinned by scripts/review-index.selftest.ts.
// The list itself is made in lib/review-queue.ts.

import type { ProjectUpdateSummary } from "@dodd/project-context";
import type { PendingReview } from "@dodd/lessons";
import type { PendingGroup, Receipt } from "@dodd/activation";
import type { ReviewRole } from "@/lib/review-state";

/** What readReviewInput (lib/review-reader.ts) reads in one go. */
export interface ReviewInput {
  /** Every project's proposals, from listAllUpdates (each names its project). */
  updates: ProjectUpdateSummary[];
  /** Lessons held back with no approval: > 0 paused, -1 the approval state is damaged, 0 not paused. */
  lessons: { paused: number; approvals: Pick<PendingReview, "id" | "kind" | "title">[] } | null;
  /** Skills, checks and apps (protected activation): the state, what waits, and the owner's approvals. */
  activation?: {
    status: "ok" | "none" | "corrupt";
    groups: Pick<PendingGroup, "group" | "kind" | "state">[];
    receipts: Pick<Receipt, "id" | "at" | "action" | "group" | "kind" | "to">[];
  } | null;
  failed?: boolean;
}

/** Waits for a decision: not decided, and something can still be done. A set applied and then changed (a receipt, and status conflict) cannot be applied again. */
export const isOpen = (u: ProjectUpdateSummary) => u.status === "interrupted" || u.status === "proposed" || (u.status === "conflict" && !u.receipt);

export const LESSON_WORD: Record<PendingReview["kind"], { word: string; role: ReviewRole }> = {
  new: { word: "New lesson: waiting for approval", role: "info" },
  change: { word: "Change waiting for approval", role: "info" },
  removal: { word: "Removal waiting for approval", role: "info" },
  damaged: { word: "Approval record damaged", role: "warn" },
  "too-large": { word: "Too large to approve", role: "warn" },
};

/** The part of an Inbound row that Review reads (a structural type, so this file stays free of the server-only data layer). */
export interface InboundDecisionRow {
  id?: string;
  key: string;
  title?: string;
  age_iso?: string;
  archived?: boolean;
  decision?: { kind: string; label: string | null };
}

/** A row of Inbound that asks for a decision. Its key is the contract's decision id, inbound:<source>:<row key>. */
export interface InboundDecision {
  key: string;
  title: string;
  /** What is asked, in a word. */
  word: string;
  /** The source by its name. */
  where: string;
  when: string | null;
}

/** The decision requests among one source's rows. An archived row is done in Inbound, so it leaves Review and
 *  comes back with the row when the row shows new activity. A row with no identity is not listed. */
export function inboundDecisionItems(source: { label: string }, rows: InboundDecisionRow[]): InboundDecision[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => r.id && r.decision && !r.archived && !seen.has(r.id) && !!seen.add(r.id))
    .map((r) => ({ key: `inbound:${r.id}`, title: r.title || r.key, word: r.decision!.label || "Decision requested", where: source.label, when: r.age_iso ?? null }));
}

/** What a cached result was built from: one string that changes when any of it changes, and the newest modification time in it. */
export interface ReviewStamp {
  key: string;
  newest: number;
}

/** The cache in front of a read that opens every record (lib/data/review-history.ts). It has no timer.
 *  The value is kept until `stamp(value)` (a few stat calls, see reviewStamp in lib/review-reader.ts) says something it depends on changed.
 *  It is not trusted, and is read again on the next request, when
 *    - it is not cacheable (a failed read is never kept), or
 *    - something it depends on changed within `settleMs` of the read starting: a coarse timestamp, or a change made while
 *      the read was running, would otherwise hide a change. */
export function createReviewCache<T>(opts: { compute: () => T; stamp: (value?: T) => ReviewStamp; cacheable?: (value: T) => boolean; now?: () => number; settleMs?: number }) {
  const now = opts.now ?? Date.now;
  const settle = opts.settleMs ?? 2000;
  let hit: { value: T; key: string; trusted: boolean } | null = null;
  return {
    /** `fresh` recomputes and replaces the cached value. */
    get(fresh = false): T {
      if (!fresh && hit && hit.trusted && opts.stamp(hit.value).key === hit.key) return hit.value;
      const startedAt = now();
      const value = opts.compute();
      if (opts.cacheable && !opts.cacheable(value)) { hit = null; return value; }
      const s = opts.stamp(value);
      hit = { value, key: s.key, trusted: s.newest < startedAt - settle };
      return value;
    },
  };
}
