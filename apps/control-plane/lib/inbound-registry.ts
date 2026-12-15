// The Inbound source registry: which sources exist, in what order, how each
// is read and which table renders it.
//
// A source is a declaration, not code. The code lives in two small, named
// sets that ship with the dashboard:
//
//   readers    how rows are obtained   gh-search | rows-file
//   renderers  which table shows them  provider | github
//
// A module picks a reader and a renderer and supplies the rest (id, label,
// order, cache file, the job that fills it). An unknown reader or renderer, a
// duplicate id or a cache path outside .dodd/cache is reported as an error
// for that one source; it never breaks the page or another source.
//
// Pure and dependency-free on purpose: no `server-only`, no path aliases, so a
// plain node script can exercise it.

export const READERS = ["provider", "gh-search", "rows-file"] as const;
export const RENDERERS = ["provider", "github"] as const;

/** Names the core used to ship. A module that still declares one gets a plain "removed" problem instead of "unknown". */
const REMOVED: Record<string, string> = {
  "teamcity-builds": "TeamCity support was removed from the core",
  "ci-tree": "TeamCity support was removed from the core",
};
const removedNote = (kind: string, name: string): string | undefined =>
  REMOVED[name] ? `${kind} '${name}' was removed: ${REMOVED[name]}; drop this source from the module` : undefined;
export type ReaderId = (typeof READERS)[number];
export type RendererId = (typeof RENDERERS)[number];

/** What a module declares for one Inbound source. */
export interface InboundSourceDecl {
  id: string;
  label: string;
  order?: number;
  reader: string;
  /** Cache file relative to .dodd/cache (rows-file). */
  cache?: string;
  renderer: string;
  /** Counts toward the combined feed and the nav badge. */
  feed?: boolean;
  /** The job that writes the cache, named in the "no cache yet" hint. */
  producer?: string;
  staleAfterHours?: number;
  /** "inbound" (a tab, the default) or "pulse" (health data, under the job table). */
  page?: string;
}

export type SourcePage = "inbound" | "pulse";

/** A declaration that passed validation, with defaults filled in. */
export interface InboundSource {
  id: string;
  label: string;
  order: number;
  reader: ReaderId;
  cache?: string;
  renderer: RendererId;
  feed: boolean;
  producer?: string;
  staleAfterHours: number;
  page: SourcePage;
  /** The module whose dodd.module.yaml declared it. */
  module: string;
}

export interface RegistryProblem {
  module: string;
  source?: string;
  message: string;
}

const isReader = (v: string): v is ReaderId => (READERS as readonly string[]).includes(v);
const isRenderer = (v: string): v is RendererId => (RENDERERS as readonly string[]).includes(v);

/** Relative, forward- or back-slashed, no absolute path and no '..' segment. */
export function isSafeCachePath(p: string): boolean {
  if (!p || /^([a-zA-Z]:|[\\/])/.test(p)) return false;
  return !p.split(/[\\/]/).some((seg) => seg === ".." || seg === "");
}

/** Validate declarations (in module order) and return them sorted by order, then id. */
export function resolveInboundSources(
  decls: { module: string; decl: InboundSourceDecl }[],
): { sources: InboundSource[]; problems: RegistryProblem[] } {
  const sources: InboundSource[] = [];
  const problems: RegistryProblem[] = [];
  for (const { module, decl } of decls) {
    const at = { module, source: decl.id };
    if (!isReader(decl.reader)) {
      problems.push({ ...at, message: removedNote("reader", decl.reader) ?? `unknown reader '${decl.reader}' (known: ${READERS.join(", ")})` });
      continue;
    }
    if (!isRenderer(decl.renderer)) {
      problems.push({ ...at, message: removedNote("renderer", decl.renderer) ?? `unknown renderer '${decl.renderer}' (known: ${RENDERERS.join(", ")})` });
      continue;
    }
    if (decl.reader !== "gh-search" && decl.reader !== "provider" && !decl.cache) {
      problems.push({ ...at, message: `reader '${decl.reader}' needs a cache file` });
      continue;
    }
    if (decl.cache && !isSafeCachePath(decl.cache)) {
      problems.push({ ...at, message: `cache '${decl.cache}' must be a relative path inside .dodd/cache` });
      continue;
    }
    if (decl.page !== undefined && decl.page !== "inbound" && decl.page !== "pulse") {
      problems.push({ ...at, message: `unknown page '${decl.page}' (known: inbound, pulse)` });
      continue;
    }
    const dup = sources.find((s) => s.id === decl.id);
    if (dup) {
      problems.push({ ...at, message: `source id '${decl.id}' is already declared by module '${dup.module}'; the first one wins` });
      continue;
    }
    sources.push({
      id: decl.id,
      label: decl.label,
      order: decl.order ?? 100,
      reader: decl.reader,
      cache: decl.cache,
      renderer: decl.renderer,
      feed: decl.feed ?? true,
      producer: decl.producer,
      staleAfterHours: decl.staleAfterHours ?? 6,
      page: decl.page === "pulse" ? "pulse" : "inbound",
      module,
    });
  }
  sources.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return { sources, problems };
}
