import "server-only";

// Server side of /projects and /projects/[key]: reads the project manifests, the task store, the
// mission items and the open questions, and builds the model (lib/projects-model.ts). Nothing is
// written: opening a project page changes no file.

import fs from "node:fs";
import path from "node:path";
import { listDecisions, loadTaskSettings, projectResolver } from "@dodd/tasks";
import { readProjectDocuments, ProjectRegistryError, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { WORKSPACE_ROOT, CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { readListing } from "@/lib/data/doc-cache";
import { getItems } from "@/lib/data/server";
import { taskStore, workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { displayTitle } from "@/lib/format/display";
import { lastActivityOf, loggedAt, recordedAt, tasksByMission } from "@/lib/mission-activity";
import { buildProjects } from "@/lib/projects-model";
import { missionHomes } from "@/lib/ties";

/** `unread`: why a part is missing from the model. Its numbers are then too low, so a page must not show them as they are. */
export type ProjectsRead = { ok: true; model: ReturnType<typeof buildProjects>; records: ManifestRecord[]; unread: { questions?: string; items?: string; settings?: string } } | { ok: false; error: string };

/** The registry says which key is used twice, but not by which files. A file this can't read is not one of them: the registry did read those. */
function sharedKey(): string | undefined {
  const byKey = new Map<string, string[]>();
  for (const entry of fs.readdirSync(path.join(WORKSPACE_ROOT, "content", "projects"), { withFileTypes: true })) {
    if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
    const file = `content/projects/${entry.name}/project.yaml`;
    let text: string;
    try { text = fs.readFileSync(path.join(WORKSPACE_ROOT, file), "utf8"); } catch { continue; }
    const key = /^key:\s*(["']?)([A-Z][A-Z0-9]{1,9})\1\s*(?:#.*)?$/m.exec(text)?.[2];
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), file]);
  }
  const [key, files] = [...byKey].find(([, files]) => files.length > 1) ?? [];
  return files && `${files.join(" and ")} use the same key, ${key}. Give each project a key of its own, then retry.`;
}

export async function loadProjects(): Promise<ProjectsRead> {
  try {
    const invalid: InvalidProjectManifest[] = [];
    const { canonical } = readProjectDocuments(WORKSPACE_ROOT, (issue) => invalid.push(issue));
    // A project file that is not valid also decides which labels still count as a project, as in Tasks: the settings then read the files themselves.
    const settings = loadTaskSettings(CONTENT_ROOT, invalid.length ? undefined : canonical);
    const unread: Extract<ProjectsRead, { ok: true }>["unread"] = settings.error && settings.error !== settings.identityError ? { settings: settings.error } : {};
    const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));
    const tasks = taskStore().list();
    const items = await getItems().catch((err) => {
      unread.items = reason(err);
      return [];
    });
    const questions = (() => {
      try { return listDecisions(STATE_ROOT, { open: true }); } catch (err) { unread.questions = reason(err); return []; }
    })();
    const timeZone = workspaceTimeZone();
    const sessions = items.flatMap((i) => {
      const [, mission, folder] = (i.kind === "session" && /^missions\/([^/]+)\/sessions\/([^/]+)/.exec(i.id)) || [];
      return mission && folder ? [{ id: i.id, title: displayTitle(i).replace(/^Session:\s*/i, ""), mission, mtime: loggedAt(folder, i.mtime, timeZone) }] : [];
    });
    const missions = items.filter((i) => i.kind === "mission").map((i) => {
      const slug = (i as { slug?: string }).slug ?? i.id.split("/").slice(-2, -1)[0] ?? i.id;
      return {
        id: i.id, slug, title: displayTitle(i).replace(/^Mission:\s*/i, ""), status: i.status, project: (i as { project?: string }).project,
        mtime: recordedAt({ slug, data: readListing(path.join(CONTENT_ROOT, i.id))?.data ?? {}, mtime: i.mtime }, timeZone),
      };
    });
    const tasksOf = tasksByMission(tasks.filter((t) => !t.broken), missions.map((m) => m.slug), missionHomes(settings.projects));
    return {
      ok: true,
      records: canonical,
      unread,
      model: buildProjects({
        manifests: canonical,
        invalid: settings.manifestIssues?.invalid ?? invalid,
        settingsProjects: settings.projects,
        tasks,
        projectOf: projectResolver(settings),
        statusLabels: Object.fromEntries(settings.statuses.map((s) => [s.id, s.label])),
        missions: missions.map((m) => ({ ...m, lastActivity: lastActivityOf(m.mtime, sessions.filter((s) => s.mission === m.slug).map((s) => s.mtime), tasksOf.get(m.slug) ?? []) })),
        sessions,
        questions: questions.map((q) => ({ id: q.id, question: q.question, taskId: q.task_id })),
        today: workspaceToday(),
      }),
    };
  } catch (error) {
    if (!(error instanceof ProjectRegistryError)) return { ok: false, error: "The projects could not be read." };
    return { ok: false, error: (error.code === "conflict" && sharedKey()) || error.message };
  }
}
