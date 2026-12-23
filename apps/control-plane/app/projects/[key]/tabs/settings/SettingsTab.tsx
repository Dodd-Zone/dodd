import { ProjectAccess } from "@/components/projects/ProjectAccess";
import { ProjectSettings } from "@/components/projects/ProjectSettings";
import { ToastRegion } from "@/components/ui/Toast";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import type { SettingsView } from ".";
import { ToAnchor } from "./ToAnchor";

/** `#access`: what the project's app may do. */
export function SettingsTab({ project, view: { detail, values, branding, first, access } }: { project: TabProject; view: PageView<SettingsView> }) {
  return (
    <>
      <ToastRegion />
      <ProjectSettings project={detail} values={values} branding={branding} tabs={first} />
      {access ? (
        <section id="access" className="dodd-focus" aria-label="App access" tabIndex={-1}>
          <ProjectAccess projectKey={project.key} projectName={project.name} access={access} />
          <ToAnchor id="access" />
        </section>
      ) : null}
    </>
  );
}
