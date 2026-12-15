import "server-only";

import type { Report } from "@/lib/scan";
import type { InboundFeed } from "@/lib/data/inbound";
import { contributions } from "@/lib/data/contributions";
import { listPacks } from "@/lib/data/packs";
import type { InvestigationRow } from "@/lib/investigations";
import type { JobWithState } from "@dodd/jobs";
import type { AttentionRule } from "@/lib/overview-registry";
import { ago, displayTitle, plainText } from "@/lib/format/display";
import { investigationHref } from "@/lib/investigation-routes";
import { randomUUID } from "node:crypto";
import { jobIsLate } from "@/lib/job-health";
import type { Decision, Task } from "@dodd/tasks";
import { answerPreconditionOf } from "@dodd/tasks/decisions";
import { isDueToday, isOpen, isOverdue, isReadyForAgent, localDate } from "@dodd/tasks/derive";
import type { AttentionAction } from "@/components/shell/AttentionActions";

export type { AttentionAction };

// The attention model.
//
// The previous Overview was nine equally-weighted cards. Every source got
// a box, every box got the same border, and the reader did the triage.
// Opening the page and asking "is anything wrong" meant reading all nine.
//
// This module answers that question before the page renders. It pulls
// from every source, keeps only what actually needs a decision, and
// returns one ranked list. The page shows that list first; everything
// else on the page is context for it.
//
// Two rules keep this honest:
//
//  - Only genuine demands on the user's attention qualify. A healthy job,
//    a read report, and a meeting three days out do not appear here. If
//    the list is empty, the correct answer is "nothing needs you", and
//    that is a useful thing for a dashboard to be able to say.
//  - A failed source produces no rows and is reported separately. It must
//    never be silently read as "nothing wrong", which is exactly what the
//    old em-dash-on-failure treatment did.

export type Severity = "critical" | "attention" | "notice";

export interface AttentionItem {
  id: string;
  severity: Severity;
  /** What it is, in the user's terms. */
  title: string;
  /** Why it is on this list. Always populated: an item that cannot say
   *  why it needs attention does not belong here. */
  reason: string;
  /** Where the user goes to deal with it. */
  href: string;
  external?: boolean;
  /** Right-aligned timing, already formatted. */
  when?: string;
  /** Source label, so a row is traceable to where it came from. */
  source: string;
  /** Buttons that deal with it in place (switch off, run now, answer). */
  actions?: AttentionAction[];
}

const RANK: Record<Severity, number> = { critical: 0, attention: 1, notice: 2 };

/** How long a run may sit in `running` before it is treated as wedged. */
const STUCK_AFTER_MS = 30 * 60 * 1000;

/** Failed runs in a row before a job is escalated from "last run failed" to
 *  "keeps failing", with the controls to stop it on the row itself. */
export const ESCALATE_AFTER_FAILURES = 3;

/** Run now / switch off / view log for a job row. Run now on a Claude job asks
 *  first: it spends tokens. */
function jobActions(job: JobWithState, opts: { switchOff: boolean }): AttentionAction[] {
  const name = encodeURIComponent(job.name);
  const label = job.display?.name || job.name;
  return [
    ...(opts.switchOff ? [{ label: "Switch off", post: { url: `/api/jobs/${name}/enabled`, body: { enabled: false } } }] : []),
    {
      label: job.runner === "claude" ? "Run now (tokens)" : "Run now",
      post: { url: `/api/jobs/${name}/trigger` },
      ...(job.runner === "claude" ? { confirm: `Run "${label}" now? It is a Claude job: running it spends tokens.` } : {}),
    },
    { label: "View log", href: `/pulse?job=${name}` },
  ];
}
export interface AttentionInput {
  jobs: JobWithState[];
  reports: Report[];
  inbound: InboundFeed | null;
  investigations: InvestigationRow[];
  /** Rules installed modules declare (contributes.attention); the core's own rules are below. */
  rules: AttentionRule[];
  /** Personal tasks (content/tasks/). Optional so callers without them still work. */
  tasks?: Task[];
  /** Open questions from the decisions queue (.dodd/decisions/). */
  decisions?: Decision[];
  /** Recent interactive Claude sessions no task or mission log records. */
  untrackedSessions?: { sessionId: string; label?: string }[];
  /** False when no scheduler dispatches for this workspace from here (DODD_SCHEDULER=0, or the embedded scheduler refused or failed). */
  schedulerRunning?: boolean;
  /** Why it is off, as the scheduler lease state reports it (default DODD_SCHEDULER=0). */
  schedulerOffReason?: string | null;
  /** scheduler.paused: scheduled fires are skipped, so nothing is late. */
  jobsPaused?: boolean;
  /** The learning loop (docs/lessons.md): candidates waiting, lessons with errors, lessons that recurred after they were injected. */
  lessons?: { pending: number; approvals?: number; /** lessons held back with no approval on this machine; -1: the approval state is damaged */ paused?: number; errors: number; /** session logs or reports the last intake could not read (they stay retryable) */ intakeErrors?: number; recurredAfterInjection: { id: string; title: string; times: number }[] };
  /** Releases of the core and packs newer than this install (release-check fetches the tags). */
  releases?: { name: string; from: string; to: string }[];
}

export function buildAttention(input: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];
  // Without the scheduler nothing here fires on its cron: one line saying so,
  // instead of every switched-on job reading as late or never run.
  const schedulerOff = input.schedulerRunning === false;
  const switchedOn = input.jobs.filter((j) => j.managedBy === "jobs" && j.enabled && j.cron);
  if (schedulerOff && switchedOn.length) {
    items.push({
      id: "jobs:scheduler-off",
      severity: "notice",
      title: "The scheduler is off in this dashboard",
      reason: `${input.schedulerOffReason || "DODD_SCHEDULER=0"}: ${switchedOn.length} switched-on job${switchedOn.length === 1 ? "" : "s"} (${switchedOn.map((j) => j.display?.name || j.name).join(", ")}) will not run on schedule. Run now still works.`,
      href: "/pulse",
      source: "jobs",
    });
  }

  // --- Jobs that failed or ran degraded -------------------------------
  // A degraded run means the model hit permission denials, so its output
  // may be incomplete. That is a correctness problem in the data every
  // other surface on this page is built from, which is why it ranks high.
  for (const job of input.jobs) {
    const run = job.lastRun;
    if (!run) {
      // Never run and not scheduled locally is a configuration fact, not
      // an alarm. Never run WHILE scheduled locally means the schedule is
      // not firing, which is worth surfacing once.
      if (job.managedBy === "jobs" && job.enabled && job.cron && !schedulerOff) {
        items.push({
          id: `job:${job.name}:never`,
          severity: "notice",
          title: job.display?.name || job.name,
          reason: "scheduled but has never run",
          href: "/pulse",
          source: "jobs",
        });
      }
      continue;
    }
    // A run still marked `running` well past when it should have finished
    // is wedged, and matches neither the failed nor the degraded branch —
    // so without this it renders as healthy. The scheduler does produce
    // these: a boot log line reading "reconciled 1 interrupted run(s)" is
    // exactly one of them, left behind when the dashboard process died
    // mid-run. STUCK_AFTER_MS leaves room for long legitimate runs.
    if (run.status === "running") {
      const startedMs = run.startedAt ? Date.parse(run.startedAt) : NaN;
      const runningFor = Number.isFinite(startedMs) ? Date.now() - startedMs : 0;
      if (runningFor > STUCK_AFTER_MS) {
        items.push({
          id: `job:${job.name}:stuck`,
          severity: "critical",
          title: job.display?.name || job.name,
          reason: `still running after ${Math.round(runningFor / 60000)}m — likely wedged`,
          href: "/pulse",
          when: run.startedAt ?? undefined,
          source: "jobs",
        });
      }
      continue;
    }
    // Failed and degraded describe the LAST run. For a job that is switched
    // off, or that another scheduler owns, that run is history: nothing here
    // will run it again, so it is not something that needs you today.
    if (job.managedBy !== "jobs" || !job.enabled) continue;
    // Late: past its fire plus the job's grace with no run started (the
    // scheduler's 15-minute sweep normally recovers a missed fire well inside
    // the grace, so reaching this means the recovery did not happen either).
    if (jobIsLate(job, !schedulerOff && !input.jobsPaused)) {
      items.push({
        id: `job:${job.name}:late`,
        severity: "attention",
        title: job.display?.name || job.name,
        reason: `late: due ${ago(job.nextDueAt)}, no run started${job.runner === "claude" ? " (a catch-up run spends tokens)" : ""}`,
        href: "/pulse",
        when: job.nextDueAt ?? undefined,
        source: "jobs",
      });
    }
    const streak = job.consecutiveFailures ?? 0;
    if (streak >= ESCALATE_AFTER_FAILURES) {
      // One row per job: the escalation replaces "last run failed".
      items.push({
        id: `job:${job.name}:failing`,
        severity: "critical",
        title: job.display?.name || job.name,
        reason: `failed ${streak} runs in a row${run.error ? `: ${firstLine(run.error)}` : ""}`,
        href: `/pulse?job=${encodeURIComponent(job.name)}`,
        when: run.endedAt ?? run.startedAt ?? undefined,
        source: "jobs",
        actions: jobActions(job, { switchOff: true }),
      });
    } else if (run.status === "failed" || (run.exitCode != null && run.exitCode !== 0)) {
      items.push({
        id: `job:${job.name}:failed`,
        severity: "critical",
        title: job.display?.name || job.name,
        reason: run.error ? `failed: ${firstLine(run.error)}` : "last run failed",
        href: `/pulse?job=${encodeURIComponent(job.name)}`,
        when: run.endedAt ?? run.startedAt ?? undefined,
        source: "jobs",
        actions: jobActions(job, { switchOff: false }),
      });
    } else if (run.degraded) {
      items.push({
        id: `job:${job.name}:degraded`,
        severity: "attention",
        title: job.display?.name || job.name,
        reason: "ran degraded — permission denials, output may be incomplete",
        href: "/pulse",
        when: run.endedAt ?? undefined,
        source: "jobs",
      });
    }
  }

  // --- Open incidents -------------------------------------------------
  // `active` means someone is working it now; `open` means it is filed and
  // waiting. Neither is "critical" — critical is reserved for something
  // that broke on its own since the last look.
  for (const inv of input.investigations) {
    if (inv.triage.status !== "open" && inv.triage.status !== "active") continue;
    items.push({
      id: `inv:${inv.slug}`,
      severity: inv.triage.status === "active" ? "attention" : "notice",
      // Investigation READMEs carry a markdown symptom paragraph and,
      // when they have no H1, a slug for a title. Both need cleaning
      // before they become a one-line label.
      title: displayTitle({ title: inv.title, slug: inv.slug }),
      reason: inv.symptom ? plainText(inv.symptom, 96) : `investigation ${inv.triage.status}`,
      href: investigationHref(inv.slug),
      when: inv.mtime ? new Date(inv.mtime).toISOString() : undefined,
      source: "investigations",
    });
  }

  // --- Releases ---------------------------------------------------------
  // One row for everything waiting: the Update button on Dodd status (/status) takes them all.
  if (input.releases?.length) {
    const r = input.releases;
    items.push({
      id: `releases:${r.map((x) => `${x.name}@${x.to}`).join(",")}`,
      severity: "notice",
      title: r.length === 1 ? `${r[0].name} ${r[0].to} is out` : `${r.length} releases are out`,
      reason: `${r.map((x) => `${x.name} ${x.from} -> ${x.to}`).join(", ")}; Update now on Dodd status stops the dashboard, upgrades and starts it again`,
      href: "/status",
      source: "install",
    });
  }

  // --- Lessons ----------------------------------------------------------
  // A lesson that came back after it was injected is the loop telling us the
  // reminder is not enough (attention, one row each); candidates and broken
  // lesson files are one row each kind (notice), so the list stays short.
  if (input.lessons) {
    for (const r of input.lessons.recurredAfterInjection) {
      items.push({
        id: `lesson:${r.id}:recurred`,
        severity: "attention",
        title: r.title,
        reason: `lesson ${r.id} recurred ${r.times} time${r.times === 1 ? "" : "s"} after it was injected; consider escalating it`,
        href: "/library/lessons?tab=recurring",
        source: "lessons",
      });
    }
    if (input.lessons.pending) {
      items.push({
        id: "lessons:candidates",
        severity: "notice",
        title: `${input.lessons.pending} lesson candidate${input.lessons.pending === 1 ? "" : "s"} to review`,
        reason: "accept, merge or reject them; nothing becomes a lesson until you do",
        href: "/library/lessons",
        source: "lessons",
      });
    }
    if (input.lessons.paused) {
      const n = input.lessons.paused;
      items.push({
        id: "lessons:paused",
        severity: "attention",
        title: n < 0 ? "Lessons are paused: the approval state is damaged" : `Lessons are paused: approve the current ${n} lesson${n === 1 ? "" : "s"} once`,
        reason: "no lesson is injected on this machine until you approve the current set in Review",
        href: "/review/lessons",
        source: "lessons",
      });
    }
    if (input.lessons.approvals) {
      const n = input.lessons.approvals;
      items.push({
        id: "lessons:approvals",
        severity: "notice",
        title: `${n} lesson change${n === 1 ? "" : "s"} waiting for approval`,
        reason: "the last approved version stays active until you approve the change in Review",
        href: "/review/lessons",
        source: "lessons",
      });
    }
    if (input.lessons.errors) {
      items.push({
        id: "lessons:errors",
        severity: "notice",
        title: `${input.lessons.errors} lesson file${input.lessons.errors === 1 ? " does" : "s do"} not validate`,
        reason: "a lesson with an error is left out of the hooks until it is fixed",
        href: "/library/lessons?tab=lessons",
        source: "lessons",
      });
    }
    if (input.lessons.intakeErrors) {
      const n = input.lessons.intakeErrors;
      items.push({
        id: "lessons:intake-errors",
        severity: "notice",
        title: `${n} session log${n === 1 ? "" : "s"} or report${n === 1 ? "" : "s"} could not be read into the lessons queue`,
        reason: "the rest was read; fix the listed fields and the next intake reads it again",
        href: "/library/lessons",
        source: "lessons",
      });
    }
  }

  // --- Tasks ------------------------------------------------------------
  // Overdue tasks one by one (each needs a decision: do it, move the date, or
  // drop it); what is due today and what is ready for an agent as one row each,
  // so the list stays short on a busy day.
  if (input.tasks) {
    const today = localDate();
    const open = input.tasks.filter(isOpen);
    for (const t of open.filter((x) => isOverdue(x, today))) {
      items.push({
        id: `task:${t.id}:overdue`,
        severity: "attention",
        title: t.title,
        reason: `task ${t.id} was due ${t.due}${t.owner === "ai" ? " (AI-covered)" : ""}`,
        href: `/tasks?task=${encodeURIComponent(t.id)}`,
        when: t.due,
        source: "tasks",
      });
    }
    const dueToday = open.filter((x) => isDueToday(x, today));
    if (dueToday.length) {
      items.push({
        id: "tasks:due-today",
        severity: "notice",
        title: `${dueToday.length} task${dueToday.length === 1 ? "" : "s"} due today`,
        reason: dueToday.slice(0, 3).map((t) => t.title).join(" · ") + (dueToday.length > 3 ? " …" : ""),
        href: "/tasks",
        source: "tasks",
      });
    }
    const ready = open.filter(isReadyForAgent);
    if (ready.length) {
      items.push({
        id: "tasks:ready-for-agent",
        severity: "notice",
        title: `${ready.length} task${ready.length === 1 ? "" : "s"} ready for an agent`,
        reason: "AI-covered tasks with a brief; copy the launch command from the task",
        href: "/tasks",
        source: "tasks",
      });
    }
  }

  // Questions waiting for an answer: whoever asked is blocked on it, so the
  // answers are buttons on the row.
  for (const q of input.decisions ?? []) {
    if (q.answer) continue;
    const who = q.asked_by.kind === "task" ? q.asked_by.ref : q.asked_by.kind === "job" ? `job ${q.asked_by.ref}` : "a session";
    const url = `/api/decisions/${encodeURIComponent(q.id)}`;
    // The state this row shows, and one request id for the row: a second click
    // (or a second button) is an exact retry or a conflict, never a new answer.
    const claim = { expected: answerPreconditionOf(q), request_id: randomUUID() };
    items.push({
      id: `question:${q.id}`,
      severity: "attention",
      title: q.question,
      reason: `asked by ${who}${q.context ? `: ${plainText(q.context, 80)}` : ""}`,
      href: q.asked_by.kind === "task" ? `/tasks?task=${encodeURIComponent(q.asked_by.ref)}` : q.asked_by.kind === "job" ? `/pulse?job=${encodeURIComponent(q.asked_by.ref)}` : "/sessions",
      when: q.created,
      source: "question",
      actions: [
        ...q.options.map((o) => ({ label: o, post: { url: `${url}/answer`, body: { choice: o, ...claim } }, tone: "primary" as const })),
        ...(q.allow_other ? [{ label: "Other...", post: { url: `${url}/answer`, body: claim }, input: { field: "choice", placeholder: "Your answer" } }] : []),
        { label: "Dismiss", post: { url: `${url}/withdraw`, body: { reason: "dismissed in Needs you", ...claim } } },
      ],
    });
  }

  // Sessions nothing accounts for: work that is lost unless it is linked to a
  // task, logged under a mission, or dismissed.
  const untracked = input.untrackedSessions ?? [];
  if (untracked.length) {
    items.push({
      id: "sessions:untracked",
      severity: "notice",
      title: `${untracked.length} untracked session${untracked.length === 1 ? "" : "s"} this week`,
      reason: untracked.slice(0, 3).map((s) => s.label || s.sessionId.slice(0, 8)).join(" · ") + (untracked.length > 3 ? " …" : ""),
      href: "/sessions?view=untracked",
      source: "sessions",
    });
  }

  // --- Module rules (contributes.attention) ---------------------------
  for (const rule of input.rules) items.push(...applyRule(rule, input.inbound));

  // --- Unreviewed reports from today ----------------------------------
  // Grouped into one row rather than listed individually: five unread
  // reports is one task ("read this morning's output"), not five.
  const today = localISODate();
  const unreadToday = input.reports.filter((r) => !r.reviewed && (r.date || "").slice(0, 10) === today);
  if (unreadToday.length) {
    items.push({
      id: "reports:today",
      severity: "notice",
      title: `${unreadToday.length} report${unreadToday.length === 1 ? "" : "s"} from today`,
      reason: unreadToday.map((r) => r.job).filter(unique).join(", "),
      href: "/library?view=reading",
      source: "reports",
    });
  }

  return items.sort((a, b) => {
    const bySeverity = RANK[a.severity] - RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    // Within a severity, most recent first; undated last.
    return (b.when || "").localeCompare(a.when || "");
  });
}

/** Rows one provider rule may put on Today; the rest are counted in one "more" row. */
export const ATTENTION_SHOWN = 20;

/** Where every item of a source is listed: the pack page that shows it, else its Inbound tab. */
function sourceHref(source: string): string {
  try {
    const page = listPacks().flatMap((p) => p.pages).find((p) => p.sources.includes(source));
    if (page) return page.href;
  } catch {
    /* the Inbound tab is always there */
  }
  return `/inbound?tab=${encodeURIComponent(source)}`;
}

/** The named attention rules a module can declare (lib/overview-registry.ts). A provider may
 *  return one item or several; several get ids `<rule>:<key>`, and past ATTENTION_SHOWN the
 *  rest become one row that says how many and links to where they are listed. */
function applyRule(rule: AttentionRule, inbound: InboundFeed | null): AttentionItem[] {
  switch (rule.rule) {
    case "review-requests":
    case "provider": {
      const provider = contributions().providers[rule.module];
      const source = rule.source ?? rule.module;
      try {
        const result = provider?.attention?.(rule.key.split(":").slice(1).join(":"), inbound?.sources[rule.source ?? ""] ?? null);
        if (!result) return [];
        if (!Array.isArray(result)) {
          const { key: _key, ...item } = result;
          return [{ ...item, id: rule.key, source }];
        }
        const all = result.map(({ key, ...item }) => ({ ...item, id: `${rule.key}:${key}`, source }));
        const shown = [...all].sort((a, b) => RANK[a.severity] - RANK[b.severity]).slice(0, ATTENTION_SHOWN);
        const hidden = all.filter((item) => !shown.includes(item));
        if (!hidden.length) return shown;
        const severity = hidden.reduce<Severity>((top, item) => (RANK[item.severity] < RANK[top] ? item.severity : top), "notice");
        return [...shown, {
          // "#" is outside the key alphabet, so no provider item can take this id.
          id: `${rule.key}#more`, source, severity,
          title: `${hidden.length} more from ${source}`,
          reason: `Today lists the first ${ATTENTION_SHOWN}; the rest are on the source's page.`,
          href: sourceHref(source),
        }];
      } catch {
        return [{ id: rule.key, source: rule.module, severity: "notice",
          title: "Package attention check failed", reason: "See package configuration and provider logs.",
          href: "/status" }];
      }
    }
  }
}

/** Sources that failed to load, so the page can say "I could not check
 *  this" rather than implying an all-clear it has not verified. */
export function failedSources(results: Record<string, PromiseSettledResult<unknown>>): string[] {
  return Object.entries(results)
    .filter(([, r]) => r.status === "rejected")
    .map(([name]) => name);
}

/** An error as one paragraph, in full: the row wraps it (it used to stop at
 *  the first line and 120 characters, which hid the part that said why). The
 *  cap only guards against a pasted log. */
function firstLine(text: string): string {
  const flat = text.replace(/\s*\n\s*/g, " · ").replace(/\s+/g, " ").trim();
  return flat.length > 2000 ? `${flat.slice(0, 1999)}…` : flat;
}

function unique<T>(value: T, index: number, all: T[]): boolean {
  return all.indexOf(value) === index;
}

/** Today in the machine's local timezone. `toISOString()` is UTC and was
 *  the source of an off-by-one-day bug in the old "today's reports"
 *  filter for anyone not sitting on UTC. */
export function localISODate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
