// Build "extras" payloads for the reader pane (mission sessions, session
// context, backlinks, outgoing links, supersede info).

import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";

import { CONTENT_ROOT } from "./config";
import { extractDateFromName, normalizeDate, deriveCard, safeResolveItem } from "./fs-utils";
import { classifyItem } from "./scan";
import { getBacklinks, getLinkIndex, resolveWikiLink, type LinkIndex, type LinkItem } from "./links";
import { readDoc } from "./data/doc-cache";
import { parseSources, resolveSource } from "@dodd/lessons";
import { parseSessionPath, type SessionParent } from "@dodd/lessons/session-roots";

export interface SessionSibling {
  filename: string;
  id: string;
}

export interface MissionSession {
  id: string;
  session: string;
  title: string;
  summary: string;
  date: string;
  mtime: number;
  siblings: SessionSibling[];
}

export interface SessionContextParent {
  id: string;
  slug: string;
  status: string | null;
  title: string;
}

export interface SessionContext {
  parent: SessionContextParent | null;
  prev: MissionSession | null;
  next: MissionSession | null;
  siblings: SessionSibling[];
}

export interface BacklinkItem {
  id: string;
  kind: string;
  title: string;
  summary: string;
  date: string;
}

// A document another one points at. `id` is null when the name resolves to
// nothing, which the reader shows as a broken link rather than dropping it.
export interface LinkRef {
  name: string;
  id: string | null;
  kind: string | null;
  title: string;
  date: string;
  status: string | null;
}

// Both directions, each merged from this document's own frontmatter and from
// every other document's: a newer note saying `supersedes: [[old]]` marks the
// old one just as surely as the old one saying `superseded_by: [[new]]`, and in
// practice only the newer document gets edited.
export interface SupersedeInfo {
  supersededBy: LinkRef[];
  supersedes: LinkRef[];
}

/** One `sources:` entry of this document, checked (docs/lessons.md, "sources"). */
export interface SourceRef {
  kind: "path" | "link" | "url" | "text";
  label: string;
  /** Item id to open when the source is a Library item. */
  itemId?: string;
  href?: string;
  lines?: string;
  note?: string;
  problem?: string;
}

export interface RenderExtrasBase {
  backlinks: BacklinkItem[];
  outgoing?: LinkRef[];
  supersede?: SupersedeInfo;
  /** This document's own `sources:` citations. */
  sources?: SourceRef[];
  /** Lessons and vault items whose `sources:` cite this document. */
  citedBy?: BacklinkItem[];
}

export interface RenderExtrasMission extends RenderExtrasBase {
  sessions: MissionSession[];
}

export interface RenderExtrasSession extends RenderExtrasBase, SessionContext {}

export type RenderExtras =
  | RenderExtrasBase
  | RenderExtrasMission
  | RenderExtrasSession;

// Sessions live under one of four roots (@dodd/lessons/session-roots): a
// mission's or an initiative's sessions/, meta/sessions/ and meta/reviews/. The
// parent of a session is derived from its path with parseSessionPath, never
// from the classifier's `mission` field, which only mission sessions carry.

const MISSION_HOME = (slug: string): SessionParent => ({ kind: "mission", slug, home: `missions/${slug}`, sessions: `missions/${slug}/sessions` });
const INITIATIVE_HOME = (slug: string): SessionParent => ({
  kind: "initiative",
  slug,
  home: `meta/initiatives/${slug}`,
  sessions: `meta/initiatives/${slug}/sessions`,
});
/** The two parents the meta index (meta/README.md) holds: meta sessions and reviews. */
const META_PARENTS: SessionParent[] = [
  { kind: "meta", slug: "meta", home: "meta", sessions: "meta/sessions" },
  { kind: "review", slug: "meta", home: "meta", sessions: "meta/reviews" },
];

/** The document a session folder opens on: summary.md; for a review without
 *  one, its report.md. Null when the folder holds neither. */
function sessionMainFile(parent: SessionParent, absDir: string): string | null {
  if (fs.existsSync(path.join(absDir, "summary.md"))) return "summary.md";
  if (parent.kind === "review" && fs.existsSync(path.join(absDir, "report.md"))) return "report.md";
  return null;
}

/** The README a session's parent is read from: the mission's or initiative's
 *  README, or the meta index for meta sessions and reviews. */
function parentReadme(parent: SessionParent): string {
  return `${parent.home}/README.md`;
}

/** The other markdown files in a session folder (`sessionRel` is content-relative). */
export function listSessionSiblings(sessionRel: string, mainFile = "summary.md"): SessionSibling[] {
  const dir = path.join(CONTENT_ROOT, ...sessionRel.split("/"));
  const sibs: SessionSibling[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    if (entry.name === mainFile) continue;
    sibs.push({
      filename: entry.name,
      id: `${sessionRel}/${entry.name}`,
    });
  }
  return sibs;
}

/** The sessions under the given parents, newest first. */
function sessionsOf(parents: SessionParent[]): MissionSession[] {
  const out: MissionSession[] = [];
  for (const parent of parents) {
    const sessionsDir = path.join(CONTENT_ROOT, ...parent.sessions.split("/"));
    if (!fs.existsSync(sessionsDir)) continue;
    for (const entry of fs.readdirSync(sessionsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith("_")) continue;
      const main = sessionMainFile(parent, path.join(sessionsDir, entry.name));
      if (!main) continue;
      const rel = `${parent.sessions}/${entry.name}`;
      const mainPath = path.join(sessionsDir, entry.name, main);
      const raw = fs.readFileSync(mainPath, "utf8");
      let data: Record<string, unknown> = {};
      let content = raw;
      try {
        ({ data, content } = parseFrontmatter(raw) as { data: Record<string, unknown>; content: string });
      } catch {}
      const card = deriveCard(content);
      const stat = fs.statSync(mainPath);
      out.push({
        id: `${rel}/${main}`,
        session: entry.name,
        title: (data.title as string) || card.h1 || entry.name,
        summary: (data.summary as string) || card.lead || "",
        date: normalizeDate(data.date) || extractDateFromName(entry.name),
        mtime: stat.mtimeMs,
        siblings: listSessionSiblings(rel, main),
      });
    }
  }
  out.sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.mtime - a.mtime);
  return out;
}

export function missionSessions(missionSlug: string): MissionSession[] {
  return sessionsOf([MISSION_HOME(missionSlug)]);
}

export function initiativeSessions(initiativeSlug: string): MissionSession[] {
  return sessionsOf([INITIATIVE_HOME(initiativeSlug)]);
}

/** Meta sessions and reviews together: what the meta index (meta/README.md) lists. */
export function metaSessions(): MissionSession[] {
  return sessionsOf(META_PARENTS);
}

/** Parent, older/newer and sibling files of the session `id` is in (any file in
 *  the folder), or null when the path is not inside a session folder. */
export function sessionContext(id: string): SessionContext | null {
  const at = parseSessionPath(id);
  if (!at) return null;
  // Meta sessions and reviews page through each other, like the meta index lists them.
  const all = sessionsOf(at.parent.kind === "meta" || at.parent.kind === "review" ? META_PARENTS : [at.parent]);
  const idx = all.findIndex((s) => s.id.startsWith(`${at.rel}/`));
  const parentReadmePath = parentReadme(at.parent);
  let parent: SessionContextParent | null = null;
  const absParent = path.join(CONTENT_ROOT, parentReadmePath);
  if (fs.existsSync(absParent)) {
    const raw = fs.readFileSync(absParent, "utf8");
    let data: Record<string, unknown> = {};
    let content = raw;
    try {
      ({ data, content } = parseFrontmatter(raw) as { data: Record<string, unknown>; content: string });
    } catch {}
    const card = deriveCard(content);
    parent = {
      id: parentReadmePath,
      slug: at.parent.slug,
      status: (data.status as string) || null,
      title: (data.title as string) || card.h1 || at.parent.slug,
    };
  }
  // all is sorted newest-first. "Prev" chronologically is later in the list.
  const newer = idx > 0 ? all[idx - 1] : null;
  const older = idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null;
  let siblings: SessionSibling[] = [];
  if (idx >= 0) siblings = all[idx].siblings;
  else {
    try {
      siblings = listSessionSiblings(at.rel, path.posix.basename(id));
    } catch {
      siblings = [];
    }
  }
  return { parent, prev: older, next: newer, siblings };
}

const WIKI_RE = /\[\[([^\]|\n]+?)(?:\|[^\]\n]+)?\]\]/g;

// Frontmatter link values arrive in several shapes. YAML reads an unquoted
// `superseded_by: [[foo]]` as a nested array [["foo"]], a quoted one as the
// string "[[foo]]", and people also write a bare id or slug, or a list of any
// of these. Flatten all of them to plain names.
export function linkNames(value: unknown): string[] {
  const out: string[] = [];
  const visit = (v: unknown): void => {
    if (v == null) return;
    if (Array.isArray(v)) {
      v.forEach(visit);
      return;
    }
    if (typeof v !== "string" && typeof v !== "number") return;
    const s = String(v).trim();
    const wiki = [...s.matchAll(WIKI_RE)].map((m) => m[1].trim());
    if (wiki.length) out.push(...wiki);
    else if (s) out.push(s.split("|")[0].trim());
  };
  visit(value);
  return [...new Set(out.filter(Boolean))];
}

// Name -> item. The exact id first (a frontmatter value is often a path), then
// the folder's README for a path written without the file, then the same
// slug/title lookup [[wiki-links]] use.
function resolveName(name: string, idx: LinkIndex): LinkItem | null {
  const clean = name.replace(/^\.?\//, "").replace(/\/$/, "");
  return idx.itemsById.get(clean) || idx.itemsById.get(`${clean}/README.md`) || resolveWikiLink(clean);
}

function toRef(name: string, item: LinkItem | null): LinkRef {
  return {
    name,
    id: item ? item.id : null,
    kind: item && item.kind ? String(item.kind) : null,
    title: item ? String(item.title || item.id) : name,
    date: item && item.date ? String(item.date) : "",
    status: item && item.status ? String(item.status) : null,
  };
}

interface SupersedeIndex {
  // id -> ids of the documents it is superseded by / supersedes, from both sides.
  by: Map<string, Set<string>>;
  replaces: Map<string, Set<string>>;
  // Names in a document's own frontmatter that resolve to nothing. Kept so the
  // banner still says "superseded by <name>" when the newer note is not written
  // yet, or was renamed.
  unresolvedBy: Map<string, string[]>;
  unresolvedReplaces: Map<string, string[]>;
}

// Keyed on the link-index object, so this is rebuilt exactly when the link index
// is (its short TTL), never per render. readDoc is mtime-cached, so a rebuild
// costs a stat per document rather than a re-parse.
const supersedeCache = new WeakMap<LinkIndex, SupersedeIndex>();

function getSupersedeIndex(idx: LinkIndex): SupersedeIndex {
  const cached = supersedeCache.get(idx);
  if (cached) return cached;
  const built: SupersedeIndex = {
    by: new Map(),
    replaces: new Map(),
    unresolvedBy: new Map(),
    unresolvedReplaces: new Map(),
  };
  const add = (m: Map<string, Set<string>>, key: string, val: string): void => {
    if (key === val) return;
    if (!m.has(key)) m.set(key, new Set());
    m.get(key)!.add(val);
  };
  const addName = (m: Map<string, string[]>, key: string, name: string): void => {
    m.set(key, [...(m.get(key) || []), name]);
  };
  for (const it of idx.itemsById.values()) {
    const abs = safeResolveItem(it.id);
    const doc = abs ? readDoc(abs) : null;
    if (!doc) continue;
    const fm = doc.data;
    if (fm.superseded_by == null && fm.supersedes == null) continue;
    for (const name of linkNames(fm.superseded_by)) {
      const target = resolveName(name, idx);
      if (target) {
        add(built.by, it.id, target.id);
        add(built.replaces, target.id, it.id);
      } else addName(built.unresolvedBy, it.id, name);
    }
    for (const name of linkNames(fm.supersedes)) {
      const target = resolveName(name, idx);
      if (target) {
        add(built.replaces, it.id, target.id);
        add(built.by, target.id, it.id);
      } else addName(built.unresolvedReplaces, it.id, name);
    }
  }
  supersedeCache.set(idx, built);
  return built;
}

export function supersedeInfo(id: string): SupersedeInfo | undefined {
  const idx = getLinkIndex();
  const sx = getSupersedeIndex(idx);
  const refs = (ids: Set<string> | undefined, unresolved: string[] | undefined): LinkRef[] => [
    ...[...(ids || [])].map((t) => toRef(t, idx.itemsById.get(t) || null)),
    ...(unresolved || []).map((n) => toRef(n, null)),
  ];
  const supersededBy = refs(sx.by.get(id), sx.unresolvedBy.get(id));
  const supersedes = refs(sx.replaces.get(id), sx.unresolvedReplaces.get(id));
  if (!supersededBy.length && !supersedes.length) return undefined;
  // Newest successor first: when a note was replaced twice, the latest is the one to read.
  supersededBy.sort((a, b) => b.date.localeCompare(a.date));
  return { supersededBy, supersedes };
}

// Every document this one links to, in reading order: [[wiki-links]] (broken
// ones included, under the name as written), then relative markdown links,
// which the link index has already resolved. Body only, like the link index.
export function outgoingLinks(id: string): LinkRef[] {
  const idx = getLinkIndex();
  const abs = safeResolveItem(id);
  const doc = abs ? readDoc(abs) : null;
  if (!doc) return [];
  const seen = new Set<string>();
  const out: LinkRef[] = [];
  // Code is not rendered as links, so a `[[name]]` written as an example inside
  // backticks would otherwise be listed here as a broken link.
  const prose = doc.content.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  for (const m of prose.matchAll(WIKI_RE)) {
    const name = m[1].trim();
    const item = resolveWikiLink(name);
    const key = item ? item.id : `broken:${name.toLowerCase()}`;
    if (seen.has(key) || item?.id === id) continue;
    seen.add(key);
    out.push(toRef(name, item));
  }
  for (const t of idx.outbound.get(id) || []) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(toRef(t, idx.itemsById.get(t) || null));
  }
  return out;
}

/** The document's `sources:`, each resolved: a path or link opens its item; a
 *  problem (missing, out of range, changed since cited) is named. */
function sourceRefs(id: string): SourceRef[] | undefined {
  const abs = safeResolveItem(id);
  const doc = abs ? readDoc(abs) : null;
  const entries = parseSources(doc?.data?.sources);
  if (!entries.length) return undefined;
  return entries.map((e) => {
    const check = resolveSource(CONTENT_ROOT, e, { linkExists: (name) => resolveWikiLink(name) !== null });
    const ref: SourceRef = { kind: e.kind, label: e.kind === "link" ? `[[${e.value}]]` : e.value };
    if (e.kind === "path" && check.problem !== "missing" && check.problem !== "outside") ref.itemId = e.value;
    if (e.kind === "link") ref.itemId = resolveWikiLink(e.value)?.id;
    if (e.kind === "url") ref.href = e.value;
    if (Array.isArray(e.lines)) ref.lines = e.lines[0] === e.lines[1] ? String(e.lines[0]) : e.lines.join("-");
    if (e.note) ref.note = e.note;
    if (!check.ok) ref.problem = check.detail ?? check.problem ?? "does not resolve";
    return ref;
  });
}

/** Items under vault/ and intel/ (lessons included) whose `sources:` point at `id`. */
function citedBy(id: string, idx: LinkIndex): BacklinkItem[] {
  const out: BacklinkItem[] = [];
  for (const it of idx.itemsById.values()) {
    if (it.id === id || !/^(vault|intel)\//.test(it.id)) continue;
    const abs = safeResolveItem(it.id);
    const doc = abs ? readDoc(abs) : null;
    const hit = parseSources(doc?.data?.sources).some((e) => (e.kind === "path" && e.value === id) || (e.kind === "link" && resolveWikiLink(e.value)?.id === id));
    if (hit) out.push({ id: it.id, kind: it.kind as string, title: (it.title as string) || "", summary: (it.summary as string) || "", date: (it.date as string) ?? null });
  }
  return out;
}

export function buildRenderExtras(id: string): RenderExtras {
  const classification = classifyItem(id);
  const backlinkItems: BacklinkItem[] = getBacklinks(id).map((it) => ({
    id: it.id,
    kind: it.kind as string,
    title: (it.title as string) || "",
    summary: (it.summary as string) || "",
    date: (it.date as string) ?? null,
  }));
  const cited = citedBy(id, getLinkIndex());
  const base: RenderExtrasBase = {
    backlinks: backlinkItems,
    outgoing: outgoingLinks(id),
    supersede: supersedeInfo(id),
    sources: sourceRefs(id),
    citedBy: cited.length ? cited : undefined,
  };
  if (!classification) return base;
  // Classification is a flat interface (not a discriminated union), so TS doesn't
  // narrow slug/mission/session off the kind check — but the runtime guarantees
  // them for these kinds. Cast at the call site.
  if (classification.kind === "mission") {
    return { ...base, sessions: missionSessions(classification.slug as string) };
  }
  if (classification.kind === "initiative") {
    return { ...base, sessions: initiativeSessions(classification.slug as string) };
  }
  // The meta index lists Dodd's own sessions and reviews, as a mission lists its sessions.
  if (classification.kind === "doc" && classification.area === "meta-index") {
    return { ...base, sessions: metaSessions() };
  }
  if (classification.kind === "session" || classification.kind === "review") {
    // The parent comes from the path, so a meta session (no `mission` field) works too.
    const ctx = sessionContext(id);
    return ctx ? { ...base, ...ctx } : base;
  }
  return base;
}
