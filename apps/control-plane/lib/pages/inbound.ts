// The loaders of Inbound: the records of every installed source as one list, grouped by source, and one of them for its panel. A source
// that failed, was read only in part or was never read is named with its reason: it must not look like one that has nothing. The open
// record says its source's columns as facts, without what the panel says anyway. Pinned by scripts/inbound-page.selftest.ts.

import type { DashboardCell, DashboardDetail, DashboardTable } from "@dodd/core-lib/dashboard-table";
import { parseInboundItemId } from "@dodd/core-lib/inbound-contract";
import { buildInboundFeed, type InboundFeed, type InboundRow } from "@/lib/data/inbound";
import { archiveUnread } from "@/lib/data/inbound-archive";
import { contributions } from "@/lib/data/contributions";
import { CONFIG, configError, shutModules } from "@/lib/data/overview";
import { taskStore } from "@/lib/data/tasks";
import { ago } from "@/lib/format/display";
import type { InboundTask } from "@/lib/inbound-task";
import { describeFreshness } from "@/lib/format/freshness";
import { plainProblem } from "@/lib/format/plain-problem";
import { repositoryRecord } from "@/lib/repository-record";
import { sourceFailure } from "@/lib/format/source-failure";
import { safeExternalHref } from "@/lib/safe-href";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";

export interface ListedRecord {
  /** The row's own identity, "<source>:<key>": what the address holds. */
  id: string;
  source: string;
  sourceLabel: string;
  key: string;
  title: string;
  /** ISO time of its last activity, where the source gives one. */
  time: string | null;
  /** The repository, where the key is "owner/repo#12". In the list its name alone, with the owner where two have the same name. */
  repository: string | null;
  /** Only where the source gives one. */
  project: string | null;
  state: "open" | "returned" | "archived";
  /** What the source asks the owner to decide, in the words of its item in Review; null where it asks for nothing. */
  decision: string | null;
  /** The ids of the source's own filters that hold it. */
  filters: string[];
}

export interface ListedSource {
  id: string;
  label: string;
  /** What its group says: "read 4 min ago", "read in part", or why what it lists is old. */
  note: string | null;
  warns: boolean;
  /** The note of the source's own table: often the only word on what it leaves out ("at most 50 are read"). */
  about: string | null;
}

export interface InboundPage {
  rows: ListedRecord[];
  sources: ListedSource[];
  /** The sources' own filters, by id. */
  filters: Record<string, string>;
}

export interface InboundRecord extends ListedRecord {
  url: string | null;
  /** The activity that archiving remembers: newer activity brings the record back. */
  activityAt: string | null;
  /** False for a row whose key can't be used: it can't be archived. */
  archivable: boolean;
  /** What the source's columns and its own detail say. */
  detail: DashboardDetail;
  /** The task made from it, its status in words; null where it has none. */
  task: InboundTask | null;
  /** Why `task` may be null although there is one: the tasks, or a task file, can't be read. */
  tasksUnread: string | null;
}

/** A source's words stand in one line: no line breaks, and nothing that turns the direction of the text around it. */
const line = (value: unknown, max: number) => {
  const text = typeof value === "string" ? value.replace(/\p{Bidi_Control}/gu, "").replace(/\s+/g, " ").trim() : "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const timeOf = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null);

/** What a source's own table calls a row: the cell of its `fill` column, which is the row's identity (or of its first one). */
function nameIn(table: DashboardTable | undefined, key: string): string | undefined {
  const item = table?.items[key];
  const column = Math.max(0, table?.columns.findIndex((c) => c.fill) ?? 0);
  return item?.cells[column]?.map((cell) => cell.text).join(" ") || item?.detail?.title;
}

function listed(source: { id: string; label: string }, row: InboundRow, table: DashboardTable | undefined): ListedRecord {
  const given = row as InboundRow & { project?: unknown; meta?: { project?: unknown } };
  return {
    id: row.id ?? `${source.id}:${row.key}`,
    source: source.id,
    sourceLabel: source.label,
    key: row.key,
    title: line(row.title, 300) || line(nameIn(table, row.key), 300) || line(row.key, 300),
    time: timeOf(row.age_iso),
    repository: repositoryRecord(row.key)?.repository ?? null,
    project: line(given.project ?? given.meta?.project, 60) || null,
    state: row.archived ? "archived" : row.returned ? "returned" : "open",
    decision: row.decision ? line(row.decision.label, 80) || "Decision requested" : null,
    filters: table?.items[row.key]?.filters.filter(Boolean) ?? [],
  };
}

/** The order the source's table asks for: its own, or its largest groups first and inside one the newest. */
function inOrder(rows: InboundRow[], table: DashboardTable | undefined): InboundRow[] {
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

/** How a source was read: what its group says, and what is wrong with it. */
function stateOf(feed: InboundFeed, id: string, label: string): Pick<ListedSource, "note" | "warns"> & { wrong: PageError | null; unread: boolean } {
  const src = feed.sources[id]!;
  const read = src.fetchedAt ? `read ${ago(src.fetchedAt)}` : null;
  const freshness = describeFreshness(src);
  if (src.error || freshness?.tone === "danger") {
    const failure = sourceFailure(label, src);
    const reason = [failure.lead, failure.detail].filter(Boolean).join(" ");
    return { note: failure.unread ? (src.rows.length ? "read in part" : "could not read") : "out of date", warns: true, wrong: { name: label, reason }, unread: true };
  }
  // A fetcher that says it is off says more than the hint for a cache that isn't there; one that says all is well does not.
  const reason = src.hint && !src.rows.length && (!src.fetchStatus || src.fetchStatus.state === "ok") ? src.hint : freshness && freshness.tone !== "muted" ? freshness.text : null;
  return { note: read, warns: Boolean(reason), wrong: reason ? { name: label, reason } : null, unread: !src.rows.length && Boolean(reason) };
}

/** A row has little room: a repository goes by its name alone while no other one in the list has that name. */
function named(rows: ListedRecord[]): ListedRecord[] {
  const short = (repository: string) => repository.slice(repository.lastIndexOf("/") + 1);
  const all = [...new Set(rows.flatMap((r) => r.repository ?? []))];
  return rows.map((r) => (r.repository && all.filter((other) => short(other) === short(r.repository!)).length === 1 ? { ...r, repository: short(r.repository) } : r));
}

export function inboundPageOf(feed: InboundFeed): InboundPage & { partial: PageError[] } {
  const rows: ListedRecord[] = [];
  const sources: ListedSource[] = [];
  const filters: Record<string, string> = {};
  const partial: PageError[] = feed.problems.map((p) => {
    const plain = plainProblem(p, "A module's Inbound declaration is not loaded.");
    return { name: "Inbound sources", reason: [plain.lead, plain.detail].filter(Boolean).join(" ") };
  });
  for (const tab of feed.tabs) {
    const source = feed.sources[tab.id]!;
    const { note, warns, wrong, unread } = stateOf(feed, tab.id, tab.label);
    // A group is drawn only with rows of its own, after a filter, a search and the first 50. So a source that may have more than
    // is listed is named above the list, whatever is drawn. Old rows that were all read say so in their group, where there is one.
    const standing = source.rows.some((r) => !r.archived);
    if (wrong && (unread || !standing)) partial.push(wrong);
    sources.push({ id: tab.id, label: tab.label, note: wrong && !unread ? wrong.reason : note, warns, about: line(tab.table?.note, 300) || null });
    for (const f of tab.table?.filters ?? []) if (f.id) filters[f.id] ??= f.label;
    rows.push(...inOrder(source.rows, tab.table).map((r) => listed(tab, r, tab.table)));
  }
  return { rows: named(rows), sources, filters, partial };
}

/** Why sources may be missing although the feed names no problem: the settings say where the packs are, and a folder that may not be opened
 *  reads as none. Without this a page with no sources looks like one that never had any. */
function sourcesShut(): string | null {
  if (configError()) return `${CONFIG} can't be used, so the sources of the packs aren't known. Correct the file, then retry.`;
  return shutModules() ? "The folder or file of a pack or module can't be read, so its sources may be missing. Allow Dodd to read it, then retry." : null;
}

export const loadInboundPage = pageLoader("Inbound", { rows: [], sources: [], filters: {} } as InboundPage, async () => {
  const page = inboundPageOf(await buildInboundFeed());
  const shut = sourcesShut(), archive = archiveUnread();
  return { ...page, partial: [...(shut ? [{ name: "Inbound sources", reason: shut }] : []), ...page.partial, ...(archive ? [{ name: "Inbound archive", reason: archive }] : [])] };
});

type Fact = NonNullable<DashboardDetail["facts"]>[number];
const textOf = (cells: DashboardCell[]) => cells.map((c) => c.text).join(" ");
/** A chip is one word of a state, and so is what a column says that is there only where the rows differ: it starts like a sentence. */
const worded = (cells: DashboardCell[], state = false) => cells.map((c) => (state || c.kind === "chip" ? { ...c, text: c.text.charAt(0).toUpperCase() + c.text.slice(1) } : c));

/** What a source of repository records writes under Kind, which the record says in plain words. Another word is the source's own. */
const KIND_CODES = ["", "mine", "review", "issue"];

/** The source's columns and its own facts. A record of a repository says that first, and what it is in Review's words, with "your"
 *  where the source says it is yours. Left out: the column that repeats the title, and one that the source's table hides because every
 *  row says the same. */
function factsOf(table: DashboardTable | undefined, row: InboundRow, title: string): Fact[] {
  const items = Object.values(table?.items ?? {});
  const item = table?.items[row.key];
  const place = repositoryRecord(row.key, row.type, row.url);
  const facts: Fact[] = [];
  const add = (label: string, cells: DashboardCell[]) => facts.push({ label, cells });
  const theirs = textOf(item?.cells[table?.columns.findIndex((c) => c.header === "Kind") ?? -1] ?? []);
  const kind = !place?.kind || !KIND_CODES.includes(theirs.toLowerCase()) ? null : row.type === "pr-mine" ? "Your pull request" : place.kind;
  if (place) {
    add("Repository", [{ text: place.repository }]);
    add("Number", [{ text: place.number }]);
    if (kind) add("Kind", [{ text: kind }]);
  }
  (table?.columns ?? []).forEach((column, i) => {
    const cells = item?.cells[i] ?? [];
    if (!cells.length || (column.fill && line(textOf(cells), 300) === title)) return;
    if (column.hideWhenConstant && items.length > 1 && items.every((other) => textOf(other.cells[i] ?? []) === textOf(cells))) return;
    // "#" is no word; with a repository the number stands above already.
    if (place && (column.header === "#" || (column.header === "Kind" && kind))) return;
    add(column.header === "#" ? "Number" : column.header, worded(cells, column.hideWhenConstant));
  });
  const said = (f: Fact) => `${f.label}: ${textOf(f.cells)}`.toLowerCase();
  const columns = new Set(facts.map(said));
  return [...facts, ...(item?.detail?.facts ?? []).map((f) => ({ label: f.label, cells: worded(f.cells) })).filter((f) => !columns.has(said(f)))];
}

/** One record with what its source says about it, or null where no source sends it. It throws where its source can't be read.
 *  `word` gives a task status as the task settings call it; `shut` says why a source that isn't in the feed may be there all the same. */
export function inboundRecordOf(feed: InboundFeed, id: string, word: (status: string) => string = (status) => status, shut: () => string | null = () => null): InboundRecord | null {
  for (const tab of feed.tabs) {
    if (!id.startsWith(`${tab.id}:`)) continue;
    const source = feed.sources[tab.id]!;
    const row = source.rows.find((r) => (r.id ?? `${tab.id}:${r.key}`) === id);
    if (!row) {
      // A source that failed or was never read may well send it: that is not "gone".
      const why = source.error ?? (source.rows.length ? undefined : source.hint);
      if (why) throw new Error(`${tab.label} can't be read: ${why}`);
      return null;
    }
    const item = tab.table?.items[row.key];
    const record = listed(tab, row, tab.table);
    return {
      ...record,
      url: safeExternalHref(row.url),
      activityAt: typeof row.age_iso === "string" ? row.age_iso : null,
      archivable: Boolean(row.id),
      detail: { ...item?.detail, title: item?.detail?.title ?? "", facts: factsOf(tab.table, row, record.title) },
      task: row.task ? { ...row.task, status: word(row.task.status) } : null,
      tasksUnread: feed.tasksUnread ?? null,
    };
  }
  // An address that names no source is of no record, whatever can't be read.
  const why = parseInboundItemId(id) && shut();
  if (why) throw new Error(why);
  return null;
}

/** The task settings are read only for a record that has a task. Where they can't be, the status says its id. */
function statusWord(status: string): string {
  try {
    return taskStore().settings().statuses.find((s) => s.id === status)?.label ?? status;
  } catch {
    return status;
  }
}

const sourceUnknown = () => sourcesShut() ?? (contributions().sourcesUnread ? "A pack or module doesn't load, so the source of this record may be missing. System > Versions and updates says which." : null);

export const loadInboundRecord = recordLoader<InboundRecord>("Record", async (id) => inboundRecordOf(await buildInboundFeed(), id, statusWord, sourceUnknown));
