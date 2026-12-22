// The frame every project tab sits in (frames 0118, 0119, 0133): the heading with Back on a phone, the tab
// row, the status line with the project switcher and the notices. The project's branding is applied here
// and nowhere else: its accent and fonts as custom properties on this content region only (never on the
// rail, a status colour or an approval control) and its logo through an <img>. Server-safe: no hooks.
// Styles: app/styles/projects.css. Pinned by scripts/project-branding.selftest.ts.

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ProjectSwitch } from "@/components/projects/ProjectSwitch";
import { PageHeading, PageTabs } from "@/components/ui/PageFrame";
import { StatusTag, type TagTone } from "@/components/ui/StatusTag";
import type { Branding } from "@/lib/project-branding";
import type { ProjectDetail } from "@/lib/projects-model";

const TONE: Record<ProjectDetail["status"], TagTone> = { active: "doing", paused: "waiting", archived: "off" };

/** overview, settings, a report tab's id, or app. */
export type ProjectTab = string;
/** Tabs after Overview from the project folder: ui.nav, other *.html, then App (gh-contract 4.2). */
export interface ProjectExtraTab { id: string; label: string; unavailable?: boolean }

export function ProjectFrame({ project: p, tab, branding, switcher, notice, extraTabs = [], children }: {
  project: ProjectDetail;
  tab: ProjectTab;
  branding: Branding;
  switcher: { key: string; label: string }[];
  notice?: string;
  extraTabs?: ProjectExtraTab[];
  children: ReactNode;
}) {
  const scope = p.repos.length ? `Repositories: ${p.repos.join(", ")}` : p.kind ?? "No repository";
  // The heading's one line (frame 0118) is counts only, so it never breaks mid-fact (design review S6); where the
  // project lives moves to the meta row under the tabs.
  const facts = `${p.open} open · ${p.closed} done · ${p.questions} decision${p.questions === 1 ? "" : "s"}`;
  return (
    <div className="projects" style={branding.vars as CSSProperties} data-project={p.key}>
      <PageHeading
        title={
          <>
            {branding.hasLogo ? <img className="pj-logo" src={`/api/projects/${p.key}/assets/logo`} alt="" width={32} height={32} /> : null}
            {p.name} <span className="pj-key">({p.key})</span>
          </>
        }
        sub={facts}
        trail={[{ href: "/projects", label: "Projects" }]}
      />
      <PageTabs label={`${p.name} sections`} current={tab} tabs={[
        { id: "overview", label: "Overview", href: `/projects/${p.key}?tab=overview` },
        ...extraTabs.map((t) => ({ id: t.id, label: t.unavailable ? `${t.label} (unavailable)` : t.label, href: `/projects/${p.key}?tab=${t.id}` })),
        ...(p.source === "manifest" ? [{ id: "settings", label: "Configuration", href: `/projects/${p.key}?tab=settings` }] : []),
        { id: "tasks", label: "Tasks", badge: `${p.open} open`, href: `/tasks?project=${encodeURIComponent(p.key)}` },
      ]} />
      <div className="pj-meta">
        <StatusTag tone={TONE[p.status]}>{p.status.charAt(0).toUpperCase() + p.status.slice(1)}</StatusTag>
        <span>{p.source === "manifest" ? "Native project workspace" : "Task settings only"}</span>
        <span className="pj-scope">{scope}</span>
        <ProjectSwitch current={p.key} projects={switcher} />
        {p.source === "manifest" && tab !== "settings" ? <Link className="pj-config" href={`/projects/${p.key}?tab=settings`}>Project config</Link> : null}
      </div>
      {notice ? <p className="a-banner" data-severity="notice" role="status">{notice}</p> : null}
      {p.source === "tasks" ? (
        <p className="a-banner" data-severity="notice" role="status">
          This project exists only in the task settings, so its pages are built from its tasks and missions. Branding, pages and apps need a <code>project.yaml</code>.
        </p>
      ) : null}
      {children}
    </div>
  );
}
