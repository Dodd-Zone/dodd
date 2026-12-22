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
import { firstNames } from "@/lib/pages/words";
import { FilterSelect } from "./FilterSelect";
import { refuseSecondPress } from "./second-press";
import { useListAddress } from "./use-list-address";
import { useListFocus } from "./use-list-focus";
import { useListSteps, type OpenRecord } from "./use-list-steps";
import { usePageRefresh } from "./use-page-refresh";
import { usePageView, type Loading } from "./use-page-view";

/** What the times in a row are read against. */
export interface RowClock {
  now: number;
  timeZone: string;
}

type RowOf<V extends { rows: unknown[] }> = V["rows"][number];

/** `V`: what the page's loader returns: its rows, and whatever else its choices come from. */
export interface ListPageProps<V extends { rows: unknown[] }, R = RowOf<V>> {
  /** `loadX()`, not awaited. */
  view: Loading<V>;
  /** One record and several: ["roadmap", "roadmaps"]. */
  noun: readonly [one: string, many: string];
  /** A function where a column depends on the data, as `fields`. */
  layout: RowListProps["layout"] | ((view: V | undefined) => RowListProps["layout"]);
  /** A function where the choices come from the data, such as the projects of the rows. It gets nothing until that is read. */
  fields: ListFields<R> | ((view: V | undefined) => ListFields<R>);
  /** A Row with a `key`. */
  row: (row: R, clock: RowClock) => ReactElement;
  /** Fields held at a value, for the same list inside a project: no control, not in the address, and "of M" counts inside it. */
  fixed?: Record<string, string>;
  /** `head` gets every row of the group, also those the filters hide, so its progress does not change with them. */
  groups?: { of: (row: R) => string; head: (id: string, rows: R[]) => Omit<GroupHeaderProps, "children"> };
  /** An event stream that says when to read again. */
  events?: string;
  /** What else the page has to say above its rows: an InlineAlert, or several. */
  notes?: (view: V) => ReactNode;
  /** What stands in place of the rows when there is no record at all, and where the filters' first values leave none. Default: "No roadmaps yet". */
  none?: string;
  pageSize?: number;
  /** The rows without content of the first load: about as many as come, and `note` if they have a second line. */
  skeleton?: Pick<SkeletonOptions, "rows" | "note">;
  /** What else stands in the toolbar. */
  toolbar?: Pick<RegisterToolbarProps, "view" | "action" | "more" | "onSelect" | "selection">;
  /** The open record, beside the list on a wide screen. A function where it needs what the page read. */
  panel?: ReactNode | ((view: V) => ReactNode);
  /** What stands under the rows, beside the open record as they do: sections that belong to the page and not to a row. */
  after?: (view: V, clock: RowClock) => ReactNode;
  /** Which row is the open one, where a row opens beside the list: it is always drawn, and the keys move from row to row. */
  record?: OpenRecord<R>;
}

export function ListPage<V extends { rows: unknown[] }>({ view: given, noun: [one, many], layout: columns, fields: of, row, fixed = {}, groups, events, notes, none, pageSize = 50, skeleton = { rows: 12 }, toolbar, panel, after, record }: ListPageProps<V>) {
  type R = RowOf<V>;
  const timeZone = useWorkspaceZone() ?? "UTC";
  const arrived = usePageView<V>(given, { rows: [] as R[] } as V);
  // The last view stays until the next one is there, and a refresh that fails keeps the rows that were read before, under the alert.
  const [view, setView] = useState(arrived);
  const [good, setGood] = useState(arrived?.error ? null : arrived);
  if (arrived && arrived !== view) setView(arrived);
  if (arrived && !arrived.error && arrived !== good) setGood(arrived);

  const fields = typeof of === "function" ? of(good ?? undefined) : of;
  const layout = typeof columns === "function" ? columns(good ?? undefined) : columns;
  const { values, set } = useListAddress(fields, fixed, Boolean(good));
  const { now, refreshing, refresh } = usePageRefresh(view?.asOf, view ? events : undefined);
  const { list, limit, setLimit, watch } = useListFocus(pageSize, Boolean(good));
  const search = useRef<HTMLInputElement>(null);

  const free = Object.entries(fields).filter(([name]) => !(name in fixed));
  const open = Object.fromEntries(free);
  const scope = matching<R>(fields, fixed, good?.rows ?? []);
  const found = matching(open, values, scope);
  const grouped = new Map<string, R[]>();
  for (const r of found) {
    const id = groups?.of(r) ?? "";
    grouped.set(id, [...(grouped.get(id) ?? []), r]);
  }
  const opened = record?.id ? found.find((r) => record.of(r) === record.id) : undefined;
  const needed = opened ? [...grouped.values()].flat().indexOf(opened) + 1 : 0;
  if (needed > limit) setLimit(Math.ceil(needed / pageSize) * pageSize);
  let left = limit;
  const drawn = [...grouped].map(([id, all]) => {
    const rows = all.slice(0, left);
    left -= rows.length;
    return { id, rows };
  }).filter(({ rows }) => rows.length);
  const shown = Math.min(limit, found.length);
  useListSteps(list, record, record ? drawn.flatMap(({ rows }) => rows.map((r) => record.of(r))) : []);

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

  // While the first read is on its way the panel has its place already, so the rows don't move when it comes.
  const beside = panel && (!view || good) ? { body: typeof panel === "function" ? good && panel(good) : panel } : null;

  return (
    <div className="dodd-page" data-panel={beside ? "" : undefined}>
      <div data-part="list">
        <RegisterToolbar
          label={`Filter ${many}`}
          search={box ? <SearchField ref={search} label={box[1].label} placeholder={box[1].label} value={String(values[box[0]])} onChange={(e) => set({ [box[0]]: e.target.value })} /> : undefined}
          filters={control("filter")}
          sort={control("sort")[0]?.control}
          active={changed.filter(([, field]) => field.kind === "filter").length}
          onClear={changed.length ? () => set(first) : undefined}
          shown={!free.length ? undefined : good ? shown : view ? null : undefined}
          total={good ? scope.length : null}
          {...toolbar}
        />
        {view?.error ? (
          <InlineAlert key="error" tone="error" text={good ? `${Many} could not be read again. These are the ones from before.` : `${Many} could not be read`} sources={[view.error]} {...alert} />
        ) : null}
        {good ? notes?.(good) : null}
        {partial.length && !view?.error ? (
          <InlineAlert key="partial" tone="partial" text={`${partial.every((p) => p.item) ? `${partial.length} ${partial.length === 1 ? one : many}` : "Some of this page"} could not be read: ${firstNames(partial.map((p) => p.name))}`} sources={partial} {...alert} />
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
              text={none && !changed.length ? none : `No ${many} match these filters`}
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
        {good ? after?.(good, { now, timeZone }) : null}
      </div>
      {beside ? <div data-part="panel">{beside.body}</div> : null}
    </div>
  );
}
