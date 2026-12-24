"use client";

// One mission: its header and its sections, for the panel beside the list. What waits and who works on it comes from the ties.

import Link from "next/link";
import { useContext } from "react";
import { Disclosure, Icon, Key, PanelSection, Progress, Row, RowList, Status, TaskRow, TextLink, Time, WorkingNow, timeWords } from "@dodd/ui";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { ListContext, RecordLinks } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { TiesContext } from "@/components/page/use-ties";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { countsHeld, countsTied, type Checkpoint, type MissionStream } from "@/lib/mission-checkpoints";
import type { ListedMission } from "@/lib/pages/mission-fields";
import type { MissionRecord } from "@/lib/pages/missions";
import type { RecordView } from "@/lib/pages/record-view";
import { isOpenStep, lateDays, markOf, STEP_MARK } from "@/lib/roadmap-view";
import type { Ties } from "@/lib/ties";
import { dateInZone } from "@/lib/zone-time";
import { MissionStatus, StillStatus } from "./MissionStatus";

type At = { level: 2 | 3 };

/** The open tasks that the panel draws; the mission's page has all of them. */
const FIRST_TASKS = 8;
const TASK_COLUMNS = { key: 72, cells: [56, { width: 88, end: true as const }], status: 72 };

const pageHref = (slug: string) => `/missions/${encodeURIComponent(slug)}`;
/** The link of a task of the mission. It opens beside the mission's own page (page-specs 7.4), on the page of a project in the place of the mission. */
function useTaskLink(slug: string) {
  const here = useContext(RecordLinks);
  return (id: string) => here?.task(id) ?? { href: `${pageHref(slug)}?task=${encodeURIComponent(id)}` };
}
export const streamHref = (s: MissionStream) => `/roadmaps/${encodeURIComponent(s.roadmap)}#stream-${s.id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;

/** What is tied to the mission, and the clock for its times. The ties are read after the page, so something in them can be newer than that. */
export function useTie(slug: string) {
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
function Ahead({ mission: { slug, progress, steps }, streams, none = "\u00a0" }: { mission: Pick<ListedMission, "slug" | "progress"> & Partial<Pick<ListedMission, "steps">>; streams?: readonly MissionStream[]; none?: string }) {
  const { working, clock } = useTie(slug);
  const ties = useContext(TiesContext);
  // The record's bar counts as the marks under it; until it is read, as the bar of the row it was opened from.
  const counts = streams ? countsOf(streams.flatMap((s) => s.steps), clock, ties) : steps ? countsTied(steps, ties?.steps) : progress;
  return (
    <div className="dodd-ahead">
      {progress.total ? <span aria-hidden="true">{progress.done} of {progress.total} checkpoints</span> : <span>{none}</span>}
      {progress.total ? <Progress label="Checkpoints" figure="of" {...counts} /> : null}
      {working.map((w) => <WorkingNow key={w.session} as={Link} {...clock} startedAt={w.startedAt ?? clock.now} href={w.href} />)}
    </div>
  );
}

/** `page`: on the mission's own page the section says how many there are, and each row its state. On a project's page, where the tasks beside them
 *  open in place, these rows have the arrow: they lead to Review. */
export function WaitingOnMe({ slug, page, ...at }: { slug: string; page?: boolean } & At) {
  const { waiting, clock } = useTie(slug);
  const away = useContext(RecordLinks) ? <Icon name="chevron-right" /> : undefined;
  return waiting.length ? (
    <PanelSection title="Waiting on me" count={page ? waiting.length : undefined} {...at}>
      <RowList label="Waiting on me" className="dodd-rows-waiting">
        {waiting.map((w) => (
          <Row
            key={w.id} as={Link} href={w.href} title={w.title} note={w.askedBy && `${w.askedBy.task ? "Your answer goes to" : "From"} ${w.askedBy.label}`}
            meta={[w.since ? <Time {...clock} value={w.since} format="waited" exact="row" /> : null]} status={page ? STEP_MARK.waiting : undefined} actions={away}
          />
        ))}
      </RowList>
    </PanelSection>
  ) : null;
}

/** What a step says of itself, as on its roadmap: an open one that a question holds is waiting, and one past its day is late there and here. */
export const markAt = (step: Checkpoint, clock: { now: number; timeZone: string }, ties: Partial<Pick<Ties, "steps">> | null) =>
  isOpenStep(step) && step.tie && ties?.steps?.[step.tie]?.waiting.length ? "waiting" : markOf(step, dateInZone(clock.now, clock.timeZone));

/** The counts of a bar, as its marks say it: a step that a question holds is waiting, not running. */
export const countsOf = (steps: readonly Checkpoint[], clock: { now: number; timeZone: string }, ties: Partial<Pick<Ties, "steps">> | null) =>
  countsHeld(steps, (s) => markAt(s, clock, ties) === "waiting");

/** What a step says beside its status: that it can begin, what it waits on, that its task says something else, without a task whose it is, and by when, which with a task only one past its day says. */
export const noteOf = ({ ready, waitsOn, drift, owner, ...step }: Checkpoint, clock: { now: number; timeZone: string }) => [
  ready ? "Ready to start" : null, waitsOn.length ? `Waits on ${waitsOn.join(", ")}` : null, drift,
  owner && (owner === "me" ? "Me" : "Agent"), step.due && (!step.task || lateDays(step, dateInZone(clock.now, clock.timeZone))) && timeWords({ ...clock, value: step.due, format: "due" })?.text,
].filter(Boolean).join(" · ") || null;

/** Each stream is a fold. The first with work left is open: the next step is in it. */
function Checkpoints({ mission: { slug, streams, partial }, ...at }: { mission: RecordView<MissionRecord> } & At) {
  const { clock } = useTie(slug);
  const ties = useContext(TiesContext);
  const taskLink = useTaskLink(slug);
  const counts = streams.map((s) => countsOf(s.steps, clock, ties));
  const next = counts.findIndex((n) => n.done < n.total);
  return (
    <PanelSection title="Checkpoints by stream" {...at}>
      {streams.length ? null : <p className="dodd-none">{partial.length ? "None that can be read." : "None yet. A checkpoint is a step in a roadmap stream that names this mission."}</p>}
      {streams.map((s, i) => (
        <Disclosure key={`${s.roadmap}/${s.id}`} className="dodd-stream" label={`${s.title} · ${counts[i]!.done} of ${counts[i]!.total}`} defaultOpen={i === next}>
          <RowList label={s.title}>
            {s.steps.map((c) => (
              <Row key={c.id} as={Link} lead={<Status {...STEP_MARK[markAt(c, clock, ties)]} />} title={c.title} {...(c.task ? taskLink(c.task.id) : {})} note={noteOf(c, clock)} meta={[c.task?.key ? <Key value={c.task.key} /> : null]} />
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
  const { clock } = useTie(slug);
  const taskLink = useTaskLink(slug);
  return (
    <PanelSection title="Open tasks" count={tasks.length || !partial.length ? tasks.length : undefined} {...at}>
      {tasks.length ? (
        <RowList label="Open tasks" layout={TASK_COLUMNS}>
          {tasks.slice(0, FIRST_TASKS).map((t) => <TaskRow key={t.id} as={Link} {...clock} {...taskLink(t.id)} recordKey={t.key ?? t.id} title={t.title} owner={t.owner} due={t.due} status={t.state} />)}
        </RowList>
      ) :<p className="dodd-none">{partial.length ? "None that can be read." : "No open task names this mission."}</p>}
      {tasks.length > FIRST_TASKS ? <TextLink as={Link} kind="more" href={`${pageHref(slug)}#tasks`} label={`All ${tasks.length} on the mission page`} /> : null}
    </PanelSection>
  );
}

export const MISSION: RecordKind<MissionRecord, ListedMission> = {
  noun: "mission",
  param: "mission",
  from: "/api/missions/record",
  page: pageHref,
  all: { href: "/missions", label: "All missions" },
  of: (row) => row.slug,
  known: (row) => ({ title: row.title, recordKey: row.project, status: <StillStatus status={row.status} />, details: <Ahead mission={row} /> }),
  header: (mission) => ({
    title: mission.title, recordKey: mission.project, details: <Ahead mission={mission} streams={mission.streams} none={mission.partial.length ? "No checkpoints that can be read" : "No checkpoints"} />,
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
          { what: "README", label: `content/${mission.file}`, href: `${pageHref(mission.slug)}#readme` },
        ]}
      />
    </>
  ),
};
