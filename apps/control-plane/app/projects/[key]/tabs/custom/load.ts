// What the tabs that a project brings itself read: its reports and its app. Pinned by scripts/project-own-tabs.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { pendingGroups } from "@dodd/activation";
import { approvedApp, viewCapabilities } from "@dodd/project-context/project-views";
import { WORKSPACE_ROOT } from "@/lib/config";
import { pageLoader } from "@/lib/pages/page-view";
import { findProject, type OpenProject } from "@/lib/pages/project";
import { appDocument, kitOverride, projectMounts, reportDocument, versionOf, type Mount } from "@/lib/project-documents";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";

/** `shown`: the report as it is now, or nothing where it can't be shown; `reason` says why. */
export interface Report {
  id: string;
  label: string;
  path: string;
  reason?: string;
  missing?: boolean;
  shown?: { version: string; provenance: NonNullable<Mount["provenance"]>; ownScript: boolean; kitNotice?: string };
}
/** `version`: of the approved app; an app that may not run has none. `newer`: another version of it waits for approval. */
export interface App { access: ViewCapabilitiesResult; version?: string; newer: boolean }

/** The project of an open page is there; a project without a file has no tabs of its own. */
const recordOf = (key: string) => {
  const found = findProject(key);
  return "project" in found ? found.project.record : null;
};

export const loadReport = pageLoader("This page", {} as Report, (key: string, id: string) => {
  const record = recordOf(key);
  const mount = record && projectMounts(WORKSPACE_ROOT, record).mounts.find((m) => m.id === id);
  if (!mount) throw new Error("It is not in the project any more");
  const { label, path: at, provenance, reason } = mount;
  const file = { id, label, path: at };
  if (mount.state !== "ok") return { ...file, reason, missing: !fs.existsSync(path.join(WORKSPACE_ROOT, record.directory, at)) };
  const document = reportDocument(WORKSPACE_ROOT, record, id);
  if (!document.ok) return { ...file, reason: document.reason };
  return { ...file, shown: { version: versionOf(document.html), provenance: provenance!, ownScript: document.ownScript, kitNotice: kitOverride(WORKSPACE_ROOT).notice } };
});

export const loadApp = pageLoader("The app", {} as App, (key: string) => {
  const access = viewCapabilities(WORKSPACE_ROOT, key), record = recordOf(key);
  if (access.app.status !== "ok" || !record) return { access, newer: false };
  const document = appDocument(WORKSPACE_ROOT, record, access.app.artifact.digest);
  if (!document.ok) throw new Error(document.reason);
  return { access, version: versionOf(document.html), newer: pendingGroups(WORKSPACE_ROOT).groups.some((g) => g.group === `view:${key}/app` && g.current?.digest) };
});

export function hasApp(record: NonNullable<OpenProject["record"]>): boolean {
  try {
    return fs.lstatSync(path.join(WORKSPACE_ROOT, record.directory, "app", "view.yaml")).isFile();
  } catch {
    return false;
  }
}

export interface OwnTabs {
  /** In the order of its project.yaml. */
  reports: Mount[];
  app: boolean;
  /** The tabs that can't show their page now. */
  closed: Set<string>;
  /** The new id of a tab whose own id is now one of Dodd's. */
  moved: Map<string, string>;
  /** What of project.yaml can't be followed. */
  notices: string[];
}

export function ownTabs({ key, record }: OpenProject): OwnTabs {
  if (!record) return { reports: [], app: false, closed: new Set(), moved: new Map(), notices: [] };
  const { mounts, refused } = projectMounts(WORKSPACE_ROOT, record), app = hasApp(record);
  const closed = new Set(mounts.filter((m) => m.state !== "ok").map((m) => m.id));
  if (app && approvedApp(WORKSPACE_ROOT, key).status !== "ok") closed.add("app");
  const later = mounts.filter((m) => m.was);
  // A report in the project's folder or its views/ stands there under the name of its file.
  const lost = refused.filter((r) => !mounts.some((m) => m.path === r.path));
  return {
    reports: mounts, app, closed, moved: new Map(later.map((m) => [m.was!, m.id])),
    notices: [
      ...later.map((m) => `“${m.was}” is now one of Dodd's own tabs, so the page ${m.path} has the id “${m.id}”. Give it another id in project.yaml.`),
      ...lost.map(({ id, path: at }) => `The page ${at} has no tab: “${id}” in project.yaml is the name of another tab, or not valid. Give it another id.`),
    ],
  };
}
