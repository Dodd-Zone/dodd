"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { InboundRow } from "@/lib/data/inbound";
import type { SourceTab } from "./sources";
import type { TableExtras } from "./tables";
import { Cell, ProviderDetail } from "./ProviderParts";
import { DataTable, type Column } from "@/components/primitives/table";
import { Button } from "@/components/ui/Button";
import { Inspector, INSPECTOR_MODAL_MAX } from "@/components/ui/Inspector";
import { RegisterLayout } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";

/** Shared table mount: presentation is supplied as JSON by an installed package.
 *  Rows with a `detail` get a Details button; the detail opens in the Inspector
 *  beside the table (a sheet at 1240px and below, a full page on a phone). */
export function ProviderTable({ rows, tab, filter, extras, initialSelected = null }: {
  rows: InboundRow[]; tab: SourceTab; filter: string; extras: TableExtras;
  /** The row whose detail is open at first render (tests). */
  initialSelected?: string | null;
}) {
  const [selected, setSelected] = useState<string | null>(initialSelected);
  // The Details button that opened the inspector: focus goes back to it when the ✕ closes it.
  // The Inspector itself closes on Escape and returns focus the same way.
  const opener = useRef<HTMLElement | null>(null);
  const close = () => {
    setSelected(null);
    const back = opener.current;
    if (back) requestAnimationFrame(() => back.focus());
  };
  // A record that left the list (archived, or gone at the source) cannot stay open: the inspector closes with it.
  useEffect(() => {
    if (selected && !rows.some(row => row.key === selected)) setSelected(null);
  }, [rows, selected]);
  // Beside the register the inspector is sticky but starts below the toolbar: bring it to the top of the page so its
  // actions are on screen (a sheet or a full page covers the page already).
  useEffect(() => {
    if (!selected || window.matchMedia(`(max-width: ${INSPECTOR_MODAL_MAX}px)`).matches) return;
    document.querySelector<HTMLElement>(".pf-register > .c-inspector")?.scrollIntoView({ block: "start", behavior: "instant" as ScrollBehavior });
  }, [selected]);
  const table = tab.table;
  if (!table) return <EmptyBlock title="The source did not supply a table">Its records cannot be drawn until it does.</EmptyBlock>;
  const active = table.filters.find(item => item.id === filter) ?? table.filters.find(item => item.id === "")!;
  const matches = (row: InboundRow, id: string) => table.items[row.key]?.filters.includes(id) ?? false;
  const filtered = rows.filter(row => matches(row, active.id));
  const counts = new Map<string, number>();
  for (const row of filtered) {
    const group = table.items[row.key].group;
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const ordered = table.order === "source" ? filtered : [...filtered].sort((a, b) => {
    const x = table.items[a.key], y = table.items[b.key];
    return (counts.get(y.group)! - counts.get(x.group)!) || x.group.localeCompare(y.group) || y.sort.localeCompare(x.sort);
  });
  const columns: Column<InboundRow>[] = table.columns.map((column, index) => ({
    ...column,
    constantKey: row => JSON.stringify(table.items[row.key].cells[index]),
    cell: row => <span className="dashboard-cell">{table.items[row.key].cells[index].map((cell, i) => <Cell key={i} cell={cell} mono={column.mono} />)}</span>,
  }));
  const withDetail = rows.some(row => table.items[row.key]?.detail);
  const detailColumn: Column<InboundRow>[] = withDetail ? [{
    header: "Details",
    headerHidden: true,
    className: "pt-col-detail",
    cell: row => {
      const detail = table.items[row.key].detail;
      return detail ? (
        <Button variant="quiet" icon="chevron" aria-expanded={selected === row.key} aria-label={`Details: ${detail.title}`}
          onClick={e => { opener.current = e.currentTarget; setSelected(row.key); }}>Details</Button>
      ) : null;
    },
  }] : [];
  // Both come from the same list: an open inspector always has the row its actions act on.
  const selectedRow = selected ? rows.find(row => row.key === selected) : undefined;
  const open = selectedRow ? table.items[selectedRow.key]?.detail : undefined;
  const rowState = (row: InboundRow) => (row.key === selected ? "selected" : extras.rowState?.(row));
  // A row whose only action is Details is one tap target on a phone (inbound.css; design review S8).
  return <div className="ib-table" data-row-target={withDetail && !extras.extra?.length ? "detail" : undefined}>
    {(table.filters.length > 1 || extras.filterTail || extras.search) && <div className="ib-toolbar">
      {extras.search}
      {table.filters.length > 1 && <nav aria-label={`${tab.label} filters`} className="ib-seg ib-seg--filters">
        {table.filters.map(item => {
          const query = new URLSearchParams({ tab: tab.id });
          if (item.id) query.set("filter", item.id);
          return <Link key={item.id} href={`?${query}`} aria-current={item.id === active.id ? "true" : undefined}>
            {item.label}<span className="ib-seg-count">{rows.filter(row => matches(row, item.id)).length}</span>
          </Link>;
        })}
      </nav>}
      {extras.filterTail}
    </div>}
    <RegisterLayout
      label={`${tab.label} register`}
      list={<DataTable rows={ordered} columns={[...columns, ...detailColumn, ...(extras.extra ?? [])]} rowState={rowState}
        groupBy={row => table.items[row.key].group} rowKey={row => row.key}
        empty={active.id
          ? <EmptyBlock title={`No records match “${active.label}”`} actions={<Link className="c-btn c-btn--secondary" href={`?tab=${tab.id}`}><span>Clear the filter ({rows.length})</span></Link>}>The source has {rows.length} active {rows.length === 1 ? "record" : "records"}; none of them is in this filter.</EmptyBlock>
          : <EmptyBlock title={table.empty}>Records appear here as the source reports them.</EmptyBlock>} />}
      inspector={open ? (
        <Inspector title={open.title} meta={open.meta} open onClose={close} closeLabel="Back"
          actions={selectedRow && extras.inspectorActions ? extras.inspectorActions(selectedRow) : undefined}>
          <ProviderDetail detail={open} />
        </Inspector>
      ) : undefined}
    />
    {table.note && <p className="ib-note">{table.note}</p>}
  </div>;
}
