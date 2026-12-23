// No page uses this any more: the Context tab reads through lib/data/project-context.ts. It stays until services/mcp/src/project-context.selftest.ts no longer checks it.

import { join } from "node:path";
import { loadTaskSettings } from "@dodd/tasks";
import { createProjectContextService, ProjectContextError, type ProjectIdentity, type SourceDescriptor, type KnowledgeRead, type ProjectRelationship, type ProjectUpdateSummary } from "@dodd/project-context";

/** A mission or other folder with its README and session summaries. */
export interface SourceGroup { key: string; title: string; latest?: string; items: SourceDescriptor[] }
export interface PreviewEntry { source: SourceDescriptor; lead: string; excerpt: string; totalChars: number; truncated: boolean }
/** How the selected source is shown: formatted whole, or raw in parts (or whole). */
export interface ReadView { mode: "formatted" | "raw"; all: boolean; offset: number; end: number; totalChars: number; nextOffset: number | null; prevOffset: number | null; fullText?: string }
/** Raw view part size; the formatted view and "Show all" load the whole source. */
export const READ_PART = 8000;
export interface InspectorSetup { registryPresent: boolean; discovery: "frontmatter" | "off"; areas: string[]; listed: number; tagged: number; rooted: number }

export interface InspectorData {
  projects: { key: string; name: string }[];
  project?: ProjectIdentity;
  sources: SourceDescriptor[];
  groups: SourceGroup[];
  shared: SourceDescriptor[];
  totalSources: number;
  setup?: InspectorSetup;
  evidence: { source: SourceDescriptor; excerpt: string }[];
  preview: PreviewEntry[];
  readView?: ReadView;
  omitted: number;
  unavailable: SourceDescriptor[];
  relationships: ProjectRelationship[];
  proposals: ProjectUpdateSummary[];
  proposalsTotal: number;
  read?: KnowledgeRead;
  warnings: string[];
  error?: string;
}

const groupKey = (p: string) => p.includes("/sessions/") ? p.slice(0, p.indexOf("/sessions/")) : p.endsWith("/README.md") ? p.slice(0, -"/README.md".length) : p;
const newest = (a?: string, b?: string) => (b ?? "").localeCompare(a ?? "");

/** Owned sources by folder: README first, then sessions newest first; folders by latest change. */
export function groupSources(sources: SourceDescriptor[]): SourceGroup[] {
  const groups = new Map<string, SourceGroup>();
  for (const source of sources) {
    const folder = groupKey(source.path);
    const key = source.rootId ? `${source.rootId}/${folder}` : folder;
    const group = groups.get(key) ?? { key, title: folder.split("/").pop() ?? folder, items: [] };
    if (source.path === `${folder}/README.md`) group.title = source.title;
    if (newest(group.latest, source.modifiedAt) > 0) group.latest = source.modifiedAt;
    group.items.push(source);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.items.sort((a, b) => Number(b.path.endsWith("/README.md")) - Number(a.path.endsWith("/README.md")) || b.path.localeCompare(a.path));
  return [...groups.values()].sort((a, b) => newest(a.latest, b.latest) || a.title.localeCompare(b.title));
}

/** First line of prose in an excerpt: not a heading, rule, table or blank. */
export function leadOf(excerpt: string): string {
  // Skip headings, rules, tables, fences and short "Status: draft" metadata lines.
  const plainOf = (l: string) => l.replace(/^>\s*/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
  const plain = excerpt.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(#|---|\||```)/.test(l)).map(plainOf)
    .find((l) => l && !/^[A-Z][A-Za-z /-]{0,24}:\s/.test(l)) ?? "";
  return plain.length > 220 ? `${plain.slice(0, 219)}…` : plain;
}

/** Read-only view model, shared by the server page and hermetic checks. */
export function loadProjectInspector(workspaceRoot: string, input: { project?: string; query?: string; wholeWord?: boolean; sourceId?: string; view?: "formatted" | "raw"; offset?: number; all?: boolean }): InspectorData {
  const data: InspectorData = { projects: [], sources: [], groups: [], shared: [], totalSources: 0, evidence: [], preview: [], omitted: 0, unavailable: [], relationships: [], proposals: [], proposalsTotal: 0, warnings: [] };
  try {
    const settings = loadTaskSettings(join(workspaceRoot, "content"));
    if (settings.error) throw new Error("invalid settings");
    data.projects = settings.projects.map(({ key, name }) => ({ key, name }));
    if (!input.project?.trim()) return data;
    const service = createProjectContextService({ workspaceRoot });
    const detail = service.get(input.project);
    data.project = detail.project;
    data.sources = detail.sources;
    data.totalSources = detail.totalSources;
    data.relationships = detail.relationships;
    data.setup = { registryPresent: detail.registryPresent, discovery: detail.discovery, areas: detail.areas,
      listed: detail.sources.filter((s) => s.origin === "registry").length, tagged: detail.sources.filter((s) => s.origin === "frontmatter").length,
      rooted: detail.sources.filter((s) => s.origin === "project_root").length };
    if (detail.discoveryTruncated) data.warnings.push("Source discovery reached a limit or an unreadable folder. Some project documents may be missing from this view.");
    if (detail.sourcesTruncated) data.warnings.push(`Showing ${detail.sources.length} of ${detail.totalSources} sources.`);
    if (detail.relationshipsTruncated) data.warnings.push("Some relationship records are omitted from this bounded view.");
    if (detail.project.status === "legacy") data.warnings.push("This historical project label has no registered knowledge access.");
    if (input.sourceId) {
      const mode = input.view === "raw" ? "raw" : "formatted", whole = mode === "formatted" || input.all === true;
      const start = whole ? 0 : Math.min(1024 * 1024, Math.max(0, Math.floor(Number.isFinite(input.offset) ? input.offset! : 0)));
      const first = service.read({ project: detail.project.key, sourceId: input.sourceId, maxChars: whole ? 16000 : READ_PART, offset: start });
      data.read = first;
      let fullText: string | undefined, next = first.nextOffset;
      if (whole) {
        // A person on the local dashboard sees the whole source (at most 1 MiB),
        // read in service-sized pages; a change between pages stops the read.
        fullText = first.text;
        while (next !== null) {
          const page = service.read({ project: detail.project.key, sourceId: input.sourceId, maxChars: 16000, offset: next });
          if (page.source.provenance?.digest !== first.source.provenance?.digest) { data.warnings.push("The source changed while it was being read; reload to see the current version."); break; }
          fullText += page.text; next = page.nextOffset;
        }
      }
      const end = whole ? first.totalChars : start + first.text.length;
      data.readView = { mode, all: whole, offset: whole ? 0 : start, end, totalChars: first.totalChars, fullText,
        nextOffset: whole ? null : first.nextOffset, prevOffset: whole || start === 0 ? null : Math.max(0, start - READ_PART) };
    } else {
      const context = service.context({ project: detail.project.key, query: input.query?.trim() || undefined, maxChars: 8000, wholeWord: input.wholeWord });
      data.unavailable = context.unavailable;
      if (context.mode === "overview") {
        data.preview = context.results.map((r) => ({ source: r.source, lead: leadOf(r.excerpt), excerpt: r.excerpt, totalChars: r.totalChars, truncated: r.truncated }));
        data.omitted = context.omittedCount;
      } else {
        data.evidence = context.results;
        if (context.truncated || context.unavailableTruncated) data.warnings.push("These results are bounded; some matches or status records were omitted.");
      }
    }
    const loaded = new Map([...data.preview.map((e) => e.source), ...data.evidence.map((e) => e.source), ...data.unavailable, ...(data.read ? [data.read.source] : [])].map((source) => [source.id, source]));
    data.sources = data.sources.map((source) => ({ ...source, ...loaded.get(source.id), modifiedAt: source.modifiedAt }));
    data.shared = data.sources.filter((s) => s.shared);
    data.groups = groupSources(data.sources.filter((s) => !s.shared));
    if (detail.project.status === "registered") {
      // One listing for every project (listUpdates per project took 0.2 to 8 s here and blocks the process); each summary
      // carries the files it concerns and a set's receipt, which the source reader and the open/closed split need.
      const all = service.listAllUpdates({ limit: 500 });
      const mine = all.updates.filter((u) => u.project === detail.project.key);
      data.proposals = mine.slice(0, 50); data.proposalsTotal = mine.length;
      if (all.total > all.updates.length) data.warnings.push(`Proposals are listed newest first, ${all.updates.length} of ${all.total} across all projects; older ones for this project may be missing.`);
    }
    return data;
  } catch (error) {
    // Do not display raw parser, filesystem or unrelated-source details.
    return { ...data, sources: [], groups: [], shared: [], evidence: [], preview: [], unavailable: [], relationships: [], proposals: [], read: undefined,
      error: error instanceof ProjectContextError ? error.message : "Project knowledge could not be inspected. Check the workspace configuration." };
  }
}
