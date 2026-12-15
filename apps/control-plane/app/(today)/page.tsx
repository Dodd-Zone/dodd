// Today — the home page, a server component (frame 0111, phone 0151).
//
// Needs you (lib/data/today-side.ts sorts lib/data/attention.ts; Agents and Dodd
// fold under it), the Open agenda (lib/data/today-plan.ts, ordered by
// compareFocus: deadline first, plan second; Now and the week line at its top),
// and on the right Session continuity (lib/data/today-continuity.ts) and the
// Workspace counts. A quiet Sources band at the bottom keeps the module tiles,
// reports and activity. The layout is components/today/TodayView.tsx.
//
// A source that failed is named in the note; it is never read as "nothing wrong".

import fs from "node:fs";
import { Suspense } from "react";
import path from "node:path";
import { DEFAULT_SETTINGS, type Task } from "@dodd/tasks";
import { listPresence } from "@dodd/core-lib/presence";
import { readNotices } from "@dodd/core-lib/notices";
import { labelChoices, projectChoices, taskStore, workspaceToday } from "@/lib/data/tasks";
import { buildWorkPlan, liveByTask, type PresenceLike } from "@/lib/data/today-plan";
import { buildSide, type SideInput } from "@/lib/data/today-side";
import { STATE_ROOT } from "@/lib/config";
import type { AttentionAction } from "@/lib/attention-actions";
import type { ReleaseCheckRepo } from "@/lib/data/install";
import { loadNeedsYou } from "@/lib/data/needs-you";
import { ready, empty, failed, type AsyncState } from "@/components/primitives/async";
import { localISODate } from "@/lib/data/attention";
import { displayTitle, ago, until } from "@/lib/format/display";
import type { Report } from "@/lib/scan";
import { visibleCount, type InboundFeed } from "@/lib/data/inbound";
import { describeFreshness } from "@/lib/format/freshness";
import type { OverviewTile } from "@/lib/overview-registry";
import { activityFeed } from "@/lib/data/activity";
import { areaOf } from "@/components/activity/ActivityRows";
import { SourceCard, SourceGrid, SourceRow } from "@/components/today/Sources";
import { listPacks } from "@/lib/data/packs";
import { readPackSnapshot } from "@/lib/data/pack-snapshot";
import { TodayView } from "@/components/today/TodayView";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { resolveNav } from "@/lib/nav";
import { timed } from "@/lib/perf";
import { taskChipsFor } from "@/lib/data/task-chips";
import { recentSessions } from "@/lib/data/continuity-sessions";
import { buildContinuity } from "@/lib/data/today-continuity";
import { SessionContinuity } from "@/components/today/Continuity";
import { joinMessages } from "@/lib/page-format";
import { WorkspaceLoading, WorkspaceSummary, type WorkspaceData } from "@/components/today/Workspace";
import { loadProjects } from "@/lib/data/projects";
import { getShellSignals } from "@/lib/data/server";
import { inboxNotesChecked } from "@/lib/data/tasks";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

/** A tile name the registry accepts but this page does not draw: a new tile id fails typecheck here until it has a card. */
function unknownTile(tile: never): null {
  void tile;
  return null;
}

/** Rows a Sources card shows before it points at the full list. */
const CARD_ROWS = 4;

/** Turn a settled promise into the Async state the render contract wants.
 *
 *  `isError` matters as much as `isEmpty`. Several sources here do not
 *  reject on failure — they resolve with a result object carrying an
 *  `error` field, because they were written to keep an API route
 *  responding. Without an explicit check, a corrupt cache file resolved
 *  successfully with `cached: false` and rendered as the empty state,
 *  telling the user nothing is there when in fact the file is unreadable. */
function stateOf<T>(
  source: string,
  settled: PromiseSettledResult<T>,
  isEmpty: (v: T) => boolean,
  isError?: (v: T) => string | null,
): AsyncState<T> {
  if (settled.status === "rejected") {
    const reason = settled.reason;
    return failed(source, reason instanceof Error ? reason.message : String(reason));
  }
  const message = isError?.(settled.value) ?? null;
  if (message) return failed(source, message);
  return isEmpty(settled.value) ? empty() : ready(settled.value);
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** What each release branch has that its newest release lacks (release-check.json, written by the release-check job). */
function releaseFacts(): Pick<SideInput, "unreleased" | "releaseCheckedAt"> {
  const check = readJson<{ checkedAt?: string; repos?: ReleaseCheckRepo[] }>(path.join(STATE_ROOT, "cache", "updates", "release-check.json"));
  const repos = Array.isArray(check?.repos) ? check.repos.filter((r) => r && typeof r.name === "string") : [];
  return {
    releaseCheckedAt: check?.checkedAt ?? null,
    unreleased: repos.map((r) => ({
      name: r.name,
      count: r.unreleased?.count ?? 0,
      base: r.unreleased?.base ?? null,
      prepared: r.unreleased?.prepared ?? null,
      titles: (r.unreleased?.changes ?? []).map((c) => (c.pr != null ? `#${c.pr} ${c.title}` : c.title)),
    })),
  };
}

/** Notices sessions sent each other this week (release holds, stage moves). */
function noticeFacts(): SideInput["notices"] {
  try {
    const week = Date.now() - 7 * 86_400_000;
    return readNotices(STATE_ROOT)
      .filter((n) => Date.parse(n.at) >= week)
      .map((n) => ({ at: n.at, kind: n.kind, text: n.text }));
  } catch {
    return [];
  }
}

/** The Workspace block: projects with their open tasks and questions, active missions, inbox and inbound counts. */
async function workspaceData(): Promise<WorkspaceData> {
  const unreadable: string[] = [];
  const [projects, signals] = await Promise.allSettled([loadProjects(), getShellSignals()]);
  let list: WorkspaceData["projects"] = null;
  if (projects.status === "fulfilled" && projects.value.ok) {
    list = projects.value.model.projects
      .filter((p) => p.status !== "archived")
      .map((p) => ({ key: p.key, name: p.name, accent: p.accent, open: p.open, questions: p.questions, status: p.status === "paused" ? "Paused" : "Active" }));
  } else unreadable.push("projects");
  const sig = signals.status === "fulfilled" ? signals.value : null;
  if (sig?.activeMissions == null) unreadable.push("missions");
  if (sig?.inboundItems == null) unreadable.push("inbound");
  let inbox: number | null = null;
  try {
    inbox = inboxNotesChecked().notes.length;
  } catch {
    unreadable.push("inbox");
  }
  return { projects: list, missions: sig?.activeMissions ?? null, inbox, inbound: sig?.inboundItems ?? null, unreadable };
}

/** The Workspace block, streamed: the rest of Today never waits on the project manifests. */
async function WorkspaceBlock() {
  return <WorkspaceSummary data={await timed("workspace summary", () => workspaceData())} />;
}

export default async function TodayPage() {
  // Needs you and its sources come from one loader shared with /api/brief.
  const [ny, [activity], recent] = await Promise.all([
    loadNeedsYou(),
    Promise.allSettled([Promise.resolve().then(() => timed("activity feed", () => activityFeed({ days: 2, limit: 8 })))]),
    timed("session continuity", () => recentSessions()).catch(() => ({ sessions: [], unreadable: ["Sessions"] })),
  ]);
  const { contrib, reports, inbound, jobs, tasks, jobList, attention, unchecked } = ny;

  const labelOf = (source?: string) => contrib.inbound.find((s) => s.id === source)?.label ?? source ?? "";
  const sourceState = (t: OverviewTile) =>
    stateOf(
      `${labelOf(t.source)} cache`,
      inbound,
      (v) => (v.sources[t.source ?? ""]?.rows.length ?? 0) === 0,
      (v) => {
        const error = v.sources[t.source ?? ""]?.error;
        return typeof error === "string" ? error : null;
      },
    );

  const today = workspaceToday();
  const tasksList: Task[] | null = tasks.status === "fulfilled" ? tasks.value : null;
  const store = taskStore();
  const settings = (() => {
    try {
      return store.settings();
    } catch {
      return null;
    }
  })();

  // A live Claude session on a task (presence, working in the last 10 minutes),
  // matched by the task it names, the task's worker, or its worktree (liveByTask).
  let live = new Map<string, { session: string; branch?: string }>();
  try {
    live = liveByTask(listPresence(STATE_ROOT, { includeIdle: false }) as PresenceLike[], tasksList ?? []);
  } catch {
    /* presence is a hint: without it nothing is marked live */
  }
  // Open questions a task asked, with the buttons Needs you gives them.
  const questions = new Map<string, { question: string; actions: AttentionAction[] }>();
  for (const q of ny.questions.status === "fulfilled" ? ny.questions.value : []) {
    if (q.answer || q.asked_by.kind !== "task") continue;
    const a = attention.find((x) => x.id === `question:${q.id}`);
    if (a) questions.set(q.asked_by.ref, { question: q.question, actions: a.actions ?? [] });
  }

  const plan = tasksList ? buildWorkPlan(tasksList, today, projectChoices(tasksList), { live, questions, priorities: settings?.priorities }) : null;

  const side = buildSide({
    attention,
    investigations: (ny.investigations.status === "fulfilled" ? ny.investigations.value : []).map((i) => ({ slug: i.slug, title: displayTitle({ title: i.title, slug: i.slug }), date: i.date, status: i.triage.status, lastReviewed: i.triage.lastReviewed })),
    agentRunning: plan ? plan.doing.filter((t) => t.owner === "ai") : [],
    agentReady: plan?.agent ?? [],
    agentReadyTotal: plan?.readyTotal ?? 0,
    ...releaseFacts(),
    releases: ny.releases.status === "fulfilled" ? ny.releases.value : [],
    jobs: jobs.status === "fulfilled" ? { on: jobList.filter((j) => j.managedBy === "jobs" && j.enabled).length, failing: jobList.filter((j) => j.managedBy === "jobs" && j.enabled && (j.consecutiveFailures ?? 0) > 0).length } : null,
    reportsToday: reports.status === "fulfilled" ? [...new Set(reports.value.filter((r) => (r.date || "").slice(0, 10) === localISODate()).map((r) => r.job).filter(Boolean) as string[])] : [],
    notices: noticeFacts(),
    today,
  });

  const note = unchecked.length ? { text: `Could not read: ${joinMessages(unchecked, ", ")}.`, tone: "warn" as const } : null;
  const meta = { projects: tasksList ? projectChoices(tasksList) : [], labels: tasksList ? labelChoices(tasksList) : [], statuses: settings?.statuses ?? DEFAULT_SETTINGS.statuses, priorities: settings?.priorities ?? DEFAULT_SETTINGS.priorities, chips: tasksList ? taskChipsFor(tasksList) : {} };

  // ---- Sources band ----
  const cards: { key: string; order: number; node: React.ReactNode }[] = contrib.overview
    .map((t) => ({
      key: t.key,
      order: t.order,
      node:
        t.tile === "tickets" ? (
          <TicketsCard tile={t} label={labelOf(t.source)} state={sourceState(t)} />
        ) : t.tile === "upcoming" ? (
          <UpcomingCard tile={t} label={labelOf(t.source)} state={sourceState(t)} />
        ) : (
          unknownTile(t.tile)
        ),
    }))
    .sort((a, b) => a.order - b.order);

  const reportsState = stateOf("Reports", reports, (v) => v.length === 0);
  const activityState = stateOf("Activity", activity, (v) => v.length === 0);

  // The rail's Review number (the same cached read), so the link under Needs you and the rail agree.
  const review = await getShellSignals().then((s) => ({ count: s.reviewItems, partial: s.reviewPartial }), () => null);

  return (
    <TodayView plan={plan} side={side} meta={meta} note={note} review={review} continuity={<SessionContinuity data={buildContinuity(recent.sessions)} unreadable={recent.unreadable} />} workspace={<Suspense fallback={<WorkspaceLoading />}><WorkspaceBlock /></Suspense>} pageKeys={resolveNav(getWorkspaceSettings().navPages).pages.filter((p) => p.num).length}>
      <SourceGrid problems={contrib.problems.overview}>
        {listPacks().flatMap(pack => pack.pages.filter(page => page.today).map(page => (
          <div key={page.href} className="src-cell">
            <SourceCard icon="file" title={page.label} link={{ label: pack.label, href: page.href }}
              state={readPackSnapshot(page.module, page.id)} emptyText="This package has not produced a snapshot yet.">
              {snapshot => <SourceRow title={snapshot.summary || page.label} href={page.href} />}
            </SourceCard>
          </div>
        )))}
        {cards.map((c) => (
          <div key={c.key} className="src-cell">
            {c.node}
          </div>
        ))}
        <div className="src-cell">
          <ReportsCard state={reportsState} />
        </div>
        <div className="src-cell">
          <ActivityCard state={activityState} />
        </div>
      </SourceGrid>
    </TodayView>
  );
}

// ------------------------------------------------------------- Sources cards

function MoreRow({ hidden, href }: { hidden: number; href: string }) {
  return hidden > 0 ? <SourceRow title={`${hidden} more`} href={href} /> : null;
}

/** Ticket list from an Inbound source: key, title, status. */
function TicketsCard({ tile, label, state }: { tile: OverviewTile; label: string; state: AsyncState<InboundFeed> }) {
  const src = tile.source ?? "";
  return (
    <SourceCard
      icon="task"
      title={tile.title}
      label={label}
      state={state}
      emptyText={tile.emptyText ?? "Nothing in the cache yet."}
      foot={(feed) => describeFreshness(feed.sources[src])}
    >
      {(feed) => {
        const rows = (feed.sources[src]?.rows ?? []).filter((r) => !r.archived);
        return (
          <>
            {rows.slice(0, CARD_ROWS).map((row) => (
              // `status` is typed `unknown` on InboundRow: each source fills it
              // differently, so it is coerced at the render edge.
              <SourceRow key={row.key} lead={row.key} title={row.title ?? row.key} detail={row.status != null ? String(row.status) : undefined} href={row.url || "/inbound"} external={Boolean(row.url)} />
            ))}
            <MoreRow hidden={Math.max(visibleCount(feed.sources[src]), rows.length) - CARD_ROWS} href={tile.action?.href ?? "/inbound"} />
          </>
        );
      }}
    </SourceCard>
  );
}

/** Future rows from an Inbound source (calendar events), soonest first. */
function UpcomingCard({ tile, label, state }: { tile: OverviewTile; label: string; state: AsyncState<InboundFeed> }) {
  const src = tile.source ?? "";
  return (
    <SourceCard
      icon="today"
      title={tile.title}
      label={label}
      state={state}
      emptyText={tile.emptyText ?? "Nothing upcoming in the cache."}
      foot={(feed) => describeFreshness(feed.sources[src])}
    >
      {(feed) => {
        // The feed already drops past events and collapses recurring ones to
        // the next occurrence when supplied by an installed calendar provider.
        const upcoming = (feed.sources[src]?.rows ?? []).filter((r) => !r.archived).sort((a, b) => (a.age_iso || "").localeCompare(b.age_iso || ""));
        if (!upcoming.length) return <SourceRow title="Nothing scheduled ahead in the cached calendar window." />;
        return (
          <>
            {upcoming.slice(0, CARD_ROWS).map((row) => (
              <SourceRow key={row.key} lead={until(row.age_iso) || undefined} title={row.title ?? row.key} href={row.url || "/inbound"} external={Boolean(row.url)} />
            ))}
            <MoreRow hidden={upcoming.length - CARD_ROWS} href={tile.action?.href ?? "/inbound"} />
          </>
        );
      }}
    </SourceCard>
  );
}

/** Reports written today (the core's own card). */
function ReportsCard({ state }: { state: AsyncState<Report[]> }) {
  const today = localISODate();
  return (
    <SourceCard
      icon="file"
      title="Today's reports"
      link={{ label: "Reading queue", href: "/library?view=reading" }}
      state={state}
      emptyText="No scheduled job has written a report today."
    >
      {(all) => {
        const todays = all.filter((r) => (r.date || "").slice(0, 10) === today);
        if (!todays.length) return <SourceRow title={`Nothing written today yet. Most recent: ${displayTitle(all[0])} (${ago(all[0].mtime)}).`} />;
        return (
          <>
            {todays.slice(0, CARD_ROWS).map((r) => (
              <SourceRow key={r.id} lead={r.reviewed ? undefined : "new"} title={r.title} detail={r.job} href={`/library?item=${encodeURIComponent(r.id)}`} />
            ))}
            <MoreRow hidden={todays.length - CARD_ROWS} href="/library?view=reading" />
          </>
        );
      }}
    </SourceCard>
  );
}

/** The last things that happened (the activity log plus job runs). */
function ActivityCard({ state }: { state: AsyncState<Awaited<ReturnType<typeof activityFeed>>> }) {
  return (
    <SourceCard icon="pulse" title="Activity" link={{ label: "All activity", href: "/activity" }} state={state} emptyText="Nothing recorded in the last two days.">
      {(events) => (
        <>
          {events.slice(0, CARD_ROWS).map((e, i) => (
            <SourceRow
              key={`${e.at}-${e.kind}-${e.ref ?? i}`}
              lead={new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              title={e.title}
              detail={areaOf(e.kind)}
              href={e.href}
            />
          ))}
        </>
      )}
    </SourceCard>
  );
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/", await searchParams);
}
