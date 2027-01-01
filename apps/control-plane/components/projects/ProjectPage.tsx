"use client";

// The page of a project around its tabs (frame 0051): the trail, the header with its numbers and repositories, and the tabs. Which tab is
// open, and what it holds, comes from the server (app/projects/[key]/page.tsx).
// Styles: app/styles/dodd-project.css. Pinned by scripts/project-page.selftest.ts and e2e/specs/38-project-page.spec.mjs.

import Link from "next/link";
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Button, CopyButton, InlineAlert, Metric, RecordHeader, Time, type MetricProps } from "@dodd/ui";
import { Icon } from "@dodd/ui/icons/react";
import type { CountSeries } from "@dodd/tasks/counts";
import { ListContext } from "@/components/page/record-context";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { PageTitle } from "@/components/shell/TopBar";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { TabStrip } from "@/components/ui/TabStrip";
import type { PageError, PageView } from "@/lib/pages/page-view";
import type { LocalRepo, ProjectFacts, ProjectNumbers, ProjectTies } from "@/lib/pages/project";
import type { TabProject } from "@/lib/pages/project-tab";
import { counted, firstNames, numberIn, waitingWords } from "@/lib/pages/words";
import type { Branding } from "@/lib/project-branding";
import { NOT_COUNTED } from "@/lib/review-paused";
import { ProjectPageContext, useLast } from "./project-context";
import { useLost } from "./ProjectKeeper";
import { ProjectRecords } from "./ProjectRecords";
import { TabLink } from "./TabLink";
import { useRoomAbove } from "./use-room-above";

// ---- The numbers

/** The number, "9+" where a part of it could not be read, as in the project's row, and how it moved, where yesterday's is known. */
function series(of: CountSeries | undefined): Pick<MetricProps, "value" | "history" | "change"> {
  if (!of || of.now === null) return { value: null };
  const known = !of.partial && !of.pastPartial && of.yesterday !== null;
  const { count, atLeast } = numberIn(of.now, of.partial);
  return { value: count === null ? null : atLeast ? `${count}+` : count, history: of.days, ...(known ? { change: { by: of.now - of.yesterday!, since: "since yesterday" } } : {}) };
}

/** The four numbers. */
function numbers({ project: { key }, facts, view, ties }: { project: TabProject; facts: PageView<ProjectFacts> | null; view: PageView<ProjectNumbers> | null; ties: PageView<ProjectTies> | null }) {
  const loading = !view;
  const { open, overdue, waiting, done } = view?.figures ?? {};
  const tab = `/projects/${encodeURIComponent(key)}?tab=tasks`;
  const late = series(overdue);
  // A task that can't be read may be one that was finished this week.
  const known = done && !open?.partial;
  const more = known ? done.now - done.before : 0;
  const card = { layout: "card", loading, as: TabLink } as const;
  const said = (...words: (string | false | null | undefined)[]) => words.filter(Boolean).join(" · ");
  const lost = facts?.lostMissions ?? 0;
  return [
    <Metric key="open" {...card} label="Open" href={tab} {...series(open)} note={said(facts && facts.missions !== null && `${lost ? "At least " : ""}${counted(facts.missions, "active mission")}`, lost > 0 && `${counted(lost, "mission file")} can't be read`, view?.short.tasks)} />,
    <Metric key="overdue" {...card} label="Overdue" href={`${tab}&due=overdue`} {...late} better="down" tone={!overdue?.now ? "neutral" : late.change && late.change.by < 0 ? "emerald" : "amber"} />,
    <Metric key="waiting" {...card} as={Link} label="Waiting on me" href={`/review?project=${encodeURIComponent(key)}`} value={series(waiting).value} tone={waiting?.now ? "amber" : "neutral"} note={said(ties && waitingWords(ties.waiting, waiting?.now), view?.short.waiting)} />,
    <Metric
      key="done" {...card} label="Done this week" href={`${tab}&status=done&closed=7d`} value={done && !known ? `${done.now}+` : done?.now} history={done?.days} better="up" tone={more > 0 ? "emerald" : "neutral"} note={done ? "14-day trend" : null}
      change={known ? { by: more, since: more ? `${more > 0 ? "more" : "fewer"} than last week` : "since last week" } : undefined}
    />,
  ];
}

// ---- The repositories

/** As many stand beside the title; the others wait behind a button. */
const REPOS = 3;
/** The same words as in Settings (tabs/settings/Places.tsx). Without a path nobody can say which folder it is. */
const notThere = (path: string | null, state: LocalRepo["state"]) => (state === "missing" ? "folder missing" : state === "unset" ? "no folder set" : path ? "folder can't be read" : "folder not known");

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
          {state === "ok" ? <CopyButton value={path!} label={`Copy path of ${id}`} words="Copy path" /> : <span data-part="repo-state">{notThere(path, state)}</span>}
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
  /** Why the tab that was asked for is not the open one. */
  notices: string[];
  facts: Promise<PageView<ProjectFacts>>;
  figures: Promise<PageView<ProjectNumbers>>;
  ties: Promise<PageView<ProjectTies>>;
  children: ReactNode;
}

export function ProjectPage({ project, branding, tabs, open, ownEvents, notices, children, ...read }: ProjectPageProps) {
  const [facts, figures, ties] = [useLast(read.facts), useLast(read.figures), useLast(read.ties)];
  const { now, refresh, refreshing, changed } = usePageRefresh(facts?.asOf, ownEvents || !facts ? undefined : `/api/projects/events?${new URLSearchParams({ key: project.key, tab: open })}`);
  const timeZone = useWorkspaceZone() ?? "UTC";
  const page = useMemo(() => ({ clock: { now, timeZone }, ties, refresh, refreshing, changed }), [now, timeZone, ties, refreshing, changed]); // eslint-disable-line react-hooks/exhaustive-deps -- `refresh` does the same each time
  const host = useMemo(() => ({ rows: [], asOf: facts?.asOf, changed }), [facts?.asOf, changed]);
  const named = tabs.find((t) => t.id === open)?.name ?? open;
  // What the open list can't read it says itself, with a Retry of its own, and so do the parts of the Overview.
  const itself = open === "overview" ? ["Missions", "Tasks"] : ownEvents ? [named] : [];
  const unread = [facts, figures].flatMap((view): PageError[] => (view ? [...(view.error ? [view.error] : []), ...view.partial] : [])).filter((u) => !itself.includes(u.name));
  const short = [...new Set([figures?.short.tasks, figures?.short.waiting, facts?.lostMissions && `${counted(facts.lostMissions, "mission file")} can't be read`].filter(Boolean))].join(" · ");
  const lost = useLost();
  const whole = useRef<HTMLDivElement>(null);
  useRoomAbove(whole);
  const at = `/projects/${encodeURIComponent(project.key)}`;
  const since = !facts ? "…" : facts.lastActivity ? <Time value={facts.lastActivity} now={now} timeZone={timeZone} format="ago" /> : null;
  return (
    <>
      <PageTitle inPage title={project.key} trail={[{ href: "/projects", label: "Projects" }]} />
      <div
        ref={whole} className="dodd-page dodd-project" data-project={project.key} data-tab={open} data-logo={branding.hasLogo || undefined}
        style={{ ...branding.vars, ...(branding.hasLogo ? { "--project-logo": `url("/api/projects/${encodeURIComponent(project.key)}/assets/logo")` } : {}) } as CSSProperties}
      >
        <RecordHeader
          level={1} title={project.name} recordKey={project.key} status={facts?.state}
          facts={[since ? <>Last activity {since}</> : facts?.error || facts?.partial.length || facts?.lostMissions ? "Last activity unknown" : "No activity yet"]}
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
          {lost ? <InlineAlert tone="error" text={`${project.name} can't be read now. This is from before.`} sources={[lost]} onRetry={refresh} retrying={refreshing} /> : null}
          {notices.map((text) => <InlineAlert key={text} tone="warning" text={text} />)}
          {unread.length ? <InlineAlert tone="partial" text={`Some of this page can't be read: ${firstNames([...new Set(unread.map((u) => u.name))])}`} sources={unread} onRetry={refresh} retrying={refreshing} /> : null}
          {short ? <p data-part="short">{short.startsWith(NOT_COUNTED) ? short : `Not all is counted: ${short}`}</p> : null}
          <ProjectPageContext.Provider value={page}><ListContext.Provider value={host}>{open === "overview" ? <ProjectRecords name={named}>{children}</ProjectRecords> : children}</ListContext.Provider></ProjectPageContext.Provider>
        </div>
      </div>
    </>
  );
}
