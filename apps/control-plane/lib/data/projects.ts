import "server-only";

// Server side of /projects and /projects/[key]: reads the project manifests, the task store, the
// mission items and the open questions, and builds the model (lib/projects-model.ts). Nothing is
// written: opening a project page changes no file.

import { listDecisions, loadTaskSettings, projectResolver } from "@dodd/tasks";
import { readProjectDocuments, ProjectRegistryError, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { WORKSPACE_ROOT, CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { getItems } from "@/lib/data/server";
import { taskStore, workspaceToday } from "@/lib/data/tasks";
import { displayTitle } from "@/lib/format/display";
import { buildProjects } from "@/lib/projects-model";

/** `unread`: why a part is missing from the model. Its numbers are then too low, so a page must not show them as they are. */
export type ProjectsRead = { ok: true; model: ReturnType<typeof buildProjects>; records: ManifestRecord[]; unread: { questions?: string; items?: string; settings?: string } } | { ok: false; error: string };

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
        missions: items
          .filter((i) => i.kind === "mission")
          .map((i) => ({
            id: i.id,
            slug: (i as { slug?: string }).slug ?? i.id.split("/").slice(-2, -1)[0] ?? i.id,
            title: displayTitle(i).replace(/^Mission:\s*/i, ""),
            status: i.status,
            project: (i as { project?: string }).project,
            mtime: i.mtime,
          })),
        sessions: items.flatMap((i) => {
          const home = i.kind === "session" ? /^missions\/([^/]+)\/sessions\//.exec(i.id)?.[1] : undefined;
          return home ? [{ id: i.id, title: displayTitle(i).replace(/^Session:\s*/i, ""), mission: home, mtime: i.mtime }] : [];
        }),
        questions: questions.map((q) => ({ id: q.id, question: q.question, taskId: q.task_id })),
        today: workspaceToday(),
      }),
    };
  } catch (error) {
    return { ok: false, error: error instanceof ProjectRegistryError ? error.message : "The projects could not be read." };
  }
}
