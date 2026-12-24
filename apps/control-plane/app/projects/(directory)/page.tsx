// Projects (/projects), in a route group so its loading state does not stand in for a project's page.

import Link from "next/link";
import { Suspense } from "react";
import { scopeHref } from "@dodd/tasks/selectors";
import { ProjectsList } from "@/components/projects/ProjectsList";
import { PageHeading } from "@/components/ui/PageFrame";
import { loadProjectsPage } from "@/lib/pages/projects";
import { counted } from "@/lib/pages/words";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/projects");

async function Counts() {
  const { counts: { projects, attention, attentionAtLeast, unfiled }, error } = await loadProjectsPage();
  if (error || projects === null) return null;
  const n = attention ?? attentionAtLeast, more = attention === null ? "+" : "";
  const all = `${counted(projects, "project")}${n ? ` · ${n}${more} ${n === 1 && !more ? "needs" : "need"} attention` : ""}`;
  if (!unfiled) return all;
  return <><span data-part="wide">{all} · </span><Link href={scopeHref("open", { unfiled: true })}>{counted(unfiled, "task")} without a project</Link></>;
}

export default function ProjectsPage() {
  return (
    <>
      <PageHeading title="Projects" sub={<Suspense fallback={"\u00a0"}><Counts /></Suspense>} />
      <ProjectsList view={loadProjectsPage()} />
    </>
  );
}
