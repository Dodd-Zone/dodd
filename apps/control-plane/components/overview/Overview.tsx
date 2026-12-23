"use client";

// Overview, the page at "/" (frame 0033, phone 0034): how the work and the workspace are doing, and where to look. It changes nothing;
// every number, row and failure leads to its own page. The numbers are lib/pages/overview.ts.
// Pinned by scripts/overview-page.selftest.ts and e2e/specs/36-overview.spec.mjs.

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AgendaRow, Button, EmptyState, FlowChart, Freshness, HealthStrip, Icon, InlineAlert, Metric, ProjectRow, Row, RowList, SectionHeader, Skeleton,
  Status, statusOf, TextLink, Time, timeWords, type HealthLine, type RowLayout,
} from "@dodd/ui";
import { useListFocus } from "@/components/page/use-list-focus";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useRegularRead } from "@/components/page/use-regular-read";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { PageHeading } from "@/components/ui/PageFrame";
import type { OverviewNumber, OverviewPage, OverviewPart } from "@/lib/pages/overview";
import { counted, firstNames } from "@/lib/pages/words";
import { useNewMarks } from "./use-new-marks";

/** The event stream tells of tasks, roadmaps, questions and the activity log; job runs, packs and backups only show in a read. */
const READ_AGAIN_MS = 2 * 60_000;
/** Without a good read for this long the page says so. */
const LATE_MINUTES = 5;
/** Lines of jobs in Health; what is left has one line. */
const MOST_JOBS = 3;
/** A backup older than this is shown as stale. */
const BACKUP_DAYS = 7;
const DONE_LAYOUT: RowLayout = { key: 48, cells: [{ width: 56, end: true }] };

const NOTHING: OverviewNumber = { value: null, partial: false, note: "", days: [] };
const blank: OverviewPage = {
  timeZone: "UTC", waiting: NOTHING, overdue: NOTHING, dueToday: NOTHING, failing: { ...NOTHING, latest: null }, projects: null, coming: null, flow: null,
  health: { jobs: null, packs: null, backup: null }, done: null, missing: {},
};

interface Clock { now: number; timeZone: string }
/** "03:00" for today, "yesterday 03:00", "20 Dec 03:00". */
const clockOf = (at: string, clock: Clock) => timeWords({ value: at, ...clock, format: "clock" })?.text.replace(/^today /, "") ?? "";

function healthLines({ jobs, packs, backup }: OverviewPage["health"], clock: Clock): HealthLine[] {
  const packWords = packs?.names.length ? (packs.behind ? (packs.behind.length ? `${packs.behind.length} of ${packs.names.length} behind` : `${packs.names.length} current`) : `${packs.names.length} installed`) : null;
  const last = backup && backup !== "none" ? backup.at : null;
  const backupOld = Boolean(last && clock.now - Date.parse(last) > BACKUP_DAYS * 86_400_000);
  const runs = jobs?.dots.length ? { runs: jobs.dots, label: "Job runs of the last 24 hours", dense: true } : undefined;
  if (jobs && packs && backup && !jobs.trouble.length && !packs.behind?.length && !backupOld) {
    const said = [jobs.ended ? `${counted(jobs.ended, "job run")} ok in 24h` : "no job runs in 24h", packWords && `${packWords.replace(" ", packs.names.length === 1 ? " pack " : " packs ")}`, last ? `last backup ${clockOf(last, clock)}` : "no backup yet"];
    return [{ name: "All healthy", state: "healthy", text: said.filter(Boolean).join(" · "), runs }];
  }
  const failing = jobs?.trouble.find((t) => t.is === "failed" && !t.since);
  const others = jobs?.trouble.filter((t) => t !== failing) ?? [];
  const more = others.length - MOST_JOBS;
  return [
    {
      name: "Jobs", state: !jobs ? "unavailable" : failing ? "failed" : others.some((t) => !t.since) ? "stale" : "healthy", runs,
      text: jobs ? (jobs.ended ? `${jobs.ok} of ${jobs.ended} ok in 24h` : "no runs in 24h") : null, ...(failing ? { detail: `${failing.label} · ${clockOf(failing.at, clock)}`, href: failing.href } : {}),
    },
    ...others.slice(0, MOST_JOBS).map((t): HealthLine => ({
      name: t.label, state: t.since ? "healthy" : t.is === "failed" ? "failed" : "stale", text: `${t.is === "check" ? "Check result" : "failed"}${t.since ? ", ok since" : ""}`, detail: clockOf(t.at, clock), href: t.href,
    })),
    ...(more > 0 ? [{ name: `${counted(more, "more job")} with a result to look at`, state: "stale", href: "/system" } as HealthLine] : []),
    ...(packs ? (packWords ? [{ name: "Packs", state: packs.behind?.length ? "stale" : "healthy", text: packWords, detail: packs.behind?.length ? packs.behind : packs.names, href: "/packs" } as HealthLine] : []) : [{ name: "Packs", state: "unavailable" } as HealthLine]),
    ...(backup === "none" ? [] : [{ name: "Backups", state: !last ? "unavailable" : backupOld ? "stale" : "healthy", text: last ? `last ${clockOf(last, clock)}` : null } as HealthLine]),
  ];
}

function Section({ name, title, more, children }: { name: string; title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section data-part={name} aria-label={title}>
      <SectionHeader title={title} level={2} action={more} />
      {children}
    </section>
  );
}

export function Overview({ view: given }: { view?: Loading<OverviewPage> }) {
  const workspaceZone = useWorkspaceZone();
  const arrived = usePageView<OverviewPage>(given, blank);
  // The last good view stays until the next one is there.
  const [view, setView] = useState(arrived);
  const [good, setGood] = useState(arrived?.error ? null : arrived);
  if (arrived && arrived !== view) setView(arrived);
  if (arrived && !arrived.error && arrived !== good) setGood(arrived);
  const v = good ?? view;
  const timeZone = v?.timeZone ?? workspaceZone ?? "UTC";
  const { now, refreshing, refresh } = usePageRefresh(view?.asOf, view ? "/api/overview/events" : undefined);
  const { asking, retry } = useRegularRead(view?.asOf, refresh, READ_AGAIN_MS);
  const { list, watch } = useListFocus(Infinity, Boolean(v));
  const isNew = useNewMarks(v?.done ?? null, v?.asOf, now);
  const clock = { now, timeZone };

  // Which Retry was pressed: a refresh that starts by itself turns none of them.
  const [pressed, setPressed] = useState<OverviewPart | "page" | null>(null);
  const press = (part: OverviewPart | "page") => () => { setPressed(part); retry(); };
  const retrying = (part: OverviewPart | "page") => pressed === part && (asking || refreshing);

  // Back gives the focus to the row that was opened, which may lie further down in a list that scrolls by itself.
  useEffect(() => { if (v && list.current?.contains(document.activeElement)) document.activeElement!.scrollIntoView({ block: "nearest" }); }, [Boolean(v)]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the rows are there

  const missing = (part: OverviewPart) => {
    const sources = v?.missing[part];
    return sources?.length ? <InlineAlert tone="partial" text={`Can't be read in full: ${firstNames([...new Set(sources.map((s) => s.name))])}`} sources={sources} onRetry={press(part)} retrying={retrying(part)} focusAfter={list} /> : null;
  };
  /** The tasks are named under the numbers; a part that is made of them only says why it is empty. */
  const noTasks = <EmptyState text="Not known: the tasks can't be read." />;

  /** `better` colours the change and says "lower is better", so it is only there beside a change. Due today has no better way. */
  const metric = (n: OverviewNumber | undefined, better?: "down") => ({
    as: Link, layout: "card" as const, loading: !v, history: v ? n?.days : ("loading" as const), note: n?.note,
    value: n?.partial && n.value !== null ? `at least ${n.value}` : n?.value, change: n?.change === undefined ? undefined : { by: n.change, since: "since yesterday" }, better: n?.change ? better : undefined,
  });
  const failing = v?.failing;
  const age = good ? Math.max(0, Math.floor((now - Date.parse(good.asOf)) / 60_000)) : 0;

  return (
    <>
      <PageHeading
        title="Overview"
        sub={!good ? (view ? "Not read yet" : "Reading…") : age < LATE_MINUTES ? <Freshness updatedAt={good.asOf} {...clock} exact={false} /> : (
          <span className="dodd-overview-late">
            <Status kind="attention" label={`Not updated for ${age} min`} />
            <Button variant="quiet" busy={retrying("page")} busyLabel="Retrying…" onClick={press("page")}>Retry</Button>
          </span>
        )}
      />
      <div ref={list} className="dodd-overview" role="group" aria-label="Overview" tabIndex={-1} {...watch}>
        <div data-part="top">
          {view?.error ? <InlineAlert tone="error" text={good ? "Overview can't be read now. This is what was read before." : "Overview can't be read"} sources={[view.error]} onRetry={press("page")} retrying={retrying("page")} focusAfter={list} /> : null}
          <div data-part="numbers">
            <Metric {...metric(v?.waiting, "down")} label="Decisions waiting" href="/review" tone={v?.waiting.value ? "amber" : "neutral"} />
            <Metric {...metric(v?.overdue, "down")} label="Overdue tasks" href="/tasks?due=overdue" />
            <Metric {...metric(v?.dueToday)} label="Due today" href="/tasks?due=today" />
            <Metric {...metric(failing, "down")} label="Failing jobs" href="/system?status=failing" tone={failing?.value ? "coral" : "neutral"} note={failing?.latest ? `${failing.latest.label} failed ${clockOf(failing.latest.at, clock)}` : ""} />
          </div>
          {missing("numbers")}
        </div>

        <div data-part="wide">
          <Section name="projects" title="Projects needing attention">
            {missing("projects")}
            {!v ? <Skeleton label="Loading projects" layout="project" rows={6} /> : !v.projects ? noTasks : (
              <>
                {v.projects.rows.length ? (
                  <RowList label="Projects needing attention" layout="project">
                    {v.projects.rows.map((p) => (
                      <ProjectRow
                        key={p.key} as={Link} {...clock} href={`/projects/${encodeURIComponent(p.key)}`} recordKey={p.key} title={p.name} open={{ count: p.open }} overdue={{ count: p.overdue }}
                        dueToday={{ count: p.dueToday }} decisions={{ count: p.decisions }} lastActivity={p.lastActivity} status={p.state}
                      />
                    ))}
                  </RowList>
                ) : <EmptyState text={v.projects.unsure ? "No project is known to need attention" : "No project needs attention"} />}
                {v.projects.more + v.projects.quiet ? (
                  <TextLink as={Link} kind="more" href="/projects" label={[v.projects.more ? `and ${v.projects.more} more with work waiting` : "", v.projects.quiet ? `and ${v.projects.quiet} ${v.projects.unsure ? "other" : "quieter"} ${v.projects.quiet === 1 ? "project" : "projects"}` : ""].filter(Boolean).join(", ")} />
                ) : null}
              </>
            )}
          </Section>
          <Section name="coming" title="Coming up · 7 days" more={<TextLink as={Link} kind="more" href="/tasks?due=week" label="All upcoming" />}>
            {missing("coming")}
            <div data-part="scroll">
              {!v ? <Skeleton label="Loading what comes up" layout="agenda" rows={8} /> : !v.coming ? noTasks : v.coming.length ? (
                <RowList label="Coming up in the next 7 days" layout="agenda">
                  {v.coming.map((c) => (
                    <AgendaRow
                      key={c.id} as={Link} {...clock} href={c.href} date={c.date} recordKey={c.key} title={c.title} owner={c.owner ?? undefined}
                      status={{ kind: statusOf(c.status.is, { open: "todo", active: "running" }).kind, label: c.status.label }}
                    />
                  ))}
                </RowList>
              ) : v.missing.coming?.length ? null : <EmptyState text="Nothing is due in the next 7 days" />}
            </div>
          </Section>
        </div>

        <div data-part="narrow">
          <Section name="flow" title="Flow · 14 days">
            <FlowChart label="Tasks opened and closed" days={v?.flow} closedHref="/tasks?status=closed&closed=14d" loading={!v} as={Link} {...clock} />
          </Section>
          <Section name="health" title="Health">
            {missing("health")}
            <HealthStrip as={Link} lines={v ? healthLines(v.health, clock) : ["Jobs", "Packs", "Backups"].map((name) => ({ name, state: "loading" }))} />
          </Section>
          <Section name="done" title="Since yesterday" more={<TextLink as={Link} kind="more" href="/activity?since=24h" label="All activity" />}>
            {missing("done")}
            <div data-part="scroll">
              {!v ? <Skeleton label="Loading what was finished" layout={DONE_LAYOUT} rows={6} /> : v.done?.length ? (
                <RowList label="Finished since yesterday" layout={DONE_LAYOUT}>
                  {v.done.map((d) => (
                    <Row
                      key={d.id} as={Link} href={d.href} className={isNew(d.id) ? "dodd-overview-new" : undefined} lead={<Icon name="check" />} recordKey={d.key ?? undefined} title={d.title}
                      meta={[<span key="at">{isNew(d.id) ? <span className="sr-only">New, </span> : null}<Time value={d.at} {...clock} format="ago" exact="row" /></span>]}
                    />
                  ))}
                </RowList>
              ) : v.missing.done?.length || !v.done ? null : <EmptyState text="Nothing changed since yesterday" />}
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
