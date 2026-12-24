/** Versioned JSON presentation contract. Packages own content; hosts own interactions. */

/** Icons a chip may name instead of its tone's icon (the host's icon set, a fixed list). */
export const DASHBOARD_ICONS = ["branch", "folder", "success", "warning", "error", "info", "clock", "link", "pin", "eye", "tag", "pipeline", "terminal", "task"] as const;
export type DashboardIcon = (typeof DASHBOARD_ICONS)[number];

export interface DashboardCell {
  text: string;
  kind?: "text" | "link" | "chip" | "age";
  href?: string;
  /** `running` is a chip for what still runs. A dashboard from before the redesign refuses a table with it, so a pack that
   *  sends it asks for the release that has it (`host.core`). A chip "running" with the tone `warn` is drawn the same. */
  tone?: "ok" | "warn" | "danger" | "running";
  quiet?: boolean;
  /** A chip's icon; without it a toned chip shows its tone's icon. */
  icon?: DashboardIcon;
  /** The tooltip: the full value of a cell that shows a shortened one (a path's last folders).
   *  Without it a `mono` text cell and a link show their own text. */
  title?: string;
}

/**
 * A row's detail, drawn by the host as the open record beside the list.
 * Data only: facts are cells, blocks are plain text, commands are copied, never run.
 */
export interface DashboardDetail {
  title: string;
  /** One line under the title. */
  meta?: string;
  facts?: { label: string; cells: DashboardCell[] }[];
  /** Plain text sections; `mono` keeps line breaks and uses the code face. */
  blocks?: { heading: string; text: string; mono?: boolean }[];
  /** Commands to copy and run elsewhere. The page never runs them. */
  commands?: { label: string; text: string }[];
  note?: string;
}

export interface DashboardTable {
  version: 1;
  columns: { header: string; fill?: boolean; mono?: boolean; numeric?: boolean;
    dim?: boolean; optional?: boolean; hideWhenConstant?: boolean }[];
  filters: { id: string; label: string }[];
  empty: string;
  /** Keep the provider's row order instead of grouping by size and sorting newest first. */
  order?: "source";
  note?: string;
  items: Record<string, { group: string; sort: string; filters: string[]; cells: DashboardCell[][]; detail?: DashboardDetail }>;
}

/** A chip a provider shows on a task (task detail and Work rows). */
export interface DashboardTaskChip {
  label: string;
  tone?: "ok" | "warn" | "danger";
  icon?: DashboardIcon;
  /** The full text, shown as the chip's tooltip. */
  title?: string;
}
