import "server-only";

// Server side of /projects and /projects/[key]: reads the project manifests, the task store, the
// mission items, the open questions and the shared counter of what waits, and builds the model
// (lib/projects-model.ts). No content file is written: opening a project page changes none. The counter
// keeps the caches it keeps for every page (lib/data/counts.ts).

import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import { loadTaskSettings, projectResolver, readDecisions, type ProjectKeyOf, type Task, type UnreadDecision } from "@dodd/tasks";
import type { Counts } from "@dodd/tasks/counts";
import { readProjectDocuments, ProjectRegistryError, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { WORKSPACE_ROOT, CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { loadCounts } from "@/lib/data/counts";
import { missionRecorded } from "@/lib/data/missions";
import { taskStore, workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { displayTitle } from "@/lib/format/display";
import { lastActivityOf, loggedAt, tasksByMission } from "@/lib/mission-activity";
import { whyUnread } from "@/lib/pages/unread";
import { firstNames } from "@/lib/pages/words";
import { buildProjects, type ProjectCard } from "@/lib/projects-model";
import { classifyItem, readItems, type ItemScan } from "@/lib/scan";
import { missionHomes } from "@/lib/ties";

/**
 * `unread`: why a part is missing from the model. Its numbers are then too low, so a page must not show them as they are.
 * `questions`: no question could be read; `questionFiles`: these couldn't. `items`: no mission or session could be listed;
 * `activity`: some couldn't be read, `lost`: these, each with its mission, or with null when whose it is can't be said. `waiting`: why a number of what waits is not known.
 */
export type ProjectsRead =
  | { ok: true; model: ReturnType<typeof buildProjects>; records: ManifestRecord[]; unread: { questions?: string; questionFiles?: UnreadDecision[]; items?: string; activity?: string; lost?: { mission: string | null; reason: string }[]; waiting?: string[]; settings?: string } }
  | { ok: false; error: string };

/** One read of the shared counter for a request; null: it failed as a whole. */
const counter = cache(() => loadCounts().catch(() => null));

/** The stores whose items belong to projects: with one of them read in part, none found is not none. */
const OF_PROJECTS = new Set(["waiting", "update", "activation", "roadmap", "project"]);

/** The project that asked a question which was skipped; null: none did; undefined: any may have, the file or the task can't say. */
function askedIn({ asker }: UnreadDecision, tasks: Task[], projectOf: ProjectKeyOf): string | null | undefined {
  if (!asker) return undefined;
  if (asker.asked_by.kind !== "task") return null;
  const ref = asker.task_id !== undefined ? asker.task_id : asker.asked_by.ref.trim().toUpperCase();
  if (ref === null) return null;
  const task = tasks.find((t) => t.id === ref || t.key === ref);
  return !task || task.broken ? undefined : (projectOf(task.project) ?? null);
}

/**
 * What waits in each project: the number of the shared counter (GET /api/counts), which the project's page shows too.
 * It is null, not 0, where what can't be read could hold something: the counter, the tasks, the folder of the questions,
 * another store of a project's items, or a question this project could have asked. What belongs to no project that is
 * there (`elsewhere`) says nothing about one.
 */
function waitingIn(counted: Counts | null, shut: string | null | undefined, asked: (string | null | undefined)[]) {
  const unread = counted?.unread.filter((u) => OF_PROJECTS.has(u.source) && !u.elsewhere) ?? [];
  const failed = !counted || counted.total.waiting.now === null ? "What waits for you can't be read." : shut;
  const rows = new Map(counted?.projects.map((p) => [p.key, p.waiting]));
  return {
    why: failed ? [failed] : [...new Set(unread.map((u) => u.reason))],
    of: (key: string): Pick<ProjectCard, "questions" | "atLeast"> => {
      if (failed) return { questions: null };
      const found = rows.get(key)?.now ?? 0;
      // The row's own `partial` also counts a question of another project.
      const short = unread.length > 0 || asked.some((p) => p === undefined || p === key);
      return { questions: found || !short ? found : null, ...(short ? { atLeast: true } : {}) };
    },
  };
}

/** What of the missions and their sessions the scan could not read. Another file of a mission's folder says nothing about them. */
function ofMissions({ id, header }: { id: string; header?: boolean }): boolean {
  if (!id.endsWith(".md")) return /^missions(\/[^/]+(\/sessions(\/[^/]+)?)?)?$/.test(id);
  if (!id.startsWith("missions/")) return false;
  const kind = classifyItem(id)?.kind;
  // A session's header holds nothing that is counted here.
  return kind === "mission" || (kind === "session" && !header);
}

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

/** `counted`: the shared counter's answer, where the page has asked it already. */
export const loadProjects = cache(async (counted?: Counts): Promise<ProjectsRead> => {
  try {
    const invalid: InvalidProjectManifest[] = [];
    const { canonical } = readProjectDocuments(WORKSPACE_ROOT, (issue) => invalid.push(issue));
    // A project file that is not valid also decides which labels still count as a project, as in Tasks: the settings then read the files themselves.
    const settings = loadTaskSettings(CONTENT_ROOT, invalid.length ? undefined : canonical);
    const unread: Extract<ProjectsRead, { ok: true }>["unread"] = settings.error && settings.error !== settings.identityError ? { settings: settings.error } : {};
    const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));
    const tasks = taskStore().list();
    // Not the whole Library: the Overview asks for this, too, and each change of a task would read all of it again.
    const { items, problems } = ((): ItemScan => {
      try {
        return readItems("missions");
      } catch (err) {
        unread.items = reason(err);
        return { items: [], problems: [] };
      }
    })();
    const lost = problems.filter(ofMissions);
    if (lost.length) {
      // The mission's own file says whose it is.
      const shut = (slug: string) => lost.some((p) => p.id === `missions/${slug}` || p.id === `missions/${slug}/README.md`);
      unread.lost = lost.map((p) => {
        const slug = p.id.split("/")[1];
        return { mission: slug && !shut(slug) ? slug : null, reason: `content/${p.id}: ${p.reason}` };
      });
      unread.activity = firstNames(unread.lost.map((l) => l.reason));
    }
    let skipped: UnreadDecision[] = [];
    const questions = (() => {
      try {
        const found = readDecisions(STATE_ROOT, { open: true });
        skipped = found.unread;
        return found.decisions;
      } catch (err) { unread.questions = reason(err); return []; }
    })();
    if (skipped.length) unread.questionFiles = skipped;
    const projectOf = projectResolver(settings);
    // Without the folder of the questions no number is right: the project's page says so for every project.
    const shut = whyUnread("tasks");
    const waiting = waitingIn(counted ?? (await counter()), unread.questions ? "The questions can't be read." : shut, skipped.map((u) => askedIn(u, tasks, projectOf)));
    if (waiting.why.length) unread.waiting = waiting.why;
    const timeZone = workspaceTimeZone();
    const sessions = items.flatMap((i) => {
      const [, mission, folder] = (i.kind === "session" && /^missions\/([^/]+)\/sessions\/([^/]+)\/summary\.md$/.exec(i.id)) || [];
      return mission && folder ? [{ id: i.id, title: displayTitle(i).replace(/^Session:\s*/i, ""), mission, mtime: loggedAt(folder, i.mtime, timeZone) }] : [];
    });
    const missions = items.filter((i) => i.kind === "mission").map((i) => {
      const slug = (i as { slug?: string }).slug ?? i.id.split("/").slice(-2, -1)[0] ?? i.id;
      return {
        id: i.id, slug, title: displayTitle(i).replace(/^Mission:\s*/i, ""), status: i.status, project: (i as { project?: string }).project,
        mtime: missionRecorded(slug, i.mtime),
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
        projectOf,
        waiting: waiting.of,
        tasksShut: Boolean(shut),
        lostIn: unread.items ? [null] : unread.lost?.map((l) => l.mission),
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
});
