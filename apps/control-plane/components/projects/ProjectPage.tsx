"use client";

// The page of a project around its tabs (frame 0051): the trail, the header with its numbers and repositories, and the tabs. Which tab is
// open, and what it holds, comes from the server (app/projects/[key]/page.tsx).
// Styles: app/styles/dodd-project.css. Pinned by scripts/project-page.selftest.ts and e2e/specs/38-project-page.spec.mjs.

import Link from "next/link";
import { useMemo, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Button, CopyButton, InlineAlert, Metric, RecordHeader, Time, type MetricProps } from "@dodd/ui";
import { Icon } from "@dodd/ui/icons/react";
import type { CountSeries } from "@dodd/tasks/counts";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { usePageView } from "@/components/page/use-page-view";
import { PageTitle } from "@/components/shell/TopBar";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { TabStrip } from "@/components/ui/TabStrip";
import type { PageError, PageView } from "@/lib/pages/page-view";
import type { LocalRepo, ProjectFacts, ProjectFigures, ProjectTies } from "@/lib/pages/project";
import type { TabProject } from "@/lib/pages/project-tab";
import { counted, firstNames } from "@/lib/pages/words";
import type { Branding } from "@/lib/project-branding";
import type { ReviewKind } from "@/lib/review-queue";
import { ProjectPageContext } from "./project-context";

/** Another tab takes the place of this one: Back leaves the project. */
const TabLink = (props: ComponentProps<typeof Link>) => <Link {...props} replace scroll={false} prefetch={false} />;

/** What has arrived last. It stays while the page is read again. */
function useLast<T extends object>(promise: Promise<PageView<T>>): PageView<T> | null {
  const arrived = usePageView<T>(promise, {} as T);
  const [last, setLast] = useState(arrived);
  if (arrived && arrived !== last) setLast(arrived);
  return arrived ?? last;
}

// ---- The numbers

/** The number, "9+" where a part of it could not be read, and how it moved, where yesterday's is known. */
function series(of: CountSeries | undefined): Pick<MetricProps, "value" | "history" | "change"> {
  if (!of || of.now === null) return { value: null };
  const known = !of.partial && !of.pastPartial && of.yesterday !== null;
  return { value: of.partial ? `${of.now}+` : of.now, history: of.days, ...(known ? { change: { by: of.now - of.yesterday!, since: "since yesterday" } } : {}) };
}

const NOUN: Record<ReviewKind, string> = { question: "question", candidate: "lesson", lesson: "lesson", update: "update", activation: "approval", proposal: "idea", inbound: "request", feedback: "feedback" };

/** "1 question · 1 lesson". Nothing where these are not the items that were counted. */
export function waitingWords(waiting: ProjectTies["waiting"], count: number | null | undefined): string {
  if (!count || waiting.length !== count) return "";
  const kinds = new Map<string, number>();
  for (const { kind } of waiting) kinds.set(NOUN[kind], (kinds.get(NOUN[kind]) ?? 0) + 1);
  return [...kinds].map(([noun, n]) => (noun === "feedback" ? `${n} ${noun}` : counted(n, noun))).join(" · ");
}

/** The four numbers. */
function numbers({ project: { key }, facts, view, ties }: { project: TabProject; facts: PageView<ProjectFacts> | null; view: PageView<{ figures: ProjectFigures | null }> | null; ties: PageView<ProjectTies> | null }) {
  const loading = !view;
  const { open, overdue, waiting, done } = view?.figures ?? {};
  const tab = `/projects/${encodeURIComponent(key)}?tab=tasks`;
  const late = series(overdue);
  const more = done ? done.now - done.before : 0;
  const card = { layout: "card", loading, as: TabLink } as const;
  return [
    <Metric key="open" {...card} label="Open" href={tab} {...series(open)} note={facts && facts.missions !== null ? counted(facts.missions, "active mission") : null} />,
    <Metric key="overdue" {...card} label="Overdue" href={`${tab}&due=overdue`} {...late} better="down" tone={!overdue?.now ? "neutral" : late.change && late.change.by < 0 ? "emerald" : "amber"} />,
    <Metric key="waiting" {...card} as={Link} label="Waiting on me" href={`/review?project=${encodeURIComponent(key)}`} value={series(waiting).value} tone={waiting?.now ? "amber" : "neutral"} note={ties ? waitingWords(ties.waiting, waiting?.now) : null} />,
    <Metric
      key="done" {...card} label="Done this week" href={`${tab}&status=done&closed=7d`} value={done?.now} history={done?.days} better="up" tone={more > 0 ? "emerald" : "neutral"} note={done ? "14-day trend" : null}
      change={done ? { by: more, since: more ? `${more > 0 ? "more" : "fewer"} than last week` : "since last week" } : undefined}
    />,
  ];
}

// ---- The repositories

/** As many stand beside the title; the others wait behind a button. */
const REPOS = 3;
const NOT_THERE: Record<Exclude<LocalRepo["state"], "ok">, string> = { missing: "folder missing", unread: "folder can't be read", unset: "no folder set" };

function Repositories({ repos }: { repos: LocalRepo[] }) {
  const [all, setAll] = useState(false);
  if (!repos.length) return null;
  const shown = all || repos.length <= REPOS ? repos : repos.slice(0, REPOS - 1);
  return (
    <div data-part="repos" role="group" aria-label="Repositories">
      <span data-part="repos-name">Repositories</span>
      {shown.map(({ id, path, state }) => (
        <span key={id} data-part="repo" data-state={state}>
          <Icon name="git-branch" />
          <span data-part="repo-id">{id}</span>
          {state === "ok" ? <CopyButton value={path!} label={`Copy path of ${id}`} words="Copy path" /> : <span data-part="repo-state">{NOT_THERE[state]}</span>}
        </span>
      ))}
      {repos.length > REPOS ? <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${repos.length - shown.length} more`}</Button> : null}
    </div>
  );
}

// ---- The tabs

/** Left, Right, Home and End go along the tabs; Enter opens the one with focus. */
function alongTabs(e: KeyboardEvent<HTMLDivElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[e.key];
  if (!step || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const links = [...e.currentTarget.querySelectorAll("a")];
  const at = links.indexOf(e.target as HTMLAnchorElement);
  if (at < 0) return;
  e.preventDefault();
  links[Number.isFinite(step) ? (at + step + links.length) % links.length : step > 0 ? links.length - 1 : 0]!.focus();
}

export interface ProjectPageProps {
  project: TabProject;
  branding: Branding;
  tabs: { id: string; name: string }[];
  open: string;
  /** The open tab says by itself when to read again, as a list page does. */
  ownEvents: boolean;
  /** Why the tab that was asked for is not the open one, and what the owner has to know of the whole project. */
  notices: string[];
  facts: Promise<PageView<ProjectFacts>>;
  figures: Promise<PageView<{ figures: ProjectFigures | null }>>;
  ties: Promise<PageView<ProjectTies>>;
  children: ReactNode;
}

export function ProjectPage({ project, branding, tabs, open, ownEvents, notices, children, ...read }: ProjectPageProps) {
  const [facts, figures, ties] = [useLast(read.facts), useLast(read.figures), useLast(read.ties)];
  const { now, refresh, refreshing } = usePageRefresh(facts?.asOf, ownEvents ? undefined : "/api/roadmaps/events");
  const timeZone = useWorkspaceZone() ?? "UTC";
  const page = useMemo(() => ({ clock: { now, timeZone }, ties, refresh, refreshing }), [now, timeZone, ties, refreshing]); // eslint-disable-line react-hooks/exhaustive-deps -- `refresh` does the same each time
  const unread = [facts, figures].flatMap((view): PageError[] => (view ? [...(view.error ? [view.error] : []), ...view.partial] : []));
  const at = `/projects/${encodeURIComponent(project.key)}`;
  const since = !facts ? "…" : facts.lastActivity ? <Time value={facts.lastActivity} now={now} timeZone={timeZone} format="ago" /> : null;
  return (
    <>
      <PageTitle inPage title={project.key} trail={[{ href: "/projects", label: "Projects" }]} />
      <div
        className="dodd-page dodd-project" data-project={project.key} data-logo={branding.hasLogo || undefined}
        style={{ ...branding.vars, ...(branding.hasLogo ? { "--project-logo": `url("/api/projects/${encodeURIComponent(project.key)}/assets/logo")` } : {}) } as CSSProperties}
      >
        <RecordHeader
          level={1} title={project.name} recordKey={project.key} status={facts?.state}
          facts={[since ? <>Last activity {since}</> : facts?.error || facts?.partial.length ? "Last activity unknown" : "No activity yet"]}
          aside={facts ? <Repositories repos={facts.repos} /> : null}
          metrics={numbers({ project, facts, view: figures, ties })}
          tabs={
            <div onKeyDown={alongTabs}>
              <TabStrip className="dodd-tabs" label={`${project.name}: tabs`} current={open}>
                {tabs.map(({ id, name }) => <TabLink key={id} href={`${at}?tab=${encodeURIComponent(id)}`} aria-current={id === open ? "page" : undefined}>{name}</TabLink>)}
              </TabStrip>
            </div>
          }
        />
        <div data-part="tab">
          {notices.map((text) => <InlineAlert key={text} tone="warning" text={text} />)}
          {unread.length ? <InlineAlert tone="partial" text={`Some of what stands above can't be read: ${firstNames([...new Set(unread.map((u) => u.name))])}`} sources={unread} onRetry={refresh} retrying={refreshing} /> : null}
          <ProjectPageContext.Provider value={page}>{children}</ProjectPageContext.Provider>
        </div>
      </div>
    </>
  );
}
