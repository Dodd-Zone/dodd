// Projects (/projects), in a route group so its loading state does not stream a project page: the directory of every project and the work that belongs to none.
// Read on the server; the register and its inspector are the client component. Reading changes nothing.

import { ProjectsView, type ProjectGlance } from "@/components/projects/ProjectsView";
import { loadProjects } from "@/lib/data/projects";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const read = await loadProjects();
  if (!read.ok) return <ProjectsView model={null} error={read.error} />;
  // The detail function stays on the server; only the plain model crosses to the browser.
  const { detail, ...model } = read.model;
  // What the inspector beside the register shows for each project: its first open tasks and the questions waiting on the owner.
  const glance: ProjectGlance = {};
  for (const p of model.projects) {
    const d = detail(p.key);
    if (d) glance[p.key] = { tasks: d.openTasks.slice(0, 4), questions: d.questionList.slice(0, 4) };
  }
  return <ProjectsView model={model} glance={glance} />;
}

export const metadata = pageMeta("/projects");
