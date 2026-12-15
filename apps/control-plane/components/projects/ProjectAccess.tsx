// The Access tab (`?tab=access`, frames 0121 H7 and 0126 H12): what the project's approved app asks
// to do, what the owner has granted it, and the way to grant or take back each capability. Approving
// an app's code granted nothing: each capability is a separate click here, bound to the approved
// revision, project-scoped, and never preselected. Presentation (the landing tab) is a separate
// preference, set on Settings. Server-safe layout around the client form. Pinned by
// scripts/project-access.selftest.ts.

import Link from "next/link";
import { ProjectAccessForm } from "@/components/projects/ProjectAccessForm";
import { ToastRegion } from "@/components/ui/Toast";
import { ErrorBlock } from "@/components/ui/StateBlocks";
import { accessRows } from "@/lib/project-access";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";

/** Why an app has nothing to grant, in words; the link after it goes to the review that can change that. */
const WHY: Record<string, string> = {
  none: "Project apps are paused on this machine until the current set is approved.",
  corrupt: "The activation state is damaged, so no project app runs.",
  unapproved: "This app has not been approved, so it does not run and cannot be granted anything.",
  damaged: "The approved copy of this app is damaged, so it does not run.",
  invalid: "The approved view.yaml is not valid, so the app does not run and cannot be granted anything",
};

export function ProjectAccess({ projectKey, projectName, access }: { projectKey: string; projectName: string; access: ViewCapabilitiesResult }) {
  const { app } = access;
  const rows = app.status === "ok" ? accessRows(access.capabilities, access.earlier) : [];
  return (
    <div className="pj-settings pj-access">
      <ToastRegion />
      <div className="pj-col">
        {app.status === "ok" ? (
          <>
            <section className="pj-panel" aria-label="The app">
              <header><h2>{app.label}</h2><span>Approved revision <code title={app.artifact.digest}>{app.artifact.digest.slice(0, 12)}</code> · {app.artifact.bytes.toLocaleString("en-US")} bytes</span></header>
              <p className="pj-quiet">Approving the app’s code on Review granted it nothing. What it may do is decided below, one capability at a time, for this revision only.</p>
            </section>
            {access.storeError ? (
              <ErrorBlock title="The grant file cannot be read" source=".dodd/project-grants.json" className="pj-empty">
                Every capability is off until the file is fixed, and nothing can be granted here meanwhile.
              </ErrorBlock>
            ) : null}
            <ProjectAccessForm key={`${access.revision}:${app.artifact.digest}`} projectKey={projectKey} artifact={app.artifact} revision={access.revision} rows={rows} canGrant={!access.storeError} />
          </>
        ) : (
          <section className="pj-panel" aria-label="The app">
            <header><h2>No approved app</h2><span>{app.status}</span></header>
            <p className="pj-quiet">
              {WHY[app.status] ?? "The app is not available."}
              {app.status === "invalid" ? ` (${app.reason})` : ""}{" "}
              <Link href={app.status === "unapproved" || app.status === "damaged" || app.status === "invalid" ? `/review/activation?group=${encodeURIComponent(`view:${projectKey}/app`)}` : "/review/activation"}>Open activation review</Link>.
            </p>
          </section>
        )}
      </div>
      <div className="pj-col">
        <section className="pj-panel" aria-label="Scope limits">
          <header><h2>Scope limits</h2><span>Fixed by Dodd</span></header>
          <ul className="pj-bullets">
            <li>Project-scoped to {projectName} ({projectKey}) only: no implicit access to any other project.</li>
            <li>No authority over protected revisions: those stay in Review, where you decide.</li>
            <li>No arbitrary files, network, credentials or shell, and no agent started by the app.</li>
            <li>A grant is void when the app’s code is approved again: you grant again for the new revision.</li>
          </ul>
        </section>
        <section className="pj-panel" aria-label="Landing view">
          <header><h2>Landing view</h2><span>Presentation only</span></header>
          <p className="pj-quiet">Choosing which tab opens first does not grant anything. It is set on <Link href={`/projects/${projectKey}?tab=settings`}>Settings</Link>.</p>
        </section>
      </div>
    </div>
  );
}
