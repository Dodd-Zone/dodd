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

export type ProjectsRead = { ok: true; model: ReturnType<typeof buildProjects>; records: ManifestRecord[] } | { ok: false; error: string };

export async function loadProjects(): Promise<ProjectsRead> {
  try {
    const invalid: InvalidProjectManifest[] = [];
    const { canonical } = readProjectDocuments(WORKSPACE_ROOT, (issue) => invalid.push(issue));
    const settings = loadTaskSettings(CONTENT_ROOT, canonical);
    const tasks = taskStore().list();
    const items = await getItems().catch(() => []);
    const questions = (() => {
      try { return listDecisions(STATE_ROOT, { open: true }); } catch { return []; }
    })();
    return {
      ok: true,
      records: canonical,
      model: buildProjects({
        manifests: canonical,
        invalid,
        settingsProjects: settings.projects,
        tasks,
        projectOf: projectResolver(settings),
        statusLabels: Object.fromEntries(settings.statuses.map((s) => [s.id, s.label])),
        missions: items
          .filter((i) => i.kind === "mission" || i.kind === "initiative")
          .map((i) => ({
            id: i.id,
            slug: (i as { slug?: string }).slug ?? i.id.split("/").slice(-2, -1)[0] ?? i.id,
            title: displayTitle(i).replace(/^(Mission|Initiative):\s*/i, ""),
            status: i.status,
            project: (i as { project?: string }).project,
            mtime: i.mtime,
          })),
        sessions: items.flatMap((i) => {
          const home = i.kind === "session" ? /^(?:missions|meta\/initiatives)\/([^/]+)\/sessions\//.exec(i.id)?.[1] : undefined;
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
