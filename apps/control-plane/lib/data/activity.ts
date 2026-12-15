import "server-only";

// The activity feed: what happened, newest first. Most lines come from the
// activity log the shared libraries append to (.dodd/activity/); scheduled
// job runs come from run-state at read time, so they are never copied twice.

import { isSeedRecord } from "@dodd/jobs";
import { readActivity, type ActivityEvent } from "@dodd/tasks";
import { STATE_ROOT } from "@/lib/config";
import { getJobsService } from "@/lib/jobs";

export type { ActivityEvent };

export interface FeedQuery {
  /** Days back, default 7. */
  days?: number;
  /** Area prefixes: "task.", "inbox.", "decision.", "session.", "job.", "jobs.", "mission.". */
  kinds?: string[];
  limit?: number;
}

function jobRuns(since: string): ActivityEvent[] {
  let svc;
  try {
    svc = getJobsService();
  } catch {
    return []; // a cold run-state store: the log still reads
  }
  const out: ActivityEvent[] = [];
  for (const cfg of svc.jobs) {
    for (const r of svc.store.runsSince(cfg.name, since)) {
      if (r.status === "running" || isSeedRecord(r)) continue; // the seed's record of a passed fire is not an event
      const name = cfg.display?.name || cfg.name;
      out.push({
        at: r.endedAt ?? r.startedAt,
        kind: "job.run",
        ref: cfg.name,
        title: `${name} ${r.status === "success" ? (r.degraded ? "ran degraded" : "ran") : r.status === "skipped" ? "skipped" : "failed"}`,
        detail: r.status === "skipped" || r.status === "failed" ? (r.error ?? undefined)?.split("\n")[0] : r.trigger !== "cron" ? r.trigger : undefined,
        href: `/pulse?job=${encodeURIComponent(cfg.name)}`,
        actor: "scheduler",
      });
    }
  }
  return out;
}

/** A job that runs every half hour would bury everything else: clean scheduled
 *  runs of one job within this window fold into one line ("ran 6 times").
 *  Failures, skips, degraded and manual or catch-up runs always stand alone. */
const FOLD_MS = 6 * 3600 * 1000;

function foldRoutineRuns(events: ActivityEvent[]): ActivityEvent[] {
  const out: (ActivityEvent & { _n?: number; _oldest?: string })[] = [];
  const open = new Map<string, number>(); // job -> index of its folding line in out
  for (const e of events) {
    const routine = e.kind === "job.run" && e.title.endsWith(" ran") && !e.detail;
    const at = open.get(e.ref ?? "");
    if (routine && at !== undefined && Date.parse(out[at].at) - Date.parse(e.at) < FOLD_MS) {
      const line = out[at];
      line._n = (line._n ?? 1) + 1;
      line._oldest = e.at;
      continue;
    }
    if (routine) open.set(e.ref ?? "", out.length);
    out.push({ ...e });
  }
  return out.map(({ _n, _oldest, ...e }) =>
    _n && _n > 1
      ? {
          ...e,
          title: `${e.title} ${_n} times`,
          detail: `since ${new Date(_oldest!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
        }
      : e,
  );
}

export function activityFeed(q: FeedQuery = {}): ActivityEvent[] {
  const since = new Date(Date.now() - (q.days ?? 7) * 86_400_000).toISOString();
  const logged = readActivity(STATE_ROOT, { since });
  const wantRuns = !q.kinds?.length || q.kinds.some((k) => "job.run".startsWith(k));
  const all = foldRoutineRuns(
    [...logged, ...(wantRuns ? jobRuns(since) : [])]
      .filter((e) => !q.kinds?.length || q.kinds.some((k) => e.kind.startsWith(k)))
      .sort((a, b) => b.at.localeCompare(a.at)),
  );
  return q.limit ? all.slice(0, q.limit) : all;
}
