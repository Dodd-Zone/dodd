"use client";

// A list page: toolbar, alerts, rows in one or more groups, Show more and the empty states, over the view of a page's loader
// (lib/pages/page-view.ts). The page says what its fields, rows and words are; what every list does the same is here:
// the address, "N of M", first load, refresh and retry, focus, and which of empty, filtered away and failed is meant.
// The toolbar is there, and works, before the rows are. The page's loading.tsx draws the same list without a `view`.
// Styles: app/styles/dodd-page.css. Example: app/page-kit.

import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import {
  Button, ChoiceChips, EmptyState, GroupHeader, InlineAlert, refuseSecondPress, RegisterToolbar, RowList, SearchField, ShowMore, Skeleton,
  type GroupHeaderProps, type InlineAlertProps, type RegisterToolbarProps, type RowListProps, type SkeletonOptions,
} from "@dodd/ui";
import { useRecordName } from "@/components/shell/RecordTitle";
import { useProjectNames, useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { asChips, everything, hides, isSet, matching, notThere, wordsOf, type ListFields, type ListValues } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import { firstNames } from "@/lib/pages/words";
import { FilterSelect } from "./FilterSelect";
import { ListContext } from "./record-context";
import { useGroupFolds } from "./use-group-folds";
import { useListAddress } from "./use-list-address";
import { useListFocus } from "./use-list-focus";
import { useListSteps, type OpenRecord } from "./use-list-steps";
import { usePanelEntry } from "./use-panel-entry";
import { usePhone } from "./use-phone";
import { usePageRefresh } from "./use-page-refresh";
import { useSearchFocus } from "./use-search-focus";
import { useToolbarInView } from "./use-toolbar-in-view";
import { usePageView, type Loading } from "./use-page-view";

/** What the times in a row are read against. */
export interface RowClock {
  now: number;
  timeZone: string;
}

type RowOf<V extends { rows: unknown[] }> = V["rows"][number];

/**
 * `head` gets every row of the group, also those the filters hide, so its progress does not change with them, and the ones that are found.
 * Where it gives a `count`, the header says how many are found: what stands under it, drawn already or not. Without a head the rows stand right under
 * the header of the group around them (`within`).
 * `order`: the groups that have a place of their own; the others come after them, as their rows do. `keep`: the name under which this
 * browser keeps which groups are closed. `folded`: the ones that begin closed, as long as no search and no filter is set. `within`: the group a group lies in, for lists of two levels; its groups must come one after the other.
 */
export interface ListGroups<R> {
  of: (row: R) => string;
  head: (id: string, rows: R[], found: R[]) => GroupHead | null;
  order?: readonly string[];
  keep?: string;
  folded?: readonly string[];
  within?: OuterGroups<R>;
  /** What stands between the header of a group and its rows: what is done to all that are found of it. */
  top?: (id: string, found: R[]) => ReactNode;
}
type GroupHead = Omit<GroupHeaderProps, "children">;

interface OuterGroups<R> extends Pick<ListGroups<R>, "of" | "keep"> {
  head: (id: string, rows: R[], found: R[]) => GroupHead;
  /** The groups that come after the others, in this order. */
  last?: readonly string[];
  /** Whether one of `last` stands there also without a row that is found: its source can't be read, so there may be some. */
  stands?: (id: string, values: ListValues) => boolean;
  /** Whether such a group says all that there is to say, because nothing but the choice of it is set. Then no sentence about filters stands under it. */
  tells?: (values: ListValues) => boolean;
  /** What stands between its header and what is in it. `alert`: Retry and the focus, for an InlineAlert about its source. */
  top?: (id: string, alert: Pick<InlineAlertProps, "onRetry" | "retrying" | "focusAfter">) => ReactNode;
}

type Toolbar = Pick<RegisterToolbarProps, "view" | "action" | "more" | "onSelect" | "selection" | "atLeast">;

/** `V`: what the page's loader returns: its rows, and whatever else its choices come from. */
export interface ListPageProps<V extends { rows: unknown[] }, R = RowOf<V>> {
  /** `loadX()`, not awaited. */
  view: Loading<V>;
  /** One record and several: ["roadmap", "roadmaps"]. */
  noun: readonly [one: string, many: string];
  /** A function where a column depends on the data, as `fields`. `found`: the rows that the filters leave, for a column as wide as its longest text. */
  layout: RowListProps["layout"] | ((view: V | undefined, found: readonly V["rows"][number][]) => RowListProps["layout"]);
  /** A function where the choices come from the data, such as the projects of the rows. It gets nothing until that is read. */
  fields: ListFields<R> | ((view: V | undefined) => ListFields<R>);
  /** A Row with a `key`. */
  row: (row: R, clock: RowClock, view: V) => ReactElement;
  /** Fields held at a value, for the same list inside a project: no control, not in the address, and "of M" counts inside it. */
  fixed?: Record<string, string>;
  /** A function where the groups come from the data, as `fields`. */
  groups?: ListGroups<R> | ((view: V) => ListGroups<R> | undefined);
  /** An event stream that says when to read again. */
  events?: string;
  /** Links to parts of the list, above everything else. They stand there from the first drawing on, so that nothing moves: until the rows are read there is no `view`. */
  ready?: (view: V | undefined) => ReactNode;
  /** What else the page has to say above its rows: an InlineAlert, or several. `focusAfter` is the list, for one that can go away with the focus in it, and `found` the rows that match. */
  notes?: (view: PageView<V>, alert: { focusAfter: RefObject<HTMLDivElement | null>; found: PageView<V>["rows"] }) => ReactNode;
  /** Before Retry reads the page again: for a source that keeps what it read, also what it could not read. */
  reread?: () => Promise<unknown>;
  /** Rows may still come, such as from a search on the server: what stands there as long as none was found. */
  searching?: string;
  /** Where the server searches or filters: what the rows that are here answer to. The address asks for the next ones before they come. */
  answers?: string;
  /** The rows that "4 of 9" counts, where a group stands under the list for information only. All of them, if left out. */
  counts?: (row: R) => boolean;
  /** What stands in place of the rows when there is no record at all, and where the filters' first values leave none. Default: "No roadmaps yet". A function where it depends on what the page read. */
  none?: string | ((view: PageView<V>) => string);
  /** The button under it that makes the first record. */
  start?: ReactNode;
  /** The rows are only those that match, and the filters are not at their first values: none found is no empty page, also where something can't be read. */
  narrowed?: boolean;
  pageSize?: number;
  /** The rows without content of the first load: about as many as come, `note` if they have a second line, and `group` if a header stands above them. */
  skeleton?: Pick<SkeletonOptions, "rows" | "note"> & { group?: boolean };
  /** What else stands in the toolbar. A function where it is about the rows: the ones that are drawn, and all that are found. Before they are read `view` is undefined. `narrowed`: a search or a filter is set. A button that can do nothing now is left out. */
  toolbar?: Toolbar | ((shown: R[], found: R[], view: PageView<V> | undefined, narrowed: boolean, values: ListValues) => Toolbar);
  /** The found records drawn another way in place of the rows, such as a board. It says itself how many it shows. */
  draw?: (rows: R[], view: V, clock: RowClock) => ReactNode;
  /** The open record, beside the list on a wide screen. A function where it needs what the page read. */
  panel?: ReactNode | ((view: PageView<V>) => ReactNode);
  /** The panel holds texts to compare, and takes about half of a large screen. */
  widePanel?: boolean;
  /** What stands under the rows, beside the open record as they do: sections that belong to the page and not to a row. */
  after?: (view: V, clock: RowClock) => ReactNode;
  /** Which row is the open one, where a row opens beside the list: it is always drawn, and the keys move from row to row. */
  record?: OpenRecord<R>;
}

export function ListPage<V extends { rows: unknown[] }>({ view: given, noun: [one, many], layout: columns, fields: of, row, fixed = {}, groups: grouping, events, ready, notes, counts = () => true, reread, searching, answers, none, start, narrowed = false, pageSize = 50, skeleton: { group: headed, ...empty } = { rows: 12 }, toolbar, draw, panel, widePanel, after, record }: ListPageProps<V>) {
  type R = RowOf<V>;
  const timeZone = useWorkspaceZone() ?? "UTC";
  const phone = usePhone();
  const names = useProjectNames();
  const arrived = usePageView<V>(given, { rows: [] as R[] } as V);
  // The last view stays until the next one is there, and a refresh that fails keeps the rows that were read before, under the alert.
  const [view, setView] = useState(arrived);
  const [good, setGood] = useState(arrived?.error ? null : arrived);
  const [asked, setAsked] = useState<typeof view>(null);
  if (arrived && arrived !== view) setView(arrived);
  if (arrived && !arrived.error && arrived !== good) setGood(arrived);

  const fields = typeof of === "function" ? of(good ?? undefined) : of;
  const groups = typeof grouping === "function" ? good && grouping(good) : grouping;
  const nothing = typeof none === "function" ? (good ? none(good) : undefined) : none;
  const { values, set: write } = useListAddress(fields, fixed, Boolean(good));
  const { now, refreshing, refresh, changed: again } = usePageRefresh(view?.asOf, view ? events : undefined, given);
  const search = useRef<HTMLInputElement>(null);
  useSearchFocus(search); // before the list looks where the focus is
  const { list, limit, setLimit, movedTo, watch } = useListFocus(pageSize, Boolean(good), record?.id);

  const free = Object.entries(fields).filter(([name]) => !(name in fixed));
  const open = Object.fromEntries(free);
  const scope = matching<R>(fields, fixed, good?.rows ?? []);
  const found = matching(open, values, scope);
  const grouped = new Map<string, R[]>();
  for (const r of found) {
    const id = groups?.of(r) ?? "";
    grouped.set(id, [...(grouped.get(id) ?? []), r]);
  }
  const order = groups?.order ?? [];
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const inOrder = [...grouped].sort(([a], [b]) => place(a) - place(b));
  const opened = record?.id ? found.find((r) => record.of(r) === record.id) : undefined;
  const changed = free.filter(([name, field]) => field.kind !== "sort" && isSet(field, values[name]!));
  const { isOpen: unfolded, fold, openedByHand } = useGroupFolds(groups?.keep, opened && groups?.of(opened), record?.id ?? undefined, groups?.folded, changed.length > 0);
  const within = groups?.within;
  const outer = useGroupFolds(within?.keep, opened && within?.of(opened), record?.id ?? undefined);
  const outerOf = (id: string) => within?.of(grouped.get(id)![0]!) ?? "";
  const isOpen = (id: string) => unfolded(id) && (!within || outer.isOpen(outerOf(id)));
  // The rows of a closed group are all there, for a search in the page, and use up none of the limit: what comes after them stays in reach.
  const needed = opened ? inOrder.flatMap(([id, all]) => (isOpen(id) ? all : [])).indexOf(opened) + 1 : 0;
  if (needed > limit) setLimit(Math.ceil(needed / pageSize) * pageSize);
  let left = limit;
  const drawn = (draw ? [] : inOrder).map(([id, all]) => {
    const rows = isOpen(id) ? all.slice(0, left) : all;
    if (isOpen(id)) left -= rows.length;
    return { id, rows };
  }).filter(({ rows }) => rows.length);
  const shown = drawn.reduce((n, { rows }) => n + rows.length, 0);
  // Also of one that the filters leave out, such as a finished task from a link.
  const called = (opened ?? (record?.id ? good?.rows.find((r) => record.of(r) === record.id) : undefined)) as { title?: unknown; name?: unknown } | undefined;
  useRecordName(record?.id, called?.title ?? called?.name);
  const enter = usePanelEntry(list, record?.id);
  const chosen = useToolbarInView(list, record?.id, values); // before the open row comes into view
  const inRow = inOrder.flatMap(([, all]) => all);
  const layout = typeof columns === "function" ? columns(good ?? undefined, inRow) : columns;
  const foundIds = record ? inRow.map((r) => record.of(r)).join("\n") : "";
  const stay = useListSteps(list, record, record ? drawn.flatMap(({ rows }) => rows.map((r) => record.of(r))) : [], JSON.stringify([values, answers]), movedTo);
  const set = (patch: ListValues) => {
    chosen();
    stay();
    write(patch);
  };
  // The same rows in the same order are the same `found`: a letter in the search that changes nothing draws no record again.
  const host = useMemo(() => ({ list, rows: good?.rows ?? [], found: inRow, asOf: good?.asOf, changed: again }), [list, good, again, foundIds]); // eslint-disable-line react-hooks/exhaustive-deps -- `inRow` by its ids

  const Many = many[0]!.toUpperCase() + many.slice(1);
  const wrong = changed.flatMap(([name, field]) => notThere(field, values[name]!) ?? []);
  const first: ListValues = Object.fromEntries(changed.map(([name]) => [name, ""]));
  const control = (kind: "filter" | "sort") => free.filter(([, field]) => field.kind === kind).map(([name, field]) => {
    const props = { options: name === "project" ? field.options.map((o) => ({ ...o, hint: names[o.value] })) : field.options, value: values[name]! };
    return {
      id: name, label: field.label,
      control: <FilterSelect key={name} label={field.label} {...props} onChange={(value) => set({ [name]: value })} />,
      chips: asChips(field) ? <ChoiceChips options={props.options} value={String(props.value)} onValueChange={(value) => set({ [name]: value })} /> : undefined,
    };
  });
  const box = free.find(([, field]) => field.kind === "search");
  const links = changed.filter(([, field]) => field.kind === "link").map(([name, field]) => ({ name, words: `${field.label}: ${wordsOf(field.options, values[name]!)}` }));
  const rowList = (label: string, rows: R[]) => <RowList key="" label={label} layout={layout}>{rows.map((r) => row(r, { now, timeZone }, good!))}</RowList>;
  /** The rows of a group that is folded away count again when it is back, and no longer do when it goes: the others stay as they are. */
  const folding = (n: number, fold: (open: boolean) => void) => (open: boolean) => {
    fold(open);
    setLimit(open ? limit + n : Math.max(pageSize, limit - n));
  };
  const headOf = <H extends GroupHead | null>({ of: groupOf, head }: { of: ListGroups<R>["of"]; head: (id: string, rows: R[], found: R[]) => H }, id: string, all: R[]): H => {
    const given = head(id, scope.filter((r) => groupOf(r) === id), all);
    return typeof given?.count === "number" ? { ...given, count: all.length } : given;
  };
  const group = ({ id, rows }: { id: string; rows: R[] }) => {
    const all = grouped.get(id)!;
    const head = headOf(groups!, id, all);
    if (!head) return <Fragment key={id}>{groups!.top?.(id, all)}{rowList(String(within ? headOf(within, outerOf(id), all).label : Many), rows)}</Fragment>;
    const folds = groups!.keep ? { open: unfolded(id), onOpenChange: folding(all.length, (open) => fold(id, open)) } : {};
    return <GroupHeader key={id} {...head} {...folds} {...(openedByHand(id) ? { className: "dodd-opened" } : {})}>{groups!.top?.(id, all)}{rowList(String(head.label), rows)}</GroupHeader>;
  };
  const partial = good?.partial ?? [];
  const retry = () => {
    setAsked(view);
    if (reread) void reread().then(refresh, refresh);
    else refresh();
  };
  // A read that nobody asked for here, such as every minute, doesn't make an alert say itself again on its way.
  const alert = { onRetry: retry, retrying: asked !== null && asked === view && (refreshing || !arrived), focusAfter: list };

  const last = within?.last ?? [];
  const outerDrawn = [...new Set(within ? drawn.map(({ id }) => outerOf(id)) : [])];
  const outerIds = [...outerDrawn.filter((id) => !last.includes(id)), ...last.filter((id) => outerDrawn.includes(id) || within?.stands?.(id, values))];
  // None that is found, while a group stands for a source that can't be read: how many there are is not known.
  const unsure = Boolean(good && !found.length && outerIds.length);

  // While the first read is on its way the panel has its place already, so the rows don't move when it comes.
  const beside = panel && (!view || good) ? { body: typeof panel === "function" ? good && panel(good) : panel } : null;
  const besides = Boolean(beside);
  // For dodd-record.css: a sheet covers the window, so the page can't be a container that says how wide its scrollbar is.
  useLayoutEffect(() => {
    const page = besides ? list.current?.closest("main") : null;
    page?.style.setProperty("--page-scrollbar", `${page.offsetWidth - page.clientWidth}px`);
  }, [besides, list]);

  return (
    <div className="dodd-page" data-list={many} data-panel={beside ? (widePanel ? "wide" : "") : undefined}>
      <div data-part="list">
        <RegisterToolbar
          label={`Filter ${many}`}
          search={box ? <SearchField ref={search} label={box[1].label} placeholder={phone ? "Search" : box[1].label} value={String(values[box[0]])} onChange={(e) => set({ [box[0]]: e.target.value })} /> : undefined}
          filters={control("filter")}
          sort={control("sort")[0]?.control}
          // Also one that hides rows from the start, such as "Status: Open".
          active={free.filter(([name, field]) => field.kind === "filter" && hides(values[name]!)).length}
          onClear={changed.length ? () => set(first) : undefined}
          // How many are found, not how many of them are drawn: "Show 50 more" says that. A list that nothing narrows has all of them: no "4 of 4".
          shown={!free.some(([, field]) => field.kind !== "sort") ? undefined : unsure ? null : good ? found.filter(counts).length : view ? null : undefined}
          // A board shows how many each of its columns has: the number of all that are found is only said.
          countUnseen={Boolean(draw)}
          total={good ? scope.filter(counts).length : null}
          {...(typeof toolbar === "function" ? toolbar(drawn.flatMap(({ rows }) => rows), found, good ?? undefined, changed.length > 0, values) : toolbar)}
        />
        {ready?.(good ?? undefined)}
        {links.length ? (
          <div data-part="links">
            {links.map(({ name, words }) => (
              <Button key={name} icon="x" aria-label={`${words}, remove this filter`} onClick={(e) => {
                refuseSecondPress(e.nativeEvent);
                set({ [name]: "" });
                list.current?.focus({ preventScroll: true });
              }}>
                {words}
              </Button>
            ))}
          </div>
        ) : null}
        {view?.error ? (
          <InlineAlert key="error" tone="error" text={good ? `${Many} can't be read now. These are the ones from before.` : `${Many} can't be read`} sources={[view.error]} {...alert} />
        ) : null}
        {good ? notes?.(good, { focusAfter: list, found }) : null}
        {partial.length && !view?.error ? (
          <InlineAlert key="partial" tone="partial" text={`${partial.every((p) => p.item) ? `${partial.length} ${partial.length === 1 ? one : many}` : "Some of this page"} can't be read: ${firstNames([...new Set(partial.map((p) => p.name))])}`} sources={partial} {...alert} />
        ) : null}
        {!view && headed ? <div data-part="head" aria-hidden="true" /> : null}
        {view ? null : <Skeleton label={`Loading ${many}`} layout={layout} {...empty} />}
        <div ref={list} data-part="rows" role="group" aria-label={Many} tabIndex={-1} className="dodd-focus" {...watch} onClick={enter}>
          {!groups ? drawn.map(({ rows }) => rowList(Many, rows)) : !within ? drawn.map(group) : outerIds.map((id) => {
            const all = found.filter((r) => within.of(r) === id);
            const folds = within.keep ? { open: outer.isOpen(id), onOpenChange: folding(all.filter((r) => unfolded(groups.of(r))).length, (open) => outer.fold(id, open)) } : {};
            return <GroupHeader key={id} {...headOf(within, id, all)} {...folds}>{within.top?.(id, alert)}{drawn.filter((g) => outerOf(g.id) === id).map(group)}</GroupHeader>;
          })}
          {draw && good && found.length ? draw(found, good, { now, timeZone }) : null}
          {good && !scope.length && (narrowed || !partial.length) && !outerIds.length && !view?.error ? <EmptyState text={nothing ?? `No ${many} yet`} action={start} /> : null}
          {scope.length && !found.length && searching ? <EmptyState text={searching} /> : null}
          {scope.length && !found.length && !searching && !(unsure && within?.tells?.(values)) ? (
            <EmptyState
              text={nothing && !changed.length && !partial.length ? nothing : `${unsure ? `None of the ${many} that could be read` : `No ${many}`} match these filters${wrong.length ? `. ${wrong.join(". ")}.` : ""}`}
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
        {!draw && found.length > pageSize ? <ShowMore state={shown < found.length ? "idle" : "end"} count={Math.min(pageSize, found.length - shown)} onMore={() => setLimit(limit + pageSize)} /> : null}
        {good ? after?.(good, { now, timeZone }) : null}
      </div>
      {beside ? <div data-part="panel"><ListContext.Provider value={host}>{beside.body}</ListContext.Provider></div> : null}
    </div>
  );
}
