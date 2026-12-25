"use client";

// The Missions list (frame 0044): which bodies of work are active, and how far along each one is. A row opens the mission beside the list.
// MissionRows is the same list for one project, on the project's own page. What can be filtered is lib/pages/mission-fields.ts. Pinned by scripts/missions.selftest.ts and e2e/specs/36-missions-list.spec.mjs.

import Link from "next/link";
import type { ReactNode } from "react";
import { MissionRow, ROW_LAYOUTS } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { TiesContext, TiesNote, useTies } from "@/components/page/use-ties";
import { countsTied } from "@/lib/mission-checkpoints";
import { missionFields, statusMark, type ListedMission, type MissionsView } from "@/lib/pages/mission-fields";
import { MISSION } from "./MissionPanel";

/** On a phone the status stands beside the key: what waits and who works comes later than the row, and then still has room on its line. */
const COLUMNS = { ...ROW_LAYOUTS.mission, statusFirst: true };
/** While no mission has a project there is no column for it. */
const WITHOUT_KEYS = { ...ROW_LAYOUTS.mission, key: undefined };
/** Where the agents and the decisions of a mission come from. The page's own read names its tasks, missions and roadmaps. */
const TIED = ["presence", "review", "question", "round", "candidate", "proposal"];

const anyProject = (view?: MissionsView) => !view || view.rows.some((m) => m.project);

export const MissionsList = ({ view }: { view?: Loading<MissionsView> }) => <MissionRows view={view} mission={useRecordPanel(MISSION)} />;

/** `mission`: what opens beside the list. `project`: its key, where the list is that of one project. `above`: a line between the toolbar and the rows. */
export function MissionRows({ view, mission, project, above }: { view?: Loading<MissionsView>; mission: ReturnType<typeof useRecordPanel<object, ListedMission>>; project?: string; above?: ReactNode }) {
  const ties = useTies();
  return (
    <TiesContext.Provider value={ties.now}>
      <ListPage<MissionsView>
        view={view}
        noun={["mission", "missions"]}
        layout={(read) => (anyProject(read) ? COLUMNS : WITHOUT_KEYS)}
        fields={missionFields}
        fixed={project ? { project } : undefined}
        events={project ? "/api/projects/events" : "/api/missions/events"}
        ready={() => above}
        skeleton={{ rows: 12 }}
        notes={({ asOf }, { focusAfter }) => <TiesNote ties={ties} asOf={asOf} sources={TIED} focusAfter={focusAfter} />}
        row={(m, clock, read) => {
          const tie = ties.now?.missions[m.slug];
          const agent = tie?.working[0];
          return (
            <MissionRow
              key={m.slug} as={Link} {...clock} {...mission.link(m.slug)} recordKey={anyProject(read) ? (m.project ?? null) : undefined} title={m.title}
              className={m.progress.total ? undefined : "dodd-row-unplanned"} progress={countsTied(m.steps, ties.now?.steps)} lastActivity={m.lastActivity} status={statusMark(m.status)}
              waiting={{ count: tie?.waiting.length ?? 0 }}
              // The row only says that one works; how long is in the panel.
              session={agent && { startedAt: clock.now, href: agent.href }}
            />
          );
        }}
        record={mission.record}
        panel={mission.panel}
      />
    </TiesContext.Provider>
  );
}
