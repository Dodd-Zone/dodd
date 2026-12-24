"use client";

// One document of the workspace (frame 0058): its header, its text and what is tied to it, the same beside the Library's list and on its own
// page (/library/item/<its place>). It is only read here, except whether a report was read; everything else is changed where it is worked
// with, and the header leads there. Opening a document writes nothing.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Disclosure, InlineAlert, LinkButton, PanelSection, Path, refuseSecondPress, Row, RowList, Tag, TextLink, Time } from "@dodd/ui";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { ListContext, RecordContext, useChange } from "@/components/page/record-context";
import { RecordPage } from "@/components/page/RecordPage";
import type { RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import { markReportRead } from "@/lib/api-client";
import type { DocumentRecord, OtherDocument } from "@/lib/pages/document";
import type { ListedDocument } from "@/lib/pages/library";
import { homeOf, isUnread, itemHref, itemPage, placeOf, stateOfDocument, typeLabel } from "@/lib/pages/library-fields";
import { counted, firstNames, notDone } from "@/lib/pages/words";
import { pageKeyAllowed } from "@/lib/shortcuts";
import { LinkPreview } from "./LinkPreview";

type At = { level: 2 | 3 };

/** The sessions that are drawn before "Show all". */
const FIRST_SESSIONS = 8;

/** Opens another document from a link in the open one: in the same panel, or on its own page. */
export const OpenDocument = createContext<((id: string) => void) | null>(null);

/** The links to other documents, written in the text or beside it, open where this one stands, with a preview of each. */
function Links({ html, children }: { html: string; children: ReactNode }) {
  const around = useRef<HTMLDivElement>(null);
  const open = useContext(OpenDocument);
  useEffect(() => {
    const at = around.current!;
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href^='/library?item=']") : null;
      if (!link || !open || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
      e.preventDefault();
      refuseSecondPress(e);
      open(new URL(link.href).searchParams.get("item")!);
    };
    at.addEventListener("click", onClick);
    return () => at.removeEventListener("click", onClick);
  }, [open]);
  return (
    <div ref={around} className="dodd-library-record">
      {children}
      <LinkPreview containerRef={around} html={html} />
    </div>
  );
}

/** Mark read or unread, also with the key m. The words change once it is in the file; a failed change says why. */
function MarkRead({ id, title, reviewed }: { id: string; title: string; reviewed: boolean }) {
  const { change, busy, error } = useChange();
  /** What the key `m` has done: the words of the button change without saying so. */
  const [marked, setMarked] = useState("");
  const wanted = `marked ${reviewed ? "unread" : "read"}`;
  const mark = async (byKey: boolean) => {
    if (busy) return;
    setMarked("");
    const done = await change(() => markReportRead(id, !reviewed), `“${title}” was not ${wanted}`, notDone);
    if (done && byKey) setMarked(`M${wanted.slice(1)}`);
  };
  const press = useRef(mark);
  useEffect(() => { press.current = mark; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pageKeyAllowed(e)) return; // the single keys can be switched off
      if (e.key !== "m" || e.repeat) return; // held down, it would go back and forth
      e.preventDefault();
      void press.current(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="dodd-library-action">
      <Button variant="primary" busy={busy} busyLabel="Saving…" onClick={() => void mark(false)}>{reviewed ? "Mark unread" : "Mark read"}</Button>
      {error && !busy ? <span role="alert" className="dodd-status-error">{notDone(`Not ${wanted}`, error)}</span> : null}
      <span className="sr-only" role="status">{marked}</span>
    </div>
  );
}

/** The one thing to do with it: mark a report, or go to the page where it is worked with. */
function Action({ of }: { of: ListedDocument }) {
  const gone = useContext(RecordContext)?.gone;
  const home = homeOf(of);
  if (gone) return null;
  return of.kind === "report" ? <MarkRead id={of.id} title={of.title} reviewed={!isUnread(of)} /> : home ? <LinkButton as={Link} href={home.href} label={home.label} /> : null;
}

function Changed({ at, asOf = at }: { at: number; asOf?: string | number }) {
  const { asOf: read } = useContext(ListContext);
  const timeZone = useWorkspaceZone() ?? "UTC";
  return <Time value={at} now={Math.max(at, new Date(read ?? asOf).getTime())} timeZone={timeZone} format="ago" />;
}

/** A day of a file: "3 Dec". */
function Day({ of, exact }: { of: string; exact?: "row" }) {
  const { asOf } = useContext(ListContext);
  const timeZone = useWorkspaceZone() ?? "UTC";
  return <Time value={of} now={asOf ?? new Date()} timeZone={timeZone} format="date" exact={exact} />;
}

const headerOf = (d: ListedDocument, asOf?: string) => ({
  title: d.title, recordKey: d.project,
  status: stateOfDocument(d),
  facts: [
    <Tag key="type" label={typeLabel(d.kind)} kind="kind" />,
    d.kind === "report" ? <span key="read" className="dodd-library-read" data-unread={isUnread(d) || undefined}>{isUnread(d) ? "Unread" : "Read"}</span> : null,
    <Changed key="at" at={d.at} asOf={asOf} />,
  ],
  aside: <Action of={d} />,
  details: <Path path={placeOf(d.id)} />,
});

const quoted = (list: OtherDocument[]) => firstNames(list.map((d) => `“${d.title}”`));

/** Another document by its title. One that nothing has the name of says so, and is no link. */
function Other({ of: { id, title, date }, before }: { of: OtherDocument; before?: string }) {
  return (
    <li>
      <span>{before ? `${before}: ` : ""}{id ? <TextLink href={itemHref(id)} label={title} /> : title}</span>
      {id ? (date ? <Day of={date} /> : null) : <span>No document has this name</span>}
    </li>
  );
}

function Fold({ label, list }: { label: string; list: OtherDocument[] }) {
  return list.length ? (
    <Disclosure label={label} count={list.length}><ul className="dodd-task-links">{list.map((d) => <Other key={d.id ?? `? ${d.title}`} of={d} />)}</ul></Disclosure>
  ) : null;
}

function Text({ record: { html, fields, replacedBy }, level }: { record: DocumentRecord } & At) {
  const newer = replacedBy.filter((d) => d.id);
  return (
    <div className="dodd-panel-section">
      {replacedBy.length ? (
        <InlineAlert
          tone="warning" text={`Replaced by ${quoted(replacedBy)}. What stands here may be out of date.`}
          action={newer.length ? <>{newer.map((d) => <TextLink key={d.id} kind="more" href={itemHref(d.id!)} label={newer.length > 1 ? `Open “${d.title}”` : "Open the newer one"} />)}</> : undefined}
        />
      ) : null}
      <RenderedDocument html={html} headingLevel={level} fields={fields} />
    </div>
  );
}

/** What a mission's sessions did, the newest first. */
function Sessions({ list, ...at }: { list: NonNullable<DocumentRecord["sessions"]> } & At) {
  const [all, setAll] = useState(false);
  return (
    <PanelSection title="Sessions" count={list.length} {...at}>
      {list.length ? (
        <RowList label="Sessions">
          {list.slice(0, all ? undefined : FIRST_SESSIONS).map((s) => (
            <Row key={s.id} href={itemHref(s.id!)} title={s.title} note={s.summary || null} meta={[s.files ? `+ ${counted(s.files, "file")}` : null, s.date ? <Day key="day" of={s.date} exact="row" /> : null]} />
          ))}
        </RowList>
      ) : <p className="dodd-none">No session of this mission was logged yet.</p>}
      {!all && list.length > FIRST_SESSIONS ? <div><Button variant="quiet" onClick={() => setAll(true)}>Show all {list.length}</Button></div> : null}
    </PanelSection>
  );
}

function Session({ of: { older, newer, files }, ...at }: { of: NonNullable<DocumentRecord["session"]> } & At) {
  return older || newer || files.length ? (
    <PanelSection title="This session" {...at}>
      <ul className="dodd-task-links">
        {older ? <Other of={older} before="Older session" /> : null}
        {newer ? <Other of={newer} before="Newer session" /> : null}
        {files.map((f) => <Other key={f.id} of={f} before="File" />)}
      </ul>
    </PanelSection>
  ) : null;
}

function Ties({ record: { sources, citedBy, linksTo, linkedFrom, replaces }, ...at }: { record: DocumentRecord } & At) {
  if (![sources, citedBy, linksTo, linkedFrom, replaces].some((list) => list.length)) return null;
  return (
    <PanelSection title="Links and sources" {...at}>
      {sources.length ? (
        <Disclosure label="Sources" count={sources.length}>
          <ul className="dodd-task-links">
            {sources.map(({ label, itemId, href, lines, note, problem }, i) => (
              <li key={i}>
                <span>{itemId ? <TextLink href={itemHref(itemId)} label={label} /> : href ? <TextLink kind="external" href={href} label={label} /> : label}{lines ? ` · lines ${lines}` : ""}{note ? ` · ${note}` : ""}</span>
                {problem ? <span data-part="problem">{problem}</span> : null}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      <Fold label="Cited by" list={citedBy} />
      <Fold label="Links to" list={linksTo} />
      <Fold label="Linked from" list={linkedFrom} />
      <Fold label="Replaces" list={replaces} />
    </PanelSection>
  );
}

const missionHref = (slug: string) => `/missions?mission=${encodeURIComponent(slug)}`;
const GONE = "This document is not there any more. It may have been moved, renamed or deleted.";

export const DOCUMENT: RecordKind<DocumentRecord, ListedDocument> = {
  noun: "document",
  param: "item",
  from: "/api/library/record",
  all: { href: "/library", label: "All documents" },
  page: itemPage,
  words: { missing: GONE, gone: `${GONE} What you see is from before.` },
  of: (row) => row.id,
  known: (row) => headerOf(row),
  header: (record) => headerOf(record, record.asOf),
  sections: (record, at) => (
    <Links html={record.html}>
      <Text record={record} {...at} />
      {record.sessions ? <Sessions list={record.sessions} {...at} /> : null}
      {record.session ? <Session of={record.session} {...at} /> : null}
      <LinkedRecords
        {...at}
        links={[
          { what: "Mission", label: record.mission?.title ?? "", href: record.mission && missionHref(record.mission.slug) },
          { what: "Project", label: record.project ?? "", href: record.project && `/projects/${encodeURIComponent(record.project)}` },
          { what: "Job", label: record.job ?? "", href: record.job && `/system?job=${encodeURIComponent(record.job)}` },
          ...(record.tags ?? []).map((tag) => ({ what: "Tag", label: tag, href: `/library?tag=${encodeURIComponent(tag)}` })),
        ]}
      />
      <Ties record={record} {...at} />
    </Links>
  ),
};

export function DocumentPage({ id, view }: { id: string; view: Loading<DocumentRecord> }) {
  const router = useRouter();
  const open = useRef((to: string) => router.push(itemPage(to)));
  return (
    <OpenDocument.Provider value={open.current}>
      <RecordPage
        kind={DOCUMENT} id={id} view={view} events="/api/library/events"
        trail={(record) => [{ href: "/library", label: "Library" }, ...(record?.mission ? [{ href: missionHref(record.mission.slug), label: record.mission.title }] : [])]}
      />
    </OpenDocument.Provider>
  );
}
