"use client";

// Overview, the page at "/" (frame 0033, phone 0034): how the work and the workspace are doing, and where to look. Only the first steps of a new workspace change something;
// every number, row and failure leads to its own page. The numbers are lib/pages/overview.ts.
// Pinned by scripts/overview-page.selftest.ts and e2e/specs/36-overview.spec.mjs.

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AgendaRow, EmptyState, FlowChart, HealthStrip, Icon, InlineAlert, Metric, ProjectRow, Row, RowList, SectionHeader, ShowMore, Skeleton, statusOf,
  TextLink, Time, timeWords, type HealthLine, type RowLayout,
} from "@dodd/ui";
import { useListFocus } from "@/components/page/use-list-focus";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useRegularRead } from "@/components/page/use-regular-read";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { PageTitle } from "@/components/shell/TopBar";
import { pushStopWords } from "@/lib/content-push";
import type { OverviewNumber, OverviewPage, OverviewPart } from "@/lib/pages/overview";
import { counted, eachOnce, firstNames, rowNumbers } from "@/lib/pages/words";
import { OverviewUpdated } from "./OverviewUpdated";
import { FirstSteps } from "./FirstSteps";
import { useLinkFocus } from "./use-link-focus";
import { useNewMarks } from "./use-new-marks";

/** The event stream tells of tasks, roadmaps, questions and the activity log; job runs, packs and backups only show in a read. */
const READ_AGAIN_MS = 2 * 60_000;
/** Lines of jobs in Health; what is left has one line, and a single job that is left has that line for itself. */
const MOST_JOBS = 3;
/** A backup older than this is shown as stale. */
const BACKUP_DAYS = 7;
/** Rows of "Coming up" in one column, where the list doesn't scroll by itself (app/styles/overview.css). */
const MOST_COMING = 20;
/** Its rest was asked for: also after Back from one of those rows, which takes the focus again. */
let showedAll = false;
/** What the link beside "Coming up" leads to: the tasks alone, today's too. The dated steps of the roadmaps have no list of their own. */
const ALL_COMING = "Tasks due this week";
const DONE_LAYOUT: RowLayout = { key: 48, cells: [{ width: 56, end: true }] };

const NOTHING: OverviewNumber = { value: null, partial: false, note: "", days: [] };
const blank: OverviewPage = {
  timeZone: "UTC", waiting: NOTHING, overdue: NOTHING, dueToday: NOTHING, failing: { ...NOTHING, latest: null }, projects: null, coming: null, flow: null,
  health: { jobs: null, packs: null, backup: null, push: null }, done: null, start: null, missing: {},
};

interface Clock { now: number; timeZone: string }
/** "03:00" for today, "yesterday 03:00", "20 Dec 03:00". */
const clockOf = (at: string, clock: Clock) => timeWords({ value: at, ...clock, format: "clock" })?.text.replace(/^today /, "") ?? "";

const IDLE = { off: "scheduler is off", paused: "all jobs are paused" };

/** `whole`: every source of Health could be read. One green line only when nothing is wrong and nothing is unknown. */
function healthLines({ health: { jobs, packs, backup, push }, failing: { value: failingNow, partial, latest } }: OverviewPage, whole: boolean, clock: Clock): HealthLine[] {
  const packWords = packs?.names.length ? (packs.behind ? (packs.behind.length ? `${packs.behind.length} of ${packs.names.length} behind` : `${packs.names.length} current`) : `${packs.names.length} installed`) : null;
  const last = backup && backup !== "none" ? backup.at : null;
  const backupOld = Boolean(last && clock.now - Date.parse(last) > BACKUP_DAYS * 86_400_000);
  const runs = jobs?.dots.length ? { runs: jobs.dots, label: "The last run of each job", dense: true } : undefined;
  if (whole && !push && failingNow === 0 && !partial && jobs && !jobs.idle && !jobs.trouble.length && packs && !packs.partial && !packs.behind?.length && last && !backupOld) {
    const said = [jobs.ended ? `${counted(jobs.ended, "job run")} ok in 24h` : "no job runs in 24h", packWords && `${packWords.replace(" ", packs.names.length === 1 ? " pack " : " packs ")}`, `last backup ${clockOf(last, clock)}`];
    return [{ name: "All healthy", state: "healthy", text: said.filter(Boolean).join(" · "), href: "/system", runs }];
  }
  // A job that runs again or was switched off is not among the failing ones, as in the number above.
  const failing = jobs?.trouble.find((t) => t.is === "failed" && !t.since && !t.now);
  const others = jobs?.trouble.filter((t) => t !== failing) ?? [];
  const named = others.length === MOST_JOBS + 1 ? others : others.slice(0, MOST_JOBS), rest = others.slice(named.length);
  // A failure always has its run in `trouble`; should it not, the counts still know of it.
  const unnamed = !failing && failingNow ? { detail: latest ? `${latest.label} · ${clockOf(latest.at, clock)}` : `${failingNow} failing`, href: "/system?status=failing" } : {};
  const ran = jobs && [jobs.ended ? `${jobs.ok} of ${jobs.ended} ok in 24h` : "no runs in 24h", jobs.idle && IDLE[jobs.idle]].filter(Boolean).join(" · ");
  return [
    {
      name: "Jobs", state: failing || failingNow ? "failed" : !jobs || failingNow === null || partial ? "unavailable" : jobs.idle || others.some((t) => !t.since) ? "stale" : "healthy", runs,
      text: ran, href: "/system", ...unnamed, ...(failing ? { detail: `${failing.label} · ${clockOf(failing.at, clock)}`, href: failing.href } : {}),
    },
    ...named.map((t): HealthLine => {
      const is = t.is === "failed" ? "failed" : t.refused ? "a tool was refused" : "its report can't be read", at = clockOf(t.at, clock);
      return { name: t.label, href: t.href, ...(t.since ? { state: "recovered", text: `${is.replace("can't", "couldn't")} ${at}, ok since` } : t.is === "failed" ? { state: t.now ? "stale" : "failed", text: t.now ? `${is}, ${t.now === "running" ? "runs again now" : "is switched off now"}` : is, detail: at } : { state: "stale", text: `${is}, check the result`, detail: at }) };
    }),
    ...(rest.length ? [{ name: `${rest.length} more jobs`, href: "/system", ...(rest.every((t) => t.since) ? { state: "recovered", text: `${rest.every((t) => t.is === "failed") ? "failed" : "a bad result"} earlier, ok since` } : { state: "stale", text: "a result to look at" }) } as HealthLine] : []),
    ...(packs ? (packWords ? [{ name: "Packs", state: packs.partial || packs.behind?.length ? "stale" : "healthy", text: packs.partial ? `${packWords}, not all can be read` : packWords, detail: packs.behind?.length ? packs.behind : packs.names, href: "/system?tab=versions" } as HealthLine] : packs.partial ? [{ name: "Packs", state: "unavailable" } as HealthLine] : []) : [{ name: "Packs", state: "unavailable" } as HealthLine]),
    { name: "Backups", state: backup === "none" || backupOld ? "stale" : last ? "healthy" : "unavailable", text: backup === "none" ? "none yet" : last ? `last ${clockOf(last, clock)}` : null },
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
  const keepLink = useLinkFocus(list, Boolean(v));
  const isNew = useNewMarks(v?.done ?? null, v?.asOf, now);
  const clock = { now, timeZone };

  // Which Retry was pressed: a refresh that starts by itself turns none of them.
  const [pressed, setPressed] = useState<"sources" | "page" | null>(null);
  const press = (which: "sources" | "page") => () => { setPressed(which); retry(); };
  const retrying = (which: "sources" | "page") => pressed === which && (asking || refreshing);

  // Back gives the focus to the row or the link that was opened, which may lie further down in a list that scrolls by itself.
  useEffect(() => { if (v && list.current?.contains(document.activeElement)) document.activeElement!.scrollIntoView({ block: "nearest" }); }, [Boolean(v)]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the rows are there

  // In one column the rest of what comes up waits behind a button: the dated steps of the roadmaps stand on no other list. The first row that
  // it brings takes the focus, because the button is gone then.
  const [allComing, setAllComing] = useState(showedAll);
  const coming = useRef<HTMLDivElement>(null), asked = useRef(false);
  const showAll = () => { showedAll = true; asked.current = true; setAllComing(true); };
  useEffect(() => { if (asked.current) coming.current?.querySelectorAll<HTMLElement>(".dodd-row a[data-part='title']")[MOST_COMING]?.focus(); }, [allComing]);

  /** What can't be read, each source once, however many parts need it. The parts only say what isn't known. */
  const unread = eachOnce(Object.values(v?.missing ?? {}).flat());
  const lacks = (part: OverviewPart) => Boolean(v?.missing[part]?.length);
  // Without any good read it isn't known what failed: the alert has all that is known.
  const unknown = <EmptyState text={good ? "Not known: the tasks can't be read." : "Not known: Overview can't be read."} />;

  /** `better` colours the change and says "lower is better", so it is only there beside a change. Due today has no better way. */
  const metric = (n: OverviewNumber | undefined, better?: "down") => ({
    as: Link, layout: "card" as const, loading: !v, history: v ? n?.days : ("loading" as const), note: n?.note,
    // As the menu's badge: "at least none" says nothing, so a zero that isn't whole is not known.
    value: n?.partial ? (n.value ? `${n.value}+` : null) : n?.value, change: n?.change === undefined ? undefined : { by: n.change, since: "since yesterday" }, better: n?.change ? better : undefined,
  });
  const failing = v?.failing;
  /** The link under the projects. Without a row above it there is nothing the others are quieter than. */
  const otherProjects = ({ rows, more, quiet, unsure }: NonNullable<OverviewPage["projects"]>) =>
    !rows.length ? (unsure || quiet === 1 ? counted(quiet, "project") : `All ${quiet} projects`)
      : [more ? `and ${more} more with work waiting` : "", quiet ? `and ${quiet} ${unsure ? "other" : "quieter"} ${quiet === 1 ? "project" : "projects"}` : ""].filter(Boolean).join(", ");

  return (
    <>
      <PageTitle
        title="Overview"
        sub={good ? <OverviewUpdated asOf={good.asOf} {...clock} retrying={retrying("page")} onRetry={press("page")} watch={watch} /> : view ? "Not read yet" : "Loading…"}
      />
      <div ref={list} className="dodd-overview" role="group" aria-label="Overview" tabIndex={-1} {...watch} onClickCapture={(e) => { watch.onClickCapture(e); keepLink(e); }}>
        <div data-part="top">
          {view?.error ? <InlineAlert tone="error" text={good ? "Overview can't be read now. This is what was read before." : "Overview can't be read"} sources={[view.error, ...unread]} onRetry={press("page")} retrying={retrying("page")} focusAfter={list} />
            : unread.length ? <InlineAlert tone="partial" text={`Some of this page can't be read: ${firstNames(unread.map((s) => s.name))}`} sources={unread} onRetry={press("sources")} retrying={retrying("sources")} focusAfter={list} /> : null}
          {v?.health.push ? <InlineAlert tone="warning" text={pushStopWords(v.health.push)} focusAfter={list} /> : null}
          {good?.start ? <FirstSteps steps={good.start} onChanged={refresh} /> : null}
          <div data-part="numbers">
            <Metric {...metric(v?.waiting, "down")} label="Decisions waiting" href="/review" tone={v?.waiting.value ? "amber" : "neutral"} />
            <Metric {...metric(v?.overdue, "down")} label="Overdue tasks" href="/tasks?due=overdue" />
            <Metric {...metric(v?.dueToday)} label="Due today" href="/tasks?due=today" />
            <Metric {...metric(failing, "down")} label="Failing jobs" href="/system?status=failing" tone={failing?.value ? "coral" : "neutral"} note={[failing?.latest ? `${failing.latest.label} failed ${clockOf(failing.latest.at, clock)}` : "", failing?.note].filter(Boolean).join(" · ")} />
          </div>
        </div>

        <div data-part="wide">
          <Section name="projects" title="Projects needing attention">
            {!v ? <Skeleton label="Loading projects" layout="project" rows={6} /> : !v.projects ? unknown : (
              <>
                {v.projects.rows.length ? (
                  <RowList label="Projects needing attention" layout="project">
                    {v.projects.rows.map((p) => (
                      <ProjectRow
                        key={p.key} as={Link} {...clock} href={`/projects/${encodeURIComponent(p.key)}`} recordKey={p.key} title={p.name}
                        {...rowNumbers(p)} lastActivity={p.lastActivity} status={p.state}
                      />
                    ))}
                  </RowList>
                ) : <EmptyState text={v.projects.unsure ? "No project is known to need attention" : "No project needs attention"} />}
                {v.projects.more + v.projects.quiet ? (
                  <TextLink as={Link} kind="more" href="/projects" label={otherProjects(v.projects)} />
                ) : null}
              </>
            )}
          </Section>
          <Section name="coming" title="Coming up · 7 days" more={<TextLink as={Link} kind="more" href="/tasks?due=week" label={ALL_COMING} />}>
            <div ref={coming} data-part="scroll" data-all={allComing || undefined}>
              {!v ? <Skeleton label="Loading what comes up" layout="agenda" rows={8} /> : !v.coming ? unknown : v.coming.length ? (
                <>
                  <RowList label="Coming up in the next 7 days" layout="agenda">
                    {v.coming.map((c) => (
                      <AgendaRow
                        key={c.id} as={Link} {...clock} href={c.href} date={c.date} recordKey={c.key} title={c.title} owner={c.owner ?? undefined}
                        status={{ kind: statusOf(c.status.is, { open: "todo", active: "running" }).kind, label: c.status.label }}
                      />
                    ))}
                  </RowList>
                  {v.coming.length > MOST_COMING && !allComing ? <ShowMore count={v.coming.length - MOST_COMING} onMore={showAll} /> : null}
                </>
              ) : <EmptyState text={lacks("coming") ? "Nothing is known to be due in the next 7 days" : "Nothing is due in the next 7 days"} />}
            </div>
          </Section>
        </div>

        <div data-part="narrow">
          <Section name="flow" title="Flow · 14 days">
            <FlowChart label="Tasks opened and closed" days={v?.flow} closedHref="/tasks?status=closed&closed=14d" loading={!v} as={Link} {...clock} />
          </Section>
          <Section name="health" title="Health">
            <HealthStrip as={Link} lines={v ? healthLines(v, !lacks("health"), clock) : ["Jobs", "Packs", "Backups"].map((name) => ({ name, state: "loading" }))} />
          </Section>
          <Section name="done" title="Since yesterday" more={<TextLink as={Link} kind="more" href="/activity?since=24h" label="All activity" />}>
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
              ) : !good ? unknown : <EmptyState text={lacks("done") || !v.done ? "Nothing is known to have been finished since yesterday" : "No release, mission, roadmap step or agent task was finished since yesterday"} />}
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
