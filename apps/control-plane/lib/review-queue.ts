// The Review page's one list: everything that waits for a decision of the owner, whatever store it is in
// (docs/dashboard/review.md). Pure and client-safe; the reads are in lib/data/review-queue.ts.
//
// Each kind has one adapter: what an item says (toItem) and what may be done with it (actions). The page
// offers only those actions, and each is a call that exists today, bound to the state the item shows: a
// digest, a precondition or a revision, which the route compares again; an old state is refused with 409 and the
// reason (lib/review-refusal.ts). An item without an action can't be decided now; its state says why, and it
// isn't counted. What is counted is said once, in waitingOf(). Text that agents wrote is quoted and cleaned here, so it can't pass for Dodd's own words.

import type { Decision } from "@dodd/tasks";
import type { FeedbackReport } from "@dodd/tasks/feedback";
import type { PendingReview, ProposalItem, QueueItem } from "@dodd/lessons";
import { awaitsReply, countsOf, draftOf, isReady, nextOpen, type Round, type RoundDrafts } from "@dodd/tasks/round-model";
import type { ProjectUpdateSummary } from "@dodd/project-context";
import type { PendingGroup } from "@dodd/activation";
import type { ResolvedRoadmap, RoadmapSummary } from "@dodd/roadmaps/types";
import { countsAsWaiting } from "@dodd/roadmaps/waiting";
import type { ReviewRole } from "@/lib/review-state";
import { isOpen, LESSON_WORD } from "@/lib/review-index";
import { streamAnchor } from "@/lib/roadmap-view";
import type { PausedKind } from "@/lib/review-paused";
import { approvalOf, groupName, KIND_WORD, STATE_WORD } from "@/lib/activation-view";

/** What an effect promises and the answer may take back: the confirmation then doesn't repeat it (lib/review-decision.ts). */
export const PROMISED = {
  memory: "The memory file it came from is replaced by a pointer to the lesson.",
  approval: "Writes the lesson and approves it: agents get it from now on.",
} as const;

export type ReviewKind = "question" | "round" | "candidate" | "lesson" | "update" | "activation" | "proposal" | "inbound" | "feedback";

export interface ReviewQueue {
  /** Oldest first; an item without a date comes last. */
  items: ReviewQueueItem[];
  /** Lesson candidates over the intake limit: listed, never counted. */
  held: ReviewQueueItem[];
  /** What the owner has to do in the roadmaps: counted, and done where it is, so there is nothing to choose here. */
  ownerActions: ReviewOwnerAction[];
  /** "Lessons are paused", "Activation is paused": never in the items or the count. */
  notices: ReviewNotice[];
  /** How many waitingOf() finds. */
  count: number;
  /** Something that is counted is in `unread`: the count is "at least". */
  partial: boolean;
  unread: ReviewUnread[];
}
/** `project`: the projects' settings; then items have no project, and none is missing. */
/** `elsewhere`: what is missing belongs to no project that is there. `projects`: only to one of these. */
export interface ReviewUnread { source: ReviewKind | "roadmap" | "project"; reason: string; elsewhere?: boolean; projects?: readonly string[] }
export interface ReviewOwnerAction {
  /** "owner:<roadmap>:<its place there>". */
  id: string;
  title: string;
  why: string | null;
  /** `href`: the stream the action stands in, or the roadmap where it stands in none. */
  roadmap: { slug: string; title: string; href: string };
  /** The project of its task, else of its roadmap, as the canonical key. */
  project: string | null;
  task: { key: string; title: string; href: string } | null;
}
export interface ReviewNotice {
  id: "lessons-paused" | "activation-paused";
  kind: PausedKind;
  title: string;
  /** What is wrong. */
  why: string;
  effect: string;
  state: { word: string; role: ReviewRole };
  /** What `actions` approve: the same reading, whose digests are in the request. It is read before anything can be approved. */
  set: ReviewSet;
  actions: ReviewAction[];
}
/** The set that is approved at once. `remark`: which texts these are. `waiting`: what isn't in it, and why. */
export interface ReviewSet {
  remark: string;
  approve: { id: string; kind: string; name: string; note: string; commands: { label: string; command: string }[] }[];
  waiting: { name: string; reason: string }[];
}
/** One field of a candidate's draft that the advice to accept it changes; `value` is the advised one. The list cuts it. */
export interface ReviewEdit {
  label: string;
  value: string;
  /** Only in the item in full: what goes into `edits` of Accept's body to take this change; null when the route can't take it. */
  send?: Record<string, unknown> | null;
}
export interface ReviewReach { always: boolean; guard: "ask" | "deny" | null; prompts: string[] }
export interface ReviewAskedBy { kind: "task" | "job" | "session" | "agent" | "source"; ref: string; label: string; href: string | null }
export interface ReviewQueueItem {
  /** "<kind>:<id>", as in the address (?item=). */
  id: string;
  kind: ReviewKind;
  /** What is asked, in one sentence. */
  title: string;
  /** What the main choice does. */
  effect: string;
  /** The line under the title: what the main choice does, with that choice as its subject, what is asked, or why nothing can be done. */
  note: string;
  askedBy: ReviewAskedBy | null;
  /** Where it is, as its source names it: "acme/orbit#17". Two requests can have the same title. */
  where: string | null;
  /** The canonical project key; null when the store doesn't say. */
  project: string | null;
  waitingSince: string | null;
  state: { word: string; role: ReviewRole };
  /** The risk of the main choice. */
  risk: ReviewRisk;
  /** A lesson candidate that reaches further than a trigger should: every session (`always`), a guard that asks before
   *  or refuses a matching tool call, or words of its prompt trigger that nearly every message has (`prompts`). */
  reach: ReviewReach | null;
  /** What the monthly review advised for a candidate or an idea; null when there is no advice.
   *  `action` is the id of one of `actions`, or one of ADVICE that the item doesn't offer now: then only its words and its note are there to read. A merge names its target while that one exists. */
  suggested: { action: string; target: { id: string; title: string } | null; note: string | null; edits: ReviewEdit[] | null;
    /** The reach of the lesson once every edit with a `send` is sent, and what that needs. An action that sends any edit needs this and its own `needs`. */
    reach: ReviewReach | null; needs: ReviewNeed[] } | null;
  /** The address of the page where it is answered, for one that takes more than a press; null: it is decided in its panel. */
  page: string | null;
  /** False: nothing can be chosen now; `state` says why. */
  decidable: boolean;
  /** What it asks for can't be done from here any more, and only closing it is left. It isn't counted. */
  leftover: boolean;
  /** May be chosen for "Reject several". */
  rejectTogether: boolean;
  /** What the owner asked to change in this version of it; null without a note, and again once it is a new version. */
  changesAsked: { note: string; at: string } | null;
  actions: ReviewAction[];
}
export type ReviewNeed = "reviewed" | "reason" | "note" | "target" | "text" | "confirm";
/** `public`: it posts where others read it. `outside`: it writes outside the workspace. */
export type ReviewRisk = "public" | "outside" | null;
export interface ReviewCall { method: "POST"; path: string; body: Record<string, unknown> }
/** What an item can be merged into. `expected` is its digest as shown, so the merge applies to that state of it. */
export interface ReviewTarget {
  id: string;
  title: string;
  expected: string;
  /** In `mergeTargets`: what the merge does when it goes into this one. */
  effect?: string;
}
export interface ReviewAction {
  /** `answer-1`, `answer-2`, …: an option of the question, so the label is the asker's text and not Dodd's. */
  id: string;
  label: string;
  effect: string;
  risk: ReviewRisk;
  primary: boolean;
  /** What the owner must give first; reviewRequest puts it into the body. */
  needs: ReviewNeed[];
  /** What the owner may give as well, such as a reason; reviewRequest puts it into the body when it is there. */
  optional?: ReviewNeed[];
  /** Runs before `call`, without another click; when it fails, `call` is not sent. */
  first?: ReviewCall;
  /** What the owner must read before the click that sends `call`: its answer holds the exact text and its `expectedText`,
   *  which reviewRequest takes as `preview`. */
  preview?: ReviewCall;
  /** Offer it only when the preview's answer has `findings` above 0. */
  onlyWith?: "findings";
  /** It deletes something, and nothing brings that back. */
  forGood?: true;
  /** A suggested target for `needs: ["target"]`. The owner's choice is still theirs to give. */
  target?: ReviewTarget;
  call: ReviewCall | { href: string };
}

// ---- one item in full (lib/data/review-item.ts)

/** What an item rests on, as its source named it. `href`: where the Library opens a file that is there now. `said`: what is no file, in the source's words. */
export interface ReviewEvidence { references: { path: string; href: string | null }[]; sessions: { ref: string; label: string; href: string | null }[]; said: string[] }
/** One file that approving writes or delivers, from `line` on. Of an update: the part it changes, as the text it was proposed on, and
 *  the proposed one. Of an activation or a lesson: the whole file, as it was approved, and as it would be; a check's command list is such a file, too. */
export interface ReviewFile {
  path: string;
  line: number;
  /** null: there is no such file, or `fault` says that it can't be shown. An empty file is "". */
  before: string | null;
  proposed: string | null;
  /** What the file of an update has now: either of the two, another text, because it changed since, or unknown, because a file of the
   *  update isn't available. null for an activation or a lesson, whose texts are the ones there now. */
  holds: "before" | "proposed" | "other" | "unknown" | null;
  /** The change is longer than Review shows, so it can't be approved here. */
  cut: boolean;
  /** Why a text of it can't be shown. It is then no empty and no unchanged file, and what it belongs to can't be approved here. */
  fault: string | null;
  /** Says what changes when the two texts can't show it, such as blank lines. */
  note: string | null;
}
export type ReviewItemView =
  | {
    status: "waiting";
    item: ReviewQueueItem;
    /** What is asked or proposed, whole, in the store's words (Markdown); null when the item says all there is. Characters
     *  that can't be seen stand there as [U+202E]. The same field as in the history's item. */
    summary: string | null;
    evidence: ReviewEvidence;
    /** What its source says about it in a word or an address, such as the page a report is about. `href`: a page of this dashboard. */
    facts: { label: string; value: string; href: string | null }[];
    /** Texts that are shown exactly as they were written, whole and not as Markdown: a feedback report's. Characters that can't be seen stand
     *  there as in `summary`. `code`: technical text, whose lines are not wrapped. */
    texts: { label: string; value: string; code: boolean }[];
    /** The fields that approving changes, where the store keeps the approved ones: a changed lesson. "" is none. */
    changes: { label: string; before: string; after: string }[];
    /** What this can't show, for the one who approves it; null when there is nothing to say. */
    remark: string | null;
    /** "Revision details", in the order to show them. */
    revision: { label: string; value: string }[];
    /** The files that a knowledge update writes, an activation delivers or a lesson consists of; empty for every other kind. */
    files: ReviewFile[];
    /** What Merge can go into, by title; empty when the item offers no Merge. */
    mergeTargets: ReviewTarget[];
  }
  /** `decidedAt`: null when the store keeps no time. */
  | { status: "decided"; id: string; decidedAt: string | null }
  /** Nothing of that id waits, and nothing says that it was decided. */
  | { status: "unknown"; id: string }
  /** Its store can't be read, or is paused: it may still wait. */
  | { status: "unread"; id: string; reason: string };

// ---- what the reads hand over, one record per item

export interface QuestionRecord {
  question: Decision;
  /** answerPreconditionOf: the answer state that was read. */
  expected: string;
  /** shownQuestionDigest: the question's text, options and asker. */
  shown: string;
  /** One per shown question, so a click that is sent twice is one answer. */
  requestId: string;
  askedBy: ReviewAskedBy;
  /** Not every job definition could be read, so a job that isn't found may still be there. */
  jobsUnread: boolean;
  /** The task that asked is there, but can't be opened. `trash`, `unread`: its answer is kept for it. `unsaved`: a damaged task file refuses every decision. */
  lost?: "trash" | "unread" | "unsaved" | null;
  taskTitle?: string;
  project: string | null;
}
/** `drafts`: what is typed and not sent; null when that can't be read. */
export interface RoundRecord { round: Round; drafts: RoundDrafts | null; askedBy: ReviewAskedBy; project: string | null }
export interface CandidateRecord {
  item: QueueItem;
  /** shownDigest of the stored candidate. */
  expected: string;
  held: boolean;
  /** There is a lesson with the id Accept would write. */
  exists: boolean;
  /** The lesson to merge into: the suggested one, else the one that exists. */
  target: ReviewTarget | null;
  /** What the advice to accept it changes in the draft, whole. */
  edits: ReviewEdit[];
  /** What the lesson would have with those edits; null without any. */
  advised: ReviewReach | null;
  /** The draft is a valid lesson as it is. */
  valid: boolean;
  /** What the lesson would have, as Accept writes it. */
  always: boolean;
  guard: "ask" | "deny" | null;
  /** The words of its prompt trigger that nearly every message has. */
  prompts: string[];
  /** A staging copy: the route refuses to touch a memory file, which is outside it. */
  staging: boolean;
  /** Lessons are switched on: their approval state was read and is whole, so the route also approves what Accept writes. */
  lessonsOn: boolean;
  askedBy: ReviewAskedBy | null;
  changesAsked: ReviewQueueItem["changesAsked"];
}
export interface LessonRecord { review: PendingReview; changedAt: string | null }
export interface UpdateRecord { update: ProjectUpdateSummary; project: string }
export interface ActivationRecord { group: PendingGroup; project: string | null }
export interface ProposalRecord {
  item: ProposalItem;
  /** shownDigest of the stored idea. */
  expected: string;
  /** Where "Open an issue" posts; null when it can't. */
  repo: string | null;
  /** A work install: what the leak scan finds can't be posted at all. */
  work: boolean;
  /** The suggested idea to merge into. */
  target: ReviewTarget | null;
  askedBy: ReviewAskedBy | null;
  changesAsked: ReviewQueueItem["changesAsked"];
}
export interface InboundRecord { source: string; sourceLabel: string; key: string; title: string; ask: string | null; url: string | null; activityAt: string | null; type?: string | null }
/** A report of an agent that waits. `title`: feedbackTitle; `expected`: feedbackDigest, all of it that is shown. */
export interface FeedbackRecord { report: FeedbackReport; title: string; expected: string }

interface Records {
  question: QuestionRecord; round: RoundRecord; candidate: CandidateRecord; lesson: LessonRecord; update: UpdateRecord;
  activation: ActivationRecord; proposal: ProposalRecord; inbound: InboundRecord; feedback: FeedbackRecord;
}
export type ReviewRecord = { [K in ReviewKind]: { kind: K; record: Records[K] } }[ReviewKind];

type ItemBase = Pick<ReviewQueueItem, "title" | "askedBy" | "project" | "waitingSince" | "state"> & {
  reach?: ReviewQueueItem["reach"];
  suggested?: ReviewQueueItem["suggested"];
  changesAsked?: ReviewQueueItem["changesAsked"];
  where?: ReviewQueueItem["where"];
  leftover?: boolean;
  page?: string;
  /** Why nothing can be chosen now: the effect of an item without actions. */
  blocked?: string;
  /** In place of the line that the main choice gives. */
  note?: string;
};
interface Adapter<R> {
  id: (r: R) => string;
  toItem: (r: R) => ItemBase;
  actions: (r: R) => ReviewAction[];
}

/** One line without control characters, and without the ones that can't be seen or that turn the text direction. */
export const clean = (s: string) => s.replace(/[\p{Cc}\s]+/gu, " ").replace(/(?!\p{Join_Control})\p{Cf}/gu, "").trim();
const line = (s: string, max = 300) => { const t = clean(s); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/** Another's text inside one of Dodd's sentences: its own quote marks can't end the quotation. */
const quote = (s: string, max = 200) => `"${line(s, max).replace(/\p{Quotation_Mark}/gu, "'")}"`;
/** Letters and digits only, for "reads the same". */
const fold = (s: string) => clean(s).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const iso = (v: string | null | undefined): string | null => { const ms = Date.parse(v ?? ""); return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
const post = (path: string, body: Record<string, unknown>): ReviewCall => ({ method: "POST", path, body });
const act = (id: string, label: string, effect: string, call: ReviewAction["call"], more: Partial<Pick<ReviewAction, "risk" | "primary" | "needs" | "optional" | "first" | "preview" | "onlyWith" | "target" | "forGood">> = {}): ReviewAction =>
  ({ id, label, effect, risk: null, primary: false, needs: [], call, ...more });
/** Decides nothing, so it is never the main choice and never the only one. `reader`: when an agent reads the note. */
const askChanges = (id: string, expected: string, reader: string): ReviewAction =>
  act("ask-changes", "Ask for changes", `Keeps your note with it for the next agent that ${reader}. It waits here as before.`, post("/api/review/ask-for-changes", { id, expected }), { needs: ["note"] });
/** The effect of a choice where its button isn't in sight: '"Accept" writes the lesson.' An effect that has a subject already stays as it is. */
const saying = (a: ReviewAction) => (/^(?!Agents\b|Its\b|This\b)[A-Z][a-z]+s\b/.test(a.effect) ? `${quote(a.label)} ${a.effect[0]!.toLowerCase()}${a.effect.slice(1)}` : a.effect);
/** Advice that isn't what the title asks for stands under the title as advice, so that the two don't contradict each other. To accept a lesson that
 *  exists by now is advice nobody can follow: the line says what Merge does. */
const advises = (s: { action: string; target?: string } | undefined, asked: string, target: ReviewTarget | null) => (s && s.action !== asked && Object.hasOwn(ADVICE, s.action)
  ? { note: `The monthly review advises: ${ADVICE[s.action]}${s.action === "merge" && target && target.id === s.target ? ` into ${quote(target.title)}` : ""}.` } : {});
const aim = (t: ReviewTarget | null) => (t ? { target: { ...t, title: line(t.title, 200) } } : {});
const far = (r: ReviewReach | null): ReviewReach | null => (r && (r.always || r.guard || r.prompts.length) ? { always: r.always, guard: r.guard, prompts: r.prompts.map((w) => line(w, 80)) } : null);
const read = (r: ReviewReach | null): ReviewNeed[] => (far(r) ? ["reviewed"] : []);
/** The advice stored with a candidate or an idea. `target` is the one of the Merge action, which is the suggested one when it exists. */
const advice = (s: { action: string; target?: string; note?: string } | undefined, target: ReviewTarget | null, edits: ReviewEdit[] = [], advised: ReviewReach | null = null) => (s ? {
  suggested: { action: s.action, reach: far(advised), needs: read(advised), edits: edits.length ? edits.map(({ label, value }) => ({ label, value: line(value, 200) })) : null, note: line(String(s.note ?? ""), 500) || null, target: s.action === "merge" && target?.id === s.target ? { id: target!.id, title: line(target!.title, 200) } : null },
} : {});
/** The advice in words, for an item without the button for it: two are never a button, and the others not on every item. */
export const ADVICE: Record<string, string> = {
  "tool-fix": "Fix it in code or config instead", keep: "Keep waiting", accept: "Accept", merge: "Merge", reject: "Reject", done: "Already done", issue: "Open an issue", task: "Make it a task", lesson: "Make it a lesson",
};
const WAITING = { word: "Waiting", role: "info" } as const;

const UNSAVED = "can't be saved until every task file can be read";
const LOST = { trash: "is kept for the task that asked, which is in the trash", unread: "is kept for the task that asked, which can't be read now", unsaved: UNSAVED } as const;
const goesTo = ({ question: q, askedBy, lost, jobsUnread }: QuestionRecord) => (q.asked_by.kind === "task" ? (askedBy.href ? "is written into the task" : lost ? LOST[lost] : "is kept in History, but the task that asked can't be found here") : q.asked_by.kind === "session" ? "waits for the session that asked"
  : askedBy.kind === "job" ? "goes to the job's next run"
  : jobsUnread ? "is kept, but not every job definition can be read, so the job that asked wasn't found" : "is kept, but no job of that name was found");
/** How many answers the line under a question names. */
const NAMED_ANSWERS = 3;
function answersOf(r: QuestionRecord): string {
  const { options, allow_other } = r.question, all = options.filter(isAnswer), named = all.slice(0, NAMED_ANSWERS).map((o) => quote(o, 60)), more = all.length - named.length;
  const ways = [...named, ...(more ? [`${more} more`] : []), ...(allow_other ? [named.length ? "your own words" : "Your own words"] : [])];
  if (!ways.length) return "No answer can be given here, so it can only be dismissed.";
  return `Answer: ${ways.length < 2 ? ways.join() : `${ways.slice(0, -1).join(", ")} or ${ways.at(-1)}`}. The answer ${goesTo(r)}.`;
}

const question: Adapter<QuestionRecord> = {
  id: (r) => r.question.id,
  toItem: (r) => ({
    title: line(r.question.question, 500), note: answersOf(r), askedBy: r.askedBy, project: r.project, waitingSince: iso(r.question.created),
    state: r.question.damaged ? { word: "Answer record damaged", role: "warn" } : WAITING,
  }),
  actions: (r) => {
    const { question: q, expected, shown, requestId } = r, to = goesTo(r);
    const answer = `/api/decisions/${q.id}/answer`, bound = { expected, shown, request_id: requestId };
    const taken = new Set([DISMISS, OTHER].map(fold));
    const options = q.options.flatMap((o, i) => {
      if (!isAnswer(o)) return []; // the reads name the question
      const text = line(o, 1000), key = fold(o), label = key && !taken.has(key) ? text : `Option ${i + 1}: ${quote(o, 1000)}`;
      taken.add(key);
      return [act(`answer-${i + 1}`, label, `Answers ${quote(o, 1000)}. The answer ${to}.`, post(answer, { choice: o, ...bound }))];
    });
    return [
      ...options,
      ...(q.allow_other ? [act("answer-other", OTHER, `Answers in your own words. The answer ${to}.`, post(answer, bound), { needs: ["text"] })] : []),
      act("withdraw", DISMISS, r.lost === "unsaved" ? `Closes the question without an answer. That, too, ${UNSAVED}.` : "Closes the question without an answer.", post(`/api/decisions/${q.id}/withdraw`, { reason: "dismissed in Review", ...bound })),
    ].map((a, i) => (i === 0 ? { ...a, primary: true } : a));
  },
};
const DISMISS = "Dismiss", OTHER = "Another answer";

/** Several questions of one agent, as one item. They are answered on a page of their own, so nothing is offered here. */
const round: Adapter<RoundRecord> = {
  id: (r) => r.round.id,
  toItem: ({ round: r, drafts, askedBy, project }) => {
    const { total, answered, ready } = countsOf(r.questions, drafts ?? {}), next = nextOpen(r, drafts ?? {});
    const waits = r.questions.some((q) => awaitsReply(q) && !isReady(q, draftOf(q, drafts ?? {})));
    const rest = [ready ? (waits ? `${ready} can be sent.` : "Everything is filled in. Look and send.") : null, waits ? "What you want to discuss waits for a reply." : null].filter(Boolean).join(" ");
    return {
      title: line(r.title, 500), askedBy, project, waitingSince: iso(r.created), page: `/review/round/${r.id}`,
      note: `${total} question${total === 1 ? "" : "s"}. ${next ? `The next open one: ${line(next.question)}` : rest}`,
      state: drafts ? { word: `${answered} of ${total} answered`, role: answered ? "active" : "info" } : { word: "Typed answers unreadable", role: "warn" },
    };
  },
  actions: () => [],
};
/** The route takes it as an answer: text, as short as an answer may be, without space around it. */
export const isAnswer = (o: unknown): o is string => typeof o === "string" && o.length > 0 && o.length <= 1000 && o.trim() === o;

const candidate: Adapter<CandidateRecord> = {
  id: (r) => r.item.cid,
  toItem: ({ item, held, exists, target, edits, advised, valid, always, guard, prompts, staging, askedBy, changesAsked }) => ({
    title: exists ? `Add ${quote(item.draft.title)} to a lesson you have?` : `Make ${quote(item.draft.title)} a lesson?`, ...(exists && item.suggestion?.action === "accept" ? {} : advises(item.suggestion, exists ? "merge" : "accept", target)), askedBy, project: null, changesAsked,
    waitingSince: iso(held ? item.reopenedAt ?? item.created : item.admittedAt ?? item.reopenedAt ?? item.created),
    reach: far({ always, guard, prompts }), ...advice(item.suggestion, target, edits, advised),
    blocked: "It would change a memory file outside this staging copy.",
    state: staging && item.source.kind === "memory" ? { word: "Not on a staging copy", role: "muted" } : item.supersededBy ? { word: "A newer draft exists", role: "warn" } : exists ? { word: "The lesson exists already", role: "info" }
      : !valid ? { word: "Draft isn't a valid lesson", role: "warn" } : held ? { word: "Over this week's limit", role: "muted" }
      : !Date.parse(item.expiresAt ?? "") ? { word: "Never expires", role: "muted" } : WAITING,
  }),
  actions: ({ item, expected, held, exists, target, edits, advised, valid, always, guard, prompts, staging, lessonsOn }) => {
    const call = (action: string) => post("/api/lessons/candidates", { cid: item.cid, action, expected });
    const first = held ? { first: call("admit") } : {};
    // Accept and Merge turn a memory file of the coding agent, which is outside the workspace, into a pointer.
    const memory = item.source.kind === "memory", outside = staging && memory, risk = memory ? "outside" as const : null;
    const pointer = memory ? [PROMISED.memory] : [];
    // Without a trigger no session gets it, approved or not.
    const starts = item.draft.triggers, silent = !always && !starts?.tools?.length && !starts?.prompt?.length;
    const writes = (reach: ReviewReach, wording: string[], bare = silent) => [
      bare && !reach.always ? "Writes the lesson. It has no trigger, so no session gets it until you add one to its file." : lessonsOn ? PROMISED.approval : "Writes the lesson. Agents get it only once you approve it in Review.",
      ...(reach.always ? ["It goes to every session."] : []), ...(reach.guard ? [reach.guard === "deny" ? "It refuses matching tool calls." : "It asks you before matching tool calls."] : []),
      ...(reach.prompts.length ? [`Its trigger ${quote(reach.prompts[0]!, 80)} fits nearly every message.`] : []),
      ...pointer, ...wording,
    ].join(" ");
    const taken = edits.filter((e) => e.send), kept = edits.filter((e) => !e.send).map((e) => e.label);
    const suggested = [`It takes the suggested wording: ${taken.map((e) => e.label).join(", ")}.`, ...(kept.length ? [`${kept.join(" and ")} can't be taken here and ${kept.length === 1 ? "stays" : "stay"} as in the draft.`] : [])];
    const choices = [
      ...(valid && !exists && !outside ? [
        act("accept", "Accept", writes({ always, guard, prompts }, edits.length ? ["It writes the original wording, not the suggested one."] : []), call("accept"), { risk, needs: read({ always, guard, prompts }), ...first }),
        ...(advised && taken.length ? [act("accept-suggested", "Accept as suggested", writes(advised, suggested, silent && !taken.some((e) => e.label === "Triggers")), post("/api/lessons/candidates", { cid: item.cid, action: "accept", expected, edits: Object.assign({}, ...taken.map((e) => e.send)) }), { risk, needs: read(advised), ...first })] : []),
      ] : []),
      ...(outside ? [] : [act("merge", "Merge", [target ? `Adds the source to the lesson ${quote(target.title)}, without a new lesson.` : "Adds the source to a lesson you have, without a new lesson.", ...pointer].join(" "), call("merge"), { risk, needs: ["target"], ...aim(target), ...first })]),
      // Rejecting a held one would have to admit it first, which uses up a place of this week.
      ...(held ? [] : [act("reject", "Reject", "Keeps it as rejected, so it isn't offered again.", call("reject"), { optional: ["reason"] })]),
    ].map((a, i) => (i === 0 ? { ...a, primary: true } : a));
    return choices.length ? [...choices, askChanges(`candidate:${item.cid}`, expected, "reviews the lesson candidates")] : [];
  },
};

const lesson: Adapter<LessonRecord> = {
  id: (r) => r.review.id,
  toItem: ({ review: p, changedAt }) => {
    const title = quote(p.title || p.id);
    // More reach (every session, or a guard that asks) is more than a change of words.
    const stronger = p.kind === "change" && ((p.current?.always && !p.approved?.always) || (!!p.current?.guard && !p.approved?.guard));
    const ask = { new: `Give agents the lesson ${title}?`, change: `${stronger ? "Escalate" : "Change"} the lesson ${title}?`, removal: `Remove the lesson ${title}?`, damaged: `Approve the lesson ${title} again?`, "too-large": `Approve the lesson ${title}?` };
    return {
      title: ask[p.kind], askedBy: null, project: null, waitingSince: iso(changedAt),
      state: p.errors.length ? { word: "The lesson file isn't valid", role: "warn" } : { word: LESSON_WORD[p.kind].word, role: LESSON_WORD[p.kind].role },
      blocked: p.kind === "too-large" ? "It is too large to approve: shorten the lesson file first." : "It can't be approved until its file is fixed.",
    };
  },
  actions: ({ review: p }) => p.errors.length || p.kind === "too-large" ? [] : [
    act("approve", p.current ? "Approve" : "Approve removal", p.current ? "Agents get the lesson as it is shown here from now on." : "Agents no longer get this lesson.",
      post(`/api/lessons/${p.id}`, { action: "approve", expectedCurrentDigest: p.currentDigest, expectedApprovedDigest: p.approvedDigest, confirmed: true }), { primary: true, needs: ["reviewed"] }),
  ],
};

const update: Adapter<UpdateRecord> = {
  id: ({ update: u }) => `${u.project}/${u.id}`,
  toItem: ({ update: u, project }) => {
    const origin = u.review?.origin, begun = declineBegun(u), why = whyNotApplied(u), never = u.status === "interrupted" && !begun ? null : lost(u);
    return {
      title: never ? `${never}: ${quote(u.reason)}, for the knowledge of ${project}` : `Apply ${quote(u.reason)} to the knowledge of ${project}?`, project, waitingSince: iso(u.createdAt), changesAsked: u.changesAsked ?? null,
      leftover: Boolean(never) && u.declinable?.file !== "beyond", // an entry in project-context.yaml brings that one back: it waits for the owner, and "Decline all" leaves it out
      state: u.declinable ? { word: OUT_OF_REACH[u.declinable.file].word, role: "warn" } : begun ? { word: "Interrupted, and the file changed since", role: "danger" }
        : u.status === "interrupted" ? { word: "Interrupted while it was written", role: "danger" } : u.status === "conflict" || u.review?.changedElsewhere ? { word: "A file changed since", role: "warn" }
        : why ? { word: "Too long to show here", role: "warn" } : WAITING,
      ...(never ? { note: `${begun ? "Applying it was interrupted, so part of it may be written. " : ""}${why} "Decline" closes it for good.` } : {}),
      askedBy: origin ? appAsked(origin) : null,
      blocked: why ?? undefined,
    };
  },
  actions: ({ update: u }) => {
    const r = u.review, body = { project: u.project, proposalId: u.id }, route = "/api/knowledge-updates", shown = r?.digest ?? u.declinable?.digest;
    if (!shown) return [];
    if (u.status === "interrupted" && r?.set) {
      return [
        act("reconcile", "Reconcile", "Checks which files were written. It is done when all of them were, and waits here again when none was.", post(route, { action: "reconcile", ...body }), { primary: true }),
        // The way out when Reconcile can't settle it. It is an update like any other, so nothing is written before the owner applies it.
        ...(r.unsettled ? [act("propose-restore", "Propose restore", "Proposes an update that puts the old texts back. It then waits here, too, and once it is applied, Reconcile brings this one back as it was proposed.", post(route, { action: "propose-related-restore", ...body, expectedDigest: r.unsettled }), { needs: ["reason"] })] : []),
      ];
    }
    const why = whyNotApplied(u), files = u.paths.length, begun = declineBegun(u);
    return [
      ...(why ? [] : [act("apply", "Apply", `Writes ${files === 1 ? "the file" : `the ${files} files`} as shown.${alsoFor(r!.sharedWith, files)}`, post(route, { action: "apply", ...body, reviewedDigest: shown, confirmed: true }), { primary: true, needs: ["reviewed"] })]),
      // An interrupted one is declined only when Apply can't finish it any more.
      ...(u.status === "interrupted" && !begun ? [] : [act("decline", "Decline", begun ? `Applying it was interrupted, so part of it may be written. ${why} Closes it for good: the file stays as it is now.`
        : `${why ? `${why} ` : ""}Closes it for good without applying it${files === 1 ? "" : `, all ${files} files together`}: nothing in the project's knowledge changes.`,
        post(route, { action: "decline", project: u.project, id: u.id, expected: shown }), { optional: ["reason"] })]),
      // An agent can't read the update itself once a file of it is gone.
      ...(u.status === "interrupted" || !r ? [] : [askChanges(`update:${u.project}/${u.id}`, shown, "reads this project's updates")]),
    ];
  },
};
/** Said before Apply: whose knowledge changes with it. The panel names all of them ("Shared with"). */
function alsoFor(keys: string[] | undefined, files: number): string {
  if (!keys?.length) return "";
  const names = keys.length > 4 ? [...keys.slice(0, 3), `${keys.length - 3} more projects`] : keys;
  return ` This also changes the knowledge of ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}, which share${keys.length === 1 ? "s" : ""} ${files === 1 ? "it" : "at least one of them"}.`;
}
/** A file of an update, or its whole project, can't be used from here: what the item's state and its Decline say. */
const OUT_OF_REACH: Record<NonNullable<ProjectUpdateSummary["declinable"]>["file"], { word: string; why: string }> = {
  project: { word: "Its project is gone", why: "Its project was renamed or removed, so it can't be applied." },
  gone: { word: "A file isn't available", why: "A file it changes isn't available any more, so it can't be applied." },
  large: { word: "A file is too large", why: "A file it changes is larger than 1 MB now, so it can't be applied." },
  beyond: { word: "A file isn't found here", why: "The workspace has more files than one search looks through, and a file it changes lies beyond them, so it can't be applied. To apply it, list that file in project-context.yaml." },
  other: { word: "A file can't be changed here", why: "A file it changes can't be read or changed here now, so it can't be applied." },
};
/** Applying its one file was interrupted, and Apply can't finish it any more: the file is neither the old nor the new one. */
const declineBegun = (u: ProjectUpdateSummary) => !!u.declinable?.begun || (u.status === "interrupted" && !!u.review?.changedElsewhere && !u.review.set);
/** Why an update that waits can't be applied now, or null when it can. */
function whyNotApplied(u: ProjectUpdateSummary): string | null {
  if (!u.review) return OUT_OF_REACH[u.declinable?.file ?? "gone"].why;
  if (u.status === "conflict" || u.review.changedElsewhere) return "A file changed since this was proposed, so it can't be applied. Ask for a new proposal.";
  return u.review.complete ? null : "A change in it is longer than Review shows, so it can't be approved here.";
}
/** The same in the first words of what it asks, or null when it can be applied. A file that is there, but can't be read or shown in full here, may still be. */
function lost(u: ProjectUpdateSummary): string | null {
  if (whyNotApplied(u) === null) return null;
  const past = u.review ? u.status === "conflict" || u.review.changedElsewhere : ["gone", "project"].includes(u.declinable?.file ?? "gone");
  return past ? "Can't be applied any more" : "Can't be applied here";
}
/** Waits for the owner: open, or undecided with a file that can't be used here, which can still be declined. */
export const updateWaits = (u: ProjectUpdateSummary) => isOpen(u) || !!u.declinable;

const activation: Adapter<ActivationRecord> = {
  // A group can wait twice: its files changed, and a restore of it was requested.
  id: ({ group: g }) => (g.state === "restore" ? `${g.group}|restore` : g.group),
  toItem: ({ group: g, project }) => {
    const name = `${KIND_WORD[g.kind].toLowerCase()} ${groupName(g.group)}`;
    const ask = { new: `Start using the ${name}?`, change: `Use the changed ${name}?`, removal: `Stop using the ${name}?`, restore: `Return the ${name} to revision ${g.restore?.toRevision}?`, damaged: `Approve the ${name} again?`, invalid: `Approve the ${name}?` };
    return {
      // Only a restore request has a date: nothing records when a group's files changed.
      title: ask[g.state], askedBy: null, project, waitingSince: iso(g.restore?.requestedAt),
      state: { word: STATE_WORD[g.state].word, role: STATE_WORD[g.state].role },
      blocked: `It can't be approved: ${approvalOf(g).blocked ?? "there is no approved revision to replace."}`,
    };
  },
  actions: ({ group: g }) => {
    const a = approvalOf(g);
    if (a.blocked || (g.state === "restore" && !g.approved)) return [];
    // approveRestore compares the recorded revision, a removal included; approve compares what is in effect.
    const body = g.state === "restore" ? { ...a.body, expectedApprovedDigest: g.approved!.digest } : a.body;
    return [act(a.action, a.label, a.effect, post("/api/activation", body), { primary: true, needs: ["reviewed"] })];
  },
};

const proposal: Adapter<ProposalRecord> = {
  id: (r) => r.item.cid,
  toItem: ({ item, target, askedBy, changesAsked }) => ({
    title: `Build ${quote(item.draft.title)}?`, ...advises(item.suggestion, "task", target), askedBy, changesAsked, project: null, waitingSince: iso(item.created), ...advice(item.suggestion, target),
    state: item.supersededBy ? { word: "A newer draft exists", role: "warn" } : WAITING,
  }),
  actions: ({ item, expected, repo, work, target }) => {
    const { cid, suggestion: s } = item;
    const call = (action: string, more: Record<string, unknown> = {}) => post("/api/proposals", { cid, action, expected, ...more });
    const list = [
      act("task", "Make it a task", "Creates a task with the idea and its sources.", call("task")),
      // The preview answers with the exact text and what the leak scan found; the second press posts that text.
      ...(repo ? [act("issue", "Open an issue", `Posts the idea as an issue in ${repo}.`, call("issue"), { risk: "public", needs: ["confirm"], preview: call("preview") })] : []),
      ...(repo && !work ? [act("issue-anyway", "Post anyway", `Posts the issue in ${repo}, with what the leak scan found in its text.`, call("issue", { force: true }), { risk: "public", needs: ["confirm"], preview: call("preview"), onlyWith: "findings" })] : []),
      act("lesson", "Make it a lesson", "Moves it to the lesson candidates, where you decide on it.", call("lesson")),
      act("merge", "Merge", target ? `Adds it to the idea ${quote(target.title)}; the mentions count for that one.` : "Adds it to another idea; the mentions count for that one.", call("merge"), { needs: ["target"], ...aim(target) }),
      act("done", "Already done", "Closes it as built; your note says where.", call("done"), { needs: ["note"] }),
      act("reject", "Reject", "Keeps it as rejected, so it isn't offered again.", call("reject"), { needs: ["reason"] }),
      askChanges(`proposal:${cid}`, expected, "reviews the ideas"),
    ];
    const main = list.find((a) => a.id === s?.action) ?? list[0];
    return list.map((a) => (a === main ? { ...a, primary: true } : a));
  },
};

/** A key that names its place in words: a repository with a number, or a ticket. Another one is a number of its source and says nothing. */
const placeOf = (key: string) => (/^(?:[\w.-]+\/[\w.-]+#\d+|[A-Z][A-Z0-9]+-\d+)$/.test(key) ? key : null);

const inbound: Adapter<InboundRecord> = {
  id: (r) => `${r.source}/${r.key}`,
  toItem: (r) => ({
    title: line(r.title || r.key), where: placeOf(r.key), project: null, waitingSince: iso(r.activityAt), state: { word: line(r.ask || "Decision requested", 80), role: "info" },
    askedBy: { kind: "source", ref: r.source, label: r.sourceLabel, href: `/inbound?${new URLSearchParams({ tab: r.source })}` },
  }),
  actions: (r) => {
    const open = r.url && /^https?:\/\//i.test(r.url) ? [act("open", "Open", `Opens it in ${r.sourceLabel}, where you decide.`, { href: r.url }, { primary: true })] : [];
    return [...open, act("archive", "Archive", "Takes it off this list until something new happens there.", post("/api/inbound/archive", { source: r.source, key: r.key, archived: true, activityAt: r.activityAt }), { primary: !open.length })];
  },
};

/** The project view that proposed a knowledge update. */
export const appAsked = (origin: string): ReviewAskedBy => ({ kind: "source", ref: origin, label: `The app ${origin.slice(origin.indexOf("/") + 1)}`, href: null });

/** The agent that wrote a feedback report. Who it is and where it ran are its own words, so the name stands in quotation marks. */
export function reporterOf(by: { label: string | null; session: string | null }): ReviewAskedBy {
  const [, tool, session] = /^(claude|codex|antigravity):([\w-]+)$/.exec(by.session ?? "") ?? [];
  return {
    kind: "agent", ref: by.label ?? "agent", label: by.label ? `Agent ${quote(by.label, 80)}` : "An agent",
    href: session ? `/sessions?${new URLSearchParams({ session: `${tool === "claude" ? "claude-code" : tool}:${session}` })}` : null,
  };
}

const feedback: Adapter<FeedbackRecord> = {
  id: (r) => r.report.id,
  toItem: ({ report: { at, by }, title }) => {
    return {
      title: line(title) || "A report without a title", project: null, waitingSince: iso(at), state: WAITING,
      askedBy: reporterOf(by),
    };
  },
  actions: ({ report: { id }, expected }) => [
    act("keep", "Keep", "Keeps the report in this workspace. Nothing is sent.", post(`/api/feedback/${id}`, { action: "keep", expected }), { primary: true }),
    act("reject", "Reject", "Deletes the report for good. Only the time is kept, and that a report was rejected.", post(`/api/feedback/${id}`, { action: "reject", expected }), { needs: ["confirm"], forGood: true }),
  ],
};

/** One per kind. */
export const ADAPTERS: { [K in ReviewKind]: Adapter<Records[K]> } = {
  question, round, candidate, lesson, update, activation, proposal, inbound, feedback,
};
export const REVIEW_KINDS = Object.keys(ADAPTERS) as ReviewKind[];
const REJECT_TOGETHER: ReviewKind[] = ["candidate", "proposal"];

const ASK_ROUTE: [RegExp, null] = [/^\/api\/review\/ask-for-changes$/, null];
/** Every call an action may send: the route, and the `action` its body names (null: the route has none). */
export const CALLS: Record<ReviewKind, [RegExp, string[] | null][]> = {
  question: [[/^\/api\/decisions\/Q-[0-9a-z]+\/(answer|withdraw)$/, null]],
  round: [],
  candidate: [[/^\/api\/lessons\/candidates$/, ["accept", "merge", "reject", "admit"]], ASK_ROUTE],
  lesson: [[/^\/api\/lessons\/[a-z0-9-]+$/, ["approve"]], [/^\/api\/lessons$/, ["approve-current"]]],
  update: [[/^\/api\/knowledge-updates$/, ["apply", "reconcile", "decline", "propose-related-restore"]], ASK_ROUTE],
  activation: [[/^\/api\/activation$/, ["approve", "approve-restore", "approve-current"]]],
  proposal: [[/^\/api\/proposals$/, ["preview", "task", "issue", "lesson", "merge", "done", "reject"]], ASK_ROUTE],
  inbound: [[/^\/api\/inbound\/archive$/, null]],
  feedback: [[/^\/api\/feedback\/F-[0-9a-f]{12}$/, ["keep", "reject"]]],
};
export function isKnownAction(kind: ReviewKind, a: ReviewAction): boolean {
  const known = (c: ReviewCall) => c.method === "POST" && CALLS[kind].some(([path, names]) => path.test(c.path) && (names === null || names.includes(String(c.body.action))));
  if ([a.first, a.preview].some((c) => c && !known(c))) return false;
  return "href" in a.call ? /^https?:\/\//i.test(a.call.href) : known(a.call);
}

/** The item of one record. Throws on a damaged one, and on a call that isn't in CALLS. */
export function reviewItem({ kind, record }: ReviewRecord): ReviewQueueItem {
  const adapter = ADAPTERS[kind] as Adapter<unknown>;
  const { blocked, reach = null, suggested = null, changesAsked = null, where = null, leftover = false, page = null, note, title, askedBy, ...base } = adapter.toItem(record);
  const actions = adapter.actions(record), main = actions.find((a) => a.primary) ?? actions[0];
  if (!actions.every((a) => isKnownAction(kind, a))) throw new Error(`unknown action for ${kind}`);
  return {
    id: `${kind}:${adapter.id(record)}`, kind, title: clean(title), askedBy: askedBy && { ...askedBy, ref: line(askedBy.ref, 200), label: line(askedBy.label, 200) }, where, ...base, risk: main?.risk ?? null, reach,
    suggested: suggested && Object.hasOwn(ADVICE, suggested.action) ? suggested : null,
    effect: main?.effect ?? (page ? "Opens the questions. Nothing is sent before you say so." : blocked) ?? "Nothing can be chosen now.",
    note: main ? note ?? saying(main) : page ? note ?? "" : blocked ?? "Nothing can be chosen now.",
    page, decidable: actions.length > 0 || page !== null, leftover, rejectTogether: REJECT_TOGETHER.includes(kind) && actions.some((a) => a.id === "reject"), changesAsked, actions,
  };
}

/** The kind and the store's own id in an item id (?item=), or null. An id may hold ":" and "/" itself. */
export function parseReviewId(id: string): { kind: ReviewKind; ref: string } | null {
  const at = id.indexOf(":"), kind = id.slice(0, at) as ReviewKind, ref = id.slice(at + 1);
  return at > 0 && ref && REVIEW_KINDS.includes(kind) ? { kind, ref } : null;
}

/** An item id as it is written now. Until 0.65.0 an update was "<project>:<id>", an Inbound item "<source>:<key>", and an activation had its state behind it;
 *  links in old messages still say so. Neither form can pass for the other: a project, a source and a group's name hold no ":". */
export function currentReviewId(id: string): string {
  const { kind, ref } = parseReviewId(id) ?? {};
  if (kind === "update" || kind === "inbound") return `${kind}:${ref!.replace(/^([^:/]+):/, "$1/")}`;
  const [, group, state] = (kind === "activation" && /^([^:|]+:[^:|]+)[:|](new|change|removal|invalid|damaged|restore)$/.exec(ref!)) || [];
  return group ? `activation:${group}${state === "restore" ? "|restore" : ""}` : id;
}

/** What a kind is called on its Tag and in the filter, and all of its items together. */
export const KIND_NAMES: Record<ReviewKind, readonly [one: string, many: string]> = {
  question: ["Question", "Questions"], round: ["Questions", "Rounds of questions"], candidate: ["Lesson candidate", "Lesson candidates"], lesson: ["Lesson change", "Lesson changes"], update: ["Knowledge update", "Knowledge updates"],
  activation: ["Activation", "Activation"], proposal: ["Idea", "Ideas"], inbound: ["Inbound", "Inbound"], feedback: ["Feedback", "Feedback"],
};
/** The kinds as the choices of a filter. One question and a round of them are both questions to whoever looks for them, so one choice finds both. */
export const KIND_CHOICES: readonly { value: ReviewKind; label: string }[] = REVIEW_KINDS.filter((kind) => kind !== "round").map((value) => ({ value, label: KIND_NAMES[value][value === "question" ? 1 : 0] }));
/** The choices that find an item of this kind. A round answers to its own name too: a link may still say `?kind=round`. */
export const choicesOf = (kind: WaitingKind): readonly WaitingKind[] => (kind === "round" ? ["question", "round"] : [kind]);
/** What stands before the name of whoever it comes from. */
/** The text of a question is what the agent wrote beside it, not what is asked: that is the title. */
export const textTitle = (kind: ReviewKind, asked: string) => (kind === "question" ? "Context from the agent" : asked);
export const askedWord = (kind: ReviewKind) => (kind === "feedback" ? "Reported by" : "Asked by");
/** These are decided only after their text was read, and their bars are the tallest: with their fields they cover nearly half of a phone. */
export const READ_FIRST: ReadonlySet<ReviewKind> = new Set(["candidate", "update"]);
const KIND_NOUN: Record<ReviewKind, string> = { question: "question", round: "round of questions", candidate: "lesson candidate", lesson: "lesson change", update: "knowledge update", activation: "activation", proposal: "idea", inbound: "inbound request", feedback: "feedback report" };

/** What the count over the list says in place of the list's own, which is of what waits. Filters find also what is only for information, so
 *  with one it is of all the rows. With nothing that waits and a kind that can't be read no number is known, as in the menu. */
export const countOver = ({ narrowed, found, rows, waiting, atLeast }: { narrowed: boolean; found: number; rows: number; waiting: number; atLeast: boolean }): { atLeast: boolean; shown?: number | null; total?: number | null } =>
  ({ atLeast, ...(atLeast && !(narrowed ? rows : waiting) ? { shown: null, total: null } : narrowed ? { shown: found, total: rows } : {}) });

/** The items that are counted: they can be decided, and are more than what is left to close. */
export const isCounted = (item: Pick<ReviewQueueItem, "decidable" | "leftover">) => item.decidable && !item.leftover;
/** Beside the kinds of items: the owner's action of a roadmap. */
export type WaitingKind = ReviewKind | "owner";
/** What waits for the owner. The one answer behind every number of it: the menu, the tab, the list, a project's page, GET /api/counts. */
export const waitingOf = ({ items, ownerActions }: Pick<ReviewQueue, "items" | "ownerActions">): { kind: WaitingKind; project: string | null; opened: string | null }[] => [
  ...items.filter(isCounted).map((i) => ({ kind: i.kind, project: i.project, opened: i.waitingSince })),
  ...ownerActions.map((a) => ({ kind: "owner" as const, project: a.project, opened: null })), // no roadmap says since when
];

/** The groups of the list. `waiting` can be decided now, and `owner` is to be done elsewhere: these are what waitingOf() counts. `leftover` can only be
 *  closed, for `later` nothing can be chosen yet, and `held` came over the weekly limit. */
export type ReviewGroup = "waiting" | "owner" | "leftover" | "later" | "held";
export const COUNTED: readonly ReviewGroup[] = ["waiting", "owner"];

export function buildReviewQueue(input: { records: ReviewRecord[]; ownerActions?: ReviewOwnerAction[]; notices?: ReviewNotice[]; unread?: ReviewUnread[] }): ReviewQueue {
  const items: ReviewQueueItem[] = [], held: ReviewQueueItem[] = [], unread = [...(input.unread ?? [])];
  const damaged = new Map<ReviewKind, number>();
  for (const r of input.records) {
    if (r.kind === "update" && !updateWaits(r.record.update)) continue; // decided, or unavailable: readReviewInput names the undecided ones of those
    try {
      (r.kind === "candidate" && r.record.held ? held : items).push(reviewItem(r));
    } catch {
      damaged.set(r.kind, (damaged.get(r.kind) ?? 0) + 1); // one damaged record must not hide the others
    }
  }
  for (const [source, n] of damaged) unread.push({ source, reason: `${n} ${KIND_NOUN[source]}${n === 1 ? "" : "s"} can't be read.` });
  const since = (i: ReviewQueueItem) => (i.waitingSince ? Date.parse(i.waitingSince) : Number.MAX_SAFE_INTEGER);
  items.sort((a, b) => since(a) - since(b) || a.id.localeCompare(b.id));
  const ownerActions = input.ownerActions ?? [];
  return { items, held, ownerActions, notices: input.notices ?? [], count: waitingOf({ items, ownerActions }).length, partial: unread.some((u) => u.source !== "project"), unread };
}

/** What the owner still has to do in the roadmaps that count, the most recently changed roadmap first. Two that name the
 *  same task with the same title give one entry, under the more recent one. `load` gives a roadmap's resolved copy,
 *  `taskOf` the task behind the id or key a roadmap names (the Tasks page opens an id only) with its project, or null. */
export function roadmapOwnerActions(roadmaps: RoadmapSummary[], load: (slug: string) => Pick<ResolvedRoadmap, "waitingOnOwner"> | null, taskOf: (ref: string) => { id: string; project: string | null } | null): { ownerActions: ReviewOwnerAction[]; unread: ReviewUnread[] } {
  const ownerActions: ReviewOwnerAction[] = [], unread: ReviewUnread[] = [], seen = new Set<string>();
  for (const r of roadmaps.filter(countsAsWaiting).sort((a, b) => b.mtime - a.mtime)) {
    let full: ReturnType<typeof load> = null;
    try {
      full = r.waiting.actions ? load(r.slug) : null;
    } catch { /* named below */ }
    // Without its project an action of it is missing in a project's number.
    if (r.error || r.streamErrors?.length || (r.waiting.actions && (!full || r.projectUnread))) unread.push({ source: "roadmap", reason: `The roadmap ${r.slug} can't be read in full.` });
    for (const [place, w] of (full?.waitingOnOwner ?? []).entries()) {
      const task = w.task ? taskOf(w.task) : null, id = task?.id, key = w.task && `${id ?? w.task}\n${w.title}`;
      if (w.kind !== "action" || (key && seen.has(key))) continue;
      if (key) seen.add(key);
      ownerActions.push({
        id: `owner:${r.slug}:${place}`, title: clean(w.title), why: w.why ? clean(w.why) : null, project: task?.project ?? r.project ?? null, roadmap: { slug: r.slug, title: clean(r.title), href: `/roadmaps/${encodeURIComponent(r.slug)}${w.streamId ? `#${streamAnchor(w.streamId)}` : ""}` },
        // A task the roadmap names and nobody has: the action stays, without a link that leads nowhere.
        task: id && w.taskTitle ? { key: w.taskKey ?? id, title: clean(w.taskTitle), href: `/tasks?${new URLSearchParams({ task: id })}` } : null,
      });
    }
  }
  return { ownerActions, unread };
}

/** What the owner gave for an action's `needs`: `target` is what they chose (a suggestion alone is no choice), `preview`
 *  the `expectedText` of the preview they read. */
export type ReviewInputs = { reviewed?: boolean; confirm?: boolean; reason?: string; note?: string; target?: Pick<ReviewTarget, "id" | "expected">; text?: string; preview?: string };
const FIELD: Partial<Record<ReviewNeed, string>> = { reason: "note", note: "note", text: "choice" };
/** The routes that name the reason themselves. */
const REASON_FIELD = ["decline", "propose-related-restore"];

/** The body to send: the action's own with the owner's input in the field the route reads. Throws while something is missing. */
export function reviewRequest(action: ReviewAction, inputs: ReviewInputs = {}): ReviewCall {
  if ("href" in action.call) throw new Error("this action opens a page");
  const body = { ...action.call.body };
  const optional = (action.optional ?? []).filter((need) => typeof inputs[need] === "string" && String(inputs[need]).trim());
  for (const need of [...action.needs, ...optional]) {
    if (need === "target") {
      if (!inputs.target?.id || !inputs.target.expected) throw new Error("missing: target");
      Object.assign(body, { into: inputs.target.id, expectedInto: inputs.target.expected });
      continue;
    }
    const field = need === "reason" && REASON_FIELD.includes(String(body.action)) ? "reason" : FIELD[need], given = inputs[need];
    if (field === undefined) { if (given !== true) throw new Error(`missing: ${need}`); continue; }
    const text = typeof given === "string" ? given.trim() : "";
    if (!text) throw new Error(`missing: ${need}`);
    body[field] = text;
  }
  if (action.preview) {
    if (!inputs.preview) throw new Error("missing: preview");
    body.expectedText = inputs.preview;
  }
  return { ...action.call, body };
}
