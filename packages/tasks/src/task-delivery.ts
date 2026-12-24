// Delivering a numbered answer to the task that asked.
//
// Revision R of question Q reaches task T as one immutable record beside T's
// comments, content/tasks/comments/<T>.answers/<Q>.r<R>.json; listComments
// shows it and task_get returns it. The record is published complete (hard
// link, numbered-answers.ts), then the stage marker <Q>.revs/<R>.delivered
// settles the answer. Both steps run under the existing decision lock and are
// idempotent: a retry, a second reader or a run after a crash finds the record
// and only adds the marker. Nothing that writes <T>.jsonl or task notes (this
// core's or an older one's) touches either file, so no lock is added that old
// writers would ignore, and no comment can be lost.
//
// Only the current revision is delivered: a superseded, damaged or legacy
// (unnumbered) answer never is. A withdrawal is delivered only to a task that
// already received an earlier revision, so it is not left acting on it. T is
// the claim's target, fixed when it was claimed (decisions.ts), never
// re-resolved here. Each delivery also re-checks the record, so one damaged or
// removed after its marker is published again (deliverTaskAnswersFor finds it
// from the per-task index when the task is read). Staging and .damaged-* files
// stay out of git through a .gitignore in each record folder.

import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { join } from "node:path";
import { recordActivity } from "./activity.ts";
import type { TaskComment } from "./comments.ts";
import { getDecision, type Decision } from "./decisions.ts";
import { cutAtWord, plainWords } from "./excerpt.ts";
import { clearPendingDelivery, hasPendingDelivery, noteTaskAnswer, pendingDeliveries, publishOnce, settleNumbered, taskAnswerIds } from "./numbered-answers.ts";
import { StoreBusyError, withStoreWrite } from "./write-lock.ts";

export type DeliveryStatus =
  | "written" // this call published (or repaired) the record
  | "delivered" // the current revision was already delivered and its record is intact
  | "unanswered"
  | "not-task" // a job or session question: it keeps its own acknowledgment
  | "legacy" // unnumbered: the notes path owns it, as before
  | "withdrawn" // nothing was delivered before, so nothing to retract
  | "superseded" // the pinned revision is no longer current
  | "damaged" // the highest claim does not parse
  | "no-task"; // the claim's target is none

// no-task stays noted, so readers keep reporting an answer that reaches no task.
const FINAL = new Set<DeliveryStatus>(["written", "delivered", "withdrawn", "legacy", "not-task"]);

export interface DeliveryResult { id: string; status: DeliveryStatus; rev?: number; current_rev?: number; task?: string }
export interface DeliveryContext { contentDir: string; stateDir: string }

const RECORD = /^(Q-[0-9a-z]{6,20})\.r([1-9]\d*)\.json$/;

export function answersDirOf(contentDir: string, taskId: string): string {
  return join(contentDir, "tasks", "comments", `${taskId}.answers`);
}

/** The comment a record holds. Its fields come only from the claimed answer, so
 *  every writer of one (question, revision) produces the same bytes. */
function recordOf(q: Decision): TaskComment {
  const a = q.answer!;
  return {
    id: `${q.id}.r${a.rev}`,
    at: a.at,
    author: { kind: "agent", name: "dodd" },
    text: q.withdrawn ? `Withdrew ${q.id}: ${q.question} ${a.choice}` : `Answered ${q.id}: ${q.question} -> ${a.choice}${a.note ? ` (${a.note})` : ""}`,
    decision: { id: q.id, rev: a.rev!, claim_digest: a.claim_digest!, choice: a.choice, ...(a.note ? { note: a.note } : {}) },
  };
}

function parse(bytes: Buffer | string | null): TaskComment | null {
  if (bytes === null) return null;
  try {
    const c = JSON.parse(bytes.toString()) as TaskComment;
    return c && typeof c.text === "string" && typeof c.at === "string" && c.author?.name === "dodd" && c.decision ? c : null;
  } catch {
    return null;
  }
}

/** A task's delivered answers, oldest first. A damaged record is skipped; the
 *  next deliverTaskAnswersFor of the task repairs it. */
export function answerRecords(contentDir: string, taskId: string): TaskComment[] {
  const dir = answersDirOf(contentDir, taskId);
  if (!existsSync(dir)) return [];
  const out: TaskComment[] = [];
  for (const name of readdirSync(dir)) {
    const m = RECORD.exec(name);
    if (!m) continue;
    const c = parse(readFileSync(join(dir, name)));
    if (c?.decision?.id === m[1] && c.decision.rev === Number(m[2])) out.push(c);
  }
  // Revisions of one question keep their order whatever their times say.
  return out.sort((a, b) => (a.decision!.id === b.decision!.id ? a.decision!.rev - b.decision!.rev : a.at.localeCompare(b.at) || a.id.localeCompare(b.id)));
}

/** Test seam: runs inside the lock just before the record is published. */
export const deliveryHooks: { beforePublish?: (id: string, rev: number) => void } = {};

/** Deliver question `id`'s current numbered answer to its task, once. With
 *  `rev`, deliver only that revision. Safe to call from any process, any number
 *  of times; throws StoreBusyError while another decision write holds the lock. */
export function deliverTaskAnswer(ctx: DeliveryContext, id: string, opts: { rev?: number } = {}): DeliveryResult {
  // Fast path without the lock: a settled answer whose record holds exactly its
  // bytes and has no pending hint needs nothing. Anything else takes the lock.
  const settled = settledIntact(ctx, id, opts);
  if (settled) return settled;
  return withStoreWrite(ctx.stateDir, "decision", () => {
    const result = deliverLocked(ctx, id, opts);
    // Clear the hint only on a final outcome. An unreadable question file or a
    // damaged claim keeps it, so the answer is delivered once it is repaired.
    if (FINAL.has(result.status)) clearPendingDelivery(ctx.stateDir, id);
    return result;
  });
}

function recordFile(ctx: DeliveryContext, task: string, id: string, rev: number): string {
  return join(answersDirOf(ctx.contentDir, task), `${id}.r${rev}.json`);
}

/** The exact bytes a record holds: anything else, even a parseable edit, is damaged. */
function recordBytes(q: Decision): Buffer {
  return Buffer.from(`${JSON.stringify(recordOf(q))}\n`);
}

function settledIntact(ctx: DeliveryContext, id: string, opts: { rev?: number }): DeliveryResult | null {
  try {
    const q = getDecision(ctx.stateDir, id);
    const rev = q?.answer?.rev, task = q?.answer?.task_id;
    if (!q || q.asked_by.kind !== "task" || rev === undefined || (opts.rev !== undefined && opts.rev !== rev)) return null;
    // An answer bound to no task has nothing to write; its hint stays so it keeps being reported.
    if (task === null && !q.withdrawn) return { id, status: "no-task", rev };
    if (!task || !q.delivered_at) return null;
    if (hasPendingDelivery(ctx.stateDir, id) || !readFileSync(recordFile(ctx, task, id, rev)).equals(recordBytes(q))) return null;
    return { id, status: q.withdrawn ? "withdrawn" : "delivered", rev, task };
  } catch {
    return null; // let the locked path report it
  }
}

function deliverLocked(ctx: DeliveryContext, id: string, opts: { rev?: number }): DeliveryResult {
    const q = getDecision(ctx.stateDir, id);
    const base = { id };
    if (!q) return { ...base, status: "unanswered" };
    if (q.asked_by.kind !== "task") return { ...base, status: "not-task" };
    if (q.damaged) return { ...base, status: "damaged", current_rev: q.damaged.rev };
    if (!q.answer) return { ...base, status: "unanswered" };
    const rev = q.answer.rev;
    if (rev === undefined) return { ...base, status: "legacy" };
    if (opts.rev !== undefined && opts.rev !== rev) return { ...base, status: "superseded", rev: opts.rev, current_rev: rev };
    const task = q.answer.task_id;
    if (q.withdrawn && !(task && taskAnswerIds(ctx.stateDir, task).includes(q.id))) return { ...base, status: "withdrawn", rev };
    if (!task) return { ...base, status: "no-task", rev };
    const bytes = recordBytes(q);
    const dir = answersDirOf(ctx.contentDir, task), file = recordFile(ctx, task, q.id, rev);
    const valid = (found: Buffer | null) => !!found && found.equals(bytes);
    const existed = existsSync(file) && valid(readFileSync(file));
    deliveryHooks.beforePublish?.(q.id, rev);
    noteTaskAnswer(ctx.stateDir, task, q.id);
    ignoreScratch(dir);
    publishOnce(file, bytes, valid, `the delivery record of ${q.id} revision ${rev} is damaged; retry the delivery`);
    if (!q.delivered_at) settleNumbered(ctx.stateDir, q, new Date().toISOString());
    if (!existed) {
      recordActivity(ctx.stateDir, { kind: "task.comment", ref: task, title: task, detail: `dodd: ${q.withdrawn ? "withdrew" : "answer to"} ${q.id} (revision ${rev}): ${cutAtWord(plainWords(q.answer.choice), 119)}`, plain: true, href: `/tasks?task=${task}`, actor: "dodd" });
    }
    return { ...base, status: existed ? (q.withdrawn ? "withdrawn" : "delivered") : "written", rev, task };
}

/** Staging files a killed writer leaves, and kept damaged bytes, are not content. */
function ignoreScratch(dir: string): void {
  const file = join(dir, ".gitignore");
  if (existsSync(file)) return;
  mkdirSync(dir, { recursive: true });
  writeFileAtomic(file, ".tmp-*\n*.damaged-*\n");
}

/** Before showing task T: deliver what is pending, and re-check every question
 *  that delivered to T, so a damaged or removed record is published again. */
export function deliverTaskAnswersFor(ctx: DeliveryContext, taskId: string): (DeliveryResult | { id: string; status: "busy" | "error"; error: string })[] {
  const out = deliverPendingTaskAnswers(ctx);
  if (out.some((r) => r.status === "busy")) return out;
  for (const id of taskAnswerIds(ctx.stateDir, taskId)) {
    try {
      out.push(deliverTaskAnswer(ctx, id));
    } catch (error) {
      if (error instanceof StoreBusyError) { out.push({ id, status: "busy", error: error.message }); break; }
      out.push({ id, status: "error", error: (error as Error).message });
    }
  }
  return out;
}

/** Deliver every numbered task answer that has not reached its task. One failure
 *  does not stop the others; lock contention leaves the rest for the next reader. */
export function deliverPendingTaskAnswers(ctx: DeliveryContext): (DeliveryResult | { id: string; status: "busy" | "error"; error: string })[] {
  const out: (DeliveryResult | { id: string; status: "busy" | "error"; error: string })[] = [];
  for (const id of pendingDeliveries(ctx.stateDir)) {
    try {
      out.push(deliverTaskAnswer(ctx, id));
    } catch (error) {
      if (error instanceof StoreBusyError) { out.push({ id, status: "busy", error: error.message }); break; }
      out.push({ id, status: "error", error: (error as Error).message });
    }
  }
  return out;
}
