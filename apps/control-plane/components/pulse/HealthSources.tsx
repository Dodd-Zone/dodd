"use client";

// The rows of the sources that packs bring, on a page of a pack and under the jobs on System: one list of the page kit with a group for each
// source, how it was read, and the source's own groups in it. A row opens its record, which holds all that the source sent about it.
// Styles: app/styles/dodd-document.css. Pinned by scripts/provider-detail.selftest.ts and e2e/specs/42-pack-pages.spec.mjs.

import { useMemo } from "react";
import type { DashboardCell } from "@dodd/core-lib/dashboard-table";
import { InlineAlert, PanelSection, Row, RowFact, Status, Tag, Time } from "@dodd/ui";
import { CellLink, Said } from "@/components/inbound/ProviderParts";
import type { SourceTab } from "@/components/inbound/sources";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import type { InboundRow } from "@/lib/data/inbound";
import type { FreshnessLine } from "@/lib/format/freshness";
import { hides, pick, search, type ListFields } from "@/lib/pages/list-spec";
import { filterNames, INSTANT, isRunning, rowsOf, type SourceRow } from "@/lib/pages/source-rows";

export interface PulseHealthSource {
  tab: SourceTab;
  rows: InboundRow[];
  freshness: FreshnessLine | null;
  /** Why it could not be read, or read in part, or what a source without rows says about itself. */
  error: string | null;
  /** `error` is a failure: it can't be read, or it was never read here. */
  failed?: boolean;
  /** It has no cache yet. */
  unfetched?: boolean;
  /** What to do about it, also where its rows are the ones from before a fetch that failed. */
  todo?: string | null;
  /** The provider's own message behind `error`, folded under it. */
  detail?: string | null;
}

const RECORD: RecordKind<SourceRow, SourceRow> = {
  noun: "record",
  param: "row",
  idIsNoName: true,
  words: { missing: "The source does not send this record any more. It may be gone, or the source can't be read now." },
  all: { href: "/system", label: "System" },
  of: (r) => r.id,
  header: (r) => ({ title: r.detail.title, record: r.id }),
  sections: ({ detail }, at) => (
    <PanelSection title="Details" {...at}>
      {detail.meta ? <p>{detail.meta}</p> : null}
      {detail.facts?.length || detail.blocks?.length || detail.commands?.length || detail.note ? <Said detail={detail} /> : <p className="dodd-none">The source says nothing more about it.</p>}
    </PanelSection>
  ),
};

/** One cell of a row, in the marks of the other lists. */
function RowCell({ cell, clock }: { cell: DashboardCell; clock: RowClock }) {
  const { kind, tone, text, title } = cell;
  if (kind === "link") return <CellLink cell={cell} unreached />;
  if (kind === "age") return INSTANT.test(text) ? <Time value={text} {...clock} format="relative" exact="row" /> : <span title={title}>{text}</span>;
  const mark = kind !== "chip" ? text
    : isRunning(cell) ? <Status kind="running" label={text} />
      : tone === "ok" || tone === "danger" ? <Status kind={tone === "ok" ? "done" : "failed"} label={text} />
        : tone === "warn" ? <RowFact tone="warning" text={text} />
          : cell.quiet ? <RowFact tone="quiet" text={text} /> : <Tag label={text} />;
  return <span className="dodd-source-mark" title={title}>{mark}</span>;
}

/** Rows about git worktrees come from every project: the list says so, because the same rows stand on the page of one project, too. */
const isWorktree = (r: InboundRow) => r.type === "worktree" || "worktree" in r;

/** `alone`: the list is the page, with a search and the source in its address. Under another list it has neither: those are that one's. */
export function HealthSources({ health, asOf, alone }: { health: PulseHealthSource[]; asOf: string; alone?: true }) {
  const { record, link, panel } = useRecordPanel(RECORD);
  const { view, widths } = useMemo(() => {
    const { rows, widths } = rowsOf(health);
    return { view: { rows, partial: [], counts: {}, asOf }, widths };
  }, [health, asOf]);
  const sources = new Map(health.map((h) => [h.tab.id, h]));
  const filters = filterNames(health.map((h) => h.tab));
  const fields: ListFields<SourceRow> = !view.rows.length ? {} : {
    ...(alone ? { q: search("Search records", (r) => [r.title, r.detail.title, r.group, ...[r.beside, ...r.cells].flat().flatMap((c) => [c.text, c.title])]) } : {}),
    ...(alone && health.length > 1 ? { tab: pick("Source", Object.fromEntries(health.map(({ tab }) => [tab.id, tab.label])), (r) => r.source) } : {}),
    ...(Object.keys(filters).length ? { filter: pick("Show", filters, (r) => r.filters) } : {}),
  };
  return (
    <ListPage
      view={view}
      noun={["record", "records"]}
      fields={fields}
      layout={{ cells: widths, wide: widths.reduce((sum, w) => sum + w, 0) > 320 }}
      record={record}
      toolbar={(_, __, ___, ____, { tab }) => ({ atLeast: health.some((h) => h.failed && (!hides(tab ?? "") || tab === h.tab.id)) })}
      groups={{
        of: (r) => `${r.source}\n${r.group}`,
        keep: "source-groups",
        head: (id, [first], found) => (first?.group ? { label: first.group, count: found.length, nested: true, level: 3 } : null),
        within: {
          of: (r) => r.source,
          keep: "sources",
          // Each source says how it was read, also where none of its rows is drawn yet, or none is there.
          last: health.map((h) => h.tab.id),
          stands: (id, values) => (!hides(values.tab ?? "") || values.tab === id) && (Boolean(sources.get(id)?.failed) || !(values.q || hides(values.filter ?? ""))),
          tells: (values) => hides(values.tab ?? "") && !values.q && !hides(values.filter ?? ""),
          head: (id, rows, found) => {
            const h = sources.get(id)!;
            const all = !h.failed && h.rows.length > 0 && found.length === rows.length && h.rows.some(isWorktree) ? "all projects" : null;
            return {
              label: h.tab.label, level: 2, count: h.failed && !h.rows.length ? null : found.length, atLeast: h.failed,
              note: [h.freshness?.text, all].filter(Boolean).join(" · ") || null, warns: Boolean(h.freshness && h.freshness.tone !== "muted"),
            };
          },
          top: (id, alert) => {
            const { tab, rows, error, failed, unfetched, detail, todo } = sources.get(id)!;
            const how = rows.length ? "can only be read in part, so records may be missing" : `${unfetched ? "was not fetched yet" : "can't be read"}, so its records are missing`;
            return (
              <div className="dodd-source-says">
                {error && failed ? <InlineAlert tone={rows.length ? "partial" : "error"} text={`${tab.label} ${how} here. ${todo ? `${todo}, then retry` : `Retry, or wait until it is fetched${unfetched ? "" : " again"}`}.`} sources={[{ name: tab.label, reason: [error, detail].filter(Boolean).join(" ") }]} {...alert} /> : null}
                {error && !failed ? <p>{error}</p> : null}
                {todo && !failed ? <p>{todo}.</p> : null}
                {!error && !rows.length ? <p>{tab.table?.empty ?? "The source did not supply a table, so its records can't be drawn."}</p> : null}
                {tab.table?.note ? <p>{tab.table.note}</p> : null}
              </div>
            );
          },
        },
      }}
      row={(r, clock) => (
        <Row
          key={r.id} {...link(r.id)} title={r.title}
          tags={r.beside.length ? r.beside.map((cell, i) => <RowCell key={i} cell={cell} clock={clock} />) : undefined}
          meta={r.cells.map((cells) => (cells.length ? cells.map((cell, i) => <RowCell key={i} cell={cell} clock={clock} />) : null))}
        />
      )}
      panel={panel}
    />
  );
}
