"use client";

// A report or the approved app of a project, in its closed frame (components/projects/ProjectDocument.tsx).

import { InlineAlert } from "@dodd/ui";
import { ProjectAppStrip } from "@/components/projects/ProjectAppStrip";
import { ProjectDocument } from "@/components/projects/ProjectDocument";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import type { App, Report } from ".";

export function ReportTab({ project, view: { id, label, path, provenance, kitNotice } }: { project: TabProject; view: PageView<Report> }) {
  return (
    <>
      <p className="pj-prov" aria-label="Provenance">
        <span><code>{path}</code></span>
        <span>SHA-256 <code>{provenance.sha256.slice(0, 16)}</code></span>
        <span>{provenance.bytes.toLocaleString("en-US")} bytes</span>
        <span>Modified {provenance.modifiedAt.replace("T", " ").slice(0, 16)}</span>
      </p>
      {kitNotice ? <InlineAlert tone="warning" text={kitNotice} /> : null}
      <ProjectDocument projectKey={project.key} tab={id} mode="report" label={label} src={`/api/projects/${project.key}/documents/${id}`} />
    </>
  );
}

export function AppTab({ project, view: { label, artifact, access } }: { project: TabProject; view: PageView<App> }) {
  return (
    <>
      <ProjectAppStrip projectKey={project.key} projectName={project.name} access={access} />
      <ProjectDocument projectKey={project.key} tab="app" mode="app" label={label} artifact={artifact} src={`/api/projects/${project.key}/documents/app?rev=${artifact.digest}`} />
    </>
  );
}
