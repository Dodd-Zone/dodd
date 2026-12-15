// The side panel on Today: three tabs, one job each. Pure, so the selftest can
// drive it with fixtures; app/(today)/page.tsx feeds it what it has already loaded.
//
//   Needs you: someone is blocked on you, or something broke. Questions,
//              review requests, failing jobs, open investigations, and any
//              rule a module declares.
//   Agents:    work to hand off or watch: AI tasks running, ready with a brief.
//   Dodd:      maintenance: a release ready or waiting, cleanup, the learning
//              loop, reports and notices (FYI, folded).
//
// Tasks are never here: the work plan owns them. Each tab's tone says what it
// holds: danger when something broke, accent when a decision or action waits,
// none when it is only FYI.

import type { AttentionAction } from "@/lib/attention-actions";
import type { AttentionItem } from "@/lib/data/attention";
import type { PlanTask } from "@/lib/data/today-plan";
import type { IconName } from "@/components/ui/Icon";
import { scopeHref } from "@dodd/tasks/selectors";
import { investigationHref } from "@/lib/investigation-routes";

export type SideTone = "danger" | "warn" | "accent" | "ok" | "none";

export interface SideRow {
  id: string;
  tone: SideTone;
  icon: IconName;
  title: string;
  sub: string;
  /** Short age, e.g. "5d", "3mo". */
  age?: string;
  /** Buttons, the primary first (posts and links, as Needs you has them). */
  actions: AttentionAction[];
  /** Show the buttons all the time, not only on hover (questions, a release). */
  always?: boolean;
  /** A grouped row lists what it stands for. */
  expand?: string[];
  /** A task this row is about (opens the task dialog). */
  task?: string;
}

export interface SideGroup {
  id: string;
  title: string;
  why?: string;
  /** Starts folded. */
  fyi?: boolean;
  /** What an empty group says it checked. */
  empty?: string;
  rows: SideRow[];
}

export interface SideTab {
  id: "need" | "agents" | "dodd";
  label: string;
  tone: SideTone;
  count: number;
  groups: SideGroup[];
}

export interface SideInput {
  attention: AttentionItem[];
  investigations: { slug: string; title: string; date: string; status: string; lastReviewed: string | null }[];
  agentRunning: PlanTask[];
  /** The first tasks of the `ready` scope (WorkPlan.agent). */
  agentReady: PlanTask[];
  /** Every task in the `ready` scope: "and N more ready" opens exactly the rest (scopeHref("ready")). */
  agentReadyTotal: number;
  /** release-check.json: what each repo's release branch has that its newest release lacks. */
  unreleased: { name: string; count: number; base: string | null; prepared: string | null; titles: string[] }[];
  /** Newer releases this install could take (Dodd status, Update). */
  releases: { name: string; from: string; to: string }[];
  releaseCheckedAt: string | null;
  jobs: { on: number; failing: number } | null;
  reportsToday: string[];
  notices: { at: string; kind: string; text: string }[];
  today: string;
}

const short = (iso: string | undefined, today: string): string | undefined => {
  if (!iso) return undefined;
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  if (!Number.isFinite(days) || days < 0) return undefined;
  if (days === 0) return "today";
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${Math.round(days / 365)}y`;
};

/** An investigation untouched this long asks whether it is still active. */
const STALE_DAYS = 30;

const link = (label: string, href: string): AttentionAction => ({ label, href });

function rowOf(a: AttentionItem, today: string, tone: SideTone, icon: IconName, opts: Partial<SideRow> = {}): SideRow {
  return {
    id: a.id,
    tone,
    icon,
    title: a.title,
    sub: a.reason,
    age: short(a.when, today),
    actions: a.actions?.length ? a.actions : [link("Open", a.href)],
    ...opts,
  };
}

export function buildSide(input: SideInput): SideTab[] {
  const { today } = input;
  const decide: SideRow[] = [];
  const review: SideRow[] = [];
  const broken: SideRow[] = [];
  const other: SideRow[] = [];
  const lessons: SideRow[] = [];
  const recurred: string[] = [];
  const cleanup: SideRow[] = [];
  const fyi: SideRow[] = [];

  for (const a of input.attention) {
    if (a.source === "tasks" || a.source === "investigations") continue; // the plan owns tasks; investigations are built below
    if (a.source === "question") {
      decide.push(rowOf(a, today, "accent", "info", { always: true, sub: a.reason.replace(/^asked by (T-\d+)/, "asked by task $1"), task: /^asked by (T-\d+)/.exec(a.reason)?.[1] }));
    } else if (a.source === "jobs") {
      broken.push(rowOf(a, today, a.severity === "critical" ? "danger" : "warn", a.severity === "critical" ? "error" : "warning", { always: a.severity === "critical" }));
    } else if (a.source === "github") {
      review.push(rowOf(a, today, "accent", "eye"));
    } else if (a.source === "lessons") {
      if (a.id.endsWith(":recurred")) recurred.push(a.title);
      else lessons.push(rowOf(a, today, "none", "bulb"));
    } else if (a.source === "install") {
      // A newer release this install can take: the Update button on Dodd status.
      continue;
    } else if (a.source === "sessions") {
      cleanup.push(rowOf(a, today, "none", "layers", { actions: [link("Triage", a.href)] }));
    } else if (a.source === "reports") {
      fyi.push(rowOf(a, today, "none", "file", { actions: [link("Read", a.href)] }));
    } else {
      // A module's own rule (contributes.attention): it asked for attention, so it stays in Needs you.
      other.push(rowOf(a, today, a.severity === "critical" ? "danger" : a.severity === "attention" ? "warn" : "none", "info"));
    }
  }

  // ---- investigations: open or active; old ones ask to be confirmed ----
  const inv: SideRow[] = input.investigations
    .filter((i) => i.status === "open" || i.status === "active")
    .sort((a, b) => (b.lastReviewed ?? b.date).localeCompare(a.lastReviewed ?? a.date))
    .map((i) => {
      const seen = (i.lastReviewed ?? i.date).slice(0, 10);
      const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${seen}T00:00:00Z`)) / 86_400_000);
      const stale = Number.isFinite(days) && days > STALE_DAYS;
      const url = `/api/investigations/${encodeURIComponent(i.slug)}/triage`;
      const href = investigationHref(i.slug);
      return {
        id: `inv:${i.slug}`,
        tone: stale ? ("none" as const) : ("warn" as const),
        icon: stale ? ("clock" as const) : ("search" as const),
        title: i.title,
        sub: stale ? `${i.status} since ${seen}, still active?` : `${i.status} · opened ${i.date.slice(0, 10)}`,
        age: short(i.date, today),
        actions: stale
          ? [
              { label: "Still active", post: { url, body: { lastReviewed: today } } },
              { label: "Close", post: { url, body: { status: "resolved" } }, confirm: `Close "${i.title}"? Its status becomes resolved.` },
              link("Open", href),
            ]
          : [link("Open", href)],
      };
    });

  // ---- Dodd extras ----
  const release: SideRow[] = [];
  for (const r of input.unreleased.filter((u) => u.count > 0 || u.prepared)) {
    const label = r.name === "dodd-core" ? "Dodd core" : r.name;
    release.push({
      id: `unreleased:${r.name}`,
      tone: "accent",
      icon: "pipeline",
      title: r.prepared ? `${label}: release ${r.prepared} is prepared` : `${label}: ${r.count} merged ${r.count === 1 ? "change" : "changes"} on stage, ready to release`,
      sub: `${r.base ? `since v${r.base}` : "no release yet"}${r.titles.length ? ` · ${r.titles.slice(0, 2).join(" · ")}` : ""}`,
      actions: [link("Dodd status", "/status")],
      always: true,
      expand: r.titles.length > 2 ? r.titles : undefined,
    });
  }
  for (const r of input.releases) {
    release.push({ id: `release:${r.name}@${r.to}`, tone: "accent", icon: "refresh", title: `${r.name} ${r.to} is out`, sub: `this install runs ${r.from}`, actions: [link("Update on Dodd status", "/status")], always: true });
  }
  if (!release.length && input.releaseCheckedAt) {
    release.push({ id: "release:current", tone: "ok", icon: "success", title: "Everything is released and installed", sub: `release check ${input.releaseCheckedAt.slice(0, 16).replace("T", " ")} UTC`, actions: [] });
  }
  if (recurred.length) {
    lessons.unshift({
      id: "lessons:recurred",
      tone: "warn",
      icon: "refresh",
      title: `${recurred.length} ${recurred.length === 1 ? "lesson came" : "lessons came"} back after injection`,
      sub: "the reminder was not enough; consider escalating",
      expand: recurred,
      actions: [link("Lessons", "/library/lessons")],
    });
  }
  if (input.jobs) {
    fyi.unshift({ id: "jobs:health", tone: input.jobs.failing ? "warn" : "ok", icon: input.jobs.failing ? "warning" : "success", title: input.jobs.failing ? `${input.jobs.failing} of ${input.jobs.on} jobs failing` : `${input.jobs.on} jobs on, all healthy`, sub: input.reportsToday.length ? `reports today: ${input.reportsToday.join(", ")}` : "no report today yet", actions: [link("Jobs", "/system?tab=jobs")] });
  }
  if (input.notices.length) {
    const n = [...input.notices].sort((a, b) => b.at.localeCompare(a.at));
    fyi.push({ id: "notices", tone: "none", icon: "info", title: n[0].text, sub: `latest of ${n.length} notices from sessions this week`, expand: n.slice(0, 6).map((x) => `${x.at.slice(5, 16).replace("T", " ")} ${x.kind}: ${x.text}`), actions: [] });
  }

  const running: SideRow[] = input.agentRunning.map((t) => ({ id: `agent:${t.id}`, tone: "ok", icon: "bot", title: t.title, sub: `${t.ref} · owner ai · ${t.live ? "session working now" : "in progress"}`, actions: [], task: t.id }));
  const ready: SideRow[] = input.agentReady.map((t) => ({ id: `ready:${t.id}`, tone: "none", icon: "bot", title: t.title, sub: `${t.ref} · has a brief`, actions: [link("Open", `/tasks?task=${encodeURIComponent(t.id)}`)], task: t.id }));
  if (input.agentReadyTotal > ready.length) ready.push({ id: "ready:more", tone: "none", icon: "layers", title: `and ${input.agentReadyTotal - ready.length} more ready`, sub: "on Tasks, ready for an agent", actions: [link("Tasks", scopeHref("ready"))] });

  const needGroups: SideGroup[] = [
    { id: "broken", title: "Broken", rows: broken, empty: input.jobs ? `Nothing is broken: ${input.jobs.on} jobs on, no failing runs.` : "Job health could not be read." },
    { id: "decide", title: "Decide", why: "someone is waiting for the answer", rows: decide },
    { id: "review", title: "Review", rows: review },
    { id: "investigations", title: "Investigations", why: inv.some((r) => r.icon === "clock") ? "old ones ask you to confirm" : undefined, rows: inv },
    { id: "other", title: "From modules", rows: other },
  ].filter((g) => g.rows.length || g.id === "broken");
  // Broken goes first only when something is; an empty Broken is the calm last line.
  if (!broken.length) needGroups.push(needGroups.shift() as SideGroup);

  const doddGroups: SideGroup[] = [
    { id: "release", title: "Release", rows: release },
    { id: "cleanup", title: "Clean up", rows: cleanup },
    { id: "learning", title: "Learning loop", rows: lessons },
    { id: "fyi", title: "FYI", fyi: true, rows: fyi },
  ].filter((g) => g.rows.length);

  const count = (gs: SideGroup[]) => gs.reduce((n, g) => n + g.rows.filter((r) => r.tone !== "ok").length, 0);
  const toneOf = (gs: SideGroup[]): SideTone =>
    gs.some((g) => g.rows.some((r) => r.tone === "danger")) ? "danger" : gs.some((g) => !g.fyi && g.rows.some((r) => r.tone === "accent" || r.tone === "warn")) ? "accent" : "none";

  const agentGroups: SideGroup[] = [
    { id: "running", title: "Running", rows: running, empty: "No agent is working on a task right now." },
    { id: "ready", title: "Ready to hand off", rows: ready, empty: "No AI task has a brief yet." },
  ];
  return [
    { id: "need", label: "Needs you", tone: toneOf(needGroups), count: count(needGroups), groups: needGroups },
    { id: "agents", label: "Agents", tone: "none", count: running.length + input.agentReadyTotal, groups: agentGroups },
    { id: "dodd", label: "Dodd", tone: toneOf(doddGroups), count: count(doddGroups.filter((g) => !g.fyi)), groups: doddGroups },
  ];
}
