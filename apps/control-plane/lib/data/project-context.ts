// What agents are given of a project (@dodd/project-context), as its Context tab shows it: its sources, what a search finds in them, the
// projects it is related to, and one source in full. It only reads. Pinned by scripts/project-context-tab.selftest.ts.

import path from "node:path";
import { parseFrontmatter, splitFrontmatter } from "@dodd/core-lib/frontmatter";
import { createProjectContextService, ProjectContextError, type ProjectContextService, type ProjectRelationship, type SourceDescriptor, type SourceStatus } from "@dodd/project-context";
import { contextHeads } from "@/lib/data/context-heads";
import { keepUpdates, keptUpdates } from "@/lib/data/kept-updates";
import { loadTaskSettings } from "@dodd/tasks";
import { cutAtWord, plainWords, plainWordsOfCut } from "@dodd/tasks/excerpt";
import type { PageError } from "@/lib/pages/page-view";

export interface ContextSource {
  id: string;
  title: string;
  /** Another project's, or everybody's. */
  shared: boolean;
  /** The project names it as one of its main ones. */
  main: boolean;
  at: string | null;
  /** Why it can't be shown, in two or three words. */
  trouble: string | null;
}
export interface FoundSource extends ContextSource {
  /** What stands around the match. */
  words: string;
}
export interface RelatedProject { key: string; name: string | null; why: string }

export interface ProjectKnowledge {
  purpose: string | null;
  /** Folders of the workspace that a source may come from. */
  folders: string[];
  /** A document whose header names the project is a source, too. */
  byHeader: boolean;
  /** Newest first. */
  sources: ContextSource[];
  /** More than `sources` holds, where the list ends early. */
  total: number;
  /** null: nothing is searched. */
  found: { rows: FoundSource[]; total: number } | null;
  related: RelatedProject[];
  /** How many `related` leaves out. */
  moreRelated: number;
  /** What could not be read, by name. */
  unread: PageError[];
}

export interface SourceText extends ContextSource {
  /** content/<path>, or its folder's name and the path in there. */
  path: string;
  /** Its address in the Library; null for a file outside of content/. */
  library: string | null;
  owner: string;
  origin: string;
  /** What is wrong with it, as a sentence. */
  why: string | null;
  text: string;
  /** The text without its header, and what the header says. */
  body: string;
  fields: { name: string; value: unknown }[];
  digest: string | null;
  review: string | null;
}

const PAGE = 16_000;
/** How long a piece of a text the search gives; a shorter one goes to the end of the text. */
const EXCERPT = 320;
/** `not_read` and `ready` are no trouble. */
const TROUBLE: Partial<Record<SourceStatus, [short: string, why: string]>> = {
  missing: ["File missing", "The file is not there any more. Take the source out of project-context.yaml, or put the file back."],
  denied: ["Can't be opened", "The file can't be opened, or stands outside of the folders that may be read."],
  unsupported: ["Not a text file", "Only .md and .txt files can be a source."],
  too_large: ["Too large", "The file is over 1 MB, and a source may not be larger."],
  invalid_text: ["Not a text file", "The file is not UTF-8 text."],
  budget_exceeded: ["Not searched", "The search ended before this source, because the ones before it are large."],
  changed_during_read: ["Just changed", "The file changed while it was read. Retry."],
};
const ORIGIN: Record<SourceDescriptor["origin"], string> = { registry: "Listed in project-context.yaml", frontmatter: "Its own header names the project", project_root: "In a folder of the project" };
const REVIEWED: Record<string, string> = { fresh: "Reviewed, and the review still counts", stale: "Its review is out of date", changed: "Changed since its review" };

const sourceOf = (s: SourceDescriptor): ContextSource => ({ id: s.id, title: s.title, shared: s.shared, main: s.relation === "primary", at: s.modifiedAt ?? s.provenance?.modifiedAt ?? null, trouble: TROUBLE[s.status]?.[0] ?? null });
const newestFirst = (a: ContextSource, b: ContextSource) => (b.at ?? "").localeCompare(a.at ?? "") || a.title.localeCompare(b.title);
/** The header of a file, or the end of it, where the piece begins inside. */
const HEADER = /^---\n[\s\S]*?\n---(?:\n|$)/, HEADER_END = /^[^\n]*\n(?:[\w-]+:[^\n]*\n|\s+\S[^\n]*\n|- [^\n]*\n)+---(?:\n|$)/;

/** What stands around a match, in plain words: without the file's header, and without its title, which the row has already. */
export function wordsAround({ excerpt, offset }: { excerpt: string; offset: number }, title: string, query: string): string {
  const all = excerpt.replace(/\r\n/g, "\n"), rest = all.replace(offset ? HEADER_END : HEADER, "");
  // A list above a line in the middle of a text looks like the end of a header, too: what holds the match stays.
  const text = (offset && !rest.toLowerCase().includes(query.toLowerCase()) ? all : rest).trimStart()
    .replace(/^# +(.*)(?:\n|$)/, (line, name: string) => (name.trim() === title ? "" : line)).replace(/^[\s|:-]+$/gm, "").replace(/\|/g, " ");
  const words = cutAtWord(excerpt.length < EXCERPT ? plainWords(text) : plainWordsOfCut(text), 200);
  return offset && words ? `…${words}` : words;
}

function whyRelated({ from, type, note }: ProjectRelationship, key: string): string {
  if (note) return note;
  if (type === "depends_on") return from === key ? `${key} depends on it` : `Depends on ${key}`;
  return type === "shares_infrastructure" ? "Shares servers or services" : "Related";
}

/** The knowledge service has one code for several files, and which one it means stands only in its words. These are the ones that don't name the
 *  file; the others pass as they are, because a guess would send the reader to a file that is fine. */
const FILES: [says: RegExp, file: string][] = [
  [/^(project-context\.yaml must|An alias may not|Source IDs must|exceptProjects applies|A primary source must|Relationships must)/, "project-context.yaml can't be opened, is damaged, or names a project that doesn't exist."],
  [/^The private machine registry/, ".dodd/machine.yaml can't be opened or is damaged."],
  [/^The workspace content visibility policy/, "dodd.config.yaml can't be opened or is damaged."],
  [/^Task project settings/, "content/tasks/settings.yaml can't be opened or is damaged."],
];
function said(error: unknown): Error {
  if (!(error instanceof ProjectContextError)) return error as Error;
  if (error.code !== "registry_invalid" && error.code !== "settings_invalid") return new Error(error.message);
  return new Error(`${FILES.find(([says]) => says.test(error.message))?.[1] ?? error.message} Correct it, then retry.`);
}

export function readKnowledge(root: string, key: string, { query = "", wholeWord = false }: { query?: string; wholeWord?: boolean } = {}): ProjectKnowledge {
  try {
    const service = createProjectContextService({ workspaceRoot: root, heads: contextHeads });
    const { project, sources, totalSources, areas, relationships, totalRelationships, discovery, discoveryTruncated, unresolvedPrimary = [] } = service.get(key);
    const names = new Map(loadTaskSettings(path.join(root, "content")).projects.map((p) => [p.key, p.name]));
    const unread: PageError[] = [];
    if (discoveryTruncated) unread.push({ name: "Sources", reason: "A folder can't be opened, or there are more documents than are looked through. Which ones are missing here isn't known." });
    for (const id of unresolvedPrimary) unread.push({ name: id, reason: "project-context.yaml names it as a main source, but this project can't see it." });
    let found: ProjectKnowledge["found"] = null;
    /** The list only looks whether a file is there. The search reads it, and what it finds out goes on the row, too. */
    const unreadable = new Map<string, SourceStatus>();
    if (query) {
      const hits = service.search({ project: key, query: query.slice(0, 500), wholeWord, limit: 50, maxChars: PAGE });
      found = { rows: hits.results.map((hit) => ({ ...sourceOf(hit.source), words: wordsAround(hit, hit.source.title, query) })), total: hits.totalMatches };
      unread.push(...hits.unavailable.map((s) => ({ name: s.title, reason: TROUBLE[s.status]?.[1] ?? "It can't be read." })));
      for (const s of hits.unavailable) unreadable.set(s.id, s.status);
      const more = hits.unavailableCount - hits.unavailable.length;
      if (more > 0) unread.push({ name: `${more} more`, reason: "They can't be read either." });
    }
    return {
      purpose: project.purpose || project.description || null, folders: areas, byHeader: discovery === "frontmatter", moreRelated: totalRelationships - relationships.length, sources: sources.map((s) => sourceOf({ ...s, status: unreadable.get(s.id) ?? s.status })).sort(newestFirst), total: totalSources, found, unread,
      related: relationships.map((r) => {
        const other = r.from === key ? r.to : r.from;
        return { key: other, name: names.get(other) ?? null, why: whyRelated(r, key) };
      }),
    };
  } catch (error) {
    throw said(error);
  }
}

/** The knowledge updates that may still wait, for readReviewInput: what was decided isn't read again. */
export const openUpdates = (root: string): Pick<ProjectContextService, "listAllUpdates"> =>
  ({ listAllUpdates: (args) => {
    const kind = `open ${JSON.stringify(args ?? {})}`, startedAt = Date.now();
    return keptUpdates(root, kind) ?? keepUpdates(root, kind, createProjectContextService({ workspaceRoot: root, heads: contextHeads }).listAllUpdates({ ...args, open: true }), startedAt);
  } });

/** One source in full; null where the project has none of this name. */
export function readSource(root: string, key: string, id: string): SourceText | null {
  try {
    const service = createProjectContextService({ workspaceRoot: root, heads: contextHeads });
    let first, text;
    // A file that changes between two parts is read once more from its start.
    for (let again = 0; ; again += 1) {
      first = service.read({ project: key, sourceId: id, maxChars: PAGE });
      text = first.text;
      let next = first.nextOffset, same = true;
      while (next !== null && same) {
        const part = service.read({ project: key, sourceId: id, maxChars: PAGE, offset: next });
        same = part.source.provenance?.digest === first.source.provenance?.digest;
        text += part.text;
        next = part.nextOffset;
      }
      if (same) break;
      if (again) throw new Error("The file changed while it was read. Retry.");
    }
    const { source } = first;
    const trouble = TROUBLE[source.status];
    let fields: SourceText["fields"] = [];
    const header = splitFrontmatter(text);
    // A header that is no YAML is still in Raw.
    if (header) try { fields = Object.entries(parseFrontmatter(text).data).map(([name, value]) => ({ name, value })); } catch { /* as it is */ }
    const freshness = source.provenance?.freshness;
    return {
      ...sourceOf(source), path: `${source.rootId ?? "content"}/${source.path}`, library: source.rootId ? null : `/library?item=${encodeURIComponent(source.path)}`,
      owner: source.owner, origin: ORIGIN[source.origin], why: trouble?.[1] ?? null, text, body: header?.body ?? text, fields,
      digest: source.provenance?.digest ?? null, review: (freshness && REVIEWED[freshness]) ?? null,
    };
  } catch (error) {
    if (error instanceof ProjectContextError && error.code === "source_unavailable") return null;
    throw said(error);
  }
}
