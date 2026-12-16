// Activity > Feed (/activity, frame 0174): one table of what happened, newest
// first, grouped by day: task changes, captures and triage, questions asked and
// answered, sessions accounted for, schedule and pause changes, mission status,
// and scheduled job runs. The period (?days=1|7|30|90) and the area
// (?area=task|inbox|decision|session|job|mission) are two joined controls with
// counts; ?q= filters the events' text; ?limit= shows more. Each event names its
// record (a link where it has one) and who did it, as .dodd/activity records it
// (dashboard, claude through the MCP server, the scheduler, a script).

import Link from "next/link";
import type { ActivityEvent } from "@dodd/tasks";
import { activityFeed } from "@/lib/data/activity";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { PageHeading } from "@/components/ui/PageFrame";
import { Segmented } from "@/components/ui/Segmented";
import { CompactFilters } from "@/components/ui/CompactFilters";

const AREAS: { id: string; label: string; kinds: string[] }[] = [
  { id: "all", label: "All", kinds: [] },
  { id: "task", label: "Task", kinds: ["task."] },
  { id: "inbox", label: "Inbox", kinds: ["inbox."] },
  { id: "decision", label: "Decision", kinds: ["decision."] },
  { id: "session", label: "Session", kinds: ["session."] },
  { id: "job", label: "Job", kinds: ["job.", "jobs."] },
  // Status changes of missions and of meta initiatives (same lifecycle).
  { id: "mission", label: "Mission", kinds: ["mission.", "initiative."] },
];
const SPANS = [1, 7, 30, 90];
const KEPT = 1000;
const PAGE = 100;

const areaId = (kind: string) => AREAS.find((a) => a.kinds.some((k) => kind.startsWith(k)))?.id ?? "other";
const ACTOR: Record<string, string> = { dashboard: "You", claude: "Claude (MCP)", scheduler: "Scheduler" };

/** A failed or degraded run says so in words, not only by colour. */
function areaWord(e: ActivityEvent): { word: string; tone?: "danger" | "warn" } {
  const a = AREAS.find((x) => x.id === areaId(e.kind));
  const word = a?.label ?? e.kind.split(".")[0];
  if (e.kind === "job.run" && /failed$/.test(e.title)) return { word: "Job failed", tone: "danger" };
  if (e.kind === "job.run" && /degraded$/.test(e.title)) return { word: "Job degraded", tone: "warn" };
  return { word };
}

function dayLabel(at: string): string {
  const d = new Date(at);
  const today = new Date();
  const yest = new Date(Date.now() - 86_400_000);
  const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
  if (d.toDateString() === today.toDateString()) return `Today · ${date}`;
  if (d.toDateString() === yest.toDateString()) return `Yesterday · ${date}`;
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

export function ActivityFeed({ days: rawDays, area: rawArea, q: rawQ, limit: rawLimit }: { days?: string; area?: string; q?: string; limit?: string }) {
  const days = SPANS.includes(Number(rawDays)) ? Number(rawDays) : 7;
  const area = AREAS.find((a) => a.id === rawArea) ?? AREAS[0];
  const q = (rawQ ?? "").trim();
  const limit = Math.min(KEPT, Math.max(PAGE, Number(rawLimit) || PAGE));
  const all = activityFeed({ days, limit: KEPT });
  const needle = q.toLowerCase();
  const matching = needle ? all.filter((e) => `${e.title} ${e.detail ?? ""} ${e.ref ?? ""} ${e.actor ?? ""}`.toLowerCase().includes(needle)) : all;
  const counts = new Map<string, number>([["all", matching.length]]);
  for (const e of matching) counts.set(areaId(e.kind), (counts.get(areaId(e.kind)) ?? 0) + 1);
  const inArea = area.id === "all" ? matching : matching.filter((e) => areaId(e.kind) === area.id);
  const shown = inArea.slice(0, limit);
  const byDay = new Map<string, ActivityEvent[]>();
  for (const e of shown) {
    const day = dayLabel(e.at);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  const dayTotals = new Map<string, number>();
  for (const e of inArea) dayTotals.set(dayLabel(e.at), (dayTotals.get(dayLabel(e.at)) ?? 0) + 1);
  const href = (p: { days?: number; area?: string; limit?: number }) => {
    const u = new URLSearchParams({ days: String(p.days ?? days), area: p.area ?? area.id });
    if (q) u.set("q", q);
    if (p.limit) u.set("limit", String(p.limit));
    return `/activity?${u}`;
  };
  const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

  return (
    <div className="pulse-page act-page">
      <PageHeading title="Activity" sub={`Last ${days === 1 ? "day" : `${days} days`} · ${all.length} event${all.length === 1 ? "" : "s"} · read from .dodd/activity and the job runs`} />
      <div className="jtools">
        {/* The button names a period other than the default week, then the area: "30 days · All". */}
        <CompactFilters summary={days === 7 ? area.label : `${days === 1 ? "1 day" : `${days} days`} · ${area.label}`}>
          <div className="jfilters">
            <Segmented label="Period" value={String(days)} options={SPANS.map((d) => ({ id: String(d), label: d === 1 ? "1 day" : `${d} days`, href: href({ days: d }) }))} />
            <Segmented label="Area" value={area.id} options={AREAS.map((a) => ({ id: a.id, label: a.label, count: counts.get(a.id) ?? 0, href: href({ area: a.id }) }))} />
          </div>
        </CompactFilters>
        <form action="/activity" method="get" role="search" className="act-search">
          <input type="hidden" name="days" value={days} />
          <input type="hidden" name="area" value={area.id} />
          <input type="search" name="q" defaultValue={q} placeholder="Filter events…" aria-label="Filter events" />
        </form>
      </div>
      {inArea.length === 0 ? (
        <EmptyBlock title={q ? `No events match "${q}" in this window` : area.id === "all" ? "Nothing recorded in this window" : `No ${area.label.toLowerCase()} events in this window`}>
          Changes made from now on (tasks, the brain dump, questions, schedules) show up here.
          {days < 90 ? " A longer window may hold earlier ones." : ""}
        </EmptyBlock>
      ) : (
        <div className="act-wrap">
        <div className="act-table" role="table" aria-label="Activity, newest first">
          <div className="act-row act-cols" role="row">
            <span role="columnheader">Time</span>
            <span role="columnheader">Area</span>
            <span role="columnheader">Event</span>
            <span role="columnheader" className="act-c-rec">Record</span>
            <span role="columnheader" className="act-c-by">By</span>
          </div>
          {[...byDay.entries()].map(([day, rows]) => (
            <div key={day} role="rowgroup" aria-label={day}>
              <div className="act-day" role="row">
                <span role="cell">
                  {day} · {dayTotals.get(day) ?? rows.length} event{(dayTotals.get(day) ?? rows.length) === 1 ? "" : "s"}
                </span>
              </div>
              {rows.map((e, i) => {
                const a = areaWord(e);
                return (
                  <div key={`${e.at}-${e.kind}-${e.ref ?? i}`} className="act-row" role="row">
                    <span role="cell" className="act-c-time" suppressHydrationWarning>{time(e.at)}</span>
                    <span role="cell" className="act-c-area">
                      <span className="act-area" data-area={areaId(e.kind)} data-tone={a.tone}>{a.word}</span>
                    </span>
                    <span role="cell" className="act-c-event">
                      <span className="act-title">{e.title}</span>
                      {e.detail ? <small>{e.detail}</small> : null}
                    </span>
                    <span role="cell" className="act-c-rec">
                      {e.ref ? e.href ? <Link href={e.href}>{e.ref}</Link> : <code>{e.ref}</code> : e.href ? <Link href={e.href}>Open</Link> : null}
                    </span>
                    <span role="cell" className="act-c-by">{e.actor ? ACTOR[e.actor] ?? e.actor : ""}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
          <div className="act-foot">
            <span>
              Showing {shown.length} of {inArea.length} · up to {KEPT} events are kept
            </span>
            {shown.length < inArea.length ? (
              <Link href={href({ limit: limit + PAGE })} className="c-btn c-btn--secondary" scroll={false}>
                <span>Show more</span>
              </Link>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
