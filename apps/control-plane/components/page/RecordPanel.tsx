"use client";

// The record that is open beside a list, and the same record as a page of its own (RecordPage.tsx). A page says in a RecordKind what
// names the record, where it is read and what its header and sections are; what every record does the same is here: the address and
// the history (D17, D21), the states of reading, focus and scroll, the phone's Back, and which of missing, failed and partly read is meant.
// Styles: app/styles/dodd-record.css. Example: app/page-kit-record.

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Button, InlineAlert, refuseSecondPress, SidePanel, usePanelForm, type RecordHeaderProps } from "@dodd/ui";
import { cameByLink } from "@/components/shell/arrival";
import { leave, useLeaveGuard } from "@/components/shell/leave-guard";
import { useRecordName } from "@/components/shell/RecordTitle";
import { usePhoneBack } from "@/components/shell/TopBar";
import type { Crumb } from "@/components/shell/Trail";
import type { RecordView } from "@/lib/pages/record-view";
import { named } from "@/lib/pages/words";
import { useDetailParam } from "@/lib/use-detail-param";
import { isAway } from "./away";
import { ListContext, RecordContext, useChangeOf } from "./record-context";
import { useRecord, type Follow, type ReadRecord } from "./use-record";

/** `T`: what the record's loader returns. `R`: a row of its list. */
export interface RecordKind<T extends object, R = never> {
  /** One of them: "mission". A function where a list has two kinds of record. */
  noun: string | ((id: string) => string);
  /** Its name in the list's address: ?mission=<id>. */
  param: string;
  /** What else in the address belongs to the open record, such as its tab. It goes when another one opens, and when it closes. */
  parts?: readonly string[];
  /** In place of the words for one that was never there (`missing`), and for one that has gone while it was open (`gone`). */
  words?: { missing: string | ((id: string) => string); gone?: string | ((id: string) => string) };
  /** An id says nothing to a reader, such as a session's. One that can't be shown is then called "Not found", not by its id. */
  idIsNoName?: true;
  /** Takes one back out of the trash. Its loader then says `trashed`. */
  restore?: (id: string) => Promise<unknown>;
  /** What a new reading leaves of the last one. */
  follow?: Follow<T>;
  /** The route that reads one, made with recordRoute(). Without it the row holds all of its record, such as what the source of a pack sends, and nothing more is read. One with a page of its own has a route. */
  from?: string;
  /** The list, for a record's page that has nothing to show: { href: "/missions", label: "All missions" }. */
  all: Crumb;
  /** The address of its own page. `query`: that of the list, for what goes along: its filter, the open part of the record. */
  page?: (id: string, query: URLSearchParams) => string;
  /** The id of a row's record. */
  of: (row: R) => string;
  /** What the row knows already, shown while the rest is read. */
  known?: (row: R) => RecordHeaderProps;
  header: (record: RecordView<T>) => RecordHeaderProps;
  /** What saves a new title, or nothing for a record that keeps its own: `(task) => (task.owner === "me" ? (title, before) => renameTask(task, title, before) : undefined)`. `before`: the title that stood there when the editing began. Where another one stands there by now, refuse. */
  rename?: (record: T) => ((title: string, before: string) => Promise<unknown>) | undefined;
  /** Its bar is tall and needed only after reading: on a phone it goes under the text sooner (`footerYields` of the Side panel). */
  barYields?(record: RecordView<T>): boolean;
  /** PanelSections, each with `{...at}`, the level of its heading. A control in them changes the record with useChange(), and a form is a useDraft() with a <DraftBar>. */
  sections: (record: RecordView<T>, at: { level: 2 | 3 }) => ReactNode;
}

/**
 * The open record of a list page: `record` and `panel` go into the ListPage, `link(id)` into every row.
 * The kind is one object outside the component. `form: "sheet"` is for a page that is no list, such as a mission: the record lies over it, on a
 * phone it is the page, `go(id)` opens it, and `panel` stands anywhere in the page.
 */
export function useRecordPanel<T extends object, R>(kind: RecordKind<T, R>, { form }: { form?: "sheet" } = {}) {
  const { value: id, open, close } = useDetailParam(kind.param, { shallow: true, parts: kind.parts });
  const path = usePathname();
  const query = useSearchParams();
  // The focus stays where it is for a record in the address that the browser loaded, and while the keys move through the list. A link
  // of another page, such as a row of Overview, asked for its record: the focus goes to it.
  const [stepped, setStepped] = useState(() => Boolean(id) && !cameByLink(path));
  const show = (next: string, byKey: boolean, step = false) => {
    // The live address: `id` comes a moment later, and then Down and Up in a row would end on the wrong record.
    if (new URL(window.location.href).searchParams.get(kind.param) === next) return;
    leave(() => {
      setStepped(byKey);
      if (step) window.history.pushState(null, "", hrefWith(next));
      else open(next);
    }, leadsTo(next));
  };
  /** Where that leads. A form of another record that stands there, too, loses nothing by it, and nobody is asked. */
  const leadsTo = (next?: string) => new URL(hrefWith(next, window.location.search), window.location.href);
  const hrefWith = (next?: string, from: URLSearchParams | string = query) => {
    const q = new URLSearchParams(from);
    for (const part of kind.parts ?? []) q.delete(part);
    if (next) q.set(kind.param, next);
    else q.delete(kind.param);
    const words = q.toString().replace(/%2C/g, ",");
    return words ? `${path}?${words}` : path;
  };
  const onClose = () => leave(() => {
    // Focus on something that goes away with the record (Back on a phone), or on the page around a sheet that was pressed beside:
    // without this it would stay there, and the panel would not give it back to the row.
    const at = document.activeElement;
    if (at instanceof HTMLElement && !at.closest(".dodd-panel, .dodd-page [data-part='rows']")) at.blur();
    close();
  }, leadsTo());
  return {
    record: { id, of: kind.of, open: (next: string) => show(next, true) },
    /** Opens another record, or none, in place of the one that is open: after a decision, for example. The panel takes the focus. */
    go: (next: string) => show(next, false),
    /** The same from a link in the open one: a step of its own, so Back returns to the one before. */
    follow: (next: string) => show(next, false, true),
    close: onClose,
    link: (next: string) => ({
      href: hrefWith(next),
      selected: next === id,
      linkProps: {
        onClick: (e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
          e.preventDefault();
          refuseSecondPress(e.nativeEvent);
          show(next, false);
        },
      },
    }),
    panel: id ? within(form, <RecordPanel kind={kind} id={id} form={form} listHref={hrefWith()} takeFocus={!stepped} onClose={onClose} />) : null,
  };
}

const within = (form: "sheet" | undefined, panel: ReactNode) => (form ? <div className="dodd-over">{panel}</div> : panel);

interface PanelProps<T extends object> { kind: RecordKind<T>; id: string; form?: "sheet"; listHref: string; takeFocus: boolean; onClose: () => void }

function RecordPanel<T extends object>(props: PanelProps<T>) {
  return props.kind.from === undefined ? <HeldPanel {...props} /> : <ReadPanel {...props} from={props.kind.from} />;
}

function ReadPanel<T extends object>({ from, ...props }: PanelProps<T> & { from: string }) {
  const { asOf } = useContext(ListContext);
  return <PanelOf {...props} read={useRecord<T>(from, props.id, { listAsOf: asOf, follow: props.kind.follow })} />;
}

/** The record is its row. One that the list doesn't have, also not behind a filter, is not there. */
function HeldPanel<T extends object>(props: PanelProps<T>) {
  const { rows, asOf, changed } = useContext(ListContext);
  const row = (rows as never[]).find((r) => props.kind.of(r) === props.id) as T | undefined;
  const record = row ? { ...row, partial: [], counts: {}, asOf: asOf ?? "" } : null;
  return <PanelOf {...props} read={{ record, state: record ? "ready" : "missing", gone: false, reading: false, read: async () => changed?.() }} />;
}

function PanelOf<T extends object>({ kind, id, form, listHref, takeFocus, onClose, read }: PanelProps<T> & { read: ReadRecord<T> }) {
  const { list, rows } = useContext(ListContext);
  const query = useSearchParams();
  const covers = usePanelForm(form) === "page";
  usePhoneBack(covers ? listHref : null, onClose);
  const row = (rows as never[]).find((r) => kind.of(r) === id);
  return <RecordFrame kind={kind} id={id} read={read} known={row && kind.known?.(row)} panel={{ form, list, takeFocus, onClose, as: Link, fullPage: read.state === "missing" || read.gone ? undefined : kind.page?.(id, new URLSearchParams(query)) }} />;
}

/** The record in the Side panel, in all its states. Without `panel` it is a part of its own page. */
export function RecordFrame<T extends object>({ kind, id, read, known, panel }: {
  kind: RecordKind<T>;
  id: string;
  read: ReadRecord<T>;
  known?: RecordHeaderProps;
  panel?: Pick<Extract<Parameters<typeof SidePanel>[0], { onClose: () => void }>, "form" | "list" | "takeFocus" | "onClose" | "as" | "fullPage">;
}) {
  const { record, state, gone, trashed, error, reading, read: again } = read;
  const router = useRouter();
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const sections = useRef<HTMLDivElement>(null);
  const param = panel ? kind.param : undefined;
  const noun = typeof kind.noun === "function" ? kind.noun(id) : kind.noun;
  const missing = kind.words?.missing;
  const header = record ? kind.header(record) : known ?? { title: state === "loading" || kind.idIsNoName ? undefined : id };
  const title = typeof header.title === "string" ? header.title : id;
  // The browser's tab: of one that is not there, or can't be read, it says so where nothing names it; one that is not there is not called by
  // its address. A record's own page that finds none keeps the title of the server, unless that is made of an id that is no name.
  const absent = state === "missing" && trashed === undefined;
  const nameless = !panel && absent && !kind.idIsNoName;
  const fault = state === "missing" ? "not found" : state === "error" ? "can't be read" : undefined;
  const unnamed = fault && `${noun[0]!.toUpperCase()}${noun.slice(1)} ${fault}`;
  useRecordName(id, nameless ? undefined : absent ? unnamed : header.title ?? unnamed);
  const current = state === "ready";
  const close = panel?.onClose;
  const away = useRef(() => {});
  useEffect(() => { away.current = close ?? (() => router.push(kind.all.href)); });
  const inTrash = trashed !== undefined;
  // Then nobody knows how the record is, and there is nothing to say of the record itself.
  const lost = Boolean(error && isAway(error.reason));
  const context = useMemo(() => ({ id, title, param, read: again, current, gone, trashed: inTrash, leave: () => away.current(), footer }), [id, title, param, again, current, gone, inTrash, footer]);
  const renaming = useChangeOf(context);
  const restoring = useChangeOf(context);
  const rename = record ? kind.rename?.(record) : undefined;
  const [renamed, setRenamed] = useState<string | null>(null);
  /** A title is typed that can't be saved now, or whose save failed: leaving asks first. */
  const [held, setHeld] = useState<string | null>(null);
  // The question names the record as it was called while it could be renamed: a name that changes under an open question would ask a second time.
  const [calledBy, setCalledBy] = useState(title);
  if (rename && calledBy !== title) setCalledBy(title);
  useLeaveGuard(held === null ? null : `title of ${named(calledBy)}`, param, held ?? "");
  // The field of the package keeps the title it began with to itself. Each editing has a field of its own, which takes the focus at once.
  const begun = useRef<{ field: EventTarget | null; before: string }>({ field: null, before: title });
  const newest = useRef(title);
  useEffect(() => { newest.current = title; });
  useEffect(() => {
    const at = footer?.closest(".dodd-panel");
    const on = ({ target }: Event) => {
      if (target !== begun.current.field && (target as Element).matches("[data-part='edit'] > textarea")) begun.current = { field: target, before: newest.current };
    };
    at?.addEventListener("focusin", on);
    return () => at?.removeEventListener("focusin", on);
  }, [footer]);
  const said = renamed === id ? renaming.error : null;
  const other = said && title !== begun.current.before ? title : null;
  const onRename = (to: string) => {
    setRenamed(id);
    if (other !== null) begun.current.before = other;
    const { before } = begun.current;
    void renaming.change(() => rename!(to, before), `Could not save the title of “${title}”`);
  };
  return (
    <RecordContext.Provider value={context}>
      <SidePanel
        {...header}
        onHeld={setHeld}
        {...(panel ?? { form: "page", level: 1, takeFocus: false })}
        {...(rename ? { onRename, ...(renamed === id ? { renaming: renaming.busy, renameError: said && (other === null ? `Could not save the title: ${said}` : `The title is now “${other}”. Press Enter again to replace it.`) } : {}) } : {})}
        className={(record ? rename : kind.rename) && "dodd-renamable"} record={id} state={state} onRetry={() => void again()} retrying={reading}
        message={inTrash ? `${gone ? `This ${noun}` : `“${trashed}”`} is in the trash.${gone ? " What you see is from before." : ""}${restoring.error ? ` It could not be restored: ${restoring.error}` : ""}` : state === "missing" ? (typeof missing === "function" ? missing(id) : missing) ?? `No ${noun} called “${id}”. It may have been renamed or deleted.` : gone ? (typeof kind.words?.gone === "function" ? kind.words.gone(id) : kind.words?.gone) ?? `This ${noun} is not there any more. It may have been renamed or deleted. What you see is from before.` : `${lost ? error!.reason : `This ${noun} can't be read${record ? " now." : ""}`}${record ? " What you see is from before." : ""}`}
        action={inTrash && kind.restore ? <Button icon="restore" busy={restoring.busy} onClick={() => void restoring.change(() => kind.restore!(id), `“${trashed}” was not restored`)}>Restore from trash</Button> : undefined}
        sources={error && !lost ? [error] : undefined}
        footer={<div ref={setFooter} data-part="slot" />} footerYields={Boolean(record && kind.barYields?.(record))}
      >
        {record ? (
          <>
            {record.partial.length ? <div className="dodd-panel-section"><InlineAlert tone="partial" text={`Some of this ${noun} can't be read`} sources={record.partial} onRetry={() => void again()} retrying={reading} focusAfter={sections} /></div> : null}
            <div ref={sections} data-part="sections" tabIndex={-1} className="dodd-focus">{kind.sections(record, { level: panel ? 3 : 2 })}</div>
          </>
        ) : null}
      </SidePanel>
    </RecordContext.Provider>
  );
}
