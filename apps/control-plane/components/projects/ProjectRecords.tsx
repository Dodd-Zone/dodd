"use client";

// A task or a mission of a project opens beside the tab it is pressed in (Overview, Tasks, Missions), and not on the page of all of them.
// Tasks and Missions are lists of the page kit, which bring the place for it (useProjectRecords); the Overview has it from ProjectRecords.
// The rows take their link from RecordLinks. Inside an open mission its tasks open in the same place, and in an open task its mission:
// one takes the place of the other, so one Back leads to the tab. Everything else keeps its own page.
// Styles: app/styles/dodd-project.css. Pinned by e2e/specs/38-project-page.spec.mjs (project.rows, project.panel).

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { MISSION } from "@/components/missions/MissionPanel";
import { ListContext, RecordLinks } from "@/components/page/record-context";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { useListFocus } from "@/components/page/use-list-focus";
import { usePanelEntry } from "@/components/page/use-panel-entry";
import { TiesContext } from "@/components/page/use-ties";
import { TASK } from "@/components/tasks/task/TaskPanel";
import { PROJECT_RECORDS } from "@/lib/pages/project-records";
import { useProjectPage } from "./project-context";

const task = { ...TASK, parts: PROJECT_RECORDS.filter((name) => name !== TASK.param) };
const mission = { ...MISSION, parts: PROJECT_RECORDS.filter((name) => name !== MISSION.param) };

/** Every row is drawn: there is no "Show more" here. */
const ALL = Number.MAX_SAFE_INTEGER;

const Shown = createContext<(rows: readonly unknown[]) => void>(() => {});
/** The rows of the open tab, once they are there: an open record shows what its row knows until it is read, and Back finds its row. */
export function useShownRows(rows: readonly unknown[] | null) {
  const show = useContext(Shown);
  useEffect(() => { if (rows) show(rows); }, [show, rows]);
}

/** Both kinds in one place. `open`: the id of the one that is open. `list(of)`: the kind that is the list's own, with whatever is open in its place, for a ListPage. */
export function useProjectRecords() {
  const tasks = useRecordPanel(task), missions = useRecordPanel(mission);
  const open = tasks.record.id ?? missions.record.id, panel = tasks.panel ?? missions.panel;
  const list = <T extends typeof tasks | typeof missions>(own: T): T => ({ ...own, record: { ...own.record, id: open }, panel });
  return { tasks, missions, open, panel, list, links: { task: tasks.link, mission: missions.link } };
}

/** `name`: that of the tab. */
export function ProjectRecords({ name, children }: { name: string; children: ReactNode }) {
  const { ties } = useProjectPage();
  const { asOf, changed } = useContext(ListContext);
  const [rows, show] = useState<readonly unknown[] | null>(null);
  const { open, panel, links } = useProjectRecords();
  const { list, watch } = useListFocus(ALL, rows !== null, open);
  const enter = usePanelEntry(list, open);
  const host = useMemo(() => ({ list, rows: rows ?? [], asOf, changed }), [list, rows, asOf, changed]);
  return (
    <RecordLinks.Provider value={links}>
      <div className="dodd-page dodd-project-records" data-panel={panel ? "" : undefined}>
        <div data-part="list">
          <div ref={list} data-part="rows" role="group" aria-label={name} tabIndex={-1} className="dodd-focus" {...watch} onClick={enter}>
            <Shown.Provider value={show}>{children}</Shown.Provider>
          </div>
        </div>
        {panel ? <div data-part="panel"><TiesContext.Provider value={ties}><ListContext.Provider value={host}>{panel}</ListContext.Provider></TiesContext.Provider></div> : null}
      </div>
    </RecordLinks.Provider>
  );
}
