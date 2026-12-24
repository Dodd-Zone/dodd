// Numbered job/session storage. Callers hold the existing decision writer lock
// for mutations. Ordinary questions never create a sidecar or migrate on read.
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Decision } from "./decisions.ts";

const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "a canonical ISO timestamp");
const idSchema = z.string().regex(/^Q-[0-9a-z]{6,20}$/);
export const preconditionSchema = z.string().regex(/^(?:unanswered|legacy:[a-f0-9]{64}|(?:r|damaged):[1-9]\d*:[a-f0-9]{64})$/)
  .refine(value => !value.includes(":") || value.startsWith("legacy:") || Number.isSafeInteger(Number(value.split(":")[1])), "a safe revision");
const requestId = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
/** shownQuestionDigest of the question the answer was given to. Compared, never stored: the claim's format stays as it is. */
const shown = z.string().regex(/^[a-f0-9]{64}$/).optional();
export const claimAnswerSchema = z.object({ expected: preconditionSchema, requestId, shown, choice: z.string().trim().min(1).max(1000), note: z.string().trim().max(1000).optional() }).strict();
export const claimWithdrawalSchema = z.object({ expected: preconditionSchema, requestId, shown, reason: z.string().trim().min(1).max(120) }).strict();
/** A task claim names the task that receives it (a task id, or null when the asker's
 *  ref named no task); job and session claims carry no target. */
export const TASK_ID = /^T-\d{4,}$/;
const header = { schema: z.literal(1), id: idSchema, rev: revision, at: timestamp, expected: preconditionSchema, requestId, target: z.string().regex(TASK_ID).nullable().optional() };
const claimSchema = z.discriminatedUnion("kind", [
  z.object({ ...header, kind: z.literal("answer"), choice: z.string().min(1).max(1000).refine(value => value.trim() === value), note: z.string().min(1).max(1000).refine(value => value.trim() === value).optional() }).strict(),
  z.object({ ...header, kind: z.literal("withdraw"), reason: z.string().min(1).max(120) }).strict(),
]).refine(claim => claim.rev === (claim.expected.startsWith("r:") || claim.expected.startsWith("damaged:") ? Number(claim.expected.split(":")[1]) + 1 : 1), "revision must follow the captured precondition");
const markerSchema = z.object({ schema: z.literal(1), id: idSchema, rev: revision, claim_digest: z.string().regex(/^[a-f0-9]{64}$/), at: timestamp }).strict();
export type NumberedClaim = z.infer<typeof claimSchema>;
export type ClaimAnswerInput = z.input<typeof claimAnswerSchema>;
export type ClaimWithdrawalInput = z.input<typeof claimWithdrawalSchema>;
export interface ClaimState { rev: number; digest: string; claim: NumberedClaim | null }

export class DecisionConflictError extends Error {
  constructor(public readonly current: Decision) { super(`question ${current.id} changed; use an explicit captured answer precondition`); }
}
export class DecisionStateError extends Error {}
/** The immutable claim committed, but the compatibility mirror did not finish.
 *  Retry the same request; never submit an unconditioned replacement. */
export class DecisionPartialWriteError extends Error {
  constructor(public readonly decision: Decision, cause: unknown) { super(`answer for ${decision.id} committed; retry the same claim request`, { cause }); }
}
export class DecisionFilesystemError extends Error {}

function revs(stateDir: string, id: string): string { return join(stateDir, "decisions", `${id}.revs`); }
function readOptional(file: string): Buffer | null {
  try { return readFileSync(file); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
function parsed(bytes: Buffer): unknown {
  try { return JSON.parse(bytes.toString("utf8")); } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** A malformed highest claim remains reserved and damaged, never a fallback. */
export function readNumbered(stateDir: string, id: string): ClaimState | null {
  let names: string[];
  try { names = readdirSync(revs(stateDir, id)); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  let top = 0;
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const n = Number(name);
    if (!revision.safeParse(n).success || String(n) !== name) throw new DecisionStateError(`question ${id} has an unsupported revision filename`);
    top = Math.max(top, n);
  }
  if (!top) return null;
  const bytes = readOptional(join(revs(stateDir, id), String(top)));
  if (!bytes) throw new DecisionStateError(`question ${id}'s highest claim disappeared; inspect its store`);
  const result = claimSchema.safeParse(parsed(bytes));
  const claim = result.success && result.data.id === id && result.data.rev === top ? result.data : null;
  return { rev: top, digest: digest(bytes), claim };
}

/** The target the newest valid task claim below `top` recorded, if any. A damaged
 *  highest claim must not let the ref be resolved again to a different task. */
export function earlierTarget(stateDir: string, id: string, top: number): string | null | undefined {
  const present = readdirSync(revs(stateDir, id)).filter(name => /^[1-9]\d*$/.test(name)).map(Number).filter(rev => rev < top).sort((a, b) => b - a);
  for (const rev of present) {
    const bytes = readOptional(join(revs(stateDir, id), String(rev)));
    const result = bytes ? claimSchema.safeParse(parsed(bytes)) : null;
    if (result?.success && result.data.id === id && result.data.rev === rev && result.data.target !== undefined) return result.data.target;
  }
  return undefined;
}

function markerFile(stateDir: string, id: string, rev: number): string { return join(revs(stateDir, id), `${rev}.delivered`); }
function markerAt(bytes: Buffer | null, id: string, current: ClaimState): string | undefined {
  if (!bytes) return undefined;
  const result = markerSchema.safeParse(parsed(bytes));
  return result.success && result.data.id === id && result.data.rev === current.rev && result.data.claim_digest === current.digest ? result.data.at : undefined;
}

export function projectNumbered(stateDir: string, stored: Decision, current: ClaimState | null, readMarker = true): Decision {
  if (!current) {
    if (stored.answer?.rev !== undefined || stored.damaged) throw new DecisionStateError(`question ${stored.id} has a numbered mirror without a claim; inspect its store`);
    return stored;
  }
  const { answer: _a, delivered_at: _d, damaged: _x, withdrawn: _w, ...base } = stored;
  const c = current.claim;
  // A task claim must name its target (possibly null); any other claim must not.
  if (!c || (base.asked_by.kind === "task") !== (c.target !== undefined)) return { ...base, damaged: { rev: current.rev, digest: current.digest } };
  // Who decided is not part of the claim: the mirror holds it, and it counts for the claim it was written with only.
  const by = stored.answer?.claim_digest === current.digest ? stored.answer.decidedBy : undefined;
  const answer = { choice: c.kind === "answer" ? c.choice : `(${c.reason})`, ...(c.kind === "answer" && c.note ? { note: c.note } : {}), at: c.at, rev: c.rev, claim_digest: current.digest, ...(c.target !== undefined ? { task_id: c.target } : {}), ...(by ? { decidedBy: by } : {}) };
  const at = c.kind === "withdraw" ? c.at : readMarker ? markerAt(readOptional(markerFile(stateDir, base.id, c.rev)), base.id, current) : undefined;
  return { ...base, answer, ...(c.kind === "withdraw" ? { withdrawn: { at: c.at, reason: c.reason } } : {}), ...(at ? { delivered_at: at } : {}) };
}

/** Explicit captured identity. Absence is never an alias for current. */
export function answerPreconditionOf(q: Decision): string {
  if (q.damaged) return `damaged:${q.damaged.rev}:${q.damaged.digest}`;
  if (!q.answer) return "unanswered";
  if (q.answer.rev !== undefined) {
    if (!revision.safeParse(q.answer.rev).success || !/^[a-f0-9]{64}$/.test(q.answer.claim_digest ?? "")) throw new DecisionStateError("incomplete numbered answer snapshot");
    return `r:${q.answer.rev}:${q.answer.claim_digest}`;
  }
  return `legacy:${digest(JSON.stringify({ choice: q.answer.choice, note: q.answer.note, at: q.answer.at }))}`;
}

/** What was asked, and who gets the answer, as stored: an answer that carries it applies to this question only
 *  as it was shown. The answer state is answerPreconditionOf's part. */
export function shownQuestionDigest(q: Decision): string {
  return digest(JSON.stringify([q.id, q.question, q.options, q.allow_other, q.context ?? null, q.references ?? null, q.sessions ?? null, q.asked_by.kind, q.asked_by.ref, q.task_id ?? null, q.created ?? null]));
}

function flushDirectory(dir: string): void {
  if (process.platform === "win32") return; // Node cannot flush Windows directory handles.
  const fd = openSync(dir, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** Complete staged bytes, flush, verify, then publish. No partial final file or
 *  overwrite of a claim. Callers replace only a confirmed corrupt marker under
 *  the decision lock. Orphan staging files are ignored, never aged into a lease. */
function publish(file: string, bytes: Buffer, replace = false): boolean {
  mkdirSync(dirname(file), { recursive: true });
  const staging = join(dirname(file), `.tmp-${randomUUID()}`);
  try {
    const fd = openSync(staging, "wx");
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const n = writeSync(fd, bytes, offset, bytes.length - offset);
        if (n <= 0) throw new DecisionStateError("numbered record write made no progress; nothing published");
        offset += n;
      }
      fsyncSync(fd);
    } finally { closeSync(fd); }
    if (!readFileSync(staging).equals(bytes)) throw new DecisionStateError("numbered record failed read-back; nothing published");
    try {
      if (replace) renameSync(staging, file);
      else linkSync(staging, file);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!replace && code === "EEXIST") return false;
      if (!replace && ["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EINVAL", "EXDEV", "EMLINK"].includes(code ?? "")) throw new DecisionFilesystemError(`numbered answers require same-filesystem hard links (${code}); no fallback file was published`);
      throw error;
    }
    flushDirectory(dirname(file));
    return true;
  } finally {
    try { unlinkSync(staging); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}

/** Task answers awaiting delivery: one empty-ish file per question, written
 *  before its claim and cleared by the delivery that settles it, so readers
 *  scan only these instead of every question. Older cores never claim. */
function pendingDir(stateDir: string): string { return join(stateDir, "decisions", ".pending-task-delivery"); }
export function notePendingDelivery(stateDir: string, id: string): void {
  publish(join(pendingDir(stateDir), id), Buffer.from(`${id}\n`));
}
export function hasPendingDelivery(stateDir: string, id: string): boolean {
  return readOptional(join(pendingDir(stateDir), id)) !== null;
}
export function clearPendingDelivery(stateDir: string, id: string): void {
  try { unlinkSync(join(pendingDir(stateDir), id)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
export function pendingDeliveries(stateDir: string): string[] {
  try { return readdirSync(pendingDir(stateDir)).filter(name => idSchema.safeParse(name).success).sort(); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Which questions have delivered to task T: one file per question, written
 *  before its first record, so a reader of T can find (and repair) a record
 *  that was damaged or removed after its marker settled it. */
function taskAnswersDir(stateDir: string, taskId: string): string { return join(stateDir, "decisions", ".task-answers", taskId); }
export function noteTaskAnswer(stateDir: string, taskId: string, id: string): void {
  publish(join(taskAnswersDir(stateDir, taskId), id), Buffer.from(`${id}\n`));
}
export function taskAnswerIds(stateDir: string, taskId: string): string[] {
  try { return readdirSync(taskAnswersDir(stateDir, taskId)).filter(name => idSchema.safeParse(name).success).sort(); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export function publishClaim(stateDir: string, claim: NumberedClaim): boolean {
  return publish(join(revs(stateDir, claim.id), String(claim.rev)), Buffer.from(`${JSON.stringify(claim)}\n`));
}

/** The compatibility mirror also needs complete bytes before rename: a short
 *  mirror write must not hide the durable claim behind an unreadable question. */
export function writeNumberedMirror(stateDir: string, q: Decision): void {
  publish(join(stateDir, "decisions", `${q.id}.json`), Buffer.from(`${JSON.stringify(q, null, 2)}\n`), true);
}

/** Under the existing lock; an old legacy snapshot can never acknowledge rN.
 *  A task's answer is settled only by its delivery record (task-delivery.ts). */
export function acknowledgeNumbered(stateDir: string, q: Decision, seen: Pick<Decision, "id" | "answer">, at: string): void {
  const a = seen.answer, current = q.answer;
  if (q.withdrawn || q.damaged || q.asked_by.kind === "task" || !a || !current ||
      a.rev === undefined || a.rev !== current.rev || a.claim_digest !== current.claim_digest ||
      a.choice !== current.choice || a.note !== current.note || a.at !== current.at) return;
  settleNumbered(stateDir, q, at);
}

/** Under the decision lock: write the marker that settles q's current numbered answer. */
export function settleNumbered(stateDir: string, q: Decision, at: string): void {
  const current = q.answer!, rev = current.rev!;
  const state: ClaimState = { rev, digest: current.claim_digest!, claim: null };
  const marker = Buffer.from(`${JSON.stringify({ schema: 1, id: q.id, rev, claim_digest: current.claim_digest, at })}\n`);
  publishOnce(markerFile(stateDir, q.id, rev), marker, (bytes) => !!markerAt(bytes, q.id, state), `question ${q.id}'s acknowledgment marker is damaged; retry the actual handoff`);
}

/** Under the decision lock: make `file` a valid record. A valid one is kept; an
 *  invalid one (a hand edit, a damaged disk) is kept as a .damaged-<digest>
 *  sibling and replaced by complete bytes. Never a partial or second record. */
export function publishOnce(file: string, bytes: Buffer, valid: (existing: Buffer | null) => boolean, damaged: string): void {
  const existing = readOptional(file);
  if (valid(existing)) return;
  if (existing) {
    const backup = `${file}.damaged-${digest(existing)}`;
    if (!publish(backup, existing) && !readFileSync(backup).equals(existing)) throw new DecisionStateError("damaged record backup differs; inspect its store");
  }
  if (!publish(file, bytes, existing !== null) && !valid(readOptional(file))) throw new DecisionStateError(damaged);
}
