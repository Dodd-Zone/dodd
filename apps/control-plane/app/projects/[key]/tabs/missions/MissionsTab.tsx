"use client";

// Every mission of the project, until the list of the Missions page can stand here. A row opens the mission there.

import Link from "next/link";
import { MissionRow, RowList, TextLink } from "@dodd/ui";
import { useProjectPage } from "@/components/projects/project-context";
import type { PageView } from "@/lib/pages/page-view";
import type { ListedMission } from "@/lib/pages/project";
import { recordHref } from "@/lib/pages/project-records";
import type { TabProject } from "@/lib/pages/project-tab";

const WORD: Record<string, string> = { active: "Active", draft: "Draft", "on-hold": "On hold", complete: "Complete" };

export function MissionsTab({ project, view }: { project: TabProject; view: PageView<{ rows: ListedMission[] }> }) {
  const { clock } = useProjectPage();
  return (
    <>
      <p className="dodd-page-links"><TextLink as={Link} href={`/missions?project=${encodeURIComponent(project.key)}`} label="Open in Missions" /></p>
      <RowList label="Missions" layout="mission">
        {view.rows.map((m) => (
          <MissionRow
            key={m.slug} {...clock} as={Link} href={recordHref(project.key, "missions", m.slug)} recordKey={project.key} title={m.title}
            progress={m.progress} lastActivity={m.lastActivity} status={WORD[m.status] ?? m.status}
          />
        ))}
      </RowList>
    </>
  );
}
