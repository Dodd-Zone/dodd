// Client side of Tasks: API calls and date helpers.
// No server imports; @dodd/tasks is used for types and its client-safe date helpers (derive).

import type { Task, TaskPatch, TaskComment, TaskSettings, LoadedSettings, LinkChoice, SettingsRemap, TaskProject, ProjectChoice, TaskStatusDef, TaskPriorityDef, TaskNotMoved } from "@dodd/tasks";
import type { SessionAgentId } from "@/lib/session-agents";
import { isCalendarDate } from "@dodd/tasks/derive";

export type { Task, TaskPatch, TaskComment, TaskSettings, LoadedSettings, LinkChoice, SettingsRemap, TaskProject, ProjectChoice, TaskStatusDef, TaskPriorityDef };

export interface ApiIssue {
  field: string;
  message: string;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly issues: ApiIssue[] = [], public readonly current?: Task) {
    super(message);
  }
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `HTTP ${res.status}`, res.status, data.issues ?? [], data.current);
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
  where?: string;
  cwd?: string;
  cwdExists?: boolean;
}

/** Each session listed on the task that has a transcript on this machine; the others are missing. */
export function getTaskSessions(id: string): Promise<{ sessions: Record<string, TaskSessionInfo> }> {
  return send(`/api/tasks/${encodeURIComponent(id)}/sessions`, { method: "GET" });
}

/** `ifUpdated` goes out whenever the caller has one: a hand-written task without `updated` reads as "", which is a revision too. */
export function patchTask(id: string, patch: TaskPatch, ifUpdated?: string): Promise<Task> {
  return send<Task>(`/api/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ...patch, ...(ifUpdated !== undefined ? { ifUpdated } : {}) }) });
}

/** Move a task to the trash (restore from Tasks, Settings). */
export function deleteTask(id: string): Promise<{ deleted: string }> {
  return send(`/api/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** `readAt`: when the settings stood so, by the clock of the dashboard. */
export function getTaskSettings(): Promise<{ settings: LoadedSettings; links: LinkChoice[]; readAt: string }> {
  return send("/api/tasks/settings", { method: "GET" });
}

export function saveTaskSettings(settings: TaskSettings, ifMtime: number, remap: SettingsRemap = {}, ifIdentity?: string): Promise<{ settings: LoadedSettings; moved: number; notMoved: TaskNotMoved[]; readAt: string }> {
  return send("/api/tasks/settings", { method: "PUT", body: JSON.stringify({ settings, ifMtime, ifIdentity, remap }) });
}

export function addProject(p: Partial<TaskProject>): Promise<TaskProject> {
  return send("/api/tasks/projects", { method: "POST", body: JSON.stringify(p) });
}

export interface TrashList {
  tasks: { id: string; key?: string; title: string; project?: string; updated: string }[];
  notes: { id: string; title: string; deleted: string }[];
}

export function listTrash(): Promise<TrashList> {
  return send("/api/tasks/trash", { method: "GET" });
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

export function listTaskComments(id: string): Promise<{ comments: TaskComment[] }> {
  return send(`/api/tasks/${encodeURIComponent(id)}/comments`, { method: "GET" });
}

/** From the dashboard, so the comment is yours ("me"). */
export function addTaskComment(id: string, text: string): Promise<TaskComment> {
  return send(`/api/tasks/${encodeURIComponent(id)}/comments`, { method: "POST", body: JSON.stringify({ text }) });
}

export function listOpenTasks(): Promise<{ tasks: Task[] }> {
  return send("/api/tasks?open=1", { method: "GET" });
}

export interface SessionTrackingReply {
  tasks: { id: string; title: string; detail: string }[];
  missions: { id: string; title: string; detail: string; path?: string }[];
  dismissed: boolean;
  task?: Task;
}

export type TrackAction =
  | { action: "link"; taskId: string }
  | { action: "create"; title: string; owner?: "me" | "ai"; project?: string }
  | { action: "dismiss"; reason?: string }
  | { action: "undismiss" };

/** Account for a Claude session: link it to a task, make a task of it, or dismiss it. */
export function trackSession(sessionId: string, body: TrackAction): Promise<SessionTrackingReply> {
  return send(`/api/sessions/${encodeURIComponent(sessionId)}/track`, { method: "POST", body: JSON.stringify(body) });
}

export function captureToInbox(text: string, source?: string, project?: string): Promise<{ id: string; title: string }> {
  return send("/api/inbox", { method: "POST", body: JSON.stringify({ text, source, project }) });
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

/** The command that hands an AI-covered task to an agent you start yourself. */
export function launchCommand(t: Pick<Task, "id" | "title">): string {
  return `claude "Work on Dodd task ${t.id} (${t.title.replace(/"/g, "'")}). Read it with the Dodd task_get tool or content/tasks/${t.id}-*.md, follow its Brief, and update its status and notes when done."`;
}
