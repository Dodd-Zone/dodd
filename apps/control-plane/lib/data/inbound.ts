import "server-only";

// The inbound feed builder.
//
// Extracted verbatim from app/api/inbound/route.ts so that server
// components can build the feed by CALLING it instead of issuing an HTTP
// request to our own process. That indirection was not free: Overview
// alone fetched /api/inbound three times per page load (twice from
// OverviewView, once from Shell.useShellSignals), each fetch with its own
// independent failure state — which is why the header strip could render
// em dashes for counts the page body rendered as real numbers one line
// below. One call, one result, one truth.
//
// The route at app/api/inbound/route.ts is now a thin wrapper over this,
// kept for the client surfaces that still fetch it.
//
// KNOWN DATA DEFECTS, tracked in issue #6 — do not "fix" them silently
// while refactoring; they need deliberate decisions:
//   - `all` deliberately EXCLUDES sources declared `feed: false`, so the All
//     tab can be smaller than a source's own tab. Defensible, but nothing in
//     the UI says so.
//   - Recurring calendar events arrive as one row per occurrence and are
//     never collapsed.

import fs from "node:fs";
import path from "node:path";

import { CACHE_ROOT, ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { inboundDecision, inboundItemId } from "@dodd/core-lib/inbound-contract";
import { withoutContent } from "@/lib/format/invalid-file";
import { makeLogger } from "@/lib/logger";
import { closed, contributions } from "@/lib/data/contributions";
import { codeOf, messageOf } from "@/lib/data/read-error";
import { bare, withoutFolders } from "@/lib/data/version-sources";
import { getJobsService, jobsWithState } from "@/lib/jobs";
import { isArchived, isReturned, readArchive, type ArchiveStore } from "@/lib/data/inbound-archive";
import { discoverJobDefinitions, effectiveEnabled, loadWorkspaceConfig, type JobDefinition, type JobWithState, type LoadedWorkspaceConfig } from "@dodd/jobs";
import { schedulerKnownOff } from "@/lib/scheduler-state";
import type { InboundSource } from "@/lib/inbound-registry";
import type { SourceTab } from "@/components/inbound/sources";
import { nameIn } from "@/lib/pages/source-rows";
import { timed } from "@/lib/perf";
import { inboundDecisionItems, type InboundDecision } from "@/lib/review-index";
import { inboundTasks } from "@/lib/data/inbound-tasks";
import type { InboundTask } from "@/lib/inbound-task";

const log = makeLogger("inbound");

// ============ Types ============

// A unified row in the inbound feed.
export interface InboundRow {
  source: string;
  srcLabel: string;
  type: string;
  key: string;
  title?: string;
  url?: string;
  age_iso?: string;
  age?: string;
  prio?: unknown;
  status?: unknown;
  meta?: Record<string, unknown>;
  raw?: unknown;
  /** Archived (done) and unchanged since: hidden from the tables and every count. */
  archived?: boolean;
  /** Was archived, then showed new activity in the last few days (so it is back in the table). */
  returned?: boolean;
  /** The host-set identity, "<source id>:<key>" (the archive key). Absent when the key is not a valid one. */
  id?: string;
  /** The provider marked this row as an explicit request for the owner's decision (docs/modules-and-packs.md, "Inbound identity and actions"). */
  decision?: { kind: string; label: string | null };
  /** The task made from this item ("Promote to task"), on every row of the Inbound read; null when there is none. */
  task?: InboundTask | null;
}

// The job that writes a cached source, as the scheduler sees it now. Lets a
// page say "the job behind this is off" instead of showing old rows as current.
export interface SourceProducer {
  job: string;
  /** False when the job is switched off in dodd.config.yaml (or unknown). */
  enabled: boolean;
  /** "jobs" when this scheduler fires it; another value when something else does. */
  managedBy: string | null;
  lastSuccessAt: string | null;
  /** When its last run ended (or started, if still running), whatever the outcome. */
  lastRunAt: string | null;
  /** True when no job definition with this name is loaded. */
  missing?: boolean;
  schedulerOff?: boolean;
}

// The per-source result envelope returned to the client.
export interface SourceResult {
  table?: import("@dodd/core-lib/dashboard-table").DashboardTable;
  rows: InboundRow[];
  cached: boolean;
  fetchedAt?: string;
  /** Where fetchedAt came from: the cache's own field, its free-text note, or the file's mtime (least reliable). */
  fetchedFrom?: "field" | "note" | "mtime";
  stale?: boolean;
  ageMs?: number;
  error?: string;
  /** The provider's own message behind `error` (a tool's output): shown folded under it, as text. */
  detail?: string;
  hint?: string;
  /** Its cache was never written. */
  unfetched?: true;
  /** Its cache, or a folder the cache is in, may not be opened. */
  shut?: true;
  summary?: unknown;
  producer?: SourceProducer;
  /** Rows hidden because they are archived (see lib/data/inbound-archive.ts). */
  archivedCount?: number;
  /** Calendar only: events already over, left out of the rows. */
  pastCount?: number;
  /** The fetcher's own report from <cache>.status.json: off (no credential),
   *  failed (kept the old cache) or ok. Absent for caches without one. */
  fetchStatus?: FetchStatus;
}

export interface FetchStatus {
  state: "ok" | "off" | "failed";
  at: string;
  reason?: string;
  missing?: string[];
}

// ============ Reader: rows-file (a cache file that already holds rows) ============

function cachePath(src: InboundSource): string {
  return path.join(CACHE_ROOT, src.cache ?? "");
}

function noCache(src: InboundSource, fp: string): SourceResult {
  // Windows and Linux say "not there" of a file in a folder that is closed to us.
  if (closed(fp)) return { rows: [], cached: false, shut: true, error: "The cache file, or a folder it is in, can't be opened." };
  const run = src.producer ? ` Run the ${src.producer} job (System, Jobs, Run now).` : "";
  return {
    rows: [],
    cached: false,
    unfetched: true,
    hint: `No cache at ${path.relative(WORKSPACE_ROOT, fp).replace(/\\/g, "/")}.${run}`,
  };
}

/** When a cache's data was fetched. The file's mtime is the last resort: it
 *  moves whenever anything touches the file (a copy, a restore, a rewrite of
 *  old rows), and the inbound caches carried a 09-19 mtime for data fetched
 *  on 09-05. Prefer the cache's own `fetchedAt`, then an ISO time inside its
 *  free-text `note` in legacy caches. */
function fetchedTime(data: unknown, stat: fs.Stats): { at: string; from: "field" | "note" | "mtime" } {
  const d = (data && typeof data === "object" ? data : {}) as { fetchedAt?: unknown; note?: unknown };
  if (typeof d.fetchedAt === "string" && Number.isFinite(Date.parse(d.fetchedAt))) {
    return { at: new Date(d.fetchedAt).toISOString(), from: "field" };
  }
  const m = typeof d.note === "string" ? d.note.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/) : null;
  if (m && Number.isFinite(Date.parse(m[0]))) return { at: new Date(m[0]).toISOString(), from: "note" };
  return { at: stat.mtime.toISOString(), from: "mtime" };
}

function freshness(src: InboundSource, data: unknown, stat: fs.Stats) {
  const t = fetchedTime(data, stat);
  const ageMs = Date.now() - Date.parse(t.at);
  return { fetchedAt: t.at, fetchedFrom: t.from, ageMs, stale: ageMs > src.staleAfterHours * 3600 * 1000 };
}

function readRowsFile(src: InboundSource): SourceResult {
  const source = src.id;
  const fp = cachePath(src);
  if (!fs.existsSync(fp)) return noCache(src, fp);
  try {
    const stat = fs.statSync(fp);
    const raw = fs.readFileSync(fp, "utf8");
    const data = JSON.parse(raw) as unknown;
    const list = Array.isArray(data) ? data : (data as { rows?: unknown } | null)?.rows;
    // A file of another shape says nothing about the source: that is not "nothing there".
    if (!Array.isArray(list) || list.some((r) => !r || typeof r !== "object")) return { rows: [], cached: false, error: "The cache file holds no list of rows." };
    const rows = list as InboundRow[];
    // Backfill age for rows that lack it.
    for (const r of rows) {
      if (!r.age && r.age_iso) r.age = ageLabel(r.age_iso);
      if (!r.source) r.source = source;
    }
    return { rows, cached: true, ...freshness(src, data, stat) };
  } catch (err) {
    const error = err instanceof SyntaxError ? "The cache file is not valid JSON." : bare((err as Error).message);
    log.warn("cache read failed", { source, error });
    return { rows: [], cached: false, error, ...(["EACCES", "EPERM"].includes(codeOf(err) ?? "") && { shut: true }) };
  }
}

/** <cache>.status.json beside a cache file, written by node fetchers. */
function readFetchStatus(src: InboundSource): FetchStatus | undefined {
  if (!src.cache) return undefined;
  try {
    const s = JSON.parse(fs.readFileSync(cachePath(src).replace(/\.json$/, ".status.json"), "utf8")) as FetchStatus;
    if (!s || !(s.state === "ok" || s.state === "off" || s.state === "failed")) return undefined;
    return typeof s.reason === "string" ? s : { ...s, reason: undefined };
  } catch {
    return undefined; // no status file: a cache written some other way
  }
}

/** What a result says about a failure, without the folders of this PC: thrown or returned by a provider, or written by a fetcher. */
function withoutPlaces(res: SourceResult): SourceResult {
  const said = <T>(text: T) => (typeof text === "string" ? withoutFolders(text) as T : text);
  const { error, detail, hint, fetchStatus } = res;
  return { ...res, ...(error && { error: said(error) }), ...(detail && { detail: said(detail) }), ...(hint && { hint: said(hint) }), ...(fetchStatus?.reason && { fetchStatus: { ...fetchStatus, reason: said(fetchStatus.reason) } }) };
}

/** Read one source with its declared reader, plus its fetcher's status. */
async function readSource(src: InboundSource): Promise<SourceResult> {
  const res = await readSourceRows(src);
  const fetchStatus = readFetchStatus(src);
  return withoutPlaces(fetchStatus ? { ...res, fetchStatus } : res);
}

/** Rows that no provider has checked. A number is as good as a text. A row without a key keeps its place in the list with one that
 *  can be no identity (a line break is in it), so it is shown and can't be archived. */
function checkedRows(rows: InboundRow[]): InboundRow[] {
  const text = (value: unknown) => (typeof value === "number" ? String(value) : value);
  return rows.map((row, i) => {
    const key = text(row.key);
    return { ...row, key: typeof key === "string" && key.trim() ? key : `Record without a key\n${i + 1}`, ...(row.title !== undefined && { title: text(row.title) as string }) };
  });
}

/** Give an installed provider the same legacy-compatible cache envelope used by core. */
function presentRowsFile(src: InboundSource): SourceResult {
  const result = readRowsFile(src);
  if (src.renderer !== "provider") return { ...result, rows: checkedRows(result.rows) };
  try {
    const provider = contributions().providers[src.module];
    if (!provider?.presentRows) throw new Error("This cached source's dashboard presenter is unavailable.");
    const presented = provider.presentRows(src.id, result);
    if (!presented.table) throw new Error("This cached source did not supply a dashboard table.");
    return { ...result, rows: presented.rows, table: presented.table, pastCount: presented.pastCount };
  } catch (err) {
    return { ...result, rows: [], error: messageOf(err) };
  }
}

/** gh-search is the only live reader; the others read a cache file. */
function readSourceRows(src: InboundSource): Promise<SourceResult> {
  switch (src.reader) {
    case "gh-search":
    case "provider": {
      const provider = contributions().providers[src.module];
      return provider?.readSource ? Promise.resolve().then(() => provider.readSource!(src.id)).catch(err => ({
        rows: [], cached: false, error: messageOf(err),
      })) : Promise.resolve({ rows: [], cached: false, error: "This source's dashboard provider is unavailable." });
    }
    case "rows-file":
      return Promise.resolve(presentRowsFile(src));
  }
}

/** Cheap row count for the nav badge: never spawns gh (see inboundCachedCount). Null: a provider has read nothing yet. What it has just
 *  read comes with `cached: false` too, but then with its time, its rows or why it failed. */
function cachedResult(src: InboundSource): SourceResult | null {
  switch (src.reader) {
    case "gh-search":
    case "provider": {
      try {
        const read = contributions().providers[src.module]?.cachedSource?.(src.id);
        return read && (read.cached || read.fetchedAt || read.error || read.rows.length) ? withoutPlaces(read) : null;
      } catch (err) {
        return withoutPlaces({ rows: [], cached: false, error: messageOf(err) });
      }
    }
    case "rows-file":
      return withoutPlaces(presentRowsFile(src));
  }
}

// ============ Shaping: what a tab shows is what it counts ============
//
// Issue #6: the header, the tabs and the nav badge each counted something
// different (raw cache rows, every calendar occurrence, past events).
// Now every count is visibleCount() of the same prepared
// result: past calendar events dropped, recurring ones collapsed to one row,
// archived rows marked and excluded.

/** Give a row the host's identity and keep only a well-formed decision marker: a provider cannot
 *  claim another source's id, and a malformed marker leaves the row routine (Inbound only). */
function identify(src: InboundSource, raw: InboundRow): InboundRow {
  const { decision: _claimed, id: _id, ...row } = raw;
  const marked = inboundDecision({ ...raw, source: src.id });
  let id: string | undefined;
  try {
    id = inboundItemId(src.id, raw.key);
  } catch {
    id = undefined; // an unusable key: shown, but it has no identity and cannot be archived
  }
  return { ...row, ...(id ? { id } : {}), ...(id && marked ? { decision: { kind: marked.kind, label: marked.label } } : {}) };
}

/** One row per key, whatever the provider returned: the row with the newest activity (age_iso) wins, a tie goes to the
 *  later row, and the survivor keeps the place of the key's first appearance. A key is the row's identity (archive entry,
 *  table item, Review item), so two rows with one key must not become two items. */
export function collapseDuplicateRows(rows: InboundRow[]): InboundRow[] {
  const at = new Map<string, number>();
  const when = (r: InboundRow) => Date.parse(r.age_iso ?? "") || Number.NEGATIVE_INFINITY;
  const out: InboundRow[] = [];
  for (const r of rows) {
    const i = at.get(r.key);
    if (i === undefined) {
      at.set(r.key, out.length);
      out.push(r);
    } else if (when(r) >= when(out[i])) {
      out[i] = r;
    }
  }
  return out;
}

function prepare(src: InboundSource, res: SourceResult, archive: ArchiveStore): SourceResult {
  let archivedCount = 0;
  const rows = collapseDuplicateRows(res.rows).map((raw) => {
    const r = identify(src, raw);
    if (!isArchived(archive, src.id, r.key, r.age_iso)) return isReturned(archive, src.id, r.key, r.age_iso) ? { ...r, returned: true } : r;
    archivedCount += 1;
    return { ...r, archived: true };
  });
  return { ...res, rows, archivedCount };
}

/** The one count for a source: rows a tab shows by default. */
export function visibleCount(s: SourceResult | undefined): number {
  return (s?.rows ?? []).filter((r) => !r.archived).length;
}

/** A source tab's count as text: a number, "N+" when the source failed part-way (it has rows and an error), and
 *  "could not read" when it failed with none, so a failure is never read as nothing waiting. */
export function countLabel(s: SourceResult | undefined): string {
  const n = visibleCount(s);
  if (!s?.error) return String(n);
  // "0+" would say nothing: a failed read whose rows are all archived reads like one that returned none.
  return n ? `${n}+` : "could not read";
}

// ============ Helpers ============

function ageLabel(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const diff = Date.now() - t;
  // A future instant (a calendar event) reads "in 3h"; this used to return the
  // literal "soon" for every one of them (issue #6).
  const pre = diff < 0 ? "in " : "";
  const min = Math.round(Math.abs(diff) / 60000);
  if (min < 60) return `${pre}${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${pre}${hr}h`;
  const day = Math.round(hr / 24);
  if (day < 14) return `${pre}${day}d`;
  const wk = Math.round(day / 7);
  return `${pre}${wk}w`;
}

/** One producer lookup per page, reusing its job list when it already has one. */
export function producerStates(jobs?: JobWithState[]): (job: string) => SourceProducer | undefined {
  if (!jobs) {
    try {
      jobs = jobsWithState();
    } catch (err) {
      log.warn("run-state unavailable for producer lookup", { error: (err as Error).message });
    }
  }
  let fresh: { jobs: Map<string, JobDefinition>; config: LoadedWorkspaceConfig } | null | undefined;
  let schedulerOff: boolean | undefined;
  let historyUnavailable = false;
  return (job) => {
    const state = jobs?.find((j) => j.name === job);
    let producer: SourceProducer;
    if (state) {
      producer = {
        job, enabled: state.enabled, managedBy: state.managedBy,
        lastSuccessAt: state.lastSuccessAt ?? null,
        lastRunAt: state.lastRun?.endedAt ?? state.lastRun?.startedAt ?? null,
      };
    } else {
      // The jobs service keeps its startup definitions. Pack discovery and the
      // jobs API can already see a pack that was turned on since it opened.
      if (fresh === undefined) {
        try {
          fresh = {
            jobs: new Map(discoverJobDefinitions(ROOT, WORKSPACE_ROOT).jobs.map((j) => [j.name, j])),
            config: loadWorkspaceConfig(WORKSPACE_ROOT),
          };
        } catch (err) {
          fresh = null;
          log.warn("job discovery unavailable for producer lookup", { error: (err as Error).message });
        }
      }
      const definition = fresh?.jobs.get(job);
      if (!fresh || !definition) {
        return jobs ? { job, enabled: false, managedBy: null, lastSuccessAt: null, lastRunAt: null, missing: true } : undefined;
      }
      producer = {
        job, enabled: effectiveEnabled(definition, fresh.config), managedBy: definition.managedBy,
        lastSuccessAt: null, lastRunAt: null,
      };
      if (!historyUnavailable) {
        try {
          const { store } = getJobsService();
          producer.lastSuccessAt = store.getJobState(job)?.lastSuccessAt ?? null;
          const lastRun = store.getLastRun(job);
          producer.lastRunAt = lastRun?.endedAt ?? lastRun?.startedAt ?? null;
        } catch (err) {
          historyUnavailable = true;
          log.warn("producer run history unavailable", { error: (err as Error).message });
        }
      }
    }
    if (producer.enabled && producer.managedBy === "jobs") {
      if (schedulerOff === undefined) {
        try {
          schedulerOff = schedulerKnownOff();
        } catch (err) {
          schedulerOff = false;
          log.warn("scheduler state unavailable for producer lookup", { error: (err as Error).message });
        }
      }
      if (schedulerOff) producer.schedulerOff = true;
    }
    return producer;
  };
}

// ============ Builder ============

export interface InboundFeed {
  sources: Record<string, SourceResult>;
  all: InboundRow[];
  /** The registered sources in display order (tab strip + which table renders each). */
  tabs: SourceTab[];
  /** Declarations that were rejected (unknown reader/renderer, duplicate id, bad cache path). */
  problems: string[];
  /** Why a row's null `task` may be wrong: the tasks, or a task file, can't be read. */
  tasksUnread?: string;
}

/** Size of the actionable feed WITHOUT paying for the GitHub subprocess.
 *
 *  The shell's Inbound nav badge is the only thing outside the Inbound
 *  page itself that wants this number, and it is rendered by the root
 *  layout — so on every route. Routing that through buildInboundFeed()
 *  made Library, Pulse and Sessions all block on a `gh`
 *  spawn they have no use for: measured at 3.06s for /library on a cold
 *  gh cache versus 0.69s warm.
 *
 *  This reads only the on-disk caches, plus the in-memory GitHub result
 *  if a previous call already warmed it. The badge is therefore exact
 *  once anything has loaded the full feed, and low by the GitHub rows
 *  until then — the right trade for a count in a nav item. */
export function inboundCachedCount(): number {
  const archive = readArchive();
  const onPacks = onPackPages();
  return contributions()
    .inbound.filter((s) => s.feed && s.page === "inbound" && !onPacks.has(s.id))
    .reduce((n, s) => { const read = cachedResult(s); return read ? n + visibleCount(prepare(s, read, archive)) : n; }, 0);
}

export async function buildInboundFeed(): Promise<InboundFeed> {
  const t0 = Date.now();
  const { inbound: declared, problems } = contributions();
  // Sources declared page: pulse (CI builds) render on Pulse, not here; a
  // source a pack page lists renders on that page.
  const onPacks = onPackPages();
  const registered = declared.filter((s) => s.page === "inbound" && !onPacks.has(s.id));
  const results = await Promise.all(registered.map((s) => timed(`inbound source ${s.id}`, () => readSource(s))));
  const sources: Record<string, SourceResult> = {};
  const producers = timed("inbound producers", () => producerStates());
  const archive = timed("inbound archive", () => readArchive());
  registered.forEach((s, i) => {
    // prepare() copies, so the GitHub result shared through ghCache is never mutated.
    const p = s.producer ? producers(s.producer) : undefined;
    const ready = prepare(s, results[i], archive);
    sources[s.id] = p ? { ...ready, producer: p } : ready;
  });
  // One read of the task list for all rows.
  const tasks = timed("inbound tasks", () => inboundTasks());
  for (const [id, source] of Object.entries(sources)) {
    sources[id] = { ...source, rows: source.rows.map((r) => ({ ...r, task: r.id ? tasks.of(id, r.key) : null })) };
  }
  // 'all' is the actionable feed: feed sources, archived rows left out.
  const all: InboundRow[] = registered
    .filter((s) => s.feed)
    .flatMap((s) => sources[s.id].rows.filter((r) => !r.archived));
  all.sort((a, b) => String(b.age_iso || "").localeCompare(String(a.age_iso || "")));
  log.info("aggregated", {
    ...Object.fromEntries(registered.map((s) => [s.id, sources[s.id].rows.length])),
    ms: Date.now() - t0,
  });
  return {
    sources,
    all,
    tabs: registered.map((s) => ({ id: s.id, label: s.label, renderer: s.renderer, table: sources[s.id]?.table })),
    problems: problems.inbound,
    ...(tasks.unread ? { tasksUnread: tasks.unread } : {}),
  };
}

/** Sources declared page: pulse (health data such as CI builds), read for
 *  the Pulse page. Cached readers only, so no GitHub subprocess is spawned. */
export async function buildPulseSources(): Promise<{ tabs: SourceTab[]; sources: Record<string, SourceResult> }> {
  return readSources(pulseSources());
}

/** The sources under System > Jobs: `page: pulse`, and on no page of a pack. */
export function pulseSources(): InboundSource[] {
  const onPacks = onPackPages();
  return contributions().inbound.filter((s) => s.page === "pulse" && !onPacks.has(s.id));
}

/** Source ids that a pack page lists (contributes.pages): they render there,
 *  not on an Inbound tab or System. */
function onPackPages(): Set<string> {
  return new Set(contributions().pages.flatMap((p) => p.decl.sources));
}

/** Whether a module page (contributes.pages) lists the source, so it is not an Inbound tab. */
export function listedOnPage(id: string): boolean {
  return onPackPages().has(id);
}

/** The sources a pack page lists, in its order, read like System's. */
export async function buildPackSources(ids: string[]): Promise<{ tabs: SourceTab[]; sources: Record<string, SourceResult> }> {
  const all = contributions().inbound;
  return readSources(ids.flatMap((id) => all.filter((s) => s.id === id)));
}

async function readSources(regs: InboundSource[]): Promise<{ tabs: SourceTab[]; sources: Record<string, SourceResult> }> {
  const results = await Promise.all(regs.map((s) => readSource(s)));
  const producers = producerStates();
  const sources: Record<string, SourceResult> = {};
  regs.forEach((s, i) => {
    const p = s.producer ? producers(s.producer) : undefined;
    sources[s.id] = p ? { ...results[i], producer: p } : results[i];
  });
  return { tabs: regs.map((s) => ({ id: s.id, label: s.label, renderer: s.renderer, table: sources[s.id]?.table })), sources };
}

// ============ Review's view of Inbound ============

/** Decision requests (rows a provider marked with `decision`) from prepared sources, for the Review list.
 *  A source that failed is named, so an empty list is never read as "nothing waiting". */
function decisionsOf(
  registered: InboundSource[],
  sources: Record<string, SourceResult | undefined>,
): { items: InboundDecision[]; unchecked: string[] } {
  const items: InboundDecision[] = [];
  const unchecked: string[] = [];
  for (const s of registered) {
    const res = sources[s.id];
    if (!res) continue;
    if (res.error) unchecked.push(`${s.label}: ${res.error.split("\n")[0]}`);
    items.push(...inboundDecisionItems(s, res.rows.map((r) => (r.title ? r : { ...r, title: nameIn(res.table, r.key) }))));
  }
  return { items, unchecked };
}

/** What Review lists of the sources, from the on-disk and in-memory caches only: no provider is asked to fetch, so the nav badge
 *  never waits on one. Exact once anything has loaded the feed, and low until then (like inboundCachedCount). */
export function inboundCachedDecisions(): { items: InboundDecision[]; unchecked: string[] } {
  const archive = readArchive();
  const onPacks = onPackPages();
  const registered = contributions().inbound.filter((s) => s.page === "inbound" && !onPacks.has(s.id));
  const sources = Object.fromEntries(registered.map((s) => { const read = cachedResult(s); return [s.id, read ? prepare(s, read, archive) : undefined]; }));
  const out = decisionsOf(registered, sources);
  // A provider read nothing since start-up until the feed loads it: its decisions are unknown, not zero, so the
  // count is "at least" (Overview and the rail say so rather than a number lower than Review's).
  // A rows-file source reads the same file here as on the page, so it has nothing to add.
  for (const s of registered) if (!sources[s.id]) out.unchecked.push(`${s.label}: not loaded yet`);
  return out;
}
