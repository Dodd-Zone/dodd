// The Inbound tab vocabulary shared by the server page and the client tables.
//
// Deliberately its own module with no "use client" and no server imports: the
// server page builds the tab strip and validates ?tab= against it, while the
// tables that consume it are client components (they hold collapse and tree
// state). Which sources exist is decided on the server by the source registry
// (lib/data/inbound-sources.ts) and arrives here as data.
//
// There is no `all` source. Merging every source into one list is what made
// per-source columns and grouping impossible on the old page.

/** A source id, e.g. "github" or "jira". Sources come from module declarations. */
export type SourceId = string;

/** One tab: the source, its label, and the table that renders it. */
export interface SourceTab {
  table?: import("@dodd/core-lib/dashboard-table").DashboardTable;
  id: SourceId;
  label: string;
  renderer: string;
}

export function findTab(tabs: SourceTab[], v: unknown): SourceTab | undefined {
  return typeof v === "string" ? tabs.find((t) => t.id === v) : undefined;
}
