// The strip above a project app (frame 0122 H8; on a phone the one-line "Grants (N)" of 0126): which app this is, what it is allowed to do right now
// (each capability a word and a glyph, never colour alone), a link to review that under App access, and
// the way back to the native Overview. Server-safe; it reads the same capability list as App access.

import Link from "next/link";
import { accessRows } from "@/lib/project-access";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";

export function ProjectAppStrip({ projectKey, projectName, access }: { projectKey: string; projectName?: string; access: ViewCapabilitiesResult }) {
  const rows = accessRows(access.capabilities, access.earlier).filter((r) => r.granted);
  const label = access.app.status === "ok" ? access.app.label : "App";
  return (
    <>
    <p className="pj-strip-compact" role="region" aria-label="Access granted to this app">
      <span>Grants ({rows.length})</span> · <Link href={`/projects/${projectKey}?tab=settings#pj-access`}>Review access</Link> · <Link href={`/projects/${projectKey}?tab=overview`}>Native Overview</Link>
    </p>
    <div className="pj-strip" role="region" aria-label="Access granted to this app">
      <span className="pj-strip-name">Custom workspace · {label} <small>{projectName ? `Project-scoped to ${projectName} (${projectKey})` : "runs in the host, isolated"} · Opening performs no writes</small></span>
      <ul className="pj-strip-caps">
        {rows.length ? rows.map((r) => (
          <li key={r.id} data-on={r.on || undefined}><span aria-hidden="true">{r.on ? "●" : "○"}</span> {r.name} <small>{r.on ? "on" : "off"}</small></li>
        )) : <li>No access granted</li>}
      </ul>
      <span className="pj-strip-links">
        <Link href={`/projects/${projectKey}?tab=settings#pj-access`}>Review access</Link>
        <Link href={`/projects/${projectKey}?tab=overview`}>Native Overview</Link>
      </span>
    </div>
    </>
  );
}
