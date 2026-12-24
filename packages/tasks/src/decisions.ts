// The decisions queue: a question that needs the user, with the answers on
// offer. A Claude session working a task, or a scheduled job, asks; the user
// answers in Needs you; the answer goes back to whoever asked (written into the
// task's notes, or handed to the job's next run).
//
// One JSON file per question under <stateDir>/decisions/, written atomically.
// Updates to existing questions share a short cross-process writer lock.
// Not the Library's "decision" kind
// (vault/decisions, written-up architecture decisions): these are questions.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { buildOutcome, publishOutcome, readOutcome, shortText, type PublishResult } from "@dodd/core-lib/outcomes";
import { folderState, type FolderState } from "@dodd/core-lib/state-layout";
import { TaskValidationError, issuesOf, type Task } from "./schema.ts";
import { TaskNotFoundError, type TaskStore } from "./store.ts";
import { recordActivity } from "./activity.ts";
import { localDay } from "./derive.ts";
import { StoreBusyError, withStoreWrite } from "./write-lock.ts";
import { acknowledgeNumbered, answerPreconditionOf, earlierTarget, notePendingDelivery, shownQuestionDigest, TASK_ID, claimAnswerSchema, claimWithdrawalSchema, DecisionConflictError, DecisionPartialWriteError, DecisionStateError, projectNumbered, publishClaim, readNumbered, writeNumberedMirror, type ClaimState, type NumberedClaim } from "./numbered-answers.ts";
export { answerPreconditionOf, shownQuestionDigest, DecisionConflictError, DecisionPartialWriteError, DecisionStateError, DecisionFilesystemError } from "./numbered-answers.ts";
export type { ClaimAnswerInput, ClaimWithdrawalInput } from "./numbered-answers.ts";

export const AskerSchema = z.object({
  kind: z.enum(["task", "job", "session"]),
  /** Task id (T-0042), job name, or Claude session id. */
  ref: z.string().trim().min(1).max(120),
});

export const DecisionInputSchema = z
  .object({
    question: z.string().trim().min(3).max(500),
    /** The answers on offer, 2 to 6, short. */
    options: z.array(z.string().trim().min(1).max(120)).min(2).max(6),
    /** Whether a free-text answer is accepted besides the options. */
    allow_other: z.boolean().default(true),
    /** What the user needs to know to answer, in a few lines of markdown. */
    context: z.string().max(2000).optional(),
    /** What the question rests on. `references`: paths, kept as text and never opened; `sessions`: Claude session ids. */
    references: z.array(z.string().trim().min(1).max(300)).max(10).optional(),
    sessions: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
    asked_by: AskerSchema,
  })
  .strict();

export type DecisionInput = z.input<typeof DecisionInputSchema>;

export interface Decision {
  id: string;
  question: string;
  options: string[];
  allow_other: boolean;
  context?: string;
  /** Paths and session ids the asker named as evidence. Absent when it named none; an older Dodd ignores them. */
  references?: string[];
  sessions?: string[];
  asked_by: { kind: "task" | "job" | "session"; ref: string };
  /** A task's question only: the task id its ref named when it was asked, or null
   *  if it named none then. Absent when an older Dodd asked it. */
  task_id?: string | null;
  created: string;
  /** `task_id` on a numbered task answer: the task that receives it, fixed by its
   *  claim (null: none, and none later). */
  /** `decidedBy`: who answered or withdrew, where that is known (a click in the dashboard). */
  answer?: { choice: string; note?: string; at: string; rev?: number; claim_digest?: string; task_id?: string | null; decidedBy?: "me" };
  damaged?: { rev: number; digest: string };
  withdrawn?: { at: string; reason: string };
  /** When the answer reached the asker (a job run that read it, a task note written). */
  delivered_at?: string;
}

export class DecisionNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`no question ${id}`);
  }
}

const ID = /^Q-[0-9a-z]{6,20}$/;

function dir(stateDir: string): string {
  return join(stateDir, "decisions");
}

function fileOf(stateDir: string, id: string): string {
  if (!ID.test(id)) throw new DecisionNotFoundError(id);
  return join(dir(stateDir), `${id}.json`);
}

function write(stateDir: string, d: Decision): void {
  writeFileAtomic(fileOf(stateDir, d.id), `${JSON.stringify(d, null, 2)}\n`);
}

/** The shareable outcome of a job- or session-asked question: one tracked file per
 *  question (content/outcomes/decision/<id>.md), written after the private answer is
 *  durable. A task's question already lands in the task's notes, so it gets none. What is
 *  tracked is only that the question was answered or withdrawn, the first words of the
 *  question and the chosen option: a free-text answer is recorded as "other (free text)", and
 *  the note, the context and a withdrawal's reason stay private. Never throws; the result says
 *  what happened (a write that could not happen is kept as a pending marker and retried). */
export function publishDecisionOutcome(stateDir: string, q: Decision, effect: "answered" | "withdrawn", at: string, choice?: string): PublishResult | null {
  if (q.asked_by.kind === "task") return null;
  try {
    const workspace = dirname(stateDir);
    const result = effect === "withdrawn" ? "withdrawn" : choice !== undefined && q.options.includes(choice) ? choice : "other (free text)";
    const candidate = {
      store: "decision" as const,
      id: q.id,
      seq: Date.parse(at),
      effect,
      at,
      subject: `${q.asked_by.kind} ${q.asked_by.ref}`,
      // The question is cut first, so the result after the arrow always survives.
      summary: `${shortText(q.question, 80)} -> ${result}`,
    };
    // The sequence must grow with every real change, whatever the wall clock did: an outcome
    // already on disk with a later sequence is passed, and an identical state keeps its own.
    const existing = readOutcome(workspace, "decision", q.id);
    if (existing.state === "present") {
      const built = buildOutcome(candidate);
      const e = existing.outcome!;
      if (e.effect === built.effect && e.at === built.at && e.summary === built.summary && e.subject === built.subject) candidate.seq = e.seq;
      else if (e.seq >= candidate.seq) candidate.seq = e.seq + 1;
    }
    const published = publishOutcome(workspace, candidate);
    // A shareable outcome that was not written must not vanish silently: the private marker retries it, and the Activity log says so.
    if (!(["created", "same", "updated"] as string[]).includes(published.status)) {
      recordActivity(stateDir, { kind: "outcome.unpublished", ref: q.id, title: "A shareable outcome was not written", detail: `${published.status}${published.code ? ` (${published.code})` : ""}` });
    }
    return published;
  } catch {
    return null; // a malformed identity or time: the private effect stands
  }
}

/** Publish the outcome a stored question already has (a retry after a failed publish). */
function republishOutcome(stateDir: string, q: Decision | null): void {
  if (!q) return;
  if (q.withdrawn) publishDecisionOutcome(stateDir, q, "withdrawn", q.withdrawn.at);
  else if (q.answer) publishDecisionOutcome(stateDir, q, "answered", q.answer.at, q.answer.choice);
}

function withDecisionWrite<T>(stateDir: string, operation: () => T): T {
  return withStoreWrite(stateDir, "decision", operation);
}

/** Keep the legacy timestamp field distinct across saves, even at the same
 *  clock tick or if the wall clock moves backwards. */
function nextAnswerAt(previous?: string): string {
  const now = Date.now();
  const afterPrevious = new Date(Date.parse(previous ?? "") + 1);
  return afterPrevious.getTime() > now ? afterPrevious.toISOString() : new Date(now).toISOString();
}

/** Sortable and unique without a counter: time, then random. */
function newId(): string {
  return `Q-${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
}

/** A task ref (id or key) -> the id of the live or trashed task it names now, or
 *  null. With `notAfter`, a task created after that time does not count. Throws when a
 *  broken task file leaves the answer open: null is kept for good, an error can be retried. */
export type TaskResolver = (ref: string, notAfter?: string) => string | null;

export function taskResolver(store: Pick<TaskStore, "get" | "listFromDisk" | "trashed">): TaskResolver {
  return (ref, notAfter) => {
    const r = ref.trim().toUpperCase();
    const unknown = (broken: Task | undefined) => {
      if (broken) throw new TaskValidationError([{ field: "asked_by", message: `can't tell which task ${r} is while content/${broken.path} is broken (${broken.broken}); repair it, then try again` }]);
    };
    // A broken file can hide the key it carries, but not its id: that is in the file's name.
    const hidden = (tasks: () => Task[]) => { if (!TASK_ID.test(r)) unknown(tasks().find((x) => x.broken && !x.key)); };
    let t = store.get(r) ?? undefined;
    if (!t) {
      // From disk: list() can still show a task whose file another program holds right now, and null is kept for good.
      hidden(() => store.listFromDisk());
      const trash = store.trashed();
      t = trash.find((x) => x.id === r || x.key === r);
      if (!t) hidden(() => trash);
    }
    if (!t || !TASK_ID.test(t.id)) return null;
    if (notAfter === undefined) return t.id;
    unknown(t.broken ? t : undefined); // its created time is not known
    // Fail closed: a task or question without a strict ISO-8601 UTC created time
    // cannot prove the task predates the question (Date.parse alone accepts "2099" or "1").
    const asked = isoTime(notAfter), made = isoTime(t.created);
    return asked !== null && made !== null && made <= asked ? t.id : null;
  };
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
/** Milliseconds of a strict ISO-8601 UTC timestamp, else null. */
function isoTime(value: string | undefined): number | null {
  if (!value || !ISO_UTC.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export interface AskOptions {
  /** Binds a task's question to the task its ref names now, so a key that a
   *  different task takes later never receives the answer. */
  resolveTask?: TaskResolver;
}

export function askDecision(stateDir: string, input: unknown, opts: AskOptions = {}): Decision {
  const parsed = DecisionInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskValidationError(issuesOf(parsed.error));
  const f = parsed.data;
  // An unreadable task store fails the ask (retry it), so no question is left to
  // be bound later to a task that takes its key.
  const bound = f.asked_by.kind === "task" && opts.resolveTask ? { task_id: opts.resolveTask(f.asked_by.ref) } : {};
  const d: Decision = {
    id: newId(),
    question: f.question,
    options: f.options,
    allow_other: f.allow_other,
    ...(f.context ? { context: f.context } : {}),
    ...(f.references?.length ? { references: f.references } : {}),
    ...(f.sessions?.length ? { sessions: f.sessions } : {}),
    asked_by: f.asked_by,
    ...bound,
    created: new Date().toISOString(),
  };
  write(stateDir, d);
  recordActivity(stateDir, { kind: "decision.asked", ref: d.id, title: d.question, detail: `by ${d.asked_by.kind} ${d.asked_by.ref}`, href: "/" });
  return d;
}

function readStoredDecision(stateDir: string, id: string): Decision | null {
  const p = fileOf(stateDir, id);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Decision;
  } catch {
    return null;
  }
}

export function getDecision(stateDir: string, id: string): Decision | null {
  const stored = readStoredDecision(stateDir, id);
  return stored ? projectNumbered(stateDir, stored, readNumbered(stateDir, id)) : null;
}

export interface DecisionFilter {
  /** Only unanswered (true) or only answered (false). */
  open?: boolean;
  /** Only answered and not yet delivered. */
  undelivered?: boolean;
  asked_by?: { kind?: string; ref?: string };
}

/** Whether the queue was never written (`absent`), exists with no question (`empty`) or holds
 *  questions (`present`). `listDecisions` returns [] for all three; a restore that has not
 *  happened yet looks like a quiet queue unless the caller asks this. */
export function decisionQueueState(stateDir: string): FolderState {
  return folderState(dir(stateDir), (name) => ID.test(name.endsWith(".json") ? name.slice(0, -5) : ""));
}

/** A question that is on disk and can't be listed. The reason holds no path. */
export interface UnreadDecision {
  id: string;
  reason: string;
  /** Who asked, where the file can still say it. */
  asker?: Pick<Decision, "asked_by" | "task_id">;
}

/** Questions, newest first. A file that does not parse, or a question whose
 *  numbered store cannot be read (getDecision reports why), is skipped. */
export function listDecisions(stateDir: string, filter: DecisionFilter = {}): Decision[] {
  return readDecisions(stateDir, filter).decisions;
}

/** listDecisions, and the questions it had to skip. A skipped one may be open: nothing says it was answered. */
export function readDecisions(stateDir: string, filter: DecisionFilter = {}): { decisions: Decision[]; unread: UnreadDecision[] } {
  const d = dir(stateDir);
  const unread: UnreadDecision[] = [];
  let files: string[];
  try {
    files = readdirSync(d);
  } catch (error) {
    // Only a folder that isn't there is an empty queue: one that may not be opened throws.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { decisions: [], unread };
  }
  const out: Decision[] = [];
  const skip = (id: string, reason: string, q: Partial<Decision> | null) =>
    unread.push({ id, reason, ...(typeof q?.asked_by?.kind === "string" && typeof q.asked_by.ref === "string" ? { asker: { asked_by: q.asked_by, ...(q.task_id !== undefined ? { task_id: q.task_id } : {}) } } : {}) });
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    const id = f.slice(0, -5);
    if (!ID.test(id)) continue;
    const stored = readStoredDecision(stateDir, id);
    if (!stored || !isQuestion(stored, id)) {
      skip(id, "its file can't be read", stored);
      continue;
    }
    let q: Decision;
    try {
      // One question's damaged store must not hide every other question.
    // Asker metadata belongs to the question, not its answer claim. Avoid all
    // claim/marker IO for unrelated rows, including scheduler selective reads.
    if (filter.asked_by?.kind && stored.asked_by.kind !== filter.asked_by.kind) continue;
    if (filter.asked_by?.ref && stored.asked_by.ref !== filter.asked_by.ref) continue;
      q = projectNumbered(stateDir, stored, readNumbered(stateDir, id), filter.open !== true);
    } catch {
      skip(id, "its answer record is damaged", stored);
      continue;
    }
    if (filter.open === true && q.answer) continue;
    if (filter.open === false && !q.answer) continue;
    if (filter.undelivered && (!q.answer || q.delivered_at)) continue;
    out.push(q);
  }
  return { decisions: out.sort((a, b) => (b.created ?? "").localeCompare(a.created ?? "")), unread };
}

/** JSON that parses but isn't a question must not break the list of the others. */
function isQuestion(q: Partial<Decision>, id: string): boolean {
  return q.id === id && typeof q.question === "string" && Array.isArray(q.options) && typeof q.asked_by?.kind === "string" && typeof q.asked_by.ref === "string";
}

/** `decidedBy`: "me" only from the dashboard's own route, after its check. */
export interface Decider { decidedBy?: "me" }

/** Record the user's answer: one of the options, or free text when allowed. */
export function answerDecision(stateDir: string, id: string, choice: string, note?: string, by: Decider = {}): Decision {
  return withDecisionWrite(stateDir, () => saveAnswer(stateDir, id, choice, note, by));
}

/** Caller owns the decision writer lock. */
function saveAnswer(stateDir: string, id: string, choice: string, note: string | undefined, { decidedBy }: Decider): Decision {
  const q = getDecision(stateDir, id);
  if (!q) throw new DecisionNotFoundError(id);
  if (q.answer?.rev !== undefined || q.damaged) throw new DecisionConflictError(q);
  const c = choice.trim();
  if (!c) throw new TaskValidationError([{ field: "choice", message: "an answer is required" }]);
  if (!q.options.includes(c) && !q.allow_other) {
    throw new TaskValidationError([{ field: "choice", message: `pick one of: ${q.options.join(", ")}` }]);
  }
  if (c.length > 1000) throw new TaskValidationError([{ field: "choice", message: "keep the answer under 1000 characters" }]);
  const next: Decision = { ...q, answer: { choice: c, ...(note?.trim() ? { note: note.trim().slice(0, 1000) } : {}), at: nextAnswerAt(q.answer?.at), ...(decidedBy ? { decidedBy } : {}) } };
  delete next.delivered_at;
  delete next.withdrawn; // answering a withdrawn question reopens it
  write(stateDir, next);
  recordActivity(stateDir, { kind: "decision.answered", ref: next.id, title: next.question, detail: next.answer!.choice, outcome: "answered" });
  publishDecisionOutcome(stateDir, next, "answered", next.answer!.at, next.answer!.choice);
  return next;
}

/** Caller owns the decision writer lock. Compare again for older writers that
 *  bypass coordination; they can still race the comparison and atomic rename. */
function acknowledge(stateDir: string, { id, answer }: Pick<Decision, "id" | "answer">, at: string): void {
  const q = getDecision(stateDir, id);
  if (q?.answer?.rev !== undefined || q?.damaged) {
    acknowledgeNumbered(stateDir, q, { id, answer }, at);
    return;
  }
  if (answer?.rev !== undefined || answer?.claim_digest !== undefined) return;
  if (answer && q?.answer && !q.delivered_at &&
      q.answer.at === answer.at && q.answer.choice === answer.choice && q.answer.note === answer.note) {
    write(stateDir, { ...q, delivered_at: at });
  }
}

/** A consumer acknowledges the snapshot it handed over. With old writers,
 *  two saves with identical legacy fields cannot be told apart. */
export function markDelivered(stateDir: string, seen: readonly Pick<Decision, "id" | "answer">[]): void {
  const at = new Date().toISOString();
  for (const { id, answer } of seen) {
    if (!answer) continue;
    try {
      withDecisionWrite(stateDir, () => {
        acknowledge(stateDir, { id, answer }, at);
        // A publish that failed when the answer was saved is retried as it is consumed.
        republishOutcome(stateDir, getDecision(stateDir, id));
      });
    } catch (error) {
      // SQLITE_BUSY: leave the answer pending so a later read or run can deliver it.
      if (error instanceof StoreBusyError) return;
      throw error;
    }
  }
}

/** Withdraw a question nobody needs answered any more (the asker moved on). */
export function withdrawDecision(stateDir: string, id: string, reason = "withdrawn", { decidedBy }: Decider = {}): Decision {
  return withDecisionWrite(stateDir, () => {
    const q = getDecision(stateDir, id);
    if (!q) throw new DecisionNotFoundError(id);
    if (q.answer?.rev !== undefined || q.damaged) throw new DecisionConflictError(q);
    // Already withdrawn: change nothing, but make sure its outcome exists (a first publish may have failed).
    if (q.withdrawn) {
      republishOutcome(stateDir, q);
      return q;
    }
    const when = new Date().toISOString();
    // `withdrawn` is new on legacy rows (numbered claims already carry it); older readers ignore it.
    const done: Decision = { ...q, answer: q.answer ?? { choice: `(${reason})`, at: when, ...(decidedBy ? { decidedBy } : {}) }, delivered_at: when, ...(q.answer ? {} : { withdrawn: { at: when, reason } }) };
    write(stateDir, done);
    if (!q.answer) recordActivity(stateDir, { kind: "decision.withdrawn", ref: q.id, title: q.question, detail: reason });
    // Only a real withdrawal is an effect: withdrawing an answered question changes nothing.
    if (!q.answer) publishDecisionOutcome(stateDir, done, "withdrawn", done.withdrawn!.at);
    return done;
  });
}

export interface ClaimOptions extends Decider {
  /** Required for a task's question that no earlier claim or ask bound to a task. */
  resolveTask?: TaskResolver;
}

/** Numbered answers: each claim takes the next revision against a captured precondition. */
export function claimAnswer(stateDir: string, id: string, input: unknown, opts: ClaimOptions = {}): Decision {
  const parsed = claimAnswerSchema.safeParse(input);
  if (!parsed.success) throw new TaskValidationError(issuesOf(parsed.error));
  const { choice, note, ...bound } = parsed.data;
  return saveClaim(stateDir, id, { kind: "answer", choice, ...(note ? { note } : {}) }, bound, opts);
}

export function claimWithdrawal(stateDir: string, id: string, input: unknown, opts: ClaimOptions = {}): Decision {
  const parsed = claimWithdrawalSchema.safeParse(input);
  if (!parsed.success) throw new TaskValidationError(issuesOf(parsed.error));
  const { reason, ...bound } = parsed.data;
  return saveClaim(stateDir, id, { kind: "withdraw", reason }, bound, opts);
}

/** A task claim's target, decided once: an earlier claim's, else the ask-time
 *  binding, else (an older Dodd asked it) the task the ref names now, if that
 *  task already existed when the question was asked. */
function claimTarget(stateDir: string, stored: Decision, top: ClaimState | null, opts: ClaimOptions): string | null {
  if (top?.claim?.target !== undefined) return top.claim.target;
  const earlier = top ? earlierTarget(stateDir, stored.id, top.rev) : undefined;
  if (earlier !== undefined) return earlier;
  if (stored.task_id !== undefined) return typeof stored.task_id === "string" && TASK_ID.test(stored.task_id) ? stored.task_id : null;
  if (!opts.resolveTask) throw new TaskValidationError([{ field: "asked_by", message: "a task's answer needs the task store to find its task" }]);
  return opts.resolveTask(stored.asked_by.ref, stored.created ?? "");
}

function saveClaim(stateDir: string, id: string, payload: { kind: "answer"; choice: string; note?: string } | { kind: "withdraw"; reason: string }, { expected, requestId, shown }: { expected: string; requestId: string; shown?: string }, opts: ClaimOptions): Decision {
  return withDecisionWrite(stateDir, () => {
    const stored = readStoredDecision(stateDir, id);
    if (!stored) throw new DecisionNotFoundError(id);
    const top = readNumbered(stateDir, id);
    const q = projectNumbered(stateDir, stored, top);
    const previous = top?.claim;
    const samePayload = previous?.kind === payload.kind && (payload.kind === "answer" ? previous.kind === "answer" && previous.choice === payload.choice && previous.note === payload.note : previous.kind === "withdraw" && previous.reason === payload.reason);
    const retry = previous?.expected === expected && previous.requestId === requestId && samePayload;
    // Before the choice is checked: an option may be missing because the question changed.
    if (shown !== undefined && !retry && (shownQuestionDigest(q) !== shown || answerPreconditionOf(q) !== expected)) throw new DecisionConflictError(q);
    if (payload.kind === "answer" && !q.allow_other && !q.options.includes(payload.choice)) throw new TaskValidationError([{ field: "choice", message: `pick one of: ${q.options.join(", ")}` }]);
    if (retry) return q;
    if (answerPreconditionOf(q) !== expected || previous?.requestId === requestId) throw new DecisionConflictError(q);
    const rev = (top?.rev ?? 0) + 1;
    if (!Number.isSafeInteger(rev)) throw new DecisionStateError("answer revision space exhausted");
    const target = q.asked_by.kind === "task" ? { target: claimTarget(stateDir, stored, top, opts) } : {};
    // Later revisions always sort after earlier ones, even if the clock steps back.
    const claim: NumberedClaim = { schema: 1, id, rev, expected, requestId, at: nextAnswerAt(q.answer?.at ?? previous?.at), ...target, ...payload };
    try {
      if (q.asked_by.kind === "task") notePendingDelivery(stateDir, id); // before the claim: a crash leaves only a hint
      if (!publishClaim(stateDir, claim)) throw new DecisionConflictError(getDecision(stateDir, id) ?? q);
      const saved = getDecision(stateDir, id)!;
      // Kept in the mirror only: a claim's format is closed (an older Dodd reads one more field there as damage).
      if (opts.decidedBy && saved.answer) saved.answer.decidedBy = opts.decidedBy;
      writeNumberedMirror(stateDir, saved); // the complete claim is authoritative
      recordActivity(stateDir, { kind: payload.kind === "answer" ? "decision.answered" : "decision.withdrawn", ref: id, title: q.question, detail: payload.kind === "answer" ? payload.choice : payload.reason, ...(payload.kind === "answer" ? { outcome: "answered" as const } : {}) });
      republishOutcome(stateDir, saved);
      return saved;
    } catch (error) {
      const committed: ClaimState | null = readNumbered(stateDir, id);
      if (committed?.claim?.requestId === requestId && committed.claim.expected === expected) throw new DecisionPartialWriteError(projectNumbered(stateDir, stored, committed), error);
      throw error;
    }
  });
}

/** The text a job's next run reads: each answered question it asked. */
export function answersForPrompt(qs: Decision[]): string {
  if (!qs.length) return "";
  const lines = qs.map((q) => `- Q: ${q.question}\n  A: ${q.answer!.choice}${q.answer!.note ? ` (${q.answer!.note})` : ""}`);
  return `\n\n## Answers to your earlier questions\n\nThe user answered these since your last run. Act on them.\n\n${lines.join("\n")}\n`;
}

/** Answer, then hand the answer to a task that asked: it is appended to the
 *  task's notes (so task_get shows it to the next session working on it) and
 *  the question is marked delivered. Jobs get theirs at their next run;
 *  sessions when they read it back. */
export function answerAndDeliver(store: TaskStore, stateDir: string, id: string, choice: string, note?: string, by: Decider = {}): Decision {
  // Keep competing full handoffs out until the note is durable and acknowledged.
  // Lock order is always decision -> task; task writers never take this lock.
  return withDecisionWrite(stateDir, () => {
    // The same legacy answer sent again (a double submit, a retried client) is not a second
    // answer: nothing is saved, and a task that already has its note is not given another.
    // A different choice or note is still a change of answer.
    const prior = getDecision(stateDir, id);
    const repeat = !!prior?.answer && prior.answer.rev === undefined && !prior.withdrawn && !prior.damaged &&
      prior.answer.choice === choice.trim() && prior.answer.note === (note?.trim() ? note.trim().slice(0, 1000) : undefined);
    if (repeat && prior!.delivered_at) return prior!;
    const q = repeat ? prior! : saveAnswer(stateDir, id, choice, note, by);
    if (q.asked_by.kind !== "task") return q;
    // A question bound when asked goes to that task only (none when null); the
    // ref is used only for a question an older Dodd asked.
    // ... and, like a claim, only to a task created no later than the question.
    const target = q.task_id !== undefined ? q.task_id : taskResolver(store)(q.asked_by.ref, q.created ?? "");
    if (!target) return q;
    const line = `**Answered ${localDay(q.answer!.at)} (${q.id}):** ${q.question} -> ${q.answer!.choice}${q.answer!.note ? ` (${q.answer!.note})` : ""}`.replaceAll("\0", "");
    try {
      // Added to the notes as they are under the task's lock, never to a copy read before it.
      store.update(target, (cur: Task) => ({ body: `${cur.body.trimEnd()}${cur.body.trim() ? "\n\n" : ""}${line}\n` }));
    } catch (error) {
      if (error instanceof TaskNotFoundError) return q;
      throw error; // the saved answer stays pending
    }
    acknowledge(stateDir, q, new Date().toISOString());
    return getDecision(stateDir, q.id) ?? q;
  });
}
