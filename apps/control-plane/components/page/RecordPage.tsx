"use client";

import Link from "next/link";
import { useMemo } from "react";
import { TextLink } from "@dodd/ui";
import { RecordTitle, useRecordName } from "@/components/shell/RecordTitle";
import { PageTitle } from "@/components/shell/TopBar";
import type { Crumb } from "@/components/shell/Trail";
import type { RecordView } from "@/lib/pages/record-view";
import { ListContext } from "./record-context";
import { RecordFrame, type RecordKind } from "./RecordPanel";
import { usePageRefresh } from "./use-page-refresh";
import type { Loading } from "./use-page-view";
import { useRecord } from "./use-record";

/**
 * A record at an address of its own: the header and the sections of the panel as a whole page, under a trail that ends with the record.
 * It takes functions, so a client component of the page stands around it (ExampleRecordPage in app/page-kit-record).
 * `view`: `loadX(id)`, awaited or not. `trail` gets nothing until the record is read. `events` says when to read again, as in ListPage.
 */
export function RecordPage<T extends object>({ kind, id, view, trail, events }: {
  kind: RecordKind<T>;
  id: string;
  view: Loading<T>;
  trail: (record: RecordView<T> | null) => Crumb[];
  events?: string;
}) {
  const read = useRecord<T>(kind.from, id, { first: view, follow: kind.follow });
  const { changed } = usePageRefresh(read.pageAsOf, read.pageAsOf ? events : undefined, view);
  const title = read.record && kind.header(read.record).title;
  useRecordName(id, title);
  const host = useMemo(() => ({ rows: [], changed }), [changed]);
  return (
    <>
      <RecordTitle />
      <PageTitle inPage title={title || id} trail={trail(read.record)} />
      <div className="dodd-page dodd-record">
        <ListContext.Provider value={host}><RecordFrame kind={kind} id={id} read={read} /></ListContext.Provider>
        {read.state === "missing" ? <p data-part="all"><TextLink as={Link} href={kind.all.href} label={kind.all.label} /></p> : null}
      </div>
    </>
  );
}
