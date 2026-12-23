// The Review destination's two lists (contract-review.md, frames 0097 and 0101):
// "Needs decision" is what waits for the owner, "History" is what was decided.
// Pure and client-safe, so scripts/review-index.selftest.ts pins it; the reads
// that feed it are in lib/review-reader.ts.
//
// Needs decision, in this order:
//   1. "Lessons paused on this machine" (one item, however many lessons are held back),
//   2. knowledge updates: interrupted, then blocked (base changed), then pending, newest first,
//   3. "Activation paused on this machine" (one item, second after the lessons one),
//   4. knowledge updates as above,
//   5. lesson changes waiting for approval (not listed while lessons are paused: the
//      one paused item stands for all of them),
//   6. one item per skill, check or app that waits for approval (not listed while activation is paused).
// History is applied, declined and unavailable updates, and sets that were applied and then changed
// ("Changed since applied": applying again is impossible, so there is nothing to decide),
// newest first, and the owner's approvals of skills, checks and apps (receipts of /review/activation).
// Decision requests from Inbound providers (withInboundDecisions) follow the lesson approvals. Each is the same
// item as its Inbound row: its key is the contract's decision id, inbound:<source>:<row key>.

import type { ProjectUpdateSummary } from "@dodd/project-context";
import type { PendingReview } from "@dodd/lessons";
import type { PendingGroup, Receipt } from "@dodd/activation";
import { inboundLink } from "@dodd/core-lib/inbound-contract";
import { reviewState, type ReviewRole } from "@/lib/review-state";

export interface ReviewItem {
  key: string;
  kind: "update" | "lesson" | "lessons-paused" | "inbound" | "activation" | "activation-paused" | "activation-receipt";
  title: string;
  /** The status word, with a glyph and a colour role: never colour alone. */
  word: string;
  glyph: string;
  role: ReviewRole;
  detail: string;
  when: string | null;
  href: string;
  /** The record's short key, shown in mono before the title (a proposal id, a lesson id, a group, an Inbound row key). */
  ref?: string;
  /** Where it applies: a project, a source, or this machine. */
  where?: string;
  /** A visible action for a row that is a notice (the paused items): what following it does. */
  action?: string;
  /** A paused item's state: waiting for the first approval (setup) or the approval record is damaged. */
  paused?: "setup" | "damaged";
}

export interface ReviewIndex {
  needs: ReviewItem[];
  history: ReviewItem[];
  /** What could not be read in full, named so an empty list is never read as "nothing waiting". */
  unchecked: string[];
  /** The lists are incomplete: something was unreadable or cut. A count of them is "at least". */
  partial: boolean;
  /** A read failed outright. The result is not cached and the rail shows no count. */
  failed: boolean;
  /** Content-relative paths of every source file the proposals concern: what a cached result depends on. */
  sources: string[];
}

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
  unchecked?: string[];
  failed?: boolean;
}

export const HISTORY_LIMIT = 20;

const SHORT: [RegExp, string][] = [
  [/^pending/i, "Pending"], [/^interrupted/i, "Interrupted"], [/^blocked/i, "Blocked"], [/^changed since applied/i, "Changed"],
  [/^applied/i, "Applied"], [/^reconciled/i, "Reconciled"], [/^unavailable/i, "Unavailable"], [/^new/i, "New"],
  [/^change waiting/i, "Changed"], [/^removal/i, "Removed"], [/^restore/i, "Restore"], [/^cannot be approved/i, "Invalid"],
  [/damaged/i, "Damaged"], [/too large/i, "Too large"],
];
/** The short status word for a register's tag (New, Changed, Pending...): the full sentence (`word`) goes in the row's detail line. */
export function statusTag(i: Pick<ReviewItem, "kind" | "word">): string {
  if (i.kind === "lessons-paused" || i.kind === "activation-paused") return "Paused";
  if (i.kind === "inbound") return "Decision";
  if (i.kind === "activation-receipt") return i.word;
  for (const [re, w] of SHORT) if (re.test(i.word)) return w;
  return i.word.split(":")[0];
}

/** The kinds the Review filter offers (?kind=): the two paused items are one "Notice" kind, a receipt is an activation. */
export type ReviewFilter = "notice" | "update" | "lesson" | "activation" | "inbound";
export const FILTER_OF: Record<ReviewItem["kind"], ReviewFilter> = {
  "lessons-paused": "notice", "activation-paused": "notice", update: "update", lesson: "lesson", activation: "activation", "activation-receipt": "activation", inbound: "inbound",
};
export const FILTER_ORDER: ReviewFilter[] = ["notice", "update", "lesson", "activation", "inbound"];
/** Each kind that has items, with its count, in FILTER_ORDER. */
export function filterCounts(items: ReviewItem[]): { kind: ReviewFilter; count: number }[] {
  const n = new Map<ReviewFilter, number>();
  for (const i of items) n.set(FILTER_OF[i.kind], (n.get(FILTER_OF[i.kind]) ?? 0) + 1);
  return FILTER_ORDER.filter((k) => n.has(k)).map((kind) => ({ kind, count: n.get(kind)! }));
}
const RANK: Record<string, number> = { interrupted: 0, conflict: 1, proposed: 2 };

/** Waits for a decision: not decided, and something can still be done. A set applied and then changed (a receipt, and status conflict) cannot be applied again. */
export const isOpen = (u: ProjectUpdateSummary) => u.status === "interrupted" || u.status === "proposed" || (u.status === "conflict" && !u.receipt);

export function updateWord(u: ProjectUpdateSummary) {
  if (u.status === "conflict") return u.receipt ? { word: "Changed since applied", glyph: "▲", role: "warn" as const } : { word: "Blocked: base changed", glyph: "▲", role: "warn" as const };
  const s = reviewState({ status: u.status, receipt: null, files: [] });
  return { word: s.word, glyph: s.glyph, role: s.role };
}

export const LESSON_WORD: Record<PendingReview["kind"], { word: string; role: ReviewRole; glyph: string }> = {
  new: { word: "New lesson: waiting for approval", role: "info", glyph: "○" },
  change: { word: "Change waiting for approval", role: "info", glyph: "○" },
  removal: { word: "Removal waiting for approval", role: "info", glyph: "○" },
  damaged: { word: "Approval record damaged", role: "warn", glyph: "▲" },
  "too-large": { word: "Too large to approve", role: "warn", glyph: "▲" },
};

const ACTIVATION_WORD: Record<PendingGroup["state"], { word: string; role: ReviewRole; glyph: string }> = {
  new: { word: "New: waiting for approval", role: "info", glyph: "○" },
  change: { word: "Change waiting for approval", role: "info", glyph: "○" },
  removal: { word: "Removal waiting for approval", role: "info", glyph: "○" },
  invalid: { word: "Cannot be approved", role: "warn", glyph: "▲" },
  damaged: { word: "Approval record damaged", role: "warn", glyph: "▲" },
  restore: { word: "Restore waiting for approval", role: "info", glyph: "○" },
};
const KIND_NOUN = { skill: "Skill", check: "Check", view: "App" } as const;

const SETUP_ACTION = "Review initial setup";

/** The Activation tab's badge. While activation is paused the tab has no changed groups to count (the paused notice stands for
 *  the whole set), so it says why instead of a 0: "setup" before the first approval, "paused" when the approval state is damaged. */
export function activationTab(needs: Pick<ReviewItem, "kind" | "paused">[], count: number | null): number | "setup" | "paused" | null {
  const notice = needs.find((i) => i.kind === "activation-paused");
  return notice ? (notice.paused === "damaged" ? "paused" : "setup") : count;
}

export function buildReviewIndex(input: ReviewInput): ReviewIndex {
  const toItem = (u: ProjectUpdateSummary): ReviewItem => ({
    key: `update:${u.project}:${u.id}`, kind: "update", title: u.reason, ...updateWord(u),
    detail: `${u.project} · ${u.path}${u.status === "unavailable" && u.unavailableReason ? ` · ${u.unavailableReason}` : ""}`,
    ref: u.id.slice(0, 8), where: u.project,
    when: u.appliedAt ?? u.declined?.at ?? u.createdAt, href: `/review/updates?${new URLSearchParams({ project: u.project, proposalId: u.id })}`,
  });
  const all = input.updates.map((u) => ({ u, item: toItem(u) }));
  const byNewest = (a: { item: ReviewItem }, b: { item: ReviewItem }) => (b.item.when ?? "").localeCompare(a.item.when ?? "");

  const needs: ReviewItem[] = [];
  const paused = input.lessons?.paused ?? 0;
  if (paused !== 0) {
    needs.push({
      key: "lessons-paused", kind: "lessons-paused", title: "Lessons paused on this machine",
      word: paused < 0 ? "Lessons paused: the approval state is damaged" : "Lessons paused: not approved on this machine", glyph: "▲", role: "warn",
      detail: "No lesson is given to agents until you approve the current set. Approving again restores lesson delivery.", where: "This machine", when: null, href: "/review/lessons",
      paused: paused < 0 ? "damaged" : "setup", action: paused < 0 ? "Review and approve again" : SETUP_ACTION,
    });
  }
  const act = input.activation ?? null;
  const actPaused = act !== null && act.status !== "ok";
  if (actPaused) {
    needs.push({
      key: "activation-paused", kind: "activation-paused", title: "Activation paused on this machine",
      word: act.status === "corrupt" ? "Activation paused: the approval state is damaged" : "Activation paused: not approved on this machine", glyph: "▲", role: "warn",
      detail: "Dodd-managed skills, Stop-hook checks and project apps are not delivered until you approve the current set.", where: "This machine", when: null, href: "/review/activation",
      paused: act.status === "corrupt" ? "damaged" : "setup", action: act.status === "corrupt" ? "Review and approve again" : SETUP_ACTION,
    });
  }
  needs.push(...all.filter(({ u }) => isOpen(u)).sort((a, b) => RANK[a.u.status] - RANK[b.u.status] || byNewest(a, b)).map(({ item }) => item));
  if (paused === 0) {
    for (const l of input.lessons?.approvals ?? []) {
      needs.push({ key: `lesson:${l.id}`, kind: "lesson", title: l.title || l.id, ...LESSON_WORD[l.kind], detail: l.id, ref: l.id, where: "Lessons", when: null, href: `/review/lessons?${new URLSearchParams({ lesson: l.id })}` });
    }
  }
  if (act && !actPaused) {
    for (const g of act.groups) {
      needs.push({
        key: `activation:${g.group}:${g.state}`, kind: "activation", title: `${KIND_NOUN[g.kind]} ${g.group.slice(g.group.indexOf(":") + 1)}`, ...ACTIVATION_WORD[g.state],
        detail: g.group, ref: g.group.slice(g.group.indexOf(":") + 1), where: "This machine", when: null, href: `/review/activation?${new URLSearchParams({ group: `${g.group}|${g.state}` })}`,
      });
    }
  }
  // The first approval of a whole set (a baseline) would fill History with one row per group: it stays on the activation page.
  const approvals: { item: ReviewItem }[] = (act?.receipts ?? []).filter((r) => r.action !== "baseline").map((r) => ({
    item: {
      key: `activation-receipt:${r.id}`, kind: "activation-receipt" as const,
      title: `${KIND_NOUN[r.kind]} ${r.group.slice(r.group.indexOf(":") + 1)}: ${r.to === null ? "removal approved" : r.action === "restore" ? `restored as revision ${r.to.revision}` : `revision ${r.to.revision} approved`}`,
      word: r.action === "restore" ? "Restored" : "Approved", glyph: "✓", role: "ok" as const, detail: `${r.group} · on this machine`, ref: r.group.slice(r.group.indexOf(":") + 1), where: "This machine", when: r.at, href: `/review/activation?${new URLSearchParams({ group: r.group })}`,
    },
  }));
  const history = [...all.filter(({ u }) => !isOpen(u)), ...approvals].sort(byNewest).slice(0, HISTORY_LIMIT).map(({ item }) => item);
  const unchecked = input.unchecked ?? [];
  return { needs, history, unchecked, partial: unchecked.length > 0 || !!input.failed, failed: !!input.failed, sources: [...new Set(input.updates.flatMap((u) => u.paths))] };
}

/** The part of an Inbound row that Review reads (a structural type, so this file stays free of the server-only data layer). */
export interface InboundDecisionRow {
  id?: string;
  key: string;
  title?: string;
  age_iso?: string;
  archived?: boolean;
  decision?: { kind: string; label: string | null };
}

/** The decision requests among one source's rows. An archived row is done in Inbound, so it leaves Review and
 *  comes back with the row when the row shows new activity. A row with no identity is not listed. */
export function inboundDecisionItems(source: { id: string; label: string }, rows: InboundDecisionRow[]): ReviewItem[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => r.id && r.decision && !r.archived && !seen.has(r.id) && !!seen.add(r.id))
    .map((r) => ({
      key: `inbound:${r.id}`, kind: "inbound" as const, title: r.title || r.key,
      word: r.decision!.label || "Decision requested", glyph: "○", role: "info" as const,
      detail: `${source.label} · ${r.key}`, ref: r.key, where: source.label, when: r.age_iso ?? null, href: inboundLink({ tab: source.id }),
    }));
}

/** Add Inbound decision requests (newest first) to Needs decision, and name what could not be read. */
export function withInboundDecisions(index: ReviewIndex, items: ReviewItem[], unchecked: string[] = []): ReviewIndex {
  const added = [...items].sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""));
  return { ...index, needs: [...index.needs, ...added], unchecked: [...index.unchecked, ...unchecked], partial: index.partial || unchecked.length > 0 };
}

/** The number beside Review in the rail: the Needs decision items plus the Inbound decision requests found in provider
 *  caches. null when the base read failed (no number is better than a wrong one); partial when either part is incomplete. */
export function reviewCount(
  base: Pick<ReviewIndex, "needs" | "partial" | "failed">,
  inbound: { items: unknown[]; unchecked: string[] },
): { count: number | null; partial: boolean } {
  if (base.failed) return { count: null, partial: false };
  return { count: base.needs.length + inbound.items.length, partial: base.partial || inbound.unchecked.length > 0 };
}

/** What a cached result was built from: one string that changes when any of it changes, and the newest modification time in it. */
export interface ReviewStamp {
  key: string;
  newest: number;
}

/** The cache in front of the count in the rail, which every page asks for: listing proposals reads every record. It has no timer.
 *  The value is kept until `stamp(value)` (a few stat calls, see lib/review-reader.ts) says something it depends on changed.
 *  It is not trusted, and is read again on the next request, when
 *    - it is not cacheable (a failed read is never kept), or
 *    - something it depends on changed within `settleMs` of the read starting: a coarse timestamp, or a change made while
 *      the read was running, would otherwise hide a change. */
export function createReviewCache<T>(opts: { compute: () => T; stamp: (value?: T) => ReviewStamp; cacheable?: (value: T) => boolean; now?: () => number; settleMs?: number }) {
  const now = opts.now ?? Date.now;
  const settle = opts.settleMs ?? 2000;
  let hit: { value: T; key: string; trusted: boolean } | null = null;
  return {
    /** `fresh` recomputes and replaces the cached value (the Review page itself always does). */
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
