// A project (/projects/<KEY>?tab=): its header and one open tab. The tabs are a table (tabs/table.ts), each in a folder of its own.
// Reading changes nothing under content/ or .dodd/: a widget shows a feed's kept value, and only Refresh asks for a new one.

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache, Suspense } from "react";
import { ProjectKeeper } from "@/components/projects/ProjectKeeper";
import { ProjectPage } from "@/components/projects/ProjectPage";
import { TabBoundary, TabContent, TabLoading } from "@/components/projects/ProjectTabFrame";
import { renamedQuery } from "@/lib/old-addresses";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";
import { findProject, loadProjectFacts, loadProjectFigures, loadProjectTies } from "@/lib/pages/project";
import type { ProjectTab, TabProject } from "@/lib/pages/project-tab";
import { PROJECT_RECORDS } from "@/lib/pages/project-records";
import { idOf } from "@/lib/pages/words";
import { tabsFor } from "./tabs/table";

export const dynamic = "force-dynamic";
/** The page and its title ask for the same tabs. */
const openTabs = cache(tabsFor);

interface Props {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The page of a tab with `Content`: it waits here for what the tab reads. */
async function Loaded({ tab, project, query }: { tab: Extract<ProjectTab, { List?: undefined }>; project: TabProject; query: string }) {
  const { load, Content, none, name } = tab;
  const view = await load(project.key, query);
  return <TabContent name={name} error={view.error} partial={view.partial} none={view.error ? null : none?.(view)}>{view.error ? null : <Content project={project} view={view} />}</TabContent>;
}

function OpenTab({ tab, project, query }: { tab: ProjectTab; project: TabProject; query: string }) {
  if (tab.List) return <tab.List project={project} view={tab.load(project.key, query)} />;
  return <Suspense fallback={<TabLoading name={tab.name} />}><Loaded tab={tab} project={project} query={query} /></Suspense>;
}

export default async function Page({ params, searchParams }: Props) {
  const [{ key: part }, asked] = await Promise.all([params, searchParams]);
  const key = idOf(part);
  // Before anything is sent: only now can the answer still be "there is none", or another address.
  const found = findProject(key);
  const query = new URLSearchParams(Object.entries(asked).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v])));
  // An open record is no other page: what stands there from before stays with it.
  const at = new URLSearchParams(query);
  for (const name of PROJECT_RECORDS) at.delete(name);
  const address = at.toString();
  if ("none" in found) {
    // A page that is open reads again: its file may be gone for a moment only, and what was typed in the page must stay.
    if ((await headers()).get("sec-fetch-dest") !== "empty") notFound();
    return <ProjectKeeper key={key} projectKey={key} address={address} gone unread={{ name: "content/projects", reason: `No project file and no task setting names ${key} now.` }} />;
  }
  if ("unread" in found) return <ProjectKeeper key={key} projectKey={key} address={address} unread={found.unread} />;
  const renamed = renamedQuery("/projects/[key]", query);
  if (renamed !== null) redirect(`/projects/${encodeURIComponent(key)}${renamed && `?${renamed}`}${query.get("tab") === "access" ? "#pj-access" : ""}`);

  const { name, branding } = found.project;
  const { tabs, open, notices } = openTabs(found.project, query.get("tab"));
  const project = { key, name };
  return (
    <ProjectKeeper key={key} projectKey={key} address={address} list={Boolean(open.List)}>
      <ProjectPage
        project={project} branding={branding} tabs={tabs.map(({ id, name, mark }) => ({ id, name: mark ? `${name} (${mark})` : name }))} open={open.id} ownEvents={Boolean(open.List)}
        notices={notices}
        facts={loadProjectFacts(key)} figures={loadProjectFigures(key)} ties={loadProjectTies(key)}
      >
        <TabBoundary key={open.id} name={open.name}><OpenTab tab={open} project={project} query={query.toString()} /></TabBoundary>
      </ProjectPage>
    </ProjectKeeper>
  );
}

export async function generateMetadata({ params, searchParams }: Props) {
  const key = idOf((await params).key), found = findProject(key);
  if ("none" in found) return { title: NOT_FOUND_TITLES.project };
  const at = `/projects/${encodeURIComponent(key)}`;
  if ("unread" in found) return pageMeta(at);
  const { open } = openTabs(found.project, [(await searchParams).tab].flat()[0] ?? null);
  return pageMeta(at, {}, { id: key, title: found.project.name, part: open.id === "overview" ? undefined : open.name });
}
