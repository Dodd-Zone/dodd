"use client";

// A list page: toolbar, alerts, rows in one or more groups, Show more and the empty states, over the view of a page's loader
// (lib/pages/page-view.ts). The page says what its fields, rows and words are; what every list does the same is here:
// the address, "N of M", first load, refresh and retry, focus, and which of empty, filtered away and failed is meant.
// The toolbar is there, and works, before the rows are. The page's loading.tsx draws the same list without a `view`.
// Styles: app/styles/dodd-page.css. Example: app/page-kit.

import { useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  Button, ChoiceChips, EmptyState, GroupHeader, InlineAlert, RegisterToolbar, RowList, SearchField, ShowMore, Skeleton,
  type GroupHeaderProps, type RegisterToolbarProps, type RowListProps, type SkeletonOptions,
} from "@dodd/ui";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { asChips, everything, isSet, matching, type ListFields, type ListValues } from "@/lib/pages/list-spec";
import { FilterSelect } from "./FilterSelect";
import { refuseSecondPress } from "./second-press";
import { useListAddress } from "./use-list-address";
import { useListFocus } from "./use-list-focus";
import { usePageRefresh } from "./use-page-refresh";
import { usePageView, type Loading } from "./use-page-view";

/** What the times in a row are read against. */
export interface RowClock {
  now: number;
  timeZone: string;
}

export interface ListPageProps<R> {
  /** `loadX()`, not awaited. */
  view: Loading<{ rows: R[] }>;
  /** One record and several: ["roadmap", "roadmaps"]. */
  noun: readonly [one: string, many: string];
  layout: RowListProps["layout"];
  /** A function where the choices come from the rows, such as the projects. Until those are read it gets none. */
  fields: ListFields<R> | ((rows: R[]) => ListFields<R>);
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
  /** The rows without content of the first load: about as many as come, and `note` if they have a second line. */
  skeleton?: Pick<SkeletonOptions, "rows" | "note">;
  /** What else stands in the toolbar. */
  toolbar?: Pick<RegisterToolbarProps, "view" | "action" | "more" | "onSelect" | "selection">;
  /** The open record, beside the list on a wide screen. */
  panel?: ReactNode;
}

export function ListPage<R>({ view: given, noun: [one, many], layout, fields: of, row, fixed = {}, groups, events, none, pageSize = 50, skeleton = { rows: 12 }, toolbar, panel }: ListPageProps<R>) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const arrived = usePageView(given, { rows: [] as R[] });
  // The last view stays until the next one is there, and a refresh that fails keeps the rows that were read before, under the alert.
  const [view, setView] = useState(arrived);
  const [good, setGood] = useState(arrived?.error ? null : arrived);
  if (arrived && arrived !== view) setView(arrived);
  if (arrived && !arrived.error && arrived !== good) setGood(arrived);

  const fields = typeof of === "function" ? of(good?.rows ?? []) : of;
  const { values, set } = useListAddress(fields, fixed, Boolean(good));
  const { now, refreshing, refresh } = usePageRefresh(view?.asOf, view ? events : undefined);
  const { list, limit, setLimit, watch } = useListFocus(pageSize, Boolean(view));
  const search = useRef<HTMLInputElement>(null);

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
  const alert = { onRetry: refresh, retrying: refreshing || !arrived, focusAfter: list };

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
          shown={good ? shown : view ? null : undefined}
          total={good ? scope.length : null}
          {...toolbar}
        />
        {view?.error ? (
          <InlineAlert key="error" tone="error" text={good ? `${Many} could not be read again. These are the ones from before.` : `${Many} could not be read`} sources={[view.error]} {...alert} />
        ) : partial.length ? (
          <InlineAlert key="partial" tone="partial" text={partial.every((p) => p.item) ? `${partial.length} ${partial.length === 1 ? one : many} could not be read` : "Some of this page could not be read"} sources={partial} {...alert} />
        ) : null}
        {view ? null : <Skeleton label={`Loading ${many}`} layout={layout} {...skeleton} />}
        <div ref={list} data-part="rows" role="group" aria-label={Many} tabIndex={-1} className="dodd-focus" {...watch}>
          {drawn.map(({ id, rows }) => {
            if (!groups) return rowList(Many, rows);
            const head = groups.head(id, scope.filter((r) => groups.of(r) === id));
            return <GroupHeader key={id} {...head}>{rowList(String(head.label), rows)}</GroupHeader>;
          })}
          {good && !scope.length && !partial.length && !view?.error ? <EmptyState text={none ?? `No ${many} yet`} /> : null}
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
