import "server-only";

// The reads behind the Review page's one list (lib/review-queue.ts has what an item says and offers). This file
// only reads: no answer, approval, rejection or write of a store is made or imported here, and the review queue's
// self-test pins that (scripts/review-queue-route.selftest.ts). Readers it shares with other pages write as they do
// there: the lessons' parse cache (.dodd/lessons/index.json) when a lesson file changed, the roadmaps, which delete
// the presence records of sessions last seen over 24 hours ago, and the Inbound sources, which refresh their caches
// (the GitHub pack asks `gh` and writes .dodd/cache/github-inbound.json).
// Each store is read once per call, and one that can't be read is named in `unread` by a fixed sentence (a
// store's own error may hold a path), so an empty list is never read as "nothing waiting".

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { answerPreconditionOf, findSessionLogs, projectResolver, readDecisions, shownQuestionDigest, taskResolver, type Decision, type Task } from "@dodd/tasks";
import { discoverJobDefinitions, loadWorkspaceConfig } from "@dodd/jobs";
import { currentSetPreview as lessonSet, heldOrder, ID_RE, lessonFromCandidate, LESSONS_DIR, parseFrontmatter, readQueue, shownDigest, validateLesson, type QueueItem } from "@dodd/lessons";
import { parseSessionPath, sessionIdsInHead } from "@dodd/lessons/session-roots";
import { currentSetPreview as activationSet } from "@dodd/activation";
import { parseInboundDecisionId } from "@dodd/core-lib/inbound-contract";
import { CONTENT_ROOT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { buildInboundFeed, inboundCachedDecisions } from "@/lib/data/inbound";
import { getProposalsState } from "@/lib/data/proposals";
import { loadRoadmap, loadRoadmaps } from "@/lib/data/roadmaps";
import { taskStore } from "@/lib/data/tasks";
import { readReviewInput } from "@/lib/review-reader";
import { isStaging } from "@/lib/staging";
import { buildReviewQueue, isAnswer, roadmapOwnerActions, type InboundRecord, type ReviewAskedBy, type ReviewNotice, type ReviewOwnerAction, type ReviewQueue, type ReviewRecord, type ReviewTarget, type ReviewUnread } from "@/lib/review-queue";

/** How long the list waits for the Inbound feed: a provider that hangs can't hold the page longer than this. */
const INBOUND_WAIT_MS = 8_000;

/** Everything that waits for the owner. `inbound: "cached"` never waits for the feed; `shared` is a caller's own
 *  read of the Review input, so it isn't read twice; `storeFailed` is told when a whole store couldn't be read
 *  (not one damaged record), so a caller doesn't keep the result; `itemsOnly` leaves out what is never counted:
 *  the roadmaps' owner actions and the notices of a paused approval, which are slow to read; `onSource` is told the
 *  content path an item was found in, by item id. */
export async function loadReviewQueue(options: { inbound?: "cached"; shared?: ReturnType<typeof readReviewInput>; storeFailed?: () => void; itemsOnly?: boolean; onSource?: (id: string, file: string) => void } = {}): Promise<ReviewQueue> {
  const records: ReviewRecord[] = [], unread: ReviewUnread[] = [], notices: ReviewNotice[] = [];
  let ownerActions: ReviewOwnerAction[] = [];
  /** One store, or one record of it. What fails is named, and the others are still read. */
  const read = (source: ReviewUnread["source"], reason: string, run: () => void, failed?: () => void) => {
    try {
      run();
    } catch {
      unread.push({ source, reason });
      failed?.();
    }
  };

  const store = taskStore();
  let tasks: Task[] = [];
  let projectKey: (label: string | undefined) => string | null = () => null;
  try {
    const settings = store.settings();
    if (settings.error) unread.push({ source: "project", reason: "The projects' settings can't be read in full, so an item may show no project." });
    const resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    // projectResolver gives back a label it doesn't know; here that is no project.
    projectKey = (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
    tasks = store.list();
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

  read("question", "The questions can't be read.", () => {
    const { decisions, unread: skipped } = readDecisions(STATE_ROOT, { open: true });
    const resolveTask = taskResolver(store);
    for (const q of decisions.filter((d) => !d.answer && !d.withdrawn)) {
      read("question", `The question ${q.id} can't be read.`, () => {
        const task = q.asked_by.kind === "task" ? taskOf(q, tasks, resolveTask) : undefined;
        records.push({ kind: "question", record: { question: q, expected: answerPreconditionOf(q), shown: shownQuestionDigest(q), requestId: randomUUID(), askedBy: askerOf(q, task, jobs, options.onSource && ((file) => options.onSource!(`question:${q.id}`, file))), jobsUnread, project: projectKey(task?.project) } });
        if (!q.options.every(isAnswer)) unread.push({ source: "question", reason: `The question ${q.id} has an answer that isn't valid text; that answer isn't offered.` });
      });
    }
    for (const u of skipped) unread.push({ source: "question", reason: `The question ${u.id} can't be shown: ${u.reason}.` });
  }, options.storeFailed);

  const shared = options.shared ?? readReviewInput(WORKSPACE_ROOT);
  unread.push(...shared.unread);
  read("candidate", "The lesson candidates can't be read.", () => {
    const staging = isStaging(), lessonsOn = shared.lessons?.on ?? false; // unknown: promise no approval
    const { items } = readQueue(WORKSPACE_ROOT);
    const add = (item: QueueItem, held: boolean) => read("candidate", "A lesson candidate can't be read.", () => {
      const { id, fm } = lessonFromCandidate(item), same = lessonTarget(id);
      options.onSource?.(`candidate:${item.cid}`, item.source.path);
      records.push({ kind: "candidate", record: {
        item, expected: shownDigest("candidate", item), held, exists: same !== null, target: same ?? (item.suggestion?.action === "merge" ? lessonTarget(item.suggestion.target) : null),
        valid: !validateLesson(fm, id).errors.length, always: fm.always === true, guard: fm.guard === "ask" || fm.guard === "deny" ? fm.guard : null,
        staging, lessonsOn, askedBy: sourceOf(item.source, jobs),
      } });
    });
    for (const item of items) if (item.status === "pending") add(item, false);
    for (const item of heldOrder(items)) add(item, true);
  }, options.storeFailed);

  for (const update of shared.updates) records.push({ kind: "update", record: { update, project: projectKey(update.project) ?? update.project } });
  for (const review of shared.lessons?.approvals ?? []) records.push({ kind: "lesson", record: { review, changedAt: changedAt(path.join(WORKSPACE_ROOT, LESSONS_DIR, review.id, "README.md")) } });
  const paused = shared.lessons?.paused ?? 0;
  if (paused && !options.itemsOnly) {
    read("lesson", "The set of lessons to approve can't be read.", () => {
      const expected = Object.fromEntries(lessonSet(WORKSPACE_ROOT).approve.map((l) => [l.id, l.digest]));
      notices.push(pausedNotice("lesson", paused < 0, "/api/lessons", { action: "approve-current", expected, confirmed: true }));
    }, options.storeFailed);
  }
  // With the items only there is no notice to say it, so a damaged approval record is named as unread.
  if (paused < 0 && options.itemsOnly) unread.push({ source: "lesson", reason: "The record of approved lessons is damaged or can't be read." });
  const act = shared.activation;
  if (act?.status === "corrupt" && options.itemsOnly) unread.push({ source: "activation", reason: "The record of approved skills, checks and apps is damaged or can't be read." });
  if (act?.status === "ok") {
    // An app's and a check's key name their project: view:<project>/app, check:<project>/<name>.
    for (const group of act.groups) records.push({ kind: "activation", record: { group, project: projectKey(/^(?:view|check):([^/]+)\//.exec(group.group)?.[1]) } });
  } else if (act && !options.itemsOnly) {
    read("activation", "The set of skills, checks and apps to approve can't be read.", () => {
      const expected = Object.fromEntries(activationSet(WORKSPACE_ROOT).approve.map((g) => [g.group, g.digest]));
      notices.push(pausedNotice("activation", act.status === "corrupt", "/api/activation", { action: "approve-current", expected, confirmed: true, replaceDamaged: act.status === "corrupt" }));
    }, options.storeFailed);
  }

  read("proposal", "The ideas from sessions can't be read.", () => {
    const { pending, sent, repo: posts, instance } = getProposalsState();
    const repo = isStaging() ? null : posts; // a staging copy posts nothing
    for (const item of pending) {
      const s = item.suggestion, other = s?.action === "merge" ? [...pending, ...sent].find((i) => i.cid === s.target && i !== item) : undefined;
      const target = other ? { id: other.cid, title: other.draft.title, expected: shownDigest("proposal-target", other) } : null;
      options.onSource?.(`proposal:${item.cid}`, item.source.path);
      records.push({ kind: "proposal", record: { item, expected: shownDigest("proposal", item), repo, work: instance?.kind === "work", target, askedBy: sourceOf(item.source, jobs) } });
    }
  }, options.storeFailed);

  if (!options.itemsOnly) read("roadmap", "The roadmaps can't be read.", () => {
    const taskId = (ref: string) => tasks.find((t) => t.id === ref.toUpperCase() || t.key === ref.toUpperCase())?.id ?? null;
    const r = roadmapOwnerActions(loadRoadmaps(), loadRoadmap, taskId);
    ownerActions = r.ownerActions;
    unread.push(...r.unread);
  });

  const inbound = options.inbound === "cached" ? cachedInbound(options.storeFailed) : await inboundRequests();
  records.push(...inbound.records.map((record) => ({ kind: "inbound" as const, record })));
  unread.push(...inbound.unread);

  return buildReviewQueue({ records, ownerActions, notices, unread });
}

/** The task that asked: the one bound when the question was asked (null: none then), else the one its ref names. */
function taskOf(q: Decision, tasks: Task[], resolve: ReturnType<typeof taskResolver>): Task | undefined {
  let id = q.task_id;
  if (id === undefined) {
    try {
      id = resolve(q.asked_by.ref, q.created);
    } catch {
      id = null; // a broken task file leaves it open: say nothing rather than guess
    }
  }
  return id ? tasks.find((t) => t.id === id && !t.broken) : undefined;
}

/** A lesson to merge into, bound to the text it has now; null when there is no such lesson. */
function lessonTarget(id: unknown): ReviewTarget | null {
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  let text: string;
  try {
    text = fs.readFileSync(path.join(WORKSPACE_ROOT, LESSONS_DIR, id, "README.md"), "utf8");
  } catch {
    return null;
  }
  const title = parseFrontmatter(text)?.title;
  return { id, title: typeof title === "string" && title ? title : id, expected: shownDigest("lesson-target", text) };
}

function askerOf(q: Decision, task: Task | undefined, jobs: Set<string>, onLog?: (file: string) => void): ReviewAskedBy {
  const { kind, ref } = q.asked_by, name = lastPart(ref);
  if (kind === "job") return jobRef(name, jobs);
  if (kind === "task") return { kind, ref: name, label: task?.key ?? task?.id ?? name, href: task ? `/tasks?${new URLSearchParams({ task: task.id })}` : null };
  const logs = findSessionLogs(CONTENT_ROOT, { session_id: ref }), log = logs.next().value as { path: string } | undefined;
  // Only who wants every source pays for a look at every log.
  if (log && onLog) for (const { path } of [log, ...logs]) onLog(path);
  return (log && sessionRef(log.path, ref)) || { kind, ref: name, label: name, href: null };
}

/** What stands behind the last "/" or "\": "asked by" never shows a path. */
const lastPart = (ref: string) => ref.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

/** A job, with a link, only when there is one of that name now; else the plain name (a skill's report, a job that is gone). */
const jobRef = (name: string, jobs: Set<string>): ReviewAskedBy => jobs.has(name)
  ? { kind: "job", ref: name, label: name, href: `/system?${new URLSearchParams({ job: name })}` } : { kind: "source", ref: name, label: name, href: null };

/** A session from its log folder: the log's title, and a link when the log names one session and where it ran. */
function sessionRef(file: string, id?: string): ReviewAskedBy | null {
  const folder = parseSessionPath(file);
  if (!folder) return null;
  let text = "";
  try {
    text = fs.readFileSync(path.join(CONTENT_ROOT, folder.rel, "summary.md"), "utf8");
  } catch { /* the folder's name stands for it */ }
  const ids = sessionIdsInHead(text.slice(0, 4096)), where = parseFrontmatter(text)?.harness;
  const ref = id ?? (ids.length === 1 ? ids[0] : undefined);
  return {
    kind: "session", ref: ref ?? folder.name, label: /^# (.+)$/m.exec(text)?.[1].trim() || folder.name,
    href: ref && ids.length === 1 && typeof where === "string" && where ? `/sessions?${new URLSearchParams({ session: `${where}:${ref}` })}` : null,
  };
}

const SOURCE_LABEL: Record<string, string> = { facts: "Session records", memory: "A memory file", migration: "Known issues and notes" };
/** Where a candidate or an idea was found: a session's log, a job's report, or another source. */
function sourceOf(source: QueueItem["source"], jobs: Set<string>): ReviewAskedBy {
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

function pausedNotice(kind: ReviewNotice["kind"], damaged: boolean, route: string, body: { expected: Record<string, string> } & Record<string, unknown>): ReviewNotice {
  const what = kind === "lesson" ? "Lessons are" : "Activation is", n = Object.keys(body.expected).length;
  const effect = kind === "lesson" ? "Agents get no lesson until you approve the current set." : "Skills, checks and apps aren't delivered until you approve the current set.";
  return {
    id: kind === "lesson" ? "lessons-paused" : "activation-paused", kind, title: `${what} paused on this machine`, effect,
    state: { word: damaged ? "Approval record damaged" : "Not approved yet", role: "warn" },
    actions: n ? [{ id: "approve-current", label: "Approve current set", effect: `Approves the ${n} shown and starts delivering them.`, primary: true, needs: ["confirm"], call: { method: "POST", path: route, body } }] : [],
  };
}

/** The rows an Inbound provider marked as a decision request. A provider that fails is named; when the feed itself
 *  doesn't answer, what the caches know is listed, without a link (a cached request holds none). */
async function inboundRequests(): Promise<{ records: InboundRecord[]; unread: ReviewUnread[] }> {
  const unread: ReviewUnread[] = [];
  try {
    const feed = await withDeadline("Inbound feed", buildInboundFeed(), INBOUND_WAIT_MS);
    const records = new Map<string, InboundRecord>();
    for (const { id, label } of feed.tabs) {
      const source = feed.sources[id];
      if (source?.error) unread.push({ source: "inbound", reason: `${label} can't be read.` });
      for (const r of source?.rows ?? []) {
        if (r.id && r.decision && !r.archived && !records.has(r.id)) records.set(r.id, { source: id, sourceLabel: label, key: r.key, title: r.title ?? "", ask: r.decision.label, url: r.url ?? null, activityAt: r.age_iso ?? null });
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
    return id ? [{ ...id, sourceLabel: i.where ?? id.source, title: i.title, ask: i.word, url: null, activityAt: i.when }] : [];
  });
}

/** For a caller that never waits for the feed: a tab that isn't loaded yet, or failed, is named. */
function cachedInbound(failed?: () => void): { records: InboundRecord[]; unread: ReviewUnread[] } {
  try {
    const cached = inboundCachedDecisions();
    // Each entry is "<label>: <why>", and the why may hold a path.
    const unread = cached.unchecked.map((u) => ({ source: "inbound" as const, reason: `${u.split(": ")[0]} ${u.endsWith(": not loaded yet") ? "isn't loaded yet" : "can't be read"}.` }));
    return { records: cachedRecords(cached), unread };
  } catch {
    failed?.();
    return { records: [], unread: [{ source: "inbound", reason: "Inbound's cache can't be read." }] };
  }
}
