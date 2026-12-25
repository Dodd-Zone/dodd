// The records of a source as the rows of a list (components/pulse/HealthSources.tsx): the table that a pack sends has columns, a row has a title,
// a few cells and an open record. What has no room in the row stands in the record, so nothing that the source sent is lost.
// Pure; pinned by scripts/provider-detail.selftest.ts.

import type { DashboardCell, DashboardDetail, DashboardTable } from "@dodd/core-lib/dashboard-table";
import type { InboundRow } from "@/lib/data/inbound";
import { ALL } from "./list-spec";

/** The most cells a row has beside its title, as in the package's Row. */
const MOST_CELLS = 8;

/** A day, or a time with its offset: what Time can read. Another text of an age cell stands as the source wrote it. */
export const INSTANT = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)? ?(Z|[+-]\d{2}:?\d{2}))?$/;

/** A check that still runs is no warning. `running` has a tone of its own; a pack from before it sends the word as a warning. */
export const isRunning = ({ kind, tone, text }: DashboardCell): boolean => kind === "chip" && (tone === "running" || (tone === "warn" && text.trim().toLowerCase() === "running"));

export interface SourceRow {
  /** "<source>:<key>": what the address holds. */
  id: string;
  source: string;
  /** The source's own group, such as a repository; "" for none. */
  group: string;
  title: string;
  /** What stands beside the title in the source's column for it. */
  beside: DashboardCell[];
  /** One entry for each column of the row. */
  cells: DashboardCell[][];
  /** The ids of the source's own filters that hold it. */
  filters: string[];
  detail: DashboardDetail;
}

/** What a source's own table calls a row: the cell of its `fill` column, which is the row's identity (or of its first one). */
export function nameIn(table: DashboardTable | undefined, key: string): string | undefined {
  const item = table?.items[key];
  const column = Math.max(0, table?.columns.findIndex((c) => c.fill) ?? 0);
  return item?.cells[column]?.map((cell) => cell.text).join(" ") || item?.detail?.title;
}

/** A source's filter in the address. "all" is the list's own word for every record. */
export const filterName = (id: string): string => (id === ALL ? "all-of-source" : id);

/** The sources' own filters. Two sources can use one id for different things: the choice then says both, because it finds the records of both. */
export function filterNames(tabs: readonly { table?: DashboardTable }[]): Record<string, string> {
  const labels = new Map<string, Set<string>>();
  for (const { table } of tabs) for (const f of table?.filters ?? []) if (f.id) labels.set(filterName(f.id), (labels.get(filterName(f.id)) ?? new Set()).add(f.label));
  return Object.fromEntries([...labels].map(([id, said]) => [id, [...said].join(" / ")]));
}

/** The order the source's table asks for: its own, or its largest groups first and inside one the newest. */
export function inOrder<R extends Pick<InboundRow, "key">>(rows: R[], table: DashboardTable | undefined): R[] {
  if (!table || table.order === "source") return rows;
  const items = table.items;
  const sizes = new Map<string, number>();
  for (const r of rows) if (items[r.key]) sizes.set(items[r.key]!.group, (sizes.get(items[r.key]!.group) ?? 0) + 1);
  return [...rows].sort((a, b) => {
    const x = items[a.key], y = items[b.key];
    if (!x || !y) return Number(!x) - Number(!y);
    return (sizes.get(y.group)! - sizes.get(x.group)!) || x.group.localeCompare(y.group) || y.sort.localeCompare(x.sort);
  });
}

/** A record has room for the whole value of a text, and for what another cell says only in its tooltip. */
const whole = ({ title, ...cell }: DashboardCell): DashboardCell[] => (!title || title === cell.text ? [cell] : (cell.kind ?? "text") === "text" ? [{ ...cell, text: title }] : [cell, { text: title }]);

/** Room for a cell's words: a tag has an edge around it, a mark a drawing before it. */
const roomOf = (cell: DashboardCell) => (cell.kind === "age" ? 80 : cell.text.length * 7 + (cell.kind !== "chip" ? 0 : cell.tone ? 24 : 16));
const LEAST = 48;
/** The package's row gives a cell no more. */
const MOST = 240;
/** What all cells of a row can have together, so that its title keeps a place beside them. */
const ROOM = 720;
const widthOf = (cells: readonly DashboardCell[]) => Math.min(MOST, Math.max(LEAST, cells.reduce((sum, c) => sum + roomOf(c), 8 * Math.max(0, cells.length - 1))));

/** Its records, and where its rows have columns. `most`: how many cells a row has room for. */
export function sourceRows({ id: source, table }: { id: string; table?: DashboardTable }, given: InboundRow[], most = MOST_CELLS): SourceRow[] {
  const rows = inOrder(given, table);
  const columns = table?.columns ?? [];
  const items = rows.map((r) => table?.items[r.key]);
  const first = Math.max(0, columns.findIndex((c) => c.fill));
  // A column that says the same of every record says nothing in a row.
  const says = (at: number) => new Set(items.map((item) => JSON.stringify(item?.cells[at] ?? []))).size > 1;
  const all = columns.map((_, at) => at).filter((at) => at !== first);
  const drawn = all.filter((at) => !columns[at]!.hideWhenConstant || rows.length < 2 || says(at)).slice(0, most);
  return rows.map((r, n) => {
    const item = items[n];
    const [name, ...beside] = item?.cells[first] ?? [];
    const title = name?.text.trim() || item?.detail?.title || r.title || r.key;
    const own = (item?.detail?.facts ?? []).flatMap((f) => f.cells);
    const linked = new Set(own.map((c) => c.href)), said = new Set(own.flatMap((c) => [c.text, c.title]));
    // A link of a row stands in its record too, where the keys reach it: in the row it is no stop of its own. So does the whole value of a cell
    // that shows a short one: its tooltip needs a mouse.
    const missing = (at: number) => !item?.detail || (at !== first && !drawn.includes(at)) || item.cells[at]!.some((c) => (c.href && !linked.has(c.href)) || (c.title && c.title !== c.text && !said.has(c.title)));
    // Of a column without room only what the detail doesn't say under the same name, or as the same link.
    const names = (label: string) => (item?.detail?.facts ?? []).filter((f) => f.label.trim().toLowerCase() === label.trim().toLowerCase()).flatMap((f) => f.cells.flatMap((c) => [c.text, c.title]));
    const twice = (header: string, c: DashboardCell) => (c.href ? linked.has(c.href) : names(header).includes(c.title || c.text));
    const facts = columns.flatMap((c, at) => {
      const cells = (item?.cells[at] ?? []).filter((cell) => at === first || drawn.includes(at) || !twice(c.header, cell));
      return cells.length && missing(at) && (at !== first || cells.length > 1 || name?.href || name?.title) ? [{ label: c.header || "Also", cells: cells.flatMap(whole) }] : [];
    });
    return {
      id: `${source}:${r.key}`, source, group: item?.group ?? "", title, beside, filters: item?.filters.filter(Boolean).map(filterName) ?? [],
      cells: drawn.map((at) => item?.cells[at] ?? []),
      detail: { title, ...item?.detail, facts: [...(item?.detail?.facts ?? []), ...facts] },
    };
  });
}

/** The least width of each column. Every group is a list of its own, and their columns line up only where all have the same widths. */
export function columnsOf(rows: readonly SourceRow[]): number[] {
  const widths: number[] = [];
  for (const { cells } of rows) cells.forEach((cell, at) => { widths[at] = Math.max(widths[at] ?? 0, widthOf(cell)); });
  return widths;
}

/** The rows of all sources on a page, with as many cells as leave the title its room. */
export function rowsOf(sources: readonly { tab: { id: string; table?: DashboardTable }; rows: InboundRow[] }[]): { rows: SourceRow[]; widths: number[] } {
  const make = (most?: number) => sources.flatMap((s) => sourceRows(s.tab, s.rows, most));
  const rows = make(), widths = columnsOf(rows);
  let room = ROOM;
  const wide = widths.findIndex((w) => (room -= w) < 0);
  return wide < 0 ? { rows, widths } : { rows: make(wide), widths: widths.slice(0, wide) };
}
