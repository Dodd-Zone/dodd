import "server-only";

import fs from "node:fs";
import { cache } from "react";
import { listSessionFolders, parentLabel } from "@dodd/lessons/session-roots";

import { CONTENT_DIRS, CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { daysBetween, localDate } from "@dodd/tasks/derive";
import { auditRoadmaps, type RoadmapHealthProblem } from "@dodd/roadmaps";
import { contentModel } from "@/lib/content-model";
import { readDoc } from "@/lib/data/doc-cache";
import { extractDateFromName, safeResolveItem } from "@/lib/fs-utils";
import { getLinkIndex } from "@/lib/links";
import { itemRoots, itemsList, type Item } from "@/lib/scan";
import { reuseWhileUnchanged } from "@/lib/content-watch";
import { timed } from "@/lib/perf";
import "@/lib/workspace-settings"; // the workspace names its acronyms before titles are made (as lib/data/server.ts does)

// Content health: structural problems in the content tier.
//
// Everything is derived from the reused itemsList() scan plus the
// mtime-keyed doc cache, so a page render reads each document at most once.
// Two inputs cannot come from the item list, and are read directly:
//
//  - Session folders. A session without summary.md is not an item at all
//    (the classifier keys sessions on summary.md), which is exactly the case
//    this page has to find, so the session folders are listed from disk
//    (@dodd/lessons/session-roots).
//  - The wiki-link name index. Resolving against the renderer's own index
//    (lib/links.ts) is what keeps "broken" here identical to the links the
//    Library says lead nowhere. Rebuilding the keys locally would drift.

/** Inbox items older than this are flagged. */
const STALE_DAYS = 14;

/** A link that leads nowhere or to itself is no file. */
const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** What a session folder must hold: its summary.md, or the handoff.md of
 *  unfinished work (dodd:handoff). The lean log (schema 3) is
 *  summary.md alone; learnings.md and interaction-log.md are the optional full
 *  log, so their absence is not a gap. A folder with only a local checkpoint.md
 *  (the pre-compaction save) is listed as missing summary.md. */
const SESSION_FILES = ["summary.md", "handoff.md"];

export interface BrokenLink {
  /** Item id of the document holding the link. */
  sourceId: string;
  sourceTitle: string;
  /** The text inside [[...]], before any |display part. */
  target: string;
}

export interface MissionStatusProblem {
  id: string;
  title: string;
  /** Null when the frontmatter has no status at all. */
  status: string | null;
}

export interface SessionGap {
  /** The session's parent, as a label: the mission slug (@dodd/lessons/session-roots parentLabel). */
  mission: string;
  session: string;
  /** Logical id to open: the first document, else the parent README. */
  openId: string;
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
  missionProblems: MissionStatusProblem[];
  sessionGaps: SessionGap[];
  staleInbox: StaleItem[];
  roadmapProblems: RoadmapHealthProblem[];
}

// ---------------------------------------------------------------- helpers

/** Age is measured from the document's own date, not its mtime: a checkout
 *  or a bulk edit touches every file and would make the whole tier look new.
 *  It counts the workspace's calendar days, as olderThanDays does. */
function ageOf(item: Item, now: number): { date: string; ageDays: number } {
  const written = /^\d{4}-\d{2}-\d{2}/.test(item.date || "") ? item.date.slice(0, 10) : "";
  const dated = written ? Date.parse(written) : NaN;
  const date = Number.isFinite(dated) ? written : localDate(new Date(item.mtime));
  return { date, ageDays: daysBetween(date, localDate(new Date(now))) };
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

/** The job maintenance-review lists memory links that resolve nowhere. Its older reports wrote them as [[name]], not as code. */
const REVIEW_REPORTS = "ops-runs/maintenance-review/";
const MEMORY_LINK = /^- [^[\n]+\.md: \[\[[^\]\n]+\]\]\r?$/gm;
/** Only that list of the report, up to the next heading: a line that somebody adds elsewhere is a link like any other. */
const MEMORY_LINKS = /^### Memory links that resolve nowhere \(\d+\)\r?\n(?:(?!#)[^\n]*(?:\n|$))*/gm;

// ---------------------------------------------------------------- health

function brokenLinks(items: Item[]): BrokenLink[] {
  const { nameIndex } = getLinkIndex();
  const re = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g;
  const rows: BrokenLink[] = [];
  for (const it of items) {
    // Content documents only. Job prompts are items too, but they are code,
    // and a prompt may well show [[name]] as syntax for the model to write.
    if (!CONTENT_DIRS.has(it.id.split("/")[0])) continue;
    let body = bodyOf(it.id);
    if (body && it.id.startsWith(REVIEW_REPORTS)) body = body.replace(MEMORY_LINKS, (list) => list.replace(MEMORY_LINK, ""));
    if (body == null || !body.includes("[[")) continue;
    const seen = new Set<string>();
    for (const m of withoutCode(body).matchAll(re)) {
      const target = m[1].trim();
      const key = target.toLowerCase();
      if (!key || seen.has(key) || nameIndex.has(key)) continue;
      seen.add(key);
      rows.push({ sourceId: it.id, sourceTitle: it.title, target });
    }
  }
  return rows;
}

function missionProblems(missions: Item[], allowed: string[]): MissionStatusProblem[] {
  const ok = new Set(allowed);
  return missions
    .filter((m) => !m.status || !ok.has(String(m.status)))
    .map((m) => ({ id: m.id, title: m.title, status: m.status ? String(m.status) : null }))
    .sort((a, b) => b.id.localeCompare(a.id));
}

function sessionGaps(): SessionGap[] {
  const rows: SessionGap[] = [];
  // Every mission's sessions.
  // Templates ("_" folders) are skipped there; dot folders here, as before.
  for (const s of listSessionFolders(CONTENT_ROOT)) {
    if (s.name.startsWith(".") || s.parent.slug.startsWith(".")) continue;
    let files: string[] = [];
    let mtime = 0;
    try {
      files = fs.readdirSync(s.abs).filter((f) => f.endsWith(".md"));
      mtime = fs.statSync(s.abs).mtimeMs;
    } catch {
      continue;
    }
    // A handoff.md that is a folder, or a link to nothing, is none. Of a summary.md, health.ts says that it can't be read.
    if (SESSION_FILES.some((f) => files.includes(f) && (f === "summary.md" || isFile(`${s.abs}/${f}`)))) continue;
    const prefix = `${s.rel}/`;
    const first = files.sort()[0];
    rows.push({
      mission: parentLabel(s.parent),
      session: s.name,
      openId: first ? prefix + first : `${s.parent.home}/README.md`,
      date: extractDateFromName(s.name),
      mtime,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.mtime - a.mtime);
  return rows;
}

function staleUnder(items: Item[], now: number): StaleItem[] {
  return items
    .map((it) => ({ it, ...ageOf(it, now) }))
    .filter((r) => r.ageDays > STALE_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date) || b.it.mtime - a.it.mtime)
    .map(({ it, date, ageDays }) => ({ id: it.id, title: it.title, date, ageDays, job: it.job }));
}

/** Every structural check, from one item scan. */
// It reads every document; it is reused until a scanned folder changes
// (lib/content-watch.ts), like the item scan it starts from.
export const getContentHealth = cache(async (): Promise<HealthReport> =>
  timed("content health", () => reuseWhileUnchanged("content-health", itemRoots().map((r) => r.dir), contentHealth)),
);

/** `audit`: the roadmap audit; Knowledge > Health's read leaves it out when it fails, to keep the rest. */
export async function contentHealth(audit = () => auditRoadmaps(CONTENT_ROOT, STATE_ROOT)): Promise<HealthReport> {
  // Not getItems(): the page's frame may have asked for that before a folder opened again, and what is computed here is kept for later requests.
  // Nothing waits before the report is complete, so it is all from one moment.
  const items = itemsList();
  return {
    brokenLinks: brokenLinks(items),
    missionProblems: missionProblems(items.filter((it) => it.kind === "mission"), contentModel().statuses),
    sessionGaps: sessionGaps(),
    staleInbox: staleUnder(items.filter((it) => it.kind === "inbox-item"), Date.now()),
    roadmapProblems: audit(),
  };
}
