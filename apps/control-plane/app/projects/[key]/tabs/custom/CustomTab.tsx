"use client";

// A report or the approved app of a project, in its closed frame (components/projects/ProjectDocument.tsx, frame 0064), and what stands
// there instead: a file that is missing, an app that waits for approval.

import Link from "next/link";
import { Disclosure, InlineAlert, LinkButton, Path, Time } from "@dodd/ui";
import { ProjectAppStrip } from "@/components/projects/ProjectAppStrip";
import { useProjectPage } from "@/components/projects/project-context";
import { ProjectDocument } from "@/components/projects/ProjectDocument";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import { accessRows, appReviewHref, closedApp } from "@/lib/project-access";
import type { App, Report } from "./load";

export function ReportTab({ project, view: { id, label, path, reason, missing, shown } }: { project: TabProject; view: PageView<Report> }) {
  const { clock, refresh, refreshing } = useProjectPage();
  if (!shown) {
    return <InlineAlert tone="error" text={missing ? `This report file is missing: ${path}` : `${label} can't be shown`} sources={missing ? undefined : [{ name: path, reason }]} onRetry={refresh} retrying={refreshing} />;
  }
  const { provenance: { sha256, bytes, modifiedAt }, version, ownScript, kitNotice } = shown;
  return (
    <>
      {kitNotice ? <InlineAlert tone="warning" text={kitNotice} /> : null}
      {ownScript ? <InlineAlert tone="info" text="This report has a script of its own, and no report runs one here. What the script draws is missing." /> : null}
      <ProjectDocument
        projectKey={project.key} tab={id} mode="report" label={label} version={version} src={`/api/projects/${encodeURIComponent(project.key)}/documents/${id}?v=${version}`}
        about={
          <>
            <p data-part="source"><span><b>{label}</b> ·</span> <span>report from the project folder</span> <Path path={path} /></p>
            <Disclosure label="File" detail={<>Changed <Time value={modifiedAt} {...clock} format="ago" exact={false} /></>}>
              <dl data-part="facts">
                <dt>Changed</dt><dd><Time value={modifiedAt} {...clock} format="ago" /></dd>
                <dt>Size</dt><dd>{bytes.toLocaleString("en-US")} bytes</dd>
                <dt>SHA-256</dt><dd><code>{sha256}</code></dd>
              </dl>
            </Disclosure>
          </>
        }
      />
    </>
  );
}

const review = (href: string) => <LinkButton as={Link} href={href} label="Review" />;

export function AppTab({ project: { key, name }, view: { access, version, newer } }: { project: TabProject; view: PageView<App> }) {
  const { app, revision, capabilities, earlier } = access;
  if (app.status !== "ok") {
    const { words, wrong, href } = closedApp(key, app);
    return <InlineAlert tone={wrong ? "error" : "info"} text={words} action={review(href)} />;
  }
  const titles = Object.fromEntries(accessRows(capabilities, earlier).filter((r) => r.kind === "action").map((r) => [r.name, r.title]));
  return (
    <>
      {newer ? <InlineAlert tone="info" text="Another version of this app waits for approval. This is the approved one." action={review(appReviewHref(key))} /> : null}
      {newer === null ? <InlineAlert tone="warning" text="The app's folder can't be read now, so nobody can tell whether another version waits for approval. This is the approved one." /> : null}
      <ProjectDocument
        projectKey={key} tab="app" mode="app" label={app.label} version={version!} artifact={app.artifact} access={{ revision, titles }} src={`/api/projects/${encodeURIComponent(key)}/documents/app?rev=${app.artifact.digest}`}
        about={<ProjectAppStrip projectKey={key} projectName={name} access={access} />}
      />
    </>
  );
}
