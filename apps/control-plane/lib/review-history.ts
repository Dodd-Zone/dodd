// The Review page's history: everything decided there, of every kind, in one list, newest first
// (docs/dashboard/review.md). Pure; the reads are in lib/data/review-history.ts.
//
// A row has the id its item had while it waited (lib/review-queue.ts). One item can be decided more than
// once (a group approved again, a restore), so a row's key is `id` and `decidedAt` together. In an address
// the last decision has the `id` alone, so that a link needs no time (`keyed`, `readKey`).
// Nothing is guessed: a store that doesn't say who decided or when gives null.

import type { Receipt } from "@dodd/activation";
import type { Outcome } from "@dodd/core-lib/outcomes";
import type { ProposalItem, QueueItem } from "@dodd/lessons";
import type { Decision } from "@dodd/tasks";
import type { FeedbackReport } from "@dodd/tasks/feedback";
import { isUndecided, lastDecided, type Round } from "@dodd/tasks/round-model";
import { groupName, KIND_WORD } from "@/lib/activation-view";
import { REVIEW_KINDS, type ReviewAskedBy, type ReviewKind } from "@/lib/review-queue";
import { visible } from "@/lib/unseen";

export type ReviewOutcome = "answered" | "approved" | "applied" | "rejected" | "kept" | "withdrawn" | "merged" | "declined" | "task" | "lesson" | "issue" | "done" | "archived";

export interface ReviewHistory {
  /** Newest decision first, one without a date last; the same time: by id. */
  rows: ReviewHistoryRow[];
  /** The cursor for "Show more"; null: this is the end. */
  next: string | null;
  /** Rows that match kind, project and q. */
  total: number;
  /** Rows without any filter. */
  all: number;
  partial: boolean;
  unread: ReviewHistoryUnread[];
}
export interface ReviewHistoryUnread { source: ReviewKind; reason: string }
export interface ReviewHistoryRow {
  /** "<kind>:<id>", the same as while it waited. */
  id: string;
  kind: ReviewKind;
  title: string;
  outcome: ReviewOutcome;
  /** The answer, the reason, or where it went. */
  detail: string | null;
  target: { label: string; href: string } | null;
  /** null: the store doesn't say. */
  decidedBy: "me" | "agent" | "job" | null;
  decidedAt: string | null;
  /** The canonical project key. */
  project: string | null;
  /** An applied knowledge update whose files differ from how they were. Whether a restore can be proposed is looked at anew when it is opened (`restore` of the item). */
  canRestore: boolean;
  /** It was posted where others read it: an idea that was sent as an issue. */
  posted?: true;
  /** A round of which some questions still wait: it stands among what waits, too. */
  waits?: true;
}
export interface ReviewHistoryQuery {
  kind?: ReviewKind[] | null;
  /** Project keys; "none" is a row without one. */
  project?: string[] | null;
  q?: string | null;
  /** `next` of the page before. */
  before?: string | null;
  limit?: number | null;
}

const PAGE = 50;
/** What the route allows, and what the page's own loader allows: the page filters and draws in steps what it got, and says when there is more. */
export const ROUTE_LIMIT = 100;
export const LOAD_LIMIT = 2000;

const line = (s: string, max = 300) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const iso = (v: string | null | undefined): string | null => { const ms = Date.parse(v ?? ""); return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
const web = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);

type Given = Pick<ReviewHistoryRow, "title" | "outcome"> & Partial<Pick<ReviewHistoryRow, "detail" | "target" | "decidedBy" | "project" | "canRestore">> & { decidedAt: string | null | undefined };

/** The whole title and detail of a row, for q: the row itself shows them cut. */
const uncut = new WeakMap<ReviewHistoryRow, string>();
/** That text, where the row doesn't show all of it. */
export const wholeWords = (r: ReviewHistoryRow): string | null => { const all = uncut.get(r); return all && all !== [r.title, r.detail].filter(Boolean).join(" ") ? all : null; };

function row(kind: ReviewKind, ref: string, r: Given): ReviewHistoryRow {
  const made: ReviewHistoryRow = {
    id: `${kind}:${ref}`, kind, title: line(r.title, kind === "question" ? 500 : 200), outcome: r.outcome,
    detail: r.detail ? line(r.detail) || null : null,
    target: r.target ? { label: line(r.target.label, 80), href: r.target.href } : null,
    decidedBy: r.decidedBy ?? null, decidedAt: iso(r.decidedAt), project: r.project ?? null, canRestore: r.canRestore ?? false,
  };
  uncut.set(made, line([r.title, r.detail].filter(Boolean).join(" "), Infinity));
  return made;
}

/** The same row with a link, which is only known when the row is handed out. Its whole text stays with it: a plain copy would lose that. */
export function linkedRow(r: ReviewHistoryRow, target: NonNullable<ReviewHistoryRow["target"]>): ReviewHistoryRow {
  const made: ReviewHistoryRow = { ...r, target: { label: line(target.label, 80), href: target.href } }, all = uncut.get(r);
  if (all !== undefined) uncut.set(made, all);
  return made;
}

const taskHref = (id: string) => `/tasks?${new URLSearchParams({ task: id })}`;
const lessonTarget = (id: string) => ({ label: id, href: "/library/lessons?tab=lessons" });

// ---- one function per store

/** An answered or withdrawn question; null while it waits. */
export function questionRow(q: Decision, at: { project: string | null; task: { id: string; label: string } | null }): ReviewHistoryRow | null {
  if (q.damaged || (!q.answer && !q.withdrawn)) return null;
  const note = q.answer?.note ? ` (${q.answer.note})` : "";
  return row("question", q.id, {
    title: q.question, project: at.project,
    outcome: q.withdrawn ? "withdrawn" : "answered",
    detail: q.withdrawn ? q.withdrawn.reason : `${q.answer!.choice}${note}`,
    decidedAt: q.withdrawn?.at ?? q.answer!.at,
    decidedBy: q.answer?.decidedBy === "me" ? "me" : null, // stored for a click only
    target: at.task ? { label: at.task.label, href: taskHref(at.task.id) } : null,
  });
}

/** A round of questions, one row from its first answer on; null while nothing of it is decided. */
export function roundRow(r: Round, project: string | null): ReviewHistoryRow | null {
  const answered = r.questions.filter((q) => q.answer && !q.withdrawn).length, taken = r.questions.filter((q) => q.withdrawn), open = r.withdrawn ? 0 : r.questions.filter(isUndecided).length;
  if (!answered && open) return null;
  const newest = <T extends { at: string }>(all: (T | undefined)[]) => all.filter((x) => x !== undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  const last = r.withdrawn ?? newest(taken.map((q) => q.withdrawn));
  const parts = [`${answered} of ${r.questions.length} answered`, taken.length && `${taken.length} withdrawn`, open && `${open} still open`];
  const made = row("round", r.id, {
    title: r.title, project, outcome: answered ? "answered" : "withdrawn",
    detail: answered ? parts.filter(Boolean).join(", ") : last!.reason,
    // Its time is that of the last thing decided. Only the owner can answer, so an agent's later withdrawal leaves nobody to name.
    decidedAt: lastDecided(r), decidedBy: !answered ? last!.by : last?.by === "agent" && last.at === lastDecided(r) ? null : "me",
    target: { label: "Open its page", href: `/review/round/${r.id}` },
  });
  if (open) made.waits = true;
  return made;
}

/** A decided lesson candidate. `byPage`: its lesson was approved with the same click. */
export function candidateRow(item: QueueItem, byPage: boolean): ReviewHistoryRow | null {
  if (item.status !== "accepted" && item.status !== "merged" && item.status !== "rejected") return null;
  const into = item.status === "rejected" ? null : item.lesson ?? null;
  return row("candidate", item.cid, {
    title: item.draft.title, outcome: item.status === "accepted" ? "approved" : item.status,
    detail: into ? `into lesson ${into}` : item.decisionNote ?? null, target: into ? lessonTarget(into) : null,
    decidedAt: item.decidedAt, decidedBy: byPage || item.decidedBy === "me" ? "me" : null,
  });
}

/** A lesson's approval, as the approval state holds it: the latest one of each lesson. */
export function lessonRow(id: string, title: string, approvedAt: string): ReviewHistoryRow {
  return row("lesson", id, { title, outcome: "approved", detail: `lesson ${id}`, target: lessonTarget(id), decidedAt: approvedAt, decidedBy: "me" });
}

/** The id of `currentSetRow`. */
export const CURRENT_SET = { lesson: "lesson:lessons-paused", activation: "activation:activation-paused" } as const;
/** The first approval of a whole set on this computer: one row, not one for each lesson or group. */
export function currentSetRow(kind: "lesson" | "activation", at: string): ReviewHistoryRow {
  const what = kind === "lesson" ? "lessons" : "skills, checks and apps";
  return row(kind, CURRENT_SET[kind].slice(kind.length + 1), {
    title: `The current set of ${what}`, outcome: "approved", detail: "The first approval on this computer", decidedAt: at, decidedBy: "me",
    target: kind === "lesson" ? { label: "Lessons", href: "/library/lessons?tab=lessons" } : null,
  });
}

/** One approved or restored revision of a skill, a check or an app. A baseline receipt is part of `currentSetRow`. */
export function activationRow(r: Receipt, project: string | null): ReviewHistoryRow | null {
  if (r.action === "baseline") return null;
  const name = groupName(r.group);
  return row("activation", r.action === "restore" ? `${r.group}|restore` : r.group, {
    title: `${KIND_WORD[r.kind]} ${name}${r.to ? `, revision ${r.to.revision}` : ""}`, project,
    outcome: "approved", detail: !r.to ? "Removal approved" : r.action === "restore" ? `Restored as revision ${r.to.revision}` : `Revision ${r.to.revision} approved`,
    decidedAt: r.at, decidedBy: "me",
  });
}

export interface AppliedUpdate { id: string; project: string; reason: string; paths: string[]; appliedAt: string | null; canRestore: boolean; decidedBy?: string }

/** An applied or reconciled knowledge update. Its receipt says who applied it only when that was an agent. */
export function updateRow(u: AppliedUpdate, project: string | null): ReviewHistoryRow {
  return row("update", `${u.project}/${u.id}`, {
    title: u.reason, project: project ?? u.project, outcome: "applied", decidedAt: u.appliedAt, decidedBy: u.decidedBy === "agent" ? "agent" : null, canRestore: u.canRestore,
    detail: u.paths.length === 1 ? u.paths[0] : `${u.paths.length} files: ${u.paths.join(", ")}`,
  });
}

export interface DeclinedUpdate { id: string; project: string; reason: string; declinedAt: string; decidedBy?: string; why?: string }

/** A knowledge update that was closed without applying it, with the owner's reason. */
export function declinedRow(u: DeclinedUpdate, project: string | null): ReviewHistoryRow {
  return row("update", `${u.project}/${u.id}`, {
    title: u.reason, project: project ?? u.project, outcome: "declined", decidedAt: u.declinedAt, decidedBy: u.decidedBy === "me" ? "me" : null, detail: u.why,
  });
}

/** An idea that left the queue. `task` finds a task by its id, `title` another idea's title. */
export function proposalRow(item: ProposalItem, task: (ref: string) => { id: string; label: string } | null, title: (cid: string) => string | null): ReviewHistoryRow | null {
  const { status, outcome = {} } = item;
  if (status === "pending") return null;
  const ref = outcome.ref ?? "", url = web(ref), found = status === "task" || status === "done" ? task(ref) : null;
  const to = found ? { label: found.label, href: taskHref(found.id) } : null;
  const merged = status === "merged" ? title(ref) ?? ref : "";
  const by: Record<Exclude<ProposalItem["status"], "pending">, { detail: string | null; target: ReviewHistoryRow["target"] }> = {
    issue: { detail: ref ? `issue ${ref}` : null, target: url ? { label: "Issue", href: url } : null },
    task: { detail: ref ? `task ${found?.label ?? ref}` : null, target: to },
    lesson: { detail: "To the lesson candidates", target: { label: "Lesson candidates", href: "/review?kind=candidate" } },
    merged: { detail: merged ? `into "${merged}"` : null, target: ref ? { label: merged, href: `/review?${new URLSearchParams({ item: `proposal:${ref}` })}` } : null },
    rejected: { detail: outcome.note ?? null, target: null },
    // Without a new place the `ref` is still the issue it was sent as.
    done: { detail: outcome.note || ref || null, target: to ?? (url ? { label: outcome.was === "issue" && !outcome.prev ? "Issue" : "Where it is built", href: url } : null) },
  };
  if (!Object.hasOwn(by, status)) return null;
  const made = row("proposal", item.cid, { title: item.draft.title, outcome: status, ...by[status], decidedAt: item.decided, decidedBy: item.decidedBy === "me" ? "me" : null });
  if (status === "issue" || (status === "done" && outcome.was === "issue")) made.posted = true;
  return made;
}

/** An agent's report that the owner kept; null for the owner's own, which nobody decided, and while it waits. A rejected one is deleted. */
export function feedbackRow(r: FeedbackReport, title: string): ReviewHistoryRow | null {
  if (r.by.who !== "agent" || r.state !== "kept") return null;
  return row("feedback", r.id, { title, outcome: "kept", decidedAt: r.keptAt, decidedBy: "me" }); // only the page's own click keeps one
}

export interface ArchivedRequest { source: string; sourceLabel: string; key: string; title: string; ask: string | null; url: string | null; archivedAt: string }

/** A file a decision applied. `null`: it wasn't there before, or after. */
export interface ReviewHistoryFile { path: string; before: string | null; after: string | null }

/** What a restore is bound to: the files as they are now. */
export interface ReviewRestore { action: "restore" | "propose-related-restore"; project: string; proposalId: string; expectedDigest: string }

/** `advised`: what the monthly review recommends for it, and why. */
export interface ReviewSent { cid: string; as: "issue" | "task"; expectedSent: string; advised: { label: string; note: string | null } | null }

/** One decided item, for the panel of the page. */
export interface ReviewHistoryItem {
  row: ReviewHistoryRow;
  /** What was asked or proposed, in the store's words (Markdown); null when the row says all that is kept. */
  summary: string | null;
  facts: { label: string; value: string; href: string | null }[];
  /** What was said to it: the answer, the reason, the texts of a report. Whole, line by line, and not Markdown. */
  texts: { label: string; value: string; code: boolean }[];
  /** Puts the files of an applied update back, as a new update that waits. null: nothing can be put back. */
  restore: ReviewRestore | null;
  /** An idea with an issue or a task that isn't marked as built yet, bound to how it is shown. null: nothing to mark. */
  sent: ReviewSent | null;
  /** The files the decision applied; null when it applied none, or when they aren't kept. */
  files: ReviewHistoryFile[] | null;
  /** What isn't kept, or can't be read now. */
  gone: string | null;
  /** Who it came from, as while it waited; null where its store doesn't keep that. */
  askedBy: ReviewAskedBy | null;
  /** "Revision details", only what its store keeps. */
  revision: { label: string; value: string }[];
}

/** A text for the panel, whole; what a reader couldn't see is written out. */
export const document = (text: string | null | undefined): string | null => visible((text ?? "").trim()) || null;

export function inboundRow(r: ArchivedRequest): ReviewHistoryRow {
  const url = web(r.url);
  return row("inbound", `${r.source}/${r.key}`, {
    title: r.title || r.key, outcome: "archived", detail: r.ask, decidedAt: r.archivedAt,
    target: { label: r.sourceLabel, href: url ?? `/inbound?${new URLSearchParams({ tab: r.source })}` },
  });
}

/** A shareable outcome whose private record is gone: it says less, and never who decided. */
export function outcomeRow(o: Outcome): ReviewHistoryRow | null {
  const given = { decidedAt: o.at };
  if (o.store === "knowledge") {
    const project = /^project (\S+)$/.exec(o.subject)?.[1] ?? null;
    return project ? row("update", `${project}/${o.id}`, { ...given, title: o.summary, outcome: "applied", project }) : null;
  }
  if (o.store === "lesson") return o.effect === "rejected" ? row("candidate", o.id, { ...given, title: o.summary, outcome: "rejected" }) : null;
  if (o.effect !== "answered" && o.effect !== "withdrawn") return null;
  const at = o.summary.lastIndexOf(" -> ");
  return row("question", o.id, { ...given, title: at < 0 ? o.summary : o.summary.slice(0, at), outcome: o.effect, detail: at < 0 || o.effect === "withdrawn" ? null : o.summary.slice(at + 4) });
}

// ---- the list

/** The rows, newest first, each with its name in an address. */
export function keyed<T extends ReviewHistoryRow>(rows: T[]): (T & { key: string })[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const key = seen.has(r.id) ? `${r.id}@${r.decidedAt ?? "undated"}` : r.id;
    seen.add(r.id);
    return { ...r, key };
  });
}
/** What a key names. `decidedAt`: undefined for the last decision, null for one without a date. */
export function readKey(key: string): { id: string; decidedAt?: string | null } {
  const at = /^(.*)@(\d{4}-\d\d-\d\dT[\d:.]+Z|undated)$/s.exec(key);
  return at ? { id: at[1]!, decidedAt: at[2] === "undated" ? null : at[2] } : { id: key };
}

type Position = Pick<ReviewHistoryRow, "id" | "decidedAt">;

/** Newest first, no date last, then by id (code units, so every machine agrees). */
function compare(a: Position, b: Position): number {
  if (a.decidedAt !== b.decidedAt) return a.decidedAt === null ? 1 : b.decidedAt === null ? -1 : a.decidedAt < b.decidedAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const encodeCursor = ({ decidedAt, id }: Position) => btoa(encodeURIComponent(JSON.stringify([decidedAt, id]))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** The place a cursor names, or null when it isn't one of `next`. */
export function decodeCursor(text: string): Position | null {
  try {
    const value: unknown = JSON.parse(decodeURIComponent(atob(text.replaceAll("-", "+").replaceAll("_", "/"))));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [decidedAt, id] = value as unknown[];
    if (decidedAt !== null && (typeof decidedAt !== "string" || iso(decidedAt) !== decidedAt)) return null;
    return typeof id === "string" && REVIEW_KINDS.some((k) => id.startsWith(`${k}:`)) ? { decidedAt, id } : null;
  } catch {
    return null;
  }
}

/** The route's query, or why it is refused. An empty value is no filter. */
export function parseReviewHistoryQuery(params: URLSearchParams): { query: ReviewHistoryQuery } | { error: string } {
  const list = (name: string) => { const v = params.getAll(name).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean); return v.length ? v : null; };
  const kind = list("kind"), before = params.get("before") || null, raw = params.get("limit") || null;
  if (kind && !kind.every((k) => (REVIEW_KINDS as string[]).includes(k))) return { error: `kind must be of ${REVIEW_KINDS.join(", ")}` };
  if (before !== null && !decodeCursor(before)) return { error: "before must be the `next` of an earlier answer" };
  const limit = raw === null ? PAGE : /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
  if (limit < 1 || limit > ROUTE_LIMIT) return { error: `limit must be 1 to ${ROUTE_LIMIT}` };
  return { query: { kind: kind as ReviewKind[] | null, project: list("project"), q: params.get("q"), before, limit } };
}

/** One page of the rows the stores gave. A cursor that isn't one throws. */
export function buildReviewHistory(found: ReviewHistoryRow[], unread: ReviewHistoryUnread[], query: ReviewHistoryQuery = {}): ReviewHistory {
  // One decision is one row, and a page's key is id and time: the same pair twice is the same decision.
  const rows = [...new Map(found.map((r) => [`${r.id}\n${r.decidedAt}`, r])).values()].sort(compare);
  const kinds = query.kind?.length ? query.kind : null, projects = query.project?.length ? query.project : null;
  const q = (query.q ?? "").trim().toLowerCase();
  const matching = rows.filter((r) =>
    (!kinds || kinds.includes(r.kind)) && (!projects || projects.includes(r.project ?? "none")) &&
    (!q || [r.title, r.detail, r.project, r.target?.label, uncut.get(r)].some((v) => v?.toLowerCase().includes(q))));
  const before = query.before ? decodeCursor(query.before) : null;
  if (query.before && !before) throw new Error("not a cursor");
  const after = before ? matching.filter((r) => compare(r, before) > 0) : matching;
  const limit = Math.min(Math.max(Math.trunc(query.limit ?? PAGE) || PAGE, 1), LOAD_LIMIT);
  const page = after.slice(0, limit);
  const shown = kinds ? unread.filter((u) => kinds.includes(u.source)) : unread;
  return { rows: page, next: after.length > page.length ? encodeCursor(page[page.length - 1]) : null, total: matching.length, all: rows.length, partial: shown.length > 0, unread: shown };
}
