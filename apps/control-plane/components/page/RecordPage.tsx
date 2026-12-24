"use client";

import Link from "next/link";
import { useMemo, type ReactNode } from "react";
import { TextLink } from "@dodd/ui";
import { PageTitle } from "@/components/shell/TopBar";
import type { Crumb } from "@/components/shell/Trail";
import type { RecordView } from "@/lib/pages/record-view";
import { ListContext } from "./record-context";
import { useAdoptedEntries } from "./use-adopted-entries";
import { RecordFrame, type RecordKind } from "./RecordPanel";
import { usePageRefresh } from "./use-page-refresh";
import type { Loading } from "./use-page-view";
import { useRecord } from "./use-record";

/**
 * A record at an address of its own: the header and the sections of the panel as a whole page, under a trail that ends with the record.
 * It takes functions, so a client component of the page stands around it (ExampleRecordPage in app/page-kit-record).
 * `view`: `loadX(id)`, awaited or not. `trail` gets nothing until the record is read. `events` says when to read again, as in ListPage.
 */
export function RecordPage<T extends object>({ kind, id, view, trail, events, over }: {
  kind: RecordKind<T>;
  id: string;
  view: Loading<T>;
  trail: (record: RecordView<T> | null) => Crumb[];
  events?: string;
  /** The panel of a record that opens over this one: `useRecordPanel(kind, { form: "sheet" }).panel`. */
  over?: ReactNode;
}) {
  const read = useRecord<T>(kind.from ?? "", id, { first: view, follow: kind.follow });
  // The stream stays open while the page is read again (`pageAsOf` is empty then): a change in that time would be lost.
  const { changed } = usePageRefresh(read.pageAsOf, read.asOf ? events : undefined, view);
  useAdoptedEntries();
  // What opens over the record, and the sections' clocks, go by the reading that is on the page: while the next is on its way, that one stays.
  const host = useMemo(() => ({ rows: [], asOf: read.asOf, changed }), [read.asOf, changed]);
  return (
    <>
      <PageTitle inPage title={(read.record && kind.header(read.record).title) || id} trail={trail(read.record)} />
      <div className="dodd-page dodd-record">
        <ListContext.Provider value={host}><RecordFrame kind={kind} id={id} read={read} />{over}</ListContext.Provider>
        {read.state === "missing" || read.gone ? <p data-part="all"><TextLink as={Link} href={kind.all.href} label={kind.all.label} /></p> : null}
      </div>
    </>
  );
}
