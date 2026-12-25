// What the tabs that a project brings itself read: its reports and its app. Pinned by scripts/project-own-tabs.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { workingGroup } from "@dodd/activation";
import { pageRenewal, type Every, type PageRenewal } from "@dodd/project-context/page-renew";
import { approvedApp, viewCapabilities } from "@dodd/project-context/project-views";
import { WORKSPACE_ROOT } from "@/lib/config";
import { pageLoader } from "@/lib/pages/page-view";
import { findProject, type OpenProject } from "@/lib/pages/project";
import { appDocument, projectMounts, reportDocument, versionOf, type Mount, type ReportDocument } from "@/lib/project-documents";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";

/** `shown`: the report as it is now, or nothing where it can't be shown; `reason` says why. */
export interface Report {
  id: string;
  label: string;
  path: string;
  reason?: string;
  missing?: boolean;
  /** Of a page that names the script that makes it. `page`: its id in project.yaml, which the tab may not have. */
  renewal?: PageRenewal & { page: string };
  shown?: Pick<ReportDocument, "version" | "stamp" | "provenance" | "ownScript" | "kitNotice"> & { file: string };
}
/** `version`: of the approved app; an app that may not run has none. `newer`: another version of it waits for approval, null: nobody can tell now. */
export interface App { access: ViewCapabilitiesResult; version?: string; newer: boolean | null }

/** The project of an open page is there; a project without a file has no tabs of its own. */
const recordOf = (key: string) => {
  const found = findProject(key);
  return "project" in found ? found.project.record : null;
};

export const loadReport = pageLoader("This page", {} as Report, (key: string, id: string) => {
  const record = recordOf(key);
  const mount = record && projectMounts(WORKSPACE_ROOT, record).mounts.find((m) => m.id === id);
  if (!mount) throw new Error("It is not in the project any more");
  const { label, path: at, reason } = mount, page = mount.was ?? id;
  const renewal = record.manifest.ui?.nav?.some((n) => n.id === page && n.path === at) ? pageRenewal(WORKSPACE_ROOT, record, page) : null;
  const file = { id, label, path: at, ...(renewal ? { renewal: { ...renewal, page } } : {}) };
  if (mount.state !== "ok") return { ...file, reason, missing: mount.missing };
  const document = reportDocument(WORKSPACE_ROOT, record, id);
  if (!document.ok) return { ...file, reason: document.reason };
  const { version, stamp, provenance, ownScript, kitNotice } = document;
  return { ...file, shown: { file: at, version, stamp, provenance, ownScript, kitNotice } };
});

/** The file behind a report tab, for the page to hear of a change while the tab is open: of a report that can be shown, that isn't there yet, or that is too large now. */
export function reportFile(key: string, tab: string): string | undefined {
  try {
    const record = recordOf(key);
    const mount = record && projectMounts(WORKSPACE_ROOT, record).mounts.find((m) => m.id === tab && (m.state === "ok" || m.missing || m.large));
    return mount ? path.join(WORKSPACE_ROOT, record.directory, mount.path) : undefined;
  } catch {
    return undefined; // the tab says by itself what can't be read
  }
}

/** Only the folder of this app is looked at: a file of another project that can't be read doesn't take this one away. */
function newerWaits(key: string, approved: string): boolean | null {
  try {
    const digest = workingGroup(WORKSPACE_ROOT, `view:${key}/app`)?.digest;
    return Boolean(digest) && digest !== approved;
  } catch {
    return null;
  }
}

export const loadApp = pageLoader("The app", {} as App, (key: string) => {
  const access = viewCapabilities(WORKSPACE_ROOT, key), record = recordOf(key);
  if (access.app.status !== "ok" || !record) return { access, newer: false };
  const { digest } = access.app.artifact, document = appDocument(WORKSPACE_ROOT, record, digest);
  if (!document.ok) throw new Error(document.reason);
  // Its address names the approval, which also covers what the document doesn't show, such as the actions in view.yaml.
  return { access, version: versionOf(digest + document.html), newer: newerWaits(key, digest) };
});

/** `every`: when the page is renewed; null where what is saved can't be used, and `problem` says so. */
export interface PageRow { id: string; label: string; path: string; every: Every | null; problem?: string }
/** The pages that name the script that makes them, for Settings. */
export const renewedPages = (record: OpenProject["record"]): PageRow[] => (record?.manifest.ui?.nav ?? []).flatMap(({ id, label, path: file }) => {
  const renewal = pageRenewal(WORKSPACE_ROOT, record!, id);
  return renewal ? [{ id, label, path: file, every: renewal.problem ? null : renewal.every, problem: renewal.problem }] : [];
});

/** One that can't be looked at is there: its approved copy goes on. */
export function hasApp(record: NonNullable<OpenProject["record"]>): boolean {
  try {
    return fs.lstatSync(path.join(WORKSPACE_ROOT, record.directory, "app", "view.yaml")).isFile();
  } catch (error) {
    return !["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code!);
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
  const later = mounts.filter((m) => m.was), named = new Set(record.manifest.ui?.nav?.map((n) => n.id));
  // A report in the project's folder or its views/ stands there under the name of its file.
  const lost = refused.filter((r) => !mounts.some((m) => m.path === r.path));
  return {
    reports: mounts, app, closed, moved: new Map(later.map((m) => [m.was!, m.id])),
    notices: [
      ...later.map((m) => `“${m.was}” is now one of Dodd's own tabs, so the page ${m.path} has the id “${m.id}”. ${named.has(m.was!) ? "Give it another id in project.yaml" : "Give the file another name to choose its id"}.`),
      ...lost.map(({ id, path: at }) => `The page ${at} has no tab: “${id}” in project.yaml is the name of another tab, or not valid. Give it another id.`),
    ],
  };
}
