// The Inbound tabs as the server page hands them to the client tables: no "use client" and no server imports. Which sources
// exist is decided on the server by the source registry (lib/inbound-registry.ts).

/** A source id, e.g. "github" or "jira". Sources come from module declarations. */
export type SourceId = string;

/** One tab: the source, its label, and its table. */
export interface SourceTab {
  table?: import("@dodd/core-lib/dashboard-table").DashboardTable;
  id: SourceId;
  label: string;
}
