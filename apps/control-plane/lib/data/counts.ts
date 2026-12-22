import "server-only";

// The reads behind the shared counter (@dodd/tasks/counts) and GET /api/counts. It only reads. A source that
// can't be read is named by a fixed sentence (a store's own error may hold a path), never read as empty.
//
// Every page will ask for this, so what is slow is kept until a file it came from changes, with no timer, as in
// lib/review-reader.ts: the waiting items. Tasks are read through the store, which reads a file again only when
// its dates change, and the job runs are one query. Inbound is never waited for: what its caches hold counts.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { projectResolver, readDecisions, type Task } from "@dodd/tasks";
import { buildCounts, COUNT_DAYS, type CountJob, type Counts, type CountsInput, type CountsUnread, type CountWaiting } from "@dodd/tasks/counts";
import { readProposals, readQueue } from "@dodd/lessons";
import { effectiveJob, isJobEnabled } from "@dodd/jobs";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { inboundCachedDecisions } from "@/lib/data/inbound";
import { loadReviewQueue } from "@/lib/data/review-queue";
import { taskStore, workspaceTimeZone } from "@/lib/data/tasks";
import { getJobsService } from "@/lib/jobs";
import { buildReviewIndex, createReviewCache, type ReviewInput } from "@/lib/review-index";
import { readReviewInput, reviewStamp } from "@/lib/review-reader";

/** Every number the owner sees, as of `now`. */
export async function loadCounts(now = new Date()): Promise<Counts> {
  const tasks = readTasks();
  const waiting = await cachedWaiting();
  return buildCounts({ now, zone: workspaceTimeZone(), ...tasks, waiting: waiting.source, jobs: readJobs(now) });
}

function readTasks(): Pick<CountsInput, "tasks" | "projects" | "projectOf"> {
  try {
    const store = taskStore(), settings = store.settings();
    return { tasks: { items: store.list() }, projects: settings.projects.map((p) => p.key), projectOf: projectResolver(settings) };
  } catch {
    return { tasks: { items: null, unread: [{ source: "tasks", reason: "The tasks can't be read." }] } };
  }
}

function readJobs(now: Date): CountsInput["jobs"] {
  try {
    const service = getJobsService();
    // Two days more than the counter shows: a run that started before them may have ended inside.
    const since = new Date(now.getTime() - (COUNT_DAYS + 2) * 86_400_000).toISOString();
    const runs = new Map<string, CountJob["runs"][number][]>();
    for (const r of service.store.runsForCounts(since)) {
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

interface Waiting { source: CountsInput["waiting"]; failed: boolean }

let updateSources: string[] = [];
let lastFailed = false;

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

/** What the waiting items are read from: the Review lists' own stamp, the folders of the other stores (a store
 *  replaces a file to write it, which changes its folder's date), and what Inbound's caches hold. */
function waitingStamp() {
  const review = reviewStamp(WORKSPACE_ROOT, { sources: updateSources });
  const folders = ["decisions", "lessons", "proposals", "cache"].map((d) => join(STATE_ROOT, d));
  const times = [mtime(join(CONTENT_ROOT, "tasks")), mtime(join(WORKSPACE_ROOT, "dodd.config.yaml")), ...folders.flatMap((d) => [mtime(d), ...entries(d).map(mtime)])];
  let inbound = "";
  try {
    inbound = JSON.stringify(inboundCachedDecisions());
  } catch { /* the read names it */ }
  return { key: `${review.key}|${times.join(",")}|${inbound}`, newest: Math.max(review.newest, ...times) };
}

const cache = createReviewCache<Promise<Waiting>>({
  compute: () => readWaiting().then((w) => ((lastFailed = w.failed), w)),
  stamp: waitingStamp,
});

/** A read that failed is not kept: the next call reads again. */
function cachedWaiting(): Promise<Waiting> {
  return cache.get(lastFailed);
}

async function readWaiting(): Promise<Waiting> {
  const unread: CountsUnread[] = [];
  try {
    // Read once for both: the queue lists what waits, and only this read still has the applied updates.
    const shared = readReviewInput(WORKSPACE_ROOT);
    updateSources = buildReviewIndex(shared).sources;
    const queue = await loadReviewQueue({ inbound: "cached", shared });
    const open = queue.items.filter((i) => i.decidable).map((i): CountWaiting => ({ kind: i.kind, project: i.project, opened: i.waitingSince }));
    unread.push(...queue.unread.filter((u) => u.source !== "roadmap"));
    const closed = closedWaiting(shared, unread);
    // Lesson changes, activation and Inbound keep nothing of what is closed.
    return { source: { items: [...open, ...closed], unread, dropsClosed: true }, failed: false };
  } catch {
    return { source: { items: null, unread: [{ source: "waiting", reason: "What waits for you can't be read." }] }, failed: true };
  }
}

/** What waited and was closed, from the stores that keep both times. */
function closedWaiting(shared: ReviewInput, unread: CountsUnread[]): CountWaiting[] {
  const out: CountWaiting[] = [];
  const read = (source: string, reason: string, run: () => void) => {
    try {
      run();
    } catch {
      unread.push({ source, reason });
    }
  };
  let tasks: Task[] = [];
  let projectKey = (label: string | undefined): string | null => label ?? null;
  try {
    const store = taskStore(), settings = store.settings(), resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    projectKey = (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
    tasks = store.list();
  } catch { /* named with the tasks: a question then has no project */ }

  read("question", "Past questions can't be read.", () => {
    for (const q of readDecisions(STATE_ROOT).decisions) {
      const closed = q.answer?.at ?? q.withdrawn?.at;
      if (!closed) continue;
      // The task bound when it was asked (null: none then), else the one its ref names.
      const ref = q.task_id === undefined ? q.asked_by.ref : q.task_id;
      const task = q.asked_by.kind === "task" ? tasks.find((t) => t.id === ref || t.key === ref) : undefined;
      out.push({ kind: "question", project: projectKey(task?.project), opened: q.created, closed, decided: Boolean(q.answer) && !q.withdrawn });
    }
  });
  read("candidate", "Past lesson candidates can't be read.", () => {
    for (const c of readQueue(WORKSPACE_ROOT).items) {
      if (c.decidedAt) out.push({ kind: "candidate", project: null, opened: c.admittedAt ?? c.reopenedAt ?? c.created, closed: c.decidedAt, decided: true });
    }
  });
  read("proposal", "Past ideas can't be read.", () => {
    for (const p of readProposals(WORKSPACE_ROOT).items) {
      if (p.status !== "pending" && p.decided) out.push({ kind: "proposal", project: null, opened: p.created, closed: p.decided, decided: true });
    }
  });
  for (const u of shared.updates) {
    if (u.status === "applied" && u.appliedAt) out.push({ kind: "update", project: projectKey(u.project) ?? u.project, opened: u.createdAt, closed: u.appliedAt, decided: true });
  }
  return out;
}
