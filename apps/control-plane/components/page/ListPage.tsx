"use client";

// A list page: toolbar, alerts, rows in one or more groups, Show more and the empty states, over a view of loadPage
// (lib/pages/page-view.ts). The page says what its fields, rows and words are; what every list does the same is here:
// the address, "N of M", refresh and retry, focus, and which of empty, filtered away and failed is meant.
// Styles: app/styles/dodd-page.css. Example: app/page-kit.

import { useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  Button, ChoiceChips, EmptyState, GroupHeader, InlineAlert, RegisterToolbar, RowList, SearchField, ShowMore,
  type GroupHeaderProps, type RegisterToolbarProps, type RowListProps,
} from "@dodd/ui";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { asChips, everything, isSet, matching, type ListFields, type ListValues } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import { FilterSelect } from "./FilterSelect";
import { refuseSecondPress } from "./second-press";
import { useListAddress } from "./use-list-address";
import { useListFocus } from "./use-list-focus";
import { usePageRefresh } from "./use-page-refresh";

/** What the times in a row are read against. */
export interface RowClock {
  now: number;
  timeZone: string;
}

export interface ListPageProps<R> {
  view: PageView<{ rows: R[] }>;
  /** One record and several: ["roadmap", "roadmaps"]. */
  noun: readonly [one: string, many: string];
  layout: RowListProps["layout"];
  fields: ListFields<R>;
  /** A Row with a `key`. */
  row: (row: R, clock: RowClock) => ReactElement;
  /** Fields held at a value, for the same list inside a project: no control, not in the address, and "of M" counts inside it. */
  fixed?: Record<string, string>;
  /** `head` gets every row of the group, also those the filters hide, so its progress does not change with them. */
  groups?: { of: (row: R) => string; head: (id: string, rows: R[]) => Omit<GroupHeaderProps, "children"> };
  /** An event stream that says when to read again. */
  events?: string;
  /** For a list without records. Default: "No roadmaps yet". */
  none?: string;
  pageSize?: number;
  /** What else stands in the toolbar. */
  toolbar?: Pick<RegisterToolbarProps, "view" | "action" | "more" | "onSelect" | "selection">;
  /** The open record, beside the list on a wide screen. */
  panel?: ReactNode;
}

export function ListPage<R>({ view, noun: [one, many], layout, fields, row, fixed = {}, groups, events, none, pageSize = 50, toolbar, panel }: ListPageProps<R>) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { values, set } = useListAddress(fields, fixed);
  const { now, refreshing, refresh } = usePageRefresh(view.asOf, events);
  const { list, limit, setLimit, watch } = useListFocus(pageSize);
  const search = useRef<HTMLInputElement>(null);

  // A refresh that fails keeps the rows that were read before, under the alert.
  const [good, setGood] = useState(view.error ? null : view);
  if (!view.error && good !== view) setGood(view);

  const free = Object.entries(fields).filter(([name]) => !(name in fixed));
  const open = Object.fromEntries(free);
  const scope = matching(fields, fixed, good?.rows ?? []);
  const found = matching(open, values, scope);
  const grouped = new Map<string, R[]>();
  for (const r of found) {
    const id = groups?.of(r) ?? "";
    grouped.set(id, [...(grouped.get(id) ?? []), r]);
  }
  let left = limit;
  const drawn = [...grouped].map(([id, all]) => {
    const rows = all.slice(0, left);
    left -= rows.length;
    return { id, rows };
  }).filter(({ rows }) => rows.length);
  const shown = Math.min(limit, found.length);

  const Many = many[0]!.toUpperCase() + many.slice(1);
  const changed = free.filter(([name, field]) => field.kind !== "sort" && isSet(field, values[name]!));
  const first: ListValues = Object.fromEntries(changed.map(([name]) => [name, ""]));
  const control = (kind: "filter" | "sort") => free.filter(([, field]) => field.kind === kind).map(([name, field]) => {
    const props = { options: field.options, value: values[name]! };
    return {
      id: name, label: field.label,
      control: <FilterSelect key={name} label={field.label} {...props} onChange={(value) => set({ [name]: value })} />,
      chips: asChips(field) ? <ChoiceChips options={props.options} value={String(props.value)} onValueChange={(value) => set({ [name]: value })} /> : undefined,
    };
  });
  const box = free.find(([, field]) => field.kind === "search");
  const rowList = (label: string, rows: R[]) => <RowList key="" label={label} layout={layout}>{rows.map((r) => row(r, { now, timeZone }))}</RowList>;
  const partial = good?.partial ?? [];
  const alert = { onRetry: refresh, retrying: refreshing, focusAfter: list };

  return (
    <div className="dodd-page" data-panel={panel ? "" : undefined}>
      <div data-part="list">
        <RegisterToolbar
          label={`Filter ${many}`}
          search={box ? <SearchField ref={search} label={box[1].label} placeholder={box[1].label} value={String(values[box[0]])} onChange={(e) => set({ [box[0]]: e.target.value })} /> : undefined}
          filters={control("filter")}
          sort={control("sort")[0]?.control}
          active={changed.filter(([, field]) => field.kind === "filter").length}
          onClear={changed.length ? () => set(first) : undefined}
          shown={good ? shown : null}
          total={good ? scope.length : null}
          {...toolbar}
        />
        {view.error ? (
          <InlineAlert key="error" tone="error" text={good ? `${Many} could not be read again. These are the ones from before.` : `${Many} could not be read`} sources={[view.error]} {...alert} />
        ) : partial.length ? (
          <InlineAlert key="partial" tone="partial" text={partial.every((p) => p.item) ? `${partial.length} ${partial.length === 1 ? one : many} could not be read` : "Some of this page could not be read"} sources={partial} {...alert} />
        ) : null}
        <div ref={list} data-part="rows" role="group" aria-label={Many} tabIndex={-1} className="dodd-focus" {...watch}>
          {drawn.map(({ id, rows }) => {
            if (!groups) return rowList(Many, rows);
            const head = groups.head(id, scope.filter((r) => groups.of(r) === id));
            return <GroupHeader key={id} {...head}>{rowList(String(head.label), rows)}</GroupHeader>;
          })}
          {good && !scope.length && !partial.length && !view.error ? <EmptyState text={none ?? `No ${many} yet`} /> : null}
          {scope.length && !found.length ? (
            <EmptyState
              text={`No ${many} match these filters`}
              action={
                <Button onClick={(e) => {
                  refuseSecondPress(e.nativeEvent);
                  set(changed.length ? first : everything(open));
                  (search.current ?? list.current)?.focus();
                }}>
                  {changed.length ? "Clear filters" : `Show all ${many}`}
                </Button>
              }
            />
          ) : null}
        </div>
        {found.length > pageSize ? <ShowMore state={shown < found.length ? "idle" : "end"} count={Math.min(pageSize, found.length - shown)} onMore={() => setLimit(limit + pageSize)} /> : null}
      </div>
      {panel ? <div data-part="panel">{panel}</div> : null}
    </div>
  );
}
