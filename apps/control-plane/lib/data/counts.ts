import "server-only";

// The reads behind the shared counter (@dodd/tasks/counts) and GET /api/counts. It writes nothing of its own. A
// source that can't be read is named by a fixed sentence (a store's own error may hold a path), never read as empty.
//
// Every page will ask for this, so what is slow is kept until a file it came from changes, and at most 30 seconds,
// with no timer: the waiting items. Reading them again gives the turn back between its sources, and the longest (the
// knowledge updates) between its pieces. Tasks are read through the store, which reads a file again only when its
// dates change, and the job runs are one query. Inbound is never waited for: what its caches hold counts.

import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { cache } from "react";
import { projectResolver, readActivity, readDecisions, type Decision, type Task } from "@dodd/tasks";
import { buildCounts, COUNT_DAYS, type CountJob, type Counts, type CountsInput, type CountsUnread, type CountWaiting } from "@dodd/tasks/counts";
import { readFeedback } from "@dodd/tasks/feedback";
import { closedSince } from "@dodd/tasks/round-model";
import { readRounds } from "@dodd/tasks/rounds";
import { readProposals, readQueue } from "@dodd/lessons";
import { effectiveJob, isJobEnabled, workspaceConfigError } from "@dodd/jobs";
import { createProjectContextService, type ProjectContextService } from "@dodd/project-context";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { contextHeads } from "@/lib/data/context-heads";
import { inboundCachedDecisions } from "@/lib/data/inbound";
import { keepUpdates, keptUpdates } from "@/lib/data/kept-updates";
import { loadReviewQueue, missingSources } from "@/lib/data/review-queue";
import { tasksOfPage, taskStore, workspaceTimeZone } from "@/lib/data/tasks";
import { runningService } from "@/lib/jobs";
import { isOpen, type ReviewInput } from "@/lib/review-index";
import { waitingOf, type ReviewOwnerAction, type ReviewQueueItem } from "@/lib/review-queue";
import { readReviewInput, reviewStamp, UPDATE_LIMIT } from "@/lib/review-reader";

const DAY_MS = 86_400_000;
/** Lets other requests and the scheduler run before the next piece of work. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Every number the owner sees, as of `now`. */
export async function loadCounts(now = new Date()): Promise<Counts> {
  const tasks = readTasks();
  await turn();
  const waiting = await cachedWaiting(now.getTime());
  return buildCounts({ now, zone: workspaceTimeZone(), ...tasks, waiting: waiting.source, jobs: readJobs(now) });
}

/** The same for the parts of one page, which then show the same numbers. */
export const countsOfPage = cache(() => loadCounts());

/** The time before which nothing counted can have ended: the days shown, and two more. */
const windowStart = (now: Date) => new Date(now.getTime() - (COUNT_DAYS + 2) * DAY_MS).toISOString();

/** The store takes a tasks folder it may not look at for none, which would count as 0. Only a missing one is empty. */
export function tasksOpen(): void {
  try {
    readdirSync(join(CONTENT_ROOT, "tasks"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function readTasks(): Pick<CountsInput, "tasks" | "projects" | "projectOf"> {
  try {
    tasksOpen();
    const store = taskStore(), settings = store.settings();
    return { tasks: { items: tasksOfPage() }, projects: settings.projects.map((p) => p.key), projectOf: projectResolver(settings) };
  } catch {
    return { tasks: { items: null, unread: [{ source: "tasks", reason: "The tasks can't be read." }] } };
  }
}

function readJobs(now: Date): CountsInput["jobs"] {
  try {
    const service = runningService();
    // Which jobs are on stands in this file, so without it nobody knows which of them count.
    if (workspaceConfigError(service)) return { items: null, unread: [{ source: "jobs", reason: "dodd.config.yaml can't be used, so it isn't known which jobs are on or failing. Correct the file, then retry." }] };
    const runs = new Map<string, CountJob["runs"][number][]>();
    // A run that started before the window may have ended inside it.
    for (const r of service.store.runsForCounts(windowStart(now))) {
      const list = runs.get(r.jobName) ?? [];
      list.push(r);
      runs.set(r.jobName, list);
    }
    const items = service.jobs.map((defined): CountJob => {
      const job = effectiveJob(service, defined);
      return { job: job.name, label: job.display?.name ?? job.name, enabled: job.managedBy === "jobs" && isJobEnabled(service, job), runs: runs.get(job.name) ?? [] };
    });
    // A job whose definition doesn't load is in no list, so the count may be short.
    return { items, unread: service.errors.length ? [{ source: "jobs", reason: "A job's definition can't be read." }] : [] };
  } catch {
    return { items: null, unread: [{ source: "jobs", reason: "The job runs can't be read." }] };
  }
}

// ---- waiting

/** The queue's open items as the read found them; `foundIn`: the content paths of an item's sources, by item id. */
interface OpenItems { items: ReviewQueueItem[]; ownerActions: ReviewOwnerAction[]; foundIn: ReadonlyMap<string, string[]>; unread: CountsUnread[] }

/** `failed`: a whole source, a task file or a mission's sessions couldn't be read, so the next call reads again. */
interface Waiting { source: CountsInput["waiting"]; open: OpenItems; failed: boolean }

/** Not every write shows in the stamp (another file of a skill or an app, a new project.yaml), so a result is read
 *  again after this long. Checked when somebody asks: there is no timer. */
const MAX_AGE_MS = 30_000;
/** A file written this shortly before a read may change again under the same date, as in lib/review-index.ts. */
const SETTLE_MS = 2_000;
/** What the lesson hooks write all day in their folder. Nothing that waits is read from it. */
const HOOK_STATE = new Set(["fired.jsonl", "sessions"]);

/** The kinds that never have a project: one that is missing makes no project's number short. */
const NO_PROJECT = new Set(["inbound", "lesson", "candidate", "proposal", "feedback"]);

/** One read, going or done. `files` are the update sources it met, `dates` theirs: they are known only after it. */
interface Kept { run: Promise<Waiting>; at: number; key: string; trusted: boolean; pending: boolean; failed: boolean; files: string[]; dates: string }
let kept: Kept | null = null;

const mtime = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};
const entries = (dir: string) => {
  try {
    return readdirSync(dir).map((name) => join(dir, name));
  } catch {
    return [];
  }
};

/** What the waiting items are read from: the Review lists' own stamp, the task files, the folders of the other stores
 *  (a store replaces a file to write it, which changes its folder's date), and what Inbound's caches hold. */
function waitingStamp() {
  const review = reviewStamp(WORKSPACE_ROOT);
  const tasks = join(CONTENT_ROOT, "tasks");
  const folders = ["decisions", "lessons", "proposals"].map((d) => join(STATE_ROOT, d));
  const stored = folders.flatMap(entries).filter((f) => !HOOK_STATE.has(basename(f)));
  // A feedback report is a folder of its own, and keeping it changes the file inside.
  const feedback = join(STATE_ROOT, "feedback");
  stored.push(feedback, ...entries(feedback).map((dir) => join(dir, "report.json")));
  // Their owner actions. A file they read from elsewhere shows after MAX_AGE_MS.
  const roadmaps = join(CONTENT_ROOT, "roadmaps");
  stored.push(roadmaps, ...entries(roadmaps).flatMap((dir) => [dir, ...entries(dir), ...entries(join(dir, "streams"))]));
  const times = [tasks, ...entries(tasks), join(WORKSPACE_ROOT, "dodd.config.yaml"), ...folders, ...stored].map(mtime);
  let inbound = "";
  try {
    // With why sources may be missing: a right to read goes and comes back without a new date.
    inbound = JSON.stringify([inboundCachedDecisions(), missingSources()]);
  } catch { /* the read names it */ }
  return { key: `${review.key}|${times.join(",")}|${inbound}`, newest: Math.max(review.newest, ...times) };
}

/** Task files that can't be opened, by the word the file system gives. The right to read one can come back without a
 *  new date, so nothing read meanwhile is kept. A damaged one gets a new date with its repair. */
export const someRefused = (tasks: readonly Task[]) => tasks.some((t) => /^E[A-Z]+: /.test(t.broken ?? ""));

/** The missions whose session logs can't be looked at: what their sessions ask is then missing at the mission. */
function shutSessions(): CountsUnread[] {
  const root = join(CONTENT_ROOT, "missions");
  return entries(root).flatMap((mission) => {
    try {
      const dir = join(mission, "sessions"), [one] = readdirSync(dir);
      if (one) statSync(join(dir, one)); // it can be listed, and still be shut
      return [];
    } catch (error) {
      // No sessions yet, or a file beside the missions.
      return ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "") ? [] : [{ source: "mission", reason: `The sessions of the mission ${basename(mission)} can't be read.` }];
    }
  });
}

const dates = (files: string[]) => files.map((f) => mtime(join(CONTENT_ROOT, f)));

/** The read that is going, or the last one while no file it came from looks changed: never one older than 30
 *  seconds, and a done one never with a source that failed. */
function cachedWaiting(now: number): Promise<Waiting> {
  const { key, newest } = waitingStamp(), last = kept;
  if (last && last.key === key && Math.abs(now - last.at) < MAX_AGE_MS
    && (last.pending || (last.trusted && !last.failed && dates(last.files).join() === last.dates))) return last.run;
  const next = { at: now, key, trusted: newest < Date.now() - SETTLE_MS, pending: true, failed: false, files: [], dates: "" } as Omit<Kept, "run"> as Kept;
  next.run = readWaiting(new Date(now), next).then((w) => {
    next.pending = false;
    next.failed = w.failed;
    return w;
  });
  kept = next;
  return next.run;
}

/** The knowledge updates, listed in short pieces, as the reader takes them. What fails is thrown to it, which names it. */
async function listUpdates(): Promise<Pick<ProjectContextService, "listAllUpdates">> {
  try {
    const startedAt = Date.now();
    const listed = keptUpdates(WORKSPACE_ROOT, "all") ?? keepUpdates(WORKSPACE_ROOT, "all", await createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).listAllUpdatesAsync({ limit: UPDATE_LIMIT, heads: contextHeads }), startedAt);
    return { listAllUpdates: () => listed };
  } catch (error) {
    return { listAllUpdates: () => { throw error; } };
  }
}

/** The open items behind the waiting numbers, from the same kept read (lib/data/ties.ts). */
export async function loadOpenItems(now = new Date()): Promise<OpenItems> {
  return (await cachedWaiting(now.getTime())).open;
}

async function readWaiting(now: Date, into: Kept): Promise<Waiting> {
  const unread: CountsUnread[] = [];
  const started = Date.now();
  try {
    let failed = false;
    // Read once for both: the queue lists what waits, and only this read still has the applied updates.
    const shared = readReviewInput(WORKSPACE_ROOT, await listUpdates());
    into.files = [...new Set(shared.updates.flatMap((u) => u.paths))];
    const times = dates(into.files);
    into.dates = times.join();
    if (Math.max(0, ...times) >= started - SETTLE_MS) into.trusted = false;
    await turn();
    const foundIn = new Map<string, string[]>();
    const queue = await loadReviewQueue({ inbound: "cached", shared, itemsOnly: true, storeFailed: () => { failed = true; }, onSource: (id, file) => foundIn.set(id, [...(foundIn.get(id) ?? []), file.replaceAll("\\", "/")]) });
    const open: CountWaiting[] = waitingOf(queue);
    unread.push(...queue.unread);
    await turn();
    const closed = closedWaiting(shared, now, unread);
    await turn();
    const shut = shutSessions();
    // Lesson changes, activation, Inbound and rejected feedback reports keep nothing of what is closed.
    const named = unread.map((u) => (NO_PROJECT.has(u.source) ? { ...u, elsewhere: true } : u));
    return { source: { items: [...open, ...closed.items], unread: named, dropsClosed: true }, open: { items: queue.items, ownerActions: queue.ownerActions, foundIn, unread: [...queue.unread, ...shut] }, failed: failed || shared.failed || closed.failed || shut.length > 0 };
  } catch {
    const reason = "What waits for you can't be read.";
    return { source: { items: null, unread: [{ source: "waiting", reason }] }, open: { items: [], ownerActions: [], foundIn: new Map(), unread: [{ source: "review", reason }] }, failed: true };
  }
}

/** What waited and was closed, from the stores that keep both times. Where a store keeps only the last change, the
 *  closing is the earliest time that is known: a past day may miss an item, but doesn't count it for longer. */
function closedWaiting(shared: ReviewInput, now: Date, unread: CountsUnread[]): { items: CountWaiting[]; failed: boolean } {
  const out: CountWaiting[] = [];
  let failed = false;
  const read = (source: string, reason: string, run: () => void) => {
    try {
      run();
    } catch {
      unread.push({ source, reason });
      failed = true;
    }
  };
  let tasks: Task[] = [];
  let projectKey = (label: string | undefined): string | null => label ?? null;
  try {
    const store = taskStore(), settings = store.settings(), resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    projectKey = (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
    tasks = store.list();
    failed = Boolean(settings.error) || someRefused(tasks); // the right to read settings.yaml can come back without a new date too
  } catch { failed = true; /* named with the tasks: a question then has no project */ }

  read("question", "Past questions can't be read.", () => {
    const closed = readDecisions(STATE_ROOT).decisions.filter((q) => q.answer?.at ?? q.withdrawn?.at);
    const first = firstAnswers(closed, now);
    for (const q of closed) {
      const last = (q.answer?.at ?? q.withdrawn?.at)!, logged = first.get(q.id);
      // The task bound when it was asked (null: none then), else the one its answer went to, else the one its ref names.
      const ref = q.task_id !== undefined ? q.task_id : q.answer?.task_id !== undefined ? q.answer.task_id : q.asked_by.ref;
      const task = q.asked_by.kind === "task" ? tasks.find((t) => t.id === ref || t.key === ref) : undefined;
      out.push({ kind: "question", project: projectKey(task?.project), opened: q.created, closed: logged && logged < last ? logged : last, decided: Boolean(q.answer) && !q.withdrawn });
    }
    // A round is one item, and waited until its last question was answered or taken back. It stands in the same folder, so one that can't be read is named once.
    for (const r of readRounds(STATE_ROOT).rounds) {
      const closed = closedSince(r);
      if (!closed) continue;
      const task = r.asked_by.kind === "task" ? tasks.find((t) => t.id === r.asked_by.ref || t.key === r.asked_by.ref) : undefined;
      out.push({ kind: "round", project: projectKey(r.project ?? task?.project), opened: r.created, closed, decided: r.questions.some((q) => q.answer) });
    }
  });
  read("candidate", "Past lesson candidates can't be read.", () => {
    for (const c of readQueue(WORKSPACE_ROOT).items) {
      // An expired one waited until it expired, unless it was only held back and never offered.
      const closed = c.decidedAt ?? (c.status === "expired" && c.expiredFrom !== "deferred" ? c.expiredAt : undefined);
      if (closed) out.push({ kind: "candidate", project: null, opened: c.admittedAt ?? c.reopenedAt ?? c.created, closed, decided: Boolean(c.decidedAt) });
    }
  });
  read("proposal", "Past ideas can't be read.", () => {
    for (const p of readProposals(WORKSPACE_ROOT).items) {
      if (p.status === "pending" || !p.decided) continue;
      const opened = p.admittedAt ?? p.created; // one that was held back waited only since it was offered
      let closed = p.decided;
      // "Done" after an issue or a task sets `decided` anew. A task was made when the idea left the queue; for an
      // issue no time is kept, so that one counts on no past day.
      if (p.outcome?.was) {
        const made = p.outcome.was === "task" ? tasks.find((t) => t.id === p.outcome!.prev || t.id === p.outcome!.ref)?.created : undefined;
        closed = made && Date.parse(made) < Date.parse(p.decided) ? made : opened;
      }
      out.push({ kind: "proposal", project: null, opened, closed, decided: true });
    }
  });
  read("feedback", "Past feedback reports can't be read.", () => {
    // A rejected one is deleted, so it is missing on the days it waited. What can't be read is named with what waits.
    for (const r of readFeedback(STATE_ROOT).reports) {
      if (r.by.who === "agent" && r.keptAt) out.push({ kind: "feedback", project: null, opened: r.at, closed: r.keptAt, decided: true });
    }
  });
  for (const u of shared.updates) {
    // A set of files that was applied and changed since was decided too, and so was a declined update.
    const closed = u.declined?.at ?? u.appliedAt;
    if (closed && !isOpen(u)) out.push({ kind: "update", project: projectKey(u.project) ?? u.project, opened: u.createdAt, closed, decided: true });
  }
  return { items: out, failed };
}

/** When each question was first answered, from the activity log: the question itself keeps only its last answer.
 *  Only one whose last change is inside the counted days can matter. */
function firstAnswers(closed: Decision[], now: Date): Map<string, string> {
  const since = windowStart(now), first = new Map<string, string>();
  const recent = closed.filter((q) => (q.answer?.at ?? q.withdrawn!.at) >= since);
  if (!recent.length) return first;
  const from = recent.reduce((earliest, q) => (q.created < earliest ? q.created : earliest), since);
  // Newest first, so the earliest of a question is the one that stays.
  for (const e of readActivity(STATE_ROOT, { since: from, kinds: ["decision.answered"] })) {
    if (e.ref) first.set(e.ref, e.at);
  }
  return first;
}
