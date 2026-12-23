"use client";

// Every mission of the project, until the list of the Missions page can stand here. A row opens the mission there.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MissionRow, RowList, TextLink } from "@dodd/ui";
import { useProjectPage } from "@/components/projects/project-context";
import type { PageView } from "@/lib/pages/page-view";
import type { ListedMission } from "@/lib/pages/project";
import type { TabProject } from "@/lib/pages/project-tab";

const WORD: Record<string, string> = { active: "Active", draft: "Draft", "on-hold": "On hold", complete: "Complete" };

export function MissionsTab({ project, view }: { project: TabProject; view: PageView<{ rows: ListedMission[] }> }) {
  const { clock } = useProjectPage();
  const asked = useSearchParams().get("mission");
  return (
    <>
      <p className="dodd-page-links"><TextLink as={Link} href="/missions" label="Open in Missions" /></p>
      <RowList label="Missions" layout="mission">
        {view.rows.map((m) => (
          <MissionRow
            key={m.slug} {...clock} as={Link} href={`/missions?mission=${encodeURIComponent(m.slug)}`} recordKey={project.key} title={m.title}
            progress={m.progress} lastActivity={m.lastActivity} status={WORD[m.status] ?? m.status} selected={m.slug === asked}
          />
        ))}
      </RowList>
    </>
  );
}
