// Browser-side API client for the control-plane UI. The Library page is a
// client component that talks to the same /api/* contract the Express app
// exposed (see apps/control-plane/src/routes/*). Server-only data access stays
// in lib/scan.ts etc.; this module is the thin fetch wrapper the client uses.
//
// Mirrors public/js/api.js (postJSON) so behaviour is identical.

import { answeredWith } from "@/lib/pages/words";
import type {
  TriggerResponse,
  EnabledResponse,
  CreateResult,
  MoveMissionResult,
} from "@/lib/types";

async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || answeredWith(r.status));
  return data as T;
}

// ----- Pulse: per-job health detail + controls -----

// POST /api/jobs/[name]/trigger — run NOW. SPENDS TOKENS for runner: claude jobs;
// the caller is responsible for the confirm gate before calling this.
/** Thrown by triggerJobRun on the staging dashboard until the run is confirmed. */
export class StagingConfirmNeeded extends Error {}

export async function triggerJobRun(name: string, opts: { confirmStaging?: boolean } = {}): Promise<TriggerResponse> {
  const r = await fetch(`/api/jobs/${encodeURIComponent(name)}/trigger`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts.confirmStaging ? { confirmStaging: true } : {}),
  });
  const data = (await r.json().catch(() => null)) as { error?: string; staging?: boolean } | null;
  // Not the dashboard's own words: the connection broke, or something between here and there gave up waiting. As if nobody had answered.
  if (!data) throw new TypeError("The dashboard did not answer, so the job may be running.");
  if (r.status === 409 && data.staging) throw new StagingConfirmNeeded(data.error || "staging");
  if (!r.ok) throw new Error(data.error || answeredWith(r.status));
  return data as TriggerResponse;
}

// POST /api/jobs/[name]/enabled — set the local-scheduling override. Pass null to
// clear the override and fall back to the config default.
export function setJobEnabled(name: string, enabled: boolean | null): Promise<EnabledResponse> {
  return postJSON<EnabledResponse>(`/api/jobs/${encodeURIComponent(name)}/enabled`, { enabled });
}

// POST /api/jobs/[name]/note — why the job is set as it is (jobs.<name>.note); null clears it. `before`: the note that stood there
// when the typing began; where another one stands there by now, nothing is saved.
export function setJobNote(name: string, note: string | null, before?: string): Promise<{ job: string; note: string | null }> {
  return postJSON(`/api/jobs/${encodeURIComponent(name)}/note`, { note, before });
}

// POST /api/jobs/[name]/schedule — set (cron) or clear (null) the schedule override. `timezone` is the zone the
// cron is read in; left out, the one in effect stays.
export function setJobSchedule(name: string, cron: string | null, timezone?: string): Promise<{ job: string; cron: string | null; timezone: string; override: string | null; skippedCatchup: boolean }> {
  return postJSON(`/api/jobs/${encodeURIComponent(name)}/schedule`, { cron, ...(timezone ? { timezone } : {}) });
}

// GET/POST /api/jobs/pause — pause or resume every scheduled job.
export function setJobsPaused(paused: boolean): Promise<{ paused: boolean; skipped: string[] }> {
  return postJSON("/api/jobs/pause", { paused });
}

// ----- writes -----
export interface CapturePayload {
  kind: string;
  slug: string;
  title?: string;
  domain?: string;
}

export function createItem(payload: CapturePayload): Promise<CreateResult> {
  return postJSON<CreateResult>("/api/items/create", payload);
}

export interface ProcessPayload {
  id: string;
  toKind: string;
  toSlug?: string;
  toDomain?: string;
}

/** One note into an item of another kind. `warning`: the item is there, but the note is still in the Inbox, and why. */
export function moveInbox(payload: ProcessPayload): Promise<{ id: string; warning?: string }> {
  return postJSON("/api/items/move-inbox", payload);
}

/** One brain-dump note into one task. The same note again returns the task it became (`repeated`), creating nothing. `warning` as in moveInbox. */
export function triageInboxNote(noteId: string, task: { title: string; project?: string }): Promise<{ archivedAs: string; tasks: { id: string; key?: string; title: string }[]; repeated?: boolean; warning?: string }> {
  return postJSON("/api/inbox/triage", { noteId, tasks: [task] });
}

/** Out of the Inbox without a task. `archivedAs`: where it is then, for unarchiveInboxNote. */
export function archiveInboxNote(noteId: string, reason: string): Promise<{ archivedAs: string }> {
  return postJSON("/api/inbox/archive", { noteId, reason });
}

/** An archived note back into the Inbox. `restored`: its address there. */
export function unarchiveInboxNote(id: string): Promise<{ restored: string }> {
  return postJSON("/api/inbox/restore", { id });
}

// Report read/unread. Logical ids carry the "ops-runs/" prefix; the reports API
// is OPS_RUNS_DIR-relative, so the caller strips it (parity with reader.js).
export function markReportRead(id: string, reviewed: boolean): Promise<{ ok: true }> {
  return postJSON<{ ok: true }>("/api/reports/read", {
    id: id.replace(/^ops-runs\//, ""),
    reviewed,
  });
}

/** Change a mission's status. */
export function moveMission(slug: string, fromStatus: string | null, toStatus: string): Promise<MoveMissionResult> {
  return postJSON<MoveMissionResult>("/api/missions/move", { slug, fromStatus, toStatus });
}

// ----- brain dump notes (Library inbox editor) -----
export interface InboxNoteDoc {
  id: string;
  name: string;
  title: string;
  fields: Record<string, unknown>;
  body: string;
  mtime: number;
}

export interface InboxNoteSave {
  id: string;
  ifMtime?: number;
  name?: string;
  title?: string;
  body?: string;
  fields?: Record<string, string | null>;
}

export async function getInboxNote(id: string): Promise<InboxNoteDoc> {
  const r = await fetch(`/api/inbox/note?id=${encodeURIComponent(id)}`);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || answeredWith(r.status));
  return data as InboxNoteDoc;
}

/** `notRelinked`: the note is saved, but in these documents a link to it could not be changed. */
export async function saveInboxNote(save: InboxNoteSave): Promise<InboxNoteDoc & { notRelinked?: string[] }> {
  const r = await fetch("/api/inbox/note", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(save) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || answeredWith(r.status));
  return data as InboxNoteDoc & { notRelinked?: string[] };
}

