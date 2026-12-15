// The Overview registry: which tiles modules add to Overview, and which
// "Needs you" rules they add to the attention list.
//
// Same shape as lib/inbound-registry.ts. The code is two small, named sets
// that ship with the dashboard:
//
//   tiles  tickets | upcoming
//   rules  review-requests
//
// A module picks one and supplies the rest (title, order, the Inbound source or
// cache it reads, empty-state copy, the section's link). The core tiles
// (Missions, Reports, Jobs) and the core rules (jobs, investigations, reports)
// are not declared here: they are the core's own.
//
// A tile or rule that names an Inbound source which is not installed is
// dropped with a problem, rather than shown as a permanent empty state.
//
// Pure and dependency-free, like the Inbound registry.

export const TILES = ["tickets", "upcoming"] as const;

/** Tile names the core used to ship. A module that still declares one gets a plain "removed" problem instead of "unknown". */
const REMOVED_TILES: Record<string, string> = { "ci-health": "TeamCity support was removed from the core" };
export const RULES = ["provider", "review-requests"] as const;
export type TileId = (typeof TILES)[number];
export type RuleId = (typeof RULES)[number];

/** Tiles that read an Inbound source. */
const NEEDS_SOURCE: readonly TileId[] = ["tickets", "upcoming"];

export interface OverviewTileDecl {
  id: string;
  title: string;
  order?: number;
  tile: string;
  source?: string;
  /** Accepted so an old module still parses; no tile reads it. */
  cache?: string;
  emptyText?: string;
  action?: { label: string; href: string };
}

export interface OverviewTile {
  /** `<module>:<id>`, unique across modules. */
  key: string;
  module: string;
  title: string;
  order: number;
  tile: TileId;
  source?: string;
  emptyText?: string;
  action?: { label: string; href: string };
}

export interface AttentionRuleDecl {
  id: string;
  rule: string;
  source?: string;
}

export interface AttentionRule {
  /** `<module>:<id>`; also the attention item's id, e.g. "github:reviews". */
  key: string;
  module: string;
  rule: RuleId;
  source?: string;
}

export interface OverviewProblem {
  module: string;
  id?: string;
  message: string;
}

const isTile = (v: string): v is TileId => (TILES as readonly string[]).includes(v);
const isRule = (v: string): v is RuleId => (RULES as readonly string[]).includes(v);

export function resolveOverviewTiles(
  decls: { module: string; decl: OverviewTileDecl }[],
  inboundIds: string[],
): { tiles: OverviewTile[]; problems: OverviewProblem[] } {
  const tiles: OverviewTile[] = [];
  const problems: OverviewProblem[] = [];
  for (const { module, decl } of decls) {
    const at = { module, id: decl.id };
    const key = `${module}:${decl.id}`;
    if (!isTile(decl.tile)) {
      problems.push({ ...at, message: REMOVED_TILES[decl.tile] ? `tile '${decl.tile}' was removed: ${REMOVED_TILES[decl.tile]}; drop this tile from the module` : `unknown tile '${decl.tile}' (known: ${TILES.join(", ")})` });
      continue;
    }
    if (NEEDS_SOURCE.includes(decl.tile)) {
      if (!decl.source) {
        problems.push({ ...at, message: `tile '${decl.tile}' needs an Inbound source` });
        continue;
      }
      if (!inboundIds.includes(decl.source)) {
        problems.push({ ...at, message: `Inbound source '${decl.source}' is not installed` });
        continue;
      }
    }
    if (tiles.some((t) => t.key === key)) {
      problems.push({ ...at, message: `tile '${decl.id}' is declared twice` });
      continue;
    }
    tiles.push({ key, module, title: decl.title, order: decl.order ?? 100, tile: decl.tile, source: decl.source, emptyText: decl.emptyText, action: decl.action });
  }
  tiles.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  return { tiles, problems };
}

export function resolveAttentionRules(
  decls: { module: string; decl: AttentionRuleDecl }[],
  inboundIds: string[],
): { rules: AttentionRule[]; problems: OverviewProblem[] } {
  const rules: AttentionRule[] = [];
  const problems: OverviewProblem[] = [];
  for (const { module, decl } of decls) {
    const at = { module, id: decl.id };
    const key = `${module}:${decl.id}`;
    if (!isRule(decl.rule)) {
      problems.push({ ...at, message: `unknown attention rule '${decl.rule}' (known: ${RULES.join(", ")})` });
      continue;
    }
    if (!decl.source || !inboundIds.includes(decl.source)) {
      problems.push({ ...at, message: decl.source ? `Inbound source '${decl.source}' is not installed` : `rule '${decl.rule}' needs an Inbound source` });
      continue;
    }
    if (rules.some((r) => r.key === key)) {
      problems.push({ ...at, message: `rule '${decl.id}' is declared twice` });
      continue;
    }
    rules.push({ key, module, rule: decl.rule, source: decl.source });
  }
  return { rules, problems };
}
