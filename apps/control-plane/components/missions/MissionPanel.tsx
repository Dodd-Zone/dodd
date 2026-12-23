"use client";

// One mission: its header and its sections, for the panel beside the list. What waits and who works on it comes from the ties.

import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import { Button, Disclosure, Key, PanelSection, Progress, Row, RowList, Status, TaskRow, TextLink, Time, WorkingNow, timeWords, type StatusName } from "@dodd/ui";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { ListContext } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { TiesContext } from "@/components/page/use-ties";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { progressOf, type Checkpoint, type MissionStream } from "@/lib/mission-checkpoints";
import type { ListedMission } from "@/lib/pages/mission-fields";
import type { MissionRecord } from "@/lib/pages/missions";
import type { RecordView } from "@/lib/pages/record-view";
import { MissionStatus, StillStatus } from "./MissionStatus";

type At = { level: 2 | 3 };

/** The open tasks that are drawn before "Show all". */
const FIRST_TASKS = 8;
const TASK_COLUMNS = { key: 72, cells: [56, { width: 88, end: true as const }], status: 72 };
const STEP: Record<Checkpoint["status"], { kind: StatusName; label: string }> = {
  done: { kind: "done", label: "Done" }, doing: { kind: "running", label: "Doing" }, waiting: { kind: "waiting", label: "Waiting" },
  blocked: { kind: "blocked", label: "Blocked" }, todo: { kind: "todo", label: "To do" }, dropped: { kind: "skipped", label: "Dropped" },
};

const taskHref = (id: string) => `/tasks?task=${encodeURIComponent(id)}`;
const streamHref = (s: MissionStream) => `/roadmaps/${encodeURIComponent(s.roadmap)}#stream-${s.id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;

/** What is tied to the mission, and the clock for its times. The ties are read after the page, so something in them can be newer than that. */
function useTie(slug: string) {
  const tie = useContext(TiesContext)?.missions[slug];
  const { asOf } = useContext(ListContext);
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { waiting = [], working = [] } = tie ?? {};
  const times = [asOf, ...waiting.map((w) => w.since), ...working.map((w) => w.startedAt)].map((t) => Date.parse(t ?? "") || 0);
  return { waiting, working, clock: { now: Math.max(...times), timeZone } };
}

/**
 * Under the title: how far it is, and the agents that work on it now. `none`: what stands there without a checkpoint. The row of the list doesn't
 * know if there are none or if they can't be read, so its line stays empty.
 */
function Ahead({ mission: { slug, progress }, none = "\u00a0" }: { mission: Pick<ListedMission, "slug" | "progress">; none?: string }) {
  const { working, clock } = useTie(slug);
  return (
    <div className="dodd-ahead">
      {progress.total ? <span aria-hidden="true">{progress.done} of {progress.total} checkpoints</span> : <span>{none}</span>}
      {progress.total ? <Progress label="Checkpoints" figure="of" {...progress} /> : null}
      {working.map((w) => <WorkingNow key={w.session} as={Link} {...clock} startedAt={w.startedAt ?? clock.now} href={w.href} />)}
    </div>
  );
}

function WaitingOnMe({ slug, ...at }: { slug: string } & At) {
  const { waiting, clock } = useTie(slug);
  return waiting.length ? (
    <PanelSection title="Waiting on me" {...at}>
      <RowList label="Waiting on me" className="dodd-rows-waiting">
        {waiting.map((w) => (
          <Row
            key={w.id} as={Link} href={w.href} title={w.title} note={w.askedBy && `${w.askedBy.task ? "Your answer goes to" : "From"} ${w.askedBy.label}`}
            meta={[w.since ? <Time {...clock} value={w.since} format="waited" exact="row" /> : null]}
          />
        ))}
      </RowList>
    </PanelSection>
  ) : null;
}

/** What a step says beside its status: that it can begin, what it waits on, that its task says something else, and without a task whose it is and by when. */
const noteOf = ({ ready, waitsOn, drift, owner, due }: Checkpoint, clock: { now: number; timeZone: string }) => [
  ready ? "Ready to start" : null, waitsOn.length ? `Waits on ${waitsOn.join(", ")}` : null, drift,
  owner && (owner === "me" ? "Me" : "Agent"), due && timeWords({ ...clock, value: due, format: "due" })?.text,
].filter(Boolean).join(" · ") || null;

/** Each stream is a fold. The first with work left is open: the next step is in it. */
function Checkpoints({ mission: { slug, streams, partial }, ...at }: { mission: RecordView<MissionRecord> } & At) {
  const { clock } = useTie(slug);
  const counts = streams.map((s) => progressOf(s.steps));
  const next = counts.findIndex((n) => n.done < n.total);
  return (
    <PanelSection title="Checkpoints by stream" {...at}>
      {streams.length ? null : <p className="dodd-none">{partial.length ? "None that can be read." : "None yet. A checkpoint is a step in a roadmap stream that names this mission."}</p>}
      {streams.map((s, i) => (
        <Disclosure key={`${s.roadmap}/${s.id}`} className="dodd-stream" label={`${s.title} · ${counts[i]!.done} of ${counts[i]!.total}`} defaultOpen={i === next}>
          <RowList label={s.title}>
            {s.steps.map((c) => (
              <Row key={c.id} as={Link} lead={<Status {...STEP[c.status]} />} title={c.title} href={c.task && taskHref(c.task.id)} note={noteOf(c, clock)} meta={[c.task?.key ? <Key value={c.task.key} /> : null]} />
            ))}
          </RowList>
          {/* The name says which stream: several can be of one roadmap. */}
          <TextLink as={Link} kind="more" href={streamHref(s)} label={`Open in ${s.roadmapTitle}`} aria-label={`Open in ${s.roadmapTitle}: ${s.title}`} />
        </Disclosure>
      ))}
    </PanelSection>
  );
}

function OpenTasks({ mission: { slug, tasks, partial }, ...at }: { mission: RecordView<MissionRecord> } & At) {
  const [all, setAll] = useState(false);
  const { clock } = useTie(slug);
  const rows = useRef<HTMLDivElement>(null);
  // The button goes away: the focus goes to the first task that it brought.
  useEffect(() => {
    if (all) rows.current?.querySelectorAll<HTMLElement>(".dodd-row a[href]")[FIRST_TASKS]?.focus({ preventScroll: true });
  }, [all]);
  return (
    <PanelSection title="Open tasks" count={tasks.length || !partial.length ? tasks.length : undefined} {...at}>
      {tasks.length ? (
        <div ref={rows}>
          <RowList label="Open tasks" layout={TASK_COLUMNS}>
            {tasks.slice(0, all ? undefined : FIRST_TASKS).map((t) => <TaskRow key={t.id} as={Link} {...clock} href={taskHref(t.id)} recordKey={t.key ?? t.id} title={t.title} owner={t.owner} due={t.due} status={t.state} />)}
          </RowList>
        </div>
      ) : <p className="dodd-none">{partial.length ? "None that can be read." : "No open task names this mission."}</p>}
      {!all && tasks.length > FIRST_TASKS ? <div><Button variant="quiet" onClick={() => setAll(true)}>Show all {tasks.length}</Button></div> : null}
    </PanelSection>
  );
}

export const MISSION: RecordKind<MissionRecord, ListedMission> = {
  noun: "mission",
  param: "mission",
  from: "/api/missions/record",
  all: { href: "/missions", label: "All missions" },
  of: (row) => row.slug,
  known: (row) => ({ title: row.title, recordKey: row.project, status: <StillStatus status={row.status} />, details: <Ahead mission={row} /> }),
  header: (mission) => ({
    title: mission.title, recordKey: mission.project, details: <Ahead mission={mission} none={mission.partial.length ? "No checkpoints that can be read" : "No checkpoints"} />,
    status: mission.status === null ? null : <MissionStatus mission={mission} status={mission.status} />,
  }),
  sections: (mission, at) => (
    <>
      <WaitingOnMe slug={mission.slug} {...at} />
      <Checkpoints mission={mission} {...at} />
      <OpenTasks mission={mission} {...at} />
      <LinkedRecords
        {...at}
        links={[
          { what: "Project", label: mission.project ?? "", href: mission.project && `/projects/${encodeURIComponent(mission.project)}` },
          ...[...new Map(mission.streams.map((s) => [s.roadmap, s.roadmapTitle]))].map(([slug, label]) => ({ what: "Roadmap", label, href: `/roadmaps/${encodeURIComponent(slug)}` })),
          { what: "README", label: `content/${mission.file}`, href: `/library?item=${encodeURIComponent(mission.file)}` },
        ]}
      />
    </>
  ),
};
