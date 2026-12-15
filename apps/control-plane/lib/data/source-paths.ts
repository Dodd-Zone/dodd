import "server-only";

// Where a lesson, a lesson candidate or an improvement idea came from, as the Lessons
// and Proposals pages show it: the stored path, the full path on this machine (for the
// copy and "show in Explorer" buttons) and, for a content file, its Library link.

import fs from "node:fs";
import path from "node:path";
import { memoryDirFor, parseSources, type QueueItem } from "@dodd/lessons";
import { WORKSPACE_ROOT } from "@/lib/config";
import { resolveWikiLink } from "@/lib/links";

export interface SourceRef {
  label: string;
  abs: string | null;
  href?: string;
  meta?: string | null;
}

const itemHref = (id: string) => `/library?item=${encodeURIComponent(id)}`;

/** A path relative to content/ (session logs, reports, lessons). */
export function contentRef(rel: string, meta?: string | null): SourceRef {
  return { label: rel, abs: path.join(WORKSPACE_ROOT, "content", rel), href: itemHref(rel), meta: meta ?? null };
}

/** "memory: <file>": the file in this workspace's Claude memory folder, when it is there. */
function memoryRef(label: string, memFile?: string): SourceRef {
  if (memFile) return { label, abs: memFile };
  const name = label.replace(/^memory:\s*/i, "").trim();
  const dir = memoryDirFor(WORKSPACE_ROOT);
  for (const f of [name, `${name}.md`]) {
    const p = path.join(dir, f);
    if (/^[\w.-]+$/.test(f) && !/^\.+$/.test(f) && fs.existsSync(p)) return { label, abs: p };
  }
  return { label, abs: null, meta: "not in this memory folder" };
}

/** A lesson candidate's source. */
export function candidateRef(item: QueueItem): SourceRef {
  if (item.source.kind === "memory" || /^memory:/i.test(item.source.path)) return { ...memoryRef(item.source.path, item.source.memFile), meta: item.source.date ?? null };
  return contentRef(item.source.path, item.source.date ?? null);
}

/** A lesson's `sources:` entries (paths, memories, wiki-links, URLs). */
export function lessonSourceRefs(sources: unknown): SourceRef[] {
  return parseSources(sources).map((s) => {
    if (s.kind === "path") return contentRef(s.value, s.note);
    if (s.kind === "url") return { label: s.value, abs: null, href: s.value };
    if (s.kind === "link") {
      const hit = resolveWikiLink(s.value);
      return { label: `[[${s.value}]]`, abs: hit ? path.join(WORKSPACE_ROOT, "content", hit.id) : null, href: hit ? itemHref(hit.id) : undefined };
    }
    if (/^memory:/i.test(s.value)) return memoryRef(s.value);
    return { label: s.value, abs: null };
  });
}
