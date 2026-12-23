// Browser-side API client for the control-plane UI. The Library page is a
// client component that talks to the same /api/* contract the Express app
// exposed (see apps/control-plane/src/routes/*). Server-only data access stays
// in lib/scan.ts etc.; this module is the thin fetch wrapper the client uses.
//
// Mirrors public/js/api.js (fetchJSON / postJSON) so behaviour is identical.

import type {
  ItemsResponse,
  SearchResponse,
  View,
  TagCount,
  JobSummary,
  JobDetailResponse,
  TriggerResponse,
  EnabledResponse,
  RenderResponse,
  CreateResult,
  MoveMissionResult,
  ReportsResponse,
  InboundResponse,
  PulseResponse,
  SessionListRow,
  SessionDetail,
} from "@/lib/types";

async function fetchJSON<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
  return data as T;
}

// ----- reads -----
export interface ItemsQuery {
  view?: string;
  job?: string;
  tag?: string;
  status?: string;
  kind?: string;
  q?: string;
}

export function getItems(query: ItemsQuery = {}): Promise<ItemsResponse> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v) params.set(k, String(v));
  }
  const qs = params.toString();
  return fetchJSON<ItemsResponse>(`/api/items${qs ? `?${qs}` : ""}`);
}

export function searchItems(q: string, limit = 50): Promise<SearchResponse> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  return fetchJSON<SearchResponse>(`/api/search?${params}`);
}

export function renderItem(id: string): Promise<RenderResponse> {
  return fetchJSON<RenderResponse>(`/api/items/render?id=${encodeURIComponent(id)}`);
}

export function getViews(): Promise<View[]> {
  return fetchJSON<View[]>("/api/views");
}

export function getTags(): Promise<TagCount[]> {
  return fetchJSON<TagCount[]>("/api/tags");
}

export function getWorkspaceConfigStatus(): Promise<{ path: string; error: string | null }> {
  return fetchJSON("/api/workspace-config");
}

export function getJobs(): Promise<JobSummary[]> {
  return fetchJSON<JobSummary[]>("/api/jobs");
}

// ----- Phase-4b page reads (Overview / Inbound / Sessions) -----

export interface ReportsQuery {
  filter?: "unread" | "read";
  job?: string;
  q?: string;
}

export function getReports(query: ReportsQuery = {}): Promise<ReportsResponse> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v) params.set(k, String(v));
  }
  const qs = params.toString();
  return fetchJSON<ReportsResponse>(`/api/reports${qs ? `?${qs}` : ""}`);
}

// Unified inbound feed (GitHub live + Jira/Slack/Cal cache-backed).
export function getInbound(): Promise<InboundResponse> {
  return fetchJSON<InboundResponse>("/api/inbound");
}

// Aggregate health/usage metrics (scheduler timeline, Claude usage, self stats).
export function getPulse(): Promise<PulseResponse> {
  return fetchJSON<PulseResponse>("/api/pulse");
}

// Sessions list: an agent's transcripts (Claude Code's by default; scripts/<agent>-sessions.cjs). Optional filter/project/since/limit.
export interface SessionsQuery {
  agent?: string;
  filter?: string;
  project?: string;
  since?: string;
  limit?: number;
  all?: boolean;
}

export function getSessions(query: SessionsQuery = {}): Promise<SessionListRow[]> {
  const params = new URLSearchParams();
  if (query.agent && query.agent !== "claude") params.set("agent", query.agent);
  if (query.filter) params.set("filter", query.filter);
  if (query.project) params.set("project", query.project);
  if (query.since) params.set("since", query.since);
  if (query.limit) params.set("limit", String(query.limit));
  if (query.all) params.set("all", "1");
  const qs = params.toString();
  return fetchJSON<SessionListRow[]>(`/api/sessions${qs ? `?${qs}` : ""}`);
}

// Deep session detail (tokens, cost, topics, user messages). Never cached.
export function getSessionDetail(id: string, agent = "claude"): Promise<SessionDetail> {
  const a = agent !== "claude" ? `&agent=${encodeURIComponent(agent)}` : "";
  return fetchJSON<SessionDetail>(`/api/sessions?detail=${encodeURIComponent(id)}${a}`);
}

// ----- Pulse: per-job health detail + controls -----

// GET /api/jobs/[name]?tail=N&run=<id> — config + state + the last 20 runs (+ the log tail of the latest run, or of run <id>, which can be older).
export async function getJobDetail(name: string, tail = 0, run?: number | string): Promise<JobDetailResponse> {
  const q = new URLSearchParams();
  if (tail > 0) q.set("tail", String(tail));
  if (tail > 0 && run != null) q.set("run", String(run));
  const qs = q.size ? `?${q}` : "";
  const r = await fetch(`/api/jobs/${encodeURIComponent(name)}${qs}`);
  if (r.ok) return (await r.json().catch(() => { throw new Error("The dashboard's answer can't be read."); })) as JobDetailResponse;
  // The route says what is missing, for example a run that is gone.
  const said = (await r.json().catch(() => ({}))) as { error?: string };
  throw Object.assign(new Error(said.error || `The dashboard answered with HTTP ${r.status}.`), { missing: r.status === 404 });
}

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
  const data = (await r.json().catch(() => ({}))) as { error?: string; staging?: boolean };
  if (r.status === 409 && data.staging) throw new StagingConfirmNeeded(data.error || "staging");
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data as TriggerResponse;
}

// POST /api/jobs/[name]/enabled — set the local-scheduling override. Pass null to
// clear the override and fall back to the config default.
export function setJobEnabled(name: string, enabled: boolean | null): Promise<EnabledResponse> {
  return postJSON<EnabledResponse>(`/api/jobs/${encodeURIComponent(name)}/enabled`, { enabled });
}

// POST /api/jobs/[name]/note — why the job is set as it is (jobs.<name>.note); null clears it.
export function setJobNote(name: string, note: string | null): Promise<{ job: string; note: string | null }> {
  return postJSON(`/api/jobs/${encodeURIComponent(name)}/note`, { note });
}

// POST /api/jobs/[name]/schedule — set (cron) or clear (null) the schedule override. `timezone` is the zone the
// cron is read in; left out, the one in effect stays.
export function setJobSchedule(name: string, cron: string | null, timezone?: string): Promise<{ job: string; cron: string | null; timezone: string; override: string | null; skippedCatchup: boolean }> {
  return postJSON(`/api/jobs/${encodeURIComponent(name)}/schedule`, { cron, ...(timezone ? { timezone } : {}) });
}

// GET/POST /api/jobs/pause — pause or resume every scheduled job.
export interface SchedulerLeaseState {
  state: string;
  reason: string | null;
  message: string | null;
  ownerPid: number | null;
  nextRetryAt: string | null;
}
export function getJobsPaused(): Promise<{ paused: boolean; schedulerRunning?: boolean; scheduler?: SchedulerLeaseState | null }> {
  return fetchJSON<{ paused: boolean; schedulerRunning?: boolean; scheduler?: SchedulerLeaseState | null }>("/api/jobs/pause");
}

export function setJobsPaused(paused: boolean): Promise<{ paused: boolean; skipped: string[] }> {
  return postJSON("/api/jobs/pause", { paused });
}

// View counts: the vanilla UI fans out one /api/items?view=<id> per view to read
// counts. Preserved here so the sidebar badges match exactly.
export async function getViewCount(viewId: string): Promise<{ id: string; total: number; unread: number }> {
  try {
    const r = await getItems({ view: viewId });
    return { id: viewId, total: r.counts.total, unread: r.counts.unread };
  } catch {
    return { id: viewId, total: 0, unread: 0 };
  }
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

export function bulkRead(upToDate: string, job?: string): Promise<{ marked: number }> {
  return postJSON<{ marked: number }>("/api/bulk-read", { upToDate, job: job || undefined });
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
  if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
  return data as InboxNoteDoc;
}

/** `notRelinked`: the note is saved, but in these documents a link to it could not be changed. */
export async function saveInboxNote(save: InboxNoteSave): Promise<InboxNoteDoc & { notRelinked?: string[] }> {
  const r = await fetch("/api/inbox/note", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(save) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
  return data as InboxNoteDoc & { notRelinked?: string[] };
}

/** Add "- [[to|title]]" under "## Related" in the document `from`. */
export function addLinkFrom(from: string, to: string): Promise<{ added: boolean; line: string }> {
  return postJSON(`/api/items/link`, { from, to });
}
