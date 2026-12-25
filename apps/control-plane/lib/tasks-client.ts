// Client side of Tasks: API calls and date helpers.
// No server imports; @dodd/tasks is used for types and its client-safe date helpers (derive).

import type { Task, TaskPatch, TaskComment, TaskSettings, LoadedSettings, LinkChoice, SettingsRemap, TaskProject, ProjectChoice, TaskStatusDef, TaskPriorityDef, TaskMove, TaskNotMoved, TaskUsage } from "@dodd/tasks";
import type { SessionAgentId } from "@/lib/session-agents";
import { answeredWith } from "@/lib/pages/words";
import { isCalendarDate } from "@dodd/tasks/derive";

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

export function getTask(id: string): Promise<Task> {
  return send<Task>(`/api/tasks/${encodeURIComponent(id)}`, { method: "GET" });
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

/** `withoutComments`: after the yes to that question, the `mtime` of its answer. */
export function addProject(p: Partial<TaskProject>, withoutComments?: number): Promise<TaskProject> {
  return send("/api/tasks/projects", { method: "POST", body: JSON.stringify({ ...p, ...(withoutComments === undefined ? {} : { dropComments: true, ifMtime: withoutComments }) }) });
}

export interface TrashList {
  tasks: { id: string; key?: string; title: string; project?: string; updated: string }[];
  notes: { id: string; title: string; deleted: string }[];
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

// ---------- dates ----------

export function localDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "today", "tomorrow", "Fri", "30 Oct", "30 Oct 2027", "2 days late".
 *  Fixed English names, not the browser's locale: the server renders this too,
 *  and a locale-formatted date differs between the two (a hydration mismatch). */
export function dueLabel(due: string | undefined, today = localDate()): string {
  if (!due) return "";
  if (due === today) return "today";
  // A hand-edited file may hold a day the calendar lacks: show it as written, never as the day it rolls over to.
  if (!isCalendarDate(due)) return `${due} (not a real date)`;
  const d = new Date(`${due}T00:00:00`);
  const t = new Date(`${today}T00:00:00`);
  const days = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (days === 1) return "tomorrow";
  if (days < 0) return days === -1 ? "1 day late" : `${-days} days late`;
  if (days < 7) return DAYS_SHORT[d.getDay()];
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${d.getFullYear() !== t.getFullYear() ? " " + d.getFullYear() : ""}`;
}