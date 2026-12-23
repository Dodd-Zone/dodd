import { ProjectOverview } from "@/components/projects/ProjectOverview";
import { ProjectWidgets } from "@/components/projects/ProjectWidgets";
import { RefreshControl } from "@/components/ui/RefreshControl";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import type { Overview } from ".";

export function OverviewTab({ project, view: { detail, widgets, feeds } }: { project: TabProject; view: PageView<Overview> }) {
  return (
    <>
      <ProjectWidgets widgets={widgets} />
      {feeds ? <RefreshControl summary={feeds} url={`/api/projects/${project.key}/feeds`} label="Refresh feed values" /> : null}
      <ProjectOverview project={detail} />
    </>
  );
}
