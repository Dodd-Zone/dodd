// Content discovery: scans content/ops-runs/ for reports, <module>/jobs/
// for job configs, and VAULT_DIRS for items (missions, sessions, decisions,
// learnings, projects, inbox, ops-jobs, docs).
// Also handles views, search, and tag counts.

import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";

import {
  OPS_RUNS_DIR, ROOT, VAULT_DIRS, VIEWS_CONFIG_FILE, WORKSPACE_ROOT, itemRoot,
} from "./config";
import {
  walkMarkdown, extractDateFromName, normalizeDate, safeResolveItem, titleOf,
} from "./fs-utils";
import { discoverJobDefinitions, isListedJob, loadWorkspaceConfig } from "@dodd/jobs";
import { taskFileData } from "@dodd/tasks";
import { definitionProblem, withoutContent } from "./format/invalid-file";
import { externalModuleRoots } from "./pack-roots";
import { classifyPath, contentModel } from "./content-model";
import type { ContentModel } from "./content-model-defaults";
import { readDoc, readListing } from "./data/doc-cache";
import { makeLogger } from "./logger";
import { bumpContentGeneration, reuseWhileRootsUnchanged } from "./content-watch";

const log = makeLogger("scan");

// ---------- Types ----------

// A single scheduled-job config record: the validated config.yaml (same schema
// the scheduler uses, via @dodd/jobs) plus the derived display fields. `name`
// is the DISPLAY name here; the job id is the record key. A definition that
// fails validation still gets a record, with `invalid` set to the error, so it
// shows up broken instead of vanishing.
export interface JobConfig {
  name: string;
  label: string;
  color: string;
  invalid?: string;
  [key: string]: unknown;
}

export type JobsConfig = Record<string, JobConfig>;

// A run report under content/ops-runs/<job>/...
export interface Report {
  id: string;
  job: string;
  date: string;
  title: string;
  summary: string;
  metrics: unknown;
  reviewed: boolean;
  reviewed_at: unknown;
  tags: unknown[];
  filename: string;
  mtime: number;
}

// The kinds classifyItem can emit.
export type ItemKind =
  | "report"
  | "ops-job"
  | "session"
  | "mission"
  | "decision"
  | "learning"
  | "lesson"
  | "project"
  | "doc"
  | "inbox-item"
  // A workspace content.yaml can declare more kinds; keep the names above for autocomplete.
  | (string & {});

// Result of classifyItem — a kind plus any kind-specific path fields. The extra
// fields (job, mission, session, slug, domain, area, status) are spread onto the
// final Item, so allow arbitrary string-keyed extras.
export interface Classification {
  kind: ItemKind;
  job?: string;
  mission?: string;
  session?: string;
  slug?: string;
  domain?: string;
  area?: string;
  status?: string | null;
  [key: string]: unknown;
}

// A discovered content item. Spreads the Classification fields, so it carries the
// same optional path-derived fields plus the computed item fields.
export interface Item extends Classification {
  id: string;
  kind: ItemKind;
  status: string | null;
  title: string;
  summary: string;
  metrics: unknown;
  reviewed: boolean;
  reviewed_at: unknown;
  tags: unknown[];
  date: string;
  mtime: number;
  filename: string;
}

// Filter block of a view (from views.yaml).
export interface ViewFilter {
  kind?: string;
  kindIn?: string[];
  status?: string;
  statusIn?: string[];
  reviewed?: boolean;
  job?: string;
  tag?: string;
  /** Items whose id is under this folder ("vault" matches vault/...). */
  under?: string;
}

// A saved view (from views.yaml).
export interface View {
  // id and name are required by views.yaml and read by every consumer; they
  // were previously reachable only through the index signature, which typed
  // them `unknown` and forced a String() coercion at each call site.
  id: string;
  name: string;
  preset?: string;
  filter?: ViewFilter;
  [key: string]: unknown;
}

// Parsed full-text query: structured filters + free-text needle.
export interface ParsedQuery {
  filters: {
    kinds: string[];
    statuses: string[];
    tags: string[];
    jobs: string[];
  };
  needle: string;
}

// Snippet extracted from a body for full-text search.
export interface Snippet {
  snippet: string;
  matchCount: number;
  firstIndex: number;
}

// A full-text search hit.
export interface SearchResult {
  item: Item;
  snippet: string | null;
  score: number;
  matchCount?: number;
}

// ---------- Jobs ----------
// Discover <module>/jobs/*/config.yaml with the scheduler's own
// parser and schema; return { jobId: { name, label, color, ...config } }.
// Same sources as the scheduler (core modules, workspace moduleRoots, legacy folder), without the jobs that this workspace doesn't list.
export const jobDefinitions = () => discoverJobDefinitions(ROOT, WORKSPACE_ROOT);
export function loadJobsConfig({ jobs, errors } = jobDefinitions()): JobsConfig {
  const out: JobsConfig = {};
  const ws = loadWorkspaceConfig(WORKSPACE_ROOT);
  for (const cfg of jobs) {
    if (!isListedJob(cfg, ws)) continue;
    out[cfg.name] = {
      ...cfg,
      name: cfg.display.name,
      label: cfg.display.label,
      color: cfg.display.color,
    };
  }
  for (const err of errors) {
    const { job, file, words } = definitionProblem(err);
    log.error(`invalid job config ${err.configPath}`, { error: words });
    // Two whose id can't be shown have the same name, and each keeps its row.
    let name = job;
    for (let n = 2; job !== err.job && out[name]; n++) name = `${job} (${n})`;
    out[name] = {
      name,
      label: name.slice(0, 2).toUpperCase(),
      color: "#64748b",
      invalid: file ? `${err.configPath} can't be used. ${words}` : words,
      // Where it was found, so System > Jobs can still file it under its pack.
      defDir: path.dirname(err.configPath),
    };
  }
  return out;
}

// ---------- Reports ----------
// Walk content/ops-runs/<job>/ for each job; produce report records keyed by
// the path segment under OPS_RUNS_DIR (e.g. "daily-briefing/2026-05/foo.md").
export function reportsList(): Report[] {
  if (!fs.existsSync(OPS_RUNS_DIR)) return [];
  // Reused until something under ops-runs/ changes (lib/content-watch.ts).
  return [...reuseWhileRootsUnchanged("reports", [OPS_RUNS_DIR], scanReports)];
}

function scanReports(): Report[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(OPS_RUNS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    walkMarkdown(path.join(OPS_RUNS_DIR, entry.name), files);
  }
  const reports: Report[] = files.map((filePath): Report | null => {
    const id = path.relative(OPS_RUNS_DIR, filePath).split(path.sep).join("/");
    // Same parse cache as buildItem — see lib/data/doc-cache.ts.
    const doc = readListing(filePath);
    if (!doc) return null;
    const { data, card } = doc;
    const job = (data.job as string) || id.split("/")[0];
    const date = normalizeDate(data.date) || extractDateFromName(id);
    return {
      id,
      job,
      date,
      title: titleOf(data.title) || card.h1 || path.basename(filePath, ".md"),
      summary: (data.summary as string) || card.lead || "",
      metrics: data.metrics || null,
      reviewed: data.reviewed === true,
      reviewed_at: data.reviewed_at || null,
      tags: Array.isArray(data.tags) ? data.tags : [],
      filename: path.basename(filePath),
      mtime: doc.mtimeMs,
    };
  // A file that vanished between the walk and the read (a job rotating a
  // report mid-request) yields null and is simply dropped.
  }).filter((r): r is Report => r !== null);
  reports.sort((a, b) => {
    const d = (b.date || "").localeCompare(a.date || "");
    if (d !== 0) return d;
    return b.mtime - a.mtime;
  });
  return reports;
}

// ---------- Items ----------
//
// CONTRACT (encoded in the path-shape rules below — kept in sync with
// `.ai/constitution/workspace-conventions.md` directory tables):
//
//   missions/<YYYY-MM-DD-slug>/README.md                      → mission  (status in frontmatter)
//   missions/<mission>/sessions/<date-slug>/summary.md        → session
//   <module>/jobs/<job>/prompt.md                 → ops-job
//   ops-runs/<job>/<YYYY-MM>/<file>.md                        → report
//   vault/{decisions,learnings,lessons}/<slug>/README.md      → decision/learning/lesson
//   projects/{work,personal}/<slug>/README.md                 → project
//   inbox/<file>.md                                           → inbox-item  (md only — see F-7)
//
// Renaming any of these path segments silently empties the corresponding
// view. The schema is the content model's `classify:` rules (content.yaml at the
// workspace root, else lib/content-model-defaults.ts); change a convention there
// and in the constitution together.
//
// Classify a file by its path relative to the workspace root.
// Returns { kind, ...kindFields } or null to skip.
// A walk passes the model it began with: asking for it looks at content.yaml each time.
export function classifyItem(relPath: string, model?: ContentModel): Classification | null {
  // The rules live in the content model (content.yaml, or lib/content-model-defaults.ts).
  // scripts/content-model-parity.ts checks them against the old hardcoded version.
  return classifyPath(relPath, model) as Classification | null;
}

export function buildItem(
  filePath: string,
  relPath: string,
  classification: Classification,
): Item | null {
  // The read + frontmatter parse + H1/lead derivation is cached by path and
  // file stamp, and kept across starts, so an unchanged document is parsed
  // once. See lib/data/doc-cache.ts — this is the bulk of what /api/items
  // used to spend on every single call.
  const doc = readListing(filePath);
  if (!doc) return null;
  const { data, card } = doc;
  const date = normalizeDate(data.date) || normalizeDate(data.started) || normalizeDate(data.captured) || extractDateFromName(relPath);
  const status = (data.status as string) || classification.status || null;
  // Frontmatter aliases: other names [[name]] may use for this document (a list or one string).
  const aliases = (Array.isArray(data.aliases) ? data.aliases : [data.aliases])
    .filter((a) => typeof a === "string" || typeof a === "number")
    .map((a) => String(a).trim())
    .filter(Boolean);
  // Frontmatter project: the task-settings project key this document belongs to (e.g. CSA).
  const project = typeof data.project === "string" && /^[A-Z][A-Z0-9]{1,9}$/.test(data.project.trim()) ? data.project.trim() : "";

  return {
    id: relPath,
    // kind comes from ...classification (spreading it also after an explicit
    // kind is a TS2783 duplicate); classification.kind is its first key, so the
    // emitted key order is unchanged: id, kind, ...rest.
    ...classification,
    status,
    title: titleOf(data.title) || card.h1 || path.basename(filePath, ".md").replace(/^README$/, classification.slug || classification.mission || "README"),
    summary: (data.summary as string) || card.lead || "",
    metrics: data.metrics || null,
    reviewed: data.reviewed === true,
    reviewed_at: data.reviewed_at || null,
    tags: Array.isArray(data.tags) ? data.tags : [],
    date,
    mtime: doc.mtimeMs,
    filename: path.basename(filePath),
    ...(aliases.length ? { aliases } : {}),
    ...(project ? { project } : {}),
  };
}

/** A document or a folder that could not be read, or a document whose header could not (`header`: it is among the items all the same). */
export interface ScanProblem {
  id: string;
  reason: string;
  header?: boolean;
}
export interface ItemScan {
  items: Item[];
  problems: ScanProblem[];
}

function walkMarkdownToItems(dir: string, relPrefix: string, acc: ItemScan, model: ContentModel): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    // Only the code: the message names the folder with its full path.
    const { code } = err as NodeJS.ErrnoException;
    if (code !== "ENOENT") acc.problems.push({ id: relPrefix, reason: `The folder can't be read (${code ?? "unknown error"})` });
    return;
  }
  for (const entry of entries) {
    const absP = path.join(dir, entry.name);
    const relP = (relPrefix + "/" + entry.name).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      walkMarkdownToItems(absP, relP, acc, model);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const classification = classifyItem(relP, model);
      if (!classification) continue;
      const item = buildItem(absP, relP, classification);
      if (item) acc.items.push(item);
      else if (fs.existsSync(absP)) acc.problems.push({ id: relP, reason: "The file can't be read" });
      const header = item && readListing(absP)?.headerError;
      if (header) acc.problems.push({ id: relP, reason: header, header: true });
    }
  }
}

/** The folders the item scan walks (those that exist). */
export function itemRoots(): { dir: string; prefix: string }[] {
  const roots = VAULT_DIRS.map((root) => ({ dir: path.join(itemRoot(root), root), prefix: root }));
  for (const r of externalModuleRoots()) roots.push({ dir: r.dir, prefix: r.prefix });
  return roots.filter((r) => fs.existsSync(r.dir));
}

/** Every Library item. The walk (~110 ms of stat calls on Windows before any
 *  parsing) is reused until a watched folder changes (lib/content-watch.ts). */
export function itemsList(): Item[] {
  return readItems().items;
}

/** The items, and what of them could not be read. That a file can be read again is no change that is seen: Retry says it (POST /api/library/events).
 *  `only`: those of one folder of content/, for a page that shows no other. */
export function readItems(only?: string): ItemScan {
  const roots = itemRoots().filter((r) => !only || r.prefix === only);
  // No watcher tells of content.yaml, and it says what the documents are.
  const model = contentModel();
  if (scannedBy && scannedBy !== model) bumpContentGeneration();
  scannedBy = model;
  // Each folder by itself: a changed task has only the tasks looked at again, not every document there is.
  const { items, problems } = joined(roots.map((r) => reuseWhileRootsUnchanged(`items of ${r.prefix}\n${r.dir}`, [r.dir], () => scanItems([r]))));
  return { items: [...items], problems };
}
let scannedBy: ContentModel | undefined;

/** The scans of all folders as one, joined anew once one of them is another. */
let lastJoined: { parts: ItemScan[]; scan: ItemScan } | undefined;
function joined(parts: ItemScan[]): ItemScan {
  if (parts.length === 1) return parts[0]!;
  if (lastJoined?.parts.length === parts.length && parts.every((part, i) => part === lastJoined!.parts[i])) return lastJoined.scan;
  const scan = { items: parts.flatMap((p) => p.items).sort(newestFirst), problems: parts.flatMap((p) => p.problems) };
  lastJoined = { parts, scan };
  return scan;
}
const newestFirst = (a: Item, b: Item) => (b.date || "").localeCompare(a.date || "") || b.mtime - a.mtime;

function scanItems(roots: { dir: string; prefix: string }[]): ItemScan {
  const scan: ItemScan = { items: [], problems: [] };
  // relPrefix stays logical (the root name); the physical base is CONTENT_ROOT
  // for content dirs. Packs checked out outside the code root come last (their
  // job prompts, as ops-job items).
  const model = contentModel();
  for (const r of roots) walkMarkdownToItems(r.dir, r.prefix, scan, model);
  scan.items.sort(newestFirst);
  return scan;
}

// ---------- Views ----------
export function loadViewsConfig(): View[] {
  if (!fs.existsSync(VIEWS_CONFIG_FILE)) return [];
  try {
    const raw = yaml.load(fs.readFileSync(VIEWS_CONFIG_FILE, "utf8")) as unknown;
    return Array.isArray(raw)
      ? (raw as View[])
      : (raw && Array.isArray((raw as { views?: unknown }).views) ? (raw as { views: View[] }).views : []);
  } catch (err) {
    log.error("failed to parse views.yaml", { error: err instanceof yaml.YAMLException ? `It is not valid YAML${err.mark ? ` at line ${err.mark.line + 1}, column ${err.mark.column + 1}` : ""}.` : withoutContent((err as Error).message) });
    return [];
  }
}

export function applyView(items: Item[], view: View | null | undefined): Item[] {
  if (!view) return items;
  const now = Date.now();
  const f = view.filter || {};
  let out = items;
  const days = (n: number) => n * 24 * 60 * 60 * 1000;

  if (view.preset === "today") {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    out = out.filter((it) => it.mtime >= startOfDay.getTime());
  } else if (view.preset === "activity") {
    const since = now - days(14);
    out = out.filter((it) => it.mtime >= since);
    out.sort((a, b) => b.mtime - a.mtime);
  } else if (view.preset === "stale") {
    // Thresholds come from the content model (content.yaml stale:).
    const rules = contentModel().stale;
    out = out.filter((it) =>
      rules.some((r) => it.kind === r.kind && (r.status === undefined || it.status === r.status) && now - it.mtime > days(r.days)),
    );
  }

  if (f.kind) out = out.filter((it) => it.kind === f.kind);
  if (Array.isArray(f.kindIn) && f.kindIn.length) out = out.filter((it) => f.kindIn!.includes(it.kind));
  if (f.status) out = out.filter((it) => it.status === f.status);
  if (Array.isArray(f.statusIn) && f.statusIn.length) out = out.filter((it) => f.statusIn!.includes(it.status as string));
  if (typeof f.reviewed === "boolean") out = out.filter((it) => it.reviewed === f.reviewed);
  if (f.job) out = out.filter((it) => it.job === f.job);
  if (f.under) {
    const prefix = trimTrailingSlashes(String(f.under)) + "/";
    out = out.filter((it) => it.id.startsWith(prefix));
  }
  if (f.tag) out = out.filter((it) => (it.tags || []).map((t) => String(t).toLowerCase()).includes(String(f.tag).toLowerCase()));
  return out;
}

export function applySearch(items: Item[], q: string | null | undefined): Item[] {
  if (!q) return items;
  const needle = String(q).toLowerCase();
  return items.filter((it) =>
    (it.title || "").toLowerCase().includes(needle) ||
    (it.summary || "").toLowerCase().includes(needle) ||
    (it.id || "").toLowerCase().includes(needle)
  );
}

// ---------- Full-text search ----------
export function parseQuery(raw: string | null | undefined): ParsedQuery {
  const filters: ParsedQuery["filters"] = { kinds: [], statuses: [], tags: [], jobs: [] };
  const words: string[] = [];
  for (const tok of String(raw || "").split(/\s+/)) {
    if (!tok) continue;
    const m = tok.match(/^(kind|status|tag|job):(.+)$/i);
    if (m) {
      const key = m[1].toLowerCase();
      const val = m[2].toLowerCase();
      if (key === "kind") filters.kinds.push(val);
      else if (key === "status") filters.statuses.push(val);
      else if (key === "tag") filters.tags.push(val);
      else if (key === "job") filters.jobs.push(val);
    } else {
      words.push(tok);
    }
  }
  return { filters, needle: words.join(" ").toLowerCase() };
}

export function extractSnippet(text: string, needle: string): Snippet | null {
  if (!needle) return null;
  const lc = text.toLowerCase();
  const idx = lc.indexOf(needle);
  if (idx < 0) return null;
  let matchCount = 0;
  let from = 0;
  while (from < lc.length && matchCount < 50) {
    const i = lc.indexOf(needle, from);
    if (i < 0) break;
    matchCount += 1;
    from = i + needle.length;
  }
  const start = Math.max(0, idx - 60);
  const end = Math.min(text.length, idx + needle.length + 120);
  let snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (start > 0) snippet = "…" + snippet;
  if (end < text.length) snippet = snippet + "…";
  return { snippet, matchCount, firstIndex: idx };
}

/** Whether the page Tasks says that this file can't be read: then it has no status, whatever still stands in it. */
function isDamagedTask({ id, kind }: Item): boolean {
  if (kind !== "task") return false;
  const file = safeResolveItem(id);
  try {
    taskFileData((file && readDoc(file)?.raw) ?? "");
    return false;
  } catch {
    return true;
  }
}

export function searchItems(rawQuery: string | null | undefined): SearchResult[] {
  const { filters, needle } = parseQuery(rawQuery);
  const items = itemsList();
  const results: SearchResult[] = [];

  for (const it of items) {
    if (filters.kinds.length && !filters.kinds.includes(it.kind)) continue;
    if (filters.statuses.length && (!filters.statuses.includes((it.status || "").toLowerCase()) || isDamagedTask(it))) continue;
    if (filters.jobs.length && !filters.jobs.includes((it.job || "").toLowerCase())) continue;
    if (filters.tags.length) {
      const itemTags = (it.tags || []).map((t) => String(t).toLowerCase());
      if (!filters.tags.every((t) => itemTags.includes(t))) continue;
    }

    if (!needle) {
      results.push({ item: it, snippet: null, score: it.mtime });
      continue;
    }

    const absPath = safeResolveItem(it.id);
    if (!absPath) continue;
    // The mtime-keyed parse cache (doc-cache.ts): an unchanged file is not read
    // or parsed again for every search.
    const doc = readDoc(absPath);
    if (!doc) continue;
    const body = doc.content || doc.raw;
    const titleHit = (it.title || "").toLowerCase().includes(needle);
    const summaryHit = (it.summary || "").toLowerCase().includes(needle);
    const bodySnippet = extractSnippet(body, needle);
    if (!titleHit && !summaryHit && !bodySnippet) continue;

    const score =
      (titleHit ? 1000 : 0) +
      (summaryHit ? 200 : 0) +
      (bodySnippet ? Math.min(bodySnippet.matchCount, 20) * 10 : 0) +
      it.mtime / 1e9;

    results.push({
      item: it,
      snippet: bodySnippet ? bodySnippet.snippet : (it.summary || it.title || ""),
      matchCount: bodySnippet ? bodySnippet.matchCount : (titleHit ? 1 : 0),
      score,
    });
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}
