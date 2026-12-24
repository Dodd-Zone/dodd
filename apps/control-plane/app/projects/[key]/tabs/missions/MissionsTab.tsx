"use client";

// Every mission of the project, until the list of the Missions page can stand here. A row opens the mission beside the tab.

import Link from "next/link";
import { useContext, useMemo } from "react";
import { MissionRow, RowList, TextLink } from "@dodd/ui";
import { RecordLinks } from "@/components/page/record-context";
import { useProjectPage } from "@/components/projects/project-context";
import { useShownRows } from "@/components/projects/ProjectRecords";
import type { PageView } from "@/lib/pages/page-view";
import type { ListedMission } from "@/lib/pages/project";
import type { TabProject } from "@/lib/pages/project-tab";

const WORD: Record<string, string> = { active: "Active", draft: "Draft", "on-hold": "On hold", complete: "Complete" };

export function MissionsTab({ project, view }: { project: TabProject; view: PageView<{ rows: ListedMission[] }> }) {
  const { clock } = useProjectPage();
  const here = useContext(RecordLinks)!;
  useShownRows(useMemo(() => view.rows.map((m) => ({ ...m, project: project.key })), [view.rows, project.key]));
  return (
    <>
      <p className="dodd-page-links"><TextLink as={Link} href={`/missions?project=${encodeURIComponent(project.key)}`} label="Open in Missions" /></p>
      <RowList label="Missions" layout="mission">
        {view.rows.map((m) => (
          <MissionRow
            key={m.slug} {...clock} {...here.mission(m.slug)} recordKey={project.key} title={m.title}
            progress={m.progress} lastActivity={m.lastActivity} status={WORD[m.status] ?? m.status}
          />
        ))}
      </RowList>
    </>
  );
}
