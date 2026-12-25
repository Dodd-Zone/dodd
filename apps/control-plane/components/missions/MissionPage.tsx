"use client";

// One mission on its own page (/missions/<slug>, frame 0054): the header with its three numbers, what waits, the checkpoints by stream and
// the tasks on the left, the README on the right. A task opens over the page (?task=). Styles: app/styles/dodd-missions.css.

import Link from "next/link";
import { useContext, useEffect, useRef, type MouseEvent } from "react";
import { Disclosure, Icon, Key, Metric, PanelSection, Path, Progress, Row, RowFact, RowList, Status, TaskRow, TextLink, Time, WorkingNow, type RowProps } from "@dodd/ui";
import { RecordPage } from "@/components/page/RecordPage";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import { StepWaits, TiesContext, TiesNote, useTies, type TiesRead } from "@/components/page/use-ties";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { Crumb } from "@/components/shell/Trail";
import { TASK } from "@/components/tasks/task/TaskPanel";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import { progressOf, type MissionStream } from "@/lib/mission-checkpoints";
import type { MissionPageRecord, MissionPageTask } from "@/lib/pages/mission-page";
import type { RecordView } from "@/lib/pages/record-view";
import { KIND_NAMES } from "@/lib/review-queue";
import { STEP_MARK } from "@/lib/roadmap-view";
import type { Tie, Ties } from "@/lib/ties";
import { countsOf, markAt, noteOf, streamHref, useTie, WaitingOnMe } from "./MissionPanel";
import { MissionStatus } from "./MissionStatus";

type At = { level: 2 | 3 };
type Page = RecordView<MissionPageRecord>;
/** The address and the press of a row that opens its task over the page. */
type OpenTask = (id: string) => Pick<RowProps, "href" | "selected" | "linkProps">;
interface Clock {
  now: number;
  timeZone: string;
}

/** The sources of what waits for the owner; `TIED`: those and the one of the agents. */
const ASKS = ["review", "question", "round", "candidate", "proposal"];
const TIED = ["presence", ...ASKS];
/** Without one of these, something that waits can be missing here: it is placed at a mission through its task. */
const WAITS = [...ASKS, "mission", "tasks", "roadmap"];
const SECTIONS = ["waiting", "checkpoints", "tasks", "readme"];
const NO_TIE: Tie = { waiting: [], working: [] };

/** A press, a key or a scroll of the reader. */
const GONE_ON = ["pointerdown", "keydown", "wheel", "touchmove"];

/**
 * A link to one of the sections leads there once, when what it names is drawn: what waits is read after the page. Where that
 * first reading (`read`) brings nothing, or the reader has gone on before it, nothing is followed later.
 */
function Arrival({ read }: { read: boolean }) {
  // The section the address named when the page came; "" once there is nothing left to follow. A section the address gets later
  // is the browser's to go to: followed again here, it would take the focus off the row a task was opened from.
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    if (wanted.current === null) {
      const id = window.location.hash.slice(1);
      wanted.current = SECTIONS.includes(id) ? id : "";
    }
    const at = wanted.current ? document.getElementById(wanted.current) : null;
    if (at?.childElementCount) {
      at.scrollIntoView({ block: "start" });
      at.focus({ preventScroll: true });
    } else if (!read) return;
    wanted.current = "";
  });
  useEffect(() => {
    const drop = () => { wanted.current = ""; };
    for (const type of GONE_ON) window.addEventListener(type, drop, { capture: true, passive: true });
    return () => { for (const type of GONE_ON) window.removeEventListener(type, drop, { capture: true }); };
  }, []);
  return null;
}

function StreamFold({ stream, ties, clock, open, slug }: { stream: MissionStream; ties: Ties | null; clock: Clock; open: OpenTask; slug: string }) {
  const count = countsOf(stream.steps, clock, ties);
  return (
    <div className="mp-stream">
      <Disclosure
        className="dodd-stream" variant="box" level={3} label={`${stream.title} · ${count.done} of ${count.total}`} defaultOpen={count.done < count.total}
        detail={
          <span className="mp-head">
            <Progress label={stream.title} figure="of" {...count} />
            {/* Keeps the room of the link, which lies over it: a control can't be inside the header of a fold. */}
            <span className="mp-road-room" aria-hidden="true">{stream.roadmapTitle}</span>
          </span>
        }
      >
        <RowList label={`${slug}: ${stream.title}`}>
          {stream.steps.map((c) => {
            const tie = (c.tie && ties?.steps[c.tie]) || NO_TIE;
            const question = c.status !== "done" && c.status !== "dropped" ? tie.waiting[0] : undefined;
            const link = c.task ? open(c.task.id) : undefined;
            return (
              <Row
                key={c.id} as={Link} {...link} lead={<Status {...STEP_MARK[markAt(c, clock, ties)]} />} title={c.title}
                tags={c.task?.key ? <Key value={c.task.key} /> : null} note={noteOf(c, clock)}
                meta={[
                  question ? <StepWaits key="decide" waiting={question} of={c.title} />
                    : tie.working.length ? <WorkingNow key="working" as={Link} {...clock} startedAt={tie.working[0]!.startedAt ?? clock.now} href={tie.working[0]!.href} />
                      : null,
                  link ? <span key="open" className="mp-open"><Icon name="chevron-right" /></span> : null,
                ]}
              />
            );
          })}
        </RowList>
      </Disclosure>
      {/* The name says which stream: several can be of one roadmap. */}
      <span className="mp-road"><TextLink as={Link} href={streamHref(stream)} label={stream.roadmapTitle} aria-label={`${stream.roadmapTitle}: ${stream.title}`} /></span>
    </div>
  );
}

function Checkpoints({ mission: { slug, streams, partial }, ties, open, level }: { mission: Page; ties: Ties | null; open: OpenTask } & At) {
  const { clock } = useTie(slug);
  return (
    <PanelSection title="Checkpoints" level={level}>
      {streams.length ? null : <p className="dodd-none">{partial.length ? "None that can be read." : "None yet. A checkpoint is a step in a roadmap stream that names this mission."}</p>}
      {streams.map((s) => <StreamFold key={`${s.roadmap}/${s.id}`} stream={s} ties={ties} clock={clock} open={open} slug={slug} />)}
    </PanelSection>
  );
}

function TaskRows({ label, tasks, open, clock, finished }: { label: string; tasks: MissionPageTask[]; open: OpenTask; clock: Clock; finished?: boolean }) {
  return (
    <RowList label={label} layout="task">
      {tasks.map((t) => (
        <TaskRow key={t.id} as={Link} {...clock} {...open(t.id)} recordKey={t.key ?? t.id} title={t.title} owner={t.owner} due={finished ? null : t.due} priority={t.priority} status={t.state} />
      ))}
    </RowList>
  );
}

function Tasks({ mission: { slug, tasks, closed, partial }, open, level }: { mission: Page; open: OpenTask } & At) {
  const { clock } = useTie(slug);
  const dropped = closed.some((t) => t.state.kind === "skipped");
  return (
    <PanelSection title="Tasks" count={tasks.length || !partial.length ? tasks.length : undefined} level={level}>
      {tasks.length ? <TaskRows label="Open tasks" tasks={tasks} open={open} clock={clock} />
        : <p className="dodd-none">{partial.length ? "None that can be read." : closed.length ? "No open task." : "No task names this mission."}</p>}
      {closed.length ? (
        <Disclosure className="dodd-stream" variant="box" level={3} label={`${dropped ? "Done or dropped" : "Done"} · ${closed.length}`}>
          <TaskRows label="Finished tasks" tasks={closed} open={open} clock={clock} finished />
        </Disclosure>
      ) : null}
    </PanelSection>
  );
}

function Readme({ mission: { file, readme }, level }: { mission: Page } & At) {
  return (
    <PanelSection title="README" level={level} action={<Path path={`content/${file}`} />}>
      {readme ? <RenderedDocument html={readme.html} fields={readme.fields} headingLevel={2} /> : <p className="dodd-none">It can't be read.</p>}
    </PanelSection>
  );
}

/** The number of what waits and, in words, what it is. */
function waitingWords(waiting: Tie["waiting"]): string | null {
  if (!waiting.length) return null;
  const kinds = [...new Set(waiting.map((w) => w.kind))];
  // What a question asks for is a decision, as on the list of missions.
  const [one, many] = kinds.length !== 1 || kinds[0] === "owner" ? ["", ""] : kinds[0] === "question" ? ["decision", "decisions"] : kinds[0] === "round" ? ["round of questions", "rounds of questions"] : KIND_NAMES[kinds[0] as keyof typeof KIND_NAMES];
  const what = (waiting.length === 1 ? one : many).toLowerCase();
  return `${waiting.length}${what ? ` ${what}` : ""} in Review`;
}

function numbers(mission: Page, ties: TiesRead) {
  const { slug, progress, streams, tasks, partial } = mission;
  const next = streams.find((s) => { const n = progressOf(s.steps); return n.done < n.total; });
  const waiting = ties.now ? ties.now.missions[slug]?.waiting ?? [] : null;
  // None, where a source of what waits wasn't read, is no 0.
  const unsure = !!waiting && !waiting.length && ties.now!.unread.some((u) => WAITS.includes(u.source));
  const mine = tasks.filter((t) => t.owner === "me").length;
  return [
    <Metric
      key="checkpoints" layout="card" label="Checkpoints" value={progress.total ? `${progress.done} of ${progress.total}` : partial.length ? null : 0} href={streams.length ? "#checkpoints" : undefined}
      note={next?.title ?? (progress.total ? "All done" : partial.length ? "None that can be read" : "None yet")}
    />,
    <Metric
      key="tasks" layout="card" label="Open tasks" value={tasks.length || !partial.length ? tasks.length : null} href="#tasks"
      note={[mine && `${mine} assigned to Me`, tasks.length - mine && `${tasks.length - mine} Agent`].filter(Boolean).join(" · ") || null}
    />,
    <Metric
      key="waiting" layout="card" label="Waiting on me" value={waiting && !unsure ? waiting.length : null} loading={!waiting && !ties.error}
      tone={waiting?.length ? "amber" : "neutral"} href={waiting?.length ? "#waiting" : undefined} note={unsure ? "Can't be read in full" : waiting && waitingWords(waiting)}
    />,
  ];
}

/**
 * A row is about to open its task over the page: the address loses its section first. Back on an address that names one, the
 * browser goes to that section by itself, and the focus would leave the row.
 */
function leaveSection(e: MouseEvent) {
  if (!window.location.hash || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element).closest("a");
  if (a && a.pathname === window.location.pathname && new URLSearchParams(a.search).has("task")) window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

/** The page's kind of record. It is made anew with each drawing: what waits and which row is open come into it from the page. */
function missionPage({ ties, open, timeZone }: { ties: TiesRead; open: OpenTask; timeZone: string }): RecordKind<MissionPageRecord> {
  return {
    noun: "mission",
    param: "mission",
    from: "/api/missions/full",
    all: { href: "/missions", label: "All missions" },
    of: () => "",
    header: (mission) => {
      const working = ties.now?.missions[mission.slug]?.working ?? [];
      // The ties are read after the page, so something in them can be newer than that.
      const clock = { now: Math.max(...[mission.asOf, ...working.map((w) => w.startedAt)].map((t) => Date.parse(t ?? "") || 0)), timeZone };
      return {
        title: mission.title,
        recordKey: mission.project,
        status: mission.status === null ? null : <MissionStatus mission={mission} status={mission.status} />,
        facts: [
          mission.started ? <span key="started">Started <Time {...clock} value={mission.started} format="date" /></span> : null,
          mission.lastActivity ? <span key="activity">{mission.started ? "last activity" : "Last activity"} <Time {...clock} value={mission.lastActivity} format="ago" /></span> : null,
          ...working.map((w) => <WorkingNow key={w.session} as={Link} {...clock} startedAt={w.startedAt ?? clock.now} href={w.href} />),
        ],
        metrics: numbers(mission, ties),
      };
    },
    sections: (mission, { level }) => (
      <>
        <Arrival read={!!(ties.now || ties.error)} />
        <div className="mp-notes"><TiesNote ties={ties} asOf={mission.asOf} sources={TIED} /></div>
        <div className="mp-columns" onClickCapture={leaveSection}>
          <div className="mp-work">
            <div id="waiting" tabIndex={-1} className="dodd-focus"><WaitingOnMe slug={mission.slug} page level={level} /></div>
            <div id="checkpoints" tabIndex={-1} className="dodd-focus"><Checkpoints mission={mission} ties={ties.now} open={open} level={level} /></div>
            <div id="tasks" tabIndex={-1} className="dodd-focus"><Tasks mission={mission} open={open} level={level} /></div>
          </div>
          <div id="readme" tabIndex={-1} className="mp-readme dodd-focus"><Readme mission={mission} level={level} /></div>
        </div>
      </>
    ),
  };
}

const trail = (mission: Page | null): Crumb[] =>
  mission?.project
    ? [{ href: "/projects", label: "Projects" }, { href: `/projects/${encodeURIComponent(mission.project)}`, label: mission.project }]
    : [{ href: "/missions", label: "Missions" }];

export function MissionPage({ id, view }: { id: string; view: Loading<MissionPageRecord> }) {
  const ties = useTies();
  const task = useRecordPanel(TASK, { form: "sheet" });
  const timeZone = useWorkspaceZone() ?? "UTC";
  return (
    <TiesContext.Provider value={ties.now}>
      <RecordPage kind={missionPage({ ties, open: task.link, timeZone })} id={id} view={view} trail={trail} events="/api/missions/events" over={task.panel} />
    </TiesContext.Provider>
  );
}
