"use client";

// A report or the approved app of a project, in its closed frame (components/projects/ProjectDocument.tsx, frame 0064), and what stands
// there instead: a file that is missing, an app that waits for approval.

import Link from "next/link";
import { useState } from "react";
import { Disclosure, InlineAlert, LinkButton, Path, Status, TextLink, Time } from "@dodd/ui";
import { useProjectPage } from "@/components/projects/project-context";
import { ProjectDocument } from "@/components/projects/ProjectDocument";
import { TabLink } from "@/components/projects/TabLink";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import { accessRows, actionRights, appReviewHref, closedApp, type AccessRow } from "@/lib/project-access";
import { mayRenew } from "@/lib/page-renewal";
import type { App, Report } from "./load";
import { Renewal } from "./Renewal";

export function ReportTab({ project, view: { id, label, path, reason, missing, shown, renewal } }: { project: TabProject; view: PageView<Report> }) {
  const { clock, refresh, refreshing } = useProjectPage();
  // The last reading that had the report: an open one stays where a later reading finds its file missing or unreadable.
  const [last, setLast] = useState(shown);
  if (shown && shown !== last) setLast(shown);
  const kept = shown ?? last;
  /** Of the files that Refresh has brought. Each is shown at once. */
  const [fresh, setFresh] = useState(0);
  const renewed = renewal ? <Renewal projectKey={project.key} renewal={renewal} onRenewed={() => { if (kept) setFresh(fresh + 1); else refresh(); }} /> : null;
  /** `below`: the report as it was last read stands under the line. */
  const lost = shown ? undefined : (below: boolean) => {
    const words = missing && renewal ? `This page isn't there yet: ${path}` : missing ? `This report file is missing: ${path}` : `${label} can't be shown`;
    return <InlineAlert tone="error" text={below ? `${words}. Below is the report as it was last read.` : words} sources={missing ? undefined : [{ name: path, reason }]} onRetry={refresh} retrying={refreshing} />;
  };
  if (!kept) return <>{renewed}{lost!(false)}</>;
  return (
    <>
      {renewed}
      <ProjectDocument
        fresh={fresh} reload={!renewal || !mayRenew(renewal)}
        projectKey={project.key} tab={id} mode="report" label={label} fileOf={(read) => read.file} version={kept.version} read={kept} lost={lost} src={`/api/projects/${encodeURIComponent(project.key)}/documents/${id}?v=${kept.stamp}`}
        notices={({ kitNotice, ownScript }) => (
          <>
            {kitNotice ? <InlineAlert tone="warning" text={kitNotice} /> : null}
            {ownScript ? <InlineAlert tone="info" text="This report has a script of its own, and no report runs one here. What the script draws is missing." /> : null}
          </>
        )}
        about={({ provenance: { sha256, bytes, modifiedAt } }) => (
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
        )}
      />
    </>
  );
}

const review = (href: string) => <LinkButton as={Link} href={href} label="Review" />;

/** What the app asked for, and what of it the owner granted. It is changed in Settings, under App access. */
function Rights({ rows, unread }: { rows: AccessRow[]; unread: boolean }) {
  if (!rows.length && !unread) return null;
  return (
    <Disclosure label="What it may do" detail={unread ? "Can't be read" : `${rows.filter((r) => r.granted).length} of ${rows.length} granted`}>
      {unread ? <p data-part="unread">What was granted can&apos;t be read. Until that is repaired the app may do nothing.</p> : (
        <ul data-part="rights">
          {rows.map(({ id, title, effect, note, granted }) => (
            <li key={id}>
              <div><b>{title}</b> <span>{effect}</span>{note ? <> <span data-part="note">{note}</span></> : null}</div>
              <Status kind={granted ? "done" : "todo"} label={granted ? "Granted" : "Not granted"} />
            </li>
          ))}
        </ul>
      )}
    </Disclosure>
  );
}

export function AppTab({ project: { key }, view: { access, version, newer } }: { project: TabProject; view: PageView<App> }) {
  const { app, storeError, capabilities, earlier } = access;
  if (app.status !== "ok") {
    const { words, wrong, href } = closedApp(key, app);
    return <InlineAlert tone={wrong ? "error" : "info"} text={words} action={review(href)} />;
  }
  const rows = accessRows(capabilities, earlier).filter((r) => r.declared || r.granted), at = encodeURIComponent(key);
  return (
    <>
      {newer ? <InlineAlert tone="info" text="Another version of this app waits for approval. This is the approved one." action={review(appReviewHref(key))} /> : null}
      {newer === null ? <InlineAlert tone="warning" text="The app's folder can't be read now, so nobody can tell whether another version waits for approval. This is the approved one." /> : null}
      <ProjectDocument
        projectKey={key} tab="app" mode="app" label={app.label} version={version!} read={access} artifact={app.artifact} access={storeError ? undefined : actionRights(rows)} src={`/api/projects/${at}/documents/app?rev=${app.artifact.digest}`}
        about={() => (
          <>
            <p data-part="source"><span><b>{app.label}</b> ·</span> <span>app of this project{rows.length ? "" : ", asks for no access"}</span> <TextLink as={TabLink} href={`/projects/${at}?tab=settings#pj-access`} label="App access" /></p>
            <Rights rows={rows} unread={Boolean(storeError)} />
          </>
        )}
      />
    </>
  );
}
