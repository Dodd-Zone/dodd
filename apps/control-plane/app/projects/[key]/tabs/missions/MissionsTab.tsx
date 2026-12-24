"use client";

// The project's missions: the list of the Missions page with this project. A row opens the mission beside the tab.

import { MissionRows } from "@/components/missions/MissionsList";
import { RecordLinks } from "@/components/page/record-context";
import { OpenInAll } from "@/components/projects/OpenInAll";
import { useProjectRecords } from "@/components/projects/ProjectRecords";
import type { MissionsView } from "@/lib/pages/mission-fields";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";

export function MissionsTab({ project: { key }, view }: { project: TabProject; view: Promise<PageView<MissionsView>> }) {
  const { missions, links, list } = useProjectRecords();
  return (
    <RecordLinks.Provider value={links}>
      <MissionRows view={view} mission={list(missions)} project={key} above={<OpenInAll page="/missions" name="Missions" project={key} />} />
    </RecordLinks.Provider>
  );
}
