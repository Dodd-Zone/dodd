// Client side of Tasks: API calls. No server imports; @dodd/tasks is used for types only.

import type { Task, TaskPatch, TaskComment, TaskSettings, LoadedSettings, LinkChoice, SettingsRemap, TaskProject, ProjectChoice, TaskStatusDef, TaskPriorityDef, TaskMove, TaskNotMoved, TaskUsage } from "@dodd/tasks";
import type { SessionAgentId } from "@/lib/session-agents";
import { answeredWith } from "@/lib/pages/words";

export type { TaskMove, TaskNotMoved, Task, TaskPatch, TaskComment, TaskSettings, LoadedSettings, LinkChoice, SettingsRemap, TaskProject, ProjectChoice, TaskStatusDef, TaskPriorityDef };

export interface ApiIssue {
  field: string;
  message: string;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly issues: ApiIssue[] = [], public readonly current?: Task, public readonly code?: string, public readonly mtime?: number) {
    super(message);
  }
  /** The answer had no words of its own: a server in between, or a route that broke. */
  get wordless(): boolean {
    return this.message === answeredWith(this.status);
  }
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? answeredWith(res.status), res.status, data.issues ?? [], data.current, data.code, data.mtime);
  return data as T;
}

/** `step`: the roadmap step it is made for. `stepError`: the task is there, but the step could not be linked. */
export function createTask(fields: Record<string, unknown>): Promise<Task & { stepError?: string }> {
  return send("/api/tasks", { method: "POST", body: JSON.stringify(fields) });
}

/** A session of a task: its title and where it ran, and for its resume command the agent and the folder to `cd` to (as on the Sessions page). */
export interface TaskSessionInfo {
  agent: SessionAgentId;
  title?: string;
  /** Missing where its log can't be read: then whether it has a title is not known either. */
  where?: string;
  cwd?: string;
  cwdExists?: boolean;
}

/** Each session listed on the task that has a transcript on this machine; the others are missing. */
export function getTaskSessions(id: string): Promise<{ sessions: Record<string, TaskSessionInfo> }> {
  return send(`/api/tasks/${encodeURIComponent(id)}/sessions`, { method: "GET" });
}

/** `ifUpdated` goes out whenever the caller has one: a hand-written task without `updated` reads as "", which is a revision too.
 *  `ifValues`: what stood in the fields that change. An edit by hand leaves `updated` as it was. */
export function patchTask(id: string, patch: TaskPatch, ifUpdated?: string, ifValues?: Partial<Record<keyof TaskPatch, unknown>>): Promise<Task> {
  return send<Task>(`/api/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ...patch, ...(ifUpdated !== undefined ? { ifUpdated } : {}), ...(ifValues ? { ifValues } : {}) }) });
}

/** Move a task to the trash (restore from Tasks, Settings). */
export function deleteTask(id: string): Promise<{ deleted: string }> {
  return send(`/api/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** `readAt`: when the settings stood so, by the clock of the dashboard. */
export function getTaskSettings(): Promise<{ settings: LoadedSettings; links: LinkChoice[]; readAt: string }> {
  return send("/api/tasks/settings", { method: "GET" });
}

export function getTaskUsage(): Promise<TaskUsage> {
  return send("/api/tasks/usage", { method: "GET" });
}

/** Pages save through components/tasks/settings/save-settings.ts, which asks before comments are lost. */
export function saveTaskSettings(settings: TaskSettings, ifMtime: number, remap: SettingsRemap = {}, ifIdentity?: string, dropComments?: boolean): Promise<{ settings: LoadedSettings; moved: number; movedBy: TaskMove[]; notMoved: TaskNotMoved[]; unlisted?: string; readAt: string }> {
  return send("/api/tasks/settings", { method: "PUT", body: JSON.stringify({ settings, ifMtime, ifIdentity, remap, dropComments }) });
}

/** `withoutComments`: after the yes to that question, the `mtime` of its answer. `anyway`: after the yes to a folder that is not there. */
export function addProject(p: Partial<TaskProject>, withoutComments?: number, anyway = false): Promise<TaskProject> {
  return send("/api/tasks/projects", { method: "POST", body: JSON.stringify({ ...p, ...(anyway ? {} : { checkDir: true }), ...(withoutComments === undefined ? {} : { dropComments: true, ifMtime: withoutComments }) }) });
}

export function restoreFromTrash(kind: "task" | "note", id: string): Promise<{ restored: string }> {
  return send("/api/tasks/trash", { method: "POST", body: JSON.stringify({ kind, id }) });
}

export interface FsEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
}

export interface FsListing {
  places: { label: string; path: string }[];
  path: string;
  parent: string | null;
  entries: FsEntry[];
  truncated: boolean;
}

/** One folder's entries for the path picker (without a path: the first place). */
export function listFolder(path?: string): Promise<FsListing> {
  return send("/api/fs", { method: "POST", body: JSON.stringify({ op: "list", path }) });
}

/** Whether each path is a folder, a file, or missing now. */
export function statPaths(paths: string[]): Promise<{ kinds: Record<string, "dir" | "file" | "missing" | "outside"> }> {
  return send("/api/fs", { method: "POST", body: JSON.stringify({ op: "stat", paths }) });
}

/** Move a brain-dump note to the trash. */
export function deleteInboxNote(id: string): Promise<{ trashedAs: string }> {
  return send(`/api/inbox/note?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** From the dashboard, so the comment is yours ("me"). */
export function addTaskComment(id: string, text: string): Promise<TaskComment> {
  return send(`/api/tasks/${encodeURIComponent(id)}/comments`, { method: "POST", body: JSON.stringify({ text }) });
}

export function captureToInbox(text: string, source: string, signal: AbortSignal): Promise<{ id: string; title: string }> {
  return send("/api/inbox", { method: "POST", body: JSON.stringify({ text, source }), signal });
}
