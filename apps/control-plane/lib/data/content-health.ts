import "server-only";

import fs from "node:fs";
import { createHash } from "node:crypto";
import { cache } from "react";
import { listSessionFolders, parentLabel, parseSessionPath } from "@dodd/lessons/session-roots";

import { CONTENT_DIRS, CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { auditRoadmaps, type RoadmapHealthProblem } from "@dodd/roadmaps";
import { contentModel } from "@/lib/content-model";
import { readDoc } from "@/lib/data/doc-cache";
import { getItems } from "@/lib/data/server";
import { extractDateFromName, safeResolveItem } from "@/lib/fs-utils";
import { getLinkIndex, type LinkItem } from "@/lib/links";
import { itemRoots, type Item } from "@/lib/scan";
import { reuseWhileUnchanged } from "@/lib/content-watch";
import { taskStore } from "@/lib/data/tasks";
import { timed } from "@/lib/perf";

// Content health: structural problems in the content tier, and the open
// next steps that missions and sessions left behind.
//
// Everything is derived from the memoised getItems() scan plus the
// mtime-keyed doc cache, so a page render reads each document at most once.
// Two inputs cannot come from the item list, and are read directly:
//
//  - Session folders. A session without summary.md is not an item at all
//    (the classifier keys sessions on summary.md), which is exactly the case
//    this page has to find, so the session folders are listed from disk
//    (@dodd/lessons/session-roots: missions, meta initiatives, meta sessions
//    and reviews).
//  - The wiki-link name index. Resolving against the renderer's own index
//    (lib/links.ts) is what keeps "broken" here identical to the links the
//    Reader draws as broken. Rebuilding the keys locally would drift.

/** Reports and inbox items older than this are flagged. */
export const STALE_DAYS = 14;

/** What a session folder must hold: its summary.md. The lean log (schema 3) is
 *  summary.md alone; learnings.md and interaction-log.md are the optional full
 *  log, so their absence is not a gap. A folder with only a local checkpoint.md
 *  (the pre-compaction save) is listed as missing summary.md. */
const SESSION_FILES = ["summary.md"] as const;
/** An improvement review (meta/reviews/<s>/) is complete with its report. */
const REVIEW_FILES = ["report.md"] as const;

export interface BrokenLink {
  /** Item id of the document holding the link. */
  sourceId: string;
  sourceTitle: string;
  /** The text inside [[...]], before any |display part. */
  target: string;
  /** The |display part, when the link has one. */
  label?: string;
  /** An existing item the target probably meant, when one is obvious. */
  suggestion: { id: string; title: string } | null;
}

export interface MissionStatusProblem {
  id: string;
  title: string;
  /** Null when the frontmatter has no status at all. */
  status: string | null;
}

export interface SessionGap {
  /** The session's parent, as a label: the mission or initiative slug, "meta",
   *  or "meta reviews" (@dodd/lessons/session-roots parentLabel). */
  mission: string;
  session: string;
  /** Logical id to open: summary.md, else the first document, else the parent README. */
  openId: string;
  missing: string[];
  date: string;
  mtime: number;
}

export interface StaleItem {
  id: string;
  title: string;
  /** YYYY-MM-DD the age was measured from. */
  date: string;
  ageDays: number;
  job?: string;
}

export interface HealthReport {
  brokenLinks: BrokenLink[];
  /** Documents scanned for links, for the empty text. */
  linkSources: number;
  missionProblems: MissionStatusProblem[];
  missionCount: number;
  allowedStatuses: string[];
  sessionGaps: SessionGap[];
  sessionCount: number;
  staleReports: StaleItem[];
  staleInbox: StaleItem[];
  roadmapProblems: RoadmapHealthProblem[];
}

export interface NextStep {
  text: string;
  /** Nearest heading above the task line, for context. */
  heading: string | null;
  sourceId: string;
  /** "README" for the mission document, else the session folder name. */
  sourceLabel: string;
  /** Stable id of this step (its file and text): a task made from it carries
   *  it in `source` as "next-step:<key>". */
  key: string;
  /** The task made from this step, when there is one. */
  taskId?: string;
}

export interface MissionSteps {
  /** The mission or initiative slug, or "meta" for Dodd's own sessions (the
   *  project a task made from one of its steps gets). */
  mission: string;
  /** The group's folder, content-relative: missions/<m>, meta/initiatives/<i>, or meta. */
  home: string;
  missionId: string | null;
  title: string;
  status: string | null;
  /** Latest mtime across the README and its session summaries. */
  activity: number;
  steps: NextStep[];
}

export interface NextStepsReport {
  missions: MissionSteps[];
  total: number;
}

// ---------------------------------------------------------------- helpers

const DAY_MS = 24 * 60 * 60 * 1000;

/** Age is measured from the document's own date, not its mtime: a checkout
 *  or a bulk edit touches every file and would make the whole tier look new. */
function ageOf(item: Item, now: number): { date: string; ageDays: number } {
  const dated = /^\d{4}-\d{2}-\d{2}/.test(item.date || "") ? Date.parse(item.date.slice(0, 10)) : NaN;
  const at = Number.isFinite(dated) ? dated : item.mtime;
  return {
    date: new Date(at).toISOString().slice(0, 10),
    ageDays: Math.floor((now - at) / DAY_MS),
  };
}

function bodyOf(id: string): string | null {
  const abs = safeResolveItem(id);
  if (!abs) return null;
  return readDoc(abs)?.content ?? null;
}

/** Body text with fenced blocks and inline code spans blanked out, line count
 *  preserved. marked never turns [[x]] inside code into a link, and a
 *  workspace that documents the wiki-link syntax would otherwise flood the
 *  list with links nobody can click. */
function withoutCode(body: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      out.push("");
      continue;
    }
    if (marker) {
      fence = marker;
      out.push("");
      continue;
    }
    out.push(line.replace(/`[^`\n]*`/g, ""));
  }
  return out.join("\n");
}

const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}-/;
const slugish = (s: string) =>
  s.toLowerCase().trim().replace(DATE_PREFIX, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The most common miss is an undated reference to a dated folder (or the
 *  reverse), so compare with any leading date stripped. Anything fuzzier is
 *  more likely to suggest the wrong document than help. */
function buildSuggester(nameIndex: Map<string, LinkItem[]>) {
  // A mission's name is also indexed against every one of its sessions, so
  // "most recently touched" alone would suggest some session rather than the
  // mission. The item that IS the name (its own slug, then its own session
  // folder) ranks first; recency only breaks ties.
  const rank = (it: LinkItem, s: string) =>
    it.slug && slugish(it.slug) === s ? 0 : it.session && slugish(it.session) === s ? 1 : 2;
  const better = (a: LinkItem, b: LinkItem, s: string) =>
    rank(a, s) - rank(b, s) || b.mtime - a.mtime;
  const bySlug = new Map<string, LinkItem>();
  for (const [key, cands] of nameIndex) {
    const s = slugish(key);
    if (!s) continue;
    for (const c of cands) {
      const cur = bySlug.get(s);
      if (!cur || better(c, cur, s) < 0) bySlug.set(s, c);
    }
  }
  // A document renamed outside the dashboard (VS Code, a script) leaves links
  // by its old name; their label is usually its title, which did not change.
  // A title held by exactly one item is a safe suggestion.
  const byTitle = new Map<string, LinkItem | null>();
  for (const cands of nameIndex.values()) {
    for (const c of cands) {
      const t = String(c.title ?? "").replace(/…$/, "").trim().toLowerCase();
      if (!t) continue;
      const cur = byTitle.get(t);
      byTitle.set(t, cur === undefined || cur?.id === c.id ? c : null);
    }
  }
  return (target: string, sourceId: string, label?: string) => {
    let hit = bySlug.get(slugish(target));
    if (!hit && label) hit = byTitle.get(label.replace(/…$/, "").trim().toLowerCase()) ?? undefined;
    return hit && hit.id !== sourceId ? { id: hit.id, title: String(hit.title || hit.id) } : null;
  };
}

// ---------------------------------------------------------------- health

function brokenLinks(items: Item[]): { rows: BrokenLink[]; sources: number } {
  const { nameIndex } = getLinkIndex();
  const suggest = buildSuggester(nameIndex);
  const re = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g;
  const rows: BrokenLink[] = [];
  let sources = 0;
  for (const it of items) {
    // Content documents only. Job prompts are items too, but they are code,
    // and a prompt may well show [[name]] as syntax for the model to write.
    if (!CONTENT_DIRS.has(it.id.split("/")[0])) continue;
    const body = bodyOf(it.id);
    if (body == null || !body.includes("[[")) continue;
    sources += 1;
    const seen = new Set<string>();
    for (const m of withoutCode(body).matchAll(re)) {
      const target = m[1].trim();
      const label = m[2]?.trim() || undefined;
      const key = target.toLowerCase();
      if (!key || seen.has(key) || nameIndex.has(key)) continue;
      seen.add(key);
      rows.push({ sourceId: it.id, sourceTitle: it.title, target, label, suggestion: suggest(target, it.id, label) });
    }
  }
  return { rows, sources };
}

function missionProblems(missions: Item[], allowed: string[]): MissionStatusProblem[] {
  const ok = new Set(allowed);
  return missions
    .filter((m) => !m.status || !ok.has(String(m.status)))
    .map((m) => ({ id: m.id, title: m.title, status: m.status ? String(m.status) : null }))
    .sort((a, b) => b.id.localeCompare(a.id));
}

function sessionGaps(): { rows: SessionGap[]; total: number } {
  const rows: SessionGap[] = [];
  let total = 0;
  // Every session root (missions, meta initiatives, meta sessions, reviews).
  // Templates ("_" folders) are skipped there; dot folders here, as before.
  for (const s of listSessionFolders(CONTENT_ROOT)) {
    if (s.name.startsWith(".") || s.parent.slug.startsWith(".")) continue;
    total += 1;
    let files: string[] = [];
    let mtime = 0;
    try {
      files = fs.readdirSync(s.abs).filter((f) => f.endsWith(".md"));
      mtime = fs.statSync(s.abs).mtimeMs;
    } catch {
      continue;
    }
    const expected: readonly string[] = s.parent.kind === "review" ? REVIEW_FILES : SESSION_FILES;
    const missing = expected.filter((f) => !files.includes(f));
    if (!missing.length) continue;
    const prefix = `${s.rel}/`;
    const first = files.includes("summary.md") ? "summary.md" : files.sort()[0];
    rows.push({
      mission: parentLabel(s.parent),
      session: s.name,
      openId: first ? prefix + first : `${s.parent.home}/README.md`,
      missing: [...missing],
      date: extractDateFromName(s.name),
      mtime,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.mtime - a.mtime);
  return { rows, total };
}

function staleUnder(items: Item[], now: number): StaleItem[] {
  return items
    .map((it) => ({ it, ...ageOf(it, now) }))
    .filter((r) => r.ageDays > STALE_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date) || b.it.mtime - a.it.mtime)
    .map(({ it, date, ageDays }) => ({ id: it.id, title: it.title, date, ageDays, job: it.job }));
}

/** Every structural check, from one item scan. */
// Both reports read every document; they are reused until a scanned folder
// changes (lib/content-watch.ts), like the item scan they start from.
export const getContentHealth = cache(async (): Promise<HealthReport> =>
  timed("content health", () => reuseWhileUnchanged("content-health", itemRoots().map((r) => r.dir), contentHealth)),
);

async function contentHealth(): Promise<HealthReport> {
  const items = await getItems();
  const now = Date.now();
  const allowed = contentModel().statuses;
  // Initiatives (meta/initiatives/) carry the same statuses, so they are checked too.
  const missions = items.filter((it) => it.kind === "mission" || it.kind === "initiative");
  const links = brokenLinks(items);
  const sessions = sessionGaps();
  return {
    brokenLinks: links.rows,
    linkSources: links.sources,
    missionProblems: missionProblems(missions, allowed),
    missionCount: missions.length,
    allowedStatuses: allowed,
    sessionGaps: sessions.rows,
    sessionCount: sessions.total,
    staleReports: staleUnder(items.filter((it) => it.kind === "report" && !it.reviewed), now),
    staleInbox: staleUnder(items.filter((it) => it.kind === "inbox-item"), now),
    roadmapProblems: auditRoadmaps(CONTENT_ROOT, STATE_ROOT),
  };
}

// ------------------------------------------------------------ next steps

const TASK = /^\s*[-*+]\s+\[ \]\s+(.+?)\s*$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;

/** The key of a step: its file and its text, hashed. Editing the line makes it a new step. */
export function stepKey(sourceId: string, text: string): string {
  return createHash("sha1").update(`${sourceId}\n${text.trim()}`).digest("hex").slice(0, 12);
}

function openTasks(body: string): { text: string; heading: string | null }[] {
  const out: { text: string; heading: string | null }[] = [];
  let heading: string | null = null;
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      heading = h[1];
      continue;
    }
    const t = TASK.exec(line);
    if (t) out.push({ text: t[1], heading });
  }
  return out;
}

/** Unchecked task lines from mission READMEs and session summaries, grouped
 *  by mission, most recently active mission first. Every heading counts, not
 *  only "Next steps"-style ones: a box left open under any heading is still
 *  open. */
export const getNextSteps = cache(async (): Promise<NextStepsReport> =>
  timed("next steps", () => reuseWhileUnchanged("next-steps", itemRoots().map((r) => r.dir), nextSteps)),
);

async function nextSteps(): Promise<NextStepsReport> {
  const items = await getItems();
  // Grouped by the parent's folder (missions/<m>, meta/initiatives/<i>, meta),
  // so a mission and an initiative of the same name stay apart. A session's
  // parent comes from its path; `mission` stays the bare slug.
  const groups = new Map<string, MissionSteps>();
  const group = (home: string, mission: string) => {
    let g = groups.get(home);
    if (!g) {
      g = { mission, home, missionId: null, title: mission, status: null, activity: 0, steps: [] };
      groups.set(home, g);
    }
    return g;
  };
  const heads = new Set(["mission", "initiative"]);
  /** The group an item belongs to and whether it is the group's own README. */
  const placeOf = (it: Item): { home: string; mission: string; head: boolean } | null => {
    if (heads.has(it.kind) && it.slug) {
      return { home: it.kind === "initiative" ? `meta/initiatives/${it.slug}` : `missions/${it.slug}`, mission: it.slug, head: true };
    }
    if (it.kind === "doc" && it.area === "meta-index") return { home: "meta", mission: "meta", head: true };
    if (it.kind === "session") {
      const at = parseSessionPath(it.id);
      if (at) return { home: at.parent.home, mission: at.parent.slug, head: false };
      if (it.mission) return { home: `missions/${it.mission}`, mission: it.mission, head: false };
    }
    return null;
  };

  const placed = new Map<string, { home: string; mission: string; head: boolean }>();
  for (const it of items) {
    const at = placeOf(it);
    if (!at) continue;
    placed.set(it.id, at);
    const g = group(at.home, at.mission);
    if (at.head) {
      g.missionId = it.id;
      g.title = it.title;
      g.status = it.status;
    }
    g.activity = Math.max(g.activity, it.mtime);
  }

  // Sessions newest first within a mission, after the README's own list,
  // so the most recent statement of what remains reads first after the plan.
  const sources = items
    .filter((it) => placed.has(it.id))
    .sort((a, b) => {
      const ha = placed.get(a.id)!.head;
      const hb = placed.get(b.id)!.head;
      if (ha !== hb) return ha ? -1 : 1;
      return (b.date || "").localeCompare(a.date || "") || b.mtime - a.mtime;
    });

  // Tasks made from a step ("Make a task" on Content health) name it in source.
  const madeFrom = new Map<string, string>();
  try {
    for (const t of taskStore().list()) {
      const m = /^next-step:([0-9a-f]{12})\b/.exec(t.source ?? "");
      if (m) madeFrom.set(m[1], t.id);
    }
  } catch {
    /* the tasks folder is unreadable: steps just show no task */
  }

  let total = 0;
  for (const it of sources) {
    const body = bodyOf(it.id);
    if (!body || !body.includes("[ ]")) continue;
    const tasks = openTasks(body);
    if (!tasks.length) continue;
    const at = placed.get(it.id)!;
    const label = at.head ? "README" : String(it.session ?? it.id);
    group(at.home, at.mission).steps.push(
      ...tasks.map((t) => {
        const key = stepKey(it.id, t.text);
        return { ...t, sourceId: it.id, sourceLabel: label, key, taskId: madeFrom.get(key) };
      }),
    );
    total += tasks.length;
  }

  const missions = [...groups.values()]
    .filter((g) => g.steps.length)
    .sort((a, b) => b.activity - a.activity);
  return { missions, total };
}
