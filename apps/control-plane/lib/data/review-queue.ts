import "server-only";

// The reads behind the Review page's one list (lib/review-queue.ts has what an item says and offers). This file
// only reads: no answer, approval, rejection or write of a store is made or imported here, and the review queue's
// self-test pins that (scripts/review-queue-route.selftest.ts). Readers it shares with other pages write as they do
// there: the lessons' parse cache (.dodd/lessons/index.json) when a lesson file changed, the roadmaps, which delete
// the presence records of sessions last seen over 24 hours ago, the feedback reports, which delete what a write that was
// stopped over an hour ago left behind, and the Inbound sources, which refresh their caches
// (the GitHub pack asks `gh` and writes .dodd/cache/github-inbound.json).
// Each store is read once per call, and one that can't be read is named in `unread` by a fixed sentence (a
// store's own error may hold a path), so an empty list is never read as "nothing waiting".

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { answerPreconditionOf, findSessionLogs, projectResolver, readDecisions, shownQuestionDigest, taskResolver, type Decision, type Task } from "@dodd/tasks";
import { isRoundOpen, type Round, type RoundDrafts } from "@dodd/tasks/round-model";
import { readDrafts } from "@dodd/tasks/round-owner";
import { readRounds } from "@dodd/tasks/rounds";
import { feedbackDigest, feedbackTitle, readFeedback } from "@dodd/tasks/feedback";
import { discoverJobDefinitions, loadWorkspaceConfig } from "@dodd/jobs";
import { broadPrompts, changesAskedOf, currentSetPreview as lessonSet, heldOrder, ID_RE, lessonFromCandidate, LESSONS_DIR, parseFrontmatter, readQueue, shownDigest, validateLesson, type QueueItem, type Triggers } from "@dodd/lessons";
import { parseSessionPath, sessionIdsInHead } from "@dodd/lessons/session-roots";
import { currentSetPreview as activationSet, requestsFile, scanViews, SKILL_ROOTS, stateFile } from "@dodd/activation";
import { parseInboundDecisionId } from "@dodd/core-lib/inbound-contract";
import { CONTENT_ROOT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { groupName, KIND_WORD, PROBLEM_WORD } from "@/lib/activation-view";
import { contributions, SOURCE_GAPS, sourcesShut } from "@/lib/data/contributions";
import { withDeadline } from "@/lib/deadline";
import { buildInboundFeed, inboundCachedDecisions } from "@/lib/data/inbound";
import { openUpdates } from "@/lib/data/project-context";
import { getProposalsState } from "@/lib/data/proposals";
import { isRefused, loadRoadmap, loadRoadmaps, roadmapsNow } from "@/lib/data/roadmaps";
import { taskStore } from "@/lib/data/tasks";
import { counted } from "@/lib/pages/words";
import { pausedLine, pausedWords } from "@/lib/review-paused";
import { onlyUpdate, readReviewInput, type ReviewSources } from "@/lib/review-reader";
import { isStaging } from "@/lib/staging";
import { visible } from "@/lib/unseen";
import { buildReviewQueue, clean, isAnswer, roadmapOwnerActions, type InboundRecord, type ReviewAskedBy, type ReviewEdit, type ReviewKind, type ReviewNotice, type ReviewOwnerAction, type ReviewQueue, type ReviewReach, type ReviewRecord, type ReviewSet, type ReviewTarget, type ReviewUnread } from "@/lib/review-queue";

/** How long the list waits for the Inbound feed: a provider that hangs can't hold the page longer than this. */
const INBOUND_WAIT_MS = 8_000;

export interface QueueOptions {
  /** Never waits for the Inbound feed: what its caches hold counts. */
  inbound?: "cached";
  /** A caller's own read of the Review input, so it isn't read twice. */
  shared?: ReviewSources;
  /** For the kind "update": reads the one with this id and no other, so `unread` is about it alone. */
  update?: string;
  /** Told when a whole store couldn't be read (not one damaged record), so a caller doesn't keep the result. */
  storeFailed?: () => void;
  /** Leaves out the notices of a paused approval: they are never counted, and slow to read. */
  itemsOnly?: boolean;
  /** Told the content path an item was found in, by item id. */
  onSource?: (id: string, file: string) => void;
}

/** Whose approvals a damaged record can hide. Skills belong to no project; a project's app or check does, so it is one with an app folder, or one
 *  that the record or the requests beside it still name. Nothing is said where that can't be told: then it may be any project. One case stays
 *  unseen: the removal of an app waits, and the damage took its name. */
function approvalsOf(projectKey: (label: string | undefined) => string | null): Pick<ReviewUnread, "elsewhere" | "projects"> {
  try {
    const { groups, held } = scanViews(WORKSPACE_ROOT), keys = [...groups, ...held].map((g) => g.key);
    if (keys.includes("view:*")) return {};
    let requests = "";
    try { requests = fs.readFileSync(requestsFile(WORKSPACE_ROOT), "utf8"); } catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
    const named = [...keys, requests, fs.readFileSync(stateFile(WORKSPACE_ROOT), "utf8")].flatMap((text) => [...text.matchAll(/\b(?:view|check):([^/"\s]+)\//g)].map((m) => projectKey(m[1])));
    const projects = [...new Set(named.filter((key) => key !== null))].sort();
    return projects.length ? { projects } : { elsewhere: true };
  } catch {
    return {};
  }
}

/** Everything that waits for the owner. */
export async function loadReviewQueue(options: QueueOptions = {}): Promise<ReviewQueue> {
  return buildReviewQueue(await readStores(undefined, options));
}

export interface ReviewStores {
  records: ReviewRecord[];
  ownerActions: ReviewOwnerAction[];
  notices: ReviewNotice[];
  unread: ReviewUnread[];
  /** The one read behind the knowledge updates, lessons and activation; null when none of them was asked for. */
  shared: ReviewSources | null;
}
/** Listing the knowledge updates takes most of a read, and only they need it. */
const NO_UPDATES = { listAllUpdates: () => ({ updates: [], total: 0, truncated: false }) };

/** The records of every kind, or of `only` one: then no other store is read, and `unread` and `notices` are about that kind. */
export async function readStores(only?: ReviewKind, options: QueueOptions = {}): Promise<ReviewStores> {
  const records: ReviewRecord[] = [], unread: ReviewUnread[] = [], notices: ReviewNotice[] = [];
  const wants = (...kinds: ReviewUnread["source"][]) => !only || kinds.includes(only);
  let ownerActions: ReviewOwnerAction[] = [];
  /** One store, or one record of it. What fails is named, and the others are still read. False: it failed. */
  const read = (source: ReviewUnread["source"], reason: string, run: () => void, failed?: () => void): boolean => {
    if (!wants(source)) return true;
    try {
      run();
    } catch {
      unread.push({ source, reason });
      failed?.();
      return false;
    }
    return true;
  };

  const store = taskStore();
  let tasks: Task[] = [], tasksRead = false;
  let projectKey: (label: string | undefined) => string | null = () => null;
  try {
    const settings = store.settings();
    if (settings.error) unread.push({ source: "project", reason: "The projects' settings can't be read in full, so an item may show no project." });
    projectKey = projectKeys(settings);
    tasks = store.list();
    tasksRead = true;
  } catch {
    options.storeFailed?.();
    // A question then has no project and shows its plain ref.
    unread.push({ source: "project", reason: "The tasks and their projects can't be read, so an item may show no project." });
  }
  let jobs = new Set<string>(), jobsUnread = true; // a job that isn't known is a plain ref
  try {
    const found = discoverJobDefinitions(ROOT, WORKSPACE_ROOT);
    jobs = new Set(found.jobs.map((j) => j.name));
    jobsUnread = found.errors.length > 0 || loadWorkspaceConfig(WORKSPACE_ROOT).error !== undefined; // the config names further module folders
  } catch { /* none is known then */ }

  const asked = read("question", "The questions can't be read.", () => {
    const { decisions, unread: skipped } = readDecisions(STATE_ROOT, { open: true });
    const resolveTask = taskResolver(store);
    for (const q of decisions.filter((d) => !d.answer && !d.withdrawn)) {
      read("question", `The question ${q.id} can't be read.`, () => {
        const byTask = q.asked_by.kind === "task", task = byTask ? taskOf(q, tasks, resolveTask) : undefined;
        const lost = byTask && !task ? lostTask(q, tasksRead ? tasks : null, resolveTask, () => store.trashed()) : null;
        records.push({ kind: "question", record: { question: q, expected: answerPreconditionOf(q), shown: shownQuestionDigest(q), requestId: randomUUID(), askedBy: askerOf(q, task, jobs, options.onSource && ((file) => options.onSource!(`question:${q.id}`, file))), jobsUnread, lost, taskTitle: task?.title, project: projectKey(task?.project) } });
        if (!q.options.every(isAnswer)) unread.push({ source: "question", reason: `The question ${q.id} has an answer that isn't valid text; that answer isn't offered.` });
      });
    }
    for (const u of skipped) unread.push({ source: "question", reason: `The question ${u.id} can't be shown: ${u.reason}.` });
  }, options.storeFailed);

  const rounds = read("round", "The rounds of questions can't be read.", () => {
    const { rounds, unread: skipped } = readRounds(STATE_ROOT), resolveTask = taskResolver(store);
    for (const round of rounds.filter(isRoundOpen)) {
      read("round", `The round ${round.id} can't be read.`, () => {
        let drafts: RoundDrafts | null = null;
        try {
          drafts = readDrafts(STATE_ROOT, round.id);
        } catch (e) {
          unread.push({ source: "round", reason: `What you typed for the round ${round.id} can't be read: ${(e as Error).message}` });
        }
        const task = round.asked_by.kind === "task" ? taskOf(round, tasks, resolveTask) : undefined;
        records.push({ kind: "round", record: { round, drafts, askedBy: askerOf(round, task, jobs, options.onSource && ((file) => options.onSource!(`round:${round.id}`, file))), project: projectKey(round.project ?? task?.project) } });
      });
    }
    for (const u of skipped) unread.push({ source: "round", reason: `The round ${u.id} can't be shown: ${u.reason}` });
  }, options.storeFailed);
  // Both are files of one folder: when that can't be read, it is one fault with one name.
  if (!asked && !rounds) unread.pop();

  const shared = wants("candidate", "update", "lesson", "activation") ? options.shared ?? readReviewInput(WORKSPACE_ROOT, !wants("update") ? NO_UPDATES : options.update === undefined ? openUpdates(WORKSPACE_ROOT) : onlyUpdate(WORKSPACE_ROOT, options.update), wants("update") && options.update !== undefined) : null;
  unread.push(...(shared?.unread ?? []).filter((u) => wants(u.source)));
  read("candidate", "The lesson candidates can't be read.", () => {
    const staging = isStaging(), lessonsOn = shared?.lessons?.on ?? false; // unknown: promise no approval
    const { items } = readQueue(WORKSPACE_ROOT);
    const add = (item: QueueItem, held: boolean) => read("candidate", "A lesson candidate can't be read.", () => {
      const { id, fm } = lessonFromCandidate(item);
      options.onSource?.(`candidate:${item.cid}`, item.source.path);
      records.push({ kind: "candidate", record: {
        item, expected: shownDigest("candidate", item), held, exists: ID_RE.test(id) && lessonText(id) !== null, target: (item.suggestion?.action === "merge" ? lessonTarget(item.suggestion.target) : null) ?? lessonTarget(id),
        ...advisedEdits(item), valid: !validateLesson(fm, id).errors.length, ...reachOf(fm), staging, lessonsOn, askedBy: sourceOf(item.source, jobs), changesAsked: changesAskedOf("candidate", item),
      } });
    });
    for (const item of items) if (item.status === "pending") add(item, false);
    for (const item of heldOrder(items)) add(item, true);
  }, options.storeFailed);

  for (const update of shared?.updates ?? []) records.push({ kind: "update", record: { update, project: projectKey(update.project) ?? update.project } });
  for (const review of (wants("lesson") && shared?.lessons?.approvals) || []) records.push({ kind: "lesson", record: { review, changedAt: changedAt(path.join(WORKSPACE_ROOT, LESSONS_DIR, review.id, "README.md")) } });
  const paused = shared?.lessons?.paused ?? 0;
  if (paused && !options.itemsOnly) {
    read("lesson", "The set of lessons to approve can't be read.", () => {
      const set = lessonSet(WORKSPACE_ROOT), expected = Object.fromEntries(set.approve.map((l) => [l.id, l.digest]));
      notices.push(pausedNotice("lesson", paused < 0, "/api/lessons", { action: "approve-current", expected, confirmed: true }, {
        remark: set.source === "head" ? "The lessons as they are committed." : "The lessons as their files are now: this workspace has no Git history.",
        approve: set.approve.map((l) => ({ id: l.id, kind: "Lesson", name: clean(l.title) || l.id, note: [l.id, l.uncommitted ? "changed since the commit, and that waits for its own approval" : ""].filter(Boolean).join(" · "), commands: [] })),
        waiting: [...set.notInGit.map((name) => ({ name, reason: "isn't committed yet" })), ...set.tooLarge.map((name) => ({ name, reason: "is over 64 KB, so no agent gets it until it is shorter" })), ...set.invalid.map((name) => ({ name, reason: "isn't a valid lesson" }))],
      }));
    }, options.storeFailed);
  }
  // With the items only there is no notice to say it, so a damaged approval record is named as unread.
  if (paused < 0 && options.itemsOnly) unread.push({ source: "lesson", reason: pausedLine("lesson", true) });
  const act = wants("activation") ? shared?.activation : null;
  if (act?.status === "corrupt" && options.itemsOnly) unread.push({ source: "activation", reason: pausedLine("activation", true), ...approvalsOf(projectKey) });
  if (act?.status === "ok") {
    // An app's and a check's key name their project: view:<project>/app, check:<project>/<name>.
    for (const group of act.groups) records.push({ kind: "activation", record: { group, project: projectKey(/^(?:view|check):([^/]+)\//.exec(group.group)?.[1]) } });
  } else if (act && !options.itemsOnly) {
    read("activation", "The set of skills, checks and apps to approve can't be read.", () => {
      for (const { dir } of Object.values(SKILL_ROOTS)) mustOpen(path.join(WORKSPACE_ROOT, ...dir));
      if (scanViews(WORKSPACE_ROOT).unread.length) throw new Error("a project's app can't be read");
      const set = activationSet(WORKSPACE_ROOT), expected = Object.fromEntries(set.approve.map((g) => [g.group, g.digest]));
      notices.push(pausedNotice("activation", act.status === "corrupt", "/api/activation", { action: "approve-current", expected, confirmed: true, replaceDamaged: act.status === "corrupt" }, {
        remark: `${set.source === "head" ? "The skills as they are committed." : "The skills as their files are now: this workspace has no Git history."} The code of an app is never part of it: that gets its own approval.`,
        approve: set.approve.map((g) => ({
          id: g.group, kind: KIND_WORD[g.kind], name: visible(groupName(g.group)), commands: (g.commands ?? []).map((c) => ({ label: visible(c.label), command: visible(c.command) })),
          note: [counted(g.count, g.kind === "check" ? "command" : "file"), g.uncommitted ? "changed since the commit, and that waits for its own approval" : ""].filter(Boolean).join(" · "),
        })),
        waiting: set.waiting.map((w) => ({ name: visible(groupName(w.group)), reason: w.reason === "not-committed" ? "isn't committed yet" : Object.hasOwn(PROBLEM_WORD, w.reason) ? PROBLEM_WORD[w.reason]! : "can't be read" })),
      }));
    }, options.storeFailed);
  }

  read("proposal", "The ideas from sessions can't be read.", () => {
    const { pending, sent, repo: posts, instance } = getProposalsState();
    const repo = isStaging() ? null : posts; // a staging copy posts nothing
    for (const item of pending) {
      const s = item.suggestion, other = s?.action === "merge" ? [...pending, ...sent].find((i) => i.cid === s.target && i !== item) : undefined;
      const target = other ? { id: other.cid, title: other.draft.title, expected: shownDigest("proposal-target", other) } : null;
      options.onSource?.(`proposal:${item.cid}`, item.source.path);
      records.push({ kind: "proposal", record: { item, expected: shownDigest("proposal", item), repo, work: instance?.kind === "work", target, askedBy: sourceOf(item.source, jobs), changesAsked: changesAskedOf("proposal", item) } });
    }
  }, options.storeFailed);

  read("feedback", "The feedback reports can't be read.", () => {
    const { reports, unread: skipped } = readFeedback(STATE_ROOT);
    for (const report of reports) {
      if (report.by.who === "agent" && report.state === "waiting") records.push({ kind: "feedback", record: { report, title: feedbackTitle(report.happened), expected: feedbackDigest(report) } });
    }
    for (const u of skipped) {
      unread.push({ source: "feedback", reason: u.id ? `The feedback report ${u.id} can't be shown: ${u.reason}.` : "The feedback reports can't be read." });
      if (!u.digest) options.storeFailed?.(); // not allowed: the right to read it can come back without a new date
    }
  }, options.storeFailed);

  read("roadmap", "The roadmaps can't be read.", () => {
    const taskOf = (ref: string) => { const t = tasks.find((t) => t.id === ref.toUpperCase() || t.key === ref.toUpperCase()); return t ? { id: t.id, project: projectKey(t.project) } : null; };
    const now = roadmapsNow(), roadmaps = loadRoadmaps(), r = roadmapOwnerActions(roadmaps, (slug) => loadRoadmap(slug, now), taskOf);
    if (r.unread.length && roadmaps.some(isRefused)) options.storeFailed?.();
    ownerActions = r.ownerActions;
    unread.push(...r.unread);
  }, options.storeFailed);

  if (wants("inbound")) {
    const inbound = options.inbound === "cached" ? cachedInbound(options.storeFailed) : await inboundRequests();
    records.push(...inbound.records.map((record) => ({ kind: "inbound" as const, record })));
    unread.push(...inbound.unread);
  }
  return { records, ownerActions, notices, unread, shared };
}

/** The canonical key of a project's label. projectResolver gives back a label it doesn't know; here that is no project. */
function projectKeys(settings: Parameters<typeof projectResolver>[0] & { projects: { key: string }[] }): (label: string | undefined) => string | null {
  const resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
  return (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
}

type Resolve = ReturnType<typeof taskResolver>;
/** Who asked, of a question or a round of them. */
type Asking = Pick<Decision, "asked_by" | "task_id" | "created">;
/** The id of the task that asked: the one bound when the question was asked (null: none then), else the one its ref names, as the answer finds it:
 *  without a time, none. undefined: a broken task file leaves it open. */
function askingId(q: Asking, resolve: Resolve): string | null | undefined {
  if (q.task_id !== undefined) return q.task_id;
  try {
    return resolve(q.asked_by.ref, q.created ?? "");
  } catch {
    return undefined;
  }
}
/** The task that asked, where it can be opened. */
export function taskOf(q: Asking, tasks: Task[], resolve: Resolve): Task | undefined {
  const id = askingId(q, resolve);
  return id ? tasks.find((t) => t.id === id && !t.broken) : undefined;
}
/** Why the task that asked can't be opened, where its answer is kept for it all the same or can't be saved; null: there is none. `tasks`: null when they can't be read. */
function lostTask(q: Decision, tasks: Task[] | null, resolve: Resolve, trashed: () => Task[]): "trash" | "unread" | "unsaved" | null {
  const id = askingId(q, resolve);
  if (id === undefined) return "unsaved";
  if (!id) return null;
  if (!tasks || tasks.some((t) => t.id === id)) return "unread";
  try {
    return trashed().some((t) => t.id === id) ? "trash" : null;
  } catch {
    return "unread";
  }
}

const reachOf = (fm: Record<string, unknown>): ReviewReach => ({
  always: fm.always === true, guard: fm.guard === "ask" || fm.guard === "deny" ? fm.guard : null, prompts: broadPrompts((fm.triggers as Partial<Triggers>).prompt ?? []),
});

/** What the advice to accept a candidate changes in the lesson that Accept writes, each with the edit its route takes for it,
 *  and the reach of the lesson once all of those are sent. Advised triggers replace all of the draft's, as they are stored
 *  and checked. The route has no field for folders, and none that takes a guard away: `send` is null, and the draft's stays. */
function advisedEdits(item: QueueItem) {
  const draft = item.suggestion?.action === "accept" ? item.suggestion.draft : undefined;
  if (!draft) return { edits: [], advised: null };
  const now = lessonFromCandidate(item), then = lessonFromCandidate(item, draft), { cwd, ...triggers } = then.fm.triggers as Partial<Triggers>;
  const text = (t: unknown) => Object.entries(t as Partial<Triggers>).map(([k, v]) => `${k}: ${v.join(", ")}`).join("; ") || "none";
  const field = (label: string, key: string, before: unknown, after: unknown) => ({ label, before: String(before ?? ""), value: String(after ?? ""), send: { [key]: after } as ReviewEdit["send"] });
  const sent = cwd || !Object.keys(triggers).length ? null : triggers, guard = then.fm.guard as "ask" | "deny" | undefined;
  const edits: ReviewEdit[] = [
    // Without an id of its own the lesson is named after its title, so a new title is sent with the id that is shown.
    { ...field("Title", "title", now.fm.title, then.fm.title), send: { title: then.fm.title, id: now.id } }, field("Summary", "summary", now.fm.summary, then.fm.summary), field("Lesson", "id", now.id, draft.id ? then.id : now.id),
    field("Category", "category", now.fm.category, then.fm.category), field("Severity", "severity", now.fm.severity, then.fm.severity),
    { ...field("Guard", "guard", now.fm.guard ?? "none", guard ?? "none"), send: guard ? { guard } : null }, field("Detail", "detail", item.draft.detail, draft.detail || item.draft.detail),
    { label: "Triggers", before: text(now.fm.triggers), value: text(then.fm.triggers), send: sent },
  ].filter((e) => e.before !== e.value).map(({ label, value, send }) => ({ label, value, send }));
  return { edits, advised: edits.length ? reachOf(lessonFromCandidate(item, { ...draft, guard, triggers: sent ?? undefined }).fm) : null };
}

const lessonText = (id: string): string | null => {
  try {
    return fs.readFileSync(path.join(WORKSPACE_ROOT, LESSONS_DIR, id, "README.md"), "utf8");
  } catch {
    return null;
  }
};
/** A lesson to merge into, bound to the text it has now; null when there is no such lesson, or agents don't get it any more. */
export function lessonTarget(id: unknown): ReviewTarget | null {
  const text = typeof id === "string" && ID_RE.test(id) ? lessonText(id) : null;
  if (typeof id !== "string" || text === null) return null;
  const { title, status } = parseFrontmatter(text) ?? {};
  if (status === "retired" || status === "superseded") return null;
  return { id, title: typeof title === "string" && title ? title : id, expected: shownDigest("lesson-target", text) };
}

export function askerOf(q: Pick<Decision, "asked_by">, task: Task | undefined, jobs: Set<string>, onLog?: (file: string) => void): ReviewAskedBy {
  const { kind, ref } = q.asked_by, name = lastPart(ref);
  if (kind === "job") return jobRef(name, jobs);
  if (kind === "task") return { kind, ref: name, label: task?.key ?? task?.id ?? name, href: task ? `/tasks?${new URLSearchParams({ task: task.id })}` : null };
  return sessionOf(ref, onLog);
}

/** A session by its id: its log's title and a link, else the plain id. */
export function sessionOf(id: string, onLog?: (file: string) => void): ReviewAskedBy {
  const logs = findSessionLogs(CONTENT_ROOT, { session_id: id }), log = logs.next().value as { path: string } | undefined, name = lastPart(id);
  // Only who wants every source pays for a look at every log.
  if (log && onLog) for (const { path } of [log, ...logs]) onLog(path);
  return (log && sessionRef(log.path, id)) || { kind: "session", ref: name, label: name, href: null };
}

/** The jobs there are now, so that only one of them gets a link. */
export function jobNames(): Set<string> {
  try {
    return new Set(discoverJobDefinitions(ROOT, WORKSPACE_ROOT).jobs.map((j) => j.name));
  } catch {
    return new Set(); // none is known then, so none gets a link
  }
}

/** Who asked a round, and its project, for its own page. What can't be read leaves a plain name. */
export function askedOf(round: Pick<Round, "asked_by" | "created" | "project">): { askedBy: ReviewAskedBy; project: string | null } {
  const store = taskStore();
  let task: Task | undefined, project: string | null = null;
  try {
    task = round.asked_by.kind === "task" ? taskOf(round, store.list(), taskResolver(store)) : undefined;
    project = projectKeys(store.settings())(round.project ?? task?.project);
  } catch { /* said above */ }
  return { askedBy: askerOf(round, task, round.asked_by.kind === "job" ? jobNames() : new Set()), project };
}

/** What stands behind the last "/" or "\": "asked by" never shows a path. */
const lastPart = (ref: string) => ref.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

/** A job, with a link, only when there is one of that name now; else the plain name (a skill's report, a job that is gone). */
const jobRef = (name: string, jobs: Set<string>): ReviewAskedBy => jobs.has(name)
  ? { kind: "job", ref: name, label: name, href: `/system?${new URLSearchParams({ job: name })}` } : { kind: "source", ref: name, label: name, href: null };

/** A session from its log folder: the log's title, and a link when the log names one session and where it ran. */
export function sessionRef(file: string, id?: string): ReviewAskedBy | null {
  const folder = parseSessionPath(file);
  if (!folder) return null;
  let text = "";
  try {
    text = fs.readFileSync(path.join(CONTENT_ROOT, folder.rel, "summary.md"), "utf8");
  } catch { /* the folder's name stands for it */ }
  const ids = sessionIdsInHead(text), where = parseFrontmatter(text)?.harness;
  const ref = id ?? (ids.length === 1 ? ids[0] : undefined);
  return {
    kind: "session", ref: ref ?? folder.name, label: /^# (.+)$/m.exec(text)?.[1].trim() || folder.name,
    href: ref && ids.length === 1 && typeof where === "string" && where ? `/sessions?${new URLSearchParams({ session: `${where}:${ref}` })}` : null,
  };
}

const SOURCE_LABEL: Record<string, string> = { facts: "Session records", memory: "A memory file", migration: "Known issues and notes" };
/** Where a candidate or an idea was found: a session's log, a job's report, or another source. */
export function sourceOf(source: QueueItem["source"], jobs: Set<string>): ReviewAskedBy {
  const file = source.path.replaceAll("\\", "/"), session = sessionRef(file);
  if (session) return session;
  const job = /^(?:content\/)?ops-runs\/([^/]+)\//.exec(file)?.[1];
  return job ? jobRef(job, jobs) : { kind: "source", ref: lastPart(source.kind ?? "source"), label: SOURCE_LABEL[source.kind] ?? (lastPart(file) || "Another source"), href: null };
}

function changedAt(file: string): string | null {
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return null; // a removal has no file
  }
}

/** A folder that isn't there is empty, also where a file has its name. One that can't be opened would look the same in the set, so that set isn't offered. */
function mustOpen(dir: string): void {
  try {
    fs.readdirSync(dir);
  } catch (e) {
    if (!["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
  }
}

function pausedNotice(kind: ReviewNotice["kind"], damaged: boolean, route: string, body: { expected: Record<string, string> } & Record<string, unknown>, set: ReviewSet): ReviewNotice {
  const n = set.approve.length;
  // An empty set can be approved, too: only then each later one waits here by itself, and each that was left out. Lessons are paused only where there are some.
  const effect = n ? `Approves the ${n === 1 ? "one shown and starts delivering it" : `${n} shown and starts delivering them`}.` : "Nothing is there to deliver yet. From then on each new one waits here for its own approval.";
  return {
    id: kind === "lesson" ? "lessons-paused" : "activation-paused", kind, ...pausedWords(kind, damaged), set,
    state: { word: damaged ? "Approval record damaged" : "Not approved yet", role: "warn" },
    actions: n || kind === "activation" || set.waiting.length ? [{ id: "approve-current", label: "Approve current set", effect: `${effect}${damaged ? " The damaged record is kept beside the new one." : ""}`, risk: null, primary: true, needs: ["confirm"], call: { method: "POST", path: route, body } }] : [],
  };
}

/** What says that whole sources may be missing. A source that a module declares and that was refused, or whose module can't be read, isn't
 *  listed at all, so it isn't among those that failed. */
export function missingSources(): ReviewUnread[] {
  const reason = sourcesShut() ?? (contributions().sourcesUnread ? SOURCE_GAPS.module : null);
  return reason ? [{ source: "inbound", reason }] : [];
}

/** The rows an Inbound provider marked as a decision request. A provider that fails is named; when the feed itself
 *  doesn't answer, what the caches know is listed, without a link (a cached request holds none). */
async function inboundRequests(): Promise<{ records: InboundRecord[]; unread: ReviewUnread[] }> {
  const unread: ReviewUnread[] = [];
  try {
    unread.push(...missingSources());
    const feed = await withDeadline("Inbound feed", buildInboundFeed(), INBOUND_WAIT_MS);
    const records = new Map<string, InboundRecord>();
    // Before and after: a right may go or come back while the sources answer.
    unread.push(...missingSources().filter((now) => !unread.some((u) => u.reason === now.reason)));
    for (const { id, label } of feed.tabs) {
      const source = feed.sources[id];
      if (source?.error) unread.push({ source: "inbound", reason: `${label} can't be read.` });
      for (const r of source?.rows ?? []) {
        if (r.id && r.decision && !r.archived && !records.has(r.id)) records.set(r.id, { source: id, sourceLabel: label, key: r.key, title: r.title ?? "", ask: r.decision.label, url: r.url ?? null, activityAt: r.age_iso ?? null, type: r.type });
      }
    }
    return { records: [...records.values()], unread };
  } catch {
    unread.push({ source: "inbound", reason: "Inbound didn't answer: only requests that were loaded before are listed." });
  }
  try {
    return { unread, records: cachedRecords(inboundCachedDecisions()) };
  } catch {
    return { records: [], unread };
  }
}

/** What the caches know, without a link (a cached request holds none). */
function cachedRecords(cached: ReturnType<typeof inboundCachedDecisions>): InboundRecord[] {
  return cached.items.flatMap((i) => {
    const id = parseInboundDecisionId(i.key);
    return id ? [{ ...id, sourceLabel: i.where, title: i.title, ask: i.word, url: null, activityAt: i.when }] : [];
  });
}

/** For a caller that never waits for the feed: a tab that isn't loaded yet, or failed, is named. */
function cachedInbound(failed?: () => void): { records: InboundRecord[]; unread: ReviewUnread[] } {
  try {
    const missing = missingSources(), cached = inboundCachedDecisions();
    // Each entry is "<label>: <why>", and the why may hold a path.
    const unread = cached.unchecked.map((u) => ({ source: "inbound" as const, reason: `${u.split(": ")[0]} ${u.endsWith(": not loaded yet") ? "isn't loaded yet" : "can't be read"}.` }));
    return { records: cachedRecords(cached), unread: [...missing, ...unread] };
  } catch {
    failed?.();
    return { records: [], unread: [{ source: "inbound", reason: "Inbound's cache can't be read." }] };
  }
}
