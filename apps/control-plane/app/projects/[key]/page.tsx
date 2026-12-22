// A project (/projects/<KEY>?tab=): the native overview with its widgets, the Settings tab,
// a mounted report, or the trusted app. `?tab=overview` is always the native overview with no
// project markup; any tab that cannot be shown names its reason. An unknown key is a 404.
// Reading changes nothing under content/ or .dodd/: widgets show a feed's cached value, and only
// their Refresh button (POST /api/projects/<KEY>/feeds) fetches it again. Saving is the Settings
// form's PUT to /api/projects/<KEY>.

import fs from "node:fs";
import path from "node:path";
import { notFound } from "next/navigation";
import { approvedApp, viewCapabilities } from "@dodd/project-context/project-views";
import { readWidget } from "@dodd/project-context/project-feeds";
import { ProjectAccess } from "@/components/projects/ProjectAccess";
import { ProjectAppStrip } from "@/components/projects/ProjectAppStrip";
import { ProjectDocument } from "@/components/projects/ProjectDocument";
import { ProjectFrame, type ProjectExtraTab } from "@/components/projects/ProjectFrame";
import { ProjectOverview } from "@/components/projects/ProjectOverview";
import { ProjectSettings } from "@/components/projects/ProjectSettings";
import { ProjectWidgets, type WidgetCard } from "@/components/projects/ProjectWidgets";
import { PageHeading } from "@/components/ui/PageFrame";
import { ErrorBlock } from "@/components/ui/StateBlocks";
import { RefreshControl } from "@/components/ui/RefreshControl";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadProjects } from "@/lib/data/projects";
import { ago } from "@/lib/format/display";
import { resolveBranding } from "@/lib/project-branding";
import { appReason, kitOverride, projectMounts } from "@/lib/project-documents";
import { settingsValues } from "@/lib/project-settings";
import { projectLabel } from "@/lib/projects-model";
import { widgetFeeds } from "@/lib/project-widgets";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ key }, sp] = await Promise.all([params, searchParams]);
  const read = await loadProjects();
  if (!read.ok) {
    return (
      <div className="projects">
        <PageHeading title="Project" back={{ href: "/projects", label: "Projects" }} />
        <ErrorBlock title="Could not read the projects" source="content/projects/*/project.yaml">{read.error}</ErrorBlock>
      </div>
    );
  }
  const project = read.model.detail(key);
  if (!project) notFound();
  const record = read.records.find(({ manifest }) => manifest.key === key);
  const branding = resolveBranding(record ? path.join(WORKSPACE_ROOT, record.directory) : "", record?.manifest.branding);

  // Tabs from the project folder: reports, then the app when app/view.yaml exists.
  const { mounts } = record ? projectMounts(WORKSPACE_ROOT, record) : { mounts: [] };
  const hasApp = Boolean(record) && (() => { try { return fs.lstatSync(path.join(WORKSPACE_ROOT, record!.directory, "app", "view.yaml")).isFile(); } catch { return false; } })();
  const app = hasApp ? approvedApp(WORKSPACE_ROOT, key) : null;
  const extraTabs: ProjectExtraTab[] = [...mounts.map((m) => ({ id: m.id, label: m.label, unavailable: m.state !== "ok" })), ...(hasApp ? [{ id: "app", label: "App" }, { id: "access", label: "Access" }] : [])];

  // ui.defaultTab only when that tab is available now; the app also has to start (the frame's 5 s rule).
  const available = (id: string) => id === "overview" || (id === "settings" && Boolean(record)) || mounts.some((m) => m.id === id && m.state === "ok") || (id === "app" && app?.status === "ok");
  const preferred = record?.manifest.ui?.defaultTab;
  const asked = typeof sp.tab === "string" ? sp.tab : preferred && available(preferred) ? preferred : "overview";
  const mount = mounts.find((m) => m.id === asked);
  let tab = "overview", notice: string | undefined;
  if (asked === "settings" && record) tab = "settings";
  else if (asked === "access" && hasApp) tab = "access";
  else if (mount) tab = mount.id;
  else if (asked === "app" && hasApp) {
    if (app?.status === "ok") tab = "app";
    else notice = appReason(app?.status ?? "unapproved");
  } else if (asked !== "overview") notice = `This project has no tab “${asked.slice(0, 40)}”, so the overview is shown.`;

  let body;
  if (tab === "settings") {
    body = <ProjectSettings project={project} values={record ? settingsValues(record.manifest) : null} branding={branding} tabs={["overview", ...mounts.map((m) => m.id), ...(hasApp ? ["app"] : [])]} />;
  } else if (tab === "access") {
    body = <ProjectAccess projectKey={key} projectName={project.name} access={viewCapabilities(WORKSPACE_ROOT, key)} />;
  } else if (tab === "app" && app?.status === "ok") {
    body = <><ProjectAppStrip projectKey={key} projectName={project.name} access={viewCapabilities(WORKSPACE_ROOT, key)} /><ProjectDocument key="app" projectKey={key} tab="app" mode="app" label={app.manifest.label} artifact={app.artifact} src={`/api/projects/${key}/documents/app?rev=${app.digest}`} /></>;
  } else if (mount) {
    const kit = kitOverride(WORKSPACE_ROOT);
    body = mount.state === "ok" ? (
      <>
        <p className="pj-prov" aria-label="Provenance">
          <span><code>{mount.path}</code></span>
          <span>SHA-256 <code>{mount.provenance!.sha256.slice(0, 16)}</code></span>
          <span>{mount.provenance!.bytes.toLocaleString("en-US")} bytes</span>
          <span>Modified {mount.provenance!.modifiedAt.replace("T", " ").slice(0, 16)}</span>
        </p>
        {kit.notice ? <p className="a-banner" data-severity="notice" role="status">{kit.notice}</p> : null}
        <ProjectDocument key={mount.id} projectKey={key} tab={mount.id} mode="report" label={mount.label} src={`/api/projects/${key}/documents/${mount.id}`} />
      </>
    ) : (
      <ErrorBlock title={`${mount.label} is unavailable`} source={mount.path}>{mount.reason}</ErrorBlock>
    );
  } else {
    const widgets: WidgetCard[] = [];
    for (const w of record?.manifest.ui?.widgets ?? []) {
      const state = readWidget(WORKSPACE_ROOT, key, { id: w.id, label: w.label, source: w.source }, { keepCache: true });
      widgets.push({ id: w.id, label: w.label, state, ...(state.state === "ok" && state.fetchedAt ? { age: ago(state.fetchedAt) } : {}) });
    }
    // The oldest cached feed value dates the line beside Refresh.
    const fetched = widgets.flatMap((w) => (w.state.state === "ok" && w.state.fetchedAt ? [w.state.fetchedAt] : [])).sort();
    const refresh = widgetFeeds(record?.manifest.ui?.widgets).length ? (
      <RefreshControl summary={fetched.length ? `Feed values fetched ${ago(fetched[0])}` : "Feed values not fetched yet"} url={`/api/projects/${key}/feeds`} label="Refresh feed values" />
    ) : null;
    body = <><ProjectWidgets widgets={widgets} />{refresh}<ProjectOverview project={project} /></>;
  }
  return (
    <ProjectFrame project={project} tab={tab} branding={branding} notice={notice} extraTabs={extraTabs} switcher={read.model.projects.map((p) => ({ key: p.key, label: projectLabel(p) }))}>
      {body}
    </ProjectFrame>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const read = await loadProjects();
  return read.ok && !read.model.detail(key) ? { title: NOT_FOUND_TITLES.page } : pageMeta(`/projects/${encodeURIComponent(key)}`);
}
