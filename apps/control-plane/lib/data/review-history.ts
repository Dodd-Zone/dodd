import "server-only";

// The reads behind the Review page's history (lib/review-history.ts has what a row says). This file only
// reads: no function that decides or writes is imported, and the history's self-test pins that
// (scripts/review-history.selftest.ts). A store that can't be read is named in `unread` by a fixed
// sentence, and the others are still listed.
//
// The stores are read again only after a file of one of them changed (their dates, no timer), so "Show
// more" costs a few stat calls. The applied knowledge updates are kept apart from the rest: listing them
// takes most of a read, and the dashboard waits for it, while tasks, questions and lessons change every
// few minutes. A damaged record is kept as such until its file changes; a store that fails as a whole is
// read again each time. Inbound isn't kept here: it is the feed's own rows, which the feed caches itself,
// and what the archive recorded of the rows their source no longer sends.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { listReceipts, readActivation, readObject, stateFile } from "@dodd/activation";
import { parseInboundItemId } from "@dodd/core-lib/inbound-contract";
import { readOutcome, storeFolder } from "@dodd/core-lib/outcomes";
import { activationsFile, entryProblem, readActivationState, readProposals, readQueue, shownDigest } from "@dodd/lessons";
import { createProjectContextService } from "@dodd/project-context";
import { projectResolver, readDecisions, taskResolver, type Decision, type Task } from "@dodd/tasks";
import { feedbackTitle, getFeedback, readFeedback } from "@dodd/tasks/feedback";
import { stateOf, type Round, type RoundQuestion } from "@dodd/tasks/round-model";
import { getRound, readRounds, RoundError, roundFile } from "@dodd/tasks/rounds";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { buildInboundFeed } from "@/lib/data/inbound";
import { asArchivedDecision } from "@/lib/data/inbound-archive";
import { candidateAsked, commandLines, ideaAsked } from "@/lib/data/review-asked";
import { askerOf, jobNames, sourceOf, taskOf } from "@/lib/data/review-queue";
import { taskStore, workspaceTimeZone } from "@/lib/data/tasks";
import { feedbackView, type Fact, type Text } from "@/lib/feedback-view";
import { createReviewCache, type ReviewStamp } from "@/lib/review-index";
import { ADVICE, appAsked, reporterOf, type ReviewAskedBy, type ReviewKind } from "@/lib/review-queue";
import { readUpdate, restoreRefusal } from "@/lib/review-reader";
import { restoreOffer } from "@/lib/review-state";
import { visible } from "@/lib/unseen";
import { dateInZone } from "@/lib/zone-time";
import { activationRow, buildReviewHistory, candidateRow, CURRENT_SET, currentSetRow, declinedRow, document, feedbackRow, inboundRow, keyed, lessonRow, linkedRow, outcomeRow, proposalRow, questionRow, roundRow, updateRow, type AppliedUpdate, type ReviewHistory, type ReviewHistoryFile, type ReviewHistoryItem, type ReviewRestore, type ReviewHistoryQuery, type ReviewHistoryRow, type ReviewHistoryUnread } from "@/lib/review-history";

const INBOUND_WAIT_MS = 8_000;
/** Accept writes the lesson and approves it in one request; an approval later than this was its own click. */
const SAME_CLICK_MS = 10_000;

const UPDATES = path.join(STATE_ROOT, "knowledge-updates");
const DECISIONS = path.join(STATE_ROOT, "decisions");
const LESSON_QUEUE = path.join(STATE_ROOT, "lessons", "queue.json");
const PROPOSAL_QUEUE = path.join(STATE_ROOT, "proposals", "queue.json");
const FEEDBACK = path.join(STATE_ROOT, "feedback");
const ARCHIVE = path.join(STATE_ROOT, "inbound", "archive.json");
const OUTCOME_KIND = { decision: "question", knowledge: "update", lesson: "candidate" } as const;
const TASKS = path.join(CONTENT_ROOT, "tasks");
const PROJECTS = path.join(CONTENT_ROOT, "projects");

interface Stored {
  rows: ReviewHistoryRow[];
  unread: ReviewHistoryUnread[];
  /** A store failed as a whole, so nothing says when to read it again: it is read on the next load. */
  failed: boolean;
  /** Files the value also depends on: the sources "can it be restored" was read from, and each damaged
   *  record (one repaired in place leaves its folder's date as it was). */
  watch: string[];
  /** An item without a row of its own, and the id of the row that holds its approval: the first approval of the whole set, or the
   *  candidate that a lesson was accepted from. */
  within: Map<string, string>;
  /** The questions that a job asked, by the id of their row. */
  byJob: Map<string, Decision>;
}

/** One page of everything decided. */
export async function loadReviewHistory(query: ReviewHistoryQuery = {}): Promise<ReviewHistory> {
  const { rows, unread } = await everything();
  return buildReviewHistory(rows, unread, query);
}

/** One decided item by its address, however far back: the decision made at `decidedAt`, or the latest
 *  with that id. Null when nothing decided has that id; where that can't be known, it throws with the reason. */
export async function loadReviewHistoryItem(id: string, decidedAt?: string | null): Promise<ReviewHistoryItem | null> {
  // Only an Inbound item waits for the Inbound feed.
  const { rows, unread } = String(id).startsWith("inbound:") ? await everything() : { rows: stored().flatMap((s) => s.rows), unread: stored().flatMap((s) => s.unread) };
  const row = buildReviewHistory(rows.filter((r) => r.id === id && (decidedAt === undefined || r.decidedAt === decidedAt)), [], { limit: 1 }).rows[0];
  if (!row) {
    // A reason that names another question or report says nothing about this one.
    const reasons = unread.filter((u) => String(id).startsWith(`${u.source}:`) && !(/\b[QRF]-\w/.test(u.reason) && !u.reason.includes(id.slice(id.indexOf(":") + 1)))).map((u) => u.reason);
    if (reasons.length) throw new Error(reasons.join(" "));
    return null;
  }
  const ref = row.id.slice(row.id.indexOf(":") + 1);
  const item: ReviewHistoryItem = { row, summary: null, facts: [], texts: [], restore: null, sent: null, files: null, gone: null, askedBy: null, revision: [] };
  try {
    const { facts = [], texts = [], askedBy = null, revision = [], ...panel } = PANEL[row.kind]?.(ref, row) ?? {};
    return {
      ...item, ...panel,
      askedBy: askedBy && { ...askedBy, ref: visible(askedBy.ref).slice(0, 200), label: visible(askedBy.label).slice(0, 200) },
      revision: revision.map(({ label, value }) => ({ label, value: visible(value) })),
      facts: facts.flatMap(({ label, value, href }) => (value ? [{ label, value: visible(value), href: href ?? null }] : [])),
      texts: texts.flatMap(({ label, value, code }) => (value?.trim() ? [{ label, value: visible(value), code: code ?? false }] : [])),
    };
  } catch {
    // The record went or broke since it was listed.
    return { ...item, gone: "The record of this decision can't be read now." };
  }
}

/** Every receipt, newest first. It throws where the approvals can't be read. */
function receipts() {
  if (readActivation(WORKSPACE_ROOT).status === "corrupt") throw new Error("The approvals of skills, checks and apps can't be read.");
  return listReceipts(WORKSPACE_ROOT);
}
/** The key of the approval with this receipt, the name that 0.65.0 gave it in History; null when there is none. It throws where the approvals can't be read. */
export function receiptKey(id: string): string | null {
  const rows = receipts().flatMap((r) => { const row = activationRow(r, null); return row ? [{ ...row, receipt: r.id }] : []; });
  return keyed(rows).find((r) => r.receipt === id)?.key ?? null;
}
/** The revision that an approval made; a removal counts as one, too. */
const revisionOf = (r: ReturnType<typeof listReceipts>[number]) => r.to?.revision ?? (r.from ? r.from.revision + 1 : undefined);
/** The key of the decision that made this revision of a group, a removal counted as one, or else of its latest; null when nothing of the group was decided. It throws where the approvals can't be read. */
export function groupKey(group: string, revision?: number): string | null {
  const own = receipts().filter((r) => r.group === group), found = own.find((r) => revisionOf(r) === revision) ?? own[0];
  return found ? receiptKey(found.id) ?? CURRENT_SET.activation : null;
}
/** The row that holds the approval of an item which has no row of its own; null for every other id. */
export function rowWith(id: string): string | null {
  const { rows, within } = records.get();
  return rows.some((r) => r.id === id) ? null : within.get(id) ?? null;
}

/** What is kept of the stores. Whether a job is still there is asked each time: no file that the rows were read from tells when one comes or goes. */
function stored(): Stored[] {
  const read = records.get(), jobs = read.byJob.size ? jobNames() : null;
  const linked = (r: ReviewHistoryRow): ReviewHistoryRow => {
    const q = read.byJob.get(r.id), asker = q && jobs && askerOf(q, undefined, jobs);
    return asker?.href ? linkedRow(r, { label: asker.label, href: asker.href }) : r;
  };
  return [jobs ? { ...read, rows: read.rows.map(linked) } : read, updates.get()];
}

async function everything(): Promise<{ rows: ReviewHistoryRow[]; unread: ReviewHistoryUnread[] }> {
  const kept = stored();
  const inbound = await archivedRequests();
  return { rows: [...kept.flatMap((s) => s.rows), ...inbound.rows], unread: [...kept.flatMap((s) => s.unread), ...inbound.unread] };
}

const GONE = { gone: "The record of this decision is gone: only its outcome is kept." };
/** The texts of one item, one after the other. */
const joined = (texts: readonly (string | null | undefined)[]) => document(texts.flatMap((t) => (t?.trim() ? [t.trim()] : [])).join("\n\n"));
type Panel = Partial<Omit<ReviewHistoryItem, "row" | "facts" | "texts">> & { facts?: Fact[]; texts?: Text[] };
/** Who it came from is one line of the panel: where it can't be told, the line is left out and the rest stays. */
function asked(find: () => ReviewAskedBy | null): ReviewAskedBy | null {
  try {
    return find();
  } catch {
    return null;
  }
}

/** What became of one question of a round, line by line. The talk about it stands on the round's page. */
function saidTo({ answer, withdrawn, ...q }: RoundQuestion): string {
  if (withdrawn) return `Withdrawn: ${withdrawn.reason}`;
  if (!answer) return stateOf(q) === "discussing" ? "Not answered yet, it is being discussed." : "Not answered yet.";
  return [...(answer.choices ?? []), answer.text, answer.note && `Note: ${answer.note}`, answer.read ? "An agent has read this answer." : "No agent has read this answer yet."].filter(Boolean).join("\n");
}

/** What the panel shows beside the row, per kind, read from the one record. The row has its title and its reason cut, so they stand here whole. */
const PANEL: Partial<Record<ReviewKind, (ref: string, row: ReviewHistoryRow) => Panel>> = {
  question: (ref, { title }) => {
    const q = readDecisions(STATE_ROOT).decisions.find((d) => d.id === ref);
    if (!q) return GONE;
    const whole = q.question.replace(/\s+/g, " ").trim() === title ? null : q.question;
    let task: Task | undefined;
    const askedBy = asked(() => {
      if (q.asked_by.kind === "task") task = taskOf(q, taskStore().list(), taskResolver(taskStore()));
      return askerOf(q, task, jobNames());
    });
    return {
      askedBy, facts: [{ label: "Task", value: task?.title ?? null, href: askedBy?.href }],
      summary: document(q.context),
      texts: [{ label: "The whole question", value: whole }, ...(q.withdrawn ? [{ label: "Why it was withdrawn", value: q.withdrawn.reason }] : [{ label: "Answer", value: q.answer?.choice ?? null }, { label: "Note", value: q.answer?.note ?? null }])],
    };
  },
  round: (ref) => {
    let r: Round;
    try {
      r = getRound(STATE_ROOT, ref);
    } catch (error) {
      if (error instanceof RoundError && error.code === "missing") return GONE;
      throw error;
    }
    let task: Task | undefined;
    const askedBy = asked(() => {
      if (r.asked_by.kind === "task") task = taskOf(r, taskStore().list(), taskResolver(taskStore()));
      return askerOf(r, task, jobNames());
    });
    // The number keeps two questions with the same words apart.
    return { askedBy, facts: [{ label: "Task", value: task?.title ?? null, href: askedBy?.href }], summary: document(r.settles), texts: r.questions.map((q) => ({ label: visible(`${q.id}. ${q.question}`), value: saidTo(q) })) };
  },
  candidate: (ref) => {
    const item = readQueue(WORKSPACE_ROOT).items.find((i) => i.cid === ref);
    return item ? { summary: joined(candidateAsked(item).asked), texts: [{ label: "Reason", value: item.decisionNote ?? null }], askedBy: asked(() => sourceOf(item.source, jobNames())) } : GONE;
  },
  proposal: (ref, row) => {
    const item = readProposals(WORKSPACE_ROOT).items.find((i) => i.cid === ref);
    if (!item) return GONE;
    const { note, ref: to, was, prev } = item.outcome ?? {}, { status, suggestion } = item;
    const advised = suggestion && Object.hasOwn(ADVICE, suggestion.action) ? { label: ADVICE[suggestion.action]!, note: visible(String(suggestion.note ?? "")).trim() || null } : null;
    // Where one is built may be a text only, such as "#12", which the row has no link for. After an issue or a task the note says it, and `ref` is still that one.
    const place = row.outcome === "done" && !row.target && to && (!was || prev) ? to : null;
    return {
      askedBy: asked(() => sourceOf(item.source, jobNames())),
      summary: joined(ideaAsked(item)), texts: [{ label: was && !prev ? "Where it was built" : "Reason", value: note ?? null }, { label: "Where it is built", value: place }],
      sent: status === "issue" || status === "task" ? { cid: ref, as: status, expectedSent: shownDigest("sent-proposal", item), advised } : null,
    };
  },
  feedback: (ref) => {
    const report = getFeedback(STATE_ROOT, ref);
    return report ? { ...feedbackView(report), askedBy: reporterOf(report.by) } : GONE;
  },
  inbound: (ref, { target }) => {
    const source = ref.slice(0, ref.indexOf("/"));
    return { askedBy: { kind: "source", ref: source, label: target?.label ?? source, href: `/inbound?${new URLSearchParams({ tab: source })}` } };
  },
  lesson: (ref, row) => {
    if (ref === "lessons-paused") return {}; // the first approval of all of them
    const state = readActivationState(WORKSPACE_ROOT);
    const entry = state.status === "ok" ? state.lessons[ref] as { record: { summary: string }; text?: unknown; approvedAt: string } | undefined : undefined;
    // The state keeps the latest approval only, and nothing of the version before it. So the text stands alone: beside an empty side it would look new.
    if (!entry || Date.parse(entry.approvedAt) !== Date.parse(row.decidedAt ?? "")) return { gone: "The text of this approval isn't kept any more." };
    const text = typeof entry.text === "string" && entry.text.trim() ? entry.text : null;
    return { summary: document(entry.record.summary), texts: [{ label: "The lesson as approved", value: text, code: true }], gone: text ? "A version from before this approval isn't kept." : "The approved text isn't kept." };
  },
  update: (ref, row) => {
    const id = ref.slice(ref.lastIndexOf("/") + 1);
    const file = path.join(UPDATES, `${id}.json`);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return GONE;
    let record: { reason?: string; files?: Partial<ReviewHistoryFile>[]; createdAt?: unknown; origin?: unknown } & Partial<ReviewHistoryFile>;
    try {
      record = (readJson(file) ?? {}) as typeof record;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? GONE : { gone: "The record of this update can't be read." };
    }
    const summary = document(record.reason);
    const parts = Array.isArray(record.files) ? record.files : [record];
    const paths = parts.flatMap((f) => (typeof f?.path === "string" ? [f.path] : [])), created = typeof record.createdAt === "string" && !Number.isNaN(Date.parse(record.createdAt)) ? record.createdAt : null;
    const from = {
      askedBy: typeof record.origin === "string" ? appAsked(record.origin) : null,
      revision: [
        { label: "Update", value: id },
        ...(created ? [{ label: "Proposed", value: dateInZone(created, workspaceTimeZone()) }] : []),
        ...(paths.length ? [{ label: paths.length === 1 ? "File" : "Files", value: paths.join(", ") }] : []),
      ],
    };
    if (row.outcome === "declined") { // it changed no file
      const { reason } = readJson(path.join(UPDATES, `${id}.receipt.json`)) as { reason?: unknown };
      return { ...from, summary, texts: [{ label: "Reason", value: typeof reason === "string" ? reason : null }] };
    }
    const { restore = null, gone = null } = restoreOf(ref.slice(0, -id.length - 1), id);
    if (!parts.every((f) => typeof f?.path === "string" && typeof f.before === "string" && typeof f.after === "string")) return { ...from, summary, restore, gone: "The record of this update doesn't hold the text of its files." };
    return { ...from, summary, restore, gone, files: parts.map((f) => ({ path: f.path!, before: f.before!, after: f.after! })) };
  },
  activation: (ref, row) => {
    const group = ref.replace(/\|restore$/, ""), state = readActivation(WORKSPACE_ROOT);
    if (state.status === "corrupt") return { gone: "The approvals of skills, checks and apps can't be read." };
    const entry = state.status === "ok" ? state.state.groups[group] : undefined;
    const receipt = listReceipts(WORKSPACE_ROOT).find((r) => r.group === group && r.action !== "baseline" && Date.parse(r.at) === Date.parse(row.decidedAt ?? ""));
    // The first approval of the whole set has no receipt of its own here.
    if (!entry || !receipt) return { gone: "No single change is kept for this approval." };
    const revisions = [entry, ...entry.previous], at = revisions.findIndex((r) => r.receipt === receipt.id);
    const now = revisions[at], was = revisions[at + 1], made = revisionOf(receipt), revision = made ? [{ label: "Revision", value: String(made) }] : [];
    if (!now || (!was && now.revision > 1)) return { revision, gone: "The revision before this one isn't kept any more." };
    return { ...approvedFiles(was, now), revision: [{ label: "Revision", value: String(now.revision) }] };
  },
};

/** What puts an update's files back, bound to what they hold now, or why the engine would refuse it (`gone`). Neither when they hold their old text again. */
function restoreOf(project: string, proposalId: string): { restore?: ReviewRestore | null; gone?: string } {
  try {
    const refused = restoreRefusal(WORKSPACE_ROOT, project, proposalId);
    if (refused?.why === "same") return {};
    if (refused) return { gone: `A restore can't be proposed: ${refused.why === "long" ? `the change back of "${refused.path}" is longer than a review shows. Put its old text back by hand.` : NO_RESTORE[refused.why]}` };
    const offer = restoreOffer(readUpdate(WORKSPACE_ROOT, project, proposalId));
    return { restore: offer && { ...offer, project, proposalId } };
  } catch {
    return { gone: `A restore can't be proposed: ${NO_RESTORE.unavailable}` };
  }
}
const NO_RESTORE = {
  beyond: "the workspace has more files than one search looks through, and a file of this update lies beyond them. List its files in project-context.yaml, and it can.",
  unavailable: "a file or a project of this update can't be read here now.",
};

type Approved = { members?: { path: string; sha256: string }[]; commands?: { label: string; command: string }[] };

/** What an approval changed: the files of a skill or app, the commands of a check. */
function approvedFiles(was: Approved | undefined, now: Approved): Partial<ReviewHistoryItem> {
  if (now.commands) {
    const text = (r: Approved | undefined) => (r?.commands?.length ? commandLines(r.commands) : null);
    return { files: [{ path: "Commands", before: text(was), after: text(now) }] };
  }
  const before = new Map((was?.members ?? []).map((m) => [m.path, m.sha256])), after = new Map((now.members ?? []).map((m) => [m.path, m.sha256]));
  let missing = false;
  const text = (sha: string | undefined) => {
    if (!sha) return null;
    const bytes = readObject(WORKSPACE_ROOT, sha);
    if (!bytes) missing = true;
    return bytes?.toString("utf8") ?? null;
  };
  const files = [...new Set([...before.keys(), ...after.keys()])].sort().filter((p) => before.get(p) !== after.get(p))
    .map((p) => ({ path: p, before: text(before.get(p)), after: text(after.get(p)) }));
  return missing ? { gone: "Some of the approved files aren't kept any more." } : { files };
}

/** Everything but the applied updates. It looks whether an update's private record is still there, so it depends on their folder. */
const records = createReviewCache<Stored>({
  compute: readRecords,
  stamp: (value) => stamp([
    DECISIONS, UPDATES, LESSON_QUEUE, PROPOSAL_QUEUE, FEEDBACK, activationsFile(WORKSPACE_ROOT), stateFile(WORKSPACE_ROOT),
    ...Object.keys(OUTCOME_KIND).map((s) => path.join(CONTENT_ROOT, "outcomes", s)),
    TASKS, ...projectFiles(), ...(value?.watch ?? []),
  ]),
  cacheable: (v) => !v.failed,
});

/** The applied updates: their records, the registry and projects that say whether a source is still writable, and the sources. */
const updates = createReviewCache<Stored>({
  compute: readUpdates,
  stamp: (value) => stamp([UPDATES, path.join(WORKSPACE_ROOT, "project-context.yaml"), ...projectFiles(), ...(value?.watch ?? [])]),
  cacheable: (v) => !v.failed,
});

/** Every store writes a file by renaming it into place, so a folder's date says that something in it changed. */
function stamp(files: string[]): ReviewStamp {
  const times = files.map((file) => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return 0;
    }
  });
  return { key: times.join(","), newest: times.reduce((a, b) => Math.max(a, b), 0) };
}

/** A question's file and answer records: a repair inside them changes no folder of the store. */
function answerFiles(id: string): string[] {
  const revs = path.join(DECISIONS, `${id}.revs`);
  let claims: string[] = [];
  try {
    claims = names(revs);
  } catch { /* the folder's own date stands for it */ }
  return [path.join(DECISIONS, `${id}.json`), revs, ...claims.map((name) => path.join(revs, name))];
}

/** What names the projects: the task settings and each project's own file. */
function projectFiles(): string[] {
  let folders: string[] = [];
  try {
    folders = names(PROJECTS);
  } catch { /* the folder's own date stands for it */ }
  return [path.join(TASKS, "settings.yaml"), PROJECTS, ...folders.map((slug) => path.join(PROJECTS, slug, "project.yaml"))];
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
const names = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

/** Where one read puts its rows and what it couldn't read. */
function collector() {
  const stored: Stored = { rows: [], unread: [], failed: false, watch: [], within: new Map(), byJob: new Map() };
  const add = (row: ReviewHistoryRow | null) => { if (row) stored.rows.push(row); };
  const read = (source: ReviewKind, reason: string, run: () => void) => {
    try {
      run();
    } catch {
      stored.failed = true;
      stored.unread.push({ source, reason });
    }
  };
  /** Each record on its own: one damaged record must not hide the others. */
  const each = <T>(source: ReviewKind, noun: string, records: T[], run: (record: T) => void, files: (record: T) => string[] = () => []) => {
    let bad = 0;
    for (const record of records) {
      try {
        run(record);
      } catch {
        bad++;
        stored.watch.push(...files(record));
      }
    }
    if (bad) stored.unread.push({ source, reason: `${bad} ${noun}${bad === 1 ? "" : "s"} can't be read.` });
  };
  return { stored, add, read, each };
}

/** A label's project, as the task settings name it; null when they don't, or can't be read. */
function projects(stored: Stored): (label: string | undefined) => string | null {
  try {
    const settings = taskStore().settings(), resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    return (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
  } catch {
    stored.failed = true; // the rows have no project until the settings can be read
    return () => null;
  }
}

function readRecords(): Stored {
  const { stored, add, read, each } = collector();
  const projectKey = projects(stored);
  const store = taskStore();
  let tasks: Task[] = [];
  try {
    tasks = store.list();
  } catch {
    stored.failed = true; // the rows then name no task
  }
  const task = (ref: string) => {
    const t = tasks.find((x) => (x.id === ref || x.key === ref) && !x.broken);
    return t ? { id: t.id, label: t.key ?? t.id } : null;
  };

  read("question", "The questions can't be read.", () => {
    const { decisions, unread: skipped } = readDecisions(STATE_ROOT);
    const resolveTask = taskResolver(store);
    each("question", "question", decisions, (q) => {
      const asking = q.asked_by.kind === "task" ? taskOf(q, tasks, resolveTask) : undefined;
      if (q.asked_by.kind === "job") stored.byJob.set(`question:${q.id}`, q);
      add(questionRow(q, { project: projectKey(asking?.project), task: asking ? { id: asking.id, label: asking.key ?? asking.id } : null }));
    }, (q) => answerFiles(q.id));
    // A newest claim that can't be read leaves the question decided, and nothing says how.
    const damaged = decisions.filter((q) => q.damaged).map((q) => ({ id: q.id, reason: "its answer record is damaged" }));
    for (const u of [...skipped, ...damaged]) {
      stored.watch.push(...answerFiles(u.id));
      stored.unread.push({ source: "question", reason: `The question ${u.id} can't be shown: ${u.reason}.` });
    }
  });

  read("round", "The rounds of questions can't be read.", () => {
    const { rounds, unread: skipped } = readRounds(STATE_ROOT), resolveTask = taskResolver(store);
    for (const r of rounds) add(roundRow(r, projectKey(r.project ?? (r.asked_by.kind === "task" ? taskOf(r, tasks, resolveTask)?.project : undefined))));
    for (const u of skipped) {
      stored.watch.push(roundFile(STATE_ROOT, u.id));
      stored.unread.push({ source: "round", reason: `The round ${u.id} can't be shown: ${u.reason}` });
    }
  });

  // The approval of each lesson, read before the candidates: an Accept from the page approved in the same click.
  const approved = new Map<string, { title: string; approvedAt: string }>();
  let baselineAt: string | null = null;
  read("lesson", "The lesson approvals can't be read.", () => {
    const state = readActivationState(WORKSPACE_ROOT);
    if (state.status === "corrupt") throw new Error("damaged");
    if (state.status !== "ok") return;
    baselineAt = state.baselineAt;
    each("lesson", "lesson approval", Object.entries(state.lessons), ([id, entry]) => {
      if (entryProblem(entry)) throw new Error("damaged");
      const { record, approvedAt } = entry as { record: { title: string }; approvedAt: string };
      approved.set(id, { title: record.title, approvedAt });
    });
  });

  const withCandidate = new Set<string>();
  let rejections: Set<string> | null = null; // unknown while the queue can't be read
  read("candidate", "The lesson candidates can't be read.", () => {
    const { items } = readQueue(WORKSPACE_ROOT);
    rejections = new Set(items.flatMap((i) => (i.rejectionOutcome ? [i.rejectionOutcome.id] : [])));
    each("candidate", "lesson candidate", items, (item) => {
      const lesson = item.status === "accepted" && item.lesson ? approved.get(item.lesson) : undefined;
      const after = lesson && lesson.approvedAt !== baselineAt ? Date.parse(lesson.approvedAt) - Date.parse(item.decidedAt ?? "") : NaN;
      const byPage = after >= 0 && after <= SAME_CLICK_MS;
      const row = candidateRow(item, byPage);
      if (byPage && row) {
        withCandidate.add(item.lesson!);
        stored.within.set(`lesson:${item.lesson}`, row.id);
      }
      add(row);
    });
  });

  if (baselineAt) add(currentSetRow("lesson", baselineAt));
  for (const [id, l] of approved) {
    if (l.approvedAt === baselineAt) stored.within.set(`lesson:${id}`, CURRENT_SET.lesson);
    else if (!withCandidate.has(id)) add(lessonRow(id, l.title, l.approvedAt));
  }

  read("activation", "The approvals of skills, checks and apps can't be read.", () => {
    const state = readActivation(WORKSPACE_ROOT);
    if (state.status === "corrupt") throw new Error("damaged");
    if (state.status !== "ok") return;
    if (state.state.baselineAt) add(currentSetRow("activation", state.state.baselineAt));
    // An app's and a check's key name their project: view:<project>/app, check:<project>/<name>.
    for (const receipt of listReceipts(WORKSPACE_ROOT)) {
      add(activationRow(receipt, projectKey(/^(?:view|check):([^/]+)\//.exec(receipt.group)?.[1])));
      if (receipt.action === "baseline") stored.within.set(`activation:${receipt.group}`, CURRENT_SET.activation);
    }
  });

  read("proposal", "The ideas from sessions can't be read.", () => {
    const { items } = readProposals(WORKSPACE_ROOT);
    const title = (cid: string) => items.find((i) => i.cid === cid)?.draft.title ?? null;
    each("proposal", "idea", items, (item) => add(proposalRow(item, task, title)));
  });

  read("feedback", "The feedback reports can't be read.", () => {
    const { reports, unread: skipped } = readFeedback(STATE_ROOT);
    for (const report of reports) add(feedbackRow(report, feedbackTitle(report.happened)));
    // Keeping one changes the file in its own folder.
    for (const { id } of [...reports, ...skipped]) if (id) stored.watch.push(path.join(FEEDBACK, id, "report.json"));
    for (const u of skipped) {
      stored.unread.push({ source: "feedback", reason: u.id ? `The feedback report ${u.id} can't be shown: ${u.reason}.` : "The feedback reports can't be read." });
      if (!u.digest) stored.failed = true; // not allowed: the right to read it can come back without a new date
    }
  });

  // A shareable outcome stands in only where its private record is gone.
  for (const [name, kind] of Object.entries(OUTCOME_KIND) as [keyof typeof OUTCOME_KIND, ReviewKind][]) {
    read(kind, `The shared ${name} outcomes can't be read.`, () => {
      const folder = storeFolder(WORKSPACE_ROOT, name);
      if (folder.state === "invalid") throw new Error("not a folder");
      if (!("dir" in folder)) return; // no outcome yet
      each(kind, `shared ${name} outcome`, fs.readdirSync(folder.dir).filter((n) => n.endsWith(".md")), (file) => {
        const found = readOutcome(WORKSPACE_ROOT, name, file.slice(0, -".md".length));
        const outcome = found.state === "present" ? found.outcome! : null;
        if (!outcome) throw new Error("not an outcome");
        const kept = name === "decision" ? fs.existsSync(path.join(DECISIONS, `${outcome.id}.json`))
          : name === "knowledge" ? [".json", ".receipt.json"].some((end) => fs.existsSync(path.join(UPDATES, `${outcome.id}${end}`)))
          : rejections === null || rejections.has(outcome.id);
        if (!kept) add(outcomeRow(outcome));
      }, (file) => [path.join(folder.dir, file)]);
    });
  }

  return stored;
}

function readUpdates(): Stored {
  const { stored, add, read, each } = collector();
  const projectKey = projects(stored);
  read("update", "The knowledge updates can't be read.", () => {
    const receipts = names(UPDATES).filter((n) => /^[0-9a-f-]{36}\.receipt\.json$/i.test(n));
    const applied: { update: Omit<AppliedUpdate, "canRestore">; files: { path: string; baseDigest: string }[] }[] = [];
    each("update", "decided knowledge update", receipts, (name) => {
      const receipt = readJson(path.join(UPDATES, name)) as { status?: string; appliedAt?: string; declinedAt?: unknown; decidedBy?: string; reason?: string };
      const declined = receipt.status === "declined";
      if (!declined && receipt.status !== "applied" && receipt.status !== "reconciled") return; // "intent": it still waits
      const id = name.slice(0, -".receipt.json".length);
      const record = readJson(path.join(UPDATES, `${id}.json`)) as { project?: unknown; reason?: unknown; files?: unknown; path?: unknown; baseDigest?: unknown };
      const files = (Array.isArray(record.files) ? record.files : [record]) as { path?: unknown; baseDigest?: unknown }[];
      if (typeof record.project !== "string" || typeof record.reason !== "string" || !files.every((f) => typeof f.path === "string" && typeof f.baseDigest === "string")) throw new Error("not a proposal");
      if (declined) {
        if (typeof receipt.declinedAt !== "string") throw new Error("not a decision");
        return add(declinedRow({ id, project: record.project, reason: record.reason, declinedAt: receipt.declinedAt, decidedBy: receipt.decidedBy, why: receipt.reason }, projectKey(record.project)));
      }
      applied.push({ update: { id, project: record.project, reason: record.reason, paths: files.map((f) => f.path as string), appliedAt: receipt.appliedAt ?? null, decidedBy: receipt.decidedBy }, files: files as { path: string; baseDigest: string }[] });
    }, (name) => [name, name.replace(".receipt.json", ".json")].map((file) => path.join(UPDATES, file)));
    if (!applied.length) return;
    // Today's route restores an update whose sources it can still write; the engine's listing says which those are.
    const open = new Set<string>();
    read("update", "Which applied updates can be restored can't be checked.", () => {
      for (const u of createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).listAllUpdates({ limit: 500 }).updates) if (u.status !== "unavailable") open.add(u.id);
    });
    /** A source that holds its old text again has nothing to restore. */
    const changed = (f: { path: string; baseDigest: string }) => {
      const file = path.resolve(CONTENT_ROOT, f.path);
      if (!file.startsWith(path.resolve(CONTENT_ROOT) + path.sep)) return false;
      stored.watch.push(file);
      try {
        return createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== f.baseDigest;
      } catch {
        return false;
      }
    };
    for (const { update, files } of applied) {
      add(updateRow({ ...update, canRestore: files.filter(changed).length > 0 && open.has(update.id) }, projectKey(update.project)));
    }
  });
  return stored;
}

/** The archived Inbound decision requests. A row its source still sends speaks for itself; for one it no longer
 *  sends, what the archive recorded stands in. A row archived as routine stays routine. An entry an older Dodd
 *  wrote records nothing, and is listed only while the source sends the row. One whose row couldn't be read is
 *  counted once the source no longer sends it: nothing says what it asked. */
async function archivedRequests(): Promise<{ rows: ReviewHistoryRow[]; unread: ReviewHistoryUnread[] }> {
  const rows: ReviewHistoryRow[] = [], unread: ReviewHistoryUnread[] = [];
  let archive: Record<string, { archivedAt?: unknown; decision?: unknown } | null>;
  try {
    const data = fs.existsSync(ARCHIVE) ? readJson(ARCHIVE) : {};
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an archive");
    archive = data as typeof archive;
  } catch {
    return { rows, unread: [{ source: "inbound", reason: "The Inbound archive can't be read." }] };
  }
  if (!Object.keys(archive).length) return { rows, unread }; // nothing archived: the feed isn't asked
  const sent = new Set<string>(), silent = new Set<string>();
  let answered = false;
  const when = (id: string) => { const at = archive[id]?.archivedAt; return typeof at === "string" && Number.isFinite(Date.parse(at)) ? at : null; };
  const recorded = (id: string, url: string | null) => {
    const decision = asArchivedDecision(archive[id]?.decision), item = parseInboundItemId(id), archivedAt = when(id);
    if (decision && item && archivedAt) rows.push(inboundRow({ source: item.source, sourceLabel: decision.source, key: item.key, title: decision.title, ask: decision.label, url, archivedAt }));
  };
  try {
    const feed = await withDeadline("Inbound feed", buildInboundFeed(), INBOUND_WAIT_MS);
    for (const { id, label } of feed.tabs) {
      const source = feed.sources[id];
      if (source?.error) {
        silent.add(id);
        unread.push({ source: "inbound", reason: `${label} can't be read.` });
      }
      for (const r of source?.rows ?? []) {
        const entry = r.id ? archive[r.id] : undefined;
        if (!entry) continue;
        sent.add(r.id!);
        const archivedAt = when(r.id!);
        // Not archived: it came back after new activity and waits again. Archived as routine: it stays so.
        if (!r.archived || !archivedAt || entry.decision === null) continue;
        if (r.decision) rows.push(inboundRow({ source: id, sourceLabel: label, key: r.key, title: typeof r.title === "string" ? r.title : "", ask: r.decision.label, url: r.url ?? null, archivedAt }));
        else recorded(r.id!, r.url ?? null);
      }
    }
    answered = true;
  } catch {
    unread.push({ source: "inbound", reason: "Inbound didn't answer: some archived requests may be missing." });
  }
  let unknown = 0;
  for (const id of Object.keys(archive)) {
    if (sent.has(id)) continue;
    recorded(id, null);
    if (answered && archive[id]?.decision === "unknown" && !silent.has(parseInboundItemId(id)?.source ?? "")) unknown++;
  }
  if (unknown) unread.push({ source: "inbound", reason: unknown === 1 ? "1 archived row couldn't be read when it was archived: whether it asked for a decision isn't known." : `${unknown} archived rows couldn't be read when they were archived: whether they asked for a decision isn't known.` });
  return { rows, unread };
}
